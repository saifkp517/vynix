import { Vector3 } from 'three';
import { Logger } from '@nestjs/common';

// PlayersService drags in the Redis module, whose ESM-only dependencies jest
// can't load. Physics only needs its type (and getAllPlayersFromRoom, stubbed
// below), so replace the module.
jest.mock('../players/players.service', () => ({ PlayersService: class PlayersService {} }));

import { PhysicsService, BoxSpec } from './physics.service';
import { PlayersService } from '../players/players.service';
import { TerrainService } from '../terrain/terrain.service';
import {
  MAX_WALK_SLOPE,
  TERRACE_STEP,
  climbStep,
  isGentleGround,
  isInsideMap,
  terrainHeight,
} from '../../../../shared/terrain';

// Keep the service's startup log lines out of the test output.
Logger.overrideLogger(false);

const noPlayers = { getAllPlayersFromRoom: async () => ({}) } as unknown as PlayersService;

const stubTerrain = (height: (x: number, z: number) => number) =>
  ({ getHeight: height }) as unknown as TerrainService;

// Flat terrain at y = 0, so the only things that can block a shot in these
// cases are the obstacles each case puts in its way.
const flatTerrain = stubTerrain(() => 0);

// A 14-unit cliff running along z at x = 0 (ground 0 for x < 0, 14 for x > 0),
// with a few units of slope so it is a cliff and not a knife edge.
const cliffTerrain = stubTerrain((x) => {
  const t = Math.min(1, Math.max(0, (x + 2) / 4));
  return TERRACE_STEP * t * t * (3 - 2 * t);
});

const fireAt = (physics: PhysicsService, origin: Vector3, target: Vector3) => {
  const dir = target.clone().sub(origin);
  const distance = dir.length();
  return physics.isPathOccluded(origin, dir.normalize(), distance);
};

describe('PhysicsService.isPathOccluded', () => {
  describe('box obstacles (generic, no data loaded by default)', () => {
    const box = (center: [number, number, number], size: [number, number, number], rotationY = 0): BoxSpec => ({
      center,
      size,
      rotationY,
    });
    const WALL_ROT = Math.PI / 6;
    const CRATE_TOP = 2;
    let physics: PhysicsService;

    beforeEach(() => {
      physics = new PhysicsService(noPlayers, flatTerrain);
    });

    it('has no boxes until some are set', () => {
      expect(fireAt(physics, new Vector3(-10, 1, 0), new Vector3(10, 1, 0))).toBe(false);
    });

    it('blocks a shot through a rotated wall (and passes beside it)', () => {
      physics.setBoxObstacles([box([0, 6.5, 0], [10, 13, 1.5], WALL_ROT), box([20, CRATE_TOP / 2, 0], [4, CRATE_TOP, 4])]);
      // The wall's face normal after its 30 degree turn is (sin, cos) of the rotation.
      const nx = Math.sin(WALL_ROT);
      const nz = Math.cos(WALL_ROT);
      expect(fireAt(physics, new Vector3(-nx * 10, 5, -nz * 10), new Vector3(nx * 10, 5, nz * 10))).toBe(true);

      // Same shot slid 12 units along the wall: clear of its 10-unit length.
      const tx = Math.cos(WALL_ROT);
      const tz = -Math.sin(WALL_ROT);
      expect(
        fireAt(
          physics,
          new Vector3(-nx * 10 + tx * 12, 5, -nz * 10 + tz * 12),
          new Vector3(nx * 10 + tx * 12, 5, nz * 10 + tz * 12),
        ),
      ).toBe(false);
    });

    it('lets a shot just over a waist-high crate pass, but blocks one just under its top', () => {
      physics.setBoxObstacles([box([20, CRATE_TOP / 2, 0], [4, CRATE_TOP, 4])]);
      expect(fireAt(physics, new Vector3(10, CRATE_TOP + 0.05, 0), new Vector3(30, CRATE_TOP + 0.05, 0))).toBe(false);
      expect(fireAt(physics, new Vector3(10, CRATE_TOP - 0.05, 0), new Vector3(30, CRATE_TOP - 0.05, 0))).toBe(true);
    });
  });

  describe('terrain', () => {
    it('blocks a shot through a cliff', () => {
      const physics = new PhysicsService(noPlayers, cliffTerrain);
      // Standing on the low ground (eye 3 up), aiming at a target on the plateau 30 units
      // away, level with the plateau top: the ray goes straight into the cliff face.
      const through = fireAt(physics, new Vector3(-20, 3, 0), new Vector3(10, 17, 0));
      expect(through).toBe(true);
      // Same shot at a target on the low ground, on the near side: nothing in the way.
      expect(fireAt(physics, new Vector3(-30, 3, 0), new Vector3(-5, 3, 0))).toBe(false);
    });

    it('lets a shot along a plateau top pass', () => {
      const physics = new PhysicsService(noPlayers, cliffTerrain);
      // Both ends on the plateau (eye 3 above its top), 60 units apart.
      expect(fireAt(physics, new Vector3(10, TERRACE_STEP + 3, 0), new Vector3(70, TERRACE_STEP + 3, 0))).toBe(false);
      // A shot from the plateau's edge down onto the low ground clears the lip
      // (from further back, a tall enough cliff really does hide the low ground).
      expect(fireAt(physics, new Vector3(4, TERRACE_STEP + 3, 0), new Vector3(-40, 3, 0))).toBe(false);
    });

    it('blocks a shot that grazes under a ridge only on the real terrain', () => {
      // Real map: a long level shot at plateau-eye height across the whole map must hit
      // some rise somewhere, and the same shot far above everything must not.
      const physics = new PhysicsService(noPlayers, new TerrainService());
      const high = fireAt(physics, new Vector3(-500, 120, 0), new Vector3(500, 120, 0));
      expect(high).toBe(false);
      let blocked = 0;
      for (let z = -400; z <= 400; z += 40) {
        const y = terrainHeight(-300, z) + 3;
        if (fireAt(physics, new Vector3(-300, y, z), new Vector3(300, y, z))) blocked++;
      }
      expect(blocked).toBeGreaterThan(0);
    });
  });

  describe('trees (from the real POS.json)', () => {
    let physics: PhysicsService;
    beforeEach(() => {
      physics = new PhysicsService(noPlayers, flatTerrain);
    });

    // First tree in POS.json; flat terrain makes its trunk span y 0..height.
    const tree = (): { x: number; z: number; trunkRadius: number; canopyY: number } => {
      const trunk = (physics as any).trunks[0];
      return { x: trunk.center.x, z: trunk.center.z, trunkRadius: trunk.radius, canopyY: trunk.topY * 0.55 };
    };

    it('lets a shot through a canopy pass', () => {
      const t = tree();
      // Canopy plate height (~25 * scale), 12 units to the side of the trunk.
      expect(t.trunkRadius).toBeLessThan(7);
      expect(fireAt(physics, new Vector3(t.x - 12, t.canopyY, t.z + 12), new Vector3(t.x + 12, t.canopyY, t.z + 12))).toBe(false);
    });

    it('blocks a shot through a trunk', () => {
      const t = tree();
      expect(fireAt(physics, new Vector3(t.x - 12, 5, t.z), new Vector3(t.x + 12, 5, t.z))).toBe(true);
    });
  });
});

