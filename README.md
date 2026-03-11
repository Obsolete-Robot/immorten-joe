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

- `/gt_status`
- `/gt_doctor [fix:true|false]`
- `/gt_rig_list`
- `/gt_rig_add name:<rig> repo:<github-url>`
- `/gt_crew_add name:<crew> rig:<rig>`
- `/gt_mayor_status`
- `/gt_mayor_start [agent]`
- `/gt_mayor_stop`
- `/gt_agents`
- `/gt_ready`
- `/gt_trail`
- `/gt_convoy_list`
- `/gt_convoy_create title:<title> issues:<bead ids csv/space>`
- `/gt_sling bead:<id> rig:<rig> [agent]`
- `/gt_up`
- `/gt_down`

## Runtime setup

Token is loaded from:

- `DISCORD_BOT_TOKEN` env var, or
- `TOKEN_FILE` path (default: `~/.config/immorten-joe/discord-token`)

Optional env:

- `BOT_ADMIN_IDS` — comma-separated Discord user IDs allowed to run admin commands (defaults to David's ID)
- `DISCORD_GUILD_ID` — if set, slash commands sync to one guild for faster updates
- `GT_TOWN_ROOT` — Gastown workspace root (default: `/home/gastown/gt`)
- `GT_BIN` — path to `gt` binary (default: `/home/gastown/.local/bin/gt`)

## Run locally

```bash
npm install
npm start
```

## Systemd

Service unit: `immorten-joe.service`
