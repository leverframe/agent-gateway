import { Client, GatewayIntentBits } from 'discord.js';

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.on('messageCreate', (msg) => {
  console.log('📩 GOT:', msg.content, 'from', msg.author.username);
  msg.reply('Gateway bot received: ' + msg.content);
});

client.on('ready', () => {
  console.log('✅', client.user.tag, 'READY - DM me!');
});

client.login('MTUwMzA2MDIyMjQzNDg2OTMwOQ.Go4DQy.1Be2U_J9ue60zr0X0QVyN4lumQ6nbbGegppJtA');
