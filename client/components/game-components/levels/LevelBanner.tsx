// A short, small banner under the match timer when someone hits level 3 (or
// when we hit level 2). Fades out on its own after a couple of seconds.
import React, { useEffect, useState } from 'react';

import { useLevelsStore } from '@/lib/levels';
import { LEVEL_FIREBALL_COLOR } from '../../../../shared/levels';

const SHOW_MS = 2600;

export const LevelBanner: React.FC = () => {
  const announcement = useLevelsStore((s) => s.announcement);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!announcement) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), SHOW_MS);
    return () => clearTimeout(t);
  }, [announcement]);

  if (!announcement) return null;
  const color = LEVEL_FIREBALL_COLOR[announcement.level];
  return (
    <div
      className="fixed top-10 left-1/2 -translate-x-1/2 z-30 pointer-events-none transition-opacity duration-500"
      style={{ opacity: visible ? 1 : 0 }}
    >
      <div
        className="bg-black/50 rounded-full px-3 py-0.5 text-xs font-bold tracking-wide"
        style={{ color, textShadow: `0 0 6px ${color}` }}
      >
        {announcement.text}
      </div>
    </div>
  );
};
