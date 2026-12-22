# Drop Supabase · Month-End Reminders · Archive Improvements

> **For Claude Code.** Three jobs: remove the Supabase dependency entirely,
> add a month-end reminder (in-app and by email), and improve the Archives
> section on both the staff and admin sides.
>
> Everything stays on the **Firebase Spark (free) plan**. No Blaze, no Cloud
> Functions. Server-side work runs on the existing Vercel cron.
>
> **Nothing in this plan deletes attendance data.** See Part 0.

---

## Part 0 — What this plan deliberately does not do

A one-week retention policy was considered and rejected. Recording the reasoning
so it is not revisited:

**Storage is not a constraint.** Spark allows 1 GiB. Seven staff produce about
210 attendance documents a month, roughly 2.5 MB a year including indexes. That
is about 430 years of headroom. Reads are similarly unconstrained — a full
month loaded by the admin costs ~210 of a 50,000/day allowance.

**Deleting would have blocked the pay fix.** The 10 December recompute
corrected 65 records worth Rs. 2,372.80 of underpayment, reaching back to May.
It worked only because `checkIn` and `checkOut` still existed. Under a one-week
policy those records would have been gone and the error undetectable.

**Payroll records are usually retained for years** for audit and dispute. Worth
confirming against APIIT policy, but a week is certainly not it.

So: `attendance` documents are kept indefinitely. The Firestore rule
`allow delete: if false` stays. Do not add any scheduled deletion of
attendance, `publicStats` or `monthlyArchives`.

---

## Part 1 — Remove Supabase

Supabase currently does two things: it stores archived `.xlsx` files, and it
stores avatar images. Both move or go.

### 1.1 Archives move into Firestore

An archived sheet is 10–30 KB. Base64 adds about a third, so roughly 15–40 KB.
The Firestore document limit is 1 MiB, so a sheet fits comfortably.

**Split across two collections** so listing archives does not pull file bytes:

```
monthlyArchives/{uid}_{YYYY-MM}      metadata only — listed on the page
  { userId, month, bytes, daysPresent, totalHours, createdAt }

archiveFiles/{uid}_{YYYY-MM}         the file itself — fetched on download
  { userId, month, filename, contentType, base64, createdAt }
```

And for the team sheet:

```
monthlyArchives/_team_{YYYY-MM}
archiveFiles/_team_{YYYY-MM}
```

Firestore bills per document read, so keeping the bytes in a separate document
means rendering a twelve-month list costs twelve small reads, not twelve
40 KB ones.

**Rules** for the new collection, matching `monthlyArchives`:

```js
match /archiveFiles/{archiveId} {
  allow read:  if isAdmin() || isOwner(resource.data.userId);
  allow write: if false;   // server only — the Admin SDK bypasses rules
}
```

A `_team_` document has no `userId`, so admin-only applies there. Add rules
tests covering owner read, admin read, non-owner denial and client-write denial.

**Download flow** in the browser: fetch the document, decode base64 to a Blob,
hand it to `saveAs`. No signed URLs, no second service.

### 1.2 Snapshots move into Firestore

The nightly raw snapshot also lives in Supabase today. Move it to:

```
snapshots/{YYYY-MM-DD}
  { takenAt, months, counts, statsCheck, attendance, bytes }
```

At ~22 KB each and 60 days of retention that is about 1.3 MB. Keep the 60-day
prune. Rules: `allow read, write: if false` — this is server-only in both
directions; nothing in the browser should ever touch it.

### 1.3 Migrate what already exists

Write `scripts/migrateArchivesToFirestore.cjs`:

- Read every object in the Supabase `archives` bucket
- Write each into `archiveFiles` / `snapshots` with the same keys
- **Dry run by default**, `--confirm` to write
- Print a per-file before/after comparison and a byte-count check
- Do not delete anything from Supabase — leave the bucket intact until I have
  verified the Firestore copies open correctly

### 1.4 Remove avatar upload

- Delete `uploadAvatar.js`, `AvatarUpload.jsx` and `imageResize.js`
- `Avatar.jsx` keeps working: it already falls back to initials when
  `photoURL` is absent
- Leave the `photoURL` field on existing `users` documents alone. Those point
  at Supabase URLs that will stop resolving once the project is deleted;
  `Avatar.jsx` should treat a failed image load as "no photo" and show initials
  rather than a broken image

### 1.5 Remove the dependency

