import React, { RefObject, useEffect, useRef, useState } from "react";
import { Vector3 } from "three";
import { useIsTouch } from "@/hooks/useIsTouch";
import { radarPositions } from "@/lib/radar";
import { closeness, pickShown } from "@/lib/radarDots";
import { useStatusStore } from "@/lib/status";
import { useRoomStore } from "@/hooks/useRoomStore";
import { useMyTeam } from "@/lib/teams";
import { sameTeam } from "../../../../shared/teams";


interface RadarUIProps {
  myPlayerId: string;
  myPositionRef: RefObject<Vector3>;
  playerDataRef: RefObject<{ [playerId: string]: { user: any; position: Vector3; velocity: Vector3; cameraDirection: Vector3 } }>;
  cameraDirectionRef: RefObject<Vector3>;
}
interface player { playerId: string; x: number; y: number; distance: number; }
/** A drawn dot; `alpha` fades it in and out. */
interface dot extends player { alpha: number; }

const FADE_MS = 250;

// Scratch vectors reused every frame so the rAF loop doesn't allocate.
const toPlayerScratch = new Vector3();
const facingScratch = new Vector3();
const farScratch = new Vector3();

export const RadarUI: React.FC<RadarUIProps> = ({
  myPlayerId,
  myPositionRef,
  playerDataRef,
  cameraDirectionRef
}) => {

  // Radar dimensions. Phones are ~360-410px tall in landscape, so the radar
  // shrinks and moves to the top-right (under the ping pill) there.
  const isTouch = useIsTouch();
  const radarSize = isTouch ? 96 : 180;
  const radius = radarSize / 2;
  const maxWorldDistance = 500; // Max distance shown on radar

  const calculateAngleToPlayer = (playerPos: Vector3, myPosition: Vector3, cameraDirection: Vector3): number => {

    toPlayerScratch.set(
      playerPos.x - myPosition.x,
      0,
      playerPos.z - myPosition.z
    );

    if (toPlayerScratch.lengthSq() === 0) {
      return 0;
    }

    toPlayerScratch.normalize();

    facingScratch.set(
      cameraDirection.x,
      0,
      cameraDirection.z
    ).normalize();

    const angleToPlayerRad = Math.atan2(toPlayerScratch.x, toPlayerScratch.z);
    const angleFacingRad = Math.atan2(facingScratch.x, facingScratch.z);

    //if angleDiffRad > 0 player is to your left or vice.versa
    let angleDiffRad = angleToPlayerRad - angleFacingRad;

    //normalize to -180 and 180
    angleDiffRad = (angleDiffRad + Math.PI) % (2 * Math.PI) - Math.PI;

    // Convert to degrees
    const angleDiffDeg = angleDiffRad * (180 / Math.PI);

    return -angleDiffDeg;
  };

  const calculateDistanceToPlayer = (playerPos: Vector3, myPosition: Vector3): number => {
    return myPosition.distanceTo(playerPos);
  };

  // Convert your angle and distance to radar screen coordinates
  const angleDistanceToRadarCoords = (angleDegrees: number, distance: number) => {
    // Clamp distance to radar bounds
    const clampedDistance = Math.min(distance, maxWorldDistance);
    // Dots at the far end stop short of the rim, which would cut them off.
    const scale = (radius - (isTouch ? 8 : 11)) / maxWorldDistance;
    const radarDistance = clampedDistance * scale;

    // Convert angle to radians and adjust for screen coordinates
    const angleRadians = (angleDegrees * Math.PI) / 180;

    // Calculate screen position (0° = up/north)
    const x = radarDistance * Math.sin(angleRadians);
    const y = -radarDistance * Math.cos(angleRadians); // Negative because screen Y increases downward

    return { x, y };
  };

  const myTeam = useMyTeam();
  const roster = useRoomStore((s) => s.players);
  const kingId = useStatusStore((s) => s.kingId);
  const [radarPlayers, setRadarPlayers] = useState<dot[]>([]);

  // The enemy dot must rotate around the radar the instant the player's
  // mouse rotates the camera — that facing update happens every rendered
  // frame in TPP.tsx (via refs, not React state), so this has to read those
  // refs on its own rAF loop rather than wait for a parent re-render. A
  // parent re-render only happens on unrelated state changes (ping,
  // hits, ...), which is what caused the old useEffect-based version to
  // jump in straight lines between stale snapshots instead of sweeping
  // smoothly around the center as you look around.
  useEffect(() => {
    let frameId: number;
    let shown: Set<string> = new Set();
    let dots = new Map<string, dot>();
    let lastTick = performance.now();

    const tick = () => {
      const now = performance.now();
      const fade = (now - lastTick) / FADE_MS;
      lastTick = now;
      const myPosition = myPositionRef.current;
      const cameraDirection = cameraDirectionRef.current;
      const data = playerDataRef.current;

      if (myPosition && cameraDirection && data) {
        const toDot = (id: string, position: Vector3): player => {
          const angle = calculateAngleToPlayer(position, myPosition, cameraDirection);
          const distance = calculateDistanceToPlayer(position, myPosition);
          const { x, y } = angleDistanceToRadarCoords(angle, distance);
          return { playerId: id, x, y, distance };
        };
        // Live positions for players nearby, the once-a-second ones for the rest.
        const players = Object.entries(data)
          .filter(([id]) => id !== myPlayerId)
          .map(([id, entry]) => toDot(id, entry.position));
        for (const { id, x, z } of radarPositions()) {
          if (id === myPlayerId || data[id]) continue;
          players.push(toDot(id, farScratch.set(x, myPosition.y, z)));
        }

        shown = pickShown(players, shown, useStatusStore.getState().kingId);
        const next = new Map<string, dot>();
        for (const p of players) {
          const old = dots.get(p.playerId)?.alpha ?? 0;
          const alpha = shown.has(p.playerId) ? Math.min(1, old + fade) : old - fade;
          if (alpha > 0) next.set(p.playerId, { ...p, alpha });
        }
        // Dead or gone: fade out where they were.
        for (const [id, d] of dots) {
          if (!players.some((p) => p.playerId === id) && d.alpha > fade) next.set(id, { ...d, alpha: d.alpha - fade });
        }
        dots = next;
        setRadarPlayers([...dots.values()]);
      }

      frameId = requestAnimationFrame(tick);
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [myPlayerId, myPositionRef, playerDataRef, cameraDirectionRef, isTouch]);



  return (
    <div
      className={`fixed select-none ${isTouch ? 'pointer-events-none' : 'bottom-4 right-4'}`}
      style={
        isTouch
          ? { top: 'calc(env(safe-area-inset-top) + 2.75rem)', right: 'calc(env(safe-area-inset-right) + 0.5rem)' }
          : undefined
      }
    >

      {/* Main radar display */}
      <div
        className="rounded-full border-2 border-green-400 bg-black/90 flex items-center justify-center relative overflow-hidden p-2"
        style={{ width: radarSize, height: radarSize }}
      >
        {/* Radar sweep effect */}
        <div
          className="absolute inset-0 rounded-full animate-radar-sweep"
          style={{
            background: `conic-gradient(from 0deg, 
              transparent 0deg, 
              rgba(34, 197, 94, 0.1) 30deg, 
              rgba(34, 197, 94, 0.3) 60deg, 
              transparent 90deg, 
              transparent 360deg)`
          }}
        />

        {/* Range rings */}
        {[0.2, 0.4, 0.6, 0.8].map((frac, index) => (
          <div
            key={index}
            className="absolute rounded-full border border-green-300/40"
            style={{
              width: radarSize * frac,
              height: radarSize * frac,
              left: (radarSize * (1 - frac)) / 2,
              top: (radarSize * (1 - frac)) / 2,
            }}
          />
        ))}

        {/* Cardinal direction lines */}
        <div className="absolute w-full h-0.5 bg-green-300/30" style={{ top: '50%' }} />
        <div className="absolute h-full w-0.5 bg-green-300/30" style={{ left: '50%' }} />

        {/* Compass markings */}
        {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
          <div
            key={angle}
            className={`absolute w-0.5 bg-green-300/60 ${isTouch ? 'h-2' : 'h-4'}`}
            style={{
              top: 8,
              left: '50%',
              transformOrigin: `50% ${radius - 8}px`,
              transform: `translateX(-50%) rotate(${angle}deg)`,
            }}
          />
        ))}

        {/* Compass labels: outside the ring on desktop, tucked inside on phones */}
        {(['N', 'S', 'W', 'E'] as const).map((label) => {
          const pos: React.CSSProperties = isTouch
            ? {
                N: { top: 10, left: '50%', transform: 'translateX(-50%)' },
                S: { bottom: 10, left: '50%', transform: 'translateX(-50%)' },
                W: { left: 10, top: '50%', transform: 'translateY(-50%)' },
                E: { right: 10, top: '50%', transform: 'translateY(-50%)' },
              }[label]
            : {
                N: { top: -25, left: '50%', transform: 'translateX(-50%)' },
                S: { bottom: -25, left: '50%', transform: 'translateX(-50%)' },
                W: { left: -25, top: '50%', transform: 'translateY(-50%)' },
                E: { right: -25, top: '50%', transform: 'translateY(-50%)' },
              }[label];
          return (
            <div
              key={label}
              className={`absolute text-green-300 font-bold font-mono ${isTouch ? 'text-[8px] leading-none' : 'text-sm'}`}
              style={pos}
            >
              {label}
            </div>
          );
        })}

        {/* My player (center dot) */}
        <div
          className=""
          style={{
            left: radius - 8,
            top: radius - 8,
          }}
        />

        {/* Other players */}
        {radarPlayers.map(({ playerId, x, y, distance, alpha }) => {
          // Big and bright up close, small but still easy to see far away.
          const near = closeness(distance);
          const king = playerId === kingId;
          const teammate = sameTeam(myTeam, roster.find((p) => p.socketId === playerId)?.team);
          const size = isTouch ? 3.5 + 3 * near : 5 + 6 * near;
          const glow = isTouch ? 4 + 4 * near : 7 + 9 * near;
          return (
            <div
              key={playerId}
              className={`absolute rounded-full border before:absolute before:inset-0 before:rounded-full before:animate-ping ${
                king
                  ? 'z-10 bg-amber-400 border-amber-200 before:bg-amber-400'
                  : teammate
                    ? 'bg-green-400 border-green-200 before:bg-green-400'
                    : 'bg-red-500 border-red-300 before:bg-red-500'
              }`}
              style={{
                width: size,
                height: size,
                // Centred on the spot. The ring's border is inside the radar's own box.
                left: radius - 2 + x - size / 2,
                top: radius - 2 + y - size / 2,
                opacity: alpha * (0.85 + 0.15 * near),
                boxShadow: `0 0 ${glow}px ${glow / 3}px ${king ? 'rgba(251,191,36,0.9)' : teammate ? 'rgba(74,222,128,0.8)' : 'rgba(255,0,0,0.8)'}`,
              }}
            />
          );
        })}

        {/* Range indicator */}
        {!isTouch && (
          <div
            className="absolute bottom-2 left-2 text-green-300 text-xs font-mono bg-black/70 px-2 py-1 rounded"
          >
            {maxWorldDistance}m
          </div>
        )}

        {/* CSS for animations */}
        <style>
          {`
            @keyframes pulse-green {
              0% { transform: scale(1); opacity: 1; box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.7); }
              50% { transform: scale(1.1); opacity: 0.8; }
              70% { box-shadow: 0 0 0 8px rgba(34, 197, 94, 0); }
              100% { transform: scale(1); opacity: 1; box-shadow: 0 0 0 0 rgba(34, 197, 94, 0); }
            }
            @keyframes fade-out {
              0% { opacity: 1; transform: scale(1); }
              100% { opacity: 0; transform: scale(1.3); }
            }
            @keyframes radar-sweep {
              0% { transform: rotate(0deg); }
              100% { transform: rotate(360deg); }
            }
            .animate-pulse-green {
              animation: pulse-green 2s ease-in-out infinite;
            }
            .animate-fade-out {
              animation: fade-out 2s linear forwards;
            }
            .animate-radar-sweep {
              animation: radar-sweep 4s linear infinite;
            }
          `}
        </style>
      </div>
    </div>
  );
};

export default RadarUI;