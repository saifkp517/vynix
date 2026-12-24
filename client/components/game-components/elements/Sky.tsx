// The sky: a soft gradient from overhead down to the fog colour at the horizon,
// with stars and a moon at night (colours in atmosphere.ts). It is a box pinned to the camera in the shader and drawn at
// the far plane, so it needs no size, follows every camera without lag, and
// only shades the pixels nothing else covered.
import { useEffect, useMemo } from 'react';
import { BackSide, Color, ShaderMaterial, Vector3 } from 'three';

import { ATMOSPHERE, KEY_LIGHT_POSITION } from './atmosphere';

const vertexShader = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    // Rotation only (the camera is always at the centre), depth = far plane.
    gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0)).xyww;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 horizon;
  uniform vec3 low;
  uniform vec3 mid;
  uniform vec3 zenith;
  uniform float stars;
  uniform vec3 moon;
  varying vec3 vDirection;

  float hash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  void main() {
    vec3 direction = normalize(vDirection);
    float height = direction.y;
    vec3 colour = mix(horizon, low, smoothstep(0.02, 0.16, height));
    colour = mix(colour, mid, smoothstep(0.16, 0.34, height));
    colour = mix(colour, zenith, smoothstep(0.3, 0.75, height));
    if (stars > 0.0) {
      // One possible star per cell of a grid; most cells have none.
      vec3 grid = direction * 70.0;
      vec3 cell = floor(grid);
      float pick = hash(cell);
      vec3 spot = 0.3 + 0.4 * vec3(hash(cell + 11.0), hash(cell + 23.0), hash(cell + 37.0));
      float star = step(0.93, pick) * smoothstep(0.16, 0.04, distance(fract(grid), spot));
      colour += vec3(0.75, 0.85, 1.0) * star * stars * (0.25 + 0.6 * hash(cell + 51.0)) * smoothstep(0.08, 0.4, height);

      float toMoon = max(dot(direction, moon), 0.0);
      colour += vec3(0.10, 0.14, 0.24) * pow(toMoon, 60.0) * stars;
      colour = mix(colour, vec3(0.72, 0.78, 0.9), smoothstep(0.99905, 0.99925, toMoon) * stars);
    }
    gl_FragColor = vec4(colour, 1.0);
    #include <colorspace_fragment>
  }
`;

/** `horizon` must be the fog colour, or distant trees get a cut-out edge. */
export function GradientSky({ horizon }: { horizon: string }) {
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          horizon: { value: new Color(horizon) },
          low: { value: new Color(ATMOSPHERE.sky.low) },
          mid: { value: new Color(ATMOSPHERE.sky.mid) },
          zenith: { value: new Color(ATMOSPHERE.sky.zenith) },
          stars: { value: ATMOSPHERE.stars },
          moon: { value: new Vector3(...KEY_LIGHT_POSITION).normalize() },
        },
        vertexShader,
        fragmentShader,
        side: BackSide,
        depthWrite: false,
      }),
    [horizon],
  );
  useEffect(() => () => material.dispose(), [material]);

  return (
    // After the opaque scene. Never culled: the box stays at the world origin.
    <mesh material={material} renderOrder={1} frustumCulled={false}>
      <boxGeometry args={[2, 2, 2]} />
    </mesh>
  );
}
