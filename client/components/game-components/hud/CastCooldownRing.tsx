// A thin ring that drains while the fireball recharges and vanishes when it is
// ready. Shared by the desktop crosshair and the touch fire button. Reads
// lib/fireballs on its own animation frame and writes to the SVG directly, so
// it never re-renders React.
import React, { useEffect, useRef } from 'react';

import { castCooldownRemaining } from '@/lib/fireballs';

interface Props {
  /** Outer size in px. */
  size: number;
  /** Stroke width in px. */
  stroke?: number;
  color?: string;
  className?: string;
  /** Extra positioning styles (merged under the ring's own). */
  style?: React.CSSProperties;
}

export const CastCooldownRing: React.FC<Props> = ({ size, stroke = 3, color = '#ffb347', className, style }) => {
  const arcRef = useRef<SVGCircleElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const remaining = castCooldownRemaining();
      if (arcRef.current) arcRef.current.style.strokeDashoffset = String(circumference * (1 - remaining));
      if (svgRef.current) svgRef.current.style.opacity = remaining > 0 ? '1' : '0';
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [circumference]);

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
