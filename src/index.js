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

const GT_ROOT = process.env.GT_TOWN_ROOT || '/home/gastown/gt';
const GT_BIN = process.env.GT_BIN || '/home/gastown/.local/bin/gt';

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

function stripAnsi(s) {
  return s.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '');
}

function requireAdmin(interaction) {
  if (ADMIN_IDS.includes(interaction.user.id)) return true;
  interaction.reply({
    content: '🚫 You are not allowed to run host-control commands.',
    ephemeral: true,
  }).catch(() => {});
  return false;
}

function runCommand(cmd, args, options = {}) {
  const { timeoutMs = 15000, cwd = undefined } = options;
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, maxBuffer: 1024 * 1024, cwd },
      (err, stdout, stderr) => {
        const merged = (stdout || stderr || '').trim();
        if (err) {
          reject(new Error(stripAnsi((stderr || merged || err.message || 'Command failed').trim())));
          return;
        }
        resolve(stripAnsi(merged));
      },
    );
  });
}

function runGt(args, timeoutMs = 30000) {
  return runCommand(GT_BIN, args, { timeoutMs, cwd: GT_ROOT });
}

function formatAsCodeBlock(title, text) {
  const content = (text || '(no output)').replace(/```/g, '```\u200b');
  const max = 1800;
  const clipped = content.length > max ? `${content.slice(0, max)}\n…(truncated)` : content;
  return `**${title}**\n\`\`\`\n${clipped}\n\`\`\``;
}

function validateSimpleName(value, label) {
  if (!/^[a-zA-Z0-9._-]{1,40}$/.test(value)) {
    throw new Error(`${label} must match [a-zA-Z0-9._-] and be <= 40 chars.`);
  }
}

function validateRepoUrl(repo) {
  const ok = /^(https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\.git)?|git@github\.com:[\w.-]+\/[\w.-]+(?:\.git)?)$/.test(repo);
  if (!ok) {
    throw new Error('repo must be a GitHub URL (https://github.com/owner/repo(.git) or git@github.com:owner/repo.git)');
  }
}

