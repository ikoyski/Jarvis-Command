# HTTP API Reference

This page documents the application routes exposed by the current Express server. Unless stated otherwise, routes require an authenticated Jarvis browser session.

API details can change with the source. The endpoint tables describe the current server route registrations; MCP tool schemas remain discoverable through MCP Hub and the MCP protocol.

## Authentication and OAuth

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/login` | Serves the application login page. |
| `GET` | `/api/auth/status` | Returns current browser authentication state. |
| `POST` | `/api/auth/login` | Validates the shared application password and creates a browser session. |
| `POST` | `/api/auth/logout` | Ends the browser session. |
| `GET` | `/oauth/client-metadata.json` | Serves OAuth client metadata for clients that need Jarvis OAuth discovery. |
| `GET` | `/auth/callback` | Handles the OAuth authorization callback. |

The Grafana Sentinel webhook is an exception: it authenticates with its own Bearer secret rather than the browser session.

## Application and AI

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/status` | Returns provider readiness, connected/pending MCP servers, recent execution logs, Home Assistant entity snapshot, and generated Claude Code MCP config. |
| `POST` | `/api/assistant/chat` | Executes a chat request through the Agent Engine. |
| `GET` | `/api/tts/providers` | Returns the configured/available TTS provider choices and ElevenLabs voices when available. |
| `POST` | `/api/tts` | Synthesizes speech through the server-side TTS router. |
| `POST` | `/api/transcribe` | Transcribes submitted audio through the Gemini-backed speech recognition path. |

`/api/status` indicates configuration/readiness, not a guarantee that the selected upstream provider will accept a request.

## MCP Hub

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/mcp/servers` | Lists MCP server registrations and connection state for the browser session. |
| `POST` | `/api/mcp/servers` | Adds a remote MCP server to the current session/registry. |
| `POST` | `/api/mcp/servers/:id/retry` | Retries a disconnected server. |
| `POST` | `/api/mcp/servers/:id/reauthorize` | Starts or refreshes authorization for an OAuth-managed connection. |
| `DELETE` | `/api/mcp/servers/:id` | Removes a remote MCP server connection/registration. |
| `POST` | `/api/mcp/oauth/start` | Starts OAuth authorization and returns the authorization URL/connection state. |
| `GET` | `/api/mcp/oauth/status` | Lists OAuth connection status and connection errors for this browser session. |
| `POST` | `/api/mcp/call` | Invokes an available connected MCP tool by name and arguments. |

`POST /api/mcp/call` accepts a `toolName` and `args` object. The tool must be present on a currently connected server. Direct Tool Runner may execute state-changing tools; inspect tool definitions and arguments before invoking it.

Remote MCP connections support Streamable HTTP, stateless HTTP, and SSE. A `stdio-config` record is for configuration export; Jarvis does not launch arbitrary local Stdio commands.

## Home Assistant and Scheduler events

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/home-assistant/events` | Authenticated Server-Sent Events stream of Home Assistant entity snapshots/updates. Returns `204` when live Home Assistant is not configured. |
| `GET` | `/api/scheduler` | Returns scheduler timezone and retained schedule entries. |
| `POST` | `/api/scheduler/calendar-event-reminders` | Creates an idempotent persistent reminder for a Google Calendar event. |
| `GET` | `/api/scheduler/notifications` | Returns pending Scheduler notifications. |
| `POST` | `/api/scheduler/notifications/:id/ack` | Acknowledges/removes a delivered pending notification. |

The Scheduler MCP tools create and manage timers, alarms, reminders, and eligible Home Assistant actions. See [Scheduler Guide](scheduler-guide.md) for limits and safety policy.

