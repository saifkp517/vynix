// Puts the tutorial's simulation where the server's socket was, and takes it out
// again. A match's client state (stores, input, sounds) is emptied both ways.
import { Vector3 } from 'three';

import { useGameInfoStore } from '@/hooks/useGameInfoStore';
import { usePlayerStore } from '@/hooks/usePlayerStore';
import { useRoomStore } from '@/hooks/useRoomStore';
import { setArenaSocket } from '@/lib/arenaSocket';
import { resetFireballs, takeKnockback } from '@/lib/fireballs';
import { resetInput } from '@/lib/input';
import { useLevelsStore } from '@/lib/levels';
import { usePotionsStore } from '@/lib/potions';
import { useScorePopups } from '@/lib/scorePopups';
import { stopAllSounds } from '@/lib/sound';
import { resetStomps } from '@/lib/stomps';
import { requestTeleport, takeTeleport } from '@/lib/teleport';

import { standing } from './layout';
import { TutorialRunner } from './runner';
import { TutorialSim } from './sim';

export interface TutorialSession {
  sim: TutorialSim;
  runner: TutorialRunner;
  leave(): void;
}

function emptyArena(): void {
  const room = useRoomStore.getState();
  room.setPlayers([]);
  useRoomStore.setState({ roomId: '', killFeed: [], notices: [], matchTiming: null, teamScores: null });
  useGameInfoStore.setState({ health: 100, shieldUp: false, killerName: null, hitSeq: 0, blockSeq: 0, lastHitRayOrigin: null });
  usePotionsStore.setState({ boxes: [], effects: {} });
  useLevelsStore.getState().reset();
  useScorePopups.setState({ popups: [] });
  resetFireballs();
  takeKnockback({ x: 0, y: 0, z: 0 });
  resetStomps();
  takeTeleport();
  resetInput();
}

export function enterTutorial(): TutorialSession {
  // The lessons set the role; the player's own choice comes back after.
  const role = usePlayerStore.getState().role;
  emptyArena();
  const { x, y, z } = standing(0, 0);
  useRoomStore.setState({ roomId: 'tutorial', spawnPoint: new Vector3(x, y, z) });

  const sim = new TutorialSim({
    username: usePlayerStore.getState().username,
    teleport: requestTeleport,
    // Not setRole: nothing of the tutorial is remembered as the player's choice.
    onRole: (next) => usePlayerStore.setState({ role: next }),
  });
  const runner = new TutorialRunner(sim, { touch: window.matchMedia('(pointer: coarse)').matches });
  const restoreSocket = setArenaSocket(sim);

  return {
    sim,
    runner,
    leave() {
      runner.dispose();
      restoreSocket();
      emptyArena();
      stopAllSounds();
      usePlayerStore.setState({ role });
      document.exitPointerLock?.();
    },
  };
}
