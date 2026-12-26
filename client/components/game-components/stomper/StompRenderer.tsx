// Draws stomps: a shockwave that runs along the ground to the edge of the
// stomp's reach, fading as it goes (as the damage does), and a burst of dirt.
// Ordinary landings get a little dust.
// Pooled like FireballRenderer: no lights, nothing allocated per frame.
import React, { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
} from 'three';

import { addCameraShake, hearingDistance } from '@/lib/fireballs';
import { addCameraKick } from '@/lib/cameraKick';
import { playSlam } from '@/lib/combatSound';
import { effectDelta } from '@/lib/hitStop';
import { resetStomps, takeLanding, takeStomp, type StompedPayload } from '@/lib/stomps';
import { terrainHeight } from '../../../../shared/terrain';

const MAX_WAVES = 4;
const SEGMENTS = 72;
const WAVE_S = 0.55;
/** Widest the bright band gets, as a share of the reach. */
const BAND = 0.22;
/** Height of the wave's crest above the ground, times the stomp's power. */
const CREST = 1.1;
const MAX_CLODS = 96;
const CLODS_PER_STOMP = 30;
/** Clods for a landing that is no slam, at most. */
const DUST_PER_LANDING = 8;
const CLOD_LIFE_S = 0.8;
const CLOD_GRAVITY = 30;
/** Shake for someone right there; none past SHAKE_REACH times the stomp's reach. */
const SHAKE = 0.7;
const KICK = 0.45;
const SHAKE_REACH = 2;

const WAVE_COLOR = '#ffc46b';
const CLOD_COLORS = ['#6b4a2b', '#8a6238', '#4d3a26'].map((c) => new Color(c));

const COS = Array.from({ length: SEGMENTS + 1 }, (_, i) => Math.cos((i / SEGMENTS) * Math.PI * 2));
const SIN = Array.from({ length: SEGMENTS + 1 }, (_, i) => Math.sin((i / SEGMENTS) * Math.PI * 2));

interface Wave { age: number; x: number; y: number; z: number; radius: number; power: number; mesh: Mesh<BufferGeometry, MeshBasicMaterial>; }
interface Clod { age: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number; }

const _m = new Matrix4();
const _q = new Quaternion();
const _pos = new Vector3();
const _scale = new Vector3();
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

/** A band of three circles (inner edge, crest, outer edge): 3 vertices per spoke, 4 triangles per segment. */
function waveGeometry() {
  const geometry = new BufferGeometry();
  const position = new BufferAttribute(new Float32Array((SEGMENTS + 1) * 9), 3);
  position.setUsage(DynamicDrawUsage);
  geometry.setAttribute('position', position);
  const index: number[] = [];
  for (let i = 0; i < SEGMENTS; i++) {
    const a = i * 3;
    const b = a + 3;
    for (const k of [0, 1]) index.push(a + k, a + k + 1, b + k, b + k, a + k + 1, b + k + 1);
  }
  geometry.setIndex(index);
  return geometry;
}

/** The ground near `y`: a stomp on a treetop keeps its wave up there instead of dropping it to the forest floor. */
const groundNear = (x: number, y: number, z: number, onGround: boolean) => (onGround ? terrainHeight(x, z) : y);

function shapeWave(w: Wave, onGround: boolean) {
  const t = w.age / WAVE_S;
  const outer = w.radius * (1 - (1 - t) * (1 - t)); // fast, then easing to a stop at the reach
  const inner = Math.max(0, outer - w.radius * BAND);
  const crest = (inner + outer) / 2;
  const lift = CREST * w.power * (1 - t);
  const position = w.mesh.geometry.getAttribute('position') as BufferAttribute;
  for (let i = 0; i <= SEGMENTS; i++) {
    for (let k = 0; k < 3; k++) {
      const r = k === 0 ? inner : k === 1 ? crest : outer;
      const x = w.x + COS[i] * r;
      const z = w.z + SIN[i] * r;
      position.setXYZ(i * 3 + k, x, groundNear(x, w.y, z, onGround) + 0.15 + (k === 1 ? lift : 0), z);
    }
  }
  position.needsUpdate = true;
  w.mesh.material.opacity = 0.75 * (1 - t);
}

