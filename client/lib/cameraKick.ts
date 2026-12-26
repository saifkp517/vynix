// The camera's push away from a blast: out fast, then settling back. Goes on top
// of the random shake in lib/fireballs.ts. TPP adds it after everything that aims
// and takes it out again before the next frame, so it only moves the picture.
import type { Vec3Like } from '../../shared/fireball';

/** Farthest the camera is ever pushed, in world units. */
const MAX_KICK = 0.6;
/** Higher settles sooner: the push peaks after 1 / STIFFNESS seconds. */
const STIFFNESS = 18;

const offset = { x: 0, y: 0, z: 0 };
const velocity = { x: 0, y: 0, z: 0 };

/** Pushes the camera at `eye` away from `from`, by about `amount` units at most. */
export function addCameraKick(from: Vec3Like, eye: Vec3Like, amount: number) {
  const dx = eye.x - from.x;
  const dy = eye.y - from.y;
  const dz = eye.z - from.z;
  // The speed at which a critically damped spring peaks at `amount`.
  const speed = (amount * STIFFNESS * Math.E) / (Math.hypot(dx, dy, dz) || 1);
  velocity.x += dx * speed;
  velocity.y += dy * speed;
  velocity.z += dz * speed;
  const total = Math.hypot(velocity.x, velocity.y, velocity.z);
  const most = MAX_KICK * STIFFNESS * Math.E;
  if (total > most) {
    velocity.x *= most / total;
    velocity.y *= most / total;
    velocity.z *= most / total;
  }
}

/** Moves the spring on by `dt` seconds and writes the camera's offset into `out`. */
export function sampleCameraKick(out: Vec3Like, dt: number): Vec3Like {
  // The exact solution, so a long frame cannot make it overshoot.
  const decay = Math.exp(-STIFFNESS * dt);
  for (const axis of ['x', 'y', 'z'] as const) {
    const pull = velocity[axis] + STIFFNESS * offset[axis];
    offset[axis] = (offset[axis] + pull * dt) * decay;
    velocity[axis] = (velocity[axis] - STIFFNESS * pull * dt) * decay;
    out[axis] = offset[axis];
  }
  const size = Math.hypot(out.x, out.y, out.z);
  if (size > MAX_KICK) {
    out.x *= MAX_KICK / size;
    out.y *= MAX_KICK / size;
    out.z *= MAX_KICK / size;
  }
  return out;
}

export function resetCameraKick() {
  offset.x = offset.y = offset.z = 0;
  velocity.x = velocity.y = velocity.z = 0;
}
