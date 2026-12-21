import { ManaService } from './mana.service';
import {
  FIREBALL_MANA_COST,
  MANA_IDLE_AFTER_MS,
  MANA_MAX,
  MANA_REGEN_IDLE_PER_S,
  MANA_REGEN_PER_S,
  SHIELD_HIT_MANA_GAIN,
  SHIELD_REFERENCE_DAMAGE,
  manaAfterRegen,
  orbLevelOf,
  shieldBlockGain,
} from '../../../../shared/mana';

const room = 'room1';

function harness() {
  const emits: { to: string; event: string; payload: any }[] = [];
  const server = {
    to: (target: string) => ({
      emit: (event: string, payload: unknown) => emits.push({ to: target, event, payload }),
    }),
  } as any;
  return { mana: new ManaService(), server, emits };
}

const T0 = 1_000_000;

describe('mana rules', () => {
  it('regenerates slowly in a fight and fast once idle', () => {
    // A cast just now: the first MANA_IDLE_AFTER_MS are slow...
    expect(manaAfterRegen(0, T0, T0 + 1000, T0)).toBeCloseTo(MANA_REGEN_PER_S, 5);
    // ...and after that it doubles.
    expect(manaAfterRegen(0, T0 + MANA_IDLE_AFTER_MS, T0 + MANA_IDLE_AFTER_MS + 1000, T0)).toBeCloseTo(MANA_REGEN_IDLE_PER_S, 5);
    // A span that crosses the boundary gets both rates.
    expect(manaAfterRegen(0, T0, T0 + MANA_IDLE_AFTER_MS + 1000, T0)).toBeCloseTo(
      (MANA_REGEN_PER_S * MANA_IDLE_AFTER_MS) / 1000 + MANA_REGEN_IDLE_PER_S,
      5,
    );
    expect(manaAfterRegen(95, T0, T0 + 60_000, T0)).toBe(MANA_MAX);
    expect(MANA_REGEN_IDLE_PER_S).toBeGreaterThanOrEqual(MANA_REGEN_PER_S);
  });

  it('prices a block by damage relative to a normal direct hit', () => {
    expect(shieldBlockGain(SHIELD_REFERENCE_DAMAGE)).toBeCloseTo(SHIELD_HIT_MANA_GAIN, 5);
    expect(shieldBlockGain(SHIELD_REFERENCE_DAMAGE / 3)).toBeCloseTo(SHIELD_HIT_MANA_GAIN / 3, 5);
    expect(shieldBlockGain(SHIELD_REFERENCE_DAMAGE * 2)).toBeCloseTo(SHIELD_HIT_MANA_GAIN * 2, 5);
  });
});

