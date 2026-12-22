// The sky: a soft gradient, blue overhead through pale peach to the fog colour
// at the horizon. It is a box pinned to the camera in the shader and drawn at
// the far plane, so it needs no size, follows every camera without lag, and
// only shades the pixels nothing else covered.
import { useEffect, useMemo } from 'react';
import { BackSide, Color, ShaderMaterial } from 'three';

const PEACH = '#EEDDCB';
const PALE_BLUE = '#CCD9E4';
const ZENITH = '#8CAEDA';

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
  uniform vec3 peach;
  uniform vec3 paleBlue;
  uniform vec3 zenith;
  varying vec3 vDirection;
  void main() {
    float height = normalize(vDirection).y;
    vec3 colour = mix(horizon, peach, smoothstep(0.02, 0.16, height));
    colour = mix(colour, paleBlue, smoothstep(0.16, 0.34, height));
    colour = mix(colour, zenith, smoothstep(0.3, 0.75, height));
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
          peach: { value: new Color(PEACH) },
          paleBlue: { value: new Color(PALE_BLUE) },
          zenith: { value: new Color(ZENITH) },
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
