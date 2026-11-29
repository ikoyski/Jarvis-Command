---
name: mcp-integration
description: Add, configure, debug, and test built-in or remote MCP servers (streamable-http, stateless-http, sse, stdio-config) in Jarvis Command, including Client ID, Cloudflare Access, and custom auth headers.
---

# MCP Integration Skill

Use this skill when connecting remote MCP endpoints (such as `https://homelab-mcp.ikoyski.top/mcp`), extending built-in MCP servers, or exporting `.mcp.json` configurations for Claude Code.

## Key Files
- `server/mcpManager.ts` — `McpHubManager` class, built-in `McpServer` registrations, `sendStatelessJsonRpc()`, `addRemoteMcpServer()`, `callTool()`, and `validateExternalUrl()`.
- `server.ts` — REST API endpoints `/api/mcp/servers` (GET/POST/DELETE) and `/api/mcp/call` (POST).
- `src/components/McpHubView.tsx` — UI for connecting servers, setting `clientId`/`clientSecret`/`headerMode`/`customHeaders`, running tools, and inspecting audit logs.
- `src/types/assistant.ts` — `McpServerSummary`, `McpToolInfo`, `ToolExecutionLog`.

## Built-in MCP Servers
1. `home-assistant`: `ha_list_entities`, `ha_control_device` (uses live `HOME_ASSISTANT_URL` + `HOME_ASSISTANT_TOKEN` when set, otherwise local stateful bridge).
2. `workspace-ops`: `workspace_list_files`, `workspace_read_file`, `host_system_metrics`.
3. `spatial-weather`: `geo_geocode_place`, `weather_forecast`.
4. `web-media`: `web_search_youtube`, `web_inspect_url`.

## Connecting Remote & Stateless MCP Servers
1. **`streamable-http`** (default): Connects via `StreamableHTTPClientTransport`; automatically falls back to `stateless-http` and then `sse` on non-auth errors (`401`/`403` fail fast).
2. **`stateless-http`**: Uses `sendStatelessJsonRpc()` via HTTP `POST` (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`) without persistent `GET` SSE streams. Parses both `application/json` and `text/event-stream` SSE `data:` frames.
3. **Client ID & Auth Headers**:
   - `clientId` sets `clientInfo.name` in the MCP `initialize` handshake and populates headers according to `headerMode`:
     - `auto`: sends `X-Client-Id` and `CF-Access-Client-Id` (plus `X-Client-Secret` / `CF-Access-Client-Secret` if `clientSecret` is provided).
     - `cloudflare-access`: sends only `CF-Access-Client-Id` / `CF-Access-Client-Secret`.
     - `custom`: merges sanitized `customHeaders` JSON (`^[a-zA-Z0-9-]+$`, no CR/LF).
   - `bearerToken` adds `Authorization: Bearer <token>`.

## Security Rules
- Never expose `bearerToken`, `clientSecret`, or `customHeaders` in `toSummary()` or GET responses.
- Keep `validateExternalUrl()` enforced on all remote MCP URLs to block loopback/private/metadata SSRF targets.