describe('spawns and climbing on the real map', () => {
  const physics = new PhysicsService(noPlayers, new TerrainService());

  it('only ever spawns on gentle ground, standing on the terrain', async () => {
    for (let i = 0; i < 500; i++) {
      const p = await physics.getSpawnPosition('room');
      expect(isGentleGround(p.x, p.z, 4)).toBe(true);
      expect(p.y).toBeCloseTo(terrainHeight(p.x, p.z) + 3, 5);
    }
  });

  it('refuses to climb a cliff but lets you walk off one', () => {
    // Find a steep face: scan until the slope exceeds the walk limit.
    let found: { x: number; z: number; upX: number; upZ: number } | null = null;
    for (let x = -300; x < 300 && !found; x += 3) {
      for (let z = -300; z < 300 && !found; z += 3) {
        const gx = (terrainHeight(x + 1, z) - terrainHeight(x - 1, z)) / 2;
        const gz = (terrainHeight(x, z + 1) - terrainHeight(x, z - 1)) / 2;
        if (Math.hypot(gx, gz) > MAX_WALK_SLOPE * 2) {
          const len = Math.hypot(gx, gz);
          found = { x, z, upX: gx / len, upZ: gz / len };
        }
      }
    }
    expect(found).not.toBeNull();
    const { x, z, upX, upZ } = found!;
    const feet = terrainHeight(x, z);
    // Uphill into the cliff: refused (or slid along it, never straight up it).
    const up = { ...climbStep(feet, x, z, upX * 1.2, upZ * 1.2) };
    expect(up.blocked).toBe(true);
    expect(up.dx * upX + up.dz * upZ).toBeLessThan(1.2 * 0.5);
    // Downhill: always fine, whatever the drop.
    const down = climbStep(feet, x, z, -upX * 1.2, -upZ * 1.2);
    expect(down.blocked).toBe(false);
    expect(down.dx).toBeCloseTo(-upX * 1.2, 6);
  });

  it('cannot jump a cliff, even with the canopy jump boost', () => {
    // Find a foot of a cliff: gentle ground with a >= 13.5 rise within 10 units in some direction.
    let found: { x: number; z: number; dx: number; dz: number } | null = null;
    for (let x = -400; x < 400 && !found; x += 5) {
      for (let z = -400; z < 400 && !found; z += 5) {
        if (!isGentleGround(x, z, 2)) continue;
        for (let a = 0; a < 16 && !found; a++) {
          const dx = Math.cos((a / 16) * Math.PI * 2);
          const dz = Math.sin((a / 16) * Math.PI * 2);
          const base = terrainHeight(x, z);
          if (terrainHeight(x + dx * 10, z + dz * 10) - base >= 13.5) found = { x, z, dx, dz };
        }
      }
    }
    expect(found).not.toBeNull();
    const { x: x0, z: z0, dx, dz } = found!;
    const base = terrainHeight(x0, z0);

    for (const jumpSpeed of [25, 25 * 1.2]) {
      // Run at the cliff at 36 u/s (joystick speed) in 1/30 s steps, jumping at the start.
      const gravity = 9.8 * 4;
      let x = x0;
      let z = z0;
      let vy = jumpSpeed;
      let feetAir = base;
      let highestGroundReached = base;
      for (let step = 0; step < 90; step++) {
        const dt = 1 / 30;
        const ground = terrainHeight(x, z);
        vy -= gravity * dt;
        feetAir = Math.max(ground, feetAir + vy * dt);
        const move = climbStep(feetAir, x, z, dx * 36 * dt, dz * 36 * dt);
        x += move.dx;
        z += move.dz;
        highestGroundReached = Math.max(highestGroundReached, terrainHeight(x, z));
        if (feetAir <= terrainHeight(x, z) && vy < 0) vy = 0;
      }
      // A ~8-11.5 unit jump (plus the small step-up allowance) can get partway
      // up the face, but never onto the level above (TERRACE_STEP higher).
      const top = terrainHeight(x0 + dx * 16, z0 + dz * 16);
      expect(top - base).toBeGreaterThan(TERRACE_STEP - 2);
      expect(highestGroundReached).toBeLessThan(top - 4);
    }
  });
});

