// Local player. Outbound socket messages go through lib/arenaEmit.ts.

import React, { useRef, useState, useEffect, RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber'
import { emitPositionAndCamera, emitPlayerWalking, emitPlayerStopped, emitSetShield, emitSlam, emitStomp } from '@/lib/arenaEmit';
import { getLoopingSound, playSound } from '@/lib/sound';
import { aimShield, ShieldArc } from '../shield/ShieldArc';
import { RuneAura } from '../levels/RuneAura';
import { KingCrown } from '../status/KingCrown';
import { SpawnBubble } from '../status/SpawnBubble';
import { PotionAura } from '../potions/PotionAura';
import { potionSpeedMultiplier } from '@/lib/potions';
import { Vector3, Mesh, Group, Raycaster, AudioListener, SphereGeometry } from 'three';
import { collectContacts, ellipsoidTopHeightAt, findBoxSupport } from './checkCollision';
import { castShotRay } from '@/lib/shotRay';
import { castFireball } from './castFireball';
import { canAfford, myOrbLevel, signalNoMana, spendMana } from '@/lib/mana';
import { levelOf } from '@/lib/levels';
import { isSlamReady, queueLanding, queueStomp, startSlamCooldown } from '@/lib/stomps';
import { CAST_KICK, glintBall, HIT_KNOCK, knockBall, landingSink, MIN_LANDING_SPEED, PlayerBall, rollBall } from './PlayerBall';
import { WizardOrb } from './WizardOrb';
import {
    castCooldownRemaining,
    isCastReady, isCooldownOver,
    sampleCameraShake,
    setLocalPlayerPosition,
    takeKnockback,
} from '@/lib/fireballs';
import { addCameraKick, sampleCameraKick } from '@/lib/cameraKick';
import { startHitStop } from '@/lib/hitStop';
import { FIREBALL_MANA_COST } from '../../../../shared/mana';
import { STOMP_LEVEL_RADIUS, STOMP_MANA_COST, STOMP_RADIUS } from '../../../../shared/stomp';
import { distancePower } from '../../../../shared/distancePower';
import { climbStep } from '../../../../shared/terrain';

//hooks
import { useAudioListener } from '@/hooks/useAudioListener';
import { usePlayerInput } from '@/hooks/usePlayerInput';
import { useRoomStore } from '@/hooks/useRoomStore';
import { takeTeleport } from '@/lib/teleport';
import { useGameInfoStore } from '@/hooks/useGameInfoStore';
import { usePlayerStore } from '@/hooks/usePlayerStore';

import { PLAYER_RADIUS } from '@/types/types';
import {
    consumeJump,
    consumeFirePress,
    consumeSlamPress,
    isFiring,
    isSlamHeld,
    consumeLook,
    getLookSource,
    getMove,
    isTouchMoving,
    isInputEnabled,
    isShielding,
    setInputDead,
} from '@/lib/input';
import { MAX_PITCH, aimAssistBegin, aimAssistEnd, aimAssistReset } from '@/lib/aimAssist';

// Horizontal move speed is scaled by this while the shield is up (jump is not).
const SHIELD_MOVE_SPEED_MULTIPLIER = 0.5;
// Our position goes to the server at most this often, whatever the frame rate:
// it passes every one on to each player nearby. Others glide in between (Opponent.tsx).
const POSITION_SEND_MS = 50;
// Movement is simulated in steps no longer than this (see the movement useFrame).
const MAX_STEP = 1 / 30;
const MAX_SUBSTEPS = 8;
// Run speed per input. The base SPRINT_SPEED is 30.
const KEYBOARD_SPEED_MULTIPLIER = 0.8; // 24
const JOYSTICK_SPEED_MULTIPLIER = 1.2; // 36

// Fireball knockback. The push is its own velocity, added to the walking
// velocity, so steering cannot cancel it; it just bleeds off under drag.
// For KNOCKBACK_CONTROL_S after a hit the player also steers at only
// KNOCKBACK_CONTROL of normal strength, so the push visibly carries.
const KNOCKBACK_DRAG_GROUND = 2.6; // per second (a 25 u/s blast carries ~9 units)
const KNOCKBACK_DRAG_AIR = 1.1;
const KNOCKBACK_CONTROL_S = 0.4;
const KNOCKBACK_CONTROL = 0.25;
// The orb hovers this far to the right of, and below, the player's eye-level position.
const ORB_SIDE_OFFSET = 1.9;
const ORB_DROP = 0.5;

// The slam. From the ground: a short hop, then down. In the air: hang on
// the spot while the slam is held (SLAM_HANG_MAX_S at most), then straight down. The
// stomp happens on landing, and the drop multiplies its damage.
const SLAM_HOP_SPEED = 18;
const SLAM_HOP_S = 0.18;
const SLAM_HANG_MIN_S = 0.2; // so a quick tap still hangs for a beat
const SLAM_HANG_MAX_S = 1.2;
const SLAM_FALL_SPEED = 65;


interface PlayerProps {
    obstacles: any;
    handlePlayerCenterUpdate: (center: Vector3, cameraDirection: Vector3) => void;
    playerCenterRef: RefObject<Vector3>;
    pingRef: RefObject<number>;
    getGroundHeight: (x: number, z: number) => number;
    controlsRef: RefObject<any>;
    playerDeadRef: RefObject<boolean>;
    listenerRef: RefObject<AudioListener | null>;
}


const Player: React.FC<PlayerProps> = ({
    obstacles,
    handlePlayerCenterUpdate,
    playerCenterRef,
    playerDeadRef, controlsRef,
    getGroundHeight,
    listenerRef
}) => {

    const userId = usePlayerStore((s) => s.playerId);
    // Mid-slam: what it's doing, for how long (s), and the height it started from. Null otherwise.
    const slam = useRef<{ phase: 'hop' | 'hang' | 'fall'; time: number; fromY: number } | null>(null);

    const { camera } = useThree();
    const shieldUp = useGameInfoStore((s) => s.shieldUp);
    const blockSeq = useGameInfoStore((s) => s.blockSeq);
    const shieldGroupRef = useRef<Group>(null);
    const shieldAim = useRef(new Vector3());
    const moveInput = useRef({ x: 0, y: 0 });
    const lookInput = useRef({ dx: 0, dy: 0 });
    const assistMove = useRef({ x: 0, y: 0 });
    const collidingRef = useRef(false);
    const collisionNormalRef = useRef<Vector3 | null>(null);
    const collisionObjectRef = useRef<Mesh | null>(null);
    const jumpRequested = useRef(false);
    const playerRef = useRef<Mesh>(null);
    const boomRaycaster = useRef(new Raycaster());
    const isJumpingRef = useRef(false);
    // The ball body (rolls as it travels), the wizard's orb, and the scratch
    // vectors the frame loop reuses.
    const ballRef = useRef<Mesh>(null);
    const orbRef = useRef<Group>(null);
    const castThisHold = useRef(false);
    const orbWorld = useRef(new Vector3());
    const knockVelocity = useRef(new Vector3());
    const knockbackUntil = useRef(0);
    const knockImpulse = useRef({ x: 0, y: 0, z: 0 });
    const lastShake = useRef(new Vector3());
    const shakeOffset = useRef({ x: 0, y: 0, z: 0 });
    const lastKick = useRef(new Vector3());
    const lastHitSeq = useRef(useGameInfoStore.getState().hitSeq);
    const frameStartPos = useRef(new Vector3());
    const lastCameraPivot = useRef<Vector3 | null>(null);
    // True while the player is resting on top of an obstacle (a tree canopy, a
    // box) as opposed to terrain. Set during collision resolution, consumed by
    // the next frame's `onGround` test so gravity/jump treat an obstacle top as
    // real standable ground.
    const groundedOnObstacleRef = useRef(false);
    // Narrower than groundedOnObstacleRef: true only when the support is a
    // canopy dome, so jumping off one gets the CANOPY_JUMP_MULTIPLIER boost
    // while terrain keeps the plain jumpStrength.
    const groundedOnCanopyRef = useRef(false);
    const lastUpdateTime = useRef(0);
    const wasWalkingRef = useRef(false);

    // Camera-only smoothed head position. The player's actual Y snaps to
    // getGroundHeight's noise every frame (needed for correct footing), but
    // following that raw value with the camera turns terrain noise into
    // visible high-frequency jitter. Low-pass filtering just the camera's
    // read of head position removes the jiggle without touching movement/
    // collision, which still use the true playerPosition.
    const smoothedHeadPosition = useRef<Vector3 | null>(null);

    // NEW: Rebound system refs
    const reboundVelocity = useRef<Vector3>(new Vector3());
    const inputBlockedUntil = useRef<number>(0);
    const lastCollisionTime = useRef<number>(0);

    const rand = () => Math.random() * 100 + 100;

    const spawnPoint = useRoomStore.getState().spawnPoint;

    const playerPosition = useRef<Vector3>(
        spawnPoint ? new Vector3(spawnPoint.x, spawnPoint.y, spawnPoint.z) : new Vector3(0, 0, 0)
    );
    const playerVelocity = useRef<Vector3>(new Vector3());
    const playerSpeed = useRef(10);
    const playerHeight = 3;
    const gravity = -9.8 * 4;
    // Jump apex = jumpStrength^2 / (2 * |gravity|) ~= 8 units (about 8.2 with
    // per-frame integration; ~11.5 off a canopy). The terraces' 14-unit cliffs
    // (shared/terrain.ts) are sized so neither can be jumped.
    const jumpStrength = 25;
    // Jumping off a canopy launches you this much harder than off terrain,
    // so canopy-to-canopy hops are reachable without raising the base jump.
    const CANOPY_JUMP_MULTIPLIER = 1.2;

    const horizontalVelocity = useRef<Vector3>(new Vector3(0, 0, 0));

    // Movement constants
    const SPRINT_SPEED = 30;
    // Reach full speed in ~0.2s. It was 20 (1.5s to full speed), which made
    // starts and every joystick steer feel like the player was dragging.
    const ACCELERATION = 160;
    const DECELERATION = 70;
    const DIRECTION_CHANGE_DECELERATION = 120;

    // NEW: Rebound constants
    const REBOUND_STRENGTH = 30; // Initial bounce-back force
    const REBOUND_DECAY = 0.90; // How quickly rebound loses strength (higher = slower decay)
    const INPUT_BLOCK_DURATION = 0.4; // Seconds to block input after collision
    const COLLISION_COOLDOWN = 0.15; // Minimum time between collision rebounds

    // Collision constants
    // Radius of the player's collision capsule. Deliberately distinct from the
    // shared PLAYER_RADIUS (the hitbox/visual radius that shot detection and
    // opponent rendering use) — a slightly fatter capsule keeps the player from
    // visually clipping into geometry. Do not merge the two names: a local
    // `PLAYER_RADIUS` here silently shadows the import for the whole component.
    const PLAYER_COLLISION_RADIUS = 1.2;
    // How "up" a contact normal must be to count as standing on a surface
    // rather than sliding along a wall.
    const GROUND_NORMAL_THRESHOLD = 0.5;
    // Resolving one contact can push the player into another — two overlapping
    // canopies, or a trunk and a canopy, 2 passes wasn't always enough to
    // settle a 3-way overlap: pass N's push into contact A partially
    // re-created contact B, leaving a residual each round that never fully
    // cleared.
    const COLLISION_PASSES = 5;
    // Trunks only rebound on a genuine head-on run into them. Grazing contact
    // slides instead, so brushing past a tree never takes control away.
    const TRUNK_REBOUND_MIN_SPEED = 4;

    const keysPressedRef = useRef<{ [key: string]: boolean }>({
        KeyW: false,
        KeyA: false,
        KeyS: false,
        KeyD: false,
    });

    useAudioListener(camera, listenerRef);

    const handlePositionAndCameraChange = React.useCallback((pos: Vector3, velocity: Vector3, cameraDirection: Vector3) => {
        // Steering, that is, not falling or being pushed: it starts the end of the spawn shield.
        emitPositionAndCamera(pos, velocity, cameraDirection, direction.current.lengthSq() > 0);
    }, []);

    const direction = useRef<Vector3>(new Vector3());

    // Keyboard + mouse -> lib/input.ts (the touch overlay writes there too).
    usePlayerInput();

    const cameraAngles = useRef({ horizontal: 0, vertical: 0 });

    //respawn logic
    useEffect(() => {
        let lastState = playerDeadRef.current;

        const interval = setInterval(() => {
            if (lastState && !playerDeadRef.current) {
                // The server chose the place ('playerRespawned').
                const { x, y, z } = useRoomStore.getState().spawnPoint;
                const spawnPos = new Vector3(x, y, z);
                playerPosition.current.copy(spawnPos);
                if (playerRef.current) playerRef.current.position.copy(spawnPos);
                playerVelocity.current.set(0, 0, 0);
            }

            lastState = playerDeadRef.current;
        }, 100);

        return () => clearInterval(interval);
    }, []);

    //walk sound initialization
    useEffect(() => {
        const walkSound = getLoopingSound('walk');
        return () => {
            walkSound.stop();
        };
    }, []);

    // Move player based on keyboard input and check collisions
    useFrame((_, frameDelta) => {
        const delta = frameDelta; // movement below runs in smaller steps

        // Last frame's kick was only for show: aim and movement never see it.
        camera.position.sub(lastKick.current);
        lastKick.current.set(0, 0, 0);

        setInputDead(playerDeadRef.current);

        const teleport = takeTeleport();
        if (teleport) {
            playerPosition.current.set(teleport.x, teleport.y, teleport.z);
            if (teleport.yaw !== undefined) cameraAngles.current = { horizontal: teleport.yaw, vertical: 0 };
            for (const velocity of [playerVelocity, horizontalVelocity, knockVelocity, reboundVelocity]) velocity.current.set(0, 0, 0);
            smoothedHeadPosition.current = null;
            lastCameraPivot.current = null;
            groundedOnObstacleRef.current = false;
            jumpRequested.current = false;
            slam.current = null;
        }

        // Shield follows the held input; dying or opening settings drops
        // it. Set locally first so casting stops at once, then tell the
        // server (which broadcasts shieldChanged to everyone else).
        const wantShield = isShielding();
        if (useGameInfoStore.getState().shieldUp !== wantShield) {
            useGameInfoStore.getState().setShieldUp(wantShield);
            emitSetShield(wantShield);
        }

        if (orbRef.current) orbRef.current.visible = !playerDeadRef.current;
        // Dying or raising the shield calls off a slam.
        if (playerDeadRef.current || wantShield) slam.current = null;
        if (playerDeadRef.current) {
            knockVelocity.current.set(0, 0, 0);
            takeKnockback(knockImpulse.current); // a blast that lands on a corpse is dropped
            return;
        }

        // Fireball knockback from the server: its own velocity, plus a moment of
        // reduced steering. The vertical part goes straight into the jump velocity.
        const push = takeKnockback(knockImpulse.current);
        if (push) {
            knockVelocity.current.x += push.x;
            knockVelocity.current.z += push.z;
            playerVelocity.current.y += push.y;
            knockbackUntil.current = performance.now() / 1000 + KNOCKBACK_CONTROL_S;
        }
        frameStartPos.current.copy(playerPosition.current);
        const fallSpeed = -playerVelocity.current.y;
        const { hitSeq, lastHitRayOrigin: hitFrom } = useGameInfoStore.getState();
        if (hitSeq !== lastHitSeq.current) {
            lastHitSeq.current = hitSeq;
            const { x, y, z } = playerPosition.current;
            if (hitFrom) knockBall(ballRef.current, x - hitFrom.x, (y - 1.5 - hitFrom.y) * 0.3, z - hitFrom.z, HIT_KNOCK);
            glintBall(ballRef.current);
        }

        // Look: input is already in radians (writers apply their sensitivity).
        const look = consumeLook(lookInput.current);

        // Touch-only aim assist: friction scales the look delta before it is
        // applied, pull nudges the angles after. Desktop mouse never enters.
        const assist = getLookSource() === 'touch' && isInputEnabled();
        if (assist) {
            getMove(assistMove.current);
            const steering = look.dx !== 0 || look.dy !== 0 || assistMove.current.x !== 0 || assistMove.current.y !== 0;
            aimAssistBegin(cameraAngles.current, look, camera.position, obstacles, steering, performance.now());
        } else {
            aimAssistReset();
        }

        cameraAngles.current.horizontal -= look.dx;
        cameraAngles.current.vertical = Math.max(
            -MAX_PITCH,
            Math.min(MAX_PITCH, cameraAngles.current.vertical + look.dy),
        );

        if (assist) aimAssistEnd(cameraAngles.current, delta, performance.now());

        if (consumeJump()) jumpRequested.current = true;

        // Split long frames into equal steps no longer than MAX_STEP, so a
        // phone at low fps moves at full speed and never covers more than
        // ~1.2 units per step (thinner than a wall plus the capsule radius).
        // Past MAX_SUBSTEPS (under ~4 fps) the game slows instead.
        const steps = Math.min(MAX_SUBSTEPS, Math.max(1, Math.ceil(frameDelta / MAX_STEP)));
        const stepDelta = Math.min(frameDelta / steps, MAX_STEP);
        let onGround = false;
        let slamPower: number | null = null; // set when a slam lands this frame
        let horizontalMove = new Vector3();
        for (let step = 0; step < steps; step++) {
            const delta = stepDelta;
            const currentTime = performance.now() / 1000; // Convert to seconds

            // Get ground height for the player
            const groundY = getGroundHeight(playerPosition.current.x, playerPosition.current.z);

            // Standing on an obstacle (a canopy dome, a box top) counts as
            // grounded too — otherwise a player on top of one is permanently
            // "airborne", so gravity keeps pulling them into it every frame and
            // jumping doesn't work. Set by the contact-resolution pass below (any
            // obstacle with an upward-facing normal) and the box-top support probe,
            // never by a horizontal-only height scan, which would teleport a player
            // walking under a raised surface straight up onto it.
            onGround =
                playerPosition.current.y <= groundY + playerHeight + 1 ||
                groundedOnObstacleRef.current;

            // NEW: Check if input is blocked
            const isInputBlocked = currentTime < inputBlockedUntil.current;

            // Calculate movement direction based on camera orientation
            // Only apply input if not blocked
            if (!isInputBlocked) {
                // Analog input (length <= 1): y is forward, z points backward.
                const move = getMove(moveInput.current);
                direction.current.z = -move.y;
                direction.current.x = move.x;
            } else {
                // Input is blocked - zero out direction
                direction.current.set(0, 0, 0);
            }

            // Get movement direction from camera horizontal angle
            const forwardDirection = new Vector3(
                Math.sin(cameraAngles.current.horizontal),
                0,
                Math.cos(cameraAngles.current.horizontal)
            );
            const rightDirection = new Vector3(
                Math.cos(cameraAngles.current.horizontal),
                0,
                -Math.sin(cameraAngles.current.horizontal)
            );

            // Calculate movement vector
            const moveVector = new Vector3();
            moveVector.addScaledVector(forwardDirection, direction.current.z);
            moveVector.addScaledVector(rightDirection, direction.current.x);
            moveVector.normalize();

            // Players always run; there is no sprint modifier to hold. Speed
            // scales with the analog input length (joystick), and drops while
            // the shield is up.
            // Steering is weakened for a moment after a blast (see KNOCKBACK_CONTROL).
            const control = currentTime < knockbackUntil.current ? KNOCKBACK_CONTROL : 1;
            const inputMagnitude = Math.min(1, direction.current.length());
            const targetSpeed =
                SPRINT_SPEED *
                (isTouchMoving() ? JOYSTICK_SPEED_MULTIPLIER : KEYBOARD_SPEED_MULTIPLIER) *
                inputMagnitude *
                (useGameInfoStore.getState().shieldUp ? SHIELD_MOVE_SPEED_MULTIPLIER : 1) *
                (slam.current?.phase === 'hang' ? 0 : 1) *
                potionSpeedMultiplier(userId ?? '');

            const desiredVelocity = new Vector3();
            if (moveVector.length() > 0 && !isInputBlocked) {
                moveVector.normalize();
                desiredVelocity.copy(moveVector).multiplyScalar(targetSpeed);
            }

            const currentSpeed = horizontalVelocity.current.length();

            if (desiredVelocity.length() > 0 && !isInputBlocked) {
                if (currentSpeed > 0) {
                    const currentDirection = horizontalVelocity.current.clone().normalize();
                    const desiredDirection = desiredVelocity.clone().normalize();
                    const dot = currentDirection.dot(desiredDirection);

                    if (dot < 0.2) {
                        const decelerationRate = DIRECTION_CHANGE_DECELERATION * delta * control;
                        horizontalVelocity.current.multiplyScalar(Math.max(0, 1 - decelerationRate));
                    }
                }

                const velocityDiff = desiredVelocity.clone().sub(horizontalVelocity.current);
                const accelerationAmount = ACCELERATION * delta * control;

                if (velocityDiff.length() > accelerationAmount) {
                    velocityDiff.normalize().multiplyScalar(accelerationAmount);
                }

                horizontalVelocity.current.add(velocityDiff);
            } else {
                const decelerationRate = DECELERATION * delta * control;
                horizontalVelocity.current.multiplyScalar(Math.max(0, 1 - decelerationRate));
            }

            // Knockback decays under its own drag, whatever the player does.
            knockVelocity.current.multiplyScalar(
                Math.exp(-(onGround ? KNOCKBACK_DRAG_GROUND : KNOCKBACK_DRAG_AIR) * delta),
            );
            if (knockVelocity.current.lengthSq() < 0.04) knockVelocity.current.set(0, 0, 0);

            // NEW: Apply rebound velocity
            const totalVelocity = horizontalVelocity.current
                .clone()
                .add(reboundVelocity.current)
                .add(knockVelocity.current);

            // Apply horizontal movement, subject to the climb limit: ground that
            // would rise more than ~50 degrees (a cliff) above the player's feet
            // is refused, and the move slides along the cliff instead. Stepping
            // DOWN is always allowed, so walking off a ledge is a fall. The check
            // is per movement step, which is why the substeps above matter: a
            // step is ~1 unit, far thinner than any cliff.
            const feetY = Math.max(playerPosition.current.y - playerHeight, groundY);
            const climb = climbStep(
                feetY,
                playerPosition.current.x,
                playerPosition.current.z,
                totalVelocity.x * delta,
                totalVelocity.z * delta,
            );
            playerPosition.current.x += climb.dx;
            playerPosition.current.z += climb.dz;
            if (climb.blocked) {
                // Drop the velocity component that points up the cliff, so
                // holding forward against it slides rather than accumulating.
                const into = horizontalVelocity.current.x * climb.nx + horizontalVelocity.current.z * climb.nz;
                if (into > 0) {
                    horizontalVelocity.current.x -= climb.nx * into;
                    horizontalVelocity.current.z -= climb.nz * into;
                }
                // A cliff stops a blast's push too.
                const pushInto = knockVelocity.current.x * climb.nx + knockVelocity.current.z * climb.nz;
                if (pushInto > 0) {
                    knockVelocity.current.x -= climb.nx * pushInto;
                    knockVelocity.current.z -= climb.nz * pushInto;
                }
            }

            // NEW: Decay rebound velocity
            reboundVelocity.current.multiplyScalar(REBOUND_DECAY);

            // Stop rebound when it's negligible
            if (reboundVelocity.current.length() < 0.1) {
                reboundVelocity.current.set(0, 0, 0);
            }

            horizontalMove = moveVector.multiplyScalar(playerSpeed.current * delta);

            // Handle gravity and jumping
            if (!onGround) {
                playerVelocity.current.y += gravity * delta;
            } else if (jumpRequested.current && slam.current === null) {
                playerVelocity.current.y = groundedOnCanopyRef.current
                    ? jumpStrength * CANOPY_JUMP_MULTIPLIER
                    : jumpStrength;
                isJumpingRef.current = true;
                jumpRequested.current = false;
            }

            if (slam.current !== null) {
                const s = slam.current;
                s.time += delta;
                if (
                    (s.phase === 'hop' && s.time >= SLAM_HOP_S) ||
                    (s.phase === 'hang' && (s.time >= SLAM_HANG_MAX_S || (s.time >= SLAM_HANG_MIN_S && !isSlamHeld())))
                ) s.phase = 'fall';
                if (s.phase === 'hang') playerVelocity.current.y = 0;
                else if (s.phase === 'fall') playerVelocity.current.y = -SLAM_FALL_SPEED;
            }

            // Apply vertical movement
            playerPosition.current.y += playerVelocity.current.y * delta;

            // Terrain ground collision, against the ground under the NEW x/z (the
            // move above may have climbed a ramp). Standing on an elevated
            // obstacle (a canopy) is handled below by the generic contact
            // resolution pass instead — it positionally separates the player
            // from the exact surface it's touching (see the onGround comment).
            const groundNow = getGroundHeight(playerPosition.current.x, playerPosition.current.z);
            if (playerPosition.current.y < groundNow + playerHeight) {
                isJumpingRef.current = false;
                playerPosition.current.y = groundNow + playerHeight;
                playerVelocity.current.y = 0;
            }

            // ---- Obstacle collision: depth-based, multi-contact resolution ----
            // Each overlapping obstacle is separated from by its exact penetration
            // depth along the true surface normal. The old resolver had neither —
            // it restored the previous position or applied a fixed nudge, which
            // can't guarantee separation once the player is already inside a
            // volume, and it only ever handled one obstacle, so a player touching
            // both chunks of a rock was pushed out of one and into the other
            // forever.
            let supportedByObstacle = false;
            let trunkRebound: Vector3 | null = null;
            // Canopy domes the player is genuinely resting on this step, collected
            // across every pass: used below to place the player with the exact
            // analytic dome height instead of wherever the depth-based push
            // landed (which is what made canopy walking feel rough next to the
            // terrain's smooth analytic height).
            const groundEllipsoids = new Set<Mesh>();
            for (let pass = 0; pass < COLLISION_PASSES; pass++) {
                const contacts = collectContacts(
                    playerPosition.current,
                    obstacles,
                    PLAYER_COLLISION_RADIUS,
                    playerHeight,
                );

                if (pass === 0) {
                    collidingRef.current = contacts.length > 0;
                    collisionNormalRef.current = contacts.length ? contacts[0].normal : null;
                    collisionObjectRef.current = contacts.length ? contacts[0].object : null;
                }

                if (contacts.length === 0) break;

                for (const contact of contacts) {
                    const { normal, depth, object } = contact;

                    playerPosition.current.addScaledVector(normal, depth);

                    if (normal.y > GROUND_NORMAL_THRESHOLD) {
                        // Resting on top of it. Separation above already placed the
                        // player on the surface, so all that's left is to stop the
                        // downward velocity and report grounded.
                        //
                        // Crucially, horizontal velocity is left completely alone
                        // here. A domed rock top has a normal that tilts downhill,
                        // so walking *up* the slope registers as moving "into" the
                        // surface — cancelling that (as the wall case below does)
                        // pinned the player in place on top of a rock, movable only
                        // by jumping clear of the contact. Walkable ground must
                        // never brake horizontal movement; the per-frame positional
                        // push-out is what keeps the player on the surface.
                        supportedByObstacle = true;
                        if (playerVelocity.current.y < 0) playerVelocity.current.y = 0;
                        if (object.geometry instanceof SphereGeometry) groundEllipsoids.add(object);
                    } else {
                        if (normal.y < -GROUND_NORMAL_THRESHOLD) {
                            // Clipped the underside — stop rising.
                            if (playerVelocity.current.y > 0) playerVelocity.current.y = 0;
                        }

                        // Wall-like contact: cancel only the velocity going *into*
                        // the surface, leaving the tangential component intact, so
                        // the player slides along a rock face instead of being
                        // stopped dead or bounced off.
                        const horizontalNormal = new Vector3(normal.x, 0, normal.z);
                        if (horizontalNormal.lengthSq() > 1e-6) {
                            horizontalNormal.normalize();
                            const into = horizontalVelocity.current.dot(horizontalNormal);
                            // Same for the push: a wall or trunk takes the part driving into it.
                            const pushInto = knockVelocity.current.dot(horizontalNormal);
                            if (pushInto < 0) knockVelocity.current.addScaledVector(horizontalNormal, -pushInto);
                            if (into < 0) {
                                horizontalVelocity.current.addScaledVector(horizontalNormal, -into);

                                // Trunks keep their hard rebound, but only for a real
                                // head-on run into one — grazing contact now slides.
                                if (object.name === 'tree' && into < -TRUNK_REBOUND_MIN_SPEED) {
                                    trunkRebound = horizontalNormal.clone();
                                }
                            }
                        }
                    }
                }
            }

            // Smooth exact placement on whichever dome the player is resting on
            // (highest surface wins if two canopies overlap, so footing never
            // flickers between two heights frame to frame) — the same kind of
            // single analytic height lookup the terrain uses, just for a dome.
            let bestCanopySurfaceY: number | null = null;
            for (const ellipsoid of groundEllipsoids) {
                const surfaceY = ellipsoidTopHeightAt(playerPosition.current.x, playerPosition.current.z, ellipsoid);
                if (surfaceY !== null && (bestCanopySurfaceY === null || surfaceY > bestCanopySurfaceY)) {
                    bestCanopySurfaceY = surfaceY;
                }
            }
            if (bestCanopySurfaceY !== null) {
                playerPosition.current.y = bestCanopySurfaceY + playerHeight;
                if (playerVelocity.current.y < 0) playerVelocity.current.y = 0;
            }

            // Resting on a box top without sinking into it (standing still, walking
            // along it) produces no contact, so probe for support directly. This keeps
            // the player grounded and level on crate/wall/deck tops frame to frame.
            if (!supportedByObstacle && playerVelocity.current.y <= 0) {
                const supportTop = findBoxSupport(playerPosition.current, playerHeight, obstacles);
                if (supportTop !== null) {
                    playerPosition.current.y = supportTop + playerHeight;
                    playerVelocity.current.y = 0;
                    supportedByObstacle = true;
                }
            }

            // Whatever stopped the fall (terrain, a canopy, a box) is what gets stomped.
            if (slam.current?.phase === 'fall' && playerVelocity.current.y >= 0) {
                slamPower = distancePower(slam.current.fromY - playerPosition.current.y);
                slam.current = null;
            }

            groundedOnObstacleRef.current = supportedByObstacle;
            // Non-null exactly when the player was placed on a canopy dome this
            // step, which is the "resting on a canopy" condition the jump boost wants.
            groundedOnCanopyRef.current = bestCanopySurfaceY !== null;
            if (trunkRebound) {
                const timeSinceLastCollision = currentTime - lastCollisionTime.current;
                if (timeSinceLastCollision > COLLISION_COOLDOWN) {
                    reboundVelocity.current.copy(trunkRebound).multiplyScalar(REBOUND_STRENGTH);
                    horizontalVelocity.current.set(0, 0, 0);
                    inputBlockedUntil.current = currentTime + INPUT_BLOCK_DURATION;
                    lastCollisionTime.current = currentTime;
                    playSound('hitWood', { volume: 1, rate: 0.5 });
                }
            }

        }

        if (fallSpeed > MIN_LANDING_SPEED && playerVelocity.current.y >= 0) {
            knockBall(ballRef.current, 0, -1, 0, landingSink(fallSpeed));
            if (slamPower === null) { // a slam brings its own dirt and shake
                const { x, y, z } = playerPosition.current;
                queueLanding(x, y - playerHeight, z, fallSpeed);
                addCameraKick({ x: camera.position.x, y: camera.position.y + 1, z: camera.position.z }, camera.position, Math.min(0.16, fallSpeed * 0.004));
            }
        }

        // Camera follows the position after this frame's movement.
        // playerPosition.current is already eye-level (see the ground-snap
        // above: it's clamped to groundY + playerHeight), so the camera pivot
        // reads it directly instead of adding playerHeight a second time —
        // that used to plant the pivot a full body-height above the position
        // actually sent to the server, throwing off the boom camera's aim
        // (and therefore Gun.tsx's shot ray) by the same amount.
        const playerHeadPosition = playerPosition.current.clone();

        // Smooth the head position the camera reads, independent of the
        // exact (noisy) value used for movement/collision above.
        if (!smoothedHeadPosition.current) {
            smoothedHeadPosition.current = playerHeadPosition.clone();
        }
        // Only the height is smoothed (that's where the noise is: terrain and
        // box-top snaps). Smoothing x/z too made the camera trail the player,
        // which read as laggy movement.
        const followSpeed = 15;
        const camT = 1 - Math.exp(-followSpeed * delta);
        smoothedHeadPosition.current.x = playerHeadPosition.x;
        smoothedHeadPosition.current.z = playerHeadPosition.z;
        smoothedHeadPosition.current.y += (playerHeadPosition.y - smoothedHeadPosition.current.y) * camT;
        const smoothedHead = smoothedHeadPosition.current;

        // Third-person boom camera.
        const cameraDistance = 6;
        const cameraHeight = 3;
        // Frame-rate independent; the old fixed 0.5 per frame lagged more at phone frame rates.
        const smoothingFactor = 1 - Math.exp(-30 * delta);

        const horizontalAngle = cameraAngles.current.horizontal;
        const verticalAngle = cameraAngles.current.vertical;

        // The look direction, built from the mouse angles exactly as the
        // FPS branch does. This — not the boom geometry — is what the
        // camera's forward axis must end up being, because that axis is
        // simultaneously the crosshair and the shot ray Gun.tsx reads via
        // camera.getWorldDirection().
        //
        // The previous version derived forward from `lookAt(smoothedHead)`,
        // which aimed the camera at the player's own head. That made the
        // boom's +cameraHeight elevation reappear as downward pitch: with
        // verticalAngle at 0 the offset was (sin·6, 3, cos·6), so forward
        // came out 26.6 degrees below horizontal. Every "level" shot was
        // fired into the ground a few units ahead, and screen centre was
        // the player's own body rather than anything downrange.
        const forward = new Vector3(
            -Math.sin(horizontalAngle) * Math.cos(verticalAngle),
            -Math.sin(verticalAngle),
            -Math.cos(horizontalAngle) * Math.cos(verticalAngle)
        ).normalize();

        // Pivot the boom orbits: the head, raised. Elevation lives here,
        // in the camera's *position*, so it never leaks into the aim
        // direction the way it did before. No lateral offset — the boom
        // stays centred behind the player, so the crosshair sits on the
        // same vertical line as the body and there's no side parallax
        // between where you aim and where the ray actually goes.
        const pivot = smoothedHead.clone();
        pivot.y += cameraHeight;

        const idealCameraPosition = pivot.clone().addScaledVector(forward, -cameraDistance);

        // Take last frame's shake back out before following, so it never accumulates.
        camera.position.sub(lastShake.current);
        // Carry the camera along with the player first, so only turning (and easing
        // back out after a wall) is smoothed. Smoothing the travel too left the
        // camera far behind when running forward and close when running backward,
        // which made the ball look like it rolled faster backward.
        if (lastCameraPivot.current) camera.position.add(pivot).sub(lastCameraPivot.current);
        else {
            // Just spawned: start behind the player, not on the way there from the kill cam.
            camera.position.copy(idealCameraPosition);
            lastCameraPivot.current = new Vector3();
        }
        lastCameraPivot.current.copy(pivot);
        camera.position.lerp(idealCameraPosition, smoothingFactor);

        // Pull in if the boom would put the camera inside geometry. Cast
        // from the pivot backwards along the boom, which is now just
        // -forward rather than a separate offset vector.
        const boomDirection = forward.clone().negate();

        // Canopies are skipped (you can stand on them, and the boom pulling in
        // under every leaf would be miserable); trunks and the terrain itself
        // (a cliff behind you) pull the camera in.
        const boomHit = castShotRay(boomRaycaster.current, pivot, boomDirection, obstacles, cameraDistance);
        if (boomHit && boomHit.distance < cameraDistance) {
            const safeDistance = Math.max(boomHit.distance * 0.9, 0.5);
            camera.position.copy(pivot.clone().addScaledVector(boomDirection, safeDistance));
        }

        // Look *along* the aim direction, not at the player. Keeps the
        // camera's forward axis exactly equal to `forward`, so crosshair,
        // shot ray, and where the player thinks they're pointing all agree.
        camera.lookAt(camera.position.clone().addScaledVector(forward, 100));

        // Explosion shake: a pure translation after lookAt, so the view
        // direction (and the aim) is untouched.
        const shake = sampleCameraShake(shakeOffset.current, delta);
        lastShake.current.set(shake.x, shake.y, shake.z);
        camera.position.add(lastShake.current);

        // Update player position and rotation
        if (playerRef.current) {
            playerRef.current.position.copy(playerPosition.current);
            if (horizontalMove.length() > 0.01) {
                const moveDirection = horizontalMove.clone().normalize();
                const targetRotation = Math.atan2(moveDirection.x, moveDirection.z);
                const currentRotation = playerRef.current.rotation.y;
                const rotationDiff = ((targetRotation - currentRotation + Math.PI) % (2 * Math.PI)) - Math.PI;
                playerRef.current.rotation.y += rotationDiff * 10 * delta;
            }
        }

        // Roll the ball by the ground it covered this frame (any cause: walking,
        // a blast's push). The rotation axis is horizontal and perpendicular to
        // the travel, converted into the body group's rotated frame.
        if (ballRef.current && playerRef.current) {
            const rx = playerPosition.current.x - frameStartPos.current.x;
            const rz = playerPosition.current.z - frameStartPos.current.z;
            rollBall(ballRef.current, rx, rz, playerRef.current.rotation.y);
        }

        // The orb hovers at the player's right shoulder (right of the camera
        // heading), bobbing gently; it shrinks while the spell recharges (WizardOrb
        // shrinks it further as mana runs low).
        {
            const h = cameraAngles.current.horizontal;
            const t = performance.now() / 1000;
            const side = ORB_SIDE_OFFSET + 0.12 * Math.sin(t * 2.1);
            const fwd = 0.35 * Math.sin(t * 1.3);
            orbWorld.current.set(
                playerPosition.current.x + Math.cos(h) * side - Math.sin(h) * fwd,
                playerPosition.current.y - ORB_DROP + 0.18 * Math.sin(t * 3),
                playerPosition.current.z - Math.sin(h) * side - Math.cos(h) * fwd,
            );
            if (orbRef.current) {
                orbRef.current.position.copy(orbWorld.current);
                orbRef.current.scale.setScalar(0.55 + 0.45 * (1 - castCooldownRemaining()));
            }
        }
        setLocalPlayerPosition(playerPosition.current.x, playerPosition.current.y, playerPosition.current.z);

        // Attack with the fire and slam inputs: off cooldown, shield down. Runs after the
        // camera has settled this frame, so the aim ray is the one on screen.
        const firePressed = consumeFirePress();
        const slamPressed = consumeSlamPress();
        let slamStarted = false;
        if (!useGameInfoStore.getState().shieldUp) {
            // No fireballs from the start of a slam to its landing.
            const busy = slam.current !== null || slamPower !== null;
            // A slam also counts a tap shorter than one frame.
            if ((isSlamHeld() || slamPressed) && isSlamReady() && !busy) {
                slam.current = { phase: onGround ? 'hop' : 'hang', time: 0, fromY: playerPosition.current.y };
                slamStarted = true;
                if (onGround) playerVelocity.current.y = SLAM_HOP_SPEED;
            } else if (slamPressed && !busy && !canAfford(STOMP_MANA_COST)) {
                signalNoMana();
            } else if (isFiring() && isCastReady() && !busy) {
                castFireball(camera, obstacles, orbWorld.current, userId);
                knockBall(ballRef.current, -forward.x, 0, -forward.z, CAST_KICK);
                castThisHold.current = true;
            } else if (!canAfford(FIREBALL_MANA_COST) && (firePressed || (isFiring() && castThisHold.current && isCooldownOver()))) {
                // Out of mana: once per click, and once when it runs out while holding.
                signalNoMana();
                castThisHold.current = false;
            }
        }
        if (!isFiring()) castThisHold.current = false;

        // Update player position for networking
        // The shield follows the camera's aim, up and down too, not the body's
        // move-facing rotation: the server blocks by camera direction.
        if (shieldGroupRef.current) {
            shieldGroupRef.current.position.copy(playerPosition.current);
            shieldGroupRef.current.position.y -= 1.5; // the body's centre
            aimShield(shieldGroupRef.current, camera.getWorldDirection(shieldAim.current));
        }

        const cameraDirection = new Vector3();

        camera.getWorldDirection(cameraDirection);
        handlePlayerCenterUpdate(playerPosition.current.clone(), cameraDirection.clone());

        // A slam's start and landing always send: the server measures the drop
        // and the landing from the position it has.
        const networkUpdateTime = performance.now();
        const sinceSend = networkUpdateTime - lastUpdateTime.current;
        if (sinceSend >= POSITION_SEND_MS || slamStarted || slamPower !== null) {
            handlePositionAndCameraChange(playerPosition.current.clone(), playerVelocity.current.clone(), cameraDirection);
            // Carry over what this frame ran past the mark, or the rate would
            // drop to a whole number of frames (15 a second at 60 fps).
            lastUpdateTime.current = networkUpdateTime - (sinceSend >= POSITION_SEND_MS ? sinceSend % POSITION_SEND_MS : 0);
        }

        // After the position above.
        if (slamStarted) emitSlam();
        if (slamPower !== null) {
            const { x, y, z } = playerPosition.current;
            queueStomp({
                id: userId,
                point: { x, y: y - playerHeight, z },
                radius: STOMP_RADIUS * STOMP_LEVEL_RADIUS[levelOf(userId)],
                power: slamPower,
            });
            startHitStop();
            startSlamCooldown();
            spendMana(STOMP_MANA_COST);
            emitStomp();
        }

        // The push from a blast, now that everything that aims from the camera is
        // done. It moves the picture, not the view direction, and never underground.
        sampleCameraKick(lastKick.current, delta);
        const eye = camera.position;
        const floor = getGroundHeight(eye.x + lastKick.current.x, eye.z + lastKick.current.z) + 0.3;
        if (eye.y + lastKick.current.y < floor) lastKick.current.set(0, 0, 0);
        eye.add(lastKick.current);

        //walk sound logic
        const START_WALK_THRESHOLD = 0.01;
        const STOP_WALK_THRESHOLD = 0.001;

        const velocitySq = horizontalMove.lengthSq();

        let nowWalking = wasWalkingRef.current;

        if (!wasWalkingRef.current && velocitySq > START_WALK_THRESHOLD) {
            nowWalking = true;
        } else if (wasWalkingRef.current && velocitySq < STOP_WALK_THRESHOLD) {
            nowWalking = false;
        }

        const isWalkingNow = nowWalking && onGround && !playerDeadRef.current;

        const walkSound = getLoopingSound('walk');

        if (isWalkingNow && !wasWalkingRef.current) {
            walkSound.volume(0.8);
            walkSound.rate(2);
            walkSound.play();
            emitPlayerWalking();
        } else if (!isWalkingNow && wasWalkingRef.current) {
            walkSound.stop();
            emitPlayerStopped();
        } else if (isWalkingNow && walkSound.playing()) {
            walkSound.volume(0.8);
            walkSound.rate(2);
        }

        wasWalkingRef.current = isWalkingNow;
    });

    return (
        <>
            <group ref={playerRef} position={playerPosition.current}>
                <PlayerBall ref={ballRef} y={-1.5} deadRef={playerDeadRef} />
                {/* Lives and streak level; outside the ball so they don't roll with it. */}
                <group position={[0, -1.5, 0]}>
                    <MyRuneAura playerId={userId ?? ''} />
                    <PotionAura playerId={userId ?? ''} />
                    <SpawnBubble playerId={userId ?? ''} />
                    <KingCrown playerId={userId ?? ''} />
                </group>
            </group>
            {/* The orb (world space; the frame loop places it). Fireballs launch from here. */}
            <group ref={orbRef}>
                <WizardOrb getLevel={myOrbLevel} getStreak={() => levelOf(userId ?? '')} />
            </group>
            <group ref={shieldGroupRef}>
                <ShieldArc up={shieldUp} blockSeq={blockSeq} />
            </group>
        </>
    );
};

/** Reads our health itself, so the whole player doesn't re-render as it regenerates. */
function MyRuneAura({ playerId }: { playerId: string }) {
  const health = useGameInfoStore((s) => s.health);
  return <RuneAura playerId={playerId} health={health} />;
}

export default Player;
