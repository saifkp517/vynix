// A thin ring that drains while an attack recharges and vanishes when it is
// ready. Shared by the desktop HUD and the touch buttons. Reads the cooldown on its own animation frame and writes to the SVG directly, so
// it never re-renders React.
import React, { useEffect, useRef } from 'react';

import { castCooldownRemaining } from '@/lib/fireballs';

interface Props {
  /** 1 right after the attack to 0 when ready; the fireball's unless given. Must not change between renders. */
  remaining?: () => number;
  /** Outer size in px. */
  size: number;
  /** Stroke width in px. */
  stroke?: number;
  color?: string;
  className?: string;
  /** Extra positioning styles (merged under the ring's own). */
  style?: React.CSSProperties;
}

export const CastCooldownRing: React.FC<Props> = ({ remaining: remainingNow = castCooldownRemaining, size, stroke = 3, color = '#ffb347', className, style }) => {
  const arcRef = useRef<SVGCircleElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const remaining = remainingNow();
      if (arcRef.current) arcRef.current.style.strokeDashoffset = String(circumference * (1 - remaining));
      if (svgRef.current) svgRef.current.style.opacity = remaining > 0 ? '1' : '0';
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [circumference, remainingNow]);

  return (
    <svg
      ref={svgRef}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={className}
      style={{ ...style, opacity: 0, transition: 'opacity 120ms', pointerEvents: 'none', transform: 'rotate(-90deg)' }}
      aria-hidden
    >
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="rgba(0,0,0,0.35)" strokeWidth={stroke} />
      <circle
        ref={arcRef}
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference}
      />
    </svg>
  );
};
