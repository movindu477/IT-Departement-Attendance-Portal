import React, { useState } from 'react';

/**
 * Profile photo when one loads, initials otherwise. A photo URL that fails to
 * load - e.g. one pointing at the removed avatar storage, which now 404s - is
 * treated as no photo, so there is never a broken image.
 */
export function Avatar({ user, size = 40, status = null, className = '' }) {
  const src = typeof user?.avatar === 'string' && user.avatar ? user.avatar : null;
  // The URL that failed, so a different photo later is still tried
  const [failedSrc, setFailedSrc] = useState(null);
  const showPhoto = src && failedSrc !== src;

  const initials = (user?.name || '?')
    .trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();

  const statusColor =
    status === 'active' ? 'bg-online'
      : status === 'break' ? 'bg-accent'
        : status === 'offline' ? 'bg-offline'
          : null;

  return (
    <div className={`relative shrink-0 ${className}`} style={{ width: size, height: size }}>
      {showPhoto ? (
        <img
          src={src}
          alt={user?.name || 'User avatar'}
          loading="lazy"
          onError={() => setFailedSrc(src)}
          className="w-full h-full rounded-[10px] object-cover object-top bg-slate-100"
        />
      ) : (
        <div
          role="img"
          aria-label={user?.name || 'User'}
          className="w-full h-full rounded-[10px] bg-gradient-to-tr from-blue-400 to-indigo-500
                     text-white flex items-center justify-center font-semibold select-none"
          style={{ fontSize: size * 0.36 }}
        >
          {initials}
        </div>
      )}
      {statusColor && (
        <span className={`absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-white ${statusColor}`} />
      )}
    </div>
  );
}

export default Avatar;
