"use client";

// A native <dialog> opened as a modal: the browser keeps focus inside, makes the
// page behind inert and gives focus back on close. Escape and a click outside
// ask to close.
import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

import { cn, LINE } from "./base";

export interface DialogProps {
  open: boolean;
  /** Escape, the close button or a click outside. Set `open` to false here. */
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Buttons along the bottom. */
  actions?: ReactNode;
  className?: string;
}

export function Dialog({ open, onClose, title, children, actions, className }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // So that a drag from inside which ends on the backdrop does not close it.
  const pressedOutside = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    if (!dialog.open) dialog.showModal();
    // Closing (not just unmounting) is what hands focus back.
    return () => dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
      // Some browsers close on a second Escape whatever onCancel says.
      onClose={(e) => {
        if (open && !e.currentTarget.open) onClose();
      }}
      // Only the backdrop reports the dialog itself as the target: the content covers the rest.
      onPointerDown={(e) => {
        pressedOutside.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedOutside.current && e.target === e.currentTarget) onClose();
      }}
      className={cn(
        "m-auto max-h-[calc(100dvh-2rem)] w-[min(24rem,calc(100vw-2rem))] animate-moon-in rounded-moon border border-moon-slate bg-moon-night p-0 font-sans text-moon-white moon-scroll backdrop:bg-black/70 motion-reduce:animate-none",
        className,
      )}
    >
      <div className="p-4">
        <header className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-base font-medium">
            {title}
          </h2>
          <button type="button" aria-label="Close" onClick={onClose} className="-mr-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-moon text-moon-mute moon-focus hover:text-moon-white">
            <X {...LINE} className="size-4" />
          </button>
        </header>
        <div className="mt-2 text-sm">{children}</div>
        {actions && <div className="mt-4 flex flex-wrap justify-end gap-2">{actions}</div>}
      </div>
    </dialog>
  );
}
