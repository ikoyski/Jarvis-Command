# HTTP API Reference

The API is implemented in `server.ts`. This page records the current routes and their purpose; it is not an OpenAPI specification.

## Authentication and request protection

When `JARVIS_APP_PASSWORD_HASH` is configured, the application requires a signed `jarvis.sid` cookie for the SPA and protected APIs. The sign-in, authentication-status, OAuth callback, public client-metadata, and Grafana Sentinel webhook routes are exceptions. The Grafana webhook does not use the browser session; it requires its dedicated Bearer secret. Successful sign-in rotates the session.

Mutating `/api/*` requests are checked against the request Origin when an Origin header is present. Requests with a mismatched or malformed Origin are rejected. The app password gate is optional in development, but a password hash is required in production.

## Routes

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/login` | Serves the sign-in page when authentication is enabled. |
| GET | `/api/auth/status` | Returns `enabled` and `authenticated`. |
| POST | `/api/auth/login` | Checks a password, applies login rate limiting, rotates the session, and sets the signed cookie. |
| POST | `/api/auth/logout` | Revokes the current session, tears down its MCP manager, and clears the cookie. |
| GET | `/oauth/client-metadata.json` | Serves the CIMD document when the deployment is configured with a public HTTPS URL. |
| GET | `/auth/callback` | Completes MCP OAuth authorization and returns a popup/redirect completion page. |
| GET | `/api/status?mode=auto` | Returns engine readiness, internet connectivity state, MCP server summaries, recent tool logs, Home Assistant entities, and Claude Code MCP config. |
| POST | `/api/sentinel/grafana` | Accepts a Grafana Alerting webhook authenticated with the dedicated Sentinel Bearer secret (not the browser-session cookie); validates and queues a bounded in-memory event. |
| GET | `/api/sentinel/events` | Streams transient incident/connectivity notifications to the authenticated browser using Server-Sent Events. |
| POST | `/api/assistant/chat` | Executes an agent turn and returns the response, tool-call logs, and any visual/browser handoff payloads. |
| GET | `/api/tts/providers` | Returns configured TTS providers and, when available, the ElevenLabs voice catalog. |
| POST | `/api/tts` | Synthesizes speech using the selected or automatically routed TTS provider. |
| POST | `/api/transcribe` | Transcribes a base64-encoded audio recording with Gemini. |
| GET | `/api/mcp/servers` | Lists MCP servers, recent tool logs, and Claude Code MCP configuration. |
| POST | `/api/mcp/servers` | Connects a remote MCP server or stores a Stdio config export entry. |
| POST | `/api/mcp/servers/:id/retry` | Retries a saved OAuth MCP connection or the built-in Playwright worker. |
| POST | `/api/mcp/servers/:id/reauthorize` | Creates an OAuth authorization URL for a saved OAuth connection. |
| DELETE | `/api/mcp/servers/:id` | Removes a user-added MCP/OAuth connection; built-in servers cannot be removed. |
| POST | `/api/mcp/oauth/start` | Starts OAuth discovery/client registration and returns an authorization URL. |
| GET | `/api/mcp/oauth/status` | Returns the current session's OAuth connections and connection errors. |
| POST | `/api/mcp/call` | Invokes a connected MCP tool directly from the UI. |
| GET | `/api/mcp/media-stack/config` | Returns Media Stack service URLs and credential-presence flags; never returns saved secrets. |
| PUT | `/api/mcp/media-stack/config/:service` | Saves or clears one Media Stack service configuration. |
| POST | `/api/mcp/media-stack/test/:service` | Tests connectivity and authentication for one configured Media Stack service. |

The server attaches the current browser session's MCP manager to `/api/status`, `/api/assistant/*`, and `/api/mcp/*` requests.

### Grafana Sentinel webhook

`POST /api/sentinel/grafana`

This is a server-to-server endpoint. It does **not** require the Jarvis browser session cookie; it authenticates with the dedicated `SENTINEL_WEBHOOK_SECRET`.

Configure a Grafana Alerting Webhook integration with:

- URL: `https://<jarvis-host>/api/sentinel/grafana` (or the private LAN URL reachable by Grafana).
- Header: `Authorization: Bearer <SENTINEL_WEBHOOK_SECRET>`.
- Body: Grafana's standard webhook JSON payload with a top-level `status` of `firing` or `resolved` and a non-empty `alerts` array.

The webhook body limit is 256 KB and up to 50 alerts are normalized from one payload. HTTP 202 means the payload was accepted into the in-memory processing path; it does not mean the investigation has finished. Queue-full responses are HTTP 503 and include `Retry-After: 5`. Other response codes are 400 for an invalid payload, 401 for a missing/invalid Bearer secret, 413 for a body exceeding the limit, and 503 when the secret is not configured.

Keep existing Grafana email delivery. Add the Jarvis Webhook integration to the contact point or policy that should notify Jarvis rather than replacing the current Email integration.

`GET /api/sentinel/events` is a separate, authenticated browser SSE stream. It sends transient incident/connectivity updates to connected Jarvis clients; it does not persist or replay missed events. A diagnosed firing event includes a structured incident report for the Console WebUI. Resolved-only notifications announce recovery but do not run a new AI diagnosis.

See [Sentinel Operations](sentinel.md) for end-to-end Grafana configuration, exact Docker matching, optional Homelab MCP evidence collection, report status meanings, and troubleshooting.

## Request payloads

### Sign in

`POST /api/auth/login`

```json
{ "password": "the application password" }
```

A successful response is `{ "authenticated": true }`. The server sets the signed, HttpOnly session cookie. Failed attempts are rate-limited.

### Agent turn

`POST /api/assistant/chat`

Common request fields:

```json
{
  "prompt": "Summarize the status of my systems",
  "history": [
    { "role": "user", "text": "Earlier question" },
    { "role": "assistant", "text": "Earlier answer" }
  ],
  "voiceId": "jarvis-butler",
  "engineMode": "auto",
  "autoProviderOrder": [
    "claude-code-cli",
    "openrouter-claude",
    "ollama-local",
    "ollama-cloud",
    "anthropic-api",
    "gemini-mcp"
  ]
}
```

Optional `customPersona` fields can override `stylePrompt`, `prebuiltVoice`, and `systemPersonaHint`. The response includes the orchestrator result and current `homeEntities` and `recentLogs`. A result may also contain a `webUi` payload or `browserActions` for the frontend to handle. Browser actions are reported as queued/accepted by the server; the client is responsible for reporting whether a popup opened or was blocked.

### Speech synthesis

`POST /api/tts`

```json
{
  "text": "Systems are ready.",
  "voiceId": "jarvis-butler",
  "ttsProvider": "auto",
  "ttsProviderOrder": ["elevenlabs", "gemini"],
  "elevenLabsVoiceId": "optional-provider-voice-id"
}
```

Optional fields include `prebuiltVoice` and `stylePrompt`. The response contains `base64Wav`, `mimeType`, and `providerUsed`. The actual MIME type is authoritative for playback. Gemini TTS quota errors can return HTTP 429; other provider failures generally return HTTP 502.

### Speech transcription

`POST /api/transcribe`

```json
{
  "base64Audio": "base64-encoded-audio",
  "mimeType": "audio/webm"
}
```

Returns `{ "transcript": "recognized words" }`.

### Add an MCP connection

`POST /api/mcp/servers`

For remote HTTP MCP:

```json
{
  "name": "Example MCP",
  "transport": "streamable-http",
  "url": "https://mcp.example.com/mcp",
  "bearerToken": "optional-token",
  "clientId": "optional-client-id",
  "clientSecret": "optional-client-secret",
  "headerMode": "auto",
  "customHeaders": {
    "X-Example-Header": "optional-value"
  }
}
```

Supported transport values are `streamable-http`, `stateless-http`, `sse`, and `stdio-config`. For a `stdio-config` entry, send `name`, `transport: "stdio-config"`, `command`, and optional `args`/ `description`. This creates an exportable Claude Code config entry; Jarvis does not launch that process itself.

OAuth is started separately through `POST /api/mcp/oauth/start`, with `name`, `url`, `transport`, and optional `issuer`, `scope`, and `clientId`. The response contains an `authorizationUrl`; open it in the browser to complete PKCE authorization.

### Configure the built-in Media Stack

`GET /api/mcp/media-stack/config` returns `persistent` and a `services` array. Each service entry contains its ID, display name, base URL, configured state, and boolean flags indicating whether credentials are saved. Secret values are never returned.

`PUT /api/mcp/media-stack/config/:service` accepts one of `jellyfin`, `sonarr`, `radarr`, `prowlarr`, or `qbittorrent`. Example API-key service request:

```json
{
  "baseUrl": "http://media-pve:8096",
  "apiKey": "provided-only-when-setting-or-rotating-the-key"
}
```

For qBittorrent, send `authMode: "credentials"` with `username` and `password`, or `authMode: "api-key"` with `apiKey` (the API-key method requires qBittorrent 5.2.0 or newer). Blank/omitted credential fields preserve existing secrets; `clearApiKey`, `clearCredentials`, or `clearService` explicitly removes saved values. The endpoint returns only the redacted config view.

`POST /api/mcp/media-stack/test/:service` checks the configured API and returns a sanitized success detail or an error. The Media Stack MCP exposes its tools through the agent's MCP tool loop and `/api/mcp/call`:

| Tool | Purpose |
| --- | --- |
| `media_search_library`, `media_list_series`, `media_list_series_episodes`, `media_search_music`, `media_list_music`, `media_search_movies`, `media_search_series` | Search and browse Jellyfin content or discover Sonarr/Radarr metadata. |
| `media_get_playback_sessions` | List Jellyfin client sessions and their remote-playback capabilities. |
| `media_get_desktop_web_url` | Build a Jellyfin Web item-details URL for Browser Control when the desktop Web session is not yet online. Opening the URL does not itself start playback; the user may need to sign in. |
| `media_play_item` | Send selected Jellyfin item IDs to a validated remote-capable client session. Artist IDs resolve to an instant mix; series/season containers must first be resolved to episodes. |
| `media_control_playback` | Send play-state commands to clients advertising `PlayState`, or volume/mute general commands when that exact command appears in `supportedCommands`. `SetVolume` accepts an integer from 0 to 100. |
| `media_get_download_queue`, `media_get_indexer_status`, `media_stack_status` | Read-only download, indexer, and service status. |

Playback requests re-check that the selected session is still online and advertises `SupportsMediaControl`; play-state controls require the `PlayState` capability. Volume and mute commands require the corresponding general command in `SupportedCommands`. The desktop destination is the user's normal Jellyfin Web browser session, not Playwright. Other destinations are online Jellyfin clients such as a TV, phone, or another computer. Sonarr, Radarr, Prowlarr, and qBittorrent operations remain read-only.
### Home Assistant MCP tools

| Tool | Behavior |
| --- | --- |
| `ha_list_entities` | Lists live entity states, current readings, discovered scenes, and Area names resolved through Home Assistant's authenticated WebSocket entity/device/Area registries. Supports optional Area-name and domain filters. It does not impose a fixed entity-count limit. |
| `ha_control_device` | Verifies the exact live entity, then permits light/switch on/off/toggle, climate target-temperature, and lock/unlock actions. Sensor domains are read-only. Returns a newly fetched state after the service call. |
| `ha_activate_scene` | Activates a real scene by exact `scene.*` entity ID or unique friendly name in live mode. Simulated demo scenes are limited to the local bridge when live HA credentials are absent. |
| `ha_confirm_device_control` | Executes a previously challenged smart-plug power-off only with the exact six-digit, one-time confirmation code. Confirmations expire after ten minutes; sensor entities and other unsupported domains remain read-only. |

The Smart Home Dashboard uses the entity snapshot returned after MCP calls, groups cards by Home Assistant Area, exposes clickable controls for supported light/switch entities, and displays sensor values with their units as read-only data. Sensor cards may show power, voltage, current, or energy when those readings are exposed by the integration. Area names fall back to `Unassigned` if the registry WebSocket lookup is unavailable; the entity states are still returned with a metadata warning.

### Run an MCP tool

`POST /api/mcp/call`

```json
{
  "toolName": "geo_open_meteo_weather",
  "args": { "latitude": 14.6, "longitude": 121.0 }
}
```

The response includes the execution log, parsed result, current Home Assistant entity snapshot, and recent logs. Tool names must be present on a currently connected server. Built-in Playwright tools can also be invoked from Direct Tool Runner when connected.

## Operational notes

- API keys and OAuth secrets are stored server-side and are not returned in MCP server summaries.
- `/api/status` includes provider readiness, not a guarantee that every upstream provider is currently reachable.
- The MCP Hub keeps a bounded recent execution log; it is diagnostic UI state, not an immutable audit/compliance log.
- Express JSON request bodies are limited to 15 MB.

## CCTV Viewer API

All CCTV routes are same-origin Jarvis endpoints and require the existing authenticated Jarvis browser session. The backend uses `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN`; neither credential nor Home Assistant's per-stream HLS token is returned to the browser.

| Method and path | Purpose |
| --- | --- |
| `GET /api/cctv/cameras` | Discovers and returns Home Assistant `camera.*` entities using friendly names and inferred site. |
| `GET /api/cctv/status` | Checks Home Assistant `GET /api/` with the configured Bearer token and reports connection state plus active stream count. |
| `POST /api/cctv/cameras/:entityId/hls` | Starts an HLS stream through Home Assistant's authenticated WebSocket `camera/stream` command and returns a Jarvis-local playlist URL plus an opaque session ID. |
| `GET /api/cctv/hls/:sessionId/:resourceId` | Proxies an HLS playlist or media resource from Home Assistant; playlist resource URLs are rewritten to same-origin Jarvis routes. |
| `POST /api/cctv/hls/:sessionId/close` | Releases a Jarvis HLS session using a page-unload-compatible beacon request. |
| `DELETE /api/cctv/hls/:sessionId` | Releases a Jarvis HLS proxy session when the player closes. |
| `GET /api/cctv/cameras/:entityId/snapshot` | Returns a bounded image response (maximum 2 MiB) for an approved camera using Home Assistant's snapshot endpoint. |
| `GET /api/cctv/cameras/:entityId/stream` | Legacy multipart MJPEG proxy retained for compatibility; the CCTV Viewer uses the HLS routes instead. |

The CCTV inventory is discovered from Home Assistant `GET /api/states` and includes camera-domain entities. Existing XMEye labels remain as metadata overrides; new cameras use Home Assistant friendly names, with Lot 1 / Lot 7 grouping inferred from the name. Inventory lookups are cached for 15 seconds. HLS, snapshot, and legacy stream routes accept only entities present in the discovered inventory. Home Assistant credentials and HLS tokens remain server-side. The effective concurrent stream limit equals the number of camera entities currently discovered from Home Assistant. There is no separate stream-limit environment variable: adding a camera raises the limit automatically, and removing a camera lowers it for new sessions without forcibly terminating active feeds. If existing sessions exceed the reduced camera count, new sessions are rejected until the count falls below it. The inventory is cached for 15 seconds, and the open CCTV Viewer refreshes it every 30 seconds while visible. A Jarvis capacity rejection is HTTP 429 with `Retry-After`, which the browser reconnect logic honors. A 429 returned by Home Assistant for an HLS playlist or media resource is passed through with its `Retry-After` header and logged separately. Browser pagehide events send a close beacon for every tracked HLS session, normal player unmounts use DELETE, and inactive sessions expire after 30 seconds as a fallback.
