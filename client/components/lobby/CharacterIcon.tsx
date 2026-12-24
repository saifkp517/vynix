// A flat drawing of the character, for where the 3D models are too much:
// player slots, and the home screen without WebGL. Colours follow ballGeometry's
// CLASSIC skin and WizardOrb, lightened as the arena's lights do.

import { useId } from "react";

/** A 16-sided ball, so it reads as faceted. */
const BALL = Array.from({ length: 16 }, (_, i) => {
  const a = (i / 16) * Math.PI * 2;
  return `${50 + 40 * Math.cos(a)},${50 + 40 * Math.sin(a)}`;
}).join(" ");

export function CharacterIcon({ className }: { className?: string }) {
  const clip = useId();
  return (
    <svg viewBox="0 0 110 100" aria-hidden className={className}>
      <clipPath id={clip}>
        <polygon points={BALL} />
      </clipPath>
      <polygon points={BALL} fill="#4fb3e0" />
      <g clipPath={`url(#${clip})`}>
        <path d="M50 14 30 44h40Z" fill="#7fd0f0" />
        <path d="M30 44 50 78 14 66Z M70 44 88 68 50 78Z" fill="#3c9bcb" />
        <path d="M14 14 86 86 M86 14 14 86" stroke="#5b5f68" strokeWidth="16" />
        <path d="M50 32 68 50 50 68 32 50Z" fill="#7d818b" />
      </g>
      <path d="m101 42 8 11-8 15-8-15Z" fill="#ffd257" />
    </svg>
  );
}
