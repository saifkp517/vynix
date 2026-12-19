import { Injectable } from '@nestjs/common';
import { MAX_TERRAIN_HEIGHT, terrainHeight } from '../../../../shared/terrain';

export { MAX_TERRAIN_HEIGHT };

/**
 * Server-side view of the world's ground. The height function itself lives in
 * shared/terrain.ts and is imported verbatim by the client's Ground/TPP, so
 * the two can never disagree. It is cheap enough (a dozen noise lookups) that
 * there is no cache or rounding: bots, spawns and shot occlusion all read the
 * exact height the client stands on.
 */
@Injectable()
export class TerrainService {
  getHeight(x: number, z: number): number {
    return terrainHeight(x, z);
  }
}
