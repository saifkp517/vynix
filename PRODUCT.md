# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary users are casual browser gamers: people who want a quick, free first-person/third-person
shooter in a browser tab with no install, playing short sessions between other things. They arrive
from a link or a search, expect to be in a match within seconds, and judge the product in the
first minute on how it *feels* to move and shoot. A secondary audience of competitive .io-shooter
players (Krunker, Shell Shockers) is served by the retention layer — abilities and in-match
scores — but the design target is casual-first.

## Product Purpose

Zentra is a browser-based multiplayer third-person arena shooter set on a forest map: real-time
PvP with AI bots filling empty slots so a match always starts immediately. It exists to deliver a
console-grade shooter feel on the open web with zero friction. Success is a player going from
landing to an in-match kill without ever noticing the client is "just a website," then coming
back.

## Positioning

Console-grade 3D feel delivered entirely in-browser: a genuine third-person camera/aim-ray
controller, physics-based movement with multi-pass collision and rebound, ADS scope with FOV
zoom, and server-authoritative hit registration with lag compensation and terrain/canopy shot
occlusion. Competing .io shooters trade fidelity for reach; Zentra's claim is that it does not —
the movement, aiming, and hit-reg feel like a native game while still being a URL. Instant
bot-filled matchmaking (solo player always gets a full room, bots running the same physics and
FSM as real players) is a supporting differentiator.

## Operating Context

- Played in a desktop browser with keyboard + mouse; pointer-lock is engaged during a match.
- Two surfaces today: the lobby/loadout menu (`client/app/page.tsx`) and the in-match arena
  (`client/app/forest/[id]/page.tsx`), which renders a React Three Fiber scene with an HUD
  overlay (health, ability cooldown, kill feed, ping, scoreboard).
- Match lifecycle: land → "Find Match" → lobby fills (real players + bots, there from the start) →
  10-minute match → game over. Results are saved for logged-in players only, and not shown anywhere yet.
- Accounts are optional (username + password, no email, no password reset). Guests play with a callsign
  that defaults to a random `Guest_` name; a logged-in player's callsign is their username.
- In-match key affordances players are taught via lobby tips: Q for invincibility ability,
  right-click for the red-dot / ADS scope, canopy-jumping for ambushes, health
  regen when out of combat.

### Game home screen (`/`)

The surface Impeccable is used for, and the goal there is how it looks: it should sell the same mood as the
arena, a moonlit forest with fireballs and slams. The other menu screens
and the tutorial panels share its look. Leave the match and `/stats` alone unless asked.

- **Keep:** Find match, the mode choice, private match, the draggable ball, the daily leaderboard line, callsign and
  login, the tutorial offer, returning to a run, and the searching and error states.
- **Code:** `client/components/lobby/HomeScreen.tsx`, `client/components/menu/`, `client/app/page.tsx`.

## Capabilities and Constraints

- Existing stack: Next.js 15 (canary) App Router, React 19, React Three Fiber / drei / rapier,
  Tailwind v4, Radix primitives, framer-motion, GSAP, Zustand, socket.io-client.
  Design work extends this stack rather than choosing one.
- All client–server traffic is a single socket.io connection multiplexing ~11 event flows. The
  server's memory holds match state. Accounts and logged-in players' match results
  (kills, deaths, assists, score) are kept in SQLite; no endpoint or screen exposes results yet.
- No horizontal scaling: the server's spatial grid and lag-comp history are single-process
  memory. This caps concurrent load and is a known architectural limit, not a design concern
  directly, but it bounds how many "live players online" style numbers can ever be real.
- Grenades and the sniper-scope FOV zoom are client-only: grenades are not visible to or
  damaging for other players today. Do not imply grenade multiplayer.
- **Two attacks**, both for everyone (no roles): the fireball (a direct hit does 100, a kill from normal health, from any distance and 300 at level 3; splash very little; the blast widens with distance flown)
  and the slam (hits everyone in a wide circle, the closest hardest, more the farther you drop). They share one mana bar: 5 for a fireball, 15 for a slam. Bots use both.
