// King HUD. Everyone but the king gets an edge-of-screen arrow toward the king
// while the king is off screen or behind the camera (the crown over their head,
// in OpponentMarkers, covers the on-screen case). The king sees a "YOU ARE KING"
// badge instead. The arrow is driven by requestAnimationFrame and written
// straight to the DOM, so it never re-renders React.
import React, { RefObject, useEffect, useRef } from 'react';
import { Vector3 } from 'three';
import { Crown, ChevronUp } from 'lucide-react';

import { useStatusStore } from '@/lib/status';
import { usePlayerStore } from '@/hooks/usePlayerStore';

const FOV_DEG = 105; // vertical, matches the Canvas in app/forest/[id]/page.tsx
const EDGE_MARGIN = 56;

interface Props {
  playerCenterRef: RefObject<Vector3>;
  cameraDirectionRef: RefObject<Vector3>;
  playerDataRef: RefObject<{ [playerId: string]: { position: Vector3 } }>;
}

export const KingHud: React.FC<Props> = ({ playerCenterRef, cameraDirectionRef, playerDataRef }) => {
  const kingId = useStatusStore((s) => s.kingId);
  const me = usePlayerStore((s) => s.socketId);
  const arrowRef = useRef<HTMLDivElement>(null);
  const chevronRef = useRef<HTMLDivElement>(null);
  const distRef = useRef<HTMLSpanElement>(null);
  const showArrow = !!kingId && kingId !== me;

  useEffect(() => {
    if (!showArrow) return;
    let frame = 0;
    let lastDist = -1;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const el = arrowRef.current;
      if (!el) return;
      const king = playerDataRef.current?.[kingId!];
      const mePos = playerCenterRef.current;
      const cam = cameraDirectionRef.current;
      if (!king || !mePos || !cam) {
        el.style.display = 'none';
        return;
      }
      const dx = king.position.x - mePos.x;
      const dz = king.position.z - mePos.z;
      // Angle to the king relative to where we look; positive = to our right.
      let a = -(Math.atan2(dx, dz) - Math.atan2(cam.x, cam.z));
      a = Math.atan2(Math.sin(a), Math.cos(a));

      const w = window.innerWidth;
      const h = window.innerHeight;
      const halfFov = Math.atan(Math.tan((FOV_DEG * Math.PI) / 360) * (w / h));
      if (Math.abs(a) < halfFov * 0.92) {
        el.style.display = 'none'; // on screen: the crown marks them
        return;
      }

      const sx = Math.sin(a);
      const sy = -Math.cos(a);
      const t = Math.min(
        Math.abs(sx) > 1e-4 ? (w / 2 - EDGE_MARGIN) / Math.abs(sx) : Infinity,
        Math.abs(sy) > 1e-4 ? (h / 2 - EDGE_MARGIN) / Math.abs(sy) : Infinity,
      );
      el.style.display = 'flex';
      el.style.transform = `translate(${w / 2 + sx * t}px, ${h / 2 + sy * t}px) translate(-50%, -50%)`;
      if (chevronRef.current) chevronRef.current.style.transform = `rotate(${a}rad)`;
      const dist = Math.round(Math.hypot(dx, dz));
      if (dist !== lastDist && distRef.current) {
        lastDist = dist;
        distRef.current.textContent = `${dist}m`;
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [showArrow, kingId, playerCenterRef, cameraDirectionRef, playerDataRef]);

  if (!kingId) return null;

  if (kingId === me) {
    return (
      <div className="fixed top-16 left-1/2 -translate-x-1/2 z-30 pointer-events-none flex items-center gap-1.5 rounded-full bg-black/50 px-3 py-0.5 text-xs font-extrabold tracking-widest" style={{ color: '#fbbf24', textShadow: '0 0 6px rgba(251,191,36,0.8)' }}>
        <Crown size={13} fill="#fbbf24" />
        YOU ARE KING
      </div>
    );
  }

  return (
    <div
      ref={arrowRef}
      className="fixed left-0 top-0 z-30 pointer-events-none flex-col items-center"
      style={{ display: 'none', color: '#fbbf24', filter: 'drop-shadow(0 0 6px rgba(251,191,36,0.9))', willChange: 'transform' }}
    >
      <Crown size={20} fill="#fbbf24" />
      <div ref={chevronRef}>
        <ChevronUp size={26} strokeWidth={3} />
      </div>
      <span ref={distRef} className="text-[10px] font-bold tabular-nums" />
    </div>
  );
};
