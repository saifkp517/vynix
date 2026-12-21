// Draws every fireball, its trail, and the explosions. Phone-cheap by design:
//   - no lights (adding or removing one recompiles every lit shader): fireballs,
//     flashes and sparks are unlit additive materials;
//   - five InstancedMeshes in total (cores, glows, particles, flashes, scorch
//     marks), all allocated once and never resized;
//   - nothing is allocated in the frame loop (module scratch objects only).
// State lives in lib/fireballs.ts; this component only reads it.
import React, { useEffect, useMemo } from 'react';
import { SHIELD_COLOR } from '../shield/ShieldArc';
import { useFrame, useThree } from '@react-three/fiber';
import {
  AdditiveBlending,
  CircleGeometry,
  Color,
  DynamicDrawUsage,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MultiplyBlending,
  Quaternion,
  Vector3,
} from 'three';

import {
  MAX_FIREBALLS,
  addCameraShake,
  explosionsPending,
  fireballs,
  takeExplosion,
  updateFireballs,
  volumeAt,
} from '@/lib/fireballs';
import { playSound } from '@/lib/sound';
import { EXPLOSION_RADIUS, FIREBALL_RADIUS, FIREBALL_SPEED } from '../../../../shared/fireball';
import { distancePower } from '../../../../shared/distancePower';
import { LEVEL_BLAST_RADIUS, LEVEL_FIREBALL_COLOR } from '../../../../shared/levels';
import { levelOf } from '@/lib/levels';

// Fireball colour by the caster's streak level: yellow, orange, red. Trail
// puffs mix the level colour with a darker shade of it.
// One extra look after the levels: a blast stopped by a shield.
const BLOCKED_LOOK = LEVEL_FIREBALL_COLOR.length;
const LEVEL_COLORS = [...LEVEL_FIREBALL_COLOR, SHIELD_COLOR].map((c) => new Color(c));
const LEVEL_DARK = LEVEL_COLORS.map((c) => c.clone().multiplyScalar(0.6));
const LEVEL_CORE = LEVEL_COLORS.map((c) => c.clone().lerp(new Color(1, 1, 0.9), 0.6));
import { terrainGradient, terrainHeight } from '../../../../shared/terrain';

// ── Pool sizes ───────────────────────────────────────────────────────────────
const MAX_PARTICLES = 220;
const MAX_FLASHES = 6;
const MAX_SCORCH = 8;

// ── Look ─────────────────────────────────────────────────────────────────────
const TRAIL_INTERVAL_S = 0.018;
const TRAIL_LIFE_S = 0.4;
const FLASH_LIFE_S = 0.4;
const BURST_PARTICLES = 26;
const SCORCH_LIFE_S = 14;
const SCORCH_FADE_START_S = 7;
const SCORCH_RADIUS = EXPLOSION_RADIUS * 0.55;
const SCORCH_MAX_DARKNESS = 0.3; // multiply colour at full strength (lower = darker)
/** Shake at the blast centre, before MAX_SHAKE caps it; falls off to nothing at SHAKE_RANGE. */
const SHAKE_AT_CENTRE = 0.9;
const SHAKE_RANGE = 45;

const ORANGE = new Color(1.0, 0.55, 0.12);
const RED = new Color(0.9, 0.18, 0.05);
const WHITE_HOT = new Color(1.0, 0.9, 0.6);

// ── Pool state (module level so the frame loop allocates nothing) ────────────
interface Particle {
  active: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  age: number;
  life: number;
  size: number;
  gravity: number;
  r: number; g: number; b: number;
}
const particles: Particle[] = Array.from({ length: MAX_PARTICLES }, () => ({
  active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 1, gravity: 0, r: 1, g: 1, b: 1,
}));
let nextParticle = 0;

function emitParticle(
  x: number, y: number, z: number,
  vx: number, vy: number, vz: number,
  life: number, size: number, gravity: number, color: Color,
) {
  // Round-robin: a full pool simply overwrites the oldest-ish slot.
  const p = particles[nextParticle];
  nextParticle = (nextParticle + 1) % MAX_PARTICLES;
  p.active = true;
  p.x = x; p.y = y; p.z = z;
  p.vx = vx; p.vy = vy; p.vz = vz;
  p.age = 0; p.life = life; p.size = size; p.gravity = gravity;
  p.r = color.r; p.g = color.g; p.b = color.b;
}

