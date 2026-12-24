#!/usr/bin/env bash
# How much CPU and RAM the game server uses with 1, 5 and 10 rooms of 10 players.
#
#   server/scripts/loadtest/run.sh            # 1, 5 and 10 rooms
#   server/scripts/loadtest/run.sh 3 8        # those numbers of rooms
#   SEND_MS=16 MEASURE_S=60 server/scripts/loadtest/run.sh 5
#
# The players are the game's own bots, over real connections (see bots.ts). It uses
# its own Redis, database and build, all thrown away: no running server is touched.
# Settings: PLAYERS (a room, 10), SEND_MS (50), WARMUP_S (8), MEASURE_S (30).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../.."
steps=("$@"); [ $# -gt 0 ] || steps=(1 5 10)
export PLAYERS=${PLAYERS:-10} SEND_MS=${SEND_MS:-50} WARMUP_S=${WARMUP_S:-8} MEASURE_S=${MEASURE_S:-30}
port=4100 redis_port=6390
rooms_per_process=2

# Inside node_modules so the build finds its packages, and git ignores it.
work=$PWD/node_modules/.cache/loadtest
rm -rf "$work"; mkdir -p "$work"

# The server gets cores to itself, as it would away from its players.
cpus=$(nproc)
if [ "$cpus" -ge 8 ]; then on_server="taskset -c 0,1" on_redis="taskset -c 2,3" on_bots="taskset -c 4-$((cpus - 1))"
else on_server="" on_redis="" on_bots=""; echo "Fewer than 8 CPUs: the bots will compete with the server."; fi

pids=()
stop() { [ ${#pids[@]} -eq 0 ] || kill "${pids[@]}" 2>/dev/null || true; wait 2>/dev/null || true; pids=(); }
trap stop EXIT
trap 'exit 130' INT TERM

for p in $port $redis_port; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then echo "Port $p is in use."; exit 1; fi
done

echo "Building the server..."
node_modules/.bin/tsc -p tsconfig.build.json --outDir "$work/build" --incremental false --declaration false

echo
echo "$PLAYERS players a room, a position every $SEND_MS ms, measured for $MEASURE_S s. 100% CPU is one full core."
echo
echo "| Rooms | Players | CPU avg / peak | RAM avg / peak | Server delay typical / worst | Reply time median / 95th | Messages in/s | Messages out/s |"
echo "|---|---|---|---|---|---|---|---|"

for rooms in "${steps[@]}"; do
  dir=$work/$rooms-rooms; mkdir -p "$dir"

  $on_redis redis-server --port $redis_port --bind 127.0.0.1 --save '' --appendonly no >"$dir/redis.log" 2>&1 &
  pids+=($!)
  until redis-cli -p $redis_port ping >/dev/null 2>&1; do sleep 0.1; done

  # The same settings as the VPS (deploy/setup-vps.sh).
  NODE_ENV=production PORT=$port REDIS_URL=redis://127.0.0.1:$redis_port ACCOUNTS_DB=$dir/accounts.sqlite \
    $on_server node --max-old-space-size=128 "$here/serve.cjs" "$work/build" "$dir/server.jsonl" >"$dir/server.log" 2>&1 &
  server=$!; pids+=($server)
  until (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; do
    kill -0 $server 2>/dev/null || { echo "The server did not start:"; tail -20 "$dir/server.log"; exit 1; }
    sleep 0.2
  done

  bots=() ; n=0
  for ((first = 0; first < rooms; first += rooms_per_process)); do
    mine=$((rooms - first < rooms_per_process ? rooms - first : rooms_per_process))
    mkfifo "$dir/go-$n"
    NODE_ENV=production URL=http://127.0.0.1:$port ROOMS=$mine FIRST_ROOM=$first OUT=$dir/bots-$n.json \
      $on_bots node --import tsx "$here/bots.ts" <>"$dir/go-$n" >"$dir/bots-$n.log" 2>&1 &
    bots+=($!); pids+=($!); n=$((n + 1))
  done
  for ((i = 0; i < n; i++)); do
    until grep -q '^ready' "$dir/bots-$i.log"; do
      kill -0 "${bots[$i]}" 2>/dev/null || { echo "The bots failed:"; tail -20 "$dir/bots-$i.log"; exit 1; }
      sleep 0.2
    done
  done
  for ((i = 0; i < n; i++)); do echo go >"$dir/go-$i"; done
  for ((i = 0; i < n; i++)); do
    wait "${bots[$i]}" || { echo "The bots failed:"; tail -20 "$dir/bots-$i.log"; tail -20 "$dir/server.log"; exit 1; }
  done
  node "$here/report.mjs" "$dir" "$rooms"
  stop
done

echo
echo "Raw numbers and logs: $work (until the next run)"
