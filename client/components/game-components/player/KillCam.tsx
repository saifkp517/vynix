import React, { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Matrix4, Object3D, Quaternion, Raycaster, Vector3 } from 'three';

import { castShotRay } from '@/lib/shotRay';
import { terrainHeight } from '../../../../shared/terrain';

interface KillCamProps {
    isPlayerDead: React.RefObject<boolean>;
    killerIdRef: React.RefObject<string | null>;
    playerDataRef: React.RefObject<{ [playerId: string]: { position: Vector3; velocity: Vector3; cameraDirection: Vector3 } }>;
    controlsRef: React.RefObject<any>;
    obstacles: (Object3D | null)[];
}

/** The camera looks at, and hangs from, a point this far above the killer. */
const PIVOT_HEIGHT = 1.2;
const DISTANCE = 8;
/** How steeply the camera looks down, as rise over run. */
const RISE = 0.4;
/** Never closer than this, however tight the spot. */
const MIN_DISTANCE = 1.5;
/** With less room than this, look for a better side. */
const CRAMPED = 4;
/** Space kept between the camera and what is behind it. */
const MARGIN = 0.5;
/** Rates per second: higher follows more tightly. */
const FOLLOW = 9;
const TURN = 3;
const BACK_OFF = 2.5;
/** Seconds between looks for a better side. */
const SEARCH_EVERY = 0.4;
/** Seconds to glide from where we died; farther than MAX_GLIDE, or with something in between, it cuts. */
const GLIDE = 0.7;
const MAX_GLIDE = 45;
/** The killer moved this far at once: respawned or teleported. */
const JUMP = 15;

const UP = new Vector3(0, 1, 0);
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

const raycaster = new Raycaster();
const matrix = new Matrix4();
const goalRotation = new Quaternion();
const direction = new Vector3();
const ideal = new Vector3();

/** From the pivot out to the camera, for a camera on this side. */
function boom(yaw: number) {
    return direction.set(Math.sin(yaw), RISE, Math.cos(yaw)).normalize();
}

/** How far out the camera can sit on this side before something is in the way. */
function roomAt(pivot: Vector3, yaw: number, obstacles: (Object3D | null)[]) {
    const hit = castShotRay(raycaster, pivot, boom(yaw), obstacles, DISTANCE + MARGIN);
    return hit ? Math.max(hit.distance - MARGIN, MIN_DISTANCE) : DISTANCE;
}

/** The nearest side with enough room, or else the roomiest. */
function bestSide(pivot: Vector3, yaw: number, obstacles: (Object3D | null)[]) {
    let best = yaw;
    let most = roomAt(pivot, yaw, obstacles);
    for (let step = 1; step <= 6; step++) {
        for (const sign of [1, -1]) {
            const side = yaw + (sign * step * Math.PI) / 6;
            const room = roomAt(pivot, side, obstacles);
            if (room >= DISTANCE * 0.8) return side;
            if (room > most + 0.5) [best, most] = [side, room];
        }
    }
    return best;
}

interface Shot {
    pivot: Vector3;
    yaw: number;
    goalYaw: number;
    distance: number;
    searchIn: number;
    age: number;
    glide: boolean;
    from: Vector3;
    fromRotation: Quaternion;
}

// While the local player is dead, takes over the main camera and follows whoever
// killed them. It stays on one side of the killer whatever they aim at, comes
// closer rather than going into a wall, and glides over from where we died.
// Player.tsx's own useFrame bails out while dead, so nothing else moves the camera.
const KillCam: React.FC<KillCamProps> = ({ isPlayerDead, killerIdRef, playerDataRef, controlsRef, obstacles }) => {
    const { camera } = useThree();
    const shot = useRef<Shot | null>(null);
    const wasDead = useRef(false);

    useFrame((_, delta) => {
        if (!isPlayerDead.current) {
            // Respawned: PointerLockControls gets the rotation back.
            if (wasDead.current && controlsRef.current) controlsRef.current.enabled = true;
            wasDead.current = false;
            shot.current = null;
            return;
        }

        // Or it would turn the camera on every mouse move.
        if (controlsRef.current) controlsRef.current.enabled = false;
        wasDead.current = true;

        // Unknown, dead or gone: hold the last view.
        const killer = killerIdRef.current ? playerDataRef.current[killerIdRef.current] : undefined;
        if (!killer) return;

        const dt = Math.min(delta, 0.1);
        const goal = ideal.copy(killer.position).addScaledVector(UP, PIVOT_HEIGHT);
        let s = shot.current;

        if (!s || s.pivot.distanceTo(goal) > JUMP) {
            // Start on the side we are already on, so that the view turns as little as possible.
            const yaw = bestSide(goal, Math.atan2(camera.position.x - goal.x, camera.position.z - goal.z), obstacles);
            const distance = roomAt(goal, yaw, obstacles);
            const to = goal.clone().addScaledVector(boom(yaw), distance);
            const way = to.clone().sub(camera.position);
            const length = way.length();
            s = shot.current = {
                pivot: goal.clone(),
                yaw,
                goalYaw: yaw,
                distance,
                searchIn: SEARCH_EVERY,
                age: 0,
                glide: !s && length > 0.01 && length < MAX_GLIDE && !castShotRay(raycaster, camera.position, way.normalize(), obstacles, length),
                from: camera.position.clone(),
                fromRotation: camera.quaternion.clone(),
            };
        }

        // Positions arrive in steps, so the pivot trails them smoothly.
        s.pivot.lerp(goal, ease(FOLLOW, dt));

        s.searchIn -= dt;
        if (s.searchIn <= 0) {
            s.searchIn = SEARCH_EVERY;
            if (roomAt(s.pivot, s.goalYaw, obstacles) < CRAMPED) s.goalYaw = bestSide(s.pivot, s.goalYaw, obstacles);
        }
        s.yaw += wrap(s.goalYaw - s.yaw) * ease(TURN, dt);

        // In at once, before a wall is crossed; back out gently.
        const room = roomAt(s.pivot, s.yaw, obstacles);
        s.distance = room < s.distance ? room : s.distance + (room - s.distance) * ease(BACK_OFF, dt);

        const position = ideal.copy(s.pivot).addScaledVector(boom(s.yaw), s.distance);
        position.y = Math.max(position.y, terrainHeight(position.x, position.z) + MARGIN);

        s.age += dt;
        const t = s.glide ? Math.min(1, s.age / GLIDE) : 1;
        const along = t * t * (3 - 2 * t);
        camera.position.lerpVectors(s.from, position, along);
        goalRotation.setFromRotationMatrix(matrix.lookAt(camera.position, s.pivot, UP));
        camera.quaternion.slerpQuaternions(s.fromRotation, goalRotation, along);
    });

    return null;
};

export default KillCam;
