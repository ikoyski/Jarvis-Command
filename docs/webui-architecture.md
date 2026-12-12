# WebUI Architecture

Jarvis uses one shared WebUI renderer for every agent provider and MCP integration. Agents select a typed view and provide verified, tool-backed data; the frontend owns layout, styling, interactions, tab lifecycle, and resource cleanup.

## Responsibilities

- \`src/types/assistant.ts\` defines the discriminated \`WebUiPayload\` contract.
- \`server/agentOrchestrator.ts\` publishes the \`present_webui\` tool schema and validates incoming payloads before they reach the browser.
- \`src/webui/registry.ts\` is the catalog of supported view kinds and the canonical dashboard shortcut registry.
- \`src/webui/tabs.ts\` owns stable tab identity, the pinned homepage invariant, de-duplication, tab limits, and close-selection behavior.
- \`src/webui/homeFilters.ts\` owns pure Home Assistant Area/domain filtering.
- \`src/components/WebUiHomepage.tsx\` defines the default landing page, dashboard shortcuts, task shortcuts, and guide entry points.
- \`src/components/SchedulerGuideView.tsx\` renders the in-app Scheduler command guide from the homepage. It is deliberately a local homepage subpage, not a new agent-generated WebUI payload kind.
- \`src/components/WebUiTabBar.tsx\` renders the pinned homepage and closable view tabs.
- \`src/components/DynamicWebUiStage.tsx\` is the shared rendering entry point. Specialized views such as CCTV can delegate to focused components, but should remain inside the same stage and visual token system.

## Dashboard access paths

\`DASHBOARD_SHORTCUT_REGISTRY\` in \`src/webui/registry.ts\` is the canonical catalog of named dashboards. The WebUI Homepage uses it to distinguish deterministic direct shortcuts from dashboards that still need agent-led aggregation through remote MCP tools.

- Direct shortcuts currently open CCTV, Smart Home, and Host Telemetry without invoking an AI provider. Smart Home and Host Telemetry call their existing MCP tools directly; CCTV opens the existing dynamic camera viewer.
- Proxmox, Docker, and Media Stack remain agent-powered because their live data aggregation depends on the connected Homelab and Media Stack MCP tool contracts. Do not replace this with guessed tool names or incomplete dashboard data.
- Voice and chat remain fully supported. The Agent Engine receives the same dashboard registry names and view kinds, gathers live data, and uses the existing \`present_webui\` contract.

Direct navigation is an efficiency path, not a change to Jarvis's voice-first command-console identity. Voice and chat commands such as "go wide" are layout commands for the overall WebUI and must not be interpreted as CCTV camera-grid settings; the agent uses \`browser_control\` with \`set_webui_layout\` for those requests.

## In-app guides

The homepage includes a Guides & Documentation section. The Scheduler Guide opens as a local subpage with command examples and explanatory notes, and returns to the homepage without creating a closable WebUI tab. Its content is also maintained in \`docs/scheduler-guide.md\`.

The Scheduler Guide currently labels all scheduler interactions as planned. It must not imply that timers, alarms, reminders, recurring schedules, or scheduled Home Assistant actions are operational until the corresponding backend and delivery behavior has been implemented and verified.

## View selection

Use the existing typed view contracts rather than creating an agent-specific page:

| User intent | Shared view |
| --- | --- |
| Cameras and live surveillance | \`cctv_viewer\` |
| Lights, switches, sensors, and Area controls | \`home_dashboard\` |
| Proxmox, Docker/container inventory, host telemetry, or Media Stack summaries | \`analytics_dashboard\` |
| Routes and geographic context | \`tactical_map\` |
| Repository files | \`code_workspace\` |
| Structured reports | \`briefing_page\` |
| YouTube and preflight-checked webpages | \`web_embed\` |

For infrastructure dashboards, provide live KPIs and an inventory table in \`analytics_dashboard\`. Do not invent resource names, statuses, capacities, measurements, or counts. The view title should identify the subject (for example, Proxmox Dashboard or Docker Dashboard).

For Home Assistant, obtain the live entity list first. \`areaFilter\` must match an exact Area name returned by Home Assistant; \`entityTypeFilter\` is \`all\`, \`lights\`, or \`switches\`. Filtering is case-insensitive and read-only. Device controls and smart-plug confirmation remain server-validated.

## Tab lifecycle

The homepage is always the first tab and cannot be closed. View tabs are opened or focused by stable identity; repeated requests refresh an existing tab rather than creating duplicates. Closing an active tab selects the closest remaining tab, falling back to the homepage. The collection is bounded to avoid unbounded UI growth. Hiding the WebUI does not discard its tabs.

CCTV streams are resource-bearing: the viewer must unmount when its tab is inactive or the stage is hidden so stream sessions are released. A view's own close action closes its tab rather than hiding the entire WebUI.

## Maintenance rules

1. Add new view kinds to the payload type, registry, server schema/parser, renderer, and tests together.
2. Keep parsing/validation on the server and rendering/state transitions on the client.
3. Put reusable transformations in pure modules under \`src/webui/\`; test those without React.
4. Keep presentation components focused and data-driven. Avoid adding another parallel tab history or provider-specific dashboard implementation.
5. Update this document and the Dynamic WebUI skill whenever the contract or lifecycle changes.
