"use client";

// Picking a role: the two characters side by side. The 3D canvas sits over both;
// underneath are real radio buttons, so a click or the arrow keys switch.

import { Component, useEffect, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useReducedMotion } from "framer-motion";
import { Lock } from "lucide-react";

import { ROLES, type Role } from "../../../shared/roles";
import { RoleIcon, ROLE_NAME } from "./RoleIcon";

const CharacterPreview = dynamic(() => import("./CharacterPreview"), { ssr: false });

function hasWebGL() {
  try {
    const context = document.createElement("canvas").getContext("webgl2");
    context?.getExtension("WEBGL_lose_context")?.loseContext();
    return !!context;
  } catch {
    return false;
  }
}

/** The canvas failing to start (no GPU, chunk not loaded) must not take the menu with it. */
class CanvasBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

// The canvas places the balls by the same measures: see CharacterPreview.
const RADIUS = "[--r:min(41cqh,33.5cqw)]";

export function CharacterStage({
  role,
  onChange,
  disabled,
}: {
  role: Role;
  onChange: (role: Role) => void;
  disabled: boolean;
}) {
  // Null until known, on the client.
  const [webgl, setWebgl] = useState<boolean | null>(null);
  useEffect(() => setWebgl(hasWebGL()), []);
  const still = !!useReducedMotion();

  return (
    <div className="mx-auto flex h-full w-full max-w-[716px] flex-col justify-center sm:pt-6 sm:short:pt-0">
      <div role="radiogroup" aria-label="Role" className="relative grid max-h-[min(330px,44vw_+_28px)] min-h-[104px] flex-1 grid-cols-2 grid-rows-1">
        {webgl && (
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-7 top-0 z-10 short:bottom-9">
            <CanvasBoundary onError={() => setWebgl(false)}>
              <CharacterPreview role={role} still={still} />
            </CanvasBoundary>
          </div>
        )}
        {ROLES.map((value) => {
          const selected = value === role;
          return (
            <label key={value} className={`group flex min-h-0 min-w-0 flex-col items-center ${disabled ? "cursor-default" : "cursor-pointer"}`}>
              <input
                type="radio"
                name="role"
                value={value}
                checked={selected}
                disabled={disabled}
                onChange={() => onChange(value)}
                className="peer sr-only"
              />
              <span className="relative block min-h-0 w-full flex-1 [container-type:size]">
                <span className={`absolute inset-0 ${RADIUS}`}>
                  {selected && (
                    <span
                      aria-hidden
                      className="absolute left-1/2 h-[calc(var(--r)*0.63)] w-[calc(var(--r)*2.45)] -translate-x-1/2 rounded-[50%] border-[length:calc(var(--r)*0.08)] border-emerald-400 shadow-[0_0_24px_2px_rgba(52,211,153,0.55),inset_0_0_18px_rgba(52,211,153,0.45)] [bottom:calc(var(--r)*0.045)]"
                    />
                  )}
                  {webgl === false && (
                    <RoleIcon
                      role={value}
                      className={`absolute left-1/2 -translate-x-1/2 [bottom:calc(var(--r)*0.11)] ${
                        selected ? "h-[calc(var(--r)*2.5)]" : "h-[calc(var(--r)*1.7)] opacity-60"
                      }`}
                    />
                  )}
                </span>
              </span>
              <span
                className={`relative z-20 -mt-2.5 flex h-[38px] shrink-0 items-center rounded-lg border px-3.5 font-display text-[17px] font-medium transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-white short:mt-1 short:h-8 short:text-sm ${
                  selected
                    ? "border-emerald-400 bg-emerald-950/80 text-white shadow-[0_0_16px_-4px_rgba(52,211,153,0.8)]"
                    : "border-white/10 bg-black/45 text-neutral-400 group-hover:text-white"
                }`}
              >
                {ROLE_NAME[value]}
              </span>
            </label>
          );
        })}
      </div>

      <div className="mt-4 grid shrink-0 grid-cols-2 short:mt-1.5">
        <p
          className={`${role === ROLES[0] ? "col-start-1" : "col-start-2"} mx-auto flex h-[78px] w-[178px] max-w-full flex-col items-center justify-center gap-2 rounded-xl border border-white/10 bg-black/40 px-3 text-[13px] text-neutral-400 backdrop-blur-md short:h-8 short:w-auto short:flex-row short:gap-1.5 short:rounded-lg short:text-xs`}
        >
          <Lock aria-hidden className="h-4 w-4 shrink-0 short:h-3 short:w-3" />
          <span className="whitespace-nowrap">Skins coming soon</span>
        </p>
      </div>
    </div>
  );
}