describe('orb levels', () => {
  const orbs = (emits: { to: string; event: string; payload: any }[]) =>
    emits.filter((e) => e.event === 'orbLevel').map((e) => [e.to, e.payload.id, e.payload.level]);

  it('is gone exactly when a fireball is unaffordable', () => {
    expect([0, FIREBALL_MANA_COST - 1, FIREBALL_MANA_COST, 34, 35, 69, 70, MANA_MAX].map(orbLevelOf)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });

  it('tells the room only when the level changes, bots included', () => {
    const { mana, server, emits } = harness();
    for (const [id, isBot] of [['a', false], ['bot', true]] as const) {
      emits.length = 0;
      mana.spend(room, id, 10, server, { isBot }, T0); // 90: still bright
      expect(orbs(emits)).toEqual([]);
      mana.spend(room, id, 30, server, { isBot }, T0); // 60
      mana.spend(room, id, 10, server, { isBot }, T0); // 50: same level
      mana.spend(room, id, 45, server, { isBot }, T0); // 5: gone
      mana.reset(room, id, server, T0);
      expect(orbs(emits)).toEqual([[room, id, 2], [room, id, 0], [room, id, 3]]);
    }
    expect(emits.some((e) => e.event === 'manaChanged')).toBe(false); // the bot's own mana goes to nobody
  });

  it('reports regeneration, and lists orbs that are not full', () => {
    jest.useFakeTimers({ now: T0 });
    try {
      const { mana, server, emits } = harness();
      mana.startRoom(room, server);
      mana.spend(room, 'bot', 95, server, { isBot: true }, T0);
      mana.spend('other', 'x', 95, server, {}, T0);
      expect(mana.orbsIn(room)).toEqual([{ id: 'bot', level: 0 }]);
      jest.advanceTimersByTime(((FIREBALL_MANA_COST - 5) / MANA_REGEN_PER_S) * 1000 + 500);
      expect(mana.orbsIn(room)).toEqual([{ id: 'bot', level: 1 }]);
      expect(orbs(emits).filter(([, id]) => id === 'bot').map(([, , level]) => level)).toEqual([0, 1]);
      mana.stopRoom(room);
      expect(mana.orbsIn(room)).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('ManaService', () => {
  it('starts everyone full and spends, telling only the spender', () => {
    const { mana, server, emits } = harness();
    expect(mana.manaOf('a', T0)).toBe(MANA_MAX);
    expect(mana.spend(room, 'a', FIREBALL_MANA_COST, server, { activity: true }, T0)).toBe(true);
    expect(mana.manaOf('a', T0)).toBe(MANA_MAX - FIREBALL_MANA_COST);
    expect(emits).toEqual([{ to: 'a', event: 'manaChanged', payload: { mana: MANA_MAX - FIREBALL_MANA_COST } }]);
  });

  it('refuses to overspend and re-tells the player their mana', () => {
    const { mana, server, emits } = harness();
    mana.spend(room, 'a', MANA_MAX - FIREBALL_MANA_COST + 2, server, {}, T0);
    emits.length = 0;
    expect(mana.spend(room, 'a', FIREBALL_MANA_COST, server, {}, T0)).toBe(false);
    expect(mana.manaOf('a', T0)).toBe(FIREBALL_MANA_COST - 2);
    expect(emits).toHaveLength(1);
    expect(emits[0].payload.mana).toBe(FIREBALL_MANA_COST - 2);
  });

  it('speeds up regeneration only after a quiet spell without casting or being hit', () => {
    const { mana, server } = harness();
    mana.spend(room, 'a', 90, server, { activity: true }, T0);
    expect(mana.manaOf('a', T0 + 1000)).toBeCloseTo(10 + MANA_REGEN_PER_S, 5);

    // Being hit restarts the window even later on.
    mana.noteHit(room, 'a', T0 + 3000);
    const slow = mana.manaOf('a', T0 + 3000);
    expect(mana.manaOf('a', T0 + 3000 + 1000)).toBeCloseTo(slow + MANA_REGEN_PER_S, 5);
    const quiet = mana.manaOf('a', T0 + 3000 + MANA_IDLE_AFTER_MS);
    expect(mana.manaOf('a', T0 + 3000 + MANA_IDLE_AFTER_MS + 1000)).toBeCloseTo(quiet + MANA_REGEN_IDLE_PER_S, 5);
  });

  it('a plain spend does not restart the idle window', () => {
    const { mana, server } = harness();
    mana.spend(room, 'a', 90, server, { activity: true }, T0);
    mana.spend(room, 'a', 5, server, {}, T0 + MANA_IDLE_AFTER_MS);
    const m = mana.manaOf('a', T0 + MANA_IDLE_AFTER_MS);
    expect(mana.manaOf('a', T0 + MANA_IDLE_AFTER_MS + 1000)).toBeCloseTo(m + MANA_REGEN_IDLE_PER_S, 5);
  });

  it('a blocked hit earns mana, capped at max', () => {
    const { mana, server } = harness();
    mana.spend(room, 'a', 50, server, {}, T0);
    mana.blockHit(room, 'a', 10, server, T0);
    expect(mana.manaOf('a', T0)).toBe(MANA_MAX - 40);
    mana.blockHit(room, 'a', 500, server, T0);
    expect(mana.manaOf('a', T0)).toBe(MANA_MAX);
  });

  it('refills on respawn', () => {
    const { mana, server } = harness();
    mana.spend(room, 'a', 80, server, {}, T0);
    mana.reset(room, 'a', server, T0);
    expect(mana.manaOf('a', T0)).toBe(MANA_MAX);
  });

  it('ticks only real players of the room, only when their mana changed, and forgets leavers', () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const { mana, server, emits } = harness();
      mana.startRoom(room, server);
      mana.spend(room, 'a', 40, server, { activity: true });
      mana.spend(room, 'bot-1', 40, server, { activity: true, isBot: true });
      mana.spend('other', 'z', 40, server, {});
      emits.length = 0;

      jest.advanceTimersByTime(1000);
      const sent = emits.filter((e) => e.event === 'manaChanged');
      expect(new Set(sent.map((e) => e.to))).toEqual(new Set(['a'])); // not the bot, not another room
      expect(sent[0].payload.mana).toBeGreaterThan(60);

      // A full bar is quiet.
      mana.reset(room, 'a', server);
      emits.length = 0;
      jest.advanceTimersByTime(1000);
      expect(emits).toHaveLength(0);

      mana.spend(room, 'a', 40, server, {});
      mana.forgetPlayer('a');
      emits.length = 0;
      jest.advanceTimersByTime(500);
      expect(emits).toHaveLength(0);
      expect(mana.manaOf('a')).toBe(MANA_MAX);

      mana.stopRoom(room);
      mana.onModuleDestroy();
    } finally {
      jest.useRealTimers();
    }
  });
});
