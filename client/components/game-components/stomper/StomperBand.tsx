// What tells a stomper from a wizard at a glance: a heavy studded iron band
// around the ball, where a wizard has an orb at the shoulder.
import { PLAYER_RADIUS } from '@/types/types';

const STUDS = Array.from({ length: 8 }, (_, i) => (i / 8) * Math.PI * 2);
const BAND_RADIUS = PLAYER_RADIUS * 1.12;

export function StomperBand() {
  return (
    <group>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[BAND_RADIUS, 0.2, 8, 32]} />
        <meshStandardMaterial color="#3b3f47" />
      </mesh>
      {STUDS.map((a) => (
        <mesh key={a} position={[Math.cos(a) * (BAND_RADIUS + 0.18), 0, Math.sin(a) * (BAND_RADIUS + 0.18)]}>
          <icosahedronGeometry args={[0.15, 0]} />
          <meshBasicMaterial color="#ffb347" />
        </mesh>
      ))}
    </group>
  );
}
