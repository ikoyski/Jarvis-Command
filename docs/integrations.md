# Integrations

Jarvis combines built-in MCP services with user-configured remote MCP servers and dedicated HTTP integrations. The MCP Hub displays connection state, tools, and recent executions.

## Built-in MCP services

| Service | Main tools and purpose | Requirements |
| --- | --- | --- |
| Home Assistant MCP | `ha_list_entities`, `ha_control_device`, `ha_confirm_device_control`, `ha_activate_scene`; live entities, sensors, scenes, and device controls. | `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN` for live mode. |
| Jarvis Scheduler MCP | Persistent timers, alarms, reminders, and scheduled Home Assistant actions. | Built into Jarvis; optional Home Assistant connection for device actions. |
| Workspace Ops MCP | `workspace_list_files`, `workspace_read_file`, `system_runtime_metrics`; repository/workspace file reading and Jarvis-host runtime metrics. | Built into Jarvis; workspace access is confined by the server. |
| Spatial Geo MCP | `geo_compute_route` and `geo_open_meteo_weather`; route calculations and weather context. | Built into Jarvis; weather data uses Open-Meteo. |
| Web & Media MCP | `web_search_tavily`, `web_extract_tavily`, `web_search_youtube`, `web_inspect_url`; web search, extraction, video search, and webpage preflight inspection. | `TAVILY_API_KEY` for Tavily functions; YouTube lookup has its own upstream dependency. |
| Media Stack MCP | Jellyfin discovery and playback, Arr integrations, Prowlarr/indexer status, and qBittorrent queue/status. | Configure each desired service in MCP Hub. |
| Playwright Browser MCP | Website navigation, accessibility snapshots, element interaction, and form-field operations through a separate managed browser. | The Compose worker or a separately reachable Playwright MCP endpoint. |

The first six services are in-process built-in MCP servers. Playwright is a separate MCP worker and appears as a built-in managed connection.

## Home Assistant

Set `HOME_ASSISTANT_URL` to the base URL and `HOME_ASSISTANT_TOKEN` to a Home Assistant long-lived access token. Jarvis discovers live entity states and registry metadata, including Areas and scenes. The Home Assistant event stream updates browser clients when entity states change.

Immediate controls include supported light/switch actions, climate target-temperature changes, lock/unlock, and scene activation. Sensors remain read-only. The device named **Smart Plug - Server** has a protected power-off path with a one-time confirmation; this is an electrical power cut, not a graceful Proxmox shutdown.

### Scheduled Home Assistant actions

Scheduler device actions are more restricted than immediate controls:

- Only live `light.*` entities and server-marked eligible `switch.*` entities can be scheduled.
- Outlet-classified switches require an exact allowlist entry for a confirmed in-wall relay.
- Plug-in smart plugs and protected power devices remain ineligible.
- The allowlist is `HOME_ASSISTANT_SCHEDULED_RELAY_ALLOWLIST`, a comma-separated list of exact switch entity IDs.
- Jarvis validates the entity before scheduling and again at execution time.

See [Scheduler Guide](scheduler-guide.md) for recurrence, timezone, lateness, and interrupted-action behavior.

## Media Stack

Configure any combination of these services from MCP Hub:

| Service | Current use |
| --- | --- |
| Jellyfin | Library search, movie/series/music browsing, playback-session discovery, remote playback, and supported playback controls. |
| Radarr | Movie lookup and confirmed additions. |
| Sonarr | TV series lookup and confirmed additions. |
| Lidarr | Artist lookup and confirmed additions. |
| Prowlarr | Indexer/service status inspection. |
| qBittorrent | Download queue and service status inspection. |

Service URLs and credentials are stored server-side in encrypted `media-stack.enc`, not returned to the browser. HTTPS is expected for public hosts; HTTP is allowed for private LAN service addresses under the Media Stack URL policy.

### Playback

Jarvis lists the available Jellyfin client sessions and checks whether the selected session advertises remote media-control support. A successful request is not enough to claim playback is underway: the session is queried again and the returned item/state is used for verification.

For the user's desktop browser, Jarvis targets a signed-in Jellyfin Web client session. Opening a Jellyfin URL in the desktop browser does not itself guarantee that a user is signed in or that playback has started.

### Media additions

Radarr, Sonarr, and Lidarr additions use a two-step flow. Jarvis first prepares the exact item and checks for duplicates. It then asks for a separate, exact one-time confirmation code before sending the add request. The follow-up search/import is triggered only after confirmation succeeds. Do not treat preparing an item as adding it.

