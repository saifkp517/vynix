import { useRef, useMemo, memo } from "react";
import { Points, BufferGeometry, BufferAttribute, ShaderMaterial } from "three";
import { useFrame } from "@react-three/fiber";

// How far below the follow point drops keep falling before recycling — the
// player origin sits above the terrain, so a little slack avoids drops
// vanishing at eye level.
const GROUND_OFFSET = 5;

export const RainEffect = memo(
  ({
    count = 3000,
    size = 0.5,
    color = "#87CEEB",
    intensity = 15,
    area = 120,
    center = [0, 50, 0],
    playerCenterRef,
    wind = 0.5
  }: any) => {
    const rainRef = useRef<Points>(null);

    // Custom shader material for rain streaks
    const rainMaterial = useMemo(() => {
      return new ShaderMaterial({
        transparent: true,
        // Standard for blended particles: drops never occlude each other.
        depthWrite: false,
        vertexShader: `
          attribute float velocity;
          attribute float opacity;
          varying float vOpacity;
          varying vec3 vPosition;
          
          void main() {
            vOpacity = opacity;
            vPosition = position;
            vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mvPosition;
            // Capped: uncapped, a drop 1 unit away was ~900px wide and the
            // blended overdraw from close drops was very costly on phones.
            gl_PointSize = min(3.0 * (300.0 / -mvPosition.z), 40.0);
          }
        `,
        fragmentShader: `
          varying float vOpacity;
          varying vec3 vPosition;
          
          void main() {
            // Create streak-like appearance
            vec2 uv = gl_PointCoord - 0.5;
            float dist = length(uv);
            
            // Vertical streak pattern
            float streak = 1.0 - abs(uv.x * 4.0);
            streak = max(0.0, streak);
            
            // Fade based on distance and create droplet shape
            float alpha = (1.0 - dist * 2.0) * streak * vOpacity;
            alpha = max(0.0, alpha);
            
            // Blue-white rain color with slight variation
            vec3 rainColor = mix(vec3(0.4, 0.6, 0.9), vec3(0.8, 0.9, 1.0), alpha);
            
            gl_FragColor = vec4(rainColor, alpha * 0.6);
          }
        `,
        uniforms: {}
      });
    }, []);

    // Create raindrops with more realistic properties
    const raindrops = useMemo(() => {
      const positions = new Float32Array(count * 3);
      const velocities = new Float32Array(count);
      const opacities = new Float32Array(count);

      const rainFallHeight = 120;

      for (let i = 0; i < count; i++) {
        // Positions are LOCAL to the points object, which is re-centred on the
        // player every frame — so the drops are always spread around whoever
        // is looking at them, the same way the forest/grass patches follow.
        positions[i * 3] = (Math.random() - 0.5) * area;
        positions[i * 3 + 1] = Math.random() * rainFallHeight - GROUND_OFFSET;
        positions[i * 3 + 2] = (Math.random() - 0.5) * area;
        
        // Varied velocities for more natural look
        velocities[i] = (Math.random() * 0.5 + 0.8) * intensity;
        
        // Varied opacity for depth
        opacities[i] = Math.random() * 0.8 + 0.2;
      }

      return { 
        positions, 
        velocities, 
        opacities,
        geometry: (() => {
          const geometry = new BufferGeometry();
          geometry.setAttribute('position', new BufferAttribute(positions, 3));
          geometry.setAttribute('velocity', new BufferAttribute(velocities, 1));
          geometry.setAttribute('opacity', new BufferAttribute(opacities, 1));
          return geometry;
        })()
      };
    }, [count, area, intensity]);

    useFrame((state, delta) => {
      if (!rainRef.current) return;

      // Follow the player (fall back to the static `center` prop when no ref
      // is supplied). Moving the object rather than every vertex keeps this
      // free regardless of drop count.
      const follow = playerCenterRef?.current;
      rainRef.current.position.set(
        follow ? follow.x : center[0],
        follow ? follow.y : center[1],
        follow ? follow.z : center[2]
      );

      const positions = rainRef.current.geometry.attributes.position.array;
      const time = state.clock.elapsedTime;

      for (let i = 0; i < count; i++) {
        const idx = i * 3;
        
        // Apply gravity (downward movement)
        positions[idx + 1] -= raindrops.velocities[i] * delta * 60;
        
        // Apply subtle wind effect
        positions[idx] += Math.sin(time * 0.5 + i * 0.1) * wind * delta;
        
        // Reset raindrop when it falls past the player's feet
        if (positions[idx + 1] < -GROUND_OFFSET) {
          positions[idx] = (Math.random() - 0.5) * area;
          positions[idx + 1] = 120 - GROUND_OFFSET + Math.random() * 20;
          positions[idx + 2] = (Math.random() - 0.5) * area;
        }
      }

      rainRef.current.geometry.attributes.position.needsUpdate = true;
    });

    return (
      <points 
        visible={count > 0}
        ref={rainRef} 
        geometry={raindrops.geometry}
        material={rainMaterial}
        frustumCulled={false}
      />
    );
  }
);
    