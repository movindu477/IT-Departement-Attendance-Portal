// src/components/Auth/LoginScene.jsx
// -----------------------------------------------------------------
//  Separate chunk: only ever reached through React.lazy() in
//  LoginCharacter.jsx. Never import this file statically.
//
//  A person seated at a desk on a blue platform, built entirely from
//  primitives (rounded boxes, tapered cylinders, spheres, lathed profiles and
//  a bent-plane leaf) - no image textures, no post-processing. Physically
//  based materials lit by three lights and a room environment generated in
//  code (RoomEnvironment), for a soft clay-render look.
//
//  Motion (only while `animate` is true - on screen, tab visible, and the
//  person has not asked for reduced motion):
//    - entrance: the whole model rises from below with one smooth turn
//    - the head eases towards the cursor anywhere on the page; eyes lead
//    - very subtle breathing
//  With `reducedMotion` the finished pose is drawn once, with no entrance.
// -----------------------------------------------------------------

import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Canvas, extend, useFrame, useThree } from '@react-three/fiber';
import {
  DoubleSide, LatheGeometry, MathUtils, MeshStandardMaterial, Object3D,
  PlaneGeometry, PMREMGenerator, Quaternion, Vector2, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

extend({ RoundedBoxGeometry });

// name: [colour, roughness, metalness]
const PALETTE = {
  platform: ['#3A7FD5', 0.75],
  platformTop: ['#4A8FE0', 0.85],
  platformRim: ['#8DBDF2', 0.5],
  shirt: ['#7DB3EC', 0.85],
  shirtDark: ['#6AA2DE', 0.85],
  skin: ['#C98A60', 0.55],
  hair: ['#2A1D17', 0.9],
  eyeWhite: ['#F7F5F2', 0.3],
  iris: ['#2B1C14', 0.2],
  lips: ['#6E3328', 0.6],
  trousers: ['#E6DAC2', 0.9],
  sock: ['#F4F3EF', 0.9],
  shoe: ['#7E8B3C', 0.65],
  sole: ['#F2F0EA', 0.8],
  deskTop: ['#D9B285', 0.55],
  deskBody: ['#EEDCBE', 0.7],
  drawer: ['#F5E8D1', 0.6],
  metal: ['#A3ABB5', 0.3, 0.85],
  monitor: ['#F08A3C', 0.4],
  bezel: ['#1B2230', 0.4],
  keyboard: ['#F4F5F7', 0.45],
  key: ['#E1E4E9', 0.5],
  chair: ['#353B48', 0.55],
  chairDark: ['#232832', 0.5],
  mug: ['#E77A95', 0.35],
  coffee: ['#4A2C1D', 0.2],
  notebook: ['#3F6FB5', 0.7],
  paper: ['#FAFAF7', 0.9],
  pot: ['#C4673C', 0.85],
  soil: ['#3E2B20', 1],
  leaf: ['#3F9E58', 0.5],
  leafLight: ['#5DBB6E', 0.5],
  stem: ['#2F7D45', 0.6],
};

function useMaterials() {
  const mats = useMemo(() => {
    const out = Object.fromEntries(
      Object.entries(PALETTE).map(([k, [color, roughness, metalness = 0]]) => [
        k,
        new MeshStandardMaterial({ color, roughness, metalness }),
      ]),
    );
    out.leaf.side = DoubleSide;
    out.leafLight.side = DoubleSide;
    out.screen = new MeshStandardMaterial({ color: '#0F1A2B', emissive: '#2B5D9E', emissiveIntensity: 0.55, roughness: 0.3 });
    out.code1 = new MeshStandardMaterial({ color: '#7DB3EC', emissive: '#7DB3EC', emissiveIntensity: 0.5 });
    out.code2 = new MeshStandardMaterial({ color: '#F0A35E', emissive: '#F0A35E', emissiveIntensity: 0.5 });
    return out;
  }, []);
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);
  return mats;
}

// ---- primitives -----------------------------------------------------------
const UP = new Vector3(0, 1, 0);

function Box({ size, radius = 0.02, material, shadow = true, ...props }) {
  return (
    <mesh material={material} castShadow={shadow} receiveShadow {...props}>
      <roundedBoxGeometry args={[...size, 3, radius]} />
    </mesh>
  );
}

