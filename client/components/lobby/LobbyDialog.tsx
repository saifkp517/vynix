"use client";

import type { ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";

export const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70";
export const INPUT =
  "w-full rounded-xl border border-white/[0.12] bg-black/30 px-4 py-2.5 text-base sm:text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-emerald-400/60 focus-visible:ring-2 focus-visible:ring-emerald-400/60";
export const PRIMARY = `flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-emerald-400 to-teal-300 font-display text-sm font-semibold text-emerald-950 disabled:opacity-60 ${RING}`;
export const SMALL = `shrink-0 rounded-full border border-white/[0.12] px-3 py-1.5 text-xs text-neutral-200 transition-colors enabled:hover:border-emerald-400/40 enabled:hover:text-emerald-300 disabled:opacity-50 ${RING}`;

/** The lobby's modal shell: account, friends and room dialogs. */
export function LobbyDialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 max-h-[calc(100svh-2rem)] overflow-y-auto rounded-2xl border border-white/[0.08] bg-neutral-900/95 p-6 shadow-[0_24px_70px_-20px_rgba(0,0,0,0.8)]"
        >
          <Dialog.Title className="mb-4 pr-8 font-display text-xl font-medium text-white">{title}</Dialog.Title>
          {children}
          <Dialog.Close
            aria-label="Close"
            className={`absolute right-4 top-4 rounded p-1.5 text-neutral-300 transition-colors hover:bg-white/10 ${RING}`}
          >
            <X className="h-4 w-4" />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