function parseIssueList(raw) {
  return (raw || '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 25);
}

async function syncCommands(token, clientId, guildId) {
  const commands = [
    new SlashCommandBuilder().setName('ping').setDescription('Health check'),
    new SlashCommandBuilder().setName('status').setDescription('Show bot runtime status'),

    new SlashCommandBuilder().setName('service_status').setDescription('Show immorten-joe systemd status (admin only)'),
    new SlashCommandBuilder().setName('service_logs').setDescription('Show recent immorten-joe logs (admin only)'),
    new SlashCommandBuilder().setName('service_restart').setDescription('Restart immorten-joe service (admin only)'),

    new SlashCommandBuilder().setName('gt_status').setDescription('Gastown status (admin only)'),
    new SlashCommandBuilder()
      .setName('gt_doctor')
      .setDescription('Run Gastown doctor (admin only)')
      .addBooleanOption((o) => o.setName('fix').setDescription('Run doctor with --fix').setRequired(false)),

    new SlashCommandBuilder().setName('gt_rig_list').setDescription('List Gastown rigs (admin only)'),
    new SlashCommandBuilder()
      .setName('gt_rig_add')
      .setDescription('Add a rig: name + GitHub repo URL (admin only)')
      .addStringOption((o) => o.setName('name').setDescription('Rig name').setRequired(true))
      .addStringOption((o) => o.setName('repo').setDescription('GitHub repo URL').setRequired(true)),

    new SlashCommandBuilder()
      .setName('gt_crew_add')
      .setDescription('Add a crew workspace (admin only)')
      .addStringOption((o) => o.setName('name').setDescription('Crew name').setRequired(true))
      .addStringOption((o) => o.setName('rig').setDescription('Rig name').setRequired(true)),

    new SlashCommandBuilder().setName('gt_mayor_status').setDescription('Mayor status (admin only)'),
    new SlashCommandBuilder()
      .setName('gt_mayor_start')
      .setDescription('Start Mayor session (admin only)')
      .addStringOption((o) => o.setName('agent').setDescription('Optional agent (claude/codex/gemini/etc)').setRequired(false)),
    new SlashCommandBuilder().setName('gt_mayor_stop').setDescription('Stop Mayor session (admin only)'),

    new SlashCommandBuilder().setName('gt_agents').setDescription('List active Gastown agents (admin only)'),
    new SlashCommandBuilder().setName('gt_ready').setDescription('Show ready work items (admin only)'),
    new SlashCommandBuilder().setName('gt_trail').setDescription('Show recent agent activity (admin only)'),

    new SlashCommandBuilder().setName('gt_convoy_list').setDescription('List convoys (admin only)'),
    new SlashCommandBuilder()
      .setName('gt_convoy_create')
      .setDescription('Create convoy with bead IDs (admin only)')
      .addStringOption((o) => o.setName('title').setDescription('Convoy title').setRequired(true))
      .addStringOption((o) => o.setName('issues').setDescription('Bead IDs, comma or space separated').setRequired(true))
      .addBooleanOption((o) => o.setName('notify').setDescription('Pass --notify').setRequired(false))
      .addBooleanOption((o) => o.setName('human').setDescription('Pass --human').setRequired(false)),

    new SlashCommandBuilder()
      .setName('gt_sling')
      .setDescription('Assign a bead to a rig/agent (admin only)')
      .addStringOption((o) => o.setName('bead').setDescription('Bead ID (e.g. gt-abc12)').setRequired(true))
      .addStringOption((o) => o.setName('rig').setDescription('Rig name').setRequired(true))
      .addStringOption((o) => o.setName('agent').setDescription('Optional agent override').setRequired(false)),

    new SlashCommandBuilder().setName('gt_up').setDescription('Start Gastown services (admin only)'),
    new SlashCommandBuilder().setName('gt_down').setDescription('Stop Gastown services (admin only)'),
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

async function runGtInteraction(interaction) {
  const name = interaction.commandName;
  let args = [];
  let timeout = 45000;

  switch (name) {
    case 'gt_status':
      args = ['status'];
      break;

    case 'gt_doctor': {
      const fix = interaction.options.getBoolean('fix') || false;
      args = ['doctor'];
      if (fix) {
        args.push('--fix');
        timeout = 120000;
      }
      break;
    }

    case 'gt_rig_list':
      args = ['rig', 'list'];
      break;

    case 'gt_rig_add': {
      const rig = interaction.options.getString('name', true).trim();
      const repo = interaction.options.getString('repo', true).trim();
      validateSimpleName(rig, 'rig name');
      validateRepoUrl(repo);
      args = ['rig', 'add', rig, repo];
      timeout = 90000;
      break;
    }

    case 'gt_crew_add': {
      const crew = interaction.options.getString('name', true).trim();
      const rig = interaction.options.getString('rig', true).trim();
      validateSimpleName(crew, 'crew name');
      validateSimpleName(rig, 'rig name');
      args = ['crew', 'add', crew, '--rig', rig];
      timeout = 90000;
      break;
    }

    case 'gt_mayor_status':
      args = ['mayor', 'status'];
      break;

    case 'gt_mayor_start': {
      const agent = (interaction.options.getString('agent') || '').trim();
      args = ['mayor', 'start'];
      if (agent) args.push('--agent', agent);
      timeout = 90000;
      break;
    }

    case 'gt_mayor_stop':
      args = ['mayor', 'stop'];
      break;

    case 'gt_agents':
      args = ['agents'];
      break;

    case 'gt_ready':
      args = ['ready'];
      break;

    case 'gt_trail':
      args = ['trail'];
      break;

    case 'gt_convoy_list':
      args = ['convoy', 'list'];
      break;

    case 'gt_convoy_create': {
      const title = interaction.options.getString('title', true).trim();
      const rawIssues = interaction.options.getString('issues', true).trim();
      const notify = interaction.options.getBoolean('notify') || false;
      const human = interaction.options.getBoolean('human') || false;
      const issues = parseIssueList(rawIssues);
      if (!issues.length) throw new Error('Provide at least one bead/issue ID in `issues`.');
      args = ['convoy', 'create', title, ...issues];
      if (notify) args.push('--notify');
      if (human) args.push('--human');
      timeout = 90000;
      break;
    }

    case 'gt_sling': {
      const bead = interaction.options.getString('bead', true).trim();
      const rig = interaction.options.getString('rig', true).trim();
      const agent = (interaction.options.getString('agent') || '').trim();
      validateSimpleName(rig, 'rig name');
      args = ['sling', bead, rig];
      if (agent) args.push('--agent', agent);
      timeout = 90000;
      break;
    }

    case 'gt_up':
      args = ['up'];
      timeout = 120000;
      break;

    case 'gt_down':
      args = ['down'];
      timeout = 120000;
      break;

    default:
      throw new Error(`Unknown gt command: ${name}`);
  }

  const output = await runGt(args, timeout);
  return { args, output };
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
        content: `🏜️ Host: ${os.hostname()}\nUptime: ${upSec}s\nRSS: ${memMb}MB\nGT root: ${GT_ROOT}`,
        ephemeral: true,
      });
      return;
    }

    if (interaction.commandName.startsWith('gt_')) {
      if (!requireAdmin(interaction)) return;
      await interaction.deferReply({ ephemeral: true });
      try {
        const { args, output } = await runGtInteraction(interaction);
        await interaction.editReply({
          content: formatAsCodeBlock(`gt ${args.join(' ')}`, output),
        });
      } catch (err) {
        await interaction.editReply({ content: `❌ gt command failed: ${err.message}` });
      }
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
