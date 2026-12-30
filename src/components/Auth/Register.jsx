import React, { Suspense, lazy, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { CheckCircle2, AlertCircle, X, User, Mail, Lock, Eye, EyeOff } from 'lucide-react';
import ThemeToggle from '../Layout/ThemeToggle';
import SceneBoundary from '../Layout/SceneBoundary';
import { useMediaQuery } from '../../hooks/useCanvasActivity';
import logo2 from '../../assets/images/logo2.png';

// Same character as the sign-in page, fetched only on screens wide enough to show it
const LoginCharacter = lazy(() => import('./LoginCharacter'));

const fieldBox =
  'flex items-center gap-3 h-12 px-4 rounded-[12px] border bg-inset border-line hover:border-line-strong ' +
  'focus-within:border-primary focus-within:hover:border-primary focus-within:ring-4 focus-within:ring-primary/8 transition-[border-color,box-shadow]';
const fieldInput = 'w-full min-w-0 bg-transparent text-[14px] text-ink placeholder:text-faint focus:outline-none';

const PasswordField = ({ id, label, value, onChange, shown, onToggle }) => (
  <div>
    <label htmlFor={id} className="sr-only">{label}</label>
    <div className={fieldBox}>
      <Lock className="w-4 h-4 shrink-0 text-muted" strokeWidth={1.8} aria-hidden="true" />
      <input
        id={id}
        type={shown ? 'text' : 'password'}
        autoComplete="new-password"
        value={value}
        onChange={onChange}
        placeholder={label}
        required
        className={fieldInput}
      />
      <button
        type="button"
        onClick={onToggle}
        aria-label={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
        aria-pressed={shown}
        className="shrink-0 -mr-1 p-1 rounded-md text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-primary cursor-pointer"
      >
        {shown ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  </div>
);

const Register = () => {
  const { register } = useAuth();
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const wide = useMediaQuery('(min-width: 768px)');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRedirecting, setIsRedirecting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name || !email || !password || !confirmPassword) {
      setError('Please fill in all fields.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setError('');
    setSuccess('');
    setIsSubmitting(true);
    try {
      await register(name, email, password);
      setSuccess('Account created successfully! Preparing to sign in...');
      setIsRedirecting(true);
      setTimeout(() => {
        navigate('/login');
      }, 2000);
    } catch (err) {
      setError(err.message || 'Registration failed. Please try again.');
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
      className="block h-14 w-auto -ml-3 select-none dark:invert dark:hue-rotate-180 dark:brightness-[1.15]"
    />
  );

  return (
    <div className="h-full w-full overflow-y-auto app-bg text-ink">
      <div className="min-h-full flex p-0 sm:p-4 lg:p-5">
        <div
          className={`relative flex-1 w-full max-w-[1320px] mx-auto grid grid-cols-1 md:grid-cols-2 sm:rounded-[28px] bg-card sm:border border-card-border shadow-card p-0 sm:p-3 transition-all duration-700 ${
            isRedirecting ? 'opacity-0 scale-[0.99] pointer-events-none' : 'animate-fade-in-up'
          }`}
        >
          {/* Left: welcome panel with the 3D character (md and up) */}
          <aside className="hidden md:flex flex-col min-h-[600px] rounded-[22px] bg-inset border border-card-border overflow-hidden">
            <div className="px-10 lg:px-12 pt-9 lg:pt-11">
              {logo}
              <h2 className="mt-6 text-[26px] lg:text-[30px] leading-[1.15] font-semibold tracking-tight text-ink max-w-[420px]">
                Join the IT Department portal
              </h2>
              <p className="mt-3 text-[14px] leading-relaxed text-muted max-w-[380px]">
                Log your daily hours, follow your monthly target and export your timesheet whenever you need it.
              </p>
            </div>
            <div className="relative flex-1 min-h-[300px] mt-2">
              {wide && (
                <SceneBoundary name="Register character" fallback={null}>
                  <Suspense fallback={null}>
                    <LoginCharacter isDark={isDark} />
                  </Suspense>
                </SceneBoundary>
              )}
            </div>
          </aside>

          {/* Right: the form */}
          <main className="relative flex items-center justify-center px-6 py-16 sm:px-10 lg:px-16">
            <div className="absolute top-4 right-4 sm:top-3 sm:right-3 z-10">
              <ThemeToggle />
            </div>

            <div className="w-full max-w-[400px]">
              <div className="md:hidden mb-6">{logo}</div>

              <h1 className="text-[30px] leading-tight font-semibold tracking-tight text-ink">Create your account</h1>
              <p className="mt-1.5 text-[14px] text-muted">
                For <span className="font-semibold text-ink-soft">APIIT IT Department</span> staff
              </p>

              {error && (
                <div role="alert" className="relative mt-6 flex items-start gap-2 p-3 pr-9 rounded-[12px] border border-rose-200 bg-rose-50 text-rose-700 animate-fade-in-up">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
                  <p className="text-[12.5px] leading-relaxed">{error}</p>
                  <button type="button" onClick={() => setError('')} aria-label="Dismiss" className="absolute top-2.5 right-2.5 p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {success && (
                <div role="status" className="relative mt-6 flex items-start gap-2 p-3 pr-9 rounded-[12px] border border-emerald-200 bg-emerald-50 text-emerald-700 animate-fade-in-up">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
                  <p className="text-[12.5px] leading-relaxed">{success}</p>
                  <button type="button" onClick={() => setSuccess('')} aria-label="Dismiss" className="absolute top-2.5 right-2.5 p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-8 space-y-3.5">
                <div>
                  <label htmlFor="register-name" className="sr-only">Full name</label>
                  <div className={fieldBox}>
                    <User className="w-4 h-4 shrink-0 text-muted" strokeWidth={1.8} aria-hidden="true" />
                    <input id="register-name" type="text" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" required className={fieldInput} />
                  </div>
                </div>

                <div>
                  <label htmlFor="register-email" className="sr-only">Email</label>
                  <div className={fieldBox}>
                    <Mail className="w-4 h-4 shrink-0 text-muted" strokeWidth={1.8} aria-hidden="true" />
                    <input id="register-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" required className={fieldInput} />
                  </div>
                </div>

                <PasswordField
                  id="register-password"
                  label="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  shown={showPassword}
                  onToggle={() => setShowPassword((v) => !v)}
                />
                <PasswordField
                  id="register-confirm"
                  label="Confirm password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  shown={showConfirmPassword}
                  onToggle={() => setShowConfirmPassword((v) => !v)}
                />

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="!mt-6 w-full h-12 rounded-[12px] bg-primary hover:bg-primary-hover text-on-primary text-[14px] font-semibold flex items-center justify-center transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                  {isSubmitting ? (
                    <span className="w-4 h-4 rounded-full border-2 border-current/30 border-t-current animate-spin" aria-label="Creating account" />
                  ) : (
                    'Create account'
                  )}
                </button>
              </form>

              <div className="my-6 flex items-center gap-3 text-[12px] text-muted" aria-hidden="true">
                <span className="h-px flex-1 bg-line" />
                or
                <span className="h-px flex-1 bg-line" />
              </div>

              <Link
                to="/login"
                className="w-full h-12 rounded-[12px] border border-line hover:bg-hover text-ink text-[14px] font-semibold flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                Sign in instead
              </Link>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
};

export default Register;
