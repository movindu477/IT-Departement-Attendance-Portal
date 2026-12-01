# Monthly Archive + Nightly Backup — Implementation Plan

> **For Claude Code.** Follow-up to `ADMIN_PANEL_PLAN.md` and
> `ADMIN_DAILY_DETAIL_PLAN.md`, both built and deployed.
>
> **Part A is not optional and comes first.** On 1 December 2026 we discovered
> that November attendance records for two staff were gone from Firestore while
> their `publicStats` documents still claimed the days existed. Until we know
> what removed them, building an archive on top is building on sand.
>
> Firebase stays on the **Spark (free) plan**. No Cloud Functions, no Blaze, no
> managed Firestore export. Everything server-side runs on Vercel.

---

## 0. The incident, in facts

Taken from a verified Admin SDK backup on 2026-12-01:

| Evidence | Value |
| --- | --- |
| `publicStats` for movindu | `month: "2026-11"`, `daysPresent: 19`, `lastMarked: "2026-11-30"`, `updatedAt: 2026-11-29T14:08:42+05:30` |
| November `attendance` docs for movindu | **0** |
| November `attendance` docs for Kenula | **0** |
| November `attendance` docs that survive | 57, across Abdullah (27) and Luqman (30) only |
| Total `attendance` docs in the whole project | 67 |

So 19 documents existed on 29 November and did not exist on 1 December.
`publicStats` is the only surviving trace.

Firestore point-in-time recovery needs Blaze and must be enabled before the
loss. The data is not recoverable from the database.

---

## Part A — Find and stop the deletion

### A1. Read the rules that are actually deployed

Open Firebase Console → Firestore → **Rules** and read the `attendance` block
**in the console**, not in the repo. These can differ.

An earlier version of this project's rules read:

```js
match /attendance/{attendanceId} {
  allow update, delete: if request.auth != null
                        && resource.data.userId == request.auth.uid;
}
```

If that is still what is deployed, **a user can delete their own records from
the browser**, and this is not a mystery — it is the app working as written.
`ADMIN_PANEL_PLAN.md` specified `allow delete: if false`, but confirm rather
than assume it shipped.

Report exactly what the console shows.

### A2. Find every delete path in the code

```
grep -rn "deleteDoc\|\.delete(\|recursiveDelete\|bulkWriter" src/ api/ scripts/
```

Look especially at `handleDelete` in `Dashboard.jsx`. Determine:

- Does it call `deleteDoc`, or overwrite the document with zero hours?
- Is it a single-day delete, or is there any "clear month" / "reset" action?
- Is there a confirmation step?
- Can it be triggered by a mis-click, a keyboard shortcut, or a double-tap?

If it hard-deletes a single day with no confirmation, 19 documents is 19
clicks — unlikely but possible. If any bulk action exists, that is almost
certainly the cause.

### A3. Check the scripts

`scripts/` contains Admin SDK scripts that bypass all rules. Check each for
anything that writes or deletes `attendance`. `backfillStats.cjs` only writes
`publicStats`, but verify rather than trust.

Also note: the repo was re-cloned recently (`attendance_portal` →
`IT-Departement-Attendance-Portal`). If any script was run against production
from either clone around 29–30 November, that is a candidate.

### A4. Fix it

Whatever A1–A3 turn up, the end state is:

1. `allow delete: if false` on `attendance` — deployed and covered by a rules
   test asserting an owner **cannot** delete their own record
2. Any UI delete replaced with a **soft delete**: set `hours: "0.00"`,
   `status: "Day Off"`, keep the document. Nothing in this app needs a record
   to physically disappear, and a surviving zero-hour document is itself
   evidence that someone was there.
3. If a bulk/clear action exists, remove it or put a typed confirmation on it

### A5. Add a consistency check

`publicStats.daysPresent` disagreeing with the actual record count is what
exposed this. Make that visible rather than accidental:

- On the admin dashboard, flag any staff member whose `publicStats` count for
  the selected month exceeds their actual worked-day count
- Include the same check in the nightly job (Part C) and record it in the
  snapshot metadata

**Do not proceed to Part B until A4 is done and deployed.**

---

## Part B — Monthly archive, downloadable from the site

### What it does

On the 2nd of each month, a server job generates last month's Excel sheets and
stores them permanently, outside Firebase. Users download past months from an
Archives page. Admin downloads the team sheet for any past month.

Because the file is a frozen snapshot, it survives later deletion of the source
records — which is the whole point.

### B1. Supabase Storage bucket

The project already uses Supabase Storage for avatars, with Firebase ID tokens
accepted via third-party auth. Reuse that setup.

Create a bucket named `archives`:

- **Private** (unlike `avatars`, which is public)
- No MIME restriction needed, or allow
  `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` and
  `application/json`

**Path convention:**

```
archives/{uid}/{YYYY-MM}.xlsx          per-staff monthly sheet
archives/_team/{YYYY-MM}.xlsx          team sheet (admin only)
archives/_snapshots/{YYYY-MM-DD}.json  nightly raw snapshot (Part C)
```

