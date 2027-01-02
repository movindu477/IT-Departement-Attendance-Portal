// api/_lib/reminders.js
// -----------------------------------------------------------------
//  Month-end emails, sent from /api/daily-maintenance (Colombo dates):
//
//    last day of the month  'month-closing'     staff with worked days that
//                                               month: check entries are complete
//    1st of the month       'sheet-ready'       staff with worked days last
//                                               month: their OWN sheet attached,
//                                               from the archive made minutes
//                                               earlier in the same run
//    1st of the month       'team-sheet-ready'  admins (Auth admin claim): the
//                                               team sheet is in Archives - a
//                                               link only, never attached
//
//  Recipients come from Firebase Auth (see authUsers.js), never a Firestore
//  field. Staff emails skip admins, disabled logins, anyone with
//  users/{uid}.active == false and anyone with no worked days. The admin email
//  goes only to logins with the admin custom claim (users/{uid}.role is
//  self-writable, so it never grants this). Everyone already sent a reminder
//  (reminderLog) is skipped, so a second run on the same day sends nothing twice.
//
//  reminderLog records every attempt, not only successes:
//    {kind}_{month}_{uid}         one per person: status 'sending' is written
//                                 BEFORE the email goes out, then 'sent' or
//                                 'failed' (with the error). 'failed' is
//                                 retried on the next run; 'sending' means a
//                                 run stopped mid-send, so it is not resent
//                                 automatically (it may have arrived).
//    run_{kind}_{month}_{dateKey} one per cron run that had a reminder due:
//                                 'started', then 'finished' or 'failed' with
//                                 the error - written even when the run fails
//                                 before reaching anyone.
//
//  Only ever attaches the recipient's OWN sheet - see sheetAttachment().
//  The team sheet holds everyone's pay and is never attached to anything:
//  'team-sheet-ready' is built without attachments and sendChecked() refuses
//  any attachment on it.
//
//  Every send, skip and failure is returned for the cron's JSON response;
//  one failed send never stops the rest.
// -----------------------------------------------------------------

export const MONTH_CLOSING = 'month-closing';
export const SHEET_READY = 'sheet-ready';
export const TEAM_SHEET_READY = 'team-sheet-ready';
export const REMINDER_KINDS = [MONTH_CLOSING, SHEET_READY, TEAM_SHEET_READY];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

/**
 * Which emails are due today, in send order, given the cron's
 * colomboCalendar() (see colomboDate.js - the only place "today" is decided).
 */
export function remindersDue({ day, isLastDayOfMonth, currentMonth, prevMonth }) {
  if (isLastDayOfMonth) return [{ kind: MONTH_CLOSING, month: currentMonth }];
  if (day === 1) return [{ kind: SHEET_READY, month: prevMonth }, { kind: TEAM_SHEET_READY, month: prevMonth }];
  return [];
}

/** reminderLog id of one cron run's record for a reminder kind and month. */
export const reminderRunId = (kind, month, dateKey) => `run_${kind}_${month}_${dateKey}`;

/** reminderLog id of one person's entry for a reminder kind and month. */
export const reminderEntryId = (kind, month, uid) => `${kind}_${month}_${uid}`;

const monthLabel = (month) => {
  const [y, m] = month.split('-').map(Number);
  return { name: MONTHS[m - 1], full: `${MONTHS[m - 1]} ${y}`, year: y };
};

const capitalise = (word) => word.charAt(0).toUpperCase() + word.slice(1);

