// Takes the player through the lessons: sets each one up, counts its goals and
// moves on. The page drives tick() once a frame and draws getSnapshot().
import type { Role } from '../../../shared/roles';
import type { Point } from './layout';
import { LESSONS, type Lesson, type LessonContext } from './lessons';
import type { TutorialSim } from './sim';

/** How long a finished lesson stays up before the next one starts. */
export const NEXT_AFTER_MS = 2000;

export type Phase =
  /** Not started yet. */
  | 'idle'
  /** Waiting for the player to pick a role. */
  | 'pick'
  | 'playing'
  /** Every goal met; the next lesson is about to start. */
  | 'done'
  /** Past the last lesson. */
  | 'end';

export interface Snapshot {
  phase: Phase;
  /** 0 for the first. */
  index: number;
  total: number;
  id: string;
  title: string;
  text: string;
  objectives: { key: string; label: string; have: number; need: number }[];
  note: string;
}

export interface RunnerOptions {
  lessons?: Lesson[];
  touch?: boolean;
  now?: () => number;
}

export class TutorialRunner {
  /** Where the current lesson wants a beacon. */
  marker: Point | null = null;

  private readonly lessons: Lesson[];
  private readonly touch: boolean;
  private readonly now: () => number;
  private readonly unsubscribe: () => void;
  private readonly watchers = new Set<() => void>();

  private index = 0;
  private phase: Phase = 'idle';
  private role: Role = 'wizard';
  private counts: Record<string, number> = {};
  private note = '';
  private data: Record<string, number> = {};
  private doneAt = 0;
  private snapshot: Snapshot;

  constructor(
    private readonly sim: TutorialSim,
    options: RunnerOptions = {},
  ) {
    this.lessons = options.lessons ?? LESSONS;
    this.touch = options.touch ?? false;
    this.now = options.now ?? Date.now;
    this.context = {
      sim,
      add: (key, n = 1) => this.count(key, (this.counts[key] ?? 0) + n),
      reach: (key, n) => this.count(key, Math.max(this.counts[key] ?? 0, n)),
      isDone: (key) => (this.counts[key] ?? 0) >= (this.lesson.objectives.find((o) => o.key === key)?.need ?? Infinity),
      note: (text) => {
        this.note = text;
      },
      marker: (at) => {
        this.marker = at;
      },
      data: this.data,
      now: () => this.now(),
    };
    this.snapshot = this.view();
    this.unsubscribe = sim.onGame((event) => {
      if (this.phase !== 'playing') return;
      // Dying restarts the lesson, once the player is back up.
      if (event.type === 'respawned') {
        this.begin();
        this.note = 'Back on your feet. Go again.';
      } else {
        this.lesson.onEvent?.(this.context, event);
      }
      this.check();
    });
  }

  private get lesson(): Lesson {
    return this.lessons[this.index];
  }

  private readonly context: LessonContext;

  private count(key: string, n: number): void {
    const objective = this.lesson.objectives.find((o) => o.key === key);
    if (objective) this.counts[key] = Math.min(objective.need, n);
  }

  start(): void {
    if (this.phase === 'idle') this.open(0);
  }

  /** Moves on without finishing. */
  skip(): void {
    if (this.phase !== 'idle' && this.phase !== 'end') this.open(this.index + 1);
  }

  /** The answer to 'pick'. */
  choose(role: Role): void {
    if (this.phase !== 'pick') return;
    this.role = role;
    this.begin();
    this.publish();
  }

  replay(): void {
    this.open(0);
  }

  /** Once a frame. */
  tick(): void {
    this.sim.tick();
    if (this.phase === 'playing') {
      this.lesson.onTick?.(this.context);
      this.check();
    } else if (this.phase === 'done' && this.now() - this.doneAt >= NEXT_AFTER_MS) {
      this.open(this.index + 1);
    }
    this.publish();
  }

  dispose(): void {
    this.unsubscribe();
    this.watchers.clear();
  }

  private open(index: number): void {
    this.marker = null;
    this.note = '';
    this.counts = {};
    if (index >= this.lessons.length) {
      this.phase = 'end';
      this.sim.clearDummies();
      this.sim.clearBoxes();
    } else {
      this.index = index;
      if (this.lesson.role === 'pick') {
        this.phase = 'pick';
        this.sim.clearDummies();
        this.sim.clearBoxes();
      } else {
        this.role = this.lesson.role;
        this.begin();
      }
    }
    this.publish();
  }

  /** Sets the current lesson up, from the top. */
  private begin(): void {
    const lesson = this.lesson;
    this.phase = 'playing';
    this.marker = null;
    this.note = '';
    this.counts = {};
    for (const key of Object.keys(this.data)) delete this.data[key];
    const sim = this.sim;
    const start = lesson.start(sim); // read before reset moves anything
    sim.reset({ role: this.role, health: lesson.health, mana: lesson.mana });
    sim.minHealth = lesson.lethal ? 0 : 1;
    sim.refillMana = lesson.refillMana ?? true;
    if (start) sim.place(start.position, start.yaw);
    lesson.setup?.(this.context);
  }

  private check(): void {
    if (this.phase !== 'playing') return;
    if (this.lesson.objectives.every((o) => (this.counts[o.key] ?? 0) >= o.need)) {
      this.phase = 'done';
      this.sim.minHealth = 1; // won: nothing can undo it
      this.doneAt = this.now();
      this.marker = null;
    }
  }

  // ── For the page ───────────────────────────────────────────────────────────

  subscribe = (watcher: () => void): (() => void) => {
    this.watchers.add(watcher);
    return () => this.watchers.delete(watcher);
  };

  getSnapshot = (): Snapshot => this.snapshot;

  private view(): Snapshot {
    const lesson = this.lesson;
    return {
      phase: this.phase,
      index: this.index,
      total: this.lessons.length,
      id: lesson.id,
      title: lesson.title,
      text: lesson.text(this.touch, this.role),
      objectives: lesson.objectives.map((o) => ({ key: o.key, label: o.label, need: o.need, have: this.counts[o.key] ?? 0 })),
      note: this.note,
    };
  }

  private publish(): void {
    const next = this.view();
    if (JSON.stringify(next) === JSON.stringify(this.snapshot)) return;
    this.snapshot = next;
    for (const watcher of this.watchers) watcher();
  }
}
