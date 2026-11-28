> **Note (2026-11-28):** Fleet identifiers (hostnames, tailnet IPs, agent maps) are
> redacted per fleet repo policy — live topology lives in the vault (`30_AGENT_OPS/`).
> Several hosts referenced here were decommissioned after this doc was written.

# MCP Bridge — Quick Reference Card

**Base URL:** `http://<bridge-host-ip>:5555`

## Quick Commands

```bash
# Health check
curl http://<bridge-host-ip>:5555/health

# List Linear tools (17)
curl http://<bridge-host-ip>:5555/linear/teams | jq '.result.tools[].name'

# List GitHub tools
curl http://<bridge-host-ip>:5555/github/tools | jq '.result.tools[].name'

# Search Linear
curl -X POST http://<bridge-host-ip>:5555/linear/search_issues \
  -H 'Content-Type: application/json' \
  -d '{"query": "KEYWORD", "limit": 5}' | \
  jq '.result.content[0].text | fromjson'

# Get Linear issue
curl -X POST http://<bridge-host-ip>:5555/linear/get_issue \
  -H 'Content-Type: application/json' \
  -d '{"id": "XYZ-123"}' | \
  jq '.result.content[0].text | fromjson'

# List Linear issues
curl -X POST http://<bridge-host-ip>:5555/linear/list_issues \
  -H 'Content-Type: application/json' \
  -d '{"limit": 10}' | \
  jq '.result.content[0].text | fromjson'

# Create Linear issue
curl -X POST http://<bridge-host-ip>:5555/linear/create_issue \
  -H 'Content-Type: application/json' \
  -d '{"title": "TITLE", "teamId": "TEAM-UUID"}' | \
  jq '.result.content[0].text | fromjson'
```

## Linear Tools

| Tool             | Description              | Required Args                          |
| ---------------- | ------------------------ | -------------------------------------- |
| `get_issue`      | Get issue details        | `id` (e.g., "XYZ-123")                 |
| `list_issues`    | List issues with filters | optional: `limit`, `state`, `assignee` |
| `create_issue`   | Create new issue         | `title`, `teamId`                      |
| `update_issue`   | Update existing issue    | `id` + fields to update                |
| `search_issues`  | Search by keyword        | `query`                                |
| `get_teams`      | List all teams           | none                                   |
| `get_projects`   | List all projects        | none                                   |
| `get_status_map` | Get team states          | `team` (e.g., "XYZ")                   |
| `create_comment` | Add comment              | `issueId`, `body`                      |

## Priority Levels

| Value | Name        |
| ----- | ----------- |
| 0     | No priority |
| 1     | Urgent      |
| 2     | High        |
| 3     | Normal      |
| 4     | Low         |

## Response Parsing

```bash
# Extract nested JSON
curl ... | jq '.result.content[0].text | fromjson'

# Extract array
curl ... | jq '.result.content[0].text | fromjson | .[]'

# Extract specific field
curl ... | jq '.result.content[0].text | fromjson | .[0].title'

# Count items
curl ... | jq '.result.content[0].text | fromjson | length'
```

## Service Management

```bash
# SSH into server
ssh newell@<bridge-host-ip>

# Check status
systemctl --user status mcp-http-wrapper

# Restart
systemctl --user restart mcp-http-wrapper

# View logs
journalctl --user -u mcp-http-wrapper -f
```

## Common Filters (list_issues)

```json
{
  "limit": 25,
  "query": "search term",
  "state": "In Progress",
  "assignee": "me",
  "priority": 2,
  "project": "project-id",
  "parentId": "parent-uuid"
}
```

## Discord Usage

```
@<agent> search Linear for "keyword"
@<agent> list my assigned Linear issues
@<agent> get Linear issue XYZ-123
@<agent> create Linear issue "Title" in XYZ team
@<agent> add comment to XYZ-123: "My comment"
```

## Error Codes

| HTTP | Meaning                     |
| ---- | --------------------------- |
| 200  | Success                     |
| 500  | MCP server error or timeout |

## Troubleshooting

```bash
# Full diagnostic
curl http://<bridge-host-ip>:5555/health && \
  curl http://<bridge-host-ip>:5555/linear/teams | jq '.result.tools | length'

# If 0 tools returned, restart service
ssh newell@<bridge-host-ip> "systemctl --user restart mcp-http-wrapper"

# If connection refused, check service
ssh newell@<bridge-host-ip> "systemctl --user status mcp-http-wrapper"
```

## File Locations

| File    | Path                                              |
| ------- | ------------------------------------------------- |
| Server  | `~/mcp-http-wrapper/server.js`                    |
| Service | `~/.config/systemd/user/mcp-http-wrapper.service` |
| Skill   | `~/.openclaw-<agent>/skills/mcp-tools/SKILL.md`   |
| Config  | `~/.openclaw-<agent>/openclaw.json`               |

## Full Docs

- [README](./MCP-BRIDGE-README.md)
- [Architecture](./MCP-BRIDGE-ARCHITECTURE.md)
- [API](./MCP-BRIDGE-API.md)
- [Deploy](./MCP-BRIDGE-DEPLOY.md)
- [Troubleshooting](./MCP-BRIDGE-TROUBLESHOOTING.md)
