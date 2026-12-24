// Starts a built game server for the load test: the real one, with the limits on
// rooms and players lifted, reporting on itself once a second.
// Run by run.sh: node serve.cjs <build dir> <metrics file>
const { appendFileSync } = require('node:fs');
const { join } = require('node:path');
const { monitorEventLoopDelay } = require('node:perf_hooks');

const [build, metrics] = process.argv.slice(2);

// Before anything else loads: the server reads these when a room is made or joined.
const limits = require(join(build, 'server/src/game/rooms/rooms.constants.js'));
limits.MAX_CUSTOM_PLAYERS = Infinity;
limits.MAX_OPEN_ROOMS = Infinity;
limits.MAX_SERVER_PLAYERS = Infinity;

const lag = monitorEventLoopDelay({ resolution: 10 });
lag.enable();
let cpu = process.cpuUsage();
let at = process.hrtime.bigint();
setInterval(() => {
  const now = process.hrtime.bigint();
  const used = process.cpuUsage(cpu);
  const memory = process.memoryUsage();
  const ms = (n) => +(n / 1e6).toFixed(2);
  appendFileSync(metrics, JSON.stringify({
    t: Date.now(),
    cpu: +(((used.user + used.system) * 1000 / Number(now - at)) * 100).toFixed(1), // % of one core
    rssMb: +(memory.rss / 1048576).toFixed(1),
    heapMb: +(memory.heapUsed / 1048576).toFixed(1),
    // The timer itself takes 10 ms; the rest is waiting for the server to get to it.
    lagP99: Math.max(0, +(ms(lag.percentile(99)) - 10).toFixed(2)),
    lagMax: Math.max(0, +(ms(lag.max) - 10).toFixed(2)),
  }) + '\n');
  cpu = process.cpuUsage();
  at = now;
  lag.reset();
}, 1000).unref();

require(join(build, 'server/src/main.js'));
