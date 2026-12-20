// Floating markers above an opponent's head, drawn as DOM through drei <Html>,
// so fog and trees never hide them and they keep their size at any distance
// (no distanceFactor). Two kinds:
//   - a crown over the current king (everyone but the king sees it)
//   - a "STUNNED 2.1s" countdown over a player our trap just caught
// z-index stays below the HUD (z-30) so the HUD is never covered.
import React from 'react';
import { Html } from '@react-three/drei';
import { Crown, Zap } from 'lucide-react';

import { usePlayerStore } from '@/hooks/usePlayerStore';
import { useStatusStore } from '@/lib/status';
import { useTrapsStore, useTicker } from '@/lib/traps';
import { TRAP_COLOR } from '../../../../shared/traps';

const Stunned: React.FC<{ until: number }> = ({ until }) => {
  const now = useTicker(true);
  const left = Math.max(0, until - now) / 1000;
  return (
    <div
      className="flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-extrabold tabular-nums whitespace-nowrap"
      style={{ background: 'rgba(20,0,40,0.75)', border: `1.5px solid ${TRAP_COLOR}`, color: '#fff', boxShadow: `0 0 10px ${TRAP_COLOR}` }}
    >
      <Zap size={12} color={TRAP_COLOR} fill={TRAP_COLOR} />
      STUNNED {left.toFixed(1)}s
    </div>
  );
};

export const OpponentMarkers: React.FC<{ userId: string }> = ({ userId }) => {
  const me = usePlayerStore((s) => s.socketId);
  const isKing = useStatusStore((s) => s.kingId === userId) && userId !== me;
  const stunUntil = useTrapsStore((s) => s.alerts.find((a) => a.victimId === userId)?.until ?? 0);
  if (!isKing && stunUntil === 0) return null;

  return (
    <Html
      center
      position={[0, 1.6, 0]}
      zIndexRange={[20, 0]}
      style={{ pointerEvents: 'none', userSelect: 'none' }}
    >
      <div className="flex flex-col items-center gap-1" style={{ transform: 'translateY(-14px)' }}>
        {stunUntil > 0 && <Stunned until={stunUntil} />}
        {isKing && (
          <div className="flex flex-col items-center" style={{ color: '#fbbf24', filter: 'drop-shadow(0 0 6px rgba(251,191,36,0.9))' }}>
            <Crown size={26} fill="#fbbf24" />
            <span className="text-[10px] font-extrabold tracking-widest">KING</span>
          </div>
        )}
      </div>
    </Html>
  );
};
