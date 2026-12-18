# Dynamic WebUI Architecture

The Dynamic WebUI is Jarvis's structured presentation layer inside the Console. Agent providers share one renderer and one view registry; they do not define provider-specific frontend layouts.

## Responsibilities

The agent/orchestration layer decides when a visual view will help and supplies a typed payload. The server validates/normalizes the payload, the Console tab manager assigns it a stable tab identity, and the shared frontend renderer selects the view component.

The WebUI stage can be hidden, split, or wide independently of chat. Tabs remain available when the stage is hidden. The homepage remains pinned; transient views are updated or deduplicated by identity rather than endlessly opening duplicates.

## Supported view kinds

The current view registry in `src/webui/registry.ts` is authoritative.

| Kind | Purpose |
| --- | --- |
| `home_dashboard` | Live Home Assistant entities, Area filters, sensors, and supported controls. |
| `tactical_map` | Grounded locations, routes, and spatial context. |
| `analytics_dashboard` | Reusable KPI, chart, and inventory-table presentation for host, Proxmox, Docker, and Media Stack data. |
| `code_workspace` | Repository/workspace file content and command output supplied by connected tools. |
| `briefing_page` | Structured text summaries, sections, and suggested actions. |
| `incident_report` | Sentinel report with evidence, finding statuses, and recommended checks. |
| `web_embed` | A preflight-inspected webpage or a selected YouTube video. |
| `cctv_viewer` | Dynamic Home Assistant camera inventory, HLS feeds, still frames, and camera focus. |

A view's presence in the registry means the renderer supports the shape; it does not mean all data sources required to populate it are configured.

## Homepage shortcuts

The current homepage has these built-in shortcuts:

| Shortcut | Mode | Data source |
| --- | --- | --- |
| CCTV Surveillance | Direct | Home Assistant camera inventory and Jarvis HLS proxy. |
| Smart Home | Direct | Home Assistant entity snapshot. |
| Host Telemetry | Direct | Jarvis runtime metrics. |
| Proxmox | Agent-powered | Connected Homelab MCP tools. |
| Docker | Agent-powered | Connected Homelab MCP tools. |
| Media Stack | Agent-powered | Configured Media Stack MCP tools. |

Additional homepage/task shortcuts can create maps, inspect files, search videos, or present a webpage. Agent-powered dashboards require the corresponding service to be connected and should display only values returned by that service.

## Payload and registry relationship

Payload types live in `src/types/assistant.ts`; view labels, descriptions, and grouping live in `src/webui/registry.ts`. The registry is used to keep navigation labels and view discovery consistent. Dashboard shortcuts are declared next to the view registry.

When adding a view:

1. Add the discriminated payload type.
2. Add a registry entry with a short user-facing label, description, and group.
3. Implement the shared renderer/component.
4. Add tab identity and update behavior.
5. Add tests for payload handling, deduplication, and relevant view behavior.
6. Update the user and architecture documentation.

Do not add a different layout for each AI engine. The data should be tool-backed and normalized before the shared renderer receives it.

## Tab lifecycle

The pinned homepage is stable. Other tabs are identified by stable payload identity when available; repeated reports or views can update an existing tab rather than duplicating the same context. Closing or selecting a tab does not change the underlying service state.

The Console listens for Sentinel and Scheduler events separately from ordinary agent messages. A Sentinel incident report is presented as a dedicated `incident_report` view; the chat event is a concise notification. The complete evidence report remains in the report tab.

## Embed trust and browser distinction

A webpage payload is not assumed embeddable. Jarvis calls `web_inspect_url` against the exact requested URL before deciding whether it can present an iframe or should fall back to a browser-tab handoff. A successful `present_webui` response means the view was prepared and preflight succeeded; it does not prove that the cross-origin browser page visibly rendered.

A YouTube embed must use a video ID returned from the YouTube search tool. A webpage embed is different from Browser Control and Playwright.

## CCTV resource lifecycle

CCTV is rendered through the shared WebUI but streams are server-proxied. The browser obtains an opaque session identifier and Jarvis-local HLS playlist URL; the backend keeps Home Assistant's stream credentials server-side. Players release sessions on unmount/pagehide and use bounded reconnect behavior after transient failures. See [CCTV Guide](cctv-guide.md).

## Maintenance invariants

- Keep payload types and view registry in sync.
- Use the shared renderer across all AI providers.
- Do not invent dashboard telemetry; show source-backed values and label unavailable data.
- Preserve stable IDs used for tab deduplication and view updates.
- Keep browser embeds subject to exact-URL preflight.
- Keep privileged data-source connections and secrets on the server.

## Planned Google Workspace views

Google Workspace will use this same registry and renderer. The planned `google_workspace` view family will carry a typed service payload for Gmail, Calendar, Drive, Tasks, Contacts, Docs, or Sheets. The server-side Workspace adapters and action registry will normalize API results and construct the payload; model providers will not generate UI. See [Google Workspace Integration Architecture](google-workspace-architecture.md) for the action, OAuth, scope, confirmation, and delivery design. This is planned architecture; the service integration is not yet implemented.
