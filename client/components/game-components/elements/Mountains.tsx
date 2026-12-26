import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { SimplexNoise } from 'three-stdlib';
import { MAP_HALF_EXTENT, TERRAIN_SEED } from '../../../../shared/terrain';

// The solid part: a flat slab along each edge of the map. Its bottom sits well below
// the lowest trough (MIN_TERRAIN_HEIGHT -100), so nobody can slip under it, and its top
// above the highest peak. Collision reads the BoxGeometry's parameters, not its
// vertices, so the slab stays put however the visible face is shaped.
const SLAB_BOTTOM = -240;
const SLAB_TOP = 320;
const SLAB_THICKNESS = 5;

// The visible part: one rocky face per edge, seen from inside only.
const FACE_BOTTOM = -110;
/** Lowest and highest peaks, in world height. The tallest trees end near 125. */
const CREST_MIN = 150;
const CREST_MAX = 300;
/** Below this the face stays close to the slab; above it, it leans away from the map. */
const LEAN_FROM = 35;
const LEAN = 0.4;
/** How far a face runs past the map's corner, so leaning neighbours still meet. */
const CORNER_OVERLAP = 130;
const COLUMNS = 44;
const ROWS = 9;

// Per edge: the outward direction, and which of a box's six faces looks inwards.
const EDGES = [
  { x: 0, z: -1, inner: 4 },
  { x: 0, z: 1, inner: 5 },
  { x: 1, z: 0, inner: 1 },
  { x: -1, z: 0, inner: 0 },
] as const;

/** A seeded generator, so every player gets the same mountains. */
function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

function edgeGeometry(edge: number, noise: SimplexNoise): THREE.BoxGeometry {
  const { x: outX, z: outZ, inner } = EDGES[edge];
  const height = SLAB_TOP - SLAB_BOTTOM;
  const length = 2 * (MAP_HALF_EXTENT + CORNER_OVERLAP);
  const geometry = outX
    ? new THREE.BoxGeometry(SLAB_THICKNESS, height, length, 1, ROWS, COLUMNS)
    : new THREE.BoxGeometry(length, height, SLAB_THICKNESS, COLUMNS, ROWS, 1);

  const position = geometry.attributes.position;
  const middle = (SLAB_TOP + SLAB_BOTTOM) / 2;
  const lane = edge * 1000; // each edge its own stretch of noise
  for (let i = 0; i < position.count; i++) {
    const along = outX ? position.getZ(i) : position.getX(i);
    const up = position.getY(i) / height + 0.5;
    const crest = THREE.MathUtils.clamp(
      225 + 60 * noise.noise(along * 0.005, lane) + 35 * noise.noise(along * 0.017, lane + 50),
      CREST_MIN, CREST_MAX,
    );
    const rough = noise.noise(along * 0.02, lane + 100 + up * 3); // -1..1
    const inside = up > 0.01 && up < 0.99;
    const y = FACE_BOTTOM + (crest - FACE_BOTTOM) * up + (inside ? rough * 9 : 0);
    const above = Math.max(0, y - LEAN_FROM);
    // Only ever outwards: the face must not stand in front of the slab.
    const out = 2 + 2 * rough + above * LEAN * (1 + 0.45 * noise.noise(along * 0.012, lane + 200 + up * 2));
    position.setY(i, y - middle);
    if (outX) position.setX(i, position.getX(i) + outX * out);
    else position.setZ(i, position.getZ(i) + outZ * out);
  }

  // Drop the box's other five sides: nobody sees the back of the mountains.
  const { start, count } = geometry.groups[inner];
  geometry.setIndex(Array.from(geometry.index!.array.slice(start, start + count)));
  geometry.clearGroups();
  return geometry;
}

/** The ring of mountains round the square map. Nothing is drawn past it (Ground.tsx). */
export const Mountains = ({ addObstacleRef }: {
  /** Registers each edge as a solid collider, like TreeColliders does. */
  addObstacleRef?: (ref: THREE.Mesh | null) => void;
}) => {
  const geometries = useMemo(() => {
    const noise = new SimplexNoise({ random: seededRandom(TERRAIN_SEED) });
    return EDGES.map((_, edge) => edgeGeometry(edge, noise));
  }, []);
  const material = useMemo(() => new THREE.MeshLambertMaterial({ color: 0x5a6352, flatShading: true }), []);
  useEffect(() => () => {
    geometries.forEach((geometry) => geometry.dispose());
    material.dispose();
  }, [geometries, material]);

  const offset = MAP_HALF_EXTENT + SLAB_THICKNESS / 2;
  return (
    <group>
      {EDGES.map(({ x, z }, edge) => (
        <mesh
          key={edge}
          name="mountain"
          ref={(ref) => addObstacleRef?.(ref)}
          position={[x * offset, (SLAB_TOP + SLAB_BOTTOM) / 2, z * offset]}
          geometry={geometries[edge]}
          material={material}
        />
      ))}
    </group>
  );
};
