> **Note (2026-11-28):** Fleet identifiers (hostnames, tailnet IPs, agent maps) are
> redacted per fleet repo policy — live topology lives in the vault (`30_AGENT_OPS/`).
> Several hosts referenced here were decommissioned after this doc was written.

# MCP Bridge — Architecture Documentation

## Overview

The MCP Bridge enables OpenClaw agents (which are MCP **servers**) to consume external MCP tools (Linear, GitHub, etc.) via an HTTP-to-stdio translation layer.

## Problem Statement

```
┌─────────────────┐     cannot connect directly     ┌──────────────────┐
│  OpenClaw Agent │ ───────────────────────────────► │ Linear MCP Server│
│  (MCP Server)   │                                  │  (stdio only)    │
└─────────────────┘                                  └──────────────────┘
```

**OpenClaw agents are MCP SERVERS** — they expose tools to clients (like Claude Desktop).
**External MCP servers use stdio** — they speak JSON-RPC over stdin/stdout.

These two cannot communicate directly because:

1. OpenClaw doesn't have an MCP client implementation
2. External MCP servers don't expose HTTP endpoints
3. The protocols are incompatible (OpenClaw uses HTTP, MCP servers use stdio)

## Solution Architecture

```
┌─────────────────┐      HTTP POST       ┌─────────────────────┐
│  OpenClaw Agent │ ───────────────────► │  MCP HTTP Wrapper   │
│                 │ <─────────────────── │  (Express Server)   │
└─────────────────┘      JSON Response   │  Port 5555          │
                                            │                    │
                                            │ stdio + JSON-RPC   │
                                            ▼                                    │
┌─────────────────────────────────────────────────────────────────────┐
│                      MCP Server Layer                               │
├─────────────────────────┬───────────────────────────────────────────┤
│  Linear MCP Server      │  GitHub MCP Server                        │
│  (@hatcloud/linear-mcp) │  (github-mcp)                             │
│  - 17 tools             │  - 12+ tools                              │
│  - stdio transport      │  - stdio transport                        │
└─────────────────────────┴───────────────────────────────────────────┘
```

## Component Details

### 1. MCP HTTP Wrapper

**File:** `/home/newell/mcp-http-wrapper/server.js`
**Port:** 5555
**Technology:** Node.js + Express

**Responsibilities:**

1. Accept HTTP POST requests from OpenClaw agents
2. Spawn MCP server processes (npx @hatcloud/linear-mcp, etc.)
3. Perform MCP protocol handshake (initialize → initialized → request)
4. Translate HTTP JSON to MCP JSON-RPC
5. Return results as HTTP JSON responses

### 2. MCP Protocol Flow

```
Client                    HTTP Wrapper              MCP Server
│                              │                          │
│  POST /linear/list_issues   │                          │
│────────────────────────────►│                          │
│                              │  spawn(npx ...)          │
│                              │─────────────────────────►│
│                              │  initialize (JSON-RPC)   │
│                              │─────────────────────────►│
│                              │  initialized notification│
│                              │─────────────────────────►│
│                              │  tools/list (JSON-RPC)   │
│                              │─────────────────────────►│
│                              │                          │
│                              │  result (17 tools)       │
│                              │◄─────────────────────────│
│  {result: {...}}            │                          │
│◄────────────────────────────│                          │
```

### 3. MCP Handshake Sequence

The MCP protocol requires a specific handshake:

```javascript
// 1. Initialize (client → server)
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocolVersion": "2024-11-05",
    "capabilities": {},
    "clientInfo": {
      "name": "mcp-http-wrapper",
      "version": "0.1.0"
    }
  }
}

// 2. Initialized notification (client → server)
{
  "jsonrpc": "2.0",
  "method": "notifications/initialized"
}

// 3. Actual request (client → server)
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "search_issues",
    "arguments": {
      "query": "test"
    }
  }
}

// 4. Response (server → client)
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "content": [...]
  }
}
```

**Critical:** Skipping the `notifications/initialized` step causes the MCP server to reject all subsequent requests.

## Security Model

```
┌─────────────────────────────────────────────────────────────┐
│                    Trusted Zone                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐      │
│  │  OpenClaw    │  │   <agent>     │  │    <agent>    │      │
│  │   Agents     │  │  (<bridge-host>)   │  │  (<bridge-host>)   │      │
│  └──────────────┘  └──────────────┘  └──────────────┘      │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│                 HTTP Bridge (<bridge-host>:5555)                  │
│  - API Keys stored in server.js                             │
│  - No authentication (local only)                           │
│  - Bound to 0.0.0.0 (Tailscale network access)              │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│                    External Services                        │
│  ┌──────────────┐  ┌──────────────┐                        │
│  │    Linear    │  │    GitHub    │                        │
│  │   API        │  │     API      │                        │
│  └──────────────┘  └──────────────┘                        │
└─────────────────────────────────────────────────────────────┘
```

