// Renders one <Opponent> per remote player. All inbound state (render list,
// transforms, event fan-out, audio refs) is owned by useArenaSocket and
// handed in as props — this file no longer touches the socket at all.
import React, { RefObject } from 'react';
import { EventEmitter } from 'events';
import { Vector3, PositionalAudio, AudioListener } from 'three';
import { Opponent } from './Opponent';
import { TeammateNames } from './TeammateNames';

import type { RemotePlayerData, RemotePlayerSnapshot } from '@/hooks/useArenaSocket';

interface Props {
  smoothnessRef: RefObject<number>;
  playerDataRef: RefObject<Record<string, RemotePlayerData>>;
  listenerRef?: RefObject<AudioListener>;
  playerCenterRef: RefObject<Vector3>;

  playerIds: string[];
  snapshotRef: RefObject<Record<string, RemotePlayerSnapshot>>;
  deathEvent: EventEmitter;
  hitEvent: EventEmitter;
  abilityEvent: EventEmitter;
  healthEvent: EventEmitter;
  setAudioRef: (userId: string, audio: PositionalAudio) => void;
}

const RemoteOpponents: React.FC<Props> = ({
  smoothnessRef,
  playerDataRef,
  listenerRef,
  playerCenterRef,
  playerIds,
  snapshotRef,
  deathEvent,
  hitEvent,
  abilityEvent,
  healthEvent,
  setAudioRef,
}) => {
  return (
    <>
      <TeammateNames snapshotRef={snapshotRef} />
      {playerIds.map((id) => {
        // Dead and out-of-range players stay mounted on purpose: unmounting would
        // cut the death explosion off, or lose their health and shield.
        // useArenaSocket removes them; Opponent hides while out of range.
        return (
          <Opponent
            key={id}
            position={() => playerDataRef.current[id]?.position || null}
            velocity={() => playerDataRef.current[id]?.velocity || null}
            getLatestSnapshot={() => snapshotRef.current[id] || null}
            deathEvent={deathEvent}
            hitEvent={hitEvent}
            abilityEvent={abilityEvent}
            healthEvent={healthEvent}
            userId={id}
            smoothnessRef={smoothnessRef}
            listener={listenerRef?.current}
            setAudioRef={setAudioRef}
            localPlayerPositionRef={playerCenterRef}
          />
        );
      })}
    </>
  );
};

export default RemoteOpponents;
