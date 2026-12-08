---
name: mcp-integration
description: Add, configure, debug, and test Jarvis built-in or remote MCP servers, including Playwright, transport fallback, OAuth discovery, PKCE, encrypted token persistence, and Direct Tool Runner behavior.
---

# MCP Integration Skill

Use this skill when connecting a remote MCP endpoint, extending built-in MCP services, changing tool exposure/routing, debugging OAuth, or changing Claude Code MCP config export.

Read [System Architecture](../../../docs/architecture.md), [HTTP API Reference](../../../docs/api-reference.md), and [Security and Operations](../../../docs/security-and-operations.md) before changing the MCP lifecycle or security boundaries.

## Key files

- `server/mcpManager.ts` — `McpHubManager`, built-in registrations, Playwright client, remote transport clients, tool dispatch/logging, `validateExternalUrl()`, and `validateExternalUrlWithDns()`.
- `server/oauthManager.ts` — Protected Resource Metadata and Authorization Server discovery, CIMD, DCR, PKCE, refresh, session state, and AES-256-GCM persistence.
- `server/agentOrchestrator.ts` — MCP tool list selection, AI tool loops, Playwright task classification, and CLI compatibility handling.
- `server.ts` — MCP/OAuth REST API and per-session MCP manager middleware.
- `src/components/McpHubView.tsx` — server list, expandable tool lists, remote connect form, Direct Tool Runner, OAuth popup, retry/reauthorize, and recent execution history.
- `src/types/assistant.ts` — `McpServerSummary`, `McpToolInfo`, and `ToolExecutionLog`.

## MCP session and lifecycle rules

- Each browser session receives its own `McpHubManager` through the `AsyncLocalStorage` context. Keep session work under the current manager; do not accidentally bind new OAuth/remote connections to the process-wide default manager.
- Built-in server entries are not removable. User-added remote MCP connections can be removed.
- MCP Hub collapses per-server tool lists by default. Keep the server status, description, and controls visible independently of the expanded tool cards.
- Direct Tool Runner can invoke a connected tool directly. Prompt-sensitive tool filtering applies to agent tool context; it is not a permission boundary for the Direct Tool Runner.
- Keep execution logs bounded and do not log credential values.
- Stdio entries are configuration exports for Claude Code. Jarvis does not start a child MCP process for a `stdio-config` entry.

## Built-in MCP services

| Server ID | Display name | Tools |
| --- | --- | --- |
| `home-assistant` | Home Assistant MCP | `ha_list_entities`, `ha_control_device`, `ha_confirm_device_control`, `ha_activate_scene` |
| `workspace-ops` | Workspace & Host MCP | `workspace_list_files`, `workspace_read_file`, `system_runtime_metrics` |
| `spatial-geo` | Spatial & Weather MCP | `geo_open_meteo_weather`, `geo_compute_route` |
| `web-media` | Web & YouTube MCP | `web_search_youtube`, `web_search_tavily`, `web_extract_tavily`, `web_inspect_url` |
| `playwright-browser` | Playwright Browser Automation | Upstream browser tools, namespaced `playwright_browser_*` |
| `media-stack` | Media Stack MCP | `media_stack_status`, `media_search_library`, `media_get_playback_sessions`, `media_get_download_queue`, `media_search_movies`, `media_search_series`, `media_get_indexer_status` |

Home Assistant uses its live REST API only when both `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN` are configured; otherwise the in-process stateful local bridge is used. In live mode, `ha_list_entities` reads all current states and uses authenticated WebSocket entity/device/Area registry calls to resolve Area names. Do not cap discovery at 40 entities. Copy only safe display fields into `HomeEntity`; never forward arbitrary HA attributes. If registry lookup fails, preserve the state results, use `Unassigned` for unresolved Areas, and report the metadata warning. Keep a per-session live inventory snapshot; do not show simulated defaults before the first live discovery when HA is configured. `ha_control_device` must validate an exact live entity before calling HA and must preserve the domain/action allowlist: light/switch on/off/toggle, climate set-temperature, and lock/unlock. Sensors and unsupported domains stay read-only. Re-read the entity state after a service call. In live mode, `ha_activate_scene` must resolve an actual scene entity ID or unique friendly name; never apply local demo scene mutations to live Home Assistant. The Smart Home WebUI groups entities by Area, exposes individual switch/light controls, and displays sensor readings read-only. Recognized smart plugs must never be powered off immediately: `ha_control_device` returns a one-time confirmation challenge and warning for an off action (including toggle-to-off). The dashboard must display an explicit confirmation dialog and call `ha_confirm_device_control` only after the user presses Confirm. Conversational callers must show the exact warning and six-digit code and wait for a later user message that repeats that code before calling the confirmation tool; a general yes is insufficient. The Server plug warning must state that power will be cut to the Proxmox host and this is not a graceful shutdown. Confirmations expire after ten minutes and are single-use. Media Stack is implemented in `server/mediaStack.ts`; its configuration UI lives in `src/components/MediaStackConfigPanel.tsx`. It uses one native MCP server and connects directly to user-configured service APIs.

## Playwright MCP

The worker is a separate Microsoft Playwright MCP service. Compose configures `PLAYWRIGHT_MCP_URL=http://jarvis-playwright:8931/mcp`; the port is not published to the host. The worker separately validates the HTTP `Host` header, so Compose passes `--allowed-hosts jarvis-playwright:8931`. Do not treat `--host 0.0.0.0` as an allowlist and do not replace the explicit hostname with `*`.

Jarvis connects with Streamable HTTP, discovers upstream tools, filters against the allowlist, and namespaces names to avoid collisions. Current allowlist:

- `browser_navigate`
- `browser_navigate_back`
- `browser_snapshot`
- `browser_find`
- `browser_click`
- `browser_hover`
- `browser_drag`
- `browser_select_option`
- `browser_type`
- `browser_fill_form`
- `browser_press_key`
- `browser_wait_for`
- `browser_tabs`
- `browser_console_messages`

Do not add these without deliberate review: JavaScript evaluation, unsafe code execution, uploads/drops, network request tools, screenshots, or browser-wide close. The current tool-result pipeline extracts text blocks and does not forward image data to the model.

### Tool exposure and engine support

- `shouldExposePlaywrightTools()` uses the current prompt and recent user prompts to decide whether website interaction is intended.
- Plain desktop navigation and pure research should not add Playwright tools.
- Browser Control remains a separate tool for opening a URL on the user's desktop or toggling WebUI visibility.
- Auto mode skips Claude Code CLI when the task requires Playwright. Explicit CLI mode returns an unsupported-mode error.
- The system prompt treats page content as untrusted and asks for confirmation before consequential actions; this is not enforced by a deterministic server-side approval gate.

### URL/security behavior

Direct `browser_navigate` calls pass through Jarvis URL and DNS validation. This does not intercept page-originated navigation, all redirects, or subresources. The worker is not a security boundary. Keep egress/network policy restrictive and do not assume that Compose-private service discovery by itself protects every target.

When the worker is unavailable, the built-in server is shown with error status. MCP Hub offers Retry, which reconnects the worker for the current session manager.

## Remote MCP transports

Remote connections support:

1. `streamable-http` — default SDK transport.
2. `stateless-http` — HTTP POST JSON-RPC; parses JSON and SSE data-frame responses.
3. `sse` — SSE SDK transport.
4. `stdio-config` — command/argument export only.

Streamable HTTP can try stateless HTTP and then SSE after eligible non-auth failures. Authentication failures (401/403) fail fast; never retry by dropping authorization.

Custom connection headers support:
- Bearer token.
- Client ID / client secret in automatic headers.
- Cloudflare Access header mode.
- Sanitized custom header name/value pairs.

Validate external endpoints with the existing URL/DNS validator before connecting. Never add a bypass for loopback, private IPv4/IPv6, CGNAT, local/internal hostnames, or cloud metadata destinations.

## Provider-neutral OAuth

OAuth is per remote MCP connection and uses Authorization Code + PKCE S256.

1. Discover Protected Resource Metadata and the advertised Authorization Server.
2. Discover RFC 8414 or OIDC metadata and require PKCE S256 support.
3. Resolve a client identifier in this order: supplied/pre-registered ID, CIMD when Jarvis is HTTPS and the issuer advertises support, DCR when available, or user-supplied ID.
4. Include the canonical `resource` identifier in authorization, token, and refresh requests.
5. Validate authorization `state`; validate returned RFC 9207 `iss` and require it when metadata advertises issuer-response support.
6. Refresh access tokens with the retained refresh token; return a reauthorization path when refresh fails.

Never hardcode a provider issuer, resource URL, audience, scope, or user identity.

### Persistence

- Pending PKCE state and verifier are held in memory per Jarvis session.
- Established connection metadata and access/refresh tokens are stored in `JARVIS_DATA_DIR/mcp-registry.enc`, encrypted with AES-256-GCM using `JARVIS_TOKEN_ENCRYPTION_KEY`.
- Media Stack service URLs and secrets are stored separately in `JARVIS_DATA_DIR/media-stack.enc`, AES-256-GCM encrypted with the same key. Never return API keys or qBittorrent credentials to the browser or logs.
- Media Stack is an intentional private-LAN integration. It allows configured private LAN endpoints but blocks loopback, link-local, CGNAT, metadata, multicast, and reserved targets; do not broaden the general remote MCP URL policy.
- Sonarr, Radarr, Prowlarr, and qBittorrent remain read-only. Jellyfin playback is an explicit, session-scoped action: list sessions first, require `SupportsMediaControl` before starting playback, and re-read the session before every play or control command. Play-state commands additionally require the client's `PlayState` capability. Volume/mute commands additionally require the exact general command in the client's `SupportedCommands`; absolute volume is an integer from 0 to 100. Never expose the Jellyfin API key or construct a streaming URL in the frontend. For the desktop destination, target the authenticated Jellyfin Web session in the user's ordinary browser; when none exists, return the item detail URL from `media_get_desktop_web_url`, open it with Browser Control, and explain that the user may need to sign in before retrying. Never use Playwright for visible desktop playback. For another device, ask the user to choose an online Jellyfin client with media-control support. `media_list_series_episodes` supplies playable episode IDs; series and season containers cannot be passed to playback. Artist IDs are resolved through Jellyfin's Items InstantMix endpoint.
- qBittorrent credentials can use Web UI username/password (send the matching Referer, accept legacy HTTP 200 `Ok.` and qBittorrent 5.2+ HTTP 204 success, reuse the returned SID cookie) or qBittorrent 5.2+ stateless API-key Bearer authentication. Keep both paths covered by tests.
- DCR client registrations are stored separately in `oauth-clients.json`.
- Do not overwrite an unreadable registry on key mismatch.
- Never return tokens, Bearer headers, client secrets, or custom headers in server summaries/API responses.

## Verification checklist

After MCP changes, run:

```bash
npm run lint
npm test
npm run build
```

Add tests for tool allowlist/routing, transport fallback, URL blocking, session boundaries, or persistence behavior as appropriate. Do not claim an end-to-end Playwright browser session works based only on unit tests.