/** e.g. ('movindu', '2026-11') -> 'Movindu_November_2026_Timesheet.xlsx' */
export function reminderFileName(name, month) {
  const { name: monthName, year } = monthLabel(month);
  const who = String(name || 'Staff').trim().split(/\s+/).map(capitalise).join('_')
    .replace(/[^\p{L}\p{N}_-]/gu, '') || 'Staff';
  return `${who}_${monthName}_${year}_Timesheet.xlsx`;
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function button(href, label, primary) {
  const colours = primary ? 'background:#4A90E2;color:#ffffff;' : 'background:#E4E7EC;color:#1A1D21;';
  return `<a href="${escapeHtml(href)}" style="display:inline-block;${colours}padding:10px 18px;border-radius:8px;`
    + `font:600 14px Arial,Helvetica,sans-serif;text-decoration:none;margin:0 8px 8px 0">${escapeHtml(label)}</a>`;
}

/** Subject, plain text and HTML for one reminder. */
export function buildReminderEmail({ kind, month, firstName, portalUrl, attached }) {
  const base = portalUrl.replace(/\/+$/, '');
  const links = [{ label: 'Open the portal', href: `${base}/` }];
  const { full, name: monthName } = monthLabel(month);
  const hi = `Hi ${firstName || 'there'},`;
  let subject;
  let paragraphs;

  if (kind === MONTH_CLOSING) {
    subject = `${monthName} closes today - check your attendance entries`;
    paragraphs = [
      `Today is the last day of ${full}. Please check your attendance entries for ${monthName} are complete before the month closes.`,
      'Your timesheet is archived automatically early tomorrow morning, on the 1st.',
    ];
  } else if (kind === TEAM_SHEET_READY) {
    subject = `The ${full} team sheet is ready`;
    paragraphs = [
      `${monthName} has closed, and the ${full} team timesheet has been generated.`,
      "It's in Archives in the portal. It isn't attached to this email because it contains everyone's pay.",
      'If anyone fills in a missing day, it is regenerated automatically on the 4th.',
    ];
    links.length = 0;
    links.push({ label: 'Open team archives', href: `${base}/admin/archives` });
  } else {
    subject = `Your ${full} timesheet`;
    paragraphs = attached
      ? [`${monthName} has closed. Your ${full} timesheet is attached.`,
        "It's also saved in Archives in the portal, so you can download it again whenever you need it."]
      : [`${monthName} has closed. Your ${full} timesheet is saved in Archives in the portal.`,
        "We couldn't attach it to this email, so please download it from Archives."];
    links.push({ label: 'View archives', href: `${base}/archives` });
  }

  const footer = 'This is an automatic message from the IT Attendance Portal.';
  const text = [hi, '', ...paragraphs.flatMap((p) => [p, '']),
    ...links.map((l) => `${l.label}: ${l.href}`), '', footer].join('\n');
  const p = (s, style = '') => `<p style="margin:0 0 14px;${style}">${escapeHtml(s)}</p>`;
  const html = '<div style="font:15px/1.5 Arial,Helvetica,sans-serif;color:#1A1D21;max-width:560px">'
    + p(hi) + paragraphs.map((s) => p(s)).join('')
    + `<div style="margin:20px 0 12px">${links.map((l, i) => button(l.href, l.label, i === 0)).join('')}</div>`
    + p(footer, 'font-size:12px;color:#6B7280') + '</div>';

  return { subject, text, html };
}

/**
 * The recipient's own sheet for `month`, or null if it is missing.
 * Reads only archiveFiles/{uid}_{month} and refuses any document that is not
 * owned by that uid - the team sheet (_team_*) has no userId, so it can never
 * pass this check.
 */
export async function sheetAttachment(db, uid, month, name) {
  const snap = await db.collection('archiveFiles').doc(`${uid}_${month}`).get();
  if (!snap.exists) return { attachment: null, note: `archiveFiles/${uid}_${month} is missing` };
  const data = snap.data();
  if (data.userId !== uid || !data.base64) {
    throw new Error(`archiveFiles/${uid}_${month} is not ${uid}'s own sheet; refusing to attach it`);
  }
  return {
    attachment: {
      filename: reminderFileName(name, month),
      content: Buffer.from(data.base64, 'base64'),
      contentType: data.contentType,
    },
    note: null,
  };
}

async function listAllAuthUsers(auth) {
  const users = [];
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    users.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);
  return users;
}

/**
 * The one way a reminder is sent. The team sheet holds everyone's pay, so the
 * admin email may never carry an attachment - refused here, not just omitted.
 */
export async function sendChecked(sendEmail, kind, message) {
  if (kind === TEAM_SHEET_READY && message.attachments?.length) {
    throw new Error('Refusing to attach anything to the team-sheet email: the team sheet holds everyone\'s pay.');
  }
  return sendEmail(message);
}

const nameOf = (profile, authUser) =>
  profile?.name?.trim() || authUser?.displayName?.trim() || authUser?.email?.split('@')[0] || null;
const firstNameOf = (name) => (name ? capitalise(name.split(/\s+/)[0]) : null);

/**
 * Sends one reminder kind for one month to everyone due it.
 * `workedDays(uid)` -> worked-day count for that uid in `month`.
 */
