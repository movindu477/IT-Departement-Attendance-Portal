// src/components/Profile/ProfileCrystal.jsx
// -----------------------------------------------------------------
//  The faceted crystal in the profile box (staff details card, admin Team
//  details card). This file stays tiny and lives in the main bundle; three.js
//  and the scene are in CrystalScene.jsx, a separate chunk fetched by
//  React.lazy() only when this component mounts.
//
//  Shows the person's Avatar (photo, or initials) instead when:
//    - WebGL is unavailable (checked before the chunk is even requested)
//    - the chunk fails to load, or the scene throws (error boundary)
//    - the WebGL context is lost later
//  and while the chunk is loading, so the box is never blank.
//
//  Animation runs only while the box is on screen (IntersectionObserver) and
//  the tab is visible (visibilitychange). With prefers-reduced-motion it
//  draws one still frame and never animates.
// -----------------------------------------------------------------

import React, { Suspense, lazy, useRef, useState } from 'react';
import Avatar from '../Layout/Avatar';
import SceneBoundary from '../Layout/SceneBoundary';
import { useTheme } from '../../context/ThemeContext';
import { webglAvailable } from '../../utils/webgl';
import { usePrefersReducedMotion, useOnScreenAndVisible } from '../../hooks/useCanvasActivity';

const CrystalScene = lazy(() => import('./CrystalScene'));

const ProfileCrystal = ({ user, className = '', fallbackSize = 120 }) => {
  const ref = useRef(null);
  const { isDark } = useTheme();
  const [supported] = useState(webglAvailable);
  const [contextLost, setContextLost] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const active = useOnScreenAndVisible(ref);

  const fallback = (
    <div className="w-full h-full flex items-center justify-center">
      <Avatar user={user} size={fallbackSize} />
    </div>
  );

  return (
    <div ref={ref} className={`relative ${className}`} data-profile-crystal>
      {!supported || contextLost ? fallback : (
        <SceneBoundary name="Profile crystal" fallback={fallback}>
          <Suspense fallback={fallback}>
            <CrystalScene
              seed={user?.uid || user?.name || ''}
              label={user?.name ? `${user.name} profile graphic` : 'Profile graphic'}
              animate={active && !reducedMotion}
              isDark={isDark}
              onContextLost={() => setContextLost(true)}
            />
          </Suspense>
        </SceneBoundary>
      )}
    </div>
  );
};

export default ProfileCrystal;
