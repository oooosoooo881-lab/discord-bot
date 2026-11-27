const fs = require('fs');
const path = require('path');
const {
  Client,
  GatewayIntentBits,
  Events,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
  PermissionFlagsBits,
} = require('discord.js');

const config = {
  ...require('./config.json'),
  token: process.env.DISCORD_TOKEN || require('./config.json').token,
};

/* ------------------------------------------------------------------ */
/*  SETUP                                                              */
/* ------------------------------------------------------------------ */

const COOLDOWN_MS = (config.cooldownHours ?? 5) * 60 * 60 * 1000;

const DATA_DIR = path.join(__dirname, 'data');
const CODES_FILE = path.join(DATA_DIR, 'codes.json');
const COOLDOWNS_FILE = path.join(DATA_DIR, 'cooldowns.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(CODES_FILE)) fs.writeFileSync(CODES_FILE, '[]', 'utf8');
if (!fs.existsSync(COOLDOWNS_FILE)) fs.writeFileSync(COOLDOWNS_FILE, '{}', 'utf8');

const readJSON = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJSON = (file, data) =>
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');

function formatDuration(ms) {
  if (ms < 0) ms = 0;
  const totalSec = Math.ceil(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return (
    [h ? `${h}h` : '', m ? `${m}m` : '', s ? `${s}s` : '']
      .filter(Boolean)
      .join(' ') || '0s'
  );
}

/* ------------------------------------------------------------------ */
/*  SLASH COMMANDS                                                     */
/* ------------------------------------------------------------------ */

const commands = [
  new SlashCommandBuilder()
    .setName('panel')
    .setDescription('Send the code claim panel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((opt) =>
      opt
        .setName('channel')
        .setDescription('Channel to send the panel in (default: current channel)')
        .setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('addcode')
    .setDescription('Add one or more codes to the pool')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((opt) =>
      opt
        .setName('codes')
        .setDescription('Codes separated by commas or new lines')
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('removecode')
    .setDescription('Remove a code from the pool')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((opt) =>
      opt.setName('code').setDescription('The code to remove').setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('codestats')
    .setDescription('See how many codes are left in the pool')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  new SlashCommandBuilder()
    .setName('cooldown')
    .setDescription('Check your own claim cooldown'),

  new SlashCommandBuilder()
    .setName('resetcooldown')
    .setDescription("Reset a user's claim cooldown")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addUserOption((opt) =>
      opt.setName('user').setDescription('The user').setRequired(true)
    ),
].map((c) => c.toJSON());

/* ------------------------------------------------------------------ */
/*  CLIENT                                                             */
/* ------------------------------------------------------------------ */

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (c) => {
  console.log(`✅ Logged in as ${c.user.tag}`);

  try {
    if (config.guildId) {
      const guild = await client.guilds.fetch(config.guildId);
      await guild.commands.set(commands);
      console.log(`✅ Slash commands registered in guild: ${guild.name}`);
    } else {
      await client.application.commands.set(commands);
      console.log('✅ Slash commands registered globally.');
    }
  } catch (err) {
    console.error('❌ Failed to register commands:', err);
  }
});

/* ------------------------------------------------------------------ */
/*  INTERACTIONS                                                       */
/* ------------------------------------------------------------------ */

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isButton()) {
      if (interaction.customId === 'claim_code') {
        return handleClaim(interaction);
      }
      return;
    }

    if (!interaction.isChatInputCommand()) return;

    /* --------- /panel --------- */
    if (interaction.commandName === 'panel') {
      const channel =
        interaction.options.getChannel('channel') || interaction.channel;

      const embed = new EmbedBuilder()
        .setTitle('🚗 Uber Rides - 10 Pound Off')
        .setDescription(
          'Get **10 pound off** your next Uber ride!\n\n' +
            'Click the button below to claim your unique code.\n\n' +
            `⏳ **Cooldown:** ${config.cooldownHours} hours per user`
        )
        .setColor(config.embedColor ?? 0x5865f2)
        .setFooter({ text: config.footerText ?? 'Code Panel' });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('claim_code')
          .setLabel('Claim Code')
          .setEmoji('🎁')
          .setStyle(ButtonStyle.Success)
      );

      await channel.send({ embeds: [embed], components: [row] });
      return interaction.reply({ content: '✅ Panel sent!', ephemeral: true });
    }

    /* --------- /addcode --------- */
    if (interaction.commandName === 'addcode') {
      const input = interaction.options.getString('codes');
      const newCodes = input.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);

      if (!newCodes.length) {
        return interaction.reply({ content: '❌ No valid codes found.', ephemeral: true });
      }

      const codes = readJSON(CODES_FILE, []);
      codes.push(...newCodes);
      writeJSON(CODES_FILE, codes);

      return interaction.reply({
        content: `✅ Added **${newCodes.length}** code(s). Pool now has **${codes.length}**.`,
        ephemeral: true,
      });
    }

    /* --------- /removecode --------- */
    if (interaction.commandName === 'removecode') {
      const target = interaction.options.getString('code').trim();
      const codes = readJSON(CODES_FILE, []);
      const index = codes.indexOf(target);

      if (index === -1) {
        return interaction.reply({ content: '❌ That code is not in the pool.', ephemeral: true });
      }

      codes.splice(index, 1);
      writeJSON(CODES_FILE, codes);

      return interaction.reply({
        content: `✅ Removed code. Pool now has **${codes.length}**.`,
        ephemeral: true,
      });
    }

    /* --------- /codestats --------- */
    if (interaction.commandName === 'codestats') {
      const codes = readJSON(CODES_FILE, []);
      const cooldowns = readJSON(COOLDOWNS_FILE, {});
      const now = Date.now();
      const active = Object.values(cooldowns).filter((t) => t > now).length;

      const embed = new EmbedBuilder()
        .setTitle('📊 Code Pool Stats')
        .setColor(config.embedColor ?? 0x5865f2)
        .addFields(
          { name: 'Codes left', value: `${codes.length}`, inline: true },
          { name: 'Users on cooldown', value: `${active}`, inline: true },
          { name: 'Cooldown length', value: `${config.cooldownHours} hours`, inline: true }
        );

      return interaction.reply({ embeds: [embed], ephemeral: true });
    }

    /* --------- /cooldown --------- */
    if (interaction.commandName === 'cooldown') {
      const cooldowns = readJSON(COOLDOWNS_FILE, {});
      const expiry = cooldowns[interaction.user.id] || 0;
      const now = Date.now();

      if (now >= expiry) {
        return interaction.reply({ content: '✅ You have no cooldown — you can claim a code right now!', ephemeral: true });
      }

      return interaction.reply({
        content: `⏳ You can claim again in **${formatDuration(expiry - now)}**.`,
        ephemeral: true,
      });
    }

    /* --------- /resetcooldown --------- */
    if (interaction.commandName === 'resetcooldown') {
      const user = interaction.options.getUser('user');
      const cooldowns = readJSON(COOLDOWNS_FILE, {});
      delete cooldowns[user.id];
      writeJSON(COOLDOWNS_FILE, cooldowns);

      return interaction.reply({ content: `✅ Cooldown reset for **${user.tag}**.`, ephemeral: true });
    }
  } catch (err) {
    console.error('Interaction error:', err);
    if (interaction.isRepliable() && !interaction.replied) {
      interaction.reply({ content: '❌ Something went wrong.', ephemeral: true }).catch(() => {});
    }
  }
});

