const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const {
  Client,
  GatewayIntentBits,
  Events,
  REST,
  Routes,
  SlashCommandBuilder,
} = require('discord.js');

const DEFAULT_ADMIN = '715260969223454730';
const ADMIN_IDS = (process.env.BOT_ADMIN_IDS || DEFAULT_ADMIN)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function tokenFromSources() {
  if (process.env.DISCORD_BOT_TOKEN && process.env.DISCORD_BOT_TOKEN.trim()) {
    return process.env.DISCORD_BOT_TOKEN.trim();
  }

  const tokenFile = process.env.TOKEN_FILE || path.join(os.homedir(), '.config/immorten-joe/discord-token');
  if (fs.existsSync(tokenFile)) {
    return fs.readFileSync(tokenFile, 'utf8').trim();
  }

  throw new Error('Missing bot token. Set DISCORD_BOT_TOKEN or TOKEN_FILE.');
}

function requireAdmin(interaction) {
  if (ADMIN_IDS.includes(interaction.user.id)) return true;
  interaction.reply({
    content: '🚫 You are not allowed to run host-control commands.',
    ephemeral: true,
  }).catch(() => {});
  return false;
}

function runCommand(cmd, args, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error((stderr || err.message || 'Command failed').trim()));
        return;
      }
      resolve((stdout || stderr || '').trim());
    });
  });
}

function formatAsCodeBlock(title, text) {
  const content = (text || '(no output)').replace(/```/g, '```\u200b');
  const max = 1800;
  const clipped = content.length > max ? `${content.slice(0, max)}\n…(truncated)` : content;
  return `**${title}**\n\`\`\`\n${clipped}\n\`\`\``;
}

async function syncCommands(token, clientId, guildId) {
  const commands = [
    new SlashCommandBuilder().setName('ping').setDescription('Health check'),
    new SlashCommandBuilder().setName('status').setDescription('Show bot runtime status'),
    new SlashCommandBuilder().setName('service_status').setDescription('Show immorten-joe systemd status (admin only)'),
    new SlashCommandBuilder().setName('service_logs').setDescription('Show recent immorten-joe logs (admin only)'),
    new SlashCommandBuilder().setName('service_restart').setDescription('Restart immorten-joe service (admin only)'),
  ].map((c) => c.toJSON());

  const rest = new REST({ version: '10' }).setToken(token);

  if (guildId) {
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: commands });
    console.log(`[immorten-joe] Synced guild slash commands to ${guildId}`);
  } else {
    await rest.put(Routes.applicationCommands(clientId), { body: commands });
    console.log('[immorten-joe] Synced global slash commands');
  }
}

async function main() {
  const token = tokenFromSources();
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  client.once(Events.ClientReady, async (readyClient) => {
    console.log(`[immorten-joe] Online as ${readyClient.user.tag}`);
    try {
      await syncCommands(token, readyClient.user.id, process.env.DISCORD_GUILD_ID || '');
    } catch (err) {
      console.error('[immorten-joe] Command sync failed:', err.message);
    }
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    if (interaction.commandName === 'ping') {
      await interaction.reply({ content: '🏜️ Immorten Joe online.', ephemeral: true });
      return;
    }

    if (interaction.commandName === 'status') {
      const upSec = Math.floor(process.uptime());
      const memMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
      await interaction.reply({
        content: `🏜️ Host: ${os.hostname()}\nUptime: ${upSec}s\nRSS: ${memMb}MB`,
        ephemeral: true,
      });
      return;
    }

    if (interaction.commandName === 'service_status') {
      if (!requireAdmin(interaction)) return;
      await interaction.deferReply({ ephemeral: true });
      try {
        const output = await runCommand('sudo', ['-n', '/usr/bin/systemctl', 'status', 'immorten-joe.service', '--no-pager']);
        await interaction.editReply({ content: formatAsCodeBlock('immorten-joe.service status', output) });
      } catch (err) {
        await interaction.editReply({ content: `❌ Failed to read status: ${err.message}` });
      }
      return;
    }

    if (interaction.commandName === 'service_logs') {
      if (!requireAdmin(interaction)) return;
      await interaction.deferReply({ ephemeral: true });
      try {
        const output = await runCommand('sudo', ['-n', '/usr/bin/journalctl', '-u', 'immorten-joe', '-n', '80', '--no-pager']);
        await interaction.editReply({ content: formatAsCodeBlock('immorten-joe recent logs', output) });
      } catch (err) {
        await interaction.editReply({ content: `❌ Failed to read logs: ${err.message}` });
      }
      return;
    }

    if (interaction.commandName === 'service_restart') {
      if (!requireAdmin(interaction)) return;
      await interaction.reply({
        content: '♻️ Restarting immorten-joe.service now. I may disappear for a few seconds.',
        ephemeral: true,
      });

      setTimeout(() => {
        const child = spawn('sudo', ['-n', '/usr/bin/systemctl', 'restart', 'immorten-joe.service'], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
      }, 500);
      return;
    }
  });

  await client.login(token);
}

main().catch((err) => {
  console.error('[immorten-joe] Fatal startup error:', err);
  process.exit(1);
});
