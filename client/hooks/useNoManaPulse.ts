import { useEffect, type RefObject } from 'react';

import { useManaStore } from '@/lib/mana';

const SHAKE: Keyframe[] = [0, -5, 5, -4, 3, 0].map((x) => ({ translate: `${x}px 0` }));
const FLASH: Keyframe[] = [{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }];

/** Plays a short shake or flash on `ref` each time a cast is refused for lack of mana. */
export function useNoManaPulse(ref: RefObject<HTMLElement | null>, kind: 'shake' | 'flash') {
  useEffect(
    () =>
      useManaStore.subscribe((now, before) => {
        if (now.refused === before.refused) return;
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (kind === 'flash') ref.current?.animate(FLASH, 400);
        else if (!still) ref.current?.animate(SHAKE, 260);
      }),
    [ref, kind],
  );
}
