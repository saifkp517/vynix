"use client";

import { AnimatePresence, motion } from "framer-motion";

import { Backdrop, Logo } from "@/components/menu/Frame";
import { Spinner } from "@/components/ui";

/** Between the menu and the arena: the menu's own backdrop, so it reads as one place. */
export default function GameLoading() {
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 font-sans text-moon-white [color-scheme:dark]">
      <Backdrop />
      <div className="relative">
        <Logo />
      </div>
      <Spinner label="Entering the arena…" className="relative text-base" />
    </div>
  );
}

/** GameLoading over a page that is getting ready, fading away to reveal it. */
export function LoadingCover({ show }: { show: boolean }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          key="loading"
          className="fixed inset-0 z-50"
          exit={{ opacity: 0, pointerEvents: "none" }}
          transition={{ duration: 0.4, ease: "easeOut" }}
        >
          <GameLoading />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
