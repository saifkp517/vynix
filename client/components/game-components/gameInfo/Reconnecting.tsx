import { Button, Panel, Spinner } from "@/components/ui";

/** Over the frozen arena while the connection is down. */
export function Reconnecting({ onLeave }: { onLeave: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3">
      <Panel className="max-w-sm p-5">
        <Spinner label="Reconnecting…" className="text-lg" />
        <p className="mt-2 text-moon-mute">Your run is kept for a minute. For the first 20 seconds you can still be hit.</p>
        <Button variant="secondary" onClick={onLeave} className="mt-4 w-full">
          Leave
        </Button>
      </Panel>
    </div>
  );
}