- Delete `src/supabase.js`
- `npm uninstall @supabase/supabase-js`
- Remove `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from `.env` and
  `.env.example`
- Remove `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` usage from
  `api/daily-maintenance.js`

**Do not delete the Supabase project or its Vercel variables yet.** That is a
manual step for me, after I have confirmed the migrated archives download and
open correctly.

---

## Part 2 — Month-end reminder in the app

Not a warning about data loss — nothing is lost. A reminder that the month is
closing and the sheet is ready.

**Show a banner on the staff dashboard** when all of these hold:

- It is the last 3 days of the month, **or** the first 7 days of the new month
- The person has no `monthlyReports` document for the month in question
- They have at least one worked day that month

Wording, for the first week of the new month:

> **November is ready to download.** Your timesheet has been archived
> automatically — download it from Archives whenever you need it.
> [ Download now ] [ Go to Archives ]

For the last days of the month:

> **December closes in 2 days.** Check your entries are complete. Your sheet
> is archived automatically on the 2nd.

Dismissible, and the dismissal remembered per month in `localStorage` with a
try/catch, so it does not nag after the person has read it.

**Do not** tell people data will be erased. It will not be.

---

## Part 3 — Email reminder

Sent from the existing Vercel cron, to the email on each person's Firebase Auth
account.

### 3.1 Provider

Outlook SMTP with a password is not a viable base: Microsoft disables Basic
auth for SMTP client submission by default at the end of December 2026, and
most institutional tenants have already turned it off.

Use **Gmail SMTP with an app password**. It needs no new vendor, costs nothing,
and seven emails a month is far inside any limit. Requires 2-Step Verification
on the sending account.

Abstract the send behind a single `sendEmail(to, subject, text, html)` function
so the provider can be swapped without touching the rest.

### 3.2 Schedule

Fold into the existing `/api/daily-maintenance` rather than adding a second
cron. Two sends:

| When | To whom | Message |
|---|---|---|
| Last day of the month | Everyone with worked days that month | Month closes today; check your entries are complete |
| 3rd of the month | Anyone with no `monthlyReports` doc for last month | Last month's sheet is archived and ready to download |

The 3rd, not the 2nd — the archive runs on the 2nd, so the sheet exists by
then and the email can link straight to it.

Recipients come from each user's Firebase Auth email via the Admin SDK, not
from a field in Firestore, so it cannot drift.

Skip the admin account. Skip anyone with no worked days. Log every send and
failure in the cron's JSON response.

### 3.3 Environment variables

Server-side only, no `VITE_` prefix:

| Key | Purpose |
|---|---|
| `GMAIL_USER` | The sending address |
| `GMAIL_APP_PASSWORD` | 16-character app password (Secret) |

---

## Part 4 — Archives improvements

### Staff side

The page exists. Make sure it:

- Lists every archived month, newest first, with days present and total hours
- Downloads from Firestore now rather than Supabase
- States plainly that archives start from December 2026 and earlier months were
  never archived — no empty rows that look like a bug

### Admin side

This is what you asked for and it is mostly built. Make sure the admin can:

- **Pick any month** and download the team sheet for it
- **Pick any one person** and download their individual sheet for any month
- See at a glance who has and has not downloaded their own sheet, from
  `monthlyReports`

Add a month selector to the Archives page — the admin month-selector gap noted
earlier applies here too.

---

## Manual steps (for me, not Claude Code)

1. Create the Gmail app password: Google Account → Security → 2-Step
   Verification → App passwords
2. Add `GMAIL_USER` and `GMAIL_APP_PASSWORD` in Vercel, all three environments
3. After migration is verified, remove `SUPABASE_*` variables from Vercel
4. After that, delete the Supabase project

---

## Testing

**Migration:**

- Dry run writes nothing
- Every Supabase object has a matching Firestore document
- Byte counts match
- A migrated sheet downloads and opens in Excel with the right figures

**Archives:**

- A staff member sees only their own months
- A staff member cannot read another person's `archiveFiles` document
- Admin sees everyone's plus the team sheets
- Download produces a valid `.xlsx`

**Email:**

- Last-day send goes only to people with worked days
- 3rd-of-month send goes only to people with no `monthlyReports` doc
- Admin is excluded
- A failed send is logged and does not abort the rest of the run
- Test with one recipient first — do not send to all seven on the first run

**Rules:** `npm run test:rules` passes, including the new `archiveFiles` and
`snapshots` cases.

**Build:** `npm run build` and `npx eslint src` clean. No `@supabase` import
left anywhere in `src/` or `api/`.

---

## Milestones

| # | Milestone | Done when |
| --- | --- | --- |
| S1 | Archives in Firestore | New collections, rules, tests; the archive job writes there |
| S2 | Migration | Existing Supabase objects copied and verified; Supabase untouched |
| S3 | Supabase removed from code | No import left; avatars fall back to initials; build clean |
| S4 | In-app reminder | Banner on the right days, dismissible, no data-loss wording |
| S5 | Email reminder | Both sends working, tested to one recipient first |
| S6 | Archives UI | Month selector and per-person download on the admin side |

Do S1 and S2 before S3 — do not remove the Supabase client until the migrated
archives have been verified.

---

## Constraints

1. **Never delete attendance, publicStats or monthlyArchives.** No scheduled
   cleanup of any of them.
2. `allow delete: if false` stays on `attendance`.
3. Do not delete anything from Supabase. That is manual, after verification.
4. Dry run first on anything that writes to production; show me the output.
5. No `VITE_` prefix on any server-side secret.
6. `hours` is decimal since the 10 December fix; `minutes` is the source of
   truth. Do not reintroduce hours.minutes anywhere.
7. Build date keys from local components, never `toISOString()` — UTC+5:30.
8. Do not commit or push. I will.
