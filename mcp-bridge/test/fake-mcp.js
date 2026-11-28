// Fake stdio MCP server for tests. Speaks just enough JSON-RPC to satisfy
// mcp-client.js: initialize -> tools/list / tools/call.
import readline from 'node:readline';

const rl = readline.createInterface({ input: process.stdin });

const TOOLS = [
  { name: 'echo', description: 'echoes its input' },
  { name: 'boom', description: 'always errors' },
];

for await (const line of rl) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    continue;
  }
  if (msg.id === undefined) continue; // notifications: no reply needed
  let result;
  if (msg.method === 'initialize') {
    result = { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fake', version: '0.0.0' } };
    // Crash mode for tests: answer initialize, then die instantly (pins the
    // client's early-crash fallback paths).
    if (process.env.FAKE_MCP_CRASH_AFTER_INIT === '1') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n');
      process.exit(0);
    }
  } else if (msg.method === 'tools/list') {
    result = { tools: TOOLS };
  } else if (msg.method === 'tools/call') {
    if (msg.params.name === 'boom') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'fake failure' } }) + '\n');
      continue;
    }
    result = { content: [{ type: 'text', text: `echo:${JSON.stringify(msg.params.arguments)}` }] };
  } else {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'method not found' } }) + '\n');
    continue;
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n');
}
