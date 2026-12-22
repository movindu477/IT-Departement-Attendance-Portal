// src/components/Profile/CrystalScene.jsx
// -----------------------------------------------------------------
//  Separate chunk: only ever reached through React.lazy() in
//  ProfileCrystal.jsx. Never import this file statically.
//
//  A low-poly faceted crystal (icosahedron, 80 flat-shaded triangles) inside
//  a thin wireframe shell (120 line segments) turning the other way. Three
//  lights, no textures, no post-processing. Each person's crystal is tinted
//  slightly differently, from their uid.
//
//  `animate` false switches the canvas to frameloop="demand": it renders a
//  still frame (on mount and on resize) and then nothing until animate is
//  true again - no render loop while off screen, hidden or reduced-motion.
// -----------------------------------------------------------------

import React, { useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Color, EdgesGeometry, IcosahedronGeometry } from 'three';

/** Stable 0..1 from a string. */
function hash01(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function Crystal({ seed, animate, isDark }) {
  const tilt = useRef();
  const core = useRef();
  const shell = useRef();

  // Portal blue (#4A90E2 is ~212deg), varied within 198-226deg per person
  const { body, glow, line } = useMemo(() => {
    const hue = (198 + hash01(seed) * 28) / 360;
    return {
      body: new Color().setHSL(hue, 0.62, isDark ? 0.55 : 0.52),
      glow: new Color().setHSL(hue, 0.8, 0.5),
      line: new Color().setHSL(hue, 0.7, isDark ? 0.72 : 0.45),
    };
  }, [seed, isDark]);

  const shellEdges = useMemo(() => new EdgesGeometry(new IcosahedronGeometry(1.5, 1)), []);

  useFrame((state, delta) => {
    if (!animate) return;
    const d = Math.min(delta, 0.05); // no jump after a pause
    core.current.rotation.y += d * 0.35;
    core.current.rotation.x += d * 0.08;
    shell.current.rotation.y -= d * 0.16;
    shell.current.rotation.z += d * 0.05;
    // Ease towards the pointer, and a slow float
    const k = Math.min(1, d * 2.5);
    tilt.current.rotation.x += (-state.pointer.y * 0.35 - tilt.current.rotation.x) * k;
    tilt.current.rotation.y += (state.pointer.x * 0.45 - tilt.current.rotation.y) * k;
    tilt.current.position.y = Math.sin(state.clock.elapsedTime * 0.8) * 0.06;
  });

  return (
    <group ref={tilt}>
      <mesh ref={core} rotation={[0.4, 0.7, 0]}>
        <icosahedronGeometry args={[1, 1]} />
        <meshStandardMaterial
          color={body}
          emissive={glow}
          emissiveIntensity={isDark ? 0.12 : 0.05}
          roughness={0.35}
          metalness={0.3}
          flatShading
        />
      </mesh>
      <lineSegments ref={shell} geometry={shellEdges} rotation={[0.2, 0, 0.3]}>
        <lineBasicMaterial color={line} transparent opacity={isDark ? 0.3 : 0.35} />
      </lineSegments>
    </group>
  );
}

const CrystalScene = ({ seed, label, animate, isDark, onContextLost }) => (
  <Canvas
    role="img"
    aria-label={label}
    frameloop={animate ? 'always' : 'demand'}
    dpr={[1, 2]}
    camera={{ position: [0, 0, 6.4], fov: 40 }}
    gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }}
    onCreated={({ gl }) => {
      gl.domElement.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        onContextLost?.();
      }, { once: true });
    }}
  >
    <ambientLight intensity={isDark ? 0.35 : 0.6} />
    <directionalLight position={[-3, 4, 5]} intensity={1.6} />
    <pointLight position={[2.5, -1.5, -3]} intensity={18} color="#4A90E2" />
    <Crystal seed={seed} animate={animate} isDark={isDark} />
  </Canvas>
);

export default CrystalScene;