Prowlarr and qBittorrent tools are currently status/queue oriented; they do not add indexers or mutate download jobs.

## Workspace and host tools

Workspace Ops provides confined workspace file listing/reading and Jarvis-host runtime metrics. It is not a general remote shell, code execution environment, or unrestricted filesystem browser.

## Spatial and weather tools

Spatial Geo provides route computation and weather context for supported visual payloads. The Dynamic WebUI can render a `tactical_map` with grounded location/route data. Map output is a presentation feature; the underlying tool results remain the source of truth.

## Web Search, Web Research, and YouTube

Tavily powers Web Search and extraction:

- `web_search_tavily` discovers sources and supports search depth, topic, time range, and result limits.
- `web_extract_tavily` retrieves readable content from selected public pages after URL validation.
- Web Research is a Jarvis-managed workflow that can break a task into subquestions, search, extract, compare evidence, and synthesize. It is not another AI model provider.
- `web_search_youtube` finds a real video ID before Jarvis presents a YouTube embed.

Search is not browser automation. A search result does not mean Jarvis opened or interacted with the page.

## Browser Control and Playwright

| Feature | Browser | Typical use |
| --- | --- | --- |
| Browser Control | User's desktop browser | Open a URL; show, hide, or resize the Jarvis WebUI. |
| Playwright | Separate managed headless Chromium | Navigate a page, inspect an accessibility snapshot, locate elements, click, fill, and select controls. |

Playwright is exposed only for tasks that call for website interaction. It does not operate the user's desktop Chrome. The current tool allowlist excludes arbitrary JavaScript evaluation, file upload/drop, network-request interception, screenshots, and browser-wide close.

Do not navigate Playwright to private LAN or internal-service addresses. The worker is not a security boundary; see [Security and Operations](security-and-operations.md).

## Remote MCP servers

MCP Hub supports remote Streamable HTTP, stateless HTTP, and SSE connections. OAuth-capable servers can use authorization discovery and OAuth 2.1 Authorization Code with PKCE. Depending on server support, Jarvis can use Dynamic Client Registration or configured client details.

A `stdio-config` entry is an exportable Claude Code configuration. Jarvis does not launch arbitrary local Stdio processes itself.

Remote MCP registrations, connection metadata, and OAuth tokens are stored encrypted at rest when `JARVIS_TOKEN_ENCRYPTION_KEY` is configured. Each browser session has its own connected MCP manager; a saved connection is not a promise that the remote service is currently reachable.

## Google Workspace (planned)

The selected design is to connect **Google's hosted Workspace MCP servers through Jarvis MCP Hub**, not to build a parallel native Google REST adapter for each product. Google publishes separate remote MCP servers for Gmail, Drive, Docs, Sheets, Slides, Calendar, Chat, Tasks, and the People API. Jarvis will group the service-level connections under one Google Workspace area while preserving separate endpoint, scope, and token state as required.

The generally available primary endpoints use `/mcp/v1`. Google recommends this full toolset with MCP form elicitation support. The `/mcp/v1self` endpoints are limited fallbacks for clients without the interactive approval protocol; People API does not provide a self-mode endpoint. Universal Search is a separate Developer Preview and is excluded from the initial plan.

**This integration is not yet connected or implemented.** Before adding the Google endpoints, Jarvis must support Google's documented confidential OAuth client-secret exchange and its form-elicitation request/approval/retry flow. The current generic MCP OAuth and tool-call paths do not yet implement those requirements. Do not assume that entering a Google endpoint URL alone is sufficient.

Implementation details, endpoint URLs, OAuth setup, current compatibility gaps, and rollout order are in [Google Workspace MCP Integration Architecture](google-workspace-architecture.md).

## Integration troubleshooting

**Home Assistant entities are missing.** Check the base URL, token, entity registry access, and server logs. For CCTV specifically, confirm the Home Assistant `camera.*` entities are visible in `/api/states`.

**A Media Stack service cannot connect.** Check that the Jarvis container can resolve and reach the service URL, that HTTP is used only for an allowed private LAN destination, and that the key/account is valid. The Test action reports the connection error.

**A Jellyfin client cannot play.** Confirm that the session is online and reports `SupportsMediaControl` and the required playback capability. Some browser sessions need an active sign-in first.

**Playwright is disconnected.** Confirm the worker is running and use MCP Hub Retry after reviewing `jarvis-playwright` logs.

**A remote MCP connection fails OAuth.** Verify the exact public HTTPS resource URL, issuer, callback address, allowed scopes, client registration policy, and server availability. Reauthorize a saved connection if its tokens have expired or been revoked.
