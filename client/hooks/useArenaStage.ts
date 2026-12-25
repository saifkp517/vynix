// What an arena page (a match or the tutorial) holds around the scene: the refs
// the scene shares with the HUD, the forest's data, the loading state, kill
// toasts, the night ambience and desktop fullscreen.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioListener, Mesh, Vector3 } from 'three';

import type { KillMethod } from '@/components/ui';
import type { Vegetation } from '@/app/types/types';
import { useIsTouch } from '@/hooks/useIsTouch';
import { getLoopingSound } from '@/lib/sound';

export type KillToast = { id: number; name: string; streak: number; method?: KillMethod };

const TOAST_TIMEOUT = 3000;

export function useArenaStage() {
  const obstacles = useRef<Mesh[]>([]);
  const playerDataRef = useRef<{ [playerId: string]: { user: any; position: Vector3; velocity: Vector3; cameraDirection: Vector3 } }>({});
  const playerCenterRef = useRef<Vector3>(new Vector3());
  const cameraDirectionRef = useRef<Vector3>(new Vector3(0, 0, 1));
  const crosshairRef = useRef<{ triggerHit: (damage?: number, killed?: boolean) => void; triggerBlock: () => void } | null>(null);
  const controlsRef = useRef<any>(null);
  const listenerRef = useRef<AudioListener>(new AudioListener());
  const isTouch = useIsTouch();

  // ── Kill toasts ──
  const killFeedRef = useRef<KillToast[]>([]);
  const listenersRef = useRef<((list: KillToast[]) => void)[]>([]);
  const toastIdRef = useRef(0);
  const killStreakRef = useRef(0);

  const showKillToast = useCallback((name: string, method?: KillMethod) => {
    const id = toastIdRef.current++;
    killStreakRef.current++;
    killFeedRef.current.push({ id, name, streak: killStreakRef.current, method });
    listenersRef.current.forEach(cb => cb([...killFeedRef.current]));
    setTimeout(() => {
      killFeedRef.current = killFeedRef.current.filter(item => item.id !== id);
      listenersRef.current.forEach(cb => cb([...killFeedRef.current]));
    }, TOAST_TIMEOUT);
  }, []);
  const resetKillStreak = useCallback(() => { killStreakRef.current = 0; }, []);
  const subscribeKillToasts = useCallback((cb: (list: KillToast[]) => void) => { listenersRef.current.push(cb); }, []);

  // ── World data and loading ──
  const [vegetationPositions, setVegetationPositions] = useState<Vegetation[] | undefined>(undefined);
  const [loadedComponents, setLoadedComponents] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    fetch('/api/data')
      .then(res => res.json())
      .then(data => setVegetationPositions(data));
  }, []);

  const handleComponentStatusChange = useCallback((componentName: string, status: 'loading' | 'loaded' | 'failed' | 'unloaded', details?: { loadTime?: number; error?: string }) => {
    console.log(`Component ${componentName} is ${status}`, details);
    setLoadedComponents(prev => new Map(prev).set(componentName, status));
    if (componentName === 'Ground' && status === 'loaded') {
      console.log('Ground is loaded! Starting minimal scene actions...');
    }
  }, []);

  // Touch devices request fullscreen on the first touch instead (TouchControls),
  // since browsers only allow it from a user gesture.
  useEffect(() => {
    // useIsTouch is false on the first render, so also check the media query
    // directly or phones would fire this (gesture-less, always rejected) too.
    if (isTouch || window.matchMedia('(pointer: coarse)').matches) return;
    document.documentElement.requestFullscreen?.().catch(() => {});
  }, [isTouch]);

  useEffect(() => {
    const sound = getLoopingSound('ambience');
    sound.volume(1);
    sound.play();
    return () => {
      sound.stop();
    };
  }, []);

  return {
    obstacles,
    playerDataRef,
    playerCenterRef,
    cameraDirectionRef,
    crosshairRef,
    controlsRef,
    listenerRef,
    isTouch,
    showKillToast,
    resetKillStreak,
    subscribeKillToasts,
    vegetationPositions,
    isGroundLoaded: loadedComponents.get('Ground') === 'loaded',
    handleComponentStatusChange,
  };
}

export type ArenaStage = ReturnType<typeof useArenaStage>;
