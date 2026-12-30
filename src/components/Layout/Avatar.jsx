import React, { useState } from 'react';

/**
 * Profile photo when one loads, initials otherwise. A photo URL that fails to
 * load - e.g. one pointing at the removed avatar storage, which now 404s - is
 * treated as no photo, so there is never a broken image.
 */
const AVATAR_TONES = [
  'bg-violet/15 text-violet',
  'bg-blue/15 text-blue',
  'bg-orange/15 text-orange',
  'bg-lime/15 text-lime',
];

export function Avatar({ user, size = 40, status = null, className = '' }) {
  const src = typeof user?.avatar === 'string' && user.avatar ? user.avatar : null;
  // The URL that failed, so a different photo later is still tried
  const [failedSrc, setFailedSrc] = useState(null);
  const showPhoto = src && failedSrc !== src;

  const initials = (user?.name || '?')
    .trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();

  // A stable tone per person, so initials are told apart at a glance
  const toneKey = [...(user?.uid || user?.name || '?')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const tone = AVATAR_TONES[toneKey % AVATAR_TONES.length];

  const statusColor =
    status === 'active' ? 'bg-emerald-500'
      : status === 'break' ? 'bg-accent'
        : status === 'offline' ? 'bg-faint'
          : null;

  return (
    <div className={`relative shrink-0 ${className}`} style={{ width: size, height: size }}>
      {showPhoto ? (
        <img
          src={src}
          alt={user?.name || 'User avatar'}
          loading="lazy"
          onError={() => setFailedSrc(src)}
          className="w-full h-full rounded-full object-cover object-top bg-subtle"
        />
      ) : (
        <div
          role="img"
          aria-label={user?.name || 'User'}
          className={`w-full h-full rounded-full flex items-center justify-center font-semibold select-none ${tone}`}
          style={{ fontSize: size * 0.36 }}
        >
          {initials}
        </div>
      )}
      {statusColor && (
        <span className={`absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-card ${statusColor}`} />
      )}
    </div>
  );
}

export default Avatar;
