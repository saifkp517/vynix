// The arena's time of day: sky, fog and scene lights in one place. The match,
// the tutorial and replays all use ATMOSPHERE; point it at DAY to go back.
export interface Atmosphere {
  /** Fog colour, and the sky's horizon: they must match or distant trees get a cut-out edge. */
  fog: string;
  /** The sky from just above the horizon to overhead. */
  sky: { low: string; mid: string; zenith: string };
  /** 0 = none, 1 = a clear night. Draws the stars, and the moon where `key` shines from. */
  stars: number;
  key: { color: string; intensity: number };
  hemisphere: { sky: string; ground: string; intensity: number };
  ambient: { color: string; intensity: number };
}

export const DAY: Atmosphere = {
  fog: '#B5CFCB',
  sky: { low: '#EEDDCB', mid: '#CCD9E4', zenith: '#8CAEDA' },
  stars: 0,
  key: { color: '#ffd9a8', intensity: 2.8 },
  hemisphere: { sky: '#bcd4f5', ground: '#c2cda4', intensity: 2.2 },
  ambient: { color: '#ffffff', intensity: 0.5 },
};

// Dark enough that the orbs are the brightest things in view, light enough to
// cross the map with no orb lit. The fog is lighter than the trees on purpose,
// so distant trees and hills stand out against it.
export const NIGHT: Atmosphere = {
  fog: '#2a3c60',
  sky: { low: '#223259', mid: '#162247', zenith: '#0a1130' },
  stars: 1,
  key: { color: '#b4c8ff', intensity: 0.85 },
  hemisphere: { sky: '#8ea8ea', ground: '#5a6a94', intensity: 0.95 },
  ambient: { color: '#8ea4e0', intensity: 0.45 },
};

export const ATMOSPHERE: Atmosphere = NIGHT;

/** Where the sun or moon shines from. Low enough to light the trunks' sides. */
export const KEY_LIGHT_POSITION: [number, number, number] = [310, 310, 240];
