// api/_lib/sendEmail.js
// -----------------------------------------------------------------
//  The one place email leaves the system. Everything else calls
//  sendEmail(), so swapping Gmail for another provider changes only this
//  file. (Files under api/_lib are not deployed as endpoints.)
//
//  Gmail SMTP with an app password, server-side only:
//    GMAIL_USER          the sending address
//    GMAIL_APP_PASSWORD  16-character app password (Google shows it with
//                        spaces; they are stripped here)
// -----------------------------------------------------------------

import nodemailer from 'nodemailer';

let transport = null;

function getTransport() {
  if (transport) return transport;
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, '');
  if (!user || !pass) {
    throw new Error('GMAIL_USER and GMAIL_APP_PASSWORD must be set to send email.');
  }
  transport = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user, pass },
  });
  return transport;
}

/**
 * Sends one email. Throws if it was not accepted.
 *
 * @param {{
 *   to: string,
 *   subject: string,
 *   text: string,
 *   html?: string,
 *   attachments?: Array<{ filename: string, content: Buffer, contentType?: string }>
 * }} message
 * @returns {Promise<{ messageId: string }>}
 */
export async function sendEmail({ to, subject, text, html, attachments = [] }) {
  if (!to || !subject || !text) throw new Error('sendEmail needs to, subject and text.');

  const info = await getTransport().sendMail({
    from: { name: 'IT Attendance Portal', address: process.env.GMAIL_USER },
    to,
    subject,
    text,
    html,
    attachments: attachments.map(({ filename, content, contentType }) => ({ filename, content, contentType })),
  });

  if (info.rejected?.length) throw new Error(`Rejected by the mail server: ${info.rejected.join(', ')}`);
  return { messageId: info.messageId };
}
