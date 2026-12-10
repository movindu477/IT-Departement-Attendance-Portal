# Hours Calculation Fix + UI Cleanup

> **For Claude Code.** Two jobs: a pay-calculation bug that is underpaying
> staff, and a UI cleanup on both the staff and admin sides.
>
> **Part 1 and Part 2 are the priority.** Do them first, in order, and report
> before starting the UI work.
>
> **Back up before Part 2.** It rewrites every attendance record.

---

## Part 1 — The calculation bug

### What is wrong

The app computes a shift duration correctly, formats it as **hours.minutes**,
then multiplies that number by the hourly rate as if it were decimal hours.

Worked example from the live app:

```
IN 08:30   OUT 18:29        →  9 hours 59 minutes
app shows:  hours 9.59  ·  day pay Rs. 2,301.60     (9.59 × 240)
correct:    hours 9.98  ·  day pay Rs. 2,396.00     (9 + 59/60 = 9.9833 × 240)
```

`9.59` means nine hours fifty-nine minutes. The code reads it as "nine point
five nine hours". Minutes are being divided by 100 instead of 60.

**Underpayment per day = minutes past the hour × 1.60 LKR** (at Rs. 240/hr):

| Minutes | Lost per day |
| --- | --- |
| 07 | Rs. 11.20 |
| 30 | Rs. 48.00 |
| 59 | Rs. 94.40 |

Roughly Rs. 1,000 per person per month.

### It is not only the day card

The same wrong value propagates everywhere, because `hours` is stored as a
hours.minutes string and then summed:

- `attendance.{doc}.salary` — the frozen per-day figure
- Dashboard summary cards — "Monthly Hours 63.74" and "Total Earnings 15,298"
  (63.74 × 240 = 15,297.60)
- `publicStats` totals
- Admin dashboard: weekday hours, weekend hours, total hours, est. pay
- `generateTimesheet.js` and `generateTeamTimesheet.js` — the `SUM()` formulas
  and the grand total

Summing hours.minutes values is broken in a second way: minutes never carry.
`9.59 + 9.59 = 19.18`, which is neither 19h58m nor valid in any notation. The
longer the month, the further the totals drift.

### The fix

**Store minutes as an integer** as the single source of truth. Derive
everything else from it:

