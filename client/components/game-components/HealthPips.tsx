// One pip per extra hundred health (see shared/healthBar.ts), drawn above a
// health bar. Past MAX_PIP_ROW a row would be too wide: one pip and "x7".
import React from 'react';

import { MAX_PIP_ROW } from '../../../shared/healthBar';

interface Props {
  pips: number;
  color: string;
  /** Pip diameter in px. */
  size: number;
}

export const HealthPips: React.FC<Props> = ({ pips, color, size }) => {
  if (pips <= 0) return null;
  const dot = <span style={{ width: size, height: size, borderRadius: '50%', background: color, display: 'block' }} />;
  return (
    <span
      data-testid="health-pips"
      data-pips={pips}
      style={{ display: 'flex', alignItems: 'center', gap: Math.max(1, size / 3), lineHeight: 1, whiteSpace: 'nowrap' }}
    >
      {pips > MAX_PIP_ROW ? (
        <>
          {dot}
          <span className="font-game" style={{ fontSize: size * 1.8, color }}>x{pips}</span>
        </>
      ) : (
        Array.from({ length: pips }, (_, i) => <React.Fragment key={i}>{dot}</React.Fragment>)
      )}
    </span>
  );
};
