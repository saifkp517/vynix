// The tutorial's lessons, as data: what each one says, how it sets the field up
// and when its goals are met. Adding or reordering lessons touches only this
// file. Every number a player reads comes from shared/.
import { DIRECT_HIT_DAMAGE, EXPLOSION_DAMAGE_CENTER, EXPLOSION_DAMAGE_EDGE } from '../../../shared/combat';
import { DISTANCE_PER_POWER, MAX_DISTANCE_POWER } from '../../../shared/distancePower';
import {
  LEVEL_2_STREAK,
  LEVEL_3_STREAK,
  LEVEL_BLAST_RADIUS,
  LEVEL_DAMAGE,
  LEVEL_REGEN,
} from '../../../shared/levels';
import { FIREBALL_MANA_COST, SHIELD_HIT_MANA_GAIN } from '../../../shared/mana';
import {
  EFFECT_DURATION_MS,
  HEAL_AMOUNT,
  POISON_DAMAGE,
  POISON_DURATION_MS,
  POISON_TICK_MS,
  SPEED_MULTIPLIER,
  type MapPotionType,
  type PotionType,
} from '../../../shared/potions';
import {
  STOMP_DAMAGE_CENTER,
  STOMP_DAMAGE_EDGE,
  STOMP_MANA_COST,
  STOMP_RADIUS,
} from '../../../shared/stomp';
import { terrainHeight } from '../../../shared/terrain';
import { CLIFF_YAW, PLAYER_HEIGHT, TABLE_LAND_Y, YAW, atCliff, ground, onTableLand, standing, standingAtCliff, type Point } from './layout';
import type { DummySpec, GameEvent, TutorialSim } from './sim';

export interface Objective {
  key: string;
  label: string;
  /** How many times it has to happen. */
  need: number;
}

export interface LessonContext {
  sim: TutorialSim;
  /** Counts towards an objective. */
  add(key: string, n?: number): void;
  /** Raises an objective's count to `n` (it never goes back down). */
  reach(key: string, n: number): void;
  isDone(key: string): boolean;
  /** An extra line in the goal panel: what just happened. */
  note(text: string): void;
  /** A beacon to walk to, or none. */
  marker(at: Point | null): void;
  /** Scratch space, empty when the lesson starts. */
  data: Record<string, number>;
  now(): number;
}

export interface Start {
  position: Point;
  yaw: number;
}

export interface Lesson {
  id: string;
  title: string;
  /** How to do it, with the controls of a touch screen or of mouse and keyboard. */
  text(touch: boolean): string;
  objectives: Objective[];
  /** Where the player is put when it starts; null leaves them where they are. */
  start(sim: TutorialSim): Start | null;
  health?: number;
  mana?: number;
  /** False where the mana bar is the point. */
  refillMana?: boolean;
  /** The player can die, and the lesson starts over. */
  lethal?: boolean;
  /** Dying doesn't start it over: the count stands and the fight goes on. */
  keepsGoing?: boolean;
  /** Bare ground: no trees to see, bump into or hide behind. */
  treeless?: boolean;
  setup?(ctx: LessonContext): void;
  onEvent?(ctx: LessonContext, event: GameEvent): void;
  onTick?(ctx: LessonContext): void;
}

const FROM_THE_MIDDLE = (): Start => ({ position: standing(0, 0), yaw: YAW.east });

const dummy = (name: string, east: number, south: number, extra: Partial<DummySpec> = {}): DummySpec => ({
  name,
  ...ground(east, south),
  ...extra,
});

const times = (n: number): string => `x${Number(n.toFixed(1))}`;

const fire = (touch: boolean) => (touch ? 'the fire button' : 'left click');
const slam = (touch: boolean) => (touch ? 'the slam button' : 'E');

/** Walking in the flat, in units. */
const flat = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

// ── Splash: how far a fireball has to fly to count as close or far ──
const CLOSE_FLIGHT = 25;
const FAR_FLIGHT = 40;

// ── High slam: a drop worth at least this multiplier counts ──
const HIGH_POWER = 1.8;
/** Back up to the top this long after landing without a high slam. */
const BACK_UP_AFTER_LOW_SLAM_MS = 1500;
const BACK_UP_AFTER_STROLL_MS = 5000;

const toTheTop = (): Start => ({ position: standingAtCliff(4), yaw: CLIFF_YAW.down });

// ── The trained bot ──
const RIVAL_KILLS = 3;

