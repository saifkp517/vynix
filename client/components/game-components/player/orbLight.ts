// Light from the wizards' orbs (and the orbs circling levelled players) on the ground,
// trees and balls. Not three.js lights: those cost every lit pixel on screen.
// The nearest few are added per vertex in the materials that opt in with
// litByOrbs(), so it follows the terrain and adds no draw calls.
import { Color, Vector3, Vector4, type Camera, type Material, type Object3D } from 'three';

/** Lights drawn at once; the ones closest to the camera win. */
const MAX_LIGHTS = 8;

export interface OrbLight {
  object: Object3D;
  color: Color;
  /** World units it reaches. */
  radius: number;
  intensity: number;
}

const sources = new Set<OrbLight>();

/** Registers a light at `object`; change its fields freely. Off while the object is hidden. */
export function addOrbLight(object: Object3D, color: string, radius = 0, intensity = 0): OrbLight {
  const light = { object, color: new Color(color), radius, intensity };
  sources.add(light);
  return light;
}
export const removeOrbLight = (light: OrbLight) => void sources.delete(light);

const uniforms = {
  // xyz = position, w = radius (0 = off)
  orbLights: { value: Array.from({ length: MAX_LIGHTS }, () => new Vector4()) },
  orbColors: { value: Array.from({ length: MAX_LIGHTS }, () => new Vector3()) },
};

const shown = (object: Object3D | null): boolean => {
  for (; object; object = object.parent) if (!object.visible) return false;
  return true;
};

const eye = new Vector3();
const at = new Vector3();

/** Once a frame: picks the lights to draw. */
export function updateOrbLights(camera: Camera) {
  eye.setFromMatrixPosition(camera.matrixWorld);
  const near: { light: OrbLight; distance: number }[] = [];
  for (const light of sources) {
    if (light.radius <= 0 || light.intensity <= 0 || !shown(light.object)) continue;
    near.push({ light, distance: at.setFromMatrixPosition(light.object.matrixWorld).distanceTo(eye) - light.radius });
  }
  near.sort((a, b) => a.distance - b.distance);
  for (let i = 0; i < MAX_LIGHTS; i++) {
    const slot = uniforms.orbLights.value[i];
    const light = near[i]?.light;
    if (!light) {
      slot.w = 0;
      continue;
    }
    at.setFromMatrixPosition(light.object.matrixWorld);
    slot.set(at.x, at.y, at.z, light.radius);
    const { r, g, b } = light.color;
    uniforms.orbColors.value[i].set(r, g, b).multiplyScalar(light.intensity);
  }
}

/** Turns every light off, for when the arena closes: the menu draws the same balls. */
export function clearOrbLights() {
  for (const slot of uniforms.orbLights.value) slot.w = 0;
}

const VERTEX_HEAD = /* glsl */ `
  uniform vec4 orbLights[${MAX_LIGHTS}];
  uniform vec3 orbColors[${MAX_LIGHTS}];
  varying vec3 vOrbLight;
`;
const VERTEX_BODY = /* glsl */ `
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
    vOrbLight += orbColors[i] * fade * fade * fade;
  }
`;

/**
 * Lets the orbs light a MeshLambertMaterial. `share` scales how strongly;
 * `rim` brightens the edges by that much of the body's own colour, so a ball can be
 * made out in the dark.
 */
export function litByOrbs<T extends Material>(material: T, share = 1, rim = 0): T {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { orbRim: { value: rim } });
    shader.vertexShader = VERTEX_HEAD + shader.vertexShader.replace(
      '#include <project_vertex>', `#include <project_vertex>\n${VERTEX_BODY}`,
    );
    shader.fragmentShader = `varying vec3 vOrbLight;\nuniform float orbRim;\n${shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      totalEmissiveRadiance += diffuseColor.rgb * vOrbLight * ${share.toFixed(3)};
      ${rim ? 'totalEmissiveRadiance += diffuseColor.rgb * orbRim * pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.0);' : ''}`,
    )}`;
  };
  // Materials with the same key share a program, so the key covers what differs in the code.
  material.customProgramCacheKey = () => `orbs-${share}-${!!rim}`;
  return material;
}
