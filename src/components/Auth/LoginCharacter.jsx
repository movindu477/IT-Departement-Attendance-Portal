// src/components/Auth/LoginCharacter.jsx
// -----------------------------------------------------------------
//  Left half of the login page. Itself a small lazy chunk, which Login.jsx
//  requests only on screens 768px and wider, so phones download none of this.
//  three.js and the scene are in LoginScene.jsx, a further chunk requested
//  only when WebGL is available.
//
//  - The scene animates only while it is on screen (IntersectionObserver) and
//    the tab is visible (visibilitychange); otherwise it holds still and no
//    frames are drawn. With prefers-reduced-motion it shows the finished pose
//    once, with no entrance and no head tracking.
//  - Without WebGL, or if the chunk fails or the scene throws or loses its
//    context, the plain SVG platform is shown instead: the page works the
//    same, just without the character.
// -----------------------------------------------------------------

import React, { Suspense, lazy, useRef, useState } from 'react';
import SceneBoundary from '../Layout/SceneBoundary';
import LoginPlatform from './LoginPlatform';
import { webglAvailable } from '../../utils/webgl';
import { usePrefersReducedMotion, useOnScreenAndVisible } from '../../hooks/useCanvasActivity';

const LoginScene = lazy(() => import('./LoginScene'));

const LoginCharacter = ({ isDark }) => {
  const ref = useRef(null);
  const [supported] = useState(webglAvailable);
  const [contextLost, setContextLost] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const active = useOnScreenAndVisible(ref);

  const fallback = (
    <div className="absolute inset-x-[6%] bottom-0">
      <LoginPlatform isDark={isDark} />
    </div>
  );

  return (
    <div ref={ref} className="absolute inset-0" data-login-character>
      {!supported || contextLost ? fallback : (
        <SceneBoundary name="Login character" fallback={fallback}>
          <Suspense fallback={null}>
            <LoginScene
              isDark={isDark}
              animate={active && !reducedMotion}
              reducedMotion={reducedMotion}
              onContextLost={() => setContextLost(true)}
            />
          </Suspense>
        </SceneBoundary>
      )}
    </div>
  );
};

export default LoginCharacter;