interface Flash { active: boolean; x: number; y: number; z: number; age: number; level: number; scale: number; }
const flashes: Flash[] = Array.from({ length: MAX_FLASHES }, () => ({ active: false, x: 0, y: 0, z: 0, age: 0, level: 1, scale: 1 }));
let nextFlash = 0;

interface Scorch { active: boolean; x: number; y: number; z: number; nx: number; ny: number; nz: number; age: number; size: number; }
const scorches: Scorch[] = Array.from({ length: MAX_SCORCH }, () => ({ active: false, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, age: 0, size: 1 }));
let nextScorch = 0;

const _m = new Matrix4();
const _q = new Quaternion();
const _qId = new Quaternion();
const _pos = new Vector3();
const _scale = new Vector3();
const _color = new Color();
const _up = new Vector3(0, 1, 0);
const _normal = new Vector3();
const _grad = { x: 0, z: 0 };
const ZERO_SCALE = new Matrix4().makeScale(0, 0, 0);

function explode(x: number, y: number, z: number, fizzled: boolean, cx: number, cy: number, cz: number, level: number, blastScale: number) {
  const scale = (fizzled ? 0.35 : 1) * blastScale;
  const main = LEVEL_COLORS[level];
  const dark = LEVEL_DARK[level];

  // Sparks and fire.
  const count = fizzled ? 8 : BURST_PARTICLES;
  for (let i = 0; i < count; i++) {
    // Random direction, biased upward a little.
    let dx = Math.random() * 2 - 1;
    let dy = Math.random() * 1.4 - 0.3;
    let dz = Math.random() * 2 - 1;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;
    const speed = (6 + Math.random() * 16) * scale;
    const hot = Math.random() < 0.35;
    emitParticle(
      x, y, z, dx * speed, dy * speed, dz * speed,
      0.45 + Math.random() * 0.5, (hot ? 0.5 : 0.8) * (0.6 + Math.random() * 0.7), 14,
      hot ? WHITE_HOT : Math.random() < 0.5 ? main : dark,
    );
  }

  // Expanding flash.
  const flash = flashes[nextFlash];
  nextFlash = (nextFlash + 1) % MAX_FLASHES;
  flash.active = true;
  flash.x = x; flash.y = y; flash.z = z;
  flash.age = fizzled ? FLASH_LIFE_S * 0.6 : 0;
  flash.level = level;
  flash.scale = blastScale;

  if (fizzled) return;

  // Scorch mark, only if the blast is near the ground.
  const ground = terrainHeight(x, z);
  if (y - ground < 2.2) {
    const s = scorches[nextScorch];
    nextScorch = (nextScorch + 1) % MAX_SCORCH;
    terrainGradient(x, z, _grad, 0.75);
    _normal.set(-_grad.x, 1, -_grad.z).normalize();
    s.active = true;
    s.x = x; s.y = ground + 0.12; s.z = z;
    s.nx = _normal.x; s.ny = _normal.y; s.nz = _normal.z;
    s.age = 0;
    s.size = SCORCH_RADIUS * blastScale * (0.85 + Math.random() * 0.3);
  }

  // Camera shake, scaled by distance (the cap is MAX_SHAKE in lib/fireballs).
  const d = Math.hypot(x - cx, y - cy, z - cz);
  if (d < SHAKE_RANGE) {
    const k = 1 - d / SHAKE_RANGE;
    addCameraShake(SHAKE_AT_CENTRE * k * k);
  }

  // Sound, louder when close.
  const volume = volumeAt(x, y, z, 1);
  if (volume > 0.02) playSound('explosion', { volume, rate: 0.9 + Math.random() * 0.2 });
}

