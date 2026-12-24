// The glow of the wizards' orbs and of the smaller ones circling every player: put it
// on a sphere, blended additively. Works on instanced meshes too.
// The glow is added light, hot in the middle and fading to nothing at its edge.
export const GLOW_VERTEX = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vToEye;
  void main() {
    vec4 local = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      local = instanceMatrix * local; // instances are only moved and scaled, so the normal stands
    #endif
    vec4 view = modelViewMatrix * local;
    vNormalView = normalMatrix * normal;
    vToEye = -view.xyz;
    gl_Position = projectionMatrix * view;
  }
`;
export const GLOW_FRAGMENT = /* glsl */ `
  uniform vec3 color;
  uniform float strength;
  varying vec3 vNormalView;
  varying vec3 vToEye;
  void main() {
    float facing = max(dot(normalize(vNormalView), normalize(vToEye)), 0.0);
    gl_FragColor = vec4(color, strength * (0.55 * pow(facing, 4.0) + 0.45 * pow(facing, 24.0)));
    #include <colorspace_fragment>
  }
`;
