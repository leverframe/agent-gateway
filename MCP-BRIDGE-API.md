> **Note (2026-11-28):** Fleet identifiers (hostnames, tailnet IPs, agent maps) are
> redacted per fleet repo policy — live topology lives in the vault (`30_AGENT_OPS/`).
> Several hosts referenced here were decommissioned after this doc was written.

# MCP Bridge — API Documentation

## Base URL

```
http://<bridge-host-ip>:5555
```

## Authentication

**Current:** No authentication (trusted Tailscale network only)

**Future:** Bearer token authentication

## Response Format

All endpoints return JSON following MCP protocol:

```json
{
  "result": {
    "content": [
      {
        "type": "text",
        "text": "...JSON stringified data..."
      }
    ]
  },
  "error": {
    "code": -32600,
    "message": "Invalid Request"
  }
}
```

**Note:** The `text` field contains JSON stringified data. Parse it first.

## Endpoints

### Health Check

```http
GET /health
```

**Response:**

```json
{
  "status": "ok",
  "v": 4
}
```

---

### Linear Tools

#### List All Linear Tools

```http
GET /linear/teams
```

**Response:**

```json
{
  "result": {
    "tools": [
      {
        "name": "get_issue",
        "description": "Gets full details of a Linear issue",
        "inputSchema": { ... }
      },
      ...
    ]
  }
}
```

**cURL:**

```bash
curl http://<bridge-host-ip>:5555/linear/teams | jq '.result.tools[].name'
```

#### Call Linear Tool (Generic)

```http
POST /linear/call
Content-Type: application/json

{
  "tool": "tool_name",
  "args": {
    "param1": "value1",
    "param2": "value2"
  }
}
```

#### Call Linear Tool (Direct)

```http
POST /linear/:tool_name
Content-Type: application/json

{
  "param1": "value1",
  "param2": "value2"
}
```

---

### GitHub Tools

#### List All GitHub Tools

```http
GET /github/tools
```

#### Call GitHub Tool (Generic)

```http
POST /github/call
Content-Type: application/json

{
  "tool": "tool_name",
  "args": { ... }
}
```

#### Call GitHub Tool (Direct)

```http
POST /github/:tool_name
Content-Type: application/json

{ ... }
```

---

## Linear Tools Reference

### get_issue

Get full details of a Linear issue.

```http
POST /linear/get_issue
Content-Type: application/json

{
  "id": "XYZ-123",
  "comments": false,
  "sub_issues": false
}
```

**Parameters:**
| Field | Type | Required | Description |
|-------|------|----------|-------------|
| id | string | Yes | Issue UUID or identifier (e.g., "HAT-155") |
| comments | boolean | No | Include comments (default: false) |
| sub_issues | boolean | No | Include sub-issues (default: false) |

**Response:**

```json
{
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"id\":\"...\",\"title\":\"...\",\"state\":{...}}"
      }
    ]
  }
}
```

### list_issues

List issues with optional filters.

```http
POST /linear/list_issues
Content-Type: application/json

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

**Parameters:**
| Field | Type | Description |
|-------|------|-------------|
| limit | number | Max results (default: 25) |
| query | string | Full-text search by title |
| state | string | State name filter (e.g., "Started", "In Progress") |
| assignee | string | "me", UUID, or "null" for unassigned |
| priority | number | 0=No priority, 1=Urgent, 2=High, 3=Normal, 4=Low |
| project | string | Project name or ID |
| parentId | string | Filter to sub-issues of this parent UUID |

### create_issue

Create a new Linear issue.

```http
POST /linear/create_issue
Content-Type: application/json

