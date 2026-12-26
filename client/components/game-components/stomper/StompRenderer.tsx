// Draws stomps: a shockwave that runs along the ground to the edge of the
// stomp's reach, fading as it goes (as the damage does), flying rock, and sparks off the ball's metal. Ordinary landings get a little dust.
// Pooled like FireballRenderer: no lights, nothing allocated per frame.
import React, { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  AdditiveBlending,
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
  MeshLambertMaterial,
  Quaternion,
  Vector3,
} from 'three';

import { addCameraShake, hearingDistance } from '@/lib/fireballs';
import { addCameraKick } from '@/lib/cameraKick';
import { playSlam } from '@/lib/combatSound';
import { effectDelta } from '@/lib/hitStop';
import { addBlastLight, litByOrbs } from '../player/orbLight';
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
const CLOD_LIFE_S = 1;
/** Clods for a landing that is no slam, at most. */
const DUST_PER_LANDING = 8;
const CLOD_GRAVITY = 30;
const MAX_SPARKS = 72;
const SPARKS_PER_STOMP = 24;
const SPARK_LIFE_S = 0.45;
/** Shake for someone right there; none past SHAKE_REACH times the stomp's reach. */
const SHAKE = 0.7;
const KICK = 0.45;
const SHAKE_REACH = 2;

const WAVE_COLOR = '#ffc46b';
const FLASH_COLOR = new Color('#ffb347');
const SPARK_COLOR = '#ffd08a';
const CLOD_COLORS = ['#8a6238', '#a87b4a', '#6b4a2b'].map((c) => new Color(c));

const COS = Array.from({ length: SEGMENTS + 1 }, (_, i) => Math.cos((i / SEGMENTS) * Math.PI * 2));
const SIN = Array.from({ length: SEGMENTS + 1 }, (_, i) => Math.sin((i / SEGMENTS) * Math.PI * 2));

interface Wave { age: number; x: number; y: number; z: number; radius: number; power: number; mesh: Mesh<BufferGeometry, MeshBasicMaterial>; }
interface Clod { age: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number; spin: number; axis: Vector3; }
interface Spark { age: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; }

const _m = new Matrix4();
const _q = new Quaternion();
const _pos = new Vector3();
const _scale = new Vector3();
const _dir = new Vector3();
const Z_AXIS = new Vector3(0, 0, 1);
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
    const clods: Clod[] = Array.from({ length: MAX_CLODS }, () => ({ age: CLOD_LIFE_S, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, spin: 0, axis: new Vector3(0, 1, 0) }));
    const clodMesh = new InstancedMesh(new IcosahedronGeometry(1, 0), litByOrbs(new MeshLambertMaterial({ flatShading: true, emissive: '#1c130b' })), MAX_CLODS);
    clodMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    clodMesh.frustumCulled = false;
    for (let i = 0; i < MAX_CLODS; i++) {
      clodMesh.setMatrixAt(i, HIDDEN);
      clodMesh.setColorAt(i, CLOD_COLORS[i % CLOD_COLORS.length]);
    }
    const sparks: Spark[] = Array.from({ length: MAX_SPARKS }, () => ({ age: SPARK_LIFE_S, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }));
    const sparkMesh = new InstancedMesh(
      new IcosahedronGeometry(1, 0),
      new MeshBasicMaterial({ color: SPARK_COLOR, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, fog: false }),
      MAX_SPARKS,
    );
    sparkMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    sparkMesh.frustumCulled = false;
    sparkMesh.renderOrder = 2;
    for (let i = 0; i < MAX_SPARKS; i++) sparkMesh.setMatrixAt(i, HIDDEN);
    return { waves, clods, clodMesh, sparks, sparkMesh, nextWave: 0, nextClod: 0, nextSpark: 0 };
  }, []);

  useEffect(() => {
    const { waves, clodMesh, sparkMesh } = pool;
    const flat = waves.map((w) => w.mesh);
    scene.add(clodMesh, sparkMesh, ...flat);
    return () => {
      resetStomps();
      scene.remove(clodMesh, sparkMesh, ...flat);
      for (const mesh of flat) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      for (const mesh of [clodMesh, sparkMesh]) {
        mesh.geometry.dispose();
        (mesh.material as MeshBasicMaterial | MeshLambertMaterial).dispose();
        mesh.dispose();
      }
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
      c.spin = 4 + Math.random() * 14;
      c.axis.randomDirection();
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
        // A few big slabs among the small stuff.
        const size = i % 6 === 0 ? 0.45 + Math.random() * 0.25 : 0.12 + Math.random() * 0.22;
        throwClod(point.x, point.y, point.z, (5 + Math.random() * 11) * force, (7 + Math.random() * 10) * force, size * force);
      }
      for (let i = 0; i < SPARKS_PER_STOMP; i++) {
        const k = pool.sparks[pool.nextSpark];
        pool.nextSpark = (pool.nextSpark + 1) % MAX_SPARKS;
        const angle = Math.random() * Math.PI * 2;
        const out = (12 + Math.random() * 16) * force;
        k.age = Math.random() * 0.15;
        k.x = point.x + Math.cos(angle); k.y = point.y + 0.5; k.z = point.z + Math.sin(angle);
        k.vx = Math.cos(angle) * out; k.vy = 3 + Math.random() * 11; k.vz = Math.sin(angle) * out;
      }
      addBlastLight(point.x, point.y + 1, point.z, FLASH_COLOR, radius * 0.7, 1.6);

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

    for (let i = 0; i < MAX_SPARKS; i++) {
      const k = pool.sparks[i];
      if (k.age < SPARK_LIFE_S) k.age += dt;
      if (k.age >= SPARK_LIFE_S) {
        pool.sparkMesh.setMatrixAt(i, HIDDEN);
        continue;
      }
      k.vy -= CLOD_GRAVITY * dt;
      k.x += k.vx * dt; k.y += k.vy * dt; k.z += k.vz * dt;
      // A thin streak along its flight.
      const thin = 0.07 * (1 - k.age / SPARK_LIFE_S);
      _dir.set(k.vx, k.vy, k.vz);
      const speed = _dir.length();
      _q.setFromUnitVectors(Z_AXIS, _dir.divideScalar(speed || 1));
      pool.sparkMesh.setMatrixAt(i, _m.compose(_pos.set(k.x, k.y, k.z), _q, _scale.set(thin, thin, speed * 0.025)));
    }
    pool.sparkMesh.instanceMatrix.needsUpdate = true;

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
      _q.setFromAxisAngle(c.axis, c.spin * c.age);
      pool.clodMesh.setMatrixAt(i, _m.compose(_pos, _q, _scale));
    }
    pool.clodMesh.instanceMatrix.needsUpdate = true;
  });

  return null;
};

export default StompRenderer;
