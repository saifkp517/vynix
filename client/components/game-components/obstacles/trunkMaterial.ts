// The trunks' and aerial roots' material: plain and flat-shaded, with bark on Ultra.
import { MeshLambertMaterial } from 'three';
import { DETAIL_FADE, DETAIL_SCALE, detailUniform } from '@/lib/detailTexture';
import { getGraphicsLevel, hasDetailTextures } from '@/lib/graphicsSettings';
import { litByOrbs } from '../player/orbLight';

/** `around` and `along`: how often the bark repeats round the trunk and up it. */
export function trunkMaterial(colour: string, around: number, along: number): MeshLambertMaterial {
  const material = litByOrbs(new MeshLambertMaterial({ color: colour, flatShading: true }));
  if (!hasDetailTextures(getGraphicsLevel())) return material;

  const detailMap = detailUniform();
  const addOrbs = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    addOrbs.call(material, shader, renderer);
    Object.assign(shader.uniforms, { detailMap, barkRepeat: { value: [around, along] } });
    shader.vertexShader = `uniform vec2 barkRepeat;\nvarying vec2 vBark;\n${shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvBark = uv * barkRepeat;',
    )}`;
    shader.fragmentShader = `uniform sampler2D detailMap;\nvarying vec2 vBark;\n${shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      diffuseColor.rgb *= mix(texture2D(detailMap, vBark).r * ${DETAIL_SCALE}, 1.0, ${DETAIL_FADE});`,
    )}`;
  };
  material.customProgramCacheKey = () => 'bark';
  return material;
}
