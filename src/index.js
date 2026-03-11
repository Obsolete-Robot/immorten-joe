const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  Client,
  GatewayIntentBits,
  Events,
  REST,
  Routes,
  SlashCommandBuilder,
} = require('discord.js');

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

async function syncCommands(token, clientId, guildId) {
  const commands = [
    new SlashCommandBuilder().setName('ping').setDescription('Health check'),
    new SlashCommandBuilder().setName('status').setDescription('Show bot runtime status')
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
    }
  });

  await client.login(token);
}

main().catch((err) => {
  console.error('[immorten-joe] Fatal startup error:', err);
  process.exit(1);
});
