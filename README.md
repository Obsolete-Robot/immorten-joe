# immorten-joe

Discord bot service running under the `gastown` user.

## Slash commands

- `/ping` — health check
- `/status` — bot process runtime status
- `/service_status` — systemd status for immorten-joe (admin only)
- `/service_logs` — recent service logs (admin only)
- `/service_restart` — restart service (admin only)

## Runtime setup

Token is loaded from:

- `DISCORD_BOT_TOKEN` env var, or
- `TOKEN_FILE` path (default: `~/.config/immorten-joe/discord-token`)

Optional env:

- `BOT_ADMIN_IDS` — comma-separated Discord user IDs allowed to run admin commands (defaults to David's ID)
- `DISCORD_GUILD_ID` — if set, slash commands sync to one guild for faster updates

## Run locally

```bash
npm install
npm start
```

## Systemd

Service unit: `immorten-joe.service`
