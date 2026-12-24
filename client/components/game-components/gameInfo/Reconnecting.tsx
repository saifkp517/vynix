import { Loader2 } from "lucide-react";

import { PANEL, SECONDARY } from "@/components/menu/theme";

/** Over the frozen arena while the connection is down. */
export function Reconnecting({ onLeave }: { onLeave: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 font-sans text-white backdrop-blur-sm">
      <div role="alert" className={`${PANEL} flex max-w-sm flex-col items-center gap-4 px-6 py-6 text-center`}>
        <h1 className="flex items-center gap-3 font-display text-2xl font-medium">
          <Loader2 aria-hidden className="h-5 w-5 animate-spin" />
          Reconnecting…
        </h1>
        <p className="text-sm text-neutral-300">Your run is kept for a minute. For the first 20 seconds you can still be hit.</p>
        <button type="button" onClick={onLeave} className={SECONDARY}>
          Leave
        </button>
      </div>
    </div>
  );
}