function Ball({ r, material, segments = 20, shadow = true, ...props }) {
  return (
    <mesh material={material} castShadow={shadow} receiveShadow {...props}>
      <sphereGeometry args={[r, segments, Math.round(segments * 0.7)]} />
    </mesh>
  );
}

/** A tapered cylinder from `from` (radius r1) to `to` (radius r2). */
function Seg({ from, to, r1, r2 = r1, material, radial = 16 }) {
  const t = useMemo(() => {
    const a = new Vector3(...from);
    const b = new Vector3(...to);
    const d = b.clone().sub(a);
    return {
      pos: a.clone().add(b).multiplyScalar(0.5),
      quat: new Quaternion().setFromUnitVectors(UP, d.clone().normalize()),
      len: d.length(),
    };
  }, [from, to]);
  return (
    <mesh position={t.pos} quaternion={t.quat} material={material} castShadow receiveShadow>
      <cylinderGeometry args={[r2, r1, t.len, radial, 1]} />
    </mesh>
  );
}

function Lathe({ profile, segments = 28, material, ...props }) {
  const geometry = useMemo(() => new LatheGeometry(profile.map(([x, y]) => new Vector2(x, y)), segments), [profile, segments]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} material={material} castShadow receiveShadow {...props} />;
}

const lerp3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// ---- the person -------------------------------------------------------------
const PX = -0.08; // person's x; they face +z, the desk is in front of them
const HEAD_PIVOT = [PX, 1.36, -0.54]; // top of the neck - the head turns about this
const HR = 0.235; // head radius

const J = {
  hipL: [PX - 0.1, 0.62, -0.52], hipR: [PX + 0.1, 0.62, -0.52],
  kneeL: [PX - 0.115, 0.6, -0.1], kneeR: [PX + 0.115, 0.6, -0.1],
  ankleL: [PX - 0.115, 0.17, -0.06], ankleR: [PX + 0.115, 0.17, -0.06],
  shoulderL: [PX - 0.255, 1.15, -0.55], shoulderR: [PX + 0.255, 1.15, -0.55],
  elbowL: [PX - 0.32, 0.92, -0.37], elbowR: [PX + 0.32, 0.92, -0.37],
  wristL: [PX - 0.15, 1.0, -0.11], wristR: [PX + 0.15, 1.0, -0.11],
};

const TORSO_PROFILE = [
  [0.001, 0], [0.18, 0], [0.195, 0.06], [0.2, 0.18], [0.225, 0.3], [0.245, 0.4],
  [0.24, 0.47], [0.205, 0.53], [0.13, 0.58], [0.06, 0.6], [0.001, 0.6],
];

function Arm({ side, m }) {
  const s = side === 'L' ? 'L' : 'R';
  const shoulder = J[`shoulder${s}`];
  const elbow = J[`elbow${s}`];
  const wrist = J[`wrist${s}`];
  const sleeveEnd = useMemo(() => lerp3(shoulder, elbow, 0.55), [shoulder, elbow]);
  return (
    <group>
      <Seg from={shoulder} to={sleeveEnd} r1={0.09} r2={0.082} material={m.shirt} />
      <Seg from={sleeveEnd} to={elbow} r1={0.062} r2={0.055} material={m.skin} />
      <Ball r={0.055} material={m.skin} position={elbow} segments={14} />
      <Seg from={elbow} to={wrist} r1={0.055} r2={0.043} material={m.skin} />
      <Hand wrist={wrist} elbow={elbow} mirror={side === 'L' ? 1 : -1} m={m} />
    </group>
  );
}

function Hand({ wrist, elbow, mirror, m }) {
  const yaw = Math.atan2(wrist[0] - elbow[0], wrist[2] - elbow[2]);
  return (
    <group position={wrist} rotation={[0, yaw, 0]}>
      <Box size={[0.078, 0.034, 0.088]} radius={0.016} material={m.skin} position={[0, -0.006, 0.045]} />
      <Box size={[0.074, 0.026, 0.06]} radius={0.012} material={m.skin} position={[0, -0.022, 0.1]} rotation={[0.45, 0, 0]} />
      <Ball r={0.02} material={m.skin} segments={10} position={[mirror * 0.044, -0.008, 0.06]} scale={[1, 0.9, 1.9]} />
    </group>
  );
}

