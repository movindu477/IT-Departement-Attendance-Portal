import React, { Suspense, lazy, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { setPersistence, browserLocalPersistence, browserSessionPersistence } from 'firebase/auth';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { auth } from '../../firebase';
import { CheckCircle2, AlertCircle, X, Mail, Lock, Eye, EyeOff } from 'lucide-react';
import ThemeToggle from '../Layout/ThemeToggle';
import SceneBoundary from '../Layout/SceneBoundary';
import { useMediaQuery } from '../../hooks/useCanvasActivity';
import logo2 from '../../assets/images/logo2.png';

// Both fetched only when needed rather than shipped with the page: the
// character only on screens wide enough to show it (never on phones), the
// reset form on first use.
const LoginCharacter = lazy(() => import('./LoginCharacter'));
const ForgotPassword = lazy(() => import('./ForgotPassword'));

// Colours for each theme, applied as CSS variables on the page root. The app's
// global dark-mode rules (index.css) re-colour fixed light classes such as
// bg-white; variables keep this page's two designs independent of them.
// Both themes are neutral: white and soft grey in light, charcoal in dark.
const THEMES = {
  light: {
    '--page': '#E9ECF1',
    '--shell': '#FFFFFF',
    '--shell-border': 'rgba(15,23,42,0.04)',
    '--shell-shadow': '0 40px 80px -40px rgba(15,23,42,0.28), 0 2px 8px rgba(15,23,42,0.04)',
    '--panel': '#F3F5F8',
    '--panel-border': 'rgba(15,23,42,0.05)',
    '--heading': '#0B1220',
    '--text': '#1F2937',
    '--muted': '#64748B',
    '--label': '#0B1220',
    '--field': '#F6F7F9',
    '--field-border': '#E2E6EC',
    '--field-hover': '#CBD2DC',
    '--field-focus': '#0F172A',
    '--field-ring': 'rgba(15,23,42,0.08)',
    '--placeholder': '#94A3B8',
    '--icon': '#64748B',
    '--btn': '#0F172A',
    '--btn-hover': '#1E293B',
    '--btn-text': '#FFFFFF',
    '--btn2-border': '#E2E6EC',
    '--btn2-hover': '#F6F7F9',
    '--link': '#0F172A',
    '--divider': '#E6E9EE',
    '--error-bg': '#FFF1F2',
    '--error-border': '#FECDD3',
    '--error-text': '#BE123C',
    '--ok-bg': '#ECFDF5',
    '--ok-border': '#A7F3D0',
    '--ok-text': '#047857',
  },
  dark: {
    '--page': '#05070A',
    '--shell': '#0E1117',
    '--shell-border': 'rgba(255,255,255,0.06)',
    '--shell-shadow': '0 40px 90px -40px rgba(0,0,0,0.9)',
    '--panel': '#151A22',
    '--panel-border': 'rgba(255,255,255,0.05)',
    '--heading': '#F8FAFC',
    '--text': '#E5E7EB',
    '--muted': '#8B95A5',
    '--label': '#E5E7EB',
    '--field': 'rgba(255,255,255,0.035)',
    '--field-border': 'rgba(255,255,255,0.09)',
    '--field-hover': 'rgba(255,255,255,0.16)',
    '--field-focus': 'rgba(255,255,255,0.6)',
    '--field-ring': 'rgba(255,255,255,0.07)',
    '--placeholder': '#6B7280',
    '--icon': '#8B95A5',
    '--btn': '#F8FAFC',
    '--btn-hover': '#E2E8F0',
    '--btn-text': '#0B0E14',
    '--btn2-border': 'rgba(255,255,255,0.12)',
    '--btn2-hover': 'rgba(255,255,255,0.04)',
    '--link': '#F1F5F9',
    '--divider': 'rgba(255,255,255,0.08)',
    '--error-bg': 'rgba(244,63,94,0.10)',
    '--error-border': 'rgba(244,63,94,0.30)',
    '--error-text': '#FDA4AF',
    '--ok-bg': 'rgba(16,185,129,0.10)',
    '--ok-border': 'rgba(16,185,129,0.30)',
    '--ok-text': '#6EE7B7',
  },
};

const fieldBox =
  'flex items-center gap-3 h-12 px-4 rounded-[12px] border bg-(--field) border-(--field-border) ' +
  'hover:border-(--field-hover) focus-within:border-(--field-focus) focus-within:hover:border-(--field-focus) ' +
  'focus-within:ring-4 focus-within:ring-(--field-ring) transition-[border-color,box-shadow]';
const fieldInput =
  'w-full min-w-0 bg-transparent text-[14px] text-(--text) placeholder:text-(--placeholder) focus:outline-none';
const primaryButton =
  'w-full h-12 rounded-[12px] bg-(--btn) hover:bg-(--btn-hover) text-(--btn-text) text-[14px] font-semibold ' +
  'flex items-center justify-center transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--field-focus)';

const Login = () => {
  const { login } = useAuth();
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const wide = useMediaQuery('(min-width: 768px)');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRedirecting, setIsRedirecting] = useState(false);
  const [mode, setMode] = useState('signin'); // signin | reset

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email || !password) {
      setError('Please fill in all fields.');
      return;
    }
    setError('');
    setSuccess('');
    setIsSubmitting(true);
    try {
      // Remember me: stay signed in across browser restarts (Firebase's
      // default), or only until this browser session ends.
      if (auth) await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
      await login(email, password);
      const tokenResult = await auth.currentUser.getIdTokenResult();
      const destination = tokenResult.claims.admin === true ? '/admin' : '/';
      setSuccess('Access granted! Preparing your dashboard...');
      setIsRedirecting(true);
      setTimeout(() => {
        navigate(destination);
      }, 1800);
    } catch (err) {
      setError(err.message || 'Invalid email or password.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const logo = (
    <img
      src={logo2}
      alt="APIIT"
      width="4055"
      height="1875"
      draggable="false"
      className="block h-14 w-auto -ml-3 select-none"
      style={isDark ? { filter: 'invert(1) hue-rotate(180deg) brightness(1.15)' } : undefined}
    />
  );

  return (
    <div
      className="h-full w-full overflow-y-auto bg-(--page) text-(--text) transition-colors duration-300"
      style={THEMES[isDark ? 'dark' : 'light']}
    >
      <div className="min-h-full flex p-0 sm:p-4 lg:p-5">
        <div
          className={`relative flex-1 w-full max-w-[1320px] mx-auto grid grid-cols-1 md:grid-cols-2 sm:rounded-[28px] bg-(--shell) sm:border border-(--shell-border) shadow-(--shell-shadow) p-0 sm:p-3 transition-all duration-700 ${
            isRedirecting ? 'opacity-0 scale-[0.99] pointer-events-none' : 'animate-fade-in-up'
          }`}
        >
          {/* ===== Left: welcome panel with the 3D character (md and up) ===== */}
          <aside className="hidden md:flex flex-col min-h-[560px] rounded-[22px] bg-(--panel) border border-(--panel-border) overflow-hidden">
            <div className="px-10 lg:px-12 pt-9 lg:pt-11">
              {logo}
              <h2 className="mt-6 text-[26px] lg:text-[30px] leading-[1.15] font-semibold tracking-tight text-(--heading) max-w-[420px]">
                Your attendance, all in one place
              </h2>
              <p className="mt-3 text-[14px] leading-relaxed text-(--muted) max-w-[380px]">
                Check in, keep track of your monthly hours and download your timesheets from the
                APIIT IT Department portal.
              </p>
            </div>
            {/* Character area, anchored to the panel's bottom edge. Not
                rendered below md, so phones never request its code; if it
                fails to load the area is simply left empty. */}
            <div className="relative flex-1 min-h-[300px] mt-2">
              {wide && (
                <SceneBoundary name="Login character" fallback={null}>
                  <Suspense fallback={null}>
                    <LoginCharacter isDark={isDark} />
                  </Suspense>
                </SceneBoundary>
              )}
            </div>
          </aside>

          {/* ===== Right: the form ===== */}
          <main className="relative flex items-center justify-center px-6 py-16 sm:px-10 lg:px-16">
            <div className="absolute top-4 right-4 sm:top-3 sm:right-3 z-10">
              <ThemeToggle />
            </div>

            <div className="w-full max-w-[400px]">
              <div className="md:hidden mb-6">{logo}</div>

              {mode === 'reset' ? (
                <Suspense
                  fallback={
                    <div className="h-[296px] flex items-center justify-center" role="status" aria-label="Loading">
                      <span className="w-5 h-5 rounded-full border-2 border-(--field-border) border-t-(--btn) animate-spin" />
                    </div>
                  }
                >
                  <ForgotPassword
                    initialEmail={email}
                    onBack={() => setMode('signin')}
                    fieldBox={fieldBox}
                    fieldInput={fieldInput}
                  />
                </Suspense>
              ) : (
                <>
                  <h1 className="text-[30px] leading-tight font-semibold tracking-tight text-(--heading)">
                    Welcome back
                  </h1>
                  <p className="mt-1.5 text-[14px] text-(--muted)">
                    Sign in to the <span className="font-semibold text-(--text)">APIIT Attendance</span> portal
                  </p>

                  {error && (
                    <div role="alert" className="relative mt-6 flex items-start gap-2 p-3 pr-9 rounded-[12px] border border-(--error-border) bg-(--error-bg) text-(--error-text) animate-fade-in-up">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
                      <p className="text-[12.5px] leading-relaxed">{error}</p>
                      <button
                        type="button"
                        onClick={() => setError('')}
                        aria-label="Dismiss"
                        className="absolute top-2.5 right-2.5 p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {success && (
                    <div role="status" className="relative mt-6 flex items-start gap-2 p-3 pr-9 rounded-[12px] border border-(--ok-border) bg-(--ok-bg) text-(--ok-text) animate-fade-in-up">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
                      <p className="text-[12.5px] leading-relaxed">{success}</p>
                      <button
                        type="button"
                        onClick={() => setSuccess('')}
                        aria-label="Dismiss"
                        className="absolute top-2.5 right-2.5 p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <form onSubmit={handleSubmit} className="mt-8 space-y-3.5">
                    <div>
                      <label htmlFor="login-email" className="sr-only">Email</label>
                      <div className={fieldBox}>
                        <Mail className="w-4 h-4 shrink-0 text-(--icon)" strokeWidth={1.8} aria-hidden="true" />
                        <input
                          id="login-email"
                          type="email"
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="Email"
                          required
                          className={fieldInput}
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="login-password" className="sr-only">Password</label>
                      <div className={fieldBox}>
                        <Lock className="w-4 h-4 shrink-0 text-(--icon)" strokeWidth={1.8} aria-hidden="true" />
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Password"
                          required
                          className={fieldInput}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          aria-pressed={showPassword}
                          className="shrink-0 -mr-1 p-1 rounded-md text-(--icon) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--field-focus) cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-1">
                      <label className="inline-flex items-center gap-2 text-[13px] text-(--muted) cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="w-4 h-4 rounded-[4px] accent-(--btn) cursor-pointer"
                        />
                        Remember me
                      </label>
                      <button
                        type="button"
                        onClick={() => { setError(''); setSuccess(''); setMode('reset'); }}
                        className="text-[13px] font-medium text-(--link) hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    </div>

                    <button type="submit" disabled={isSubmitting} className={`${primaryButton} !mt-6`}>
                      {isSubmitting ? (
                        <span className="w-4 h-4 rounded-full border-2 border-current/30 border-t-current animate-spin" aria-label="Signing in" />
                      ) : (
                        'Sign in'
                      )}
                    </button>
                  </form>

                  <div className="my-6 flex items-center gap-3 text-[12px] text-(--muted)" aria-hidden="true">
                    <span className="h-px flex-1 bg-(--divider)" />
                    or
                    <span className="h-px flex-1 bg-(--divider)" />
                  </div>

                  <Link
                    to="/register"
                    className="w-full h-12 rounded-[12px] border border-(--btn2-border) hover:bg-(--btn2-hover) text-(--text) text-[14px] font-semibold flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--field-focus)"
                  >
                    Create an account
                  </Link>

                  <p className="mt-8 text-center text-[12px] leading-relaxed text-(--muted)">
                    For APIIT IT Department staff. Your sign-in details are the ones you registered with.
                  </p>
                </>
              )}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
};

export default Login;