**Security considerations:**

1. API keys stored in plaintext on <bridge-host>
2. No authentication on HTTP wrapper (trusted network only)
3. Tailscale provides network isolation
4. API keys have specific scopes (read/write for specific resources)

## Performance Characteristics

| Metric              | Value         | Notes                                |
| ------------------- | ------------- | ------------------------------------ |
| Request latency     | ~500-2000ms   | Spawning new process per request     |
| Concurrent requests | 1 per request | Each request spawns isolated process |
| Memory overhead     | ~15-20MB      | Node.js + Express                    |
| Timeout             | 8-10 seconds  | Configured per request               |

**Bottleneck:** Spawning a new Node process for each request is slow. Future optimization could use process pooling or persistent connections.

## Error Handling

```javascript
// Timeout handling
const timer = setTimeout(() => {
  proc.kill();
  if (responses.length > 0) {
    resolve(responses[responses.length - 1]);
  } else {
    reject(new Error(`Timeout. Response: ${responseData.slice(0, 500)}`));
  }
}, 8000);

// Process exit handling
proc.on("close", () => {
  clearTimeout(timer);
  if (responses.length > 0) {
    resolve(responses[responses.length - 1]);
  } else {
    reject(new Error("No response"));
  }
});
```

## Data Flow Example

**Request:** Search Linear for "test" issues

```bash
curl -X POST http://<bridge-host-ip>:5555/linear/search_issues \
  -H 'Content-Type: application/json' \
  -d '{"query": "test", "limit": 3}'
```

**Flow:**

1. HTTP Wrapper receives POST request
2. Spawns `npx @hatcloud/linear-mcp` with LINEAR_API_KEY env var
3. Sends initialize handshake
4. Sends `tools/call` with `search_issues` tool
5. Linear MCP server queries Linear API
6. Returns JSON array of issues
7. HTTP Wrapper returns response to caller

**Response:**

```json
{
  "result": {
    "content": [
      {
        "type": "text",
        "text": "[{\"id\":\"...\",\"identifier\":\"XYZ-133\",\"title\":\"TEST: Verify...\"}]"
      }
    ]
  }
}
```

## Comparison with Alternatives

| Approach                         | Pros                | Cons                                    | Status          |
| -------------------------------- | ------------------- | --------------------------------------- | --------------- |
| **HTTP Bridge**                  | Simple, works today | Slow (process spawn), no native support | ✅ Implemented  |
| mcp-proxy                        | Official tool       | SSE only, OpenClaw doesn't support SSE  | ❌ Incompatible |
| Native OpenClaw MCP Client       | Best performance    | Requires OpenClaw core changes          | 🔴 Future       |
| Hermes Agents (<agent>, <agent>) | Full MCP support    | Separate platform, routing complexity   | ✅ Available    |

## Architecture Decisions

### Why HTTP Bridge?

1. **Simplicity:** Single Node.js file, no complex dependencies
2. **Compatibility:** Works with any HTTP client (OpenClaw, curl, etc.)
3. **Isolation:** Each request gets fresh process (no state leakage)
4. **Debuggable:** Can test with curl directly

### Why not mcp-proxy?

1. **SSE endpoints:** mcp-proxy exposes SSE, OpenClaw expects HTTP REST
2. **Complexity:** Additional proxy layer without clear benefit
3. **Maintenance:** External dependency, Python-based

### Why not Hermes agents only?

1. **Routing overhead:** OpenClaw → Discord → Hermes → API
2. **Latency:** Additional hop through Discord
3. **Direct access:** HTTP bridge allows direct tool calls

## Future Enhancements

1. **Process Pooling:** Reuse MCP server processes instead of spawning
2. **Persistent Connections:** Use WebSocket or SSE for real-time updates
3. **Authentication:** Add API key authentication for HTTP wrapper
4. **Metrics:** Add request counting, latency tracking
5. **Native Plugin:** Build OpenClaw MCP client plugin in Go
6. **Caching:** Cache frequently accessed data (teams, projects)

## References

- [MCP Protocol Spec](https://spec.modelcontextprotocol.io/)
- [Linear MCP Server](https://github.com/hatcloud/linear-mcp)
- [GitHub MCP Server](https://github.com/modelcontextprotocol/servers)
- [OpenClaw Documentation](https://openclaw.ai/)