function Leg({ side, m }) {
  const s = side === 'L' ? 'L' : 'R';
  const hip = J[`hip${s}`];
  const knee = J[`knee${s}`];
  const ankle = J[`ankle${s}`];
  return (
    <group>
      <Seg from={hip} to={knee} r1={0.1} r2={0.084} material={m.trousers} />
      <Ball r={0.084} material={m.trousers} position={knee} segments={16} />
      <Seg from={knee} to={ankle} r1={0.078} r2={0.064} material={m.trousers} />
      <mesh material={m.trousers} position={ankle} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <torusGeometry args={[0.062, 0.012, 8, 20]} />
      </mesh>
      <mesh material={m.sock} position={[ankle[0], 0.13, ankle[2]]} castShadow>
        <cylinderGeometry args={[0.046, 0.046, 0.07, 14]} />
      </mesh>
      {/* shoe */}
      <group position={[ankle[0], 0, ankle[2] + 0.02]}>
        <Box size={[0.125, 0.035, 0.28]} radius={0.016} material={m.sole} position={[0, 0.018, 0.05]} />
        <Box size={[0.114, 0.08, 0.22]} radius={0.038} material={m.shoe} position={[0, 0.072, 0.03]} />
        <Ball r={0.06} material={m.shoe} position={[0, 0.058, 0.13]} scale={[0.95, 0.62, 1]} segments={16} />
      </group>
    </group>
  );
}

function Face({ m, eyeL, eyeR }) {
  return (
    <group position={[0, 0.21, 0.02]}>
      <Ball r={HR} material={m.skin} segments={32} scale={[0.94, 1.05, 1]} />
      {/* cheeks and chin */}
      <Ball r={0.18} material={m.skin} segments={24} position={[0, -0.09, 0.05]} scale={[1, 0.85, 0.95]} />
      <Ball r={0.05} material={m.skin} segments={14} position={[-0.215, -0.02, 0]} scale={[0.6, 1.1, 0.8]} />
      <Ball r={0.05} material={m.skin} segments={14} position={[0.215, -0.02, 0]} scale={[0.6, 1.1, 0.8]} />
      {/* eyes: the iris groups turn to follow the cursor */}
      {[[-0.08, eyeL], [0.08, eyeR]].map(([x, ref]) => (
        <group key={x} position={[x, 0.01, 0.198]}>
          <Ball r={0.042} material={m.eyeWhite} segments={16} shadow={false} />
          <group ref={ref}>
            <Ball r={0.027} material={m.iris} segments={14} position={[0, 0, 0.024]} shadow={false} />
            <Ball r={0.008} material={m.eyeWhite} segments={8} position={[0.01, 0.011, 0.05]} shadow={false} />
          </group>
        </group>
      ))}
      {/* brows, nose, smile */}
      {[-1, 1].map((sx) => (
        <mesh key={sx} material={m.hair} position={[sx * 0.082, 0.078, 0.207]} rotation={[0, 0, Math.PI / 2 + sx * 0.18]}>
          <capsuleGeometry args={[0.011, 0.055, 4, 8]} />
        </mesh>
      ))}
      <Ball r={0.03} material={m.skin} segments={14} position={[0, -0.035, 0.228]} scale={[0.85, 1, 1.15]} />
      <mesh material={m.lips} position={[0, -0.095, 0.226]} rotation={[-0.25, 0, Math.PI]} scale={[1, 1, 0.45]}>
        <torusGeometry args={[0.044, 0.011, 8, 18, Math.PI]} />
      </mesh>
      {/* curly hair */}
      <Ball r={HR * 1.02} material={m.hair} segments={24} position={[0, 0.075, -0.03]} scale={[1, 0.8, 1.04]} />
      {[
        [-0.2, 0.16, 0.1], [-0.1, 0.24, 0.13], [0.02, 0.26, 0.14], [0.14, 0.23, 0.12], [0.22, 0.14, 0.08],
        [-0.24, 0.1, -0.08], [0.25, 0.08, -0.08], [-0.12, 0.27, -0.1], [0.1, 0.28, -0.1], [0, 0.18, -0.24],
        [-0.18, 0.06, -0.2], [0.18, 0.06, -0.2], [-0.05, 0.27, 0.02], [0.07, 0.2, -0.2],
      ].map((p, i) => (
        <Ball key={i} r={0.088} material={m.hair} segments={12} position={p.map((v) => v * (HR / 0.27))} />
      ))}
    </group>
  );
}