```js
const minutes = diffMinutes(checkIn, checkOut);   // integer, source of truth
const decimalHours = minutes / 60;                 // for pay and for summing
const display = `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
const pay = Math.round(decimalHours * rate * 100) / 100;
```

Add a `minutes` field to the attendance document. Keep `hours` for backward
compatibility, but write it as **decimal hours** (`"9.98"`), not hours.minutes,
and treat `minutes` as authoritative wherever both exist.

Never sum a hours.minutes value anywhere.

### Display

Showing `9.59` next to a figure derived from `9.98` will confuse people. Show
both, with the unit explicit:

```
Hours      9h 59m  (9.98 hrs)
Day pay    Rs. 2,396.00
```

Apply the same to the Excel exports: the hours column must hold **decimal
hours**, since those cells are summed by `SUM()` formulas and multiplied by the
rate.

---

## Part 2 — Recompute existing data

Everyone's stored `hours` and `salary` are wrong. Recompute them from the times
people actually entered.

### What may and may not change

| Field | Treatment |
| --- | --- |
| `checkIn`, `checkOut` | **Source of truth. Never modify.** |
| `date`, `dayOfWeek`, `status`, `reason`, `userId` | **Never modify.** |
| `hours` | Recompute from checkIn/checkOut |
| `minutes` | Add, computed from checkIn/checkOut |
| `salary` | Recompute from minutes and that user's rate |

Nothing a user typed is touched. Only the derived figures are corrected. No
document is deleted, and no document is created.

### Steps

**2.1 — Back up first.**

```
node scripts/backupFirestore.cjs
```

Confirm the document count and that the file is readable before continuing. If
`backupFirestore.cjs` is not in this repo, say so and stop — do not proceed
without a backup.

**2.2 — Write `scripts/recomputeHours.cjs`**, against firebase-admin v14
modular entry points to match the other scripts.

- **Dry run by default.** Print a table of every record that would change: uid,
  date, checkIn, checkOut, old hours → new hours, old salary → new salary.
  Print the total difference per user.
- Require `--confirm` to write.
- Support `--user <uid>` and `--month <YYYY-MM>` to scope a run.
- Read each user's rate from `userPrivate/{uid}.hourlyRate`. If a rate is
  missing, **skip that user and report it** — do not assume 240.
- Skip records where `checkIn` or `checkOut` is empty, or `status` is
  `"Day Off"`. Those have zero hours either way.
- Use `set(..., { merge: true })`, never `update()` — some documents may be
  missing fields.
- Print before/after totals per user so the change is auditable.

**2.3 — Run the dry run and show me the output before confirming.**
This changes what people are paid. I want to see the numbers first.

**2.4 — After the write, rebuild `publicStats`** for every affected month, so
the stored day counts and the admin dashboard agree with the corrected data.

**2.5 — Verify** that the dashboard summary, the admin table and a fresh Excel
export all show the same figures for the same person and month.

---

## Part 3 — Staff UI cleanup

The staff dashboard has accumulated controls that do nothing or duplicate each
other. Remove them.

### Remove

- **Headphone / support icon** above the logout button in the left sidebar
- **Notification bell** in the top right
- **Insights** nav link
- **Schedule** nav link
- **Checkbox column** in the Attendance Overview table
- **Action column** and its three-dot menus in that table
- The **undo / redo arrows** on the Staff details card, unless they are wired to
  something real — check before removing

### The sidebar duplicates the top nav

The left rail and the top nav point at the same places. Keeping both is the
real redundancy. Audit every sidebar icon: what route does it go to, and is
that route also in the top nav?

Then tell me which you recommend keeping — one or the other — rather than
trimming both halfway. I will decide.

### Nav links

For each remaining link, check whether its route renders anything real or is a
placeholder. Remove placeholders. Report what **Workspace** actually does — I
am not sure it earns its place.

What the staff side genuinely needs: mark attendance, see their own month,
download or find their sheets. Everything else is decoration.

---

## Part 4 — Admin UI review

Same pass on the admin side, but **report before removing**. The admin panel is
newer and I do not want working features stripped by mistake.

List anything that is decorative, duplicated, non-functional or a placeholder,
and recommend what to cut. I will confirm.

---

## Part 5 — Future-dated entries

The dashboard shows movindu "Last Logged 2026-12-11" — tomorrow. A stray
`2026-09-07` record appeared the same way in September.

The calendar lets people save entries for future dates. Block it: a date later
than today should be rejected at save time, with a clear message.

Leave existing future-dated records alone. Just report which ones exist.

---

## Constraints

1. **Never modify** `checkIn`, `checkOut`, `date`, `status`, `reason` or
   `userId`. Those are what people entered.
2. **Never delete** an attendance record. Deletion is already blocked by the
   Firestore rules (`allow delete: if false`); do not work around it.
3. Back up before any write to production.
4. Dry run first, show me the output, write only after I confirm.
5. `hours` is currently a **string**; `status` is `"Present"` or `"Day Off"`;
   the owner field is `userId`. Verify against live data before relying on it.
6. Build date keys from local components, never `toISOString()` — the timezone
   is UTC+5:30 and an evening entry rolls to the next day.

---

## Testing

**Calculation:**

- `08:30 → 18:29` gives 599 minutes, 9.98 hours, Rs. 2,396.00 at Rs. 240/hr
- `08:20 → 19:00` gives 640 minutes, 10.67 hours, Rs. 2,560.00
- `08:32 → 17:39` gives 547 minutes, 9.12 hours, Rs. 2,188.00
- A shift crossing midnight behaves sensibly, or is rejected
- Five identical 9h59m days total 49.92 hours, not 47.95
- Zero-hour and Day Off records produce 0 hours and Rs. 0

**Export:**

- The hours column holds decimal hours
- `SUM()` of a week matches the sum of its days
- The grand total matches hours × rate
- A person's exported total matches their dashboard total

**Recompute script:**

- Dry run writes nothing
- `checkIn` and `checkOut` are byte-identical before and after
- Record count is unchanged
- A user with no `hourlyRate` is skipped and reported

**UI:**

- Build and lint clean
- Every removed control is gone from both the DOM and the code, not just hidden
- No dead imports or unreachable routes left behind

Run `npm run build`, `npx eslint src` and `npm run test:rules` before reporting.

---

## Deadline

The first real archive runs on **2 January**, generating December's sheets. If
the calculation is still wrong then, December's figures get frozen in Supabase
permanently.

Parts 1 and 2 need to be done before that.
