"use client";

// The player's character on the home screen, with a drawing of it where there is
// no WebGL.

import { Component, useEffect, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useReducedMotion } from "framer-motion";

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

// Placed in the backdrop's picture (menu/scene.css), whose --r is the ball's radius.
// The box is what CharacterPreview expects: 2.44 radii high, the ball's centre 1.36
// above the bottom, and wide enough for the orb's glow.
const BOX = "absolute left-[var(--ball-x)] h-[calc(var(--r)*2.44)] w-[calc(var(--r)*5.2)] -translate-x-1/2 top-[calc(var(--ball-y)-var(--r)*1.08)]";

export function CharacterStage() {
  // Null until known, on the client.
  const [webgl, setWebgl] = useState<boolean | null>(null);
  useEffect(() => setWebgl(hasWebGL()), []);
  const still = !!useReducedMotion();

  return (
    <div aria-hidden className={`pointer-events-none ${BOX}`}>
      {webgl === false && (
        <CharacterIcon className="absolute left-1/2 h-[calc(var(--r)*2.5)] -translate-x-1/2 [bottom:calc(var(--r)*0.11)]" />
      )}
      {webgl && (
        <CanvasBoundary onError={() => setWebgl(false)}>
          <CharacterPreview still={still} />
        </CanvasBoundary>
      )}
    </div>
  );
}
