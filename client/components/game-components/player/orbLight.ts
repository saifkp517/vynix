// Light from the wizards' orbs (and the orbs circling levelled players) and from
// blasts, on the ground, trees and balls. Not three.js lights: those cost every lit pixel on screen.
// The nearest few are added per vertex in the materials that opt in with
// litByOrbs(), so it follows the terrain and adds no draw calls.
import { Color, Vector3, Vector4, type Camera, type Material, type Object3D } from 'three';

/** Lights drawn at once; the ones closest to the camera win. */
const MAX_LIGHTS = 8;
/** How many of those blasts may take, ahead of any orb. The rest stay with the nearest orbs, ours among them. */
const MAX_BLASTS_DRAWN = 4;
const BLAST_POOL = 12;
const BLAST_S = 0.35;

export interface OrbLight {
  object: Object3D;
  color: Color;
  /** World units it reaches. */
  radius: number;
  intensity: number;
  /** How far the camera is outside its reach; Infinity while it is off or already drawn this frame. */
  distance: number;
}

const sources: OrbLight[] = [];

/** Registers a light at `object`; change its fields freely. Off while the object is hidden. */
export function addOrbLight(object: Object3D, color: string, radius = 0, intensity = 0): OrbLight {
  const light = { object, color: new Color(color), radius, intensity, distance: Infinity };
  sources.push(light);
  return light;
}
export function removeOrbLight(light: OrbLight) {
  const at = sources.indexOf(light);
  if (at !== -1) sources.splice(at, 1);
}

const blasts = Array.from({ length: BLAST_POOL }, () => ({
  position: new Vector3(), color: new Color(), radius: 0, intensity: 0, age: BLAST_S, distance: Infinity,
}));
let nextBlast = 0;

/** A flash of light at (x, y, z) that is gone in BLAST_S seconds. */
export function addBlastLight(x: number, y: number, z: number, color: Color, radius: number, intensity: number) {
  const blast = blasts[nextBlast];
  nextBlast = (nextBlast + 1) % BLAST_POOL;
  blast.position.set(x, y, z);
  blast.color.copy(color);
  blast.radius = radius;
  blast.intensity = intensity;
  blast.age = 0;
}

/** Fades the blast lights by `dt` seconds (whoever draws the blasts keeps their time). */
export function ageBlastLights(dt: number) {
  for (const blast of blasts) if (blast.age < BLAST_S) blast.age += dt;
}

const uniforms = {
  // xyz = position, w = radius (0 = off)
  orbLights: { value: Array.from({ length: MAX_LIGHTS }, () => new Vector4()) },
  // rgb = colour, w = 1 for a blast, which lights everything at full strength
  orbColors: { value: Array.from({ length: MAX_LIGHTS }, () => new Vector4()) },
};

const shown = (object: Object3D | null): boolean => {
  for (; object; object = object.parent) if (!object.visible) return false;
  return true;
};

const eye = new Vector3();
const at = new Vector3();

/** Takes the closest light not drawn yet, or null. */
function takeNearest<T extends { distance: number }>(lights: T[]): T | null {
  let best: T | null = null;
  for (const light of lights) if (light.distance < (best?.distance ?? Infinity)) best = light;
  return best;
}

function setSlot(slot: number, position: Vector3, radius: number, { r, g, b }: Color, strength: number, blast: number) {
  uniforms.orbLights.value[slot].set(position.x, position.y, position.z, radius);
  uniforms.orbColors.value[slot].set(r * strength, g * strength, b * strength, blast);
}

/** Once a frame: picks the lights to draw. */
export function updateOrbLights(camera: Camera) {
  eye.setFromMatrixPosition(camera.matrixWorld);
  for (const blast of blasts) {
    blast.distance = blast.age < BLAST_S ? blast.position.distanceTo(eye) - blast.radius : Infinity;
  }
  for (const light of sources) {
    const on = light.radius > 0 && light.intensity > 0 && shown(light.object);
    light.distance = on ? at.setFromMatrixPosition(light.object.matrixWorld).distanceTo(eye) - light.radius : Infinity;
  }

  let slot = 0;
  for (; slot < MAX_BLASTS_DRAWN; slot++) {
    const blast = takeNearest(blasts);
    if (!blast) break;
    blast.distance = Infinity;
    const left = 1 - blast.age / BLAST_S;
    setSlot(slot, blast.position, blast.radius, blast.color, blast.intensity * left * left, 1);
  }
  for (; slot < MAX_LIGHTS; slot++) {
    const light = takeNearest(sources);
    if (!light) break;
    light.distance = Infinity;
    setSlot(slot, at.setFromMatrixPosition(light.object.matrixWorld), light.radius, light.color, light.intensity, 0);
  }
  for (; slot < MAX_LIGHTS; slot++) uniforms.orbLights.value[slot].w = 0;
}

/** Turns every light off, for when the arena closes: the menu draws the same balls. */
export function clearOrbLights() {
  for (const slot of uniforms.orbLights.value) slot.w = 0;
  for (const blast of blasts) blast.age = BLAST_S;
}

const VERTEX_HEAD = /* glsl */ `
  uniform vec4 orbLights[${MAX_LIGHTS}];
  uniform vec4 orbColors[${MAX_LIGHTS}];
  varying vec3 vOrbLight;
`;
const vertexBody = (share: number) => /* glsl */ `
  vec4 orbWorld = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    orbWorld = instanceMatrix * orbWorld;
  #endif
  orbWorld = modelMatrix * orbWorld;
  vOrbLight = vec3(0.0);
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (orbLights[i].w <= 0.0) continue;
    vec3 toOrb = (orbLights[i].xyz - orbWorld.xyz) / orbLights[i].w;
    float fade = max(1.0 - dot(toOrb, toOrb), 0.0);
    vOrbLight += orbColors[i].rgb * mix(${share.toFixed(3)}, 1.0, orbColors[i].w) * fade * fade * fade;
  }
`;

/**
 * Lets the orbs light a MeshLambertMaterial. `share` scales how strongly (blasts
 * always count in full);
 * `rim` brightens the edges by that much of the body's own colour, so a ball can be
 * made out in the dark.
 */
export function litByOrbs<T extends Material>(material: T, share = 1, rim = 0): T {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { orbRim: { value: rim } });
    shader.vertexShader = VERTEX_HEAD + shader.vertexShader.replace(
      '#include <project_vertex>', `#include <project_vertex>\n${vertexBody(share)}`,
    );
    shader.fragmentShader = `varying vec3 vOrbLight;\nuniform float orbRim;\n${shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      totalEmissiveRadiance += diffuseColor.rgb * vOrbLight;
      ${rim ? 'totalEmissiveRadiance += diffuseColor.rgb * orbRim * pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.0);' : ''}`,
    )}`;
  };
  // Materials with the same key share a program, so the key covers what differs in the code.
  material.customProgramCacheKey = () => `orbs-${share}-${!!rim}`;
  return material;
}
