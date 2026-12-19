import { Vector3 } from 'three';
import { Logger } from '@nestjs/common';

// PlayersService drags in the Redis module, whose ESM-only dependencies jest
// can't load. Physics only needs its type (and getAllPlayersFromRoom, stubbed
// below), so replace the module.
jest.mock('../players/players.service', () => ({ PlayersService: class PlayersService {} }));

import { PhysicsService } from './physics.service';
import { PlayersService } from '../players/players.service';
import { TerrainService } from '../terrain/terrain.service';
import {
  CRATE_WAIST_HEIGHT,
  Compound,
  CompoundBox,
  WALL_HEIGHT,
  insideBounds,
} from '../../../../shared/compounds';

// Keep the service's startup log lines out of the test output.
Logger.overrideLogger(false);

// Flat terrain at y = 0, so the only things that can block a shot in these
// tests are the obstacles each case puts in its way.
const flatTerrain = { getHeight: () => 0, getExactHeight: () => 0 } as unknown as TerrainService;

const noPlayers = { getAllPlayersFromRoom: async () => ({}) } as unknown as PlayersService;

const box = (center: [number, number, number], size: [number, number, number], kind: 'wall' | 'crate', rotationY = 0): CompoundBox => ({
  center,
  size,
  rotationY,
  kind,
  theme: 'crate_yard',
});

// One synthetic compound: a wall at the origin (13 tall, 10 wide, 1.5 thick,
// rotated 30 degrees so the OBB transform is really exercised) and a
// waist-high crate 20 units east.
const WALL_ROT = Math.PI / 6;
const CRATE_TOP = CRATE_WAIST_HEIGHT;
const testCompound: Compound = {
  id: 'test',
  name: 'Test',
  theme: 'crate_yard',
  center: [10, 0],
  bounds: { minX: -15, maxX: 35, minZ: -15, maxZ: 15 },
  highPoint: [20, CRATE_TOP, 0],
  entrances: [],
  boxes: [
    box([0, WALL_HEIGHT / 2, 0], [10, WALL_HEIGHT, 1.5], 'wall', WALL_ROT),
    box([20, CRATE_TOP / 2, 0], [4, CRATE_TOP, 4], 'crate'),
  ],
};

describe('PhysicsService.isPathOccluded', () => {
  let physics: PhysicsService;

  beforeEach(() => {
    physics = new PhysicsService(noPlayers, flatTerrain);
    physics.setCompounds([testCompound]);
  });

  const fire = (origin: Vector3, target: Vector3) => {
    const dir = target.clone().sub(origin);
    const distance = dir.length();
    return physics.isPathOccluded(origin, dir.normalize(), distance);
  };

  it('blocks a shot through a wall (and passes beside it)', () => {
    // The wall's face normal after its 30 degree turn is (sin, cos) of the rotation.
    const nx = Math.sin(WALL_ROT);
    const nz = Math.cos(WALL_ROT);
    const through = fire(new Vector3(-nx * 10, 5, -nz * 10), new Vector3(nx * 10, 5, nz * 10));
    expect(through).toBe(true);

    // Same shot slid 12 units along the wall: clear of its 10-unit length.
    const tx = Math.cos(WALL_ROT);
    const tz = -Math.sin(WALL_ROT);
    const beside = fire(
      new Vector3(-nx * 10 + tx * 12, 5, -nz * 10 + tz * 12),
      new Vector3(nx * 10 + tx * 12, 5, nz * 10 + tz * 12),
    );
    expect(beside).toBe(false);
  });

  it('lets a shot just over a waist-high crate pass, but blocks one just under its top', () => {
    const over = fire(new Vector3(10, CRATE_TOP + 0.05, 0), new Vector3(30, CRATE_TOP + 0.05, 0));
    expect(over).toBe(false);

    const under = fire(new Vector3(10, CRATE_TOP - 0.05, 0), new Vector3(30, CRATE_TOP - 0.05, 0));
    expect(under).toBe(true);
  });

  describe('trees (from the real POS.json)', () => {
    // First tree in POS.json; flat terrain makes its trunk span y 0..height.
    const tree = (): { x: number; z: number; trunkRadius: number; canopyY: number } => {
      const trunk = (physics as any).trunks[0];
      return { x: trunk.center.x, z: trunk.center.z, trunkRadius: trunk.radius, canopyY: trunk.topY * 0.55 };
    };

    it('lets a shot pass through where a canopy used to be', () => {
      const t = tree();
      // Canopy plate height (~25 * scale), 8 units to the side of the trunk:
      // well inside the old canopy ellipsoid (radius 27-40), well outside the trunk.
      const y = t.canopyY;
      expect(t.trunkRadius).toBeLessThan(2);
      const blocked = fire(new Vector3(t.x - 12, y, t.z + 8), new Vector3(t.x + 12, y, t.z + 8));
      expect(blocked).toBe(false);
    });

    it('blocks a shot through a trunk', () => {
      const t = tree();
      const blocked = fire(new Vector3(t.x - 12, 5, t.z), new Vector3(t.x + 12, 5, t.z));
      expect(blocked).toBe(true);
    });
  });
});

describe('compounds.json (real data)', () => {
  const physics = new PhysicsService(noPlayers, new TerrainService());
  const compounds: Compound[] = (physics as any).compounds.map((c: any) => c.compound);

  it('loads all five compounds', () => {
    expect(compounds).toHaveLength(5);
  });

  it('never spawns anyone inside a compound', async () => {
    for (let i = 0; i < 2000; i++) {
      const p = await physics.getSpawnPosition('room');
      expect(compounds.some((c) => insideBounds(c.bounds, p.x, p.z))).toBe(false);
    }
  });

  it('pushes a bot standing inside a compound back out', () => {
    for (const c of compounds) {
      const inside = new Vector3(c.center[0] + 3, 0, c.center[1] - 2);
      const out = physics.resolveGroundObstacles(inside, 1);
      expect(insideBounds(c.bounds, out.x, out.z)).toBe(false);
    }
  });

  it('blocks a shot through a real wall and a shot at a bot behind it', () => {
    const c = compounds[0];
    const wall = c.boxes.find((b) => b.kind === 'wall')!;
    const dir = new Vector3(Math.cos(-wall.rotationY), 0, Math.sin(-wall.rotationY)); // local x axis (along the wall)
    const normal = new Vector3(-dir.z, 0, dir.x); // horizontal normal to the wall face
    const center = new Vector3(...wall.center);
    const origin = center.clone().addScaledVector(normal, -8);
    const target = center.clone().addScaledVector(normal, 8);
    const d = target.clone().sub(origin);
    expect(physics.isPathOccluded(origin, d.clone().normalize(), d.length())).toBe(true);
  });
});
