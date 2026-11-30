---
name: mcp-integration
description: Add, configure, debug, and test built-in or remote MCP servers in Jarvis Command, including provider-neutral OAuth discovery, DCR, CIMD, PKCE, AES-256-GCM persistent registry, and manual custom headers.
---

# MCP Integration Skill

Use this skill when connecting a remote MCP endpoint, extending built-in MCP servers, or exporting `.mcp.json` configurations for Claude Code.

## Key Files
- `server/mcpManager.ts` — `McpHubManager` class, built-in `McpServer` registrations, `sendStatelessJsonRpc()`, `addRemoteMcpServer()`, `callTool()`, `validateExternalUrl()`, and `validateExternalUrlWithDns()`.
- `server/oauthManager.ts` — `JarvisOAuthManager` handling protected-resource metadata discovery, RFC 8414 / OIDC discovery, CIMD, DCR, PKCE, token refresh, and shared `mcp-registry.enc` AES-256-GCM persistence.
- `server.ts` — REST API endpoints `/api/mcp/servers` (GET/POST/DELETE), `/api/mcp/servers/:id/retry`, `/api/mcp/servers/:id/reauthorize`, `/api/mcp/oauth/start`, `/api/mcp/oauth/status`, `/api/mcp/call`, and `/auth/callback`.
- `src/components/McpHubView.tsx` — UI for connecting servers (manual headers or popup/fallback OAuth 2.1 + PKCE), running tools, retrying/reauthorizing OAuth connections, and inspecting audit logs.
- `src/types/assistant.ts` — `McpServerSummary`, `McpToolInfo`, `ToolExecutionLog`.

## Provider-Neutral OAuth for Remote MCP

- Configure OAuth per MCP connection in the MCP Hub. Do not hardcode a provider issuer, resource URL, scope, audience, or central user identity into code or environment defaults.
- Discover the Authorization Server through Protected Resource Metadata and support RFC 8414 plus OpenID Connect Discovery. For scopes, use the current MCP order: the `401` challenge scope first, then Protected Resource Metadata `scopes_supported`, then a user-entered scope only when the server provides no guidance.
- Validate a present RFC 9207 `iss` parameter on both success and error callbacks; require it when server metadata advertises `authorization_response_iss_parameter_supported=true`.
- Include the canonical Protected Resource Metadata `resource` URI in authorization, token, and refresh-token requests.
- Client registration priority: pre-registered Client ID → CIMD (`/oauth/client-metadata.json`) when Jarvis has an HTTPS public URL and the Authorization Server advertises support → DCR for older Authorization Servers → user-supplied Client ID.
- The exact callback is derived from `JARVIS_PUBLIC_URL` (or `APP_URL` / localhost in dev) and ends in `/auth/callback`. It must be explicitly allow-listed by the Authorization Server operator. Private-LAN HTTP callbacks must be exact operator-configured URIs on a trusted LAN; HTTPS is preferred.
- Public DCR client registrations are stored in `JARVIS_DATA_DIR/oauth-clients.json`, and established OAuth MCP server definitions + tokens are persisted in `JARVIS_DATA_DIR/mcp-registry.enc` encrypted with AES-256-GCM (`JARVIS_TOKEN_ENCRYPTION_KEY`). Browser login sessions and pending PKCE authorization state stay memory-only per session.
- `McpHubView` prefers a popup OAuth window posting `JARVIS_OAUTH_COMPLETE` back to `window.opener` so chat history is preserved, falling back to full-page redirect if popups are blocked.
- Do not assume tokens from separate MCP servers identify the same user. Never return OAuth tokens, bearer headers, client secrets, or custom headers in API summaries.

## Built-in MCP Servers
1. `home-assistant`: `ha_list_entities`, `ha_control_device`, `ha_activate_scene` (uses live `HOME_ASSISTANT_URL` + `HOME_ASSISTANT_TOKEN` when set, otherwise local stateful bridge).
2. `workspace-ops`: `workspace_list_files`, `workspace_read_file`, `system_runtime_metrics`.
3. `spatial-weather`: `geo_open_meteo_weather`, `geo_compute_route`.
4. `web-media`: `web_search_youtube`, `web_inspect_url`.

## Connecting Remote & Stateless MCP Servers
1. **`streamable-http`** (default): Connects via `StreamableHTTPClientTransport`; automatically falls back to `stateless-http` and then `sse` on non-auth errors (`401`/`403` fail fast).
2. **`stateless-http`**: Uses `sendStatelessJsonRpc()` via HTTP `POST` (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`) with `MCP-Protocol-Version: 2025-11-25`. Parses both `application/json` and `text/event-stream` SSE `data:` frames.
3. **Manual Client ID & Auth Headers**:
   - `clientId` sets `clientInfo.name` in the MCP `initialize` handshake and populates headers according to `headerMode`:
     - `auto`: sends `X-Client-Id` and `CF-Access-Client-Id` (plus `X-Client-Secret` / `CF-Access-Client-Secret` if `clientSecret` is provided).
     - `cloudflare-access`: sends only `CF-Access-Client-Id` / `CF-Access-Client-Secret`.
     - `custom`: merges sanitized `customHeaders` JSON (`^[a-zA-Z0-9-]+$`, no CR/LF).
   - `bearerToken` adds `Authorization: Bearer <token>`.

## Security Rules
- Never expose `bearerToken`, `clientSecret`, or `customHeaders` in `toSummary()` or GET responses.
- Keep `validateExternalUrl()` and `validateExternalUrlWithDns()` enforced on all remote MCP URLs and `web_inspect_url` targets to block loopback, private IPv4/IPv6 (including CGNAT & IPv6-mapped IPv4), and metadata SSRF targets.
