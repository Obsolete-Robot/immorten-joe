# immorten-joe

Discord bot service running under the `gastown` user.

## Commands

- `/ping` — health check
- `/status` — basic runtime status

## Runtime setup

Token is loaded from:

- `DISCORD_BOT_TOKEN` env var, or
- `TOKEN_FILE` path (default: `~/.config/immorten-joe/discord-token`)

## Run locally

```bash
npm install
npm start
```

## Systemd

Service unit: `immorten-joe.service`