// ── Potions: one box at a time, in this order ──
const POTIONS: { type: PotionType; east: number; south: number; key: string }[] = [
  { type: 'heal', east: 12, south: 0, key: 'heal' },
  { type: 'speed', east: 12, south: -12, key: 'speed' },
  { type: 'poison', east: 12, south: 12, key: 'poison' },
  { type: 'invincible', east: 12, south: -2, key: 'invincible' },
];
const RUN_DISTANCE = 30;
// Outlasts a direct hit even from a player who has reached level 3.
const STURDY_HEALTH = DIRECT_HIT_DAMAGE * LEVEL_DAMAGE[3] + 150;
const POISON_TICKS_SEEN = 3;

const potionNote: Record<PotionType, string> = {
  heal: `Green: +${HEAL_AMOUNT} health, and it stacks past 100. In a match, kills drop these.`,
  speed: `Yellow: ${Math.round((SPEED_MULTIPLIER - 1) * 100)}% faster for ${EFFECT_DURATION_MS.speed / 1000}s. Run!`,
  poison: `Purple: your hits poison for ${POISON_DAMAGE} damage every ${POISON_TICK_MS / 1000}s, ${POISON_DURATION_MS / 1000}s long. Hit the dummy.`,
  invincible: `Red: nothing hurts you for ${EFFECT_DURATION_MS.invincible / 1000}s. Stand in the fire.`,
};

function offerPotion(ctx: LessonContext): void {
  const next = POTIONS[ctx.data.step];
  if (!next) return;
  const { x, z } = ground(next.east, next.south);
  ctx.sim.spawnBox(next.type, x, z);
  ctx.data.taken = 0;
  ctx.note(potionNote[next.type]);
}

