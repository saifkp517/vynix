// What the canopies' material adds to a lit, orb-lit one, all in the shader: a
// slow sway in the wind and a faint edge of moonlight.
import { Color, MeshLambertMaterial, type IUniform } from 'three';
import { litByOrbs } from '../player/orbLight';

/** Shared by every canopy; TreeVisual moves it on. */
export const windTime: IUniform<number> = { value: 0 };

const RIM_COLOUR = new Color('#9db8ff');
const RIM_STRENGTH = 0.12;

// Players stand on the canopies and the colliders keep still, so the walkable top
// hardly moves: the sway sets in past half way out and is full at the rim.
// Offsets are in world units, turned into the instance's own scale and heading.
const SWAY_HEAD = /* glsl */ `
  uniform float windTime;
  uniform float canopyRadius;
`;
const SWAY = /* glsl */ `
  #ifdef USE_INSTANCING
  {
    float out01 = length(position.xz) / canopyRadius;
    float loose = smoothstep(0.5, 1.05, out01);
    vec3 tree = instanceMatrix[3].xyz;
    float phase = dot(tree.xz, vec2(0.043, 0.031)); // gusts cross the forest
    float around = atan(position.z, position.x);
    float gust = 0.65 + 0.35 * sin(windTime * 0.37 + phase);
    float push = 0.45 * loose * gust * sin(windTime * 1.1 + phase * 2.0);
    float flutter = 0.4 * loose * gust * sin(windTime * 1.7 + phase * 3.0 + around * 2.0);
    vec2 wind = vec2(0.8, 0.6) * push;
    vec3 ax = instanceMatrix[0].xyz;
    vec3 az = instanceMatrix[2].xyz;
    transformed.x += dot(ax.xz, wind) / dot(ax, ax);
    transformed.z += dot(az.xz, wind) / dot(az, az);
    transformed.y += flutter / length(instanceMatrix[1].xyz);
  }
  #endif
`;
// Seen edge-on, and on the side the moon is on.
const RIM = /* glsl */ `
  #if NUM_DIR_LIGHTS > 0
  {
    float edge = 1.0 - abs(dot(normal, normalize(vViewPosition)));
    float moonward = smoothstep(-0.1, 0.7, dot(normal, directionalLights[0].direction));
    totalEmissiveRadiance += vec3(RIM_RGB) * edge * edge * edge * edge * moonward;
  }
  #endif
`;

/** `radius` is the canopy's own, before its instance scale. */
export function canopyMaterial(colour: string, radius: number): MeshLambertMaterial {
  const material = litByOrbs(new MeshLambertMaterial({ color: colour, flatShading: true, vertexColors: true }));
  const addOrbs = material.onBeforeCompile;
  const { r, g, b } = RIM_COLOUR;
  const rimRgb = [r, g, b].map((c) => (c * RIM_STRENGTH).toFixed(4)).join(', ');
  material.onBeforeCompile = (shader, renderer) => {
    addOrbs.call(material, shader, renderer);
    Object.assign(shader.uniforms, { windTime, canopyRadius: { value: radius } });
    shader.vertexShader = SWAY_HEAD + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${SWAY}`);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${RIM.replace('RIM_RGB', rimRgb)}`,
    );
  };
  material.customProgramCacheKey = () => 'canopy';
  return material;
}