### B2. RLS policies

Follow the pattern already proven on `avatars`: use
`auth.jwt() ->> 'sub'`, **never `auth.uid()`** — Firebase UIDs are 28-character
strings, not UUIDs, and `auth.uid()` throws a cast error that surfaces as a
confusing policy violation.

The admin claim is on the Firebase token as `admin: true`, so it is readable in
RLS as `auth.jwt() ->> 'admin'`.

```sql
-- a user reads their own archived sheets
create policy "Users read own archives"
on storage.objects for select
to authenticated
using (
  bucket_id = 'archives'
  and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
);

-- admin reads everything in the bucket
create policy "Admin reads all archives"
on storage.objects for select
to authenticated
using (
  bucket_id = 'archives'
  and (auth.jwt() ->> 'admin') = 'true'
);
```

No insert/update/delete policies for `authenticated`. **Only the server writes
to this bucket**, using the Supabase service role key, which bypasses RLS.
Users and admin have read access and nothing more — an archive a user can
delete is not an archive.

### B3. Server-side Excel generation

`generateTimesheet.js` and `generateTeamTimesheet.js` were deliberately split
into a pure `build…Workbook(ExcelJS, …)` plus a thin `saveAs` wrapper. The pure
half runs unchanged in Node.

**Reuse those functions. Do not write a second implementation** — two copies of
the week-block and subtotal logic will drift, and the archived sheet must match
what the user downloads from the dashboard.

In the serverless function, call the pure builder and use
`workbook.xlsx.writeBuffer()` instead of `saveAs`.

### B4. The archive record

For each archived file, write a Firestore document so the app can list archives
without calling Supabase:

```
monthlyArchives/{uid}_{YYYY-MM}
{
  userId, month, path, bytes,
  daysPresent, totalHours,          // frozen at archive time
  createdAt
}
```

and for the team sheet:

```
monthlyArchives/_team_{YYYY-MM}
{ month, path, bytes, staffCount, createdAt }
```

Rules for the new collection:

```js
match /monthlyArchives/{archiveId} {
  allow read:  if isAdmin() || isOwner(resource.data.userId);
  allow write: if false;   // server only, via Admin SDK
}
```

`allow write: if false` is correct — the Admin SDK bypasses rules entirely, so
the server can still write. Nothing in the browser should ever touch this.

---

## Part C — Nightly raw snapshot

The monthly Excel archive is the deliverable. **The nightly snapshot is the
actual protection.** A monthly job running on 1 December would have captured
nothing for movindu, because his records were already gone.

### What it does

Every night, dump the raw `attendance` documents for the current and previous
month to `archives/_snapshots/{YYYY-MM-DD}.json` in Supabase Storage.

Raw documents, not a rendered sheet — so a restore is a direct write-back
rather than parsing a spreadsheet.

**Retention:** keep 60 days. Delete older snapshots in the same job. At roughly
40 KB per snapshot this is about 2.4 MB, comfortably inside Supabase's 1 GB
free tier.

### Snapshot contents

```json
{
  "takenAt": "2026-12-01T22:00:00.000Z",
  "months": ["2026-11", "2026-12"],
  "counts": { "<uid>": { "docs": 27, "worked": 15 } },
  "statsCheck": [
    { "uid": "...", "name": "...", "month": "2026-11",
      "claimed": 19, "actual": 0, "mismatch": true }
  ],
  "attendance": { "<docId>": { ...raw fields... } }
}
```

The `statsCheck` block is the A5 consistency check. If a mismatch appears,
something deleted records since the last run and the snapshot immediately
before it still holds them.

### Restore path

Write `scripts/restoreFromSnapshot.cjs`, taking a snapshot file and a
`--user` / `--month` filter:

- **Dry run by default.** Print what would be written; require `--confirm` to
  actually write.
- Never delete. Only write documents that are absent, unless `--overwrite`.
- Print a before/after document count.

A backup without a tested restore is a guess. Test it by restoring one
document into a scratch collection before trusting it.

---

## Part D — One daily cron, two jobs

Vercel Hobby limits cron frequency, and an existing job already runs at
`0 3 2 * *` for the SMS reminder. Rather than adding more schedules, use
**one daily endpoint that decides what to do based on the date**:

```
/api/daily-maintenance   schedule: "0 22 * * *"   (22:00 UTC = 03:30 Colombo)
```

Each run:

1. **Always** — take the nightly snapshot (Part C), prune snapshots older than
   60 days, run the `publicStats` consistency check
2. **If today is the 2nd** — generate and archive last month's per-staff and
   team Excel sheets (Part B), then run the existing SMS reminder logic

Keep the existing `/api/notify-missing-reports` endpoint callable on its own
for manual testing, and have the daily job invoke the same shared function
rather than duplicating it.

