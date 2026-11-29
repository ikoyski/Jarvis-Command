---
name: mcp-integration
description: Add, configure, debug, and test built-in or remote MCP servers in Jarvis Command, including production Webtools OAuth, DCR, PKCE, per-session bearer tokens, and manual custom headers.
---

# MCP Integration Skill

Use this skill when connecting remote MCP endpoints (such as `https://homelab-mcp.ikoyski.top/mcp`), extending built-in MCP servers, or exporting `.mcp.json` configurations for Claude Code.

## Key Files
- `server/mcpManager.ts` — `McpHubManager` class, built-in `McpServer` registrations, `sendStatelessJsonRpc()`, `addRemoteMcpServer()`, `callTool()`, and `validateExternalUrl()`.
- `server.ts` — REST API endpoints `/api/mcp/servers` (GET/POST/DELETE) and `/api/mcp/call` (POST).
- `src/components/McpHubView.tsx` — UI for connecting servers, setting `clientId`/`clientSecret`/`headerMode`/`customHeaders`, running tools, and inspecting audit logs.
- `src/types/assistant.ts` — `McpServerSummary`, `McpToolInfo`, `ToolExecutionLog`.

## Production Webtools OAuth

- `server/oauthManager.ts` owns production Auth Server metadata discovery, DCR, PKCE state/verifier handling, refresh-token rotation, same-central-identity enforcement, and browser token sessions.
- The production issuer is `https://auth.ikoyski.top`; do not configure Render-test endpoints here.
- Jarvis registers separate Kanban (`kanban.read kanban.write`) and Homelab (`homelab.read`) public clients. The Auth Server assigns distinct audiences; do not combine scopes.
- `JARVIS_OAUTH_REDIRECT_URI` must be the exact deployed HTTPS URL ending in `/auth/callback`, and must also appear in the Auth Server's private `auth.mcp.client-registration.additional-redirect-uris` setting.
- Only public DCR client IDs are persisted in `JARVIS_DATA_DIR/oauth-clients.json`. Access/refresh tokens remain server-side in memory; after process restart the operator signs in again.
- All `/api/*` endpoints except auth status/logout are protected. Never return OAuth tokens or auth headers in API summaries.

## Built-in MCP Servers
1. `home-assistant`: `ha_list_entities`, `ha_control_device` (uses live `HOME_ASSISTANT_URL` + `HOME_ASSISTANT_TOKEN` when set, otherwise local stateful bridge).
2. `workspace-ops`: `workspace_list_files`, `workspace_read_file`, `host_system_metrics`.
3. `spatial-weather`: `geo_geocode_place`, `weather_forecast`.
4. `web-media`: `web_search_youtube`, `web_inspect_url`.

## Connecting Remote & Stateless MCP Servers
1. **`streamable-http`** (default): Connects via `StreamableHTTPClientTransport`; automatically falls back to `stateless-http` and then `sse` on non-auth errors (`401`/`403` fail fast).
2. **`stateless-http`**: Uses `sendStatelessJsonRpc()` via HTTP `POST` (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`) without persistent `GET` SSE streams. Parses both `application/json` and `text/event-stream` SSE `data:` frames.
3. **Manual Client ID & Auth Headers** (for non-Webtools MCP connectors; do not use for the production Kanban/Homelab OAuth endpoints):
   - `clientId` sets `clientInfo.name` in the MCP `initialize` handshake and populates headers according to `headerMode`:
     - `auto`: sends `X-Client-Id` and `CF-Access-Client-Id` (plus `X-Client-Secret` / `CF-Access-Client-Secret` if `clientSecret` is provided).
     - `cloudflare-access`: sends only `CF-Access-Client-Id` / `CF-Access-Client-Secret`.
     - `custom`: merges sanitized `customHeaders` JSON (`^[a-zA-Z0-9-]+$`, no CR/LF).
   - `bearerToken` adds `Authorization: Bearer <token>`.

## Security Rules
- Never expose `bearerToken`, `clientSecret`, or `customHeaders` in `toSummary()` or GET responses.
- Keep `validateExternalUrl()` enforced on all remote MCP URLs to block loopback/private/metadata SSRF targets.