## Media Stack configuration

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/mcp/media-stack/config` | Returns configured service status without exposing credentials. |
| `PUT` | `/api/mcp/media-stack/config/:service` | Saves or updates one Media Stack service configuration. |
| `POST` | `/api/mcp/media-stack/test/:service` | Tests connectivity/credentials for one configured service. |

Supported service identifiers are `jellyfin`, `sonarr`, `radarr`, `lidarr`, `prowlarr`, and `qbittorrent`. Credentials are stored server-side in encrypted `media-stack.enc`.

## Sentinel

| Method | Path | Authentication | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/sentinel/grafana` | `Authorization: Bearer <SENTINEL_WEBHOOK_SECRET>` | Accepts normalized Grafana Alerting webhooks. |
| `GET` | `/api/sentinel/events` | Jarvis browser session | Sends Sentinel incident, connectivity, and Scheduler events to the Console through Server-Sent Events. |

The webhook accepts a JSON body up to 256 KiB. It supports at most 50 alerts per payload. Sentinel's event stream has no durable replay history; queued/in-flight events are process-local. See [Sentinel Operations](sentinel.md).

## CCTV Viewer

All CCTV routes are authenticated Jarvis same-origin endpoints. Home Assistant credentials and stream tokens remain server-side.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/cctv/cameras` | Discovers available Home Assistant `camera.*` entities. |
| `GET` | `/api/cctv/status` | Checks Home Assistant connectivity and reports active stream count. |
| `POST` | `/api/cctv/cameras/:entityId/hls` | Starts an HLS stream and returns a Jarvis-local playlist URL/session ID. |
| `GET` | `/api/cctv/hls/:sessionId/:resourceId` | Proxies an HLS playlist/media resource; playlist URLs are rewritten to same-origin paths. |
| `POST` | `/api/cctv/hls/:sessionId/close` | Releases an HLS session, including page-unload beacon use. |
| `DELETE` | `/api/cctv/hls/:sessionId` | Releases an HLS session. |
| `GET` | `/api/cctv/cameras/:entityId/snapshot` | Returns a bounded snapshot image for a discovered camera. |
| `GET` | `/api/cctv/cameras/:entityId/stream` | Legacy multipart MJPEG proxy retained for compatibility; the current viewer uses HLS. |

The inventory is discovered from Home Assistant `/api/states`, cached for 15 seconds, and refreshed periodically by the open viewer. The effective concurrent session limit is based on discovered camera count. A Jarvis capacity rejection returns `429` with `Retry-After`; inactive sessions expire after 30 seconds as a cleanup fallback.

## Request limits and response handling

- Sentinel webhook JSON limit: 256 KiB.
- General Express JSON body limit: 15 MiB.
- Provider keys, OAuth tokens, Home Assistant tokens, and Media Stack credentials are never returned in ordinary server status summaries.
- Use the HTTP status and JSON error message returned by the route. Do not treat a successfully accepted request as proof that a downstream device/media action completed; inspect the result/state returned by the integration.

## MCP tool reference

The MCP tool catalog is authoritative and dynamic. Discover tool names and input schemas from MCP Hub or by connecting to the appropriate MCP server.

Major tool groups:

- Home Assistant: `ha_list_entities`, `ha_control_device`, `ha_confirm_device_control`, `ha_activate_scene`.
- Scheduler: `scheduler_create_timer`, `scheduler_create_alarm`, `scheduler_create_reminder`, `scheduler_schedule_home_action`, `scheduler_list`, `scheduler_cancel`, `scheduler_reschedule`, `scheduler_snooze`, `scheduler_extend_timer`.
- Workspace Ops: `workspace_list_files`, `workspace_read_file`, `system_runtime_metrics`.
- Spatial Geo: `geo_compute_route`, `geo_open_meteo_weather`.
- Web & Media: Tavily search/extract, YouTube search, webpage inspection.
- Media Stack: `media_stack_status`, library searches, playback session/control tools, Arr lookup/prepare/confirm tools, and Prowlarr/qBittorrent status tools.
- Playwright: browser navigation, accessibility snapshot, click/fill/select tools available through the separate worker.

See [Integrations](integrations.md) for what each service is permitted to do.