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
const BD_BIN = process.env.BD_BIN || '/home/gastown/.local/bin/bd';
const WATCH_FILE = process.env.WATCH_FILE || '/home/gastown/.config/immorten-joe/watchlist.json';
const WATCH_INTERVAL_MS = Number(process.env.WATCH_INTERVAL_MS || 60000);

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

function runBd(args, timeoutMs = 30000) {
  return runCommand(BD_BIN, args, { timeoutMs, cwd: GT_ROOT });
}

function chunkText(text, chunkSize = 1700) {
  const chunks = [];
  for (let i = 0; i < text.length; i += chunkSize) {
    chunks.push(text.slice(i, i + chunkSize));
  }
  return chunks.length ? chunks : ['(no output)'];
}

async function sendChunkedCodeReply(interaction, title, text) {
  const content = (text || '(no output)').replace(/```/g, '```\u200b');
  const rawChunks = chunkText(content, 1700);
  const maxChunks = 8;
  const chunks = rawChunks.slice(0, maxChunks);

  if (rawChunks.length > maxChunks) {
    chunks[maxChunks - 1] = `${chunks[maxChunks - 1]}\n…(truncated)`;
  }

  for (let i = 0; i < chunks.length; i += 1) {
    const label = chunks.length > 1 ? `${title} (part ${i + 1}/${chunks.length})` : title;
    const payload = {
      content: `**${label}**\n\`\`\`\n${chunks[i]}\n\`\`\``,
      ephemeral: true,
    };

    if (i === 0) {
      await interaction.editReply(payload);
    } else {
      await interaction.followUp(payload);
    }
  }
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


function ensureWatchDir() {
  fs.mkdirSync(path.dirname(WATCH_FILE), { recursive: true });
}

function loadWatchState() {
  ensureWatchDir();
  if (!fs.existsSync(WATCH_FILE)) return { watches: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(WATCH_FILE, 'utf8'));
    if (!parsed || !Array.isArray(parsed.watches)) return { watches: [] };
    return parsed;
  } catch {
    return { watches: [] };
  }
}

function saveWatchState(state) {
  ensureWatchDir();
  fs.writeFileSync(WATCH_FILE, JSON.stringify(state, null, 2));
}

function upsertWatch(watch) {
  const state = loadWatchState();
  const idx = state.watches.findIndex((w) => w.beadId === watch.beadId);
  const base = {
    beadId: watch.beadId,
    rig: watch.rig || '',
    requestedBy: watch.requestedBy,
    channelId: watch.channelId,
    guildId: watch.guildId || null,
    startedAt: new Date().toISOString(),
    lastStatus: null,
    notifiedFail: false,
  };

  if (idx >= 0) {
    state.watches[idx] = { ...state.watches[idx], ...base };
  } else {
    state.watches.push(base);
  }
  saveWatchState(state);
}

function removeWatch(beadId) {
  const state = loadWatchState();
  state.watches = state.watches.filter((w) => w.beadId !== beadId);
  saveWatchState(state);
}

function parseIssueFromJson(output) {
  try {
    const data = JSON.parse(output);
    if (Array.isArray(data)) return data[0] || null;
    if (data && data.id) return data;
    if (data && data.issue && data.issue.id) return data.issue;
    return null;
  } catch {
    return null;
  }
}

function detectFailureLabel(labels) {
  const list = Array.isArray(labels) ? labels : [];
  for (const label of list) {
    const l = String(label).toLowerCase();
    if (l.includes('failed') || l.includes('error') || l.includes('blocked') || l.includes('stuck')) {
      return label;
    }
  }
  return null;
}

async function sendWatchUpdate(client, watch, text) {
  const mention = watch.requestedBy ? `<@${watch.requestedBy}> ` : '';
  const message = `${mention}${text}`;

  try {
    const channel = await client.channels.fetch(watch.channelId);
    if (channel && channel.send) {
      await channel.send({ content: message });
      return;
    }
  } catch (err) {
    console.error('[immorten-joe] watch channel send failed:', err.message);
  }

  try {
    if (watch.requestedBy) {
      const user = await client.users.fetch(watch.requestedBy);
      await user.send(message);
    }
  } catch (err) {
    console.error('[immorten-joe] watch DM fallback failed:', err.message);
  }
}

let watchPollInFlight = false;

async function pollWatchedBeads(client) {
  if (watchPollInFlight) return;
  watchPollInFlight = true;

  try {
    const state = loadWatchState();
    if (!state.watches.length) return;

    let changed = false;
    const remaining = [];

    for (const watch of state.watches) {
      let issue = null;
      try {
        const out = await runGt(['show', watch.beadId, '--json'], 25000);
        issue = parseIssueFromJson(out);
      } catch {
        try {
          const out = await runBd(['show', watch.beadId, '--json'], 25000);
          issue = parseIssueFromJson(out);
        } catch {
          issue = null;
        }
      }

      if (!issue) {
        remaining.push(watch);
        continue;
      }

      const status = String(issue.status || '').toLowerCase();
      const title = issue.title || watch.beadId;
      const failureLabel = detectFailureLabel(issue.labels || []);

      if (status && status !== watch.lastStatus) {
        watch.lastStatus = status;
        changed = true;
      }

      if (status === 'closed') {
        await sendWatchUpdate(client, watch, `✅ **${watch.beadId}** is done: **${title}**`);
        changed = true;
        continue;
      }

      if (failureLabel && !watch.notifiedFail) {
        await sendWatchUpdate(client, watch, `⚠️ **${watch.beadId}** may need attention (${failureLabel}): **${title}**`);
        watch.notifiedFail = true;
        changed = true;
      }

      remaining.push(watch);
    }

    if (changed || remaining.length !== state.watches.length) {
      saveWatchState({ watches: remaining });
    }
  } catch (err) {
    console.error('[immorten-joe] watch poll error:', err.message);
  } finally {
    watchPollInFlight = false;
  }
}

async function syncCommands(token, clientId, guildId) {
  const commands = [
    new SlashCommandBuilder().setName('ping').setDescription('Health check'),
    new SlashCommandBuilder().setName('status').setDescription('Show bot runtime status'),

    new SlashCommandBuilder().setName('service_status').setDescription('Show immorten-joe systemd status (admin only)'),
    new SlashCommandBuilder().setName('service_logs').setDescription('Show recent immorten-joe logs (admin only)'),
    new SlashCommandBuilder().setName('service_restart').setDescription('Restart immorten-joe service (admin only)'),

    new SlashCommandBuilder()
      .setName('doctor')
      .setDescription('Run Gastown doctor (admin only)')
      .addBooleanOption((o) => o.setName('fix').setDescription('Run doctor with --fix').setRequired(false)),

    new SlashCommandBuilder()
      .setName('rig')
      .setDescription('Rig management (admin only)')
      .addSubcommand((s) => s.setName('list').setDescription('List rigs'))
      .addSubcommand((s) =>
        s
          .setName('add')
          .setDescription('Add a rig')
          .addStringOption((o) => o.setName('name').setDescription('Rig name').setRequired(true))
          .addStringOption((o) => o.setName('repo').setDescription('GitHub repo URL').setRequired(true)),
      ),

    new SlashCommandBuilder()
      .setName('crew')
      .setDescription('Crew management (admin only)')
      .addSubcommand((s) =>
        s
          .setName('add')
          .setDescription('Add a crew workspace')
          .addStringOption((o) => o.setName('name').setDescription('Crew name').setRequired(true))
          .addStringOption((o) => o.setName('rig').setDescription('Rig name').setRequired(true)),
      ),

    new SlashCommandBuilder()
      .setName('mayor')
      .setDescription('Mayor management (admin only)')
      .addSubcommand((s) => s.setName('status').setDescription('Mayor status'))
      .addSubcommand((s) =>
        s
          .setName('start')
          .setDescription('Start Mayor session')
          .addStringOption((o) => o.setName('agent').setDescription('Optional agent (claude/codex/gemini/etc)').setRequired(false)),
      )
      .addSubcommand((s) => s.setName('stop').setDescription('Stop Mayor session')),

    new SlashCommandBuilder().setName('agents').setDescription('List active Gastown agents (admin only)'),
    new SlashCommandBuilder().setName('ready').setDescription('Show ready work items (admin only)'),
    new SlashCommandBuilder().setName('trail').setDescription('Show recent agent activity (admin only)'),

    new SlashCommandBuilder()
      .setName('convoy')
      .setDescription('Convoy management (admin only)')
      .addSubcommand((s) => s.setName('list').setDescription('List convoys'))
      .addSubcommand((s) =>
        s
          .setName('create')
          .setDescription('Create convoy with bead IDs')
          .addStringOption((o) => o.setName('title').setDescription('Convoy title').setRequired(true))
          .addStringOption((o) => o.setName('issues').setDescription('Bead IDs, comma or space separated').setRequired(true))
          .addBooleanOption((o) => o.setName('notify').setDescription('Pass --notify').setRequired(false))
          .addBooleanOption((o) => o.setName('human').setDescription('Pass --human').setRequired(false)),
      ),


    new SlashCommandBuilder()
      .setName('bead')
      .setDescription('Bead management (admin only)')
      .addSubcommand((s) =>
        s
          .setName('create')
          .setDescription('Create a new bead/issue')
          .addStringOption((o) => o.setName('title').setDescription('Issue title').setRequired(true))
          .addIntegerOption((o) =>
            o
              .setName('priority')
              .setDescription('Priority (0 highest, 3 lowest, default 2)')
              .setRequired(false)
              .setMinValue(0)
              .setMaxValue(3),
          ),
      ),

    new SlashCommandBuilder()
      .setName('sling')
      .setDescription('Assign a bead to a rig/agent (admin only)')
      .addStringOption((o) => o.setName('bread').setDescription('Bead ID (e.g. gt-abc12)').setRequired(true))
      .addStringOption((o) => o.setName('rig').setDescription('Rig name').setRequired(true))
      .addStringOption((o) => o.setName('agent').setDescription('Optional agent override').setRequired(false)),

    new SlashCommandBuilder().setName('up').setDescription('Start Gastown services (admin only)'),
    new SlashCommandBuilder().setName('down').setDescription('Stop Gastown services (admin only)'),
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
  let runner = 'gt';
  let watchBead = null;

  switch (name) {
    case 'doctor': {
      const fix = interaction.options.getBoolean('fix') || false;
      args = ['doctor'];
      if (fix) {
        args.push('--fix');
        timeout = 120000;
      }
      break;
    }

    case 'rig': {
      const sub = interaction.options.getSubcommand(true);
      if (sub === 'list') {
        args = ['rig', 'list'];
      } else if (sub === 'add') {
        const rig = interaction.options.getString('name', true).trim();
        const repo = interaction.options.getString('repo', true).trim();
        validateSimpleName(rig, 'rig name');
        validateRepoUrl(repo);
        args = ['rig', 'add', rig, repo];
        timeout = 90000;
      }
      break;
    }

    case 'crew': {
      const sub = interaction.options.getSubcommand(true);
      if (sub === 'add') {
        const crew = interaction.options.getString('name', true).trim();
        const rig = interaction.options.getString('rig', true).trim();
        validateSimpleName(crew, 'crew name');
        validateSimpleName(rig, 'rig name');
        args = ['crew', 'add', crew, '--rig', rig];
        timeout = 90000;
      }
      break;
    }

    case 'mayor': {
      const sub = interaction.options.getSubcommand(true);
      if (sub === 'status') {
        args = ['mayor', 'status'];
      } else if (sub === 'start') {
        const agent = (interaction.options.getString('agent') || '').trim();
        args = ['mayor', 'start'];
        if (agent) args.push('--agent', agent);
        timeout = 90000;
      } else if (sub === 'stop') {
        args = ['mayor', 'stop'];
      }
      break;
    }

    case 'agents':
      args = ['agents'];
      break;

    case 'ready':
      args = ['ready'];
      break;

    case 'trail':
      args = ['trail'];
      break;

    case 'convoy': {
      const sub = interaction.options.getSubcommand(true);
      if (sub === 'list') {
        args = ['convoy', 'list'];
      } else if (sub === 'create') {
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
      }
      break;
    }


    case 'bead': {
      const sub = interaction.options.getSubcommand(true);
      if (sub === 'create') {
        const title = interaction.options.getString('title', true).trim();
        const priority = interaction.options.getInteger('priority') ?? 2;
        runner = 'bd';
        args = ['create', title, '-p', String(priority)];
        timeout = 60000;
      }
      break;
    }

    case 'sling': {
      const bead = interaction.options.getString('bread', true).trim();
      const rig = interaction.options.getString('rig', true).trim();
      const agent = (interaction.options.getString('agent') || '').trim();
      validateSimpleName(rig, 'rig name');
      args = ['sling', bead, rig];
      if (agent) args.push('--agent', agent);
      watchBead = { beadId: bead, rig };
      timeout = 90000;
      break;
    }

    case 'up':
      args = ['up'];
      timeout = 120000;
      break;

    case 'down':
      args = ['down'];
      timeout = 120000;
      break;

    default:
      throw new Error(`Unknown gt command: ${name}`);
  }

  const output = runner === 'bd' ? await runBd(args, timeout) : await runGt(args, timeout);
  return { runner, args, output, watchBead };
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

    await pollWatchedBeads(readyClient);
    setInterval(() => {
      pollWatchedBeads(readyClient);
    }, WATCH_INTERVAL_MS);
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

    if (
      [
        'doctor', 'rig', 'crew', 'mayor', 'agents', 'ready', 'trail', 'convoy', 'bead', 'sling', 'up', 'down',
      ].includes(interaction.commandName)
    ) {
      if (!requireAdmin(interaction)) return;
      await interaction.deferReply({ ephemeral: true });
      try {
        const { runner, args, output, watchBead } = await runGtInteraction(interaction);
        await sendChunkedCodeReply(interaction, `${runner} ${args.join(' ')}`, output);
        if (interaction.commandName === 'sling' && watchBead) {
          upsertWatch({
            ...watchBead,
            requestedBy: interaction.user.id,
            channelId: interaction.channelId,
            guildId: interaction.guildId || null,
          });
          await interaction.followUp({
            content: `🔔 Watching **${watchBead.beadId}** for completion/failure updates.`,
            ephemeral: true,
          });
        }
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
        await sendChunkedCodeReply(interaction, 'immorten-joe.service status', output);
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
        await sendChunkedCodeReply(interaction, 'immorten-joe recent logs', output);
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
