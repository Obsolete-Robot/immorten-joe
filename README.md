# immorten-joe

Discord bot service running under the `gastown` user.

## Slash commands

### Basic
- `/ping` — health check
- `/status` — bot process runtime status

### Service (admin only)
- `/service_status` — systemd status for immorten-joe
- `/service_logs` — recent service logs
- `/service_restart` — restart service

### Gastown (admin only)
- `/doctor [fix]`
- `/rig list`
- `/rig add name repo`
- `/crew add name rig`
- `/mayor status`
- `/mayor start [agent]`
- `/mayor stop`
- `/agents`
- `/ready`
- `/trail`
- `/convoy list`
- `/convoy create title issues [notify] [human]`
- `/bead create title [priority]`
- `/sling bread rig [agent]`
- `/up`
- `/down`

## Runtime setup

Token is loaded from:

- `DISCORD_BOT_TOKEN` env var, or
- `TOKEN_FILE` path (default: `~/.config/immorten-joe/discord-token`)

Optional env:

- `BOT_ADMIN_IDS` — comma-separated Discord user IDs allowed to run admin commands (defaults to David's ID)
- `DISCORD_GUILD_ID` — if set, slash commands sync to one guild for faster updates
- `GT_TOWN_ROOT` — Gastown workspace root (default: `/home/gastown/gt`)
- `GT_BIN` — path to `gt` binary (default: `/home/gastown/.local/bin/gt`)
- `BD_BIN` — path to `bd` binary (default: `/home/gastown/.local/bin/bd`)
- `WATCH_FILE` — path to watch state file (default: `/home/gastown/.config/immorten-joe/watchlist.json`)
- `WATCH_INTERVAL_MS` — poll interval for bead updates (default: `60000`)

## Run locally

```bash
npm install
npm start
```

## Systemd

Service unit: `immorten-joe.service`


### Auto notifications

When you run `/sling ...`, Immorten Joe now auto-watches that bead and posts updates when:

- the bead is **closed** (done)
- the bead gets a failure-like label (`failed`, `error`, `blocked`, `stuck`)

Updates are posted in the same channel (with DM fallback).
