> **Note (2026-11-28):** Fleet identifiers (hostnames, tailnet IPs, agent maps) are
> redacted per fleet repo policy — live topology lives in the vault (`30_AGENT_OPS/`).
> Several hosts referenced here were decommissioned after this doc was written.

# Agent Gateway Architecture

**Private Infrastructure on Tailscale**

## Overview

A plugin-based gateway that routes messages from any platform (Discord, Slack, Telegram, API) to specialized AI agents.

```
┌─────────────────────────────────────────────────────────────┐
│                    Tailscale Network                         │
│                    (100.x.x.x/16)                           │
│                                                              │
│  ┌────────────────────────────────────────────────────┐    │
│  │           Gateway Service                            │    │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────┐       │    │
│  │  │ Discord  │  │  Slack   │  │ Telegram │       │    │
│  │  │ Plugin   │  │  Plugin  │  │  Plugin  │       │    │
│  │  └──────────┘  └──────────┘  └──────────┘       │    │
│  │  ┌──────────┐  ┌──────────┐                    │    │
│  │  │   API    │  │  Router  │                    │    │
│  │  │ Plugin   │  │          │                    │    │
│  │  └──────────┘  └──────────┘                    │    │
│  └────────────────────────────────────────────────────┘    │
│                          │                                 │
│                          ▼                                 │
│  ┌────────────────────────────────────────────────────┐    │
│  │              Agent Fleet (Docker)                   │    │
│  │  ┌─────────┐ ┌─────────┐ ┌─────────┐           │    │
│  │  │ <agent>  │ │ <agent> │ │  <agent>   │  ...      │    │
│  │  │ :18790  │ │ :18793  │ │ :18792  │           │    │
│  │  └─────────┘ └─────────┘ └─────────┘           │    │
│  └────────────────────────────────────────────────────┘    │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

## Components

### Gateway Service (`discord-gateway/`)

- **Platform Plugins**: Discord, Slack, Telegram, REST API
- **Router**: Determines which agent handles each message
- **Message Bus**: Internal routing between plugins and agents

### Agent Fleet (`agents/`)

- Each agent in isolated Docker container
- Exposes HTTP API on localhost
- Registers with Gateway on startup

### Communication Flow

1. User sends message on Discord
2. Discord Plugin receives message
3. Router analyzes message (@mention, keyword, context)
4. Gateway forwards to appropriate agent via HTTP
5. Agent processes and returns response
6. Gateway sends response back to Discord

## Plugin Interface

```typescript
interface PlatformPlugin {
  name: string;
  start(): Promise<void>;
  stop(): Promise<void>;
  onMessage(message: IncomingMessage): void;
  sendResponse(response: AgentResponse): void;
}
```

## Agent Interface

```typescript
interface Agent {
  name: string;
  port: number;
  capabilities: string[];
  process(message: Message): Promise<Response>;
}
```