describe('spawn limits', () => {
  it('counts only spots clear of the mountain walls (500 each way) as inside', () => {
    expect(isInsideMap(0, 0)).toBe(true);
    expect(isInsideMap(485, -485)).toBe(true);
    expect(isInsideMap(486, 0)).toBe(false);
    expect(isInsideMap(0, -650)).toBe(false);
  });

  it('spawns everyone inside', () => {
    const physics = new PhysicsService(noPlayers, stubTerrain(terrainHeight));
    for (let i = 0; i < 300; i++) {
      const p = physics.randomSpawnPoint();
      expect(isInsideMap(p.x, p.z)).toBe(true);
    }
  });
});

describe('respawning and team starts', () => {
  const flat = (a: Vector3, b: Vector3) => Math.hypot(a.x - b.x, a.z - b.z);
  const real = { getHeight: terrainHeight } as unknown as TerrainService;
  const withPlayers = (players: Record<string, object>) =>
    new PhysicsService({ getAllPlayersFromRoom: async () => players } as unknown as PlayersService, real);
  const at = (x: number, z: number, team?: string, isDead = false) => ({ position: new Vector3(x, 0, z), team, isDead });

  it('brings a player back beside a living teammate, away from enemies', async () => {
    const mate = at(0, 0, 'blue');
    const enemy = at(60, 0, 'orange');
    const physics = withPlayers({ me: at(50, 0, 'blue', true), mate, fallen: at(-300, 0, 'blue', true), enemy });
    for (let i = 0; i < 40; i++) {
      const p = await physics.getRespawnPosition('r', 'me', 'blue');
      expect(flat(p, mate.position)).toBeLessThanOrEqual(35);
      expect(flat(p, enemy.position)).toBeGreaterThanOrEqual(70);
      expect(isGentleGround(p.x, p.z, 4)).toBe(true);
    }
  });

  it('without a teammate alive, or without teams, keeps 100 units from everyone', async () => {
    const others = { a: at(0, 0), b: at(80, 40) };
    const physics = withPlayers({ me: at(5, 5), ...others });
    for (let i = 0; i < 40; i++) {
      const p = await physics.getRespawnPosition('r', 'me');
      const gaps = Object.values(others).map((o) => flat(p, o.position));
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(100);
      expect(Math.min(...gaps)).toBeLessThanOrEqual(200);
    }
  });

  it('starts the teams on opposite sides, each together', () => {
    const teams = Array.from({ length: 20 }, (_, i) => (i % 2 ? 'orange' : 'blue') as 'blue' | 'orange');
    for (let i = 0; i < 20; i++) {
      const places = withPlayers({}).teamStartPositions(teams);
      for (let a = 0; a < places.length; a++) {
        expect(isInsideMap(places[a].x, places[a].z)).toBe(true);
        for (let b = 0; b < a; b++) {
          if (teams[a] !== teams[b]) expect(flat(places[a], places[b])).toBeGreaterThan(90);
        }
      }
    }
  });
});
