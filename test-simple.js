import { Client, GatewayIntentBits } from 'discord.js';

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.on('raw', (data) => {
  if (data.t === 'MESSAGE_CREATE') {
    console.log('✉️ MESSAGE:', data.d?.content);
  }
});

client.on('ready', () => {
  console.log('✅ Ready as', client.user.tag);
  console.log('📝 Send a DM or message in server!');
});

client.login('MTUwMzA2MDIyMjQzNDg2OTMwOQ.Go4DQy.1Be2U_J9ue60zr0X0QVyN4lumQ6nbbGegppJtA');