function Person({ m, chest, headPivot, eyeL, eyeR }) {
  return (
    <group>
      <Leg side="L" m={m} />
      <Leg side="R" m={m} />
      <Box size={[0.38, 0.2, 0.32]} radius={0.09} material={m.trousers} position={[PX, 0.64, -0.58]} />

      {/* upper body: the chest group scales very slightly to breathe */}
      <group ref={chest} position={[PX, 0.66, -0.58]}>
        <Lathe profile={TORSO_PROFILE} material={m.shirt} rotation={[0.07, 0, 0]} scale={[1, 1, 0.74]} />
      </group>
      <Ball r={0.085} material={m.shirt} position={[PX - 0.235, 1.15, -0.555]} />
      <Ball r={0.085} material={m.shirt} position={[PX + 0.235, 1.15, -0.555]} />
      <mesh material={m.shirtDark} position={[PX, 1.235, -0.545]} rotation={[Math.PI / 2 - 0.08, 0, 0]} castShadow>
        <torusGeometry args={[0.088, 0.022, 10, 24]} />
      </mesh>
      <Seg from={[PX, 1.2, -0.55]} to={[PX, 1.38, -0.54]} r1={0.064} r2={0.06} material={m.skin} />
      <Arm side="L" m={m} />
      <Arm side="R" m={m} />

      <group ref={headPivot} position={HEAD_PIVOT} rotation-order="YXZ">
        <Face m={m} eyeL={eyeL} eyeR={eyeR} />
      </group>
    </group>
  );
}

// ---- furniture and props ------------------------------------------------------
const DESK = { x: 0.32, z: 0.12, top: 0.92, w: 1.74, d: 0.82, t: 0.055 };
const SURFACE = DESK.top + DESK.t / 2;

