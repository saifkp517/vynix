# Zentra(Originally named Vynix) – Setup & Deployment Guide
![alt text](https://www.notion.so/image/attachment%3Abeaac051-7e7c-4a35-be68-a570f8f0d50a%3Aimage.png?table=block&id=2236a4af-6be5-80b8-b899-de3b49c13213&spaceId=9ac34708-1a91-43c9-8446-c0ed190e48ed&width=1420&userId=&cache=v2)

[demo](https://www.linkedin.com/feed/update/urn:li:activity:7433921645238599680/?originTrackingId=uW4oHzXnWy8S4j%2FgxzoGmw%3D%3D)


This guide explains how to run the project in **development** and **production** environments.

---

# 🚀 Development Setup

## 1. Requirements

On Linux, you need:

* Node.js / Bun
* Redis

Install Redis:

```bash
sudo apt update
sudo apt install redis-server -y
sudo systemctl enable redis
sudo systemctl start redis
```

---

## 2. Environment Variables

Create `server/.env`:

```env
REDIS_URL=redis://127.0.0.1:6379
```

### Notes

* `REDIS_URL` should point to your Redis server (default is localhost)

---

* `ACCOUNTS_DB` (optional) is the accounts database file; the default is `server/data/accounts.sqlite`

## 3. Run Development Server

```bash
npm run dev
```

This starts:

* REST API server
* Socket server

---

## Run Client (Frontend)

The frontend is located in the `client` folder.

```bash
cd client
npm install
```

### Development

```bash
npm run dev
```

### Production (local)

```bash
npm run build
npm start
```

> Make sure the backend server is running for socket connections.

---

# Production

* **Client:** Vercel deploys it on every push to `main`. `NEXT_PUBLIC_SOCKET_URL` points at the server.
* **Server:** `.github/workflows/server.yml` builds, tests and bundles it on GitHub, then uploads the
  bundle to the VPS over SSH. The VPS never installs or compiles anything during a deploy.

On the VPS the server is a systemd service, `vynix`, on port 4000. Releases live in
`/opt/vynix/releases`. If a new one doesn't come up healthy, the deploy fails and the previous one is
restored. A deploy restarts the server, which ends any match in progress.

## One-time setup

1. Run `deploy/setup-vps.sh "<deploy public key>"` as root on the VPS.
2. Point the domain at the VPS, run `deploy/setup-nginx.sh <domain>` there as root, then
   `certbot --nginx -d <domain>` for HTTPS.
3. In the GitHub repository settings, add the secrets `VPS_SSH_KEY` (the private key) and
   `VPS_KNOWN_HOSTS` (output of `ssh-keyscan <domain>`), and the variable `GAME_DOMAIN`. Deploys are
   skipped until the variable exists.

## Accounts database

Accounts, sessions and match results are in `/var/lib/vynix/accounts.sqlite`, which deploys don't touch.
A server set up before accounts existed needs `deploy/setup-vps.sh` run once more **before** deploying;
until then the game runs for guests only. Nothing backs this file up automatically. To copy it safely:

```bash
sqlite3 /var/lib/vynix/accounts.sqlite ".backup '/root/accounts-backup.sqlite'"
```

## Stats dashboard

`/stats` on the client shows average time a player spends in a match, average match length and data per
match. It is for the operator only: it needs a secret, `STATS_KEY`, and the game server refuses all stats requests
while it is unset. The page isn't linked from the game.

On the VPS, create the key in an environment file that `deploy/setup-vps.sh` already tells the service to read
(the script never writes it), then restart:

```bash
install -m 600 /dev/null /etc/vynix.env
echo "STATS_KEY=$(openssl rand -hex 24)" >> /etc/vynix.env
cat /etc/vynix.env            # the key to type into the page
systemctl restart vynix
```

A server set up before this existed needs `deploy/setup-vps.sh` run once more so the service reads the file.
Locally, put `STATS_KEY=...` in `server/.env`, run the server and client, and open `http://localhost:3000/stats`.
### Match replays

"Watch" beside a match under "Latest matches" plays it back in the browser: follow a player, look over their
shoulder or fly around, at 0.25x to 8x. Replays are in `replays/` next to the accounts database
(`/var/lib/vynix/replays` on the VPS), about 0.3 MB for a 10-minute match with a few players, more with 20. They hold
player names. They are deleted after 30 days, or oldest first past 300 MB. At most 3 matches are recorded
at once, to save memory; others show no replay. A server restart loses the replays of running matches.

Wrong keys are rate limited (10 per address per 15 minutes). The browser remembers the key until you use
"Forget key"; to change it, edit the file and restart.

## Operating it

```bash
systemctl status vynix
journalctl -u vynix -f
```
