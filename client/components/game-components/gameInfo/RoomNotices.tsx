// "saif joined" / "saif left", bottom left. Real players only; the store drops each after a while.
import { RoomNotice } from '@/components/ui';
import { useRoomStore } from '@/hooks/useRoomStore';

export function RoomNotices() {
  const notices = useRoomStore((s) => s.notices);
  return (
    <div role="status" className="pointer-events-none fixed bottom-20 left-4 z-20 space-y-1">
      {notices.map((n) => (
        <RoomNotice key={n.id} name={n.name} event={n.joined ? 'joined' : 'left'} />
      ))}
    </div>
  );
}