Secure it exactly as the existing cron is: `Authorization: Bearer ${CRON_SECRET}`,
returning 401 without it.

### New environment variables

Server-side only. **No `VITE_` prefix** — that prefix inlines a value into the
browser bundle, and the service role key bypasses every RLS policy.

| Key | Purpose |
| --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Server writes to the private `archives` bucket |
| `SUPABASE_URL` | Already exists as `VITE_SUPABASE_URL`; add an unprefixed copy for the server |

Set `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` are
already present from the SMS work.

> Reminder: `FIREBASE_PRIVATE_KEY` needs `.replace(/\\n/g, '\n')` when read —
> Vercel stores the newlines escaped, and `cert()` rejects the key without an
> obvious error.

---

## Part E — Archives page in the app

### For staff

A new page listing their archived months, read from `monthlyArchives` where
`userId == currentUser.uid`:

- Month, days present, total hours, archive date
- A **Download** button per row

Download flow: call `supabase.storage.from('archives').createSignedUrl(path, 60)`
from the client. The existing Supabase client already attaches the Firebase ID
token, so the RLS policies in B2 apply and a user can only sign URLs for their
own folder.

### For admin

The same page, plus:

- A team sheet row per month, from `monthlyArchives/_team_{month}`
- Any staff member's archived sheet for any month

### Empty state

Archives only exist from the first run of the job onward. Before that, the page
should say so plainly rather than looking broken. **December 2026 will be the
first archived month, generated on 2 January 2027.**

### What this does not do

It does not recover November for movindu, Kenula or Senuka. Nothing will. Say
so in the UI if a month predates the first archive, rather than showing an empty
row that looks like a bug.

---

## Part F — November, manually

Separate from the automation, and worth doing today:

1. Ask movindu and Kenula to check their Downloads folder for a November
   timesheet `.xlsx`. If either has one, that file holds real per-day data.
2. Abdullah's and Luqman's November data survives. Export the team sheet for
   November **now** and store it outside Firebase, before anything else
   touches that data.
3. Whatever the three can reconstruct, have them enter it — then immediately
   export and store it.

---

## Testing

**Rules:**

- DENY — owner deletes their own attendance record (the A4 fix)
- DENY — any client writes `monthlyArchives`
- ALLOW — owner reads their own `monthlyArchives`
- ALLOW — admin reads another user's `monthlyArchives`
- DENY — non-admin reads another user's `monthlyArchives`

**Storage RLS** — test in the Supabase SQL editor or from the browser:

- A user can sign a URL for their own archive path
- A user **cannot** sign a URL for another user's path
- Admin can sign a URL for any path
- No client can upload to or delete from `archives`

**The daily job:**

- Returns 401 without the cron secret
- Snapshot written, with correct document counts
- Snapshots older than 60 days pruned, newer ones kept
- Consistency check flags a deliberately introduced mismatch
- On the 2nd, archives are generated; on other days, they are not
- An archived sheet opens in Excel and matches the sheet the same user
  downloads from the dashboard for the same month
- A staff member with no records for the month produces a valid empty sheet,
  not a crash

**Restore script:**

- Dry run prints without writing
- `--confirm` writes
- Restored documents match the snapshot byte for byte on every field

---

## Milestones

| # | Milestone | Done when |
| --- | --- | --- |
| **A** | **Deletion stopped** | Deployed rules confirmed; delete path identified; `allow delete: if false` deployed with a passing test; UI delete is a soft delete |
| B | Supabase bucket + RLS | `archives` bucket private; policies applied; verified a user cannot read another's path |
| C | Nightly snapshot | `/api/daily-maintenance` writes a snapshot, prunes old ones, runs the consistency check |
| D | Restore script | Dry run and confirmed restore both tested against a scratch collection |
| E | Monthly archive | On the 2nd, per-staff and team sheets archived; `monthlyArchives` records written |
| F | Archives page | Staff download their own months; admin downloads any; empty state handled |
| G | Cron consolidation | One daily endpoint; SMS reminder folded in; old schedule removed from `vercel.json` |

**A before everything.** An archive is worth building only once the thing it is
archiving stops disappearing.

---

## Rules for Claude Code

1. Part A first. Do not start Part B until deletion is stopped and deployed.
2. Reuse the existing pure workbook builders. Do not reimplement the sheet.
3. Never hard-delete attendance. Soft delete only.
4. The `archives` bucket is server-write, client-read. No upload or delete
   policy for `authenticated`.
5. Supabase RLS uses `auth.jwt() ->> 'sub'`, never `auth.uid()`.
6. No `VITE_` prefix on any server-side secret.
7. `hours` is a string; `status` is `"Present"` or `"Day Off"`; the owner field
   is `userId`. Verify against live data before relying on any of it.
8. Build date keys from local components, never `toISOString()`.
9. Do not run any script that writes to production Firestore without asking.
10. Where this plan states a fact about deployed config, verify it in the
    console rather than trusting the document.