{
  "title": "Issue title",
  "description": "Issue description",
  "teamId": "team-uuid",
  "stateId": "state-uuid",
  "assigneeId": "user-uuid",
  "priority": 2,
  "parentId": "parent-uuid",
  "labelIds": ["label-uuid-1", "label-uuid-2"]
}
```

**Parameters:**
| Field | Type | Required | Description |
|-------|------|----------|-------------|
| title | string | Yes | Issue title |
| description | string | No | Issue description (markdown) |
| teamId | string | Yes | Team UUID |
| stateId | string | No | Initial state UUID |
| assigneeId | string | No | Assignee user UUID |
| priority | number | No | 0=None, 1=Urgent, 2=High, 3=Normal, 4=Low |
| parentId | string | No | Parent issue UUID (for sub-issues) |
| labelIds | array | No | Array of label UUIDs |

### update_issue

Update an existing issue.

```http
POST /linear/update_issue
Content-Type: application/json

{
  "id": "issue-uuid",
  "title": "New title",
  "stateId": "new-state-uuid",
  "assigneeId": "new-assignee-uuid",
  "priority": 1
}
```

### search_issues

Search for issues.

```http
POST /linear/search_issues
Content-Type: application/json

{
  "query": "search term",
  "limit": 10
}
```

### get_teams

List all teams.

```http
POST /linear/get_teams
Content-Type: application/json

{}
```

### get_projects

List all projects.

```http
POST /linear/get_projects
Content-Type: application/json

{}
```

### get_status_map

Get status names and IDs for a team.

```http
POST /linear/get_status_map
Content-Type: application/json

{
  "team": "XYZ"
}
```

### create_comment

Add a comment to an issue.

```http
POST /linear/create_comment
Content-Type: application/json

{
  "issueId": "issue-uuid",
  "body": "Comment text"
}
```

---

## GitHub Tools Reference

### list_issues

List repository issues.

```http
POST /github/list_issues
Content-Type: application/json

{
  "owner": "owner-name",
  "repo": "repo-name",
  "state": "open",
  "limit": 10
}
```

### create_issue

Create a repository issue.

```http
POST /github/create_issue
Content-Type: application/json

{
  "owner": "owner-name",
  "repo": "repo-name",
  "title": "Issue title",
  "body": "Issue description"
}
```

### add

Add content to repository.

```http
POST /github/add
Content-Type: application/json

{
  "owner": "owner-name",
  "repo": "repo-name",
  "path": "file/path.txt",
  "content": "file content"
}
```

---

## Error Codes

| HTTP Status | Meaning                     |
| ----------- | --------------------------- |
| 200         | Success                     |
| 500         | MCP server error or timeout |

**Error Response:**

```json
{
  "error": "Error message here"
}
```

## Examples

### Search Linear for infrastructure issues

```bash
curl -X POST http://<bridge-host-ip>:5555/linear/search_issues \
  -H 'Content-Type: application/json' \
  -d '{"query": "infra", "limit": 5}' | \
  jq '.result.content[0].text | fromjson'
```

### Create a Linear issue

```bash
curl -X POST http://<bridge-host-ip>:5555/linear/create_issue \
  -H 'Content-Type: application/json' \
  -d '{
    "title": "Test issue from API",
    "description": "Testing the MCP bridge",
    "teamId": "YOUR-TEAM-UUID"
  }' | \
  jq '.result.content[0].text | fromjson'
```

### List all Linear tools

```bash
curl http://<bridge-host-ip>:5555/linear/teams | \
  jq '.result.tools[] | {name, description}'
```

---

## Response Parsing Guide

The MCP protocol returns data in a nested structure. Here's how to parse it:

### Using jq

```bash
# Extract the actual data
curl ... | jq '.result.content[0].text | fromjson'

# Extract specific field
curl ... | jq '.result.content[0].text | fromjson | .[0].title'

# Pretty print array
curl ... | jq '.result.content[0].text | fromjson | .[]'
```

### Using JavaScript

```javascript
const response = await fetch(
  "http://<bridge-host-ip>:5555/linear/list_issues",
  {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ limit: 10 }),
  },
);
const data = await response.json();
const issues = JSON.parse(data.result.content[0].text);
console.log(issues);
```

### Using Python

```python
import requests

response = requests.post(
    'http://<bridge-host-ip>:5555/linear/list_issues',
    json={'limit': 10}
)
data = response.json()
issues = json.loads(data['result']['content'][0]['text'])
print(issues)
```
