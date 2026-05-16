import 'dotenv/config';
import { Client, GatewayIntentBits } from 'discord.js';

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
});

console.log('Starting test bot...');
console.log('Token:', process.env.DISCORD_BOT_TOKEN?.substring(0, 20) + '...');

client.once('ready', () => {
  console.log(`Bot logged in as ${client.user.tag}`);
  console.log(`Bot ID: ${client.user.id}`);
  console.log(`In ${client.guilds.cache.size} guilds`);
});

// Log EVERY event
client.on('raw', (data) => {
  console.log('[RAW EVENT]', data.t || 'UNKNOWN', data.d?.content || '');
});

client.on('messageCreate', (msg) => {
  console.log('[MESSAGE]', msg.author.username, ':', msg.content);
});

client.on('error', (err) => console.error('[ERROR]', err));

client.login(process.env.DISCORD_BOT_TOKEN);