/* ------------------------------------------------------------------ */
/*  CLAIM LOGIC                                                        */
/* ------------------------------------------------------------------ */

async function handleClaim(interaction) {
  // Defer reply so we have time to send the DM without Discord timing out
  await interaction.deferReply({ ephemeral: true });

  const userId = interaction.user.id;
  const now = Date.now();

  const cooldowns = readJSON(COOLDOWNS_FILE, {});
  const expiry = cooldowns[userId] || 0;

  // 1. Cooldown check
  if (now < expiry) {
    return interaction.editReply({
      content: `⏳ Slow down! You can claim again in **${formatDuration(expiry - now)}**.`,
    });
  }

  // 2. Code check
  const codes = readJSON(CODES_FILE, []);
  if (!codes.length) {
    return interaction.editReply({
      content: '❌ There are no codes left right now. Please try again later.',
    });
  }

  // 3. Give code (one-time use — removed from the pool)
  const code = codes.shift();
  writeJSON(CODES_FILE, codes);

  // 4. Apply cooldown
  cooldowns[userId] = now + COOLDOWN_MS;
  writeJSON(COOLDOWNS_FILE, cooldowns);

  // 5. Try to DM the user
  try {
    await interaction.user.send(
      `✅ **Here is your Uber code (10 pound off):**\n\`\`\`\n${code}\n\`\`\`\n` +
      `You can claim another one in **${formatDuration(COOLDOWN_MS)}**.`
    );
    
    return interaction.editReply({
      content: '✅ I have sent your code to your DMs!',
    });
  } catch (error) {
    // If their DMs are closed, send it in the chat as a backup
    return interaction.editReply({
      content:
        `✅ **Your code:**\n\`\`\`\n${code}\n\`\`\`\n` +
        `⚠️ *I couldn't DM you because your privacy settings block me.*\n` +
        `You can claim again in **${formatDuration(COOLDOWN_MS)}**.`,
    });
  }
}

/* ------------------------------------------------------------------ */

client.login(config.token);