/** `rate` is how fast time runs (replays pause and speed up); the live game leaves it out. */
export const FireballRenderer: React.FC<{ rate?: () => number }> = ({ rate }) => {
  const scene = useThree((s) => s.scene);

  const meshes = useMemo(() => {
    const unlit = (color: string, extra: Record<string, unknown> = {}) =>
      new MeshBasicMaterial({ color, toneMapped: false, fog: false, ...extra });
    const additive = { blending: AdditiveBlending, transparent: true, depthWrite: false };

    const sphere = new IcosahedronGeometry(1, 2);
    const disc = new CircleGeometry(1, 24);
    disc.rotateX(-Math.PI / 2); // lie flat (+y normal)

    const coreMat = unlit('#ffffff');
    const glowMat = unlit('#ffffff', { ...additive, opacity: 0.55 });
    const particleMat = unlit('#ffffff', additive);
    const flashMat = unlit('#ffffff', additive);
    const scorchMat = unlit('#ffffff', {
      blending: MultiplyBlending,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    const make = (geo: IcosahedronGeometry | CircleGeometry, mat: MeshBasicMaterial, count: number, colored: boolean) => {
      const mesh = new InstancedMesh(geo, mat, count);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      for (let i = 0; i < count; i++) mesh.setMatrixAt(i, ZERO_SCALE);
      if (colored) {
        mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
        mesh.instanceColor.setUsage(DynamicDrawUsage);
      }
      mesh.renderOrder = 2;
      return mesh;
    };

    return {
      cores: make(sphere, coreMat, MAX_FIREBALLS, true),
      glows: make(sphere, glowMat, MAX_FIREBALLS, true),
      particles: make(sphere, particleMat, MAX_PARTICLES, true),
      flashes: make(sphere, flashMat, MAX_FLASHES, true),
      scorch: make(disc, scorchMat, MAX_SCORCH, true),
      dispose: () => {
        sphere.dispose();
        disc.dispose();
        [coreMat, glowMat, particleMat, flashMat, scorchMat].forEach((m) => m.dispose());
      },
    };
  }, []);

  useEffect(() => {
    const { cores, glows, particles: pm, flashes: fm, scorch } = meshes;
    scene.add(cores, glows, pm, fm, scorch);
    return () => {
      scene.remove(cores, glows, pm, fm, scorch);
      meshes.dispose();
    };
  }, [scene, meshes]);

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1) * (rate ? rate() : 1);
    const cam = state.camera.position;

    updateFireballs(dt);

    // Explosions queued by the socket since the last frame.
    while (explosionsPending() > 0) {
      const e = takeExplosion();
      if (e) {
        // Volatile flask blasts are red and use their own (3x) size.
        const level = e.radiusScale ? 3 : levelOf(e.casterId);
        explode(e.x, e.y, e.z, e.fizzled, cam.x, cam.y, cam.z, e.blocked ? BLOCKED_LOOK : level, (e.radiusScale || LEVEL_BLAST_RADIUS[level]) * e.reach);
      }
    }

    const { cores, glows, particles: pm, flashes: fm, scorch } = meshes;
    const time = state.clock.elapsedTime;

    // Fireballs: bright core + a larger additive glow, with a trail emitter each.
    for (let i = 0; i < MAX_FIREBALLS; i++) {
      const f = fireballs[i];
      if (!f.active || f.frozen) {
        cores.setMatrixAt(i, ZERO_SCALE);
        glows.setMatrixAt(i, ZERO_SCALE);
        continue;
      }
      const level = levelOf(f.casterId);
      // Level 3 fireballs are bigger as well as red, and all grow with their blast (by
      // its square root: only the blast gets wider, the ball itself hits the same).
      const pulse = (1 + 0.12 * Math.sin(time * 40 + i)) * (level === 3 ? 1.3 : 1) * Math.sqrt(distancePower(f.age * FIREBALL_SPEED));
      _pos.set(f.x, f.y, f.z);
      _scale.setScalar(FIREBALL_RADIUS * 0.8 * pulse);
      cores.setMatrixAt(i, _m.compose(_pos, _qId, _scale));
      cores.setColorAt(i, LEVEL_CORE[level]);
      _scale.setScalar(FIREBALL_RADIUS * 1.7 * pulse);
      glows.setMatrixAt(i, _m.compose(_pos, _qId, _scale));
      glows.setColorAt(i, LEVEL_COLORS[level]);

      f.trailCarry += dt;
      let guard = 0;
      while (f.trailCarry >= TRAIL_INTERVAL_S && guard++ < 6) {
        f.trailCarry -= TRAIL_INTERVAL_S;
        // Where the fireball was when this puff fell due (carry seconds ago).
        emitParticle(
          f.x - f.velocity.x * f.trailCarry + (Math.random() - 0.5) * 0.3,
          f.y - f.velocity.y * f.trailCarry + (Math.random() - 0.5) * 0.3,
          f.z - f.velocity.z * f.trailCarry + (Math.random() - 0.5) * 0.3,
          (Math.random() - 0.5) * 1.5, (Math.random() - 0.2) * 1.5, (Math.random() - 0.5) * 1.5,
          TRAIL_LIFE_S * (0.7 + Math.random() * 0.6), 0.5 * (0.6 + Math.random() * 0.6), 0,
          Math.random() < 0.5 ? LEVEL_COLORS[level] : LEVEL_DARK[level],
        );
      }
    }
    cores.instanceMatrix.needsUpdate = true;
    glows.instanceMatrix.needsUpdate = true;
    if (cores.instanceColor) cores.instanceColor.needsUpdate = true;
    if (glows.instanceColor) glows.instanceColor.needsUpdate = true;

    // Particles: move, shrink and dim (additive, so dimming is fading).
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = particles[i];
      if (!p.active) {
        pm.setMatrixAt(i, ZERO_SCALE);
        continue;
      }
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        pm.setMatrixAt(i, ZERO_SCALE);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const left = 1 - p.age / p.life;
      _pos.set(p.x, p.y, p.z);
      _scale.setScalar(p.size * (0.35 + 0.65 * left));
      pm.setMatrixAt(i, _m.compose(_pos, _qId, _scale));
      const k = left * left;
      _color.setRGB(p.r * k, p.g * k, p.b * k);
      pm.setColorAt(i, _color);
    }
    pm.instanceMatrix.needsUpdate = true;
    if (pm.instanceColor) pm.instanceColor.needsUpdate = true;

    // Flashes: a sphere swelling to the blast radius while fading out.
    for (let i = 0; i < MAX_FLASHES; i++) {
      const f = flashes[i];
      if (!f.active) {
        fm.setMatrixAt(i, ZERO_SCALE);
        continue;
      }
      f.age += dt;
      if (f.age >= FLASH_LIFE_S) {
        f.active = false;
        fm.setMatrixAt(i, ZERO_SCALE);
        continue;
      }
      const t = f.age / FLASH_LIFE_S;
      const ease = 1 - (1 - t) * (1 - t);
      _pos.set(f.x, f.y, f.z);
      _scale.setScalar(EXPLOSION_RADIUS * f.scale * (0.2 + 0.8 * ease));
      fm.setMatrixAt(i, _m.compose(_pos, _qId, _scale));
      const k = (1 - t) * (1 - t) * 0.9;
      _color.copy(LEVEL_COLORS[f.level]).multiplyScalar(k);
      fm.setColorAt(i, _color);
    }
    fm.instanceMatrix.needsUpdate = true;
    if (fm.instanceColor) fm.instanceColor.needsUpdate = true;

    // Scorch marks: flat dark discs on the ground that fade back to nothing.
    for (let i = 0; i < MAX_SCORCH; i++) {
      const s = scorches[i];
      if (!s.active) {
        scorch.setMatrixAt(i, ZERO_SCALE);
        continue;
      }
      s.age += dt;
      if (s.age >= SCORCH_LIFE_S) {
        s.active = false;
        scorch.setMatrixAt(i, ZERO_SCALE);
        continue;
      }
      _normal.set(s.nx, s.ny, s.nz);
      _q.setFromUnitVectors(_up, _normal);
      _pos.set(s.x, s.y, s.z);
      const grow = Math.min(1, s.age / 0.25);
      _scale.setScalar(s.size * (0.6 + 0.4 * grow));
      scorch.setMatrixAt(i, _m.compose(_pos, _q, _scale));
      // Multiply blend: 1 = invisible, SCORCH_MAX_DARKNESS = darkest.
      const fade = s.age < SCORCH_FADE_START_S ? 0 : (s.age - SCORCH_FADE_START_S) / (SCORCH_LIFE_S - SCORCH_FADE_START_S);
      const c = SCORCH_MAX_DARKNESS + (1 - SCORCH_MAX_DARKNESS) * fade;
      _color.setRGB(c, c, c);
      scorch.setColorAt(i, _color);
    }
    scorch.instanceMatrix.needsUpdate = true;
    if (scorch.instanceColor) scorch.instanceColor.needsUpdate = true;
  });

  return null;
};

export default FireballRenderer;