/** `rate` is how fast time runs (replays pause and speed up); the live game leaves it out. */
export const StompRenderer: React.FC<{ rate?: () => number }> = ({ rate }) => {
  const scene = useThree((s) => s.scene);

  const pool = useMemo(() => {
    const waves: Wave[] = Array.from({ length: MAX_WAVES }, () => {
      const mesh = new Mesh(
        waveGeometry(),
        new MeshBasicMaterial({ color: WAVE_COLOR, transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false, fog: false }),
      );
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 2;
      return { age: WAVE_S, x: 0, y: 0, z: 0, radius: 1, power: 1, mesh };
    });
    const clods: Clod[] = Array.from({ length: MAX_CLODS }, () => ({ age: CLOD_LIFE_S, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0 }));
    const clodMesh = new InstancedMesh(new IcosahedronGeometry(1, 0), new MeshBasicMaterial(), MAX_CLODS);
    clodMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    clodMesh.frustumCulled = false;
    for (let i = 0; i < MAX_CLODS; i++) {
      clodMesh.setMatrixAt(i, HIDDEN);
      clodMesh.setColorAt(i, CLOD_COLORS[i % CLOD_COLORS.length]);
    }
    return { waves, clods, clodMesh, nextWave: 0, nextClod: 0 };
  }, []);

  useEffect(() => {
    const { waves, clodMesh } = pool;
    scene.add(clodMesh, ...waves.map((w) => w.mesh));
    return () => {
      resetStomps();
      scene.remove(clodMesh, ...waves.map((w) => w.mesh));
      for (const { mesh } of waves) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      clodMesh.geometry.dispose();
      (clodMesh.material as MeshBasicMaterial).dispose();
      clodMesh.dispose();
    };
  }, [scene, pool]);

  useFrame((state, rawDelta) => {
    const dt = effectDelta(Math.min(rawDelta, 0.1) * (rate ? rate() : 1));
    const cam = state.camera.position;

    const throwClod = (x: number, y: number, z: number, out: number, up: number, size: number) => {
      const c = pool.clods[pool.nextClod];
      pool.nextClod = (pool.nextClod + 1) % MAX_CLODS;
      const angle = Math.random() * Math.PI * 2;
      c.age = Math.random() * 0.2;
      c.x = x + Math.cos(angle) * 1.2; c.y = y + 0.2; c.z = z + Math.sin(angle) * 1.2;
      c.vx = Math.cos(angle) * out; c.vy = up; c.vz = Math.sin(angle) * out;
      c.size = size;
    };

    const start = ({ point, radius, power }: StompedPayload) => {
      const w = pool.waves[pool.nextWave];
      pool.nextWave = (pool.nextWave + 1) % MAX_WAVES;
      w.age = 0;
      w.x = point.x; w.y = point.y; w.z = point.z;
      w.radius = radius;
      w.power = power;
      const force = Math.sqrt(power);

      for (let i = 0; i < CLODS_PER_STOMP; i++) {
        throwClod(point.x, point.y, point.z, (5 + Math.random() * 11) * force, (6 + Math.random() * 9) * force, (0.12 + Math.random() * 0.25) * force);
      }

      const closeness = 1 - Math.hypot(point.x - cam.x, point.y - cam.y, point.z - cam.z) / (radius * SHAKE_REACH);
      if (closeness > 0) {
        addCameraShake(SHAKE * closeness * power);
        addCameraKick(point, cam, KICK * closeness * power);
      }
      playSlam(hearingDistance(point.x, point.y, point.z), power);
    };
    for (let s = takeStomp(); s; s = takeStomp()) start(s);
    for (let l = takeLanding(); l; l = takeLanding()) {
      const count = Math.min(DUST_PER_LANDING, Math.round(l.speed / 5));
      for (let i = 0; i < count; i++) throwClod(l.x, l.y, l.z, 3 + Math.random() * 3, 1.5 + Math.random() * 2.5, 0.07 + Math.random() * 0.1);
    }

    for (const w of pool.waves) {
      if (w.age < WAVE_S) w.age += dt;
      w.mesh.visible = w.age < WAVE_S;
      if (w.mesh.visible) shapeWave(w, w.y - terrainHeight(w.x, w.z) < 2);
    }

    for (let i = 0; i < MAX_CLODS; i++) {
      const c = pool.clods[i];
      if (c.age >= CLOD_LIFE_S) continue;
      c.age += dt;
      if (c.age >= CLOD_LIFE_S) {
        pool.clodMesh.setMatrixAt(i, HIDDEN);
        continue;
      }
      c.vy -= CLOD_GRAVITY * dt;
      c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
      _pos.set(c.x, c.y, c.z);
      _scale.setScalar(c.size * (1 - c.age / CLOD_LIFE_S));
      pool.clodMesh.setMatrixAt(i, _m.compose(_pos, _q, _scale));
    }
    pool.clodMesh.instanceMatrix.needsUpdate = true;
  });

  return null;
};

export default StompRenderer;
