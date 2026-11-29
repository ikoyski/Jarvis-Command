---
name: mcp-integration
description: Add, configure, debug, and test built-in or remote MCP servers in Jarvis Command, including provider-neutral OAuth discovery, DCR, PKCE, per-session tokens, and manual custom headers.---

# MCP Integration Skill

Use this skill when connecting remote MCP endpoints (such as `https://homelab-mcp.ikoyski.top/mcp`), extending built-in MCP servers, or exporting `.mcp.json` configurations for Claude Code.

## Key Files
- `server/mcpManager.ts` — `McpHubManager` class, built-in `McpServer` registrations, `sendStatelessJsonRpc()`, `addRemoteMcpServer()`, `callTool()`, and `validateExternalUrl()`.
- `server.ts` — REST API endpoints `/api/mcp/servers` (GET/POST/DELETE) and `/api/mcp/call` (POST).
- `src/components/McpHubView.tsx` — UI for connecting servers, setting `clientId`/`clientSecret`/`headerMode`/`customHeaders`, running tools, and inspecting audit logs.
- `src/types/assistant.ts` — `McpServerSummary`, `McpToolInfo`, `ToolExecutionLog`.

## Provider-Neutral OAuth for Remote MCP

- `server/oauthManager.ts` owns protected-resource and Authorization Server metadata discovery, DCR, PKCE state/verifier handling, token refresh, and browser-session token storage.
- Configure OAuth per MCP connection in the MCP Hub. Do not hardcode a provider issuer, resource URL, scope, audience, or central user identity into code or environment defaults.
- Discover the Authorization Server through Protected Resource Metadata and support RFC 8414 plus OpenID Connect Discovery. For scopes, use the current MCP order: the 401 challenge scope first, then the Protected Resource Metadata scopes_supported list, then a user-entered scope only when the server provides no guidance.
- Validate a present RFC 9207 issuer parameter on both success and error callbacks; require it when the validated server metadata advertises authorization_response_iss_parameter_supported=true.
- Include the canonical Protected Resource Metadata resource URI in authorization, token, and refresh-token requests.
- Client registration priority: pre-registered Client ID, CIMD when Jarvis is HTTPS and the Authorization Server advertises it, then DCR for older Authorization Servers, then request user-supplied Client ID.
- The exact callback is derived from `JARVIS_PUBLIC_URL` and ends in `/auth/callback`. It must be explicitly allow-listed by the Authorization Server operator. Private-LAN HTTP callbacks must be exact operator-configured URIs on a trusted LAN; HTTPS is preferred.
- Persist only public DCR client registration metadata in `JARVIS_DATA_DIR/oauth-clients.json`. Access/refresh tokens remain server-side in memory, isolated per browser session. Jarvis itself must remain usable without any OAuth connection.
- Do not assume tokens from separate MCP servers identify the same user. Do not return OAuth tokens or auth headers in API summaries.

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