function Desk({ m }) {
  const { x, z, top, w, d, t } = DESK;
  const legH = top - t / 2;
  const px = x + 0.6; // pedestal
  return (
    <group>
      <Box size={[w, t, d]} radius={0.02} material={m.deskTop} position={[x, top, z]} />
      {/* left legs with a side rail */}
      {[-0.36, 0.36].map((dz) => (
        <Box key={dz} size={[0.055, legH, 0.055]} radius={0.015} material={m.deskBody} position={[x - 0.82, legH / 2, z + dz]} />
      ))}
      <Box size={[0.035, 0.035, 0.66]} radius={0.01} material={m.deskBody} position={[x - 0.82, 0.14, z]} />
      {/* drawer pedestal */}
      <Box size={[0.48, legH - 0.04, 0.76]} radius={0.015} material={m.deskBody} position={[px, (legH + 0.04) / 2, z]} />
      <Box size={[0.44, 0.04, 0.7]} radius={0.01} material={m.chairDark} position={[px, 0.02, z - 0.01]} />
      {[0.73, 0.47, 0.2].map((y) => (
        <group key={y} position={[px, y, z + 0.38]}>
          <Box size={[0.43, 0.235, 0.022]} radius={0.01} material={m.drawer} />
          <mesh material={m.metal} position={[0, 0.06, 0.02]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.008, 0.008, 0.15, 8]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function Chair({ m }) {
  return (
    <group position={[PX, 0, -0.66]}>
      <Box size={[0.52, 0.08, 0.5]} radius={0.04} material={m.chair} position={[0, 0.5, 0]} />
      <Box size={[0.05, 0.3, 0.04]} radius={0.015} material={m.chairDark} position={[0, 0.64, -0.26]} />
      <Box size={[0.48, 0.48, 0.065]} radius={0.05} material={m.chair} position={[0, 0.9, -0.28]} rotation={[-0.12, 0, 0]} />
      <mesh material={m.metal} position={[0, 0.3, 0]} castShadow>
        <cylinderGeometry args={[0.028, 0.034, 0.36, 12]} />
      </mesh>
      {[0, 1, 2, 3, 4].map((i) => {
        const a = (i / 5) * Math.PI * 2;
        return (
          <group key={i} rotation={[0, a, 0]}>
            <Box size={[0.04, 0.035, 0.3]} radius={0.012} material={m.chairDark} position={[0, 0.08, 0.15]} />
            <Ball r={0.03} material={m.chairDark} segments={10} position={[0, 0.03, 0.29]} />
          </group>
        );
      })}
    </group>
  );
}

function Monitor({ m }) {
  // Screen towards the person (back of the desk, turned slightly left), so
  // the viewer mostly sees its warm-coloured back.
  const angle = Math.atan2(-0.42, -1);
  return (
    <group position={[0.74, SURFACE, -0.02]} rotation={[0, angle, 0]}>
      <mesh material={m.monitor} position={[0, 0.01, -0.04]} scale={[1, 1, 0.7]} castShadow receiveShadow>
        <cylinderGeometry args={[0.14, 0.15, 0.02, 28]} />
      </mesh>
      <Box size={[0.06, 0.34, 0.035]} radius={0.015} material={m.monitor} position={[0, 0.18, -0.07]} rotation={[-0.08, 0, 0]} />
      <Box size={[0.86, 0.52, 0.035]} radius={0.017} material={m.monitor} position={[0, 0.53, 0]} />
      <Box size={[0.5, 0.3, 0.05]} radius={0.02} material={m.monitor} position={[0, 0.51, -0.03]} />
      <Box size={[0.84, 0.5, 0.01]} radius={0.004} material={m.bezel} position={[0, 0.53, 0.018]} shadow={false} />
      <mesh material={m.screen} position={[0, 0.535, 0.024]}>
        <planeGeometry args={[0.8, 0.45]} />
      </mesh>
      {[[-0.22, 0.68, 0.3, 'code1'], [-0.18, 0.63, 0.38, 'code2'], [-0.25, 0.58, 0.24, 'code1'], [-0.14, 0.53, 0.46, 'code1'], [-0.2, 0.48, 0.3, 'code2']].map(([cx, cy, w, mat], i) => (
        <mesh key={i} material={m[mat]} position={[cx + w / 2 - 0.12, cy, 0.025]}>
          <planeGeometry args={[w, 0.018]} />
        </mesh>
      ))}
    </group>
  );
}

function Keyboard({ m }) {
  const keys = useRef();
  useLayoutEffect(() => {
    const o = new Object3D();
    let i = 0;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 12; c++) {
        o.position.set(-0.2 + c * 0.0365, 0, -0.045 + r * 0.04);
        o.updateMatrix();
        keys.current.setMatrixAt(i++, o.matrix);
      }
    }
    keys.current.instanceMatrix.needsUpdate = true;
  }, []);
  return (
    <group position={[PX + 0.02, SURFACE, -0.05]}>
      <Box size={[0.5, 0.02, 0.16]} radius={0.008} material={m.keyboard} position={[0, 0.01, 0]} />
      <instancedMesh ref={keys} args={[undefined, m.key, 36]} position={[0, 0.026, 0]} receiveShadow>
        <boxGeometry args={[0.03, 0.012, 0.032]} />
      </instancedMesh>
      {/* mouse */}
      <Ball r={0.034} material={m.keyboard} segments={14} position={[0.33, 0.014, 0.01]} scale={[0.8, 0.5, 1.25]} />
    </group>
  );
}

function DeskProps({ m }) {
  return (
    <group>
      {/* notebook and pen */}
      <group position={[0.02, SURFACE, 0.27]} rotation={[0, 0.25, 0]}>
        <Box size={[0.22, 0.016, 0.3]} radius={0.006} material={m.paper} position={[0, 0.008, 0]} />
        <Box size={[0.225, 0.008, 0.305]} radius={0.004} material={m.notebook} position={[0, 0.02, 0]} />
        <mesh material={m.monitor} position={[0.04, 0.032, 0.02]} rotation={[Math.PI / 2, 0, 0.6]} castShadow>
          <cylinderGeometry args={[0.007, 0.007, 0.16, 8]} />
        </mesh>
      </group>
      {/* mug of coffee */}
      <group position={[0.33, SURFACE, 0.3]}>
        <Lathe
          profile={MUG_PROFILE}
          segments={24}
          material={m.mug}
        />
        <mesh material={m.coffee} position={[0, 0.1, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.049, 20]} />
        </mesh>
        <mesh material={m.mug} position={[0.058, 0.06, 0]} rotation={[0, 0, -Math.PI / 2]} castShadow>
          <torusGeometry args={[0.028, 0.009, 8, 14, Math.PI]} />
        </mesh>
      </group>
    </group>
  );
}

const MUG_PROFILE = [[0.001, 0], [0.048, 0], [0.052, 0.01], [0.055, 0.115], [0.05, 0.115], [0.047, 0.012], [0.001, 0.012]];
const POT_PROFILE = [[0.001, 0], [0.14, 0], [0.152, 0.015], [0.18, 0.31], [0.205, 0.32], [0.212, 0.38], [0.196, 0.386], [0.19, 0.35], [0.001, 0.35]];

/** A leaf: a plane shaped to a pointed outline, folded along the midrib and arched. */
function makeLeafGeometry(length, width, bend) {
  const g = new PlaneGeometry(1, 1, 2, 10);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) + 0.5; // 0 at the base, 1 at the tip
    const half = (width / 2) * Math.pow(Math.sin(Math.PI * Math.min(1, t)), 0.75);
    const x = p.getX(i) * 2 * half;
    p.setXYZ(i, x, t * length, bend * t * t * length - Math.abs(x) * 0.35);
  }
  g.computeVertexNormals();
  return g;
}

const LEAVES = [
  { a: 0.2, tilt: 0.25, len: 0.6, w: 0.15, mat: 'leaf' },
  { a: 1.1, tilt: 0.5, len: 0.52, w: 0.14, mat: 'leafLight' },
  { a: 1.9, tilt: 0.42, len: 0.56, w: 0.15, mat: 'leaf' },
  { a: 2.7, tilt: 0.62, len: 0.46, w: 0.13, mat: 'leafLight' },
  { a: 3.5, tilt: 0.35, len: 0.58, w: 0.15, mat: 'leaf' },
  { a: 4.3, tilt: 0.58, len: 0.48, w: 0.13, mat: 'leafLight' },
  { a: 5.1, tilt: 0.45, len: 0.54, w: 0.14, mat: 'leaf' },
  { a: 5.8, tilt: 0.7, len: 0.42, w: 0.12, mat: 'leafLight' },
  { a: 0.7, tilt: 0.12, len: 0.66, w: 0.15, mat: 'leaf' },
];

function Plant({ m }) {
  const geos = useMemo(() => LEAVES.map((l) => makeLeafGeometry(l.len, l.w, 0.45)), []);
  useEffect(() => () => geos.forEach((g) => g.dispose()), [geos]);
  return (
    <group position={[-1.2, 0, 0.82]}>
      <Lathe profile={POT_PROFILE} material={m.pot} />
      <mesh material={m.soil} position={[0, 0.355, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[0.188, 24]} />
      </mesh>
      {LEAVES.map((l, i) => (
        <group key={i} position={[0, 0.34, 0]} rotation={[0, l.a, 0]}>
          <mesh material={m.stem} position={[0, 0.06, Math.sin(l.tilt) * 0.05]} rotation={[l.tilt * 0.6, 0, 0]}>
            <cylinderGeometry args={[0.008, 0.01, 0.13, 6]} />
          </mesh>
          <mesh geometry={geos[i]} material={m[l.mat]} position={[0, 0.1, Math.sin(l.tilt) * 0.08]} rotation={[l.tilt, 0, 0]} castShadow receiveShadow />
        </group>
      ))}
    </group>
  );
}

function Platform({ m }) {
  return (
    <group>
      <mesh material={m.platform} position={[0, -0.3, 0]} receiveShadow>
        <cylinderGeometry args={[1.8, 1.8, 0.6, 72]} />
      </mesh>
      <mesh material={m.platformTop} position={[0, 0.003, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[1.68, 72]} />
      </mesh>
      <mesh material={m.platformRim} position={[0, -0.006, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.785, 0.022, 8, 96]} />
      </mesh>
    </group>
  );
}

// ---- camera, environment, motion ----------------------------------------------
const TARGET = [0.12, 0.82, 0.05];
const CAMERA_POS = [-2.5, 2.7, 6.4];
const BASE_FOV = 28;
const SCENE_WIDTH = 4.1; // world units that must stay in frame horizontally

/**
 * Keeps the scene in frame whatever the panel's shape: in a narrow (portrait)
 * canvas the vertical field of view widens until SCENE_WIDTH fits across.
 */
function FitCamera() {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const distance = Math.hypot(...CAMERA_POS.map((v, i) => v - TARGET[i]));
    const aspect = size.width / Math.max(1, size.height);
    const halfH = Math.atan(SCENE_WIDTH / 2 / distance);
    const needed = (2 * Math.atan(Math.tan(halfH) / aspect) * 180) / Math.PI;
    camera.fov = Math.max(BASE_FOV, needed);
    camera.lookAt(...TARGET);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, size, invalidate]);
  return null;
}

/** Soft image-based lighting from a room generated in code (no texture files). */
function Environment({ intensity }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const pmrem = new PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const env = pmrem.fromScene(room, 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = intensity;
    invalidate();
    return () => {
      scene.environment = null;
      env.dispose();
      pmrem.dispose();
      room.dispose?.();
    };
  }, [gl, scene, intensity, invalidate]);
  return null;
}

