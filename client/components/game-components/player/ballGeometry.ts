// The shape and colours of a player's ball: a faceted ball with two flat straps
// crossed around it, merged into one mesh so a whole body is one draw call. The
// colours are baked into the triangles; there are no textures.
import { BufferGeometry, Color, Float32BufferAttribute, IcosahedronGeometry, Vector3 } from 'three';
import { PLAYER_RADIUS } from '@/types/types';

export interface BallSkin {
  ball: string;
  band: string;
}

// Darker than they look in the game: the arena's lights add up to well over 1.
export const CLASSIC: BallSkin = { ball: '#62a3c9', band: '#3f719c' };

/** How far a facet's brightness strays from the skin's colour, either way. */
const FACET_SPREAD = 0.2;
const BAND_SPREAD = 0.05;
/** Nudges the ball's corners along its surface so the facets aren't all alike. */
const CORNER_JITTER = 0.09;
const BAND_HALF_WIDTH = 0.15;
const BAND_SEGMENTS = 20;
/** Outer radius of each strap. Different, so they don't flicker where they cross. */
const BAND_RADII = [1.07, 1.1];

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
  const source = new IcosahedronGeometry(1, 2);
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

  // Straps: an outer face and two sides; the inside is buried in the ball.
  BAND_RADII.forEach((outer, band) => {
    const at = (segment: number, radius: number, side: number) => {
      const angle = (segment / BAND_SEGMENTS) * Math.PI * 2;
      const u = Math.cos(angle) * radius;
      const v = Math.sin(angle) * radius;
      return band === 0 ? new Vector3(v, side, u) : new Vector3(u, v, side);
    };
    const w = BAND_HALF_WIDTH;
    const inner = 0.9;
    for (let s = 0; s < BAND_SEGMENTS; s++) {
      const shade = 1 + (hash(s, band, 5) - 0.5) * 2 * BAND_SPREAD;
      const faces = [
        [at(s, outer, w), at(s, outer, -w), at(s + 1, outer, -w), at(s + 1, outer, w)],
        [at(s, inner, w), at(s, outer, w), at(s + 1, outer, w), at(s + 1, inner, w)],
        [at(s, outer, -w), at(s, inner, -w), at(s + 1, inner, -w), at(s + 1, outer, -w)],
      ];
      for (const [a, b, c, d] of faces) {
        triangle(a, b, c, skin.band, shade);
        triangle(a, c, d, skin.band, shade);
      }
    }
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals(); // no shared corners, so one normal per facet
  return geometry;
}
