import React, { useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { AlertCircle, ArrowLeft, Mail, MailCheck } from 'lucide-react';
import { auth } from '../../firebase';
import { resetErrorMessage } from '../../utils/passwordReset';

const ForgotPassword = ({ initialEmail = '', onBack, fieldBox, fieldInput }) => {
  const [email, setEmail] = useState(initialEmail);
  const [status, setStatus] = useState('idle'); // idle | sending | sent
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    const address = email.trim();
    if (!address) {
      setError('Enter the email address you sign in with.');
      return;
    }
    // Format only - says nothing about whether an account exists
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setError(resetErrorMessage('auth/invalid-email'));
      return;
    }
    setError('');
    setStatus('sending');
    try {
      if (!auth) throw Object.assign(new Error('Auth unavailable'), { code: 'auth/unavailable' });
      await sendPasswordResetEmail(auth, address);
      setSentTo(address);
      setStatus('sent');
    } catch (err) {
      const message = resetErrorMessage(err?.code);
      if (message === null) {
        setSentTo(address);
        setStatus('sent');
      } else {
        if (!['auth/invalid-email', 'auth/missing-email', 'auth/too-many-requests'].includes(err?.code)) {
          console.warn('Password reset failed:', err?.code || err);
        }
        setError(message);
        setStatus('idle');
      }
    }
  };

  if (status === 'sent') {
    return (
      <div role="status">
        <div className="w-11 h-11 rounded-full flex items-center justify-center bg-(--ok-bg) text-(--ok-text) mb-4">
          <MailCheck className="w-5 h-5" aria-hidden="true" />
        </div>
        <h1 className="text-[26px] leading-tight font-bold tracking-tight text-(--heading)">Check your email</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-(--muted)">
          If an account exists for <span className="font-semibold text-(--text) break-all">{sentTo}</span>,
          we’ve sent a link to reset its password. It can take a few minutes to arrive, so check your spam
          folder too.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="mt-7 w-full h-11 rounded-[10px] bg-(--btn) hover:bg-(--btn-hover) text-(--btn-text) text-[14px] font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--field-focus)"
        >
          Back to sign in
        </button>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-[26px] leading-tight font-bold tracking-tight text-(--heading)">Reset your password</h1>
      <p className="mt-1.5 text-[14px] leading-relaxed text-(--muted)">
        Enter the email you sign in with and we’ll send you a link to choose a new password.
      </p>

      {error && (
        <div role="alert" className="mt-5 flex items-start gap-2 p-3 rounded-[10px] border border-(--error-border) bg-(--error-bg) text-(--error-text)">
          <AlertCircle className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
          <p className="text-[12.5px] leading-relaxed">{error}</p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-7" noValidate>
        <label htmlFor="reset-email" className="block text-[13px] font-semibold text-(--label) mb-1.5">
          Email
        </label>
        <div className={fieldBox}>
          <Mail className="w-4 h-4 shrink-0 text-(--icon)" strokeWidth={1.8} aria-hidden="true" />
          <input
            id="reset-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            autoFocus
            className={fieldInput}
          />
        </div>

        <button
          type="submit"
          disabled={status === 'sending'}
          className="mt-6 w-full h-11 rounded-[10px] bg-(--btn) hover:bg-(--btn-hover) text-(--btn-text) text-[14px] font-semibold flex items-center justify-center transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--field-focus)"
        >
          {status === 'sending' ? (
            <span className="w-4 h-4 rounded-full border-2 border-current/30 border-t-current animate-spin" aria-label="Sending" />
          ) : (
            'Send reset link'
          )}
        </button>
      </form>

      <button
        type="button"
        onClick={onBack}
        className="mt-5 mx-auto flex items-center gap-1.5 text-[13px] font-semibold text-(--link) hover:underline cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
        Back to sign in
      </button>
    </div>
  );
};

export default ForgotPassword;
