// The shape and shading of a tree's two canopies: leafy clumps round a middle
// one, as a single closed mesh, so a canopy is one instanced draw.
//
// Players stand on the canopies, and the collider is a smooth ellipsoid
// (shared/treeConstants.ts). So the top follows that ellipsoid, with only
// shallow creases between the clumps; the raggedness is all at the rim.
import * as THREE from 'three';
import { CANOPY_PLATE_RADIUS, TOP_CANOPY_RADIUS } from '../../../../shared/treeConstants';

interface CanopyShape {
    /** Radius of the collider's sphere, before the instance scale flattens it. */
    radius: number;
    /** Clumps round the rim. */
    clumps: number;
    seed: number;
}

export const PLATE_SHAPE: CanopyShape = { radius: CANOPY_PLATE_RADIUS, clumps: 8, seed: 11 };
export const CROWN_SHAPE: CanopyShape = { radius: TOP_CANOPY_RADIUS, clumps: 6, seed: 23 };

/** How deep the creases cut into the walkable top, as a fraction of the canopy's half-height. */
const CREASE_DEPTH = 0.07;
/** Raises the top by this much of the half-height: flat faces between corners on a dome sag below it. */
const LIFT = 0.05;

// Brightness from the underside to the top. Multiplies the material's colour.
const UNDER = new THREE.Color(0.42, 0.46, 0.56);
const TOP = new THREE.Color(1.75, 1.8, 1.65);

/**
 * Rings from the top's centre out to the rim: distance from the axis, and how
 * far the outline shapes it. The first is the crease round the middle clump;
 * the creases between the others run outwards from it.
 */
const RINGS = [
    { at: 0.4, outline: 0 },
    { at: 0.7, outline: 0.35 },
    { at: 0.92, outline: 1 },
];
const FAR_RINGS = [RINGS[0], { at: 0.85, outline: 0.8 }];

function random(seed: number): () => number {
    let a = seed;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

interface Corner {
    position: THREE.Vector3;
    /** 1 in the clumps, less down in the creases. */
    light: number;
}

/**
 * `far` is the version for a distance: the same clumps, outline and colours
 * from fewer corners.
 */
export function buildCanopy({ radius, clumps, seed }: CanopyShape, far = false): THREE.BufferGeometry {
    const rand = random(seed);
    // Drawn from the generator in the same order for both versions, so they agree.
    const step = (Math.PI * 2) / clumps;
    const shapes = Array.from({ length: clumps }, (_, i) => ({
        start: (i + (rand() - 0.5) * 0.6) * step,
        reach: 0.9 + rand() * 0.15,
        notch: 0.72 + rand() * 0.14,
        /** Where the middle clump ends on this side, against the ring's own distance. */
        inner: 0.75 + rand() * 0.55,
        droop: 0.12 + rand() * 0.2,
        tone: 0.76 + rand() * 0.42,
    }));

    // Spokes: one down each crease, and the clump's own between them.
    const across = far ? [0, 0.5] : [0, 0.28, 0.72];
    const spokes = shapes.flatMap((clump, i) => {
        const end = i + 1 < clumps ? shapes[i + 1].start : shapes[0].start + Math.PI * 2;
        return across.map((t) => ({
            angle: clump.start + (end - clump.start) * t,
            crease: t === 0,
            outline: t === 0 ? clump.notch : clump.reach,
            droop: t === 0 ? 0 : clump.droop,
            inner: clump.inner,
            tone: clump.tone,
        }));
    });

    const at = (angle: number, r: number, y: number, light: number): Corner => ({
        position: new THREE.Vector3(Math.cos(angle) * r, y, Math.sin(angle) * r),
        light,
    });
    const rings: Corner[][] = (far ? FAR_RINGS : RINGS).map((ring, k) =>
        spokes.map((s) => {
            const r = ring.at * (k === 0 ? s.inner : 1 + (s.outline - 1) * ring.outline);
            const creased = k === 0 || s.crease;
            const y = Math.sqrt(1 - r * r) + LIFT - (creased ? CREASE_DEPTH : CREASE_DEPTH * 0.3);
            return at(s.angle, r, y, creased ? 0.7 : 1);
        }),
    );
    rings.push(spokes.map((s) => at(s.angle, s.outline, -s.droop, s.crease ? 0.6 : 1)));
    if (!far) rings.push(spokes.map((s) => at(s.angle, s.outline * 0.62, -0.62 - s.droop * 0.5, 1)));
    const top = at(0, 0, 1 + LIFT / 2, 1);
    const bottom = at(0, 0, -0.8, 1);

    const positions: number[] = [];
    const colours: number[] = [];
    const colour = new THREE.Color();
    const triangle = (a: Corner, b: Corner, c: Corner, tone: number) => {
        // Each face a little lighter or darker, more so on the underside, which
        // only gets even bounce light and would otherwise read as a flat ceiling.
        const under = a.position.y + b.position.y + c.position.y < -0.6;
        const shade = tone * (1 + (rand() - 0.5) * (under ? 0.4 : 0.14));
        for (const { position, light } of [a, b, c]) {
            positions.push(position.x * radius, position.y * radius, position.z * radius);
            colour.copy(UNDER).lerp(TOP, THREE.MathUtils.smoothstep(position.y, -0.45, 0.95));
            colour.multiplyScalar(shade * light);
            colours.push(colour.r, colour.g, colour.b);
        }
    };

    const n = spokes.length;
    for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const { tone } = spokes[i];
        triangle(top, rings[0][j], rings[0][i], 1);
        for (let k = 0; k + 1 < rings.length; k++) {
            const [a, b, c, d] = [rings[k][i], rings[k][j], rings[k + 1][i], rings[k + 1][j]];
            // Split towards the crease, so it stays a clean line.
            if (spokes[i].crease) {
                triangle(a, b, c, tone);
                triangle(b, d, c, tone);
            } else {
                triangle(a, b, d, tone);
                triangle(a, d, c, tone);
            }
        }
        const last = rings[rings.length - 1];
        triangle(last[i], last[j], bottom, tone);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    geometry.computeVertexNormals();
    return geometry;
}