export async function runMonthReminders({
  db, auth, kind, month, portalUrl, sendEmail, workedDays, serverTimestamp,
}) {
  if (!REMINDER_KINDS.includes(kind)) throw new Error(`Unknown reminder kind ${kind}`);
  if (!portalUrl) throw new Error('No portal URL (PORTAL_URL or VERCEL_PROJECT_PRODUCTION_URL) for the email buttons.');

  const [authUsers, usersSnap] = await Promise.all([
    listAllAuthUsers(auth),
    db.collection('users').get(),
  ]);
  const profiles = new Map(usersSnap.docs.map((d) => [d.id, d.data()]));
  const forAdmins = kind === TEAM_SHEET_READY;

  const result = { kind, month, sent: [], skipped: [], failed: [] };
  const authUids = new Set();

  for (const user of authUsers) {
    authUids.add(user.uid);
    const profile = profiles.get(user.uid);
    const name = nameOf(profile, user);
    const entry = { uid: user.uid, name, to: user.email || null };

    try {
      const adminClaim = user.customClaims?.admin === true;
      let reason = null;
      if (forAdmins) {
        // Only the Auth claim makes someone an admin here
        if (!adminClaim) reason = 'not an admin';
        else if (user.disabled) reason = 'login disabled';
        else if (!user.email) reason = 'no email on the login';
      } else if (adminClaim || profile?.role === 'admin') reason = 'admin';
      else if (user.disabled) reason = 'login disabled';
      else if (profile?.active === false) reason = 'inactive';
      else if (!user.email) reason = 'no email on the login';
      else if (!(workedDays(user.uid) > 0)) reason = `no worked days in ${month}`;

      const logRef = db.collection('reminderLog').doc(reminderEntryId(kind, month, user.uid));
      let previous = null;
      if (!reason) {
        const snap = await logRef.get();
        previous = snap.exists ? snap.data() : null;
        // Entries from before attempts were logged have sentAt and no status
        if (previous?.status === 'sent' || (previous && !previous.status && previous.sentAt)) {
          reason = 'already sent';
        } else if (previous?.status === 'sending') {
          reason = 'an earlier attempt stopped mid-send and may have arrived; not resent automatically';
        }
      }
      if (reason) {
        result.skipped.push({ ...entry, reason });
        continue;
      }

      // Recorded before sending: if this write fails, nothing is sent, so a
      // send can never happen without a trace
      try {
        await logRef.set({
          uid: user.uid,
          kind,
          month,
          to: user.email,
          status: 'sending',
          attempts: (Number(previous?.attempts) || 0) + 1,
          lastAttemptAt: serverTimestamp(),
          error: null,
        }, { merge: true });
      } catch (err) {
        throw new Error(`could not record the attempt in reminderLog, so it was not sent: ${err.message}`, { cause: err });
      }

      let sent;
      try {
        const { attachment, note } = kind === SHEET_READY
          ? await sheetAttachment(db, user.uid, month, name)
          : { attachment: null, note: null };
        const email = buildReminderEmail({ kind, month, firstName: firstNameOf(name), portalUrl, attached: !!attachment });
        const { messageId } = await sendChecked(sendEmail, kind, { to: user.email, ...email, attachments: attachment ? [attachment] : [] });
        sent = { ...entry, attachment: attachment?.filename ?? null, messageId };
        if (note) sent.note = `${note}; sent without the attachment`;
      } catch (err) {
        const error = err.message || String(err);
        try {
          await logRef.set({ status: 'failed', error, failedAt: serverTimestamp() }, { merge: true });
        } catch (logErr) {
          result.failed.push({ ...entry, error, note: `failure not recorded in reminderLog: ${logErr.message}` });
          continue;
        }
        result.failed.push({ ...entry, error });
        continue;
      }

      try {
        await logRef.set({
          status: 'sent',
          sentAt: serverTimestamp(),
          attachment: sent.attachment,
          messageId: sent.messageId ?? null,
          error: null,
        }, { merge: true });
      } catch (err) {
        // Left at 'sending', so a later run will not send it twice
        sent.note = [sent.note, `sent, but not marked sent in reminderLog: ${err.message}`].filter(Boolean).join('; ');
      }
      result.sent.push(sent);
    } catch (err) {
      result.failed.push({ ...entry, error: err.message || String(err) });
    }
  }

  // Worked days recorded against someone with no login at all
  for (const [uid, profile] of profiles) {
    if (!forAdmins && !authUids.has(uid) && profile.role !== 'admin' && workedDays(uid) > 0) {
      result.skipped.push({ uid, name: nameOf(profile), to: null, reason: 'no login account' });
    }
  }

  return result;
}

/**
 * ?testEmail=: one email to `to` only - no reminderLog entry, nobody else
 * contacted. With `uid`, it is that person's email (their name, and for
 * sheet-ready their own sheet attached); without, a generic one.
 */
export async function sendTestReminder({ db, to, kind, month, uid, portalUrl, sendEmail }) {
  if (!portalUrl) throw new Error('No portal URL (PORTAL_URL or VERCEL_PROJECT_PRODUCTION_URL) for the email buttons.');
  let name = null;
  if (uid) {
    const profile = await db.collection('users').doc(uid).get();
    if (!profile.exists) throw new Error(`users/${uid} does not exist`);
    name = nameOf(profile.data());
  }
  const { attachment, note } = kind === SHEET_READY && uid
    ? await sheetAttachment(db, uid, month, name)
    : { attachment: null, note: kind === SHEET_READY ? 'no testUser given, so no sheet to attach' : null };
  const email = buildReminderEmail({ kind, month, firstName: firstNameOf(name), portalUrl, attached: !!attachment });
  const { messageId } = await sendChecked(sendEmail, kind, { to, ...email, attachments: attachment ? [attachment] : [] });
  return { test: true, kind, month, to, uid: uid ?? null, subject: email.subject, attachment: attachment?.filename ?? null, note, messageId };
}
