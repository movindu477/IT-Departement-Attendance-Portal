import React from 'react';

/**
 * The blue platform on its own, drawn as SVG. Shown on the login page's left
 * half while the 3D character loads, and instead of it when WebGL is missing
 * or the character's chunk fails - the page works the same either way.
 * Decorative: hidden from assistive technology.
 */
const LoginPlatform = ({ isDark }) => (
  <div aria-hidden="true" className="w-full">
    <svg
      viewBox="0 0 520 210"
      width="520"
      height="210"
      className="block w-full h-auto"
      role="presentation"
    >
      <defs>
        <linearGradient id="login-platform-top" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={isDark ? '#5A9DEA' : '#6FA8EC'} />
          <stop offset="1" stopColor={isDark ? '#3A78C4' : '#4A90E2'} />
        </linearGradient>
        <linearGradient id="login-platform-side" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={isDark ? '#1B3A63' : '#2C64A8'} />
          <stop offset="0.55" stopColor={isDark ? '#28548E' : '#3B7CC8'} />
          <stop offset="1" stopColor={isDark ? '#173254' : '#285C9C'} />
        </linearGradient>
        <radialGradient id="login-platform-glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#4A90E2" stopOpacity={isDark ? 0.45 : 0.22} />
          <stop offset="1" stopColor="#4A90E2" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* soft light pooled around the base */}
      <ellipse cx="260" cy="70" rx="258" ry="70" fill="url(#login-platform-glow)" />
      {/* side wall, running off the bottom edge of the page */}
      <path d="M40 60 V210 H480 V60 A220 44 0 0 1 40 60 Z" fill="url(#login-platform-side)" />
      {/* top face */}
      <ellipse cx="260" cy="60" rx="220" ry="44" fill="url(#login-platform-top)" />
      {/* rim highlight */}
      <ellipse
        cx="260"
        cy="60"
        rx="219"
        ry="43"
        fill="none"
        stroke={isDark ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.45)'}
        strokeWidth="1.5"
      />
    </svg>
  </div>
);

export default LoginPlatform;
