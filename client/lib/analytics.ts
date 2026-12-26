// PostHog: page views and clicks on the landing page, and a few events per visit
// to an arena. Does nothing without NEXT_PUBLIC_POSTHOG_KEY, nor in a browser that
// has opened the stats dashboard: that is the operator testing, not a player.
import { currentRun } from "@/lib/run";
import { loadKey } from "@/lib/stats";

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const HOST = "https://us.i.posthog.com";

const GAME_EVENTS = ["arena_entered", "first_kill", "first_death", "visit_ended"] as const;
type GameEvent = (typeof GAME_EVENTS)[number];

let onLanding = false;
let loading: Promise<typeof import("posthog-js").default | null> | null = null;
let loaded: typeof import("posthog-js").default | null = null;

function load() {
  if (!KEY || loadKey()) return Promise.resolve(null);
  // Loaded after the page, so it doesn't slow the first paint.
  loading ??= import("posthog-js")
    .then(({ default: posthog }) => {
      posthog.init(KEY, {
        api_host: HOST,
        // It stays in memory during a match, where only our own events may leave.
        before_send: (event) => {
          if (!event) return null;
          if (!(GAME_EVENTS as readonly string[]).includes(event.event)) return onLanding ? event : null;
          // The address holds the room number, which lets anyone join.
          for (const name of ["$current_url", "$pathname", "$referrer", "title"]) delete event.properties[name];
          return event;
        },
        capture_pageview: false, // sent by landingOpened, each time the page opens
        capture_pageleave: true,
        // These would keep working in the background during a match.
        disable_session_recording: true,
        disable_surveys: true,
        capture_performance: false,
        capture_heatmaps: false,
        capture_dead_clicks: false,
        capture_exceptions: false,
        advanced_disable_flags: true,
      });
      return (loaded = posthog);
    })
    .catch(() => null); // blocked or offline: the game works without it
  return loading;
}

/** Returns what to call when the landing page closes. */
export function landingOpened(): () => void {
  let closed = false;
  onLanding = true;
  void load().then((posthog) => {
    if (!closed) posthog?.capture("$pageview");
  });
  return () => {
    closed = true;
    onLanding = false;
  };
}

function send(event: GameEvent, properties: Record<string, unknown>, closing = false) {
  // A closing page can't wait for anything.
  if (closing) loaded?.capture(event, properties, { transport: "sendBeacon", send_instantly: true });
  else void load().then((posthog) => posthog?.capture(event, properties));
}

// ── The visit to an arena ───────────────────────────────────────────────────

const COUNTED = "vynix.countedRun";
let visit: { enteredAt: number; kills: number; deaths: number; about: Record<string, unknown> } | null = null;

const secondsIn = (v: NonNullable<typeof visit>) => Math.round((Date.now() - v.enteredAt) / 1000);

/** The server says we are in. Also called after every reconnect, which changes nothing. */
export function visitStarted(roomId: string) {
  if (visit) return;
  const run = currentRun();
  const id = `${run?.boot}:${roomId}`;
  let resumed = false;
  try {
    resumed = sessionStorage.getItem(COUNTED) === id;
    sessionStorage.setItem(COUNTED, id);
  } catch {
    // Storage blocked: a refresh looks like a new visit.
  }
  // Only guests have a token (see lib/run).
  visit = {
    enteredAt: Date.now(), kills: 0, deaths: 0,
    about: { arena: run?.custom ? "player-made" : "public", guest: !!run?.resumeToken, resumed },
  };
  send("arena_entered", visit.about);
}

export function countKill() {
  if (visit && ++visit.kills === 1) send("first_kill", { ...visit.about, seconds: secondsIn(visit) });
}

export function countDeath() {
  if (visit && ++visit.deaths === 1) send("first_death", { ...visit.about, seconds: secondsIn(visit) });
}

/**
 * "page closed" may turn out to be a refresh: then a second arena_entered
 * follows, with `resumed`, and counts from there.
 */
export function visitEnded(reason: "left" | "lost" | "page closed") {
  if (!visit) return;
  const { about, kills, deaths } = visit;
  const seconds = secondsIn(visit);
  visit = null;
  const closing = reason === "page closed";
  if (!closing) {
    try {
      sessionStorage.removeItem(COUNTED);
    } catch {
      // Nothing stored.
    }
  }
  send("visit_ended", { ...about, reason, seconds, kills, deaths }, closing);
}
