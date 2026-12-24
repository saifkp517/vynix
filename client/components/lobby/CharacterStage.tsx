"use client";

// The player's character on the home screen, with a drawing of it where there is
// no WebGL.

import { Component, useEffect, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useReducedMotion } from "framer-motion";
import { Lock } from "lucide-react";

import { CharacterIcon } from "./CharacterIcon";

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

// The canvas places the ball by the same measure: see CharacterPreview.
const RADIUS = "[--r:min(41cqh,22cqw)]";

export function CharacterStage() {
  // Null until known, on the client.
  const [webgl, setWebgl] = useState<boolean | null>(null);
  useEffect(() => setWebgl(hasWebGL()), []);
  const still = !!useReducedMotion();

  return (
    <div className="mx-auto flex h-full w-full max-w-[716px] flex-col justify-center sm:pt-6 sm:short:pt-0">
      <div aria-hidden className="relative max-h-[min(330px,60vw)] min-h-[104px] flex-1 [container-type:size]">
        <div className={`absolute inset-0 ${RADIUS}`}>
          <span className="absolute left-1/2 h-[calc(var(--r)*0.63)] w-[calc(var(--r)*2.45)] -translate-x-1/2 rounded-[50%] border-[length:calc(var(--r)*0.08)] border-emerald-400 shadow-[0_0_24px_2px_rgba(52,211,153,0.55),inset_0_0_18px_rgba(52,211,153,0.45)] [bottom:calc(var(--r)*0.045)]" />
          {webgl === false && (
            <CharacterIcon className="absolute left-1/2 h-[calc(var(--r)*2.5)] -translate-x-1/2 [bottom:calc(var(--r)*0.11)]" />
          )}
        </div>
        {webgl && (
          <div className="pointer-events-none absolute inset-0 z-10">
            <CanvasBoundary onError={() => setWebgl(false)}>
              <CharacterPreview still={still} />
            </CanvasBoundary>
          </div>
        )}
      </div>

      <p className="mx-auto mt-4 flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-white/10 bg-black/40 px-4 text-[13px] text-neutral-400 backdrop-blur-md short:mt-1.5 short:h-8 short:gap-1.5 short:rounded-lg short:px-3 short:text-xs">
        <Lock aria-hidden className="h-4 w-4 shrink-0 short:h-3 short:w-3" />
        <span className="whitespace-nowrap">Skins coming soon</span>
      </p>
    </div>
  );
}