- **Potions**, drawn as spinning, hovering boxes with a soft glow in their colour; coming within 8 units pulls it in fast, like a magnet. A death drops health (green)
  boxes, +25 each, more for a higher-level victim; they vanish after 20 s. **Everyone stacks health**: players take every health box, with no limit,
  and each extra hundred shows as a dot above their bar (above 5, one dot and "x7"), for everyone to see. A direct hit takes 100 (300 from a level 3 player), so a stack is a
  string of extra lives. When a player with a stack dies, a quarter of the biggest stack they had spills as extra, bigger boxes (at most 8); the rest is gone, so health stays scarce.
  There are no mana boxes (mana refills by itself and from shield blocks). Map boxes give
  10 s of speed (yellow), poisoning attacks (purple; the damage rises as numbers from the victim, seen from any distance) or immunity to damage (red). Bots use them by the same rules.
- **Friends** (logged-in players): requests by username, online status, joining a room a friend hosts.
- **Player-made rooms**: a logged-in host picks 5, 10, 15 or 20 minutes and public or private. Public rooms
  are listed for everyone, along with running quick matches (bots counted separately); private ones admit only the host's friends. No bots, so 2 players are needed to
  start. Limits: 20 players a room, 10 open rooms, 30 players across player-made rooms (server CPU).
- **Teams**, picked next to Find Match or by the host of a room: Blue against Orange, up to 10 each. Quick matches are
  3 v 3 or more, with bots keeping the sides even. In player-made rooms, players switch sides in the waiting room; uneven sides are allowed. Teammates can't hurt each other and show a green bar, and their name shows from anywhere on the map;
  enemies keep the nameless red bar. The team with the most points wins, and equal points are a draw.
- A guest's **callsign** is not persisted: a page reload picks a new default. Names that belong to an
  account can't be used by guests.

## Brand Commitments

- Player-facing name is **Zentra**, styled **Zentra.io** (the `.io` in the orbs' amber).
  "Vynix" is the internal repo name / codename only and must not appear in player-facing UI.
- The menu's backdrop is the arena itself at night, rendered by the game (`client/public/images/arena-night.webp`,
  and `arena-night-tall.webp` for upright phones), with the live ball standing in its orb's light.
- The forest map itself (baked vegetation in `client/public/POS.json`, canopy/terrain geometry
  in `shared/treeConstants.ts`) is the established in-game visual world.
- Voice in existing copy is terse and game-native ("Enter the arena", "Choose a callsign...",
  "Find Match"). Not confirmed as binding, but it is the current register.

## Evidence on Hand

- Working game client and server; two live deploy origins referenced in code
  (`vynix-kohl.vercel.app`, `zentra-io.vercel.app`).
- Match results exist only for logged-in players, from when accounts were added; kills include bots.
- No testimonials, player-count claims, press, reviews, or benchmark numbers exist — future
  work must not fabricate "N players online", "trusted by", ratings, or similar social proof.
- Leaderboard is deliberately unbuilt and shown as "Coming Soon" / post-beta.
- `docs/engineering-log.md` and `ARCHITECTURE.md` are the authoritative system references.

## Product Principles

1. **First minute is everything.** The casual player judges Zentra on movement and shooting
   feel before reading a word. Design must get them into a match fast and never make the client
   feel like a web page.
2. **Instant match, always.** No dead "waiting for players" state in practice — bots fill the
   gap. UI should promise and reflect immediacy.
3. **Feel over spectacle.** The differentiator is fidelity of control and hit-reg, not flashy
   menus. In-match HUD serves readability and reaction time first.
4. **Honest beta.** Unbuilt features are shown as unbuilt; no fake stats, ranks, or social proof.
5. **Accounts stay optional.** Guests can always play straight away; never put sign-up in front of a match.

## Accessibility & Inclusion

No product-specific standard has been established. General baseline applies (keyboard operability
of menus, sufficient contrast on the HUD over a busy 3D scene, motion restraint on menu
transitions).
