// A flat drawing of the two characters, for where the 3D models are too much:
// player slots, and the home screen without WebGL. Colours follow ballGeometry's
// CLASSIC skin, WizardOrb and StomperBand, lightened as the arena's lights do.

import { useId } from "react";
import type { Role } from "../../../shared/roles";

export const ROLE_NAME: Record<Role, string> = { wizard: "Wizard", stomper: "Stomper" };

/** A 16-sided ball, so it reads as faceted. */
const BALL = Array.from({ length: 16 }, (_, i) => {
  const a = (i / 16) * Math.PI * 2;
  return `${50 + 40 * Math.cos(a)},${50 + 40 * Math.sin(a)}`;
}).join(" ");

export function RoleIcon({ role, className }: { role: Role; className?: string }) {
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
        <path d="M14 14 86 86 M86 14 14 86" stroke="#2f78b5" strokeWidth="11" />
      </g>
      {role === "wizard" ? (
        <path d="m101 42 8 11-8 15-8-15Z" fill="#ffd257" />
      ) : (
        <>
          <rect x="4" y="43" width="92" height="15" rx="6" fill="#3b3f47" />
          {[11, 30, 50, 70, 89].map((x) => (
            <circle key={x} cx={x} cy="50.5" r="4" fill="#d98e3a" />
          ))}
        </>
      )}
    </svg>
  );
}
