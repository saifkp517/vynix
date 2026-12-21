// "saif joined" / "saif left", bottom left. Real players only; each fades on its own.
import { useRoomStore } from '@/hooks/useRoomStore';

export function RoomNotices() {
  const notices = useRoomStore((s) => s.notices);
  return (
    <div role="status" className="fixed bottom-20 left-4 z-20 space-y-1 pointer-events-none">
      {notices.map((n) => (
        <p
          key={n.id}
          className="flex w-fit max-w-56 items-center gap-2 rounded bg-black/60 px-2 py-1 text-xs text-white/80 animate-in fade-in-0 slide-in-from-left-2 duration-300"
        >
          <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${n.joined ? 'bg-emerald-400' : 'bg-white/40'}`} />
          <span className="truncate font-medium text-white">{n.name}</span>
          <span>{n.joined ? 'joined' : 'left'}</span>
        </p>
      ))}
    </div>
  );
}