const INTRO_SECONDS = 2.2;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
// Where the head looks with no cursor yet: at the viewer
const yawToCamera = Math.atan2(CAMERA_POS[0] - HEAD_PIVOT[0], CAMERA_POS[2] - HEAD_PIVOT[2]);
const pitchToCamera = Math.atan2(CAMERA_POS[1] - HEAD_PIVOT[1] - 0.2, Math.hypot(CAMERA_POS[0] - HEAD_PIVOT[0], CAMERA_POS[2] - HEAD_PIVOT[2]));
const YAW_LIMIT = MathUtils.degToRad(65);
const PITCH_UP = MathUtils.degToRad(28);
const PITCH_DOWN = MathUtils.degToRad(22);
const damp = (current, target, lambda, dt) => current + (target - current) * (1 - Math.exp(-lambda * dt));

function applyIntro(root, intro) {
  const e = easeOutCubic(intro);
  root.position.y = MathUtils.lerp(-3.4, 0, e);
  root.rotation.y = MathUtils.lerp(-Math.PI * 2, 0, easeInOutSine(intro));
  root.scale.setScalar(MathUtils.lerp(0.9, 1, e));
}

function World({ m, animate, reducedMotion }) {
  const root = useRef();
  const chest = useRef();
  const headPivot = useRef();
  const eyeL = useRef();
  const eyeR = useRef();
  const pointer = useRef(null);
  const state = useRef({ intro: reducedMotion ? 1 : 0, t: 0, yaw: yawToCamera, pitch: -pitchToCamera, eyeYaw: 0, eyePitch: 0 });
  const tmp = useMemo(() => new Vector3(), []);

  // The cursor anywhere on the page, not only over the canvas
  useEffect(() => {
    const onMove = (e) => { pointer.current = { x: e.clientX, y: e.clientY, at: performance.now() }; };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  // Starting pose: below its resting place, ready to rise - or the finished
  // pose straight away with reduced motion.
  useLayoutEffect(() => {
    if (reducedMotion) state.current.intro = 1;
    applyIntro(root.current, state.current.intro);
    headPivot.current.rotation.set(state.current.pitch, state.current.yaw, 0);
  }, [reducedMotion]);

  useFrame(({ camera, gl }, delta) => {
    if (!animate) return;
    const s = state.current;
    const dt = Math.min(delta, 0.1); // no jump after a long frame
    s.t += dt;

    // entrance: rise with one smooth turn
    if (s.intro < 1) {
      s.intro = Math.min(1, s.intro + dt / INTRO_SECONDS);
      applyIntro(root.current, s.intro);
    }

    // breathing: a slight swell of the chest and a tiny rise of the head
    const breath = Math.sin(s.t * 1.6);
    chest.current.scale.set(1 + breath * 0.008, 1 + breath * 0.012, 1 + breath * 0.012);
    headPivot.current.position.y = HEAD_PIVOT[1] + breath * 0.004;

    // where the head should look
    let yaw = yawToCamera;
    let pitch = -pitchToCamera;
    const p = pointer.current;
    if (p && s.intro > 0.85) {
      const rect = gl.domElement.getBoundingClientRect();
      headPivot.current.getWorldPosition(tmp);
      tmp.y += 0.2;
      tmp.project(camera);
      const hx = rect.left + ((tmp.x + 1) / 2) * rect.width;
      const hy = rect.top + ((1 - tmp.y) / 2) * rect.height;
      const depth = rect.height * 0.9; // how far in front of the screen the head "is"
      yaw = yawToCamera + Math.atan2(p.x - hx, depth);
      pitch = -pitchToCamera + Math.atan2(p.y - hy, depth);
    }
    yaw = MathUtils.clamp(yaw, -YAW_LIMIT, YAW_LIMIT);
    pitch = MathUtils.clamp(pitch, -PITCH_UP, PITCH_DOWN);

    // the head eases there; the eyes get there first and take up the rest
    s.yaw = damp(s.yaw, yaw, 4.5, dt);
    s.pitch = damp(s.pitch, pitch, 4.5, dt);
    s.eyeYaw = damp(s.eyeYaw, MathUtils.clamp((yaw - s.yaw) * 1.4, -0.35, 0.35), 14, dt);
    s.eyePitch = damp(s.eyePitch, MathUtils.clamp((pitch - s.pitch) * 1.4, -0.25, 0.25), 14, dt);
    headPivot.current.rotation.set(s.pitch, s.yaw, 0);
    eyeL.current.rotation.set(s.eyePitch, s.eyeYaw, 0);
    eyeR.current.rotation.set(s.eyePitch, s.eyeYaw, 0);
  });

  return (
    <group ref={root}>
      <Platform m={m} />
      <Desk m={m} />
      <Chair m={m} />
      <Person m={m} chest={chest} headPivot={headPivot} eyeL={eyeL} eyeR={eyeR} />
      <Monitor m={m} />
      <Keyboard m={m} />
      <DeskProps m={m} />
      <Plant m={m} />
    </group>
  );
}

function Scene({ isDark, animate, reducedMotion }) {
  const m = useMaterials();
  return (
    <>
      <FitCamera />
      <Environment intensity={isDark ? 0.35 : 0.45} />
      <hemisphereLight args={['#FFFFFF', isDark ? '#55657C' : '#A9B8CC', isDark ? 0.25 : 0.35]} />
      {/* key: warm, front-right and above, casting soft shadows */}
      <directionalLight
        position={[4, 6.5, 5]}
        intensity={2.4}
        color="#FFF2E2"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-3}
        shadow-camera-right={3}
        shadow-camera-top={3}
        shadow-camera-bottom={-3}
        shadow-camera-near={1}
        shadow-camera-far={20}
        shadow-bias={-0.0003}
        shadow-normalBias={0.02}
        shadow-radius={6}
      />
      {/* fill: cool, from the left, low */}
      <directionalLight position={[-5, 2.5, 4]} intensity={0.6} color="#E3ECFF" />
      {/* rim: from behind, to lift the silhouette off the background */}
      <directionalLight position={[1.5, 4.5, -6]} intensity={isDark ? 2.2 : 1.0} color={isDark ? '#A9C8F5' : '#FFFFFF'} />
      <World m={m} animate={animate} reducedMotion={reducedMotion} />
    </>
  );
}

const LoginScene = ({ isDark = false, animate = true, reducedMotion = false, onContextLost }) => (
  <Canvas
    aria-hidden="true"
    frameloop={animate ? 'always' : 'demand'}
    shadows="percentage"
    dpr={[1, 2]}
    camera={{ position: CAMERA_POS, fov: BASE_FOV }}
    gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }}
    onCreated={({ camera, gl }) => {
      camera.lookAt(...TARGET);
      gl.domElement.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        onContextLost?.();
      }, { once: true });
    }}
  >
    <Scene isDark={isDark} animate={animate} reducedMotion={reducedMotion} />
  </Canvas>
);

export default LoginScene;
