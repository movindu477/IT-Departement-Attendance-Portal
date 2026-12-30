import React from 'react';
import { Sun, Moon } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

/**
 * Light / dark switch. Neutral in both themes: a grey track with a raised
 * thumb that slides under the active icon. `compact` renders a single round
 * icon button instead (sidebar rail, phone header).
 */
const ThemeToggle = ({ className = '', compact = false }) => {
  const { isDark, toggleTheme } = useTheme();
  const label = isDark ? 'Switch to light theme' : 'Switch to dark theme';

  if (compact) {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={label}
        title={label}
        className={`w-10 h-10 rounded-full bg-subtle hover:bg-hover text-ink flex items-center justify-center cursor-pointer ${className}`}
      >
        {isDark ? <Sun className="w-[17px] h-[17px]" strokeWidth={1.9} /> : <Moon className="w-[17px] h-[17px]" strokeWidth={1.9} />}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      role="switch"
      aria-checked={isDark}
      aria-label={label}
      title={label}
      className={`relative w-[72px] h-10 rounded-full p-1 flex items-center justify-between cursor-pointer select-none bg-subtle hover:bg-hover ${className}`}
    >
      <span
        aria-hidden="true"
        className={`absolute top-1 left-1 w-8 h-8 rounded-full bg-card shadow-[0_1px_3px_rgba(0,0,0,0.16)] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isDark ? 'translate-x-[32px]' : 'translate-x-0'
        }`}
      />
      <span className={`relative z-10 w-8 h-8 flex items-center justify-center transition-colors ${isDark ? 'text-muted' : 'text-ink'}`}>
        <Sun className="w-[15px] h-[15px]" strokeWidth={2} />
      </span>
      <span className={`relative z-10 w-8 h-8 flex items-center justify-center transition-colors ${isDark ? 'text-ink' : 'text-muted'}`}>
        <Moon className="w-[15px] h-[15px]" strokeWidth={2} />
      </span>
    </button>
  );
};

export default ThemeToggle;
