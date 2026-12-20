// Trap HUD: our own "STUNNED" callout, the owner's big "PLAYER STUNNED" alert,
// and the trap pill (ready, or short of mana). Everything is pointer-events-none.
import React from 'react';
import { Zap } from 'lucide-react';

import { useTrapsStore, useTicker } from '@/lib/traps';
import { useManaStore } from '@/lib/mana';
import { useIsTouch } from '@/hooks/useIsTouch';
import { TRAP_COLOR } from '../../../../shared/traps';
import { TRAP_MANA_COST } from '../../../../shared/mana';

export const TrapHud: React.FC = () => {
  const stunnedUntil = useTrapsStore((s) => s.stunnedUntil);
  const alerts = useTrapsStore((s) => s.alerts);
  const ready = useManaStore((s) => s.mana >= TRAP_MANA_COST);
  const isTouch = useIsTouch();

  const now0 = Date.now();
  const active = stunnedUntil > now0 || alerts.length > 0;
  const now = useTicker(active);

  const stunLeft = Math.max(0, stunnedUntil - now) / 1000;
  const alert = alerts.find((a) => a.until > now); // newest matters most; usually only one

  return (
    <>
      {stunLeft > 0 && (
        <div className="fixed left-1/2 top-[38%] -translate-x-1/2 -translate-y-1/2 z-40 pointer-events-none text-center">
          <div
            className="text-4xl font-black tracking-widest tabular-nums"
            style={{ color: '#fff', textShadow: `0 0 14px ${TRAP_COLOR}, 0 0 28px ${TRAP_COLOR}` }}
          >
            STUNNED {stunLeft.toFixed(1)}s
          </div>
        </div>
      )}

      {alert && (
        <div className="fixed left-1/2 top-[24%] -translate-x-1/2 -translate-y-1/2 z-40 pointer-events-none text-center">
          <div
            className="text-5xl font-black tracking-widest"
            style={{ color: '#fff', textShadow: `0 0 14px ${TRAP_COLOR}, 0 0 30px ${TRAP_COLOR}` }}
          >
            PLAYER STUNNED
          </div>
          <div className="mt-1 text-xl font-bold tabular-nums" style={{ color: TRAP_COLOR, textShadow: '0 0 8px #000' }}>
            {alert.name} · {(Math.max(0, alert.until - now) / 1000).toFixed(1)}s
          </div>
        </div>
      )}

      {/* Touch has its own button (dimmed without mana), so the pill is desktop-only. */}
      {!isTouch && (
        <div
          className="fixed bottom-14 left-1/2 -translate-x-1/2 z-30 pointer-events-none flex items-center gap-1.5 rounded-full bg-black/50 px-3 py-0.5 text-xs"
          style={{ color: ready ? TRAP_COLOR : 'rgba(255,255,255,0.45)' }}
        >
          <Zap size={12} />
          <span className="font-bold">F</span>
          <span>{ready ? `Trap · ${TRAP_MANA_COST} mana` : `Trap · need ${TRAP_MANA_COST} mana`}</span>
        </div>
      )}
    </>
  );
};