export const LESSONS: Lesson[] = [
  {
    id: 'move',
    title: 'Move',
    text: (touch) =>
      touch
        ? 'Left thumb moves. Drag on the right to look. The arrow button jumps.'
        : 'Click to take the mouse (Esc frees it). Mouse looks, WASD moves, Space jumps.',
    objectives: [
      { key: 'look', label: 'Look around', need: 1 },
      { key: 'marker', label: 'Walk to the beacon', need: 1 },
      { key: 'jump', label: 'Jump', need: 1 },
    ],
    start: FROM_THE_MIDDLE,
    setup: (ctx) => ctx.marker(standing(24, 0)),
    onTick: (ctx) => {
      const { facing, position, velocity } = ctx.sim.player;
      const heading = Math.atan2(facing.z, facing.x);
      if (ctx.data.heading !== undefined) {
        const turned = Math.abs(Math.atan2(Math.sin(heading - ctx.data.heading), Math.cos(heading - ctx.data.heading)));
        // A jump of the camera (being put somewhere) is not looking around.
        if (turned < 1.2) ctx.data.turned = (ctx.data.turned ?? 0) + turned;
      }
      ctx.data.heading = heading;
      if ((ctx.data.turned ?? 0) > 1.5) ctx.reach('look', 1);
      if (flat(position, ground(24, 0)) < 5) {
        ctx.reach('marker', 1);
        ctx.marker(null);
      }
      if (velocity.y > 12) ctx.reach('jump', 1);
    },
  },
  {
    id: 'direct',
    title: 'Direct hit',
    text: (touch) =>
      `Aim at a dummy and press ${fire(touch)}. A direct hit does ${DIRECT_HIT_DAMAGE}: a kill from full health. Each cast costs ${FIREBALL_MANA_COST} mana, the blue bar.`,
    objectives: [{ key: 'direct', label: 'Direct-hit kills', need: 2 }],
    start: FROM_THE_MIDDLE,
    setup: (ctx) => {
      ctx.sim.spawnDummy(dummy('Dummy', 24, -10, { respawnMs: 1500 }));
      ctx.sim.spawnDummy(dummy('Dummy', 30, 4, { respawnMs: 1500 }));
    },
    onEvent: (ctx, e) => {
      if (e.type === 'kill' && e.direct) ctx.add('direct');
    },
  },
  {
    id: 'splash',
    title: 'Splash damage',
    text: () =>
      `Aim at the ground beside a dummy. The blast does up to ${EXPLOSION_DAMAGE_CENTER} at its centre, fading to ${EXPLOSION_DAMAGE_EDGE} at the edge. The longer it flies, the wider it gets: +1x every ${DISTANCE_PER_POWER} units.`,
    objectives: [
      { key: 'close', label: 'Splash from close up', need: 1 },
      { key: 'far', label: 'Splash from far away', need: 1 },
    ],
    start: FROM_THE_MIDDLE,
    setup: (ctx) => {
      ctx.sim.spawnDummy(dummy('Near dummy', 15, -5, { respawnMs: 1500 }));
      ctx.sim.spawnDummy(dummy('Far dummy', 46, -14, { respawnMs: 1500 }));
    },
    onEvent: (ctx, e) => {
      if (e.type !== 'damage') return;
      if (e.direct) {
        ctx.note('That was a direct hit. Aim at the ground beside it.');
        return;
      }
      ctx.note(`${e.damage} damage. Flew ${Math.round(e.flight)} units: blast ${times(e.reach)} wide.`);
      if (e.flight < CLOSE_FLIGHT) ctx.reach('close', 1);
      if (e.flight >= FAR_FLIGHT) ctx.reach('far', 1);
    },
  },
  {
    id: 'shield',
    title: 'Shield',
    text: (touch) =>
      `Hold ${touch ? 'the shield button' : 'right click'} and face the shooter. It only covers where you look and you can't attack behind it. Each block earns mana: ${SHIELD_HIT_MANA_GAIN} for a direct hit.`,
    objectives: [{ key: 'block', label: 'Shots blocked', need: 3 }],
    start: FROM_THE_MIDDLE,
    mana: 40,
    refillMana: false,
    setup: (ctx) => {
      ctx.sim.spawnDummy(dummy('Shooter', 30, 0, { respawnMs: 1500, script: { kind: 'shooter', everyMs: 2000, firstMs: 3000 } }));
    },
    onEvent: (ctx, e) => {
      if (e.type === 'block') ctx.add('block');
    },
  },
  {
    id: 'potions',
    title: 'Potions',
    text: () => 'Walk into a box to take it. They come one at a time.',
    objectives: [
      { key: 'heal', label: 'Heal up', need: 1 },
      { key: 'speed', label: 'Run fast', need: 1 },
      { key: 'poison', label: 'Poison the dummy', need: 1 },
      { key: 'invincible', label: 'Shrug off a shot', need: 1 },
    ],
    start: FROM_THE_MIDDLE,
    health: 40,
    setup: (ctx) => {
      ctx.data.step = 0;
      offerPotion(ctx);
    },
    onEvent: (ctx, e) => {
      const step = POTIONS[ctx.data.step];
      if (!step) return;
      if (e.type === 'take' && e.potion === step.type) {
        ctx.data.taken = 1;
        ctx.data.ran = 0;
        ctx.data.ticks = 0;
        if (step.type === 'heal') ctx.reach('heal', 1);
        // Sturdy enough to live through a direct hit and the poison after it.
        if (step.type === 'poison') ctx.sim.spawnDummy(dummy('Sturdy dummy', 28, 0, { health: STURDY_HEALTH, respawnMs: 1500 }));
        if (step.type === 'invincible') {
          ctx.sim.spawnDummy(dummy('Shooter', 30, 0, { respawnMs: 1500, script: { kind: 'shooter', everyMs: 1500, firstMs: 800 } }));
        }
      }
      if (e.type === 'poisonTick' && step.type === 'poison' && ++ctx.data.ticks >= POISON_TICKS_SEEN) ctx.reach('poison', 1);
      if (e.type === 'absorbed' && step.type === 'invincible') ctx.reach('invincible', 1);
    },
    onTick: (ctx) => {
      const step = POTIONS[ctx.data.step];
      if (!step) return;
      const { position } = ctx.sim.player;
      if (step.type === 'speed' && ctx.sim.hasEffect('speed')) {
        const moved = ctx.data.x === undefined ? 0 : flat(position, { x: ctx.data.x, z: ctx.data.z });
        // Not when something put the player elsewhere (a long frame covers a few units).
        if (moved < 15) ctx.data.ran = (ctx.data.ran ?? 0) + moved;
        if (ctx.data.ran >= RUN_DISTANCE) ctx.reach('speed', 1);
      }
      ctx.data.x = position.x;
      ctx.data.z = position.z;

      if (ctx.isDone(step.key)) {
        ctx.data.step++;
        ctx.sim.clearDummies();
        offerPotion(ctx);
      } else if (
        ctx.data.taken &&
        step.type !== 'heal' &&
        !ctx.sim.hasEffect(step.type as MapPotionType) &&
        // Poison already in the dummy still counts.
        !ctx.sim.dummies.some((d) => d.poison)
      ) {
        // Ran out before it was used: another box.
        ctx.sim.clearDummies();
        offerPotion(ctx);
      }
    },
  },
  {
    id: 'stomp',
    title: 'Slam',
    text: (touch) =>
      `Your other attack. Press ${slam(touch)} to slam the ground: it reaches ${STOMP_RADIUS} units, ${STOMP_DAMAGE_CENTER[1]} damage up close down to ${STOMP_DAMAGE_EDGE[1]} at the edge, more the further you drop. Costs ${STOMP_MANA_COST} mana, as much as ${STOMP_MANA_COST / FIREBALL_MANA_COST} fireballs.`,
    objectives: [{ key: 'all', label: 'Hit all three in one slam', need: 1 }],
    start: FROM_THE_MIDDLE,
    setup: (ctx) => {
      ctx.sim.spawnDummy(dummy('Dummy', 7, 0, { respawnMs: 1500 }));
      ctx.sim.spawnDummy(dummy('Dummy', 10, -11, { respawnMs: 1500 }));
      ctx.sim.spawnDummy(dummy('Dummy', 18, 9, { respawnMs: 1500 }));
    },
    onEvent: (ctx, e) => {
      if (e.type !== 'stomp') return;
      const hits = [...e.hits].sort((a, b) => a.distance - b.distance);
      ctx.note(
        hits.length
          ? `Hit ${hits.map((h) => `${h.damage} (${Math.round(h.distance)} away)`).join(', ')}`
          : 'Nobody in reach. Get closer.',
      );
      if (hits.length >= 3) ctx.reach('all', 1);
    },
  },
  {
    id: 'climb',
    title: 'Climb',
    text: (touch) =>
      `Get up onto the table land. One jump is not enough: keep moving into the cliff and ${touch ? 'tap jump' : 'press Space'} again and again. Every jump gets you higher.`,
    objectives: [{ key: 'top', label: 'Climb to the top', need: 1 }],
    start: () => ({ position: standingAtCliff(-16), yaw: CLIFF_YAW.up }),
    setup: (ctx) => ctx.marker(standingAtCliff(8)),
    onTick: (ctx) => {
      if (!onTableLand(ctx.sim.player.position)) return;
      ctx.reach('top', 1);
      ctx.marker(null);
    },
  },
  {
    id: 'high-slam',
    title: 'High slam',
    text: (touch) =>
      `Drop height multiplies slam damage: +1x every ${DISTANCE_PER_POWER} units, up to x${MAX_DISTANCE_POWER}. Jump off the cliff towards the dummies and press ${slam(touch)} in mid-air; hold it to hang there first.`,
    objectives: [
      { key: 'high', label: 'Slam a dummy from high up', need: 1 },
      { key: 'stack', label: 'Take the green box: health past 100', need: 1 },
    ],
    start: toTheTop,
    setup: (ctx) => {
      ctx.sim.spawnDummy({ name: 'Dummy', ...atCliff(-10), respawnMs: 1500 });
      ctx.sim.spawnDummy({ name: 'Dummy', ...atCliff(-14, 9), respawnMs: 1500 });
      ctx.sim.spawnDummy({ name: 'Dummy', ...atCliff(-16, -7), respawnMs: 1500 });
      const box = atCliff(-9, -13);
      ctx.sim.spawnBox('heal', box.x, box.z);
      ctx.marker(standingAtCliff(-10)); // the dummies are out of sight below the edge
      ctx.data.backAt = 0;
    },
    onEvent: (ctx, e) => {
      if (e.type !== 'stomp' || ctx.isDone('high')) return;
      if (e.power >= HIGH_POWER && e.hits.length) {
        ctx.reach('high', 1);
        ctx.marker(ctx.isDone('stack') ? null : standingAtCliff(-9, -13));
        ctx.note(`${times(e.power)} from ${Math.round(e.drop)} units up: ${e.hits.map((h) => h.damage).join(', ')} damage.`);
        return;
      }
      ctx.note(
        e.power >= HIGH_POWER
          ? `${times(e.power)}, but nobody in reach. Back to the top.`
          : `Only ${times(e.power)}. Slam while still high in the air. Back to the top.`,
      );
      ctx.data.backAt = ctx.now() + BACK_UP_AFTER_LOW_SLAM_MS;
    },
    onTick: (ctx) => {
      const { position, health } = ctx.sim.player;
      if (health > 100 && !ctx.isDone('stack')) {
        ctx.reach('stack', 1);
        if (ctx.isDone('high')) ctx.marker(null);
      }
      if (ctx.isDone('high')) {
        ctx.data.backAt = 0;
        return;
      }
      // Walked or fell down without slamming: put them back up after a while.
      if (position.y > TABLE_LAND_Y - 10) ctx.data.downSince = 0;
      else ctx.data.downSince ||= ctx.now();
      const strolled = ctx.data.downSince && ctx.now() - ctx.data.downSince > BACK_UP_AFTER_STROLL_MS;
      if (strolled || (ctx.data.backAt && ctx.now() >= ctx.data.backAt)) {
        ctx.data.backAt = ctx.data.downSince = 0;
        const to = toTheTop();
        ctx.sim.place(to.position, to.yaw);
      }
    },
  },
  {
    id: 'levels',
    title: 'Levels',
    text: () =>
      `Kills without dying level you up: level 2 at ${LEVEL_2_STREAK}, level 3 at ${LEVEL_3_STREAK}. Level 3 means ${times(LEVEL_DAMAGE[3])} damage (a direct hit does ${DIRECT_HIT_DAMAGE * LEVEL_DAMAGE[3]}), ${times(LEVEL_BLAST_RADIUS[3] / LEVEL_BLAST_RADIUS[1])} blast and ${times(LEVEL_REGEN[3])} healing. Dying drops you back to 1.`,
    objectives: [
      { key: 'two', label: 'Reach level 2', need: 1 },
      { key: 'three', label: 'Reach level 3', need: 1 },
    ],
    start: FROM_THE_MIDDLE,
    setup: (ctx) => {
      ctx.sim.spawnDummy(dummy('Dummy', 22, -10, { respawnMs: 1200 }));
      ctx.sim.spawnDummy(dummy('Dummy', 28, 1, { respawnMs: 1200 }));
      ctx.sim.spawnDummy(dummy('Dummy', 22, 11, { respawnMs: 1200 }));
    },
    onEvent: (ctx, e) => {
      if (e.type !== 'level') return;
      if (e.level >= 2) ctx.reach('two', 1);
      if (e.level >= 3) ctx.reach('three', 1);
    },
  },
  {
    id: 'final',
    title: 'Final fight',
    text: (touch) =>
      `Fireballs from afar (${fire(touch)}), a slam up close (${slam(touch)}), and your shield. This time you can die: the fight just starts over.`,
    objectives: [{ key: 'win', label: 'Beat your opponent', need: 1 }],
    start: FROM_THE_MIDDLE,
    lethal: true,
    setup: (ctx) => {
      const from = ground(18, -16);
      const to = ground(44, 16);
      ctx.sim.spawnDummy(
        dummy('Sparring partner', 36, 0, {
          script: { kind: 'roamer', everyMs: 2600, firstMs: 3500, speed: 8, miss: 3.5, area: { x0: from.x, x1: to.x, z0: from.z, z1: to.z } },
        }),
      );
    },
    onEvent: (ctx, e) => {
      if (e.type === 'kill') ctx.reach('win', 1);
    },
  },
  {
    id: 'rival',
    title: 'The trained bot',
    text: () =>
      'Nobody wrote its moves: this neural net learned to fight by playing thousands of rounds. It hunts you, dodges and shields. Your kills still count when you die.',
    objectives: [{ key: 'kills', label: 'Beat the bot', need: RIVAL_KILLS }],
    start: FROM_THE_MIDDLE,
    lethal: true,
    keepsGoing: true,
    treeless: true, // it learned to fight without any
    refillMana: false,
    setup: (ctx) => {
      ctx.data.you = ctx.data.bot = 0;
      ctx.sim.spawnDummy(dummy('Trained bot', 46, 0, { respawnMs: 3000, script: { kind: 'rival' } }));
    },
    onEvent: (ctx, e) => {
      if (e.type === 'kill') {
        ctx.data.you++;
        ctx.add('kills');
      } else if (e.type === 'died') {
        ctx.data.bot++;
      } else if (e.type === 'respawned') {
        // Away from the bot, and facing it.
        const bot = ctx.sim.dummies[0]?.position ?? ground(0, 0);
        const { x, z } = ctx.sim.openSpot(bot);
        ctx.sim.place({ x, y: terrainHeight(x, z) + PLAYER_HEIGHT, z }, Math.atan2(x - bot.x, z - bot.z));
      } else {
        return;
      }
      ctx.note(`You ${ctx.data.you}, bot ${ctx.data.bot}`);
    },
  },
];
