// Turns one step's raw numbers into a line of the results table.
// node report.mjs <step dir> <rooms>   (run.sh prints the header)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const [dir, rooms] = process.argv.slice(2);
const bots = readdirSync(dir).filter((f) => /^bots-\d+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(`${dir}/${f}`)));
const from = Math.max(...bots.map((b) => b.startedAt));
const to = Math.min(...bots.map((b) => b.endedAt));
const samples = readFileSync(`${dir}/server.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((s) => s.t > from + 1000 && s.t <= to);

const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const at = (list, p) => list.sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))];
const total = (key) => bots.reduce((sum, b) => sum + b[key], 0);
const seconds = bots[0].seconds;
const result = {
  rooms: +rooms,
  players: total('players'),
  cpuAvg: mean(samples.map((s) => s.cpu)),
  cpuPeak: Math.max(...samples.map((s) => s.cpu)),
  ramAvg: mean(samples.map((s) => s.rssMb)),
  ramPeak: Math.max(...samples.map((s) => s.rssMb)),
  lagP99: at(samples.map((s) => s.lagP99), 0.5), // a typical second's
  lagMax: Math.max(...samples.map((s) => s.lagMax)),
  replyP50: at(bots.flatMap((b) => b.pings), 0.5),
  replyP95: at(bots.flatMap((b) => b.pings), 0.95),
  inPerS: total('sent') / seconds,
  outPerS: total('received') / seconds,
  // The dead send nothing, as in the real client.
  movesPerLivingPlayerPerS: total('moves') / (total('aliveMs') / 1000),
  fireballs: total('fireballs'), stomps: total('stomps'), deaths: total('deaths'),
  disconnects: total('disconnects'), corrections: total('corrections'),
  busiestBotProcessCpu: Math.max(...bots.map((b) => b.cpu)),
};
writeFileSync(`${dir}/result.json`, JSON.stringify(result, null, 2));
const n = (x, digits = 0) => x.toFixed(digits);
console.log(`| ${rooms} | ${result.players} | ${n(result.cpuAvg)}% / ${n(result.cpuPeak)}% | ${n(result.ramAvg)} / ${n(result.ramPeak)} MB | ${n(result.lagP99, 1)} / ${n(result.lagMax, 1)} ms | ${n(result.replyP50, 1)} / ${n(result.replyP95, 1)} ms | ${n(result.inPerS)} | ${n(result.outPerS)} |`);
if (result.corrections) console.log(`  ! ${result.corrections} moves were refused: the movement check is too strict.`);
if (result.disconnects) console.log(`  ! ${result.disconnects} players were disconnected.`);
if (result.busiestBotProcessCpu > 80) console.log(`  ! A bot process used ${n(result.busiestBotProcessCpu)}% of a core: the bots, not the server, may be the limit.`);
