// The shape and colours of a player's ball: a faceted ball in three iron bands,
// with a square plate where they cross, merged into one mesh so a whole body is
// one draw call. The colours are baked into the triangles; there are no textures.
// 428 triangles; every player on screen draws one, so keep it under 600.
import { BufferGeometry, Color, Float32BufferAttribute, IcosahedronGeometry, Vector3 } from 'three';
import { PLAYER_RADIUS } from '@/types/types';

export interface BallSkin {
  ball: string;
  band: string;
  plate: string;
}

export const CLASSIC: BallSkin = { ball: '#4f8fc2', band: '#747572', plate: '#7c7d7a' };

/** How far a facet's brightness strays from the skin's colour, either way. */
const FACET_SPREAD = 0.2;
const BAND_SPREAD = 0.09;
/** Nudges the ball's corners along its surface so the facets aren't all alike. */
const CORNER_JITTER = 0.09;
export const BAND_HALF_WIDTH = 0.17;
const BAND_SEGMENTS = 16;
const BAND_RADIUS = 1.08;
/** Wide and high enough to cover the bands' crossing, where their faces overlap. */
export const PLATE = { half: 0.225, baseHalf: 0.24, top: 1.14, base: 0.92 };

/** Turns coordinates made for the z axis to face another one; keeps the winding. */
const AXES = [
  (x: number, y: number, z: number) => new Vector3(x, y, z),
  (x: number, y: number, z: number) => new Vector3(y, z, x),
  (x: number, y: number, z: number) => new Vector3(z, x, y),
];

/** 0-1, always the same for the same input. */
function hash(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

export function buildBallGeometry(skin: BallSkin): BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const tint = new Color();

  const triangle = (a: Vector3, b: Vector3, c: Vector3, color: string, shade: number) => {
    tint.set(color).multiplyScalar(shade);
    for (const v of [a, b, c]) {
      positions.push(v.x * PLAYER_RADIUS, v.y * PLAYER_RADIUS, v.z * PLAYER_RADIUS);
      colors.push(tint.r, tint.g, tint.b);
    }
  };

  // Ball. Rounded before hashing, so triangles sharing a corner move it alike.
  const source = new IcosahedronGeometry(1, 1);
  const corners = source.getAttribute('position');
  const corner = (i: number) => {
    const v = new Vector3().fromBufferAttribute(corners, i);
    const [x, y, z] = v.toArray().map((n) => Math.round(n * 1000) / 1000 + 0); // + 0: no negative zero
    v.x += (hash(x, y, z) - 0.5) * 2 * CORNER_JITTER;
    v.y += (hash(y, z, x) - 0.5) * 2 * CORNER_JITTER;
    v.z += (hash(z, x, y) - 0.5) * 2 * CORNER_JITTER;
    return v.normalize();
  };
  for (let i = 0; i < corners.count; i += 3) {
    triangle(corner(i), corner(i + 1), corner(i + 2), skin.ball, 1 + (hash(i, 1, 2) - 0.5) * 2 * FACET_SPREAD);
  }
  source.dispose();

  const quad = ([a, b, c, d]: Vector3[], color: string, shade: number) => {
    triangle(a, b, c, color, shade);
    triangle(a, c, d, color, shade);
  };

  AXES.forEach((turn, axis) => {
    // Band around this axis: an outer face and two sides; the inside is buried in the ball.
    const at = (segment: number, radius: number, side: number) => {
      const angle = (segment / BAND_SEGMENTS) * Math.PI * 2;
      return turn(Math.cos(angle) * radius, Math.sin(angle) * radius, side);
    };
    const w = BAND_HALF_WIDTH;
    const outer = BAND_RADIUS;
    const inner = 0.9;
    for (let s = 0; s < BAND_SEGMENTS; s++) {
      const shade = 1 + (hash(s, axis, 5) - 0.5) * 2 * BAND_SPREAD;
      quad([at(s, outer, w), at(s, outer, -w), at(s + 1, outer, -w), at(s + 1, outer, w)], skin.band, shade);
      quad([at(s, inner, w), at(s, outer, w), at(s + 1, outer, w), at(s + 1, inner, w)], skin.band, shade);
      quad([at(s, outer, -w), at(s, inner, -w), at(s + 1, inner, -w), at(s + 1, outer, -w)], skin.band, shade);
    }

    // A plate at each end of the axis: a flat top and four sides.
    for (const end of [1, -1]) {
      const corner = (i: number, half: number, height: number) => {
        const x = i === 0 || i === 3 ? -half : half;
        const y = i < 2 ? -half : half;
        return turn(x, y * end, height * end);
      };
      const top = [0, 1, 2, 3].map((i) => corner(i, PLATE.half, PLATE.top));
      const base = [0, 1, 2, 3].map((i) => corner(i, PLATE.baseHalf, PLATE.base));
      quad(top, skin.plate, 1);
      for (let i = 0; i < 4; i++) {
        const next = (i + 1) % 4;
        quad([base[i], base[next], top[next], top[i]], skin.plate, 1);
      }
    }
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals(); // no shared corners, so one normal per facet
  return geometry;
}
