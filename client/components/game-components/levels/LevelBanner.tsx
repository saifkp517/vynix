// Shown for a moment when someone hits level 3, or when we hit level 2.
import React, { useEffect, useState } from 'react';

import { LevelBanner as Banner } from '@/components/ui';
import { useIsTouch } from '@/hooks/useIsTouch';
import { useLevelsStore } from '@/lib/levels';

const SHOW_MS = 2600;

export const LevelBanner: React.FC = () => {
  const announcement = useLevelsStore((s) => s.announcement);
  const isTouch = useIsTouch();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!announcement) return setVisible(false);
    // One from before this page opened is old news.
    const left = announcement.at + SHOW_MS - Date.now();
    if (left <= 0) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), left);
    return () => clearTimeout(t);
  }, [announcement]);

  if (!announcement || !visible) return null;
  return (
    <Banner
      key={announcement.at}
      level={announcement.level}
      message={announcement.text}
      // Little room between the buttons and the kill feed: words only.
      className={isTouch ? '[&>:not(p)]:hidden [&>p]:text-base [&>p]:leading-6' : undefined}
    />
  );
};
