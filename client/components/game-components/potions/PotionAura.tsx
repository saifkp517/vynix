// Potion effects on a player's ball, seen by everyone:
//   haste    - a streak of blue glows trailing behind the ball
//   volatile - a red glow that pulses faster as the flask runs out
// Mount at the ball's centre (inside the player's moving group).
import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { AdditiveBlending, Group, Mesh, MeshBasicMaterial, SphereGeometry, Vector3 } from 'three';

import { usePotionsStore } from '@/lib/potions';
import { POTION_COLOR, VOLATILE_DURATION_MS } from '../../../../shared/potions';

const TRAIL = 10;
const TRAIL_SPACING_S = 0.035;

const sphere = new SphereGeometry(1, 10, 8);
const hasteMats = Array.from({ length: TRAIL }, (_, i) =>
  new MeshBasicMaterial({
    color: POTION_COLOR.haste,
    transparent: true,
    opacity: 0.45 * (1 - i / TRAIL),
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
    fog: false,
  }),
);
const volatileMat = new MeshBasicMaterial({
  color: POTION_COLOR.volatile, transparent: true, opacity: 0.3, depthWrite: false, blending: AdditiveBlending, toneMapped: false, fog: false,
});

const _world = new Vector3();

const HasteTrail: React.FC = () => {
  const ref = useRef<Group>(null);
  // World positions sampled every TRAIL_SPACING_S, newest first.
  const history = useMemo(() => Array.from({ length: TRAIL }, () => new Vector3()), []);
  const carry = useRef(0);
  const primed = useRef(false);

  useFrame((_, dt) => {
    const g = ref.current;
    if (!g?.parent) return;
    g.parent.getWorldPosition(_world);
    if (!primed.current) {
      history.forEach((h) => h.copy(_world));
      primed.current = true;
    }
    carry.current += dt;
    while (carry.current >= TRAIL_SPACING_S) {
      carry.current -= TRAIL_SPACING_S;
      for (let i = TRAIL - 1; i > 0; i--) history[i].copy(history[i - 1]);
      history[0].copy(_world);
    }
    g.children.forEach((c, i) => {
      // Local offset of an old world position from where the ball is now.
      c.position.copy(history[i]);
      g.parent!.worldToLocal(c.position);
      c.scale.setScalar(0.95 * (1 - i / (TRAIL + 2)));
    });
  });

  return (
    <group ref={ref}>
      {hasteMats.map((m, i) => (
        <mesh key={i} geometry={sphere} material={m} />
      ))}
    </group>
  );
};

const VolatileGlow: React.FC<{ until: number }> = ({ until }) => {
  const ref = useRef<Mesh>(null);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const left = Math.max(0, until - Date.now()) / VOLATILE_DURATION_MS;
    const rate = 3 + (1 - left) * 9; // ticks faster as it runs down
    const pulse = 0.5 + 0.5 * Math.sin(clock.elapsedTime * rate);
    m.scale.setScalar(1.25 + pulse * 0.35);
    (m.material as MeshBasicMaterial).opacity = 0.15 + pulse * 0.3;
  });
  return <mesh ref={ref} geometry={sphere} material={volatileMat} />;
};

export const PotionAura: React.FC<{ playerId: string; hidden?: boolean }> = ({ playerId, hidden }) => {
  const effects = usePotionsStore((s) => s.effects[playerId]);
  const now = Date.now();
  const haste = (effects?.haste ?? 0) > now;
  const volatileUntil = effects?.volatile ?? 0;

  // Re-render when an effect expires so it disappears without a server message.
  const [, force] = React.useState(0);
  React.useEffect(() => {
    const ends = [effects?.haste ?? 0, volatileUntil].filter((t) => t > now);
    if (!ends.length) return;
    const t = setTimeout(() => force((n) => n + 1), Math.min(...ends) - now + 50);
    return () => clearTimeout(t);
  }, [effects, volatileUntil, now]);

  if (hidden) return null;
  return (
    <>
      {haste && <HasteTrail />}
      {volatileUntil > now && <VolatileGlow until={volatileUntil} />}
    </>
  );
};
