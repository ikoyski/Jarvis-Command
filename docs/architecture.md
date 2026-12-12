# System Architecture

This document describes the implementation in the repository. The source files remain authoritative when behavior changes.

## System at a glance

Jarvis Command is a browser-based React application backed by an Express/TypeScript server. The browser owns the console UI, microphone capture, audio playback, visual presentation, and non-secret preferences. The server owns agent execution, provider credentials, MCP connections, OAuth flows, URL validation, tool execution, and TTS/STT API calls.

```text
Browser
  ├─ React application (Console / Voice Studio / MCP Hub / Agent Engine)
  ├─ Microphone capture + voice activity detection
  ├─ Browser speech playback fallback
  └─ Dynamic WebUI stage
          │ same-origin HTTP
          ▼
Express server
  ├─ Application password gate + signed browser session
  ├─ Agent orchestrator
  │    ├─ Claude Code CLI Agent (generated MCP config)
  │    ├─ OpenRouter Agent (Jarvis-managed MCP tool loop)
  │    ├─ Ollama Local / Cloud Agents (Jarvis-managed MCP tool loop)
  │    ├─ Anthropic API Agent (Jarvis-managed MCP tool loop)
  │    └─ Gemini Agent (Jarvis-managed MCP tool loop)
  ├─ MCP session manager
  │    ├─ Built-in MCP services
  │    ├─ Playwright MCP client
  │    └─ User-configured remote MCP clients
  ├─ OAuth manager + encrypted registry
  └─ Gemini / ElevenLabs speech services
          │
          ├─ External AI, search, OAuth and TTS providers
          ├─ Home Assistant (optional LAN integration)
          └─ Playwright MCP sidecar (Docker Compose)
```

## Frontend composition

- `src/App.tsx` is the root state coordinator. It switches between Console, Voice Studio, MCP Hub, and Agent Engine, and opens the global About dialog from the header.
- `src/components/AboutDialog.tsx` presents the application overview and family dedication in a theme-aware, keyboard-accessible dialog.
- `src/components/ConsoleWorkspace.tsx` renders the chat/tool timeline, toolbar, prompt composer, and collapsible WebUI stage. When the stage is hidden, its grid track and the inter-column/row gap both collapse so no empty strip remains beside or below the console.
- Stark HUD and StarCraft faction workspace-content wrappers must constrain the Console without adding a second scroll container. In Console mode, each wrapper is a `min-height: 0` flex column with hidden outer overflow, allowing `ConsoleWorkspace` to fill the available height so its chat history scrolls internally while the Activity Panel and composer remain fixed. Preserve the existing wrapper overflow behavior for non-Console workspaces.
- `src/components/AcousticCore.tsx` renders the audio activity visualizer and voice-session indicators.
- `src/components/VoiceStudioView.tsx` manages preset/custom personas and TTS provider selection.
- `src/components/McpHubView.tsx` manages server connections, tool discovery, direct tool execution, OAuth actions, retry controls, and recent tool logs.
- `src/components/EngineConfigView.tsx` selects the agent engine and reorders the Auto AI provider priority.
- `src/components/DynamicWebUiStage.tsx` renders structured WebUI payloads, including the interactive CCTV viewer.
- `src/config/cctv.ts` is the shared, fixed XMEye camera catalog used by the payload validator, browser viewer, and backend proxy.
- `server/cctv.ts` exposes authenticated camera inventory, HA status, bounded snapshots, and cancellable MJPEG streams. Home Assistant credentials remain server-side; CCTV does not introduce a new MCP server.
- `src/components/ThemeBackdrop.tsx`, `src/components/LcarsChrome.tsx`, `src/components/StarkHudChrome.tsx`, `src/components/StandardTelemetryChrome.tsx`, `src/components/AnimatedTelemetryChrome.tsx`, `src/components/StarcraftFactionChrome.tsx`, `src/config/themes.ts`, and `src/index.css` provide the visual theme system.
- `src/types/telemetry.ts` derives a theme-independent system telemetry view-model from the root UI state, provider status, MCP server summaries, and real tool execution logs.

The WebUI stage is collapsed initially. It opens when a new visual payload is presented or when the user toggles it. The CCTV viewer is rendered only while the stage is visible; hiding or closing the stage unmounts its image elements and releases camera streams. The application stores non-secret preferences in browser local storage, including the selected theme, engine mode, AI provider order, voice/TTS settings, and selected persona.

## System telemetry

The shared telemetry view-model is derived in the browser by `deriveSystemTelemetry` in `src/types/telemetry.ts`. It is a pure transformation of state already owned by `src/App.tsx`; it does not fetch data, poll independently, or invent infrastructure metrics.

The model separates the Auto Router's first eligible candidate from the last engine that actually executed a request. In manual mode it reports the selected effective runtime instead of an Auto candidate. MCP totals are calculated from returned server summaries: connected servers and tools on connected servers are counted separately from error and disconnected servers. When the initial status response has not loaded, those values remain unknown rather than appearing as zero/healthy.

Voice persona and TTS routing mode come from the selected frontend configuration, while the acoustic state comes from the voice engine's current activity state. Recent activity is the latest timestamped tool execution log and is explicitly presented as the last event, not as a live operation.

Theme chrome consumes this shared model and may arrange or style the fields differently. Star Trek LCARS, Stark HUD, and the standard Dark/Light themes now have dedicated telemetry presentations. LCARS uses a modular swept-elbow rail and a compact horizontal summary on smaller screens. Stark HUD uses layered holographic panels, a telemetry rail on wide desktop, an expandable mobile summary, and an Arc Reactor-inspired acoustic core whose active energy response is driven by the actual audio analyser level. Dark and Light share a restrained, neutral readout rail: wide screens show the full status panels, while smaller screens use an expandable summary. Dark v2, Light v2, and Matrix now use their own theme-specific telemetry chrome: Dark v2 uses deep glass readouts with constellation-blue edges, Light v2 uses airy translucent daylight panels, and Matrix uses compact phosphor-green diagnostic terminal panels. Terran, Zerg, and Protoss now have dedicated StarCraft faction command frames. Terran uses an armored Dominion command deck with hazard-marked mechanical readouts and a tactical radar acoustic core; Zerg uses organic hive membranes, bioluminescent synaptic readouts, and a neural acoustic core; Protoss uses a Khalai command sanctum with crystalline geometry, gold/blue readouts, and a psionic acoustic array. Each faction frame exposes the shared telemetry rail, collapsible mobile summary, and a framed command workspace. Non-console pages inside the Stark and faction workspace shells use an inset content gutter, while Console remains edge-to-edge.

## Agent orchestration

`server/agentOrchestrator.ts` normalizes requests and runs the selected engine. The supported engine modes are:

| Engine mode | Implementation |
| --- | --- |
| `auto` | Tries configured providers in the browser-selected order, then uses Gemini Agent as the final built-in fallback. |
| `claude-code-cli` | Claude Code CLI Agent; runs the local `claude` executable with a generated temporary MCP configuration and uses Claude Code’s own MCP tool loop. |
| `openrouter-claude` | OpenRouter Agent; OpenAI-compatible tool loop managed by Jarvis. |
| `ollama-local` | Ollama Local Agent; native Ollama chat API with Jarvis-managed MCP tool execution. The selected model must support tool calling. |
| `ollama-cloud` | Ollama Cloud Agent; native Ollama chat API against `https://ollama.com` with Jarvis-managed MCP tool execution. The selected model must support tool calling. |
| `anthropic-api` | Anthropic API Agent; Anthropic Messages API with Jarvis-managed MCP tool execution. |
| `gemini-mcp` | Gemini Agent; Gemini function-calling loop with Jarvis-managed MCP tool execution. |

Auto AI priority defaults to Claude Code CLI Agent, OpenRouter Agent, Ollama Local Agent, Ollama Cloud Agent, Anthropic API Agent, then Gemini Agent. The user can reorder the list. Unconfigured providers are skipped; runtime failures allow Auto mode to continue. Local Ollama is opt-in and has no baked-in LAN address. When Sentinel reports internet offline, Auto mode uses configured Ollama Local exclusively until connectivity recovers.

MCP is a shared capability across the API-based agents, not a Gemini-specific feature. Jarvis adapts connected MCP tools to each provider’s native tool-calling format and executes the calls in its server-side orchestration loop. Claude Code CLI is different: Jarvis supplies a generated MCP configuration and Claude Code manages its own MCP tool loop. The internal mode ID `gemini-mcp` is retained for compatibility; the user-facing engine name is **Gemini Agent**.

### Capability-specific routing

The AI Agent router does not own every capability:

- **AI Agent routing** selects the model/engine that interprets the user's request and calls tools.
- **TTS routing** selects ElevenLabs or Gemini speech synthesis independently of the agent engine.
- **STT** currently uses Gemini transcription.
- **Web Search** is provided by the Tavily MCP tools.
- **Web Research** is an orchestrated workflow: the agent breaks a question into sub-questions, searches, extracts selected sources, compares evidence, and synthesizes a response.
- **Browser Control** handles direct open/show/hide/toggle actions in the user's desktop browser/UI.
- **Playwright** is for interacting with website elements in a separate managed browser.
- **Dynamic WebUI** displays structured content in the application; it is not the browser automation engine.

Do not merge these provider registries or collapse these responsibilities when extending the system.

## Sentinel incident response and connectivity

Sentinel is a lightweight subsystem inside Jarvis-Command, not a separate deployment or MCP server. Grafana Alerting remains responsible for alert rules, grouping, notification policies, and existing email contact points. Grafana sends firing/resolved webhook groups to the dedicated Bearer-authenticated `POST /api/sentinel/grafana` endpoint; the webhook does not use a browser session.

The receiver normalizes and validates the payload, suppresses duplicate alert status/fingerprint pairs for five minutes, and queues work in a bounded in-memory queue. Firing alerts produce an acknowledgment, optional read-only Homelab MCP evidence collection, and an AI diagnosis with tools disabled. Resolved-only events produce a recovery notification without a new AI investigation. There is no durable queue, incident database, or replayable incident history.

The optional Homelab MCP investigator uses an explicit read-only allowlist. It requires an existing authorized OAuth connection and may be routed over the optional `docker-compose.sentinel.yml` overlay when both containers share `utility_default`. Docker logs are requested only after a unique exact container/host match; live stats are collected only for running containers. Evidence is bounded and common credential/token patterns are redacted. Home Assistant is not part of Sentinel. If Homelab MCP is not configured or available, alert-payload-only diagnosis remains possible.

The spoken summary is returned separately from a deterministic structured Incident Report. Authenticated browser sessions receive transient events over `GET /api/sentinel/events`. A diagnosed event adds the summary to the Console, can use the configured speech playback when auto-speak is enabled, and opens/updates the Sentinel Incident Report WebUI tab. The report separates alert details, affected-target inventory, evidence/limitations, and assessment/next checks. Verified, caution, unknown, recommended, and not-collected findings are distinct; insufficient evidence leaves the root cause undetermined.

A local connectivity monitor checks two independent public endpoints every 15 seconds. It informs the existing Auto AI Provider Router: when internet connectivity is offline, Auto mode uses configured Ollama Local; when connectivity recovers, normal Auto priority resumes. Manual engine selection remains an explicit user override. This internet-reachability signal is separate from Grafana service alerts and does not prove that individual providers or Homelab integrations are reachable.

For implementation details, Grafana setup, environment variables, matching rules, report semantics, API responses, and troubleshooting, see [Sentinel Operations](sentinel.md).

## Browser capabilities and boundaries

| Capability | What it does | What it does not do |
| --- | --- | --- |
| Browser Control | Opens common sites or HTTP/HTTPS URLs in the user's desktop browser; shows, hides, or toggles the WebUI. | Does not click, type, inspect, or otherwise automate page elements. |
| Playwright Browser Automation | Uses the managed headless Chromium browser to navigate and interact with web pages through MCP tools. | Does not operate the user's desktop Chrome. It is not a search/research provider or a security boundary. |
| Web Search | Uses Tavily to discover current information and relevant pages. | Does not operate a website UI. |
| Web Research | Coordinates queries, extraction, comparison, and synthesis. | Does not replace the independent search provider. |
| Dynamic WebUI | Renders supported structured dashboards, maps, code, briefings, YouTube videos, and verified webpage embeds. | Does not provide general-purpose remote desktop control. |

### Playwright integration

The Playwright MCP worker is a separate Docker Compose service. The Jarvis container connects to `PLAYWRIGHT_MCP_URL`, which Compose sets to the private service endpoint. The worker's HTTP port is exposed to the Compose network but is not published on the host. The worker also validates the HTTP `Host` header separately from its bind address. Compose explicitly allows `jarvis-playwright:8931`, the service hostname and port used by the Jarvis container; it does not disable host validation.

Jarvis creates an MCP client for the active Jarvis MCP session and exposes the tools using the `playwright_browser_*` prefix. Tools are added to an agent turn only when the current prompt or recent user context indicates website interaction. A plain request such as opening Spotify remains a Browser Control action; a request to navigate to a site and find/click/fill something can receive Playwright tools.

The current allowlist maps these upstream tools:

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

Arbitrary JavaScript evaluation, unsafe code execution, upload/drop operations, network-request tools, screenshots, and browser-wide close are not exposed. Screenshots are excluded because the current Jarvis tool-result pipeline is text-oriented and does not pass image content back to the model.

Direct `browser_navigate` destinations are checked with Jarvis URL/DNS validation. That check does not inspect every page-initiated link, redirect, or subresource. Prompt instructions ask the agent to treat page content as untrusted and obtain confirmation before consequential actions, but that confirmation is not a deterministic server-side approval workflow. Deploy egress controls appropriate to the sites and accounts the browser may access.

The built-in Playwright integration is not currently available through the separate Claude Code CLI MCP bridge. Auto mode skips Claude Code CLI for tasks classified as requiring Playwright; explicitly selecting Claude Code CLI returns an unsupported-mode error for those tasks.

## MCP architecture

`server/mcpManager.ts` implements `McpHubManager`. Each authenticated browser session receives its own manager through `AsyncLocalStorage`; requests under `/api/status`, `/api/assistant`, and `/api/mcp` are associated with that manager.

### Built-in MCP services

| Server ID | Display name | Tools |
| --- | --- | --- |
| `home-assistant` | Home Assistant MCP | `ha_list_entities`, `ha_control_device`, `ha_confirm_device_control`, `ha_activate_scene` |
| `workspace-ops` | Workspace & Host MCP | `workspace_list_files`, `workspace_read_file`, `system_runtime_metrics` |
| `spatial-geo` | Spatial & Weather MCP | `geo_open_meteo_weather`, `geo_compute_route` |
| `web-media` | Web & YouTube MCP | `web_search_youtube`, `web_search_tavily`, `web_extract_tavily`, `web_inspect_url` |
| `playwright-browser` | Playwright Browser Automation | Allowlisted upstream browser tools, namespaced as `playwright_browser_*` |
| `media-stack` | Media Stack MCP | `media_stack_status`, Jellyfin search/browse tools, `media_list_series_episodes`, `media_get_playback_sessions`, `media_get_desktop_web_url`, `media_play_item`, `media_control_playback`, download queue and indexer tools |
| `scheduler` | Jarvis Scheduler MCP | `scheduler_create_timer`, `scheduler_create_alarm`, `scheduler_create_reminder`, `scheduler_schedule_home_action`, `scheduler_list`, `scheduler_cancel`, `scheduler_reschedule`, `scheduler_snooze`, `scheduler_extend_timer` |

Jarvis Scheduler is a native, server-owned MCP service shared by authenticated sessions and AI providers. Its worker runs inside the Jarvis server process and stores entries plus unacknowledged notifications in `JARVIS_DATA_DIR/scheduler.json` on the persistent data volume. It supports countdown timers (up to seven days), alarms, reminders, and daily/weekday/weekend/weekly recurrence using the configured IANA timezone (default `Asia/Manila`). Notifications are delivered through the existing authenticated Sentinel event stream and remain queued until a browser client acknowledges them. Auto-speech uses the selected TTS settings when a browser is connected and Auto Speak is enabled. Scheduled Home Assistant actions support exact, live light entities and ordinary relay switches via `light.turn_on`/`light.turn_off` and `switch.turn_on`/`switch.turn_off`. Switches identified as smart plugs/outlets or protected power devices are excluded, as are locks, climate entities, and scenes. Actions more than five minutes overdue are skipped, and an action marked running before a restart is not retried to avoid duplicate device changes. See [Jarvis Scheduler Guide](scheduler-guide.md) for supported commands and operational behavior.

Home Assistant uses the configured live REST API when both `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN` are present; otherwise the built-in stateful local bridge is used. In live mode, `ha_list_entities` retrieves the full current state list without a fixed 40-entity cap and joins entity, device, and Area registries over the authenticated Home Assistant WebSocket API. Entity and device Area assignments resolve to Area names; if registry lookup is temporarily unavailable, states remain available with an `Unassigned` fallback and a metadata warning. Jarvis copies only selected display-safe fields (friendly name, state, brightness, temperature, sensor value, unit, device class, state class, battery, and power) rather than forwarding arbitrary Home Assistant attributes. The latest live inventory is cached per authenticated Jarvis session for dashboard rendering; before the first live discovery, the status snapshot is empty rather than showing simulated sample devices. `ha_control_device` verifies the exact live entity and permits only light/switch on/off/toggle, climate target-temperature, and lock/unlock service combinations. Sensors and other unsupported domains are read-only; successful controls are followed by a fresh entity-state read. `ha_activate_scene` resolves an exact scene entity ID or unique friendly name and activates the real Home Assistant scene. The built-in demo scenes remain available only when live Home Assistant credentials are not configured. The Smart Home WebUI groups the discovered entities by Area, renders independent click-to-toggle controls for each switch/light entity (including multi-gang relays), and displays sensor readings without exposing controls for them. Recognized smart plugs carry a `smart_plug` safety marker; a power-off or toggle-to-off returns a one-time confirmation ID/code and an equipment-specific warning instead of sending the service call. The dashboard presents an explicit confirmation dialog; conversational callers must present the warning and exact six-digit code and wait for the user to repeat that code in a later turn before calling `ha_confirm_device_control`. The Server plug warning explains that this cuts electrical power to the Proxmox host and is not a graceful shutdown; the NVR plug warns that CCTV recording and camera availability will be interrupted. Confirmations expire after ten minutes and can be used once. Workspace tools are confined to the application project workspace and omit selected sensitive/system paths from listings. Spatial routing and weather are separate tool capabilities within the same built-in server. Web media combines YouTube lookup with Tavily search/extraction and webpage preflight inspection. Media Stack is a native in-process MCP server that adapts the Jellyfin, Sonarr, Radarr, Prowlarr, and qBittorrent HTTP APIs. The MCP Hub's Built-in Integrations panel stores each service URL and credential independently. Jellyfin tools search and browse movies, series, episodes, tracks, albums, and artists; list compatible playback sessions; create desktop Web item links; start playback on a selected Jellyfin Web, TV, mobile, or other client; and issue supported pause, resume, stop, seek, rewind, fast-forward, and track-skip commands. Before a play or control command, the server re-reads the active Jellyfin sessions and verifies the chosen session still advertises remote media control. Playback start uses `POST /Sessions/{sessionId}/Playing` with the selected item IDs and play command. Play-state controls use `POST /Sessions/{sessionId}/Playing/{command}` and are available only when the client advertises `PlayState`. Volume up/down, mute/unmute/toggle, and absolute volume use Jellyfin general commands (`POST /Sessions/{sessionId}/Command/{command}` or `POST /Sessions/{sessionId}/Command` for `SetVolume`) and are exposed only when the client advertises the exact command in `SupportedCommands`. Desktop playback targets the user's normal browser through a Jellyfin Web session, not the separate Playwright browser. If that session is not online yet, `media_get_desktop_web_url` returns the configured Jellyfin item's details URL for Browser Control to open; the user may need to sign in before the Web client can be remotely controlled. Remote-device playback targets an online Jellyfin client that advertises `SupportsMediaControl`. Series and season containers are not directly playable; `media_list_series_episodes` provides playable episode IDs. Artist playback resolves a Jellyfin instant mix to track IDs. No Jellyfin API key or stream URL is exposed to the browser. Download queue, Sonarr, Radarr, Prowlarr, and qBittorrent tools remain read-only. Sonarr series metadata lookups retry transient HTTP 503 responses and bounded request timeouts, with at most three total attempts and exponential backoff. Repeated timeouts are reported separately and point operators to Sonarr's `SkyHookProxy` logs; they do not automatically imply that the local Sonarr API is unreachable. qBittorrent supports both the Web UI username/password SID-cookie flow and the stateless API-key flow available in qBittorrent 5.2.0+.

Built-in servers are not removable from MCP Hub. The MCP Hub presents custom MCP servers first, followed by built-in integrations (including Media Stack MCP), and then the MCP Execution Audit Log. Media Stack appears as one built-in server card: its discovered tool list and its five-service configuration section are independently collapsible and both are collapsed by default. Both accordions use smooth height, opacity, and subtle vertical transitions matching the WebUI stage; collapsed content is inert and reduced-motion preferences disable the transitions. The configuration section manages Jellyfin, Sonarr, Radarr, Prowlarr, and qBittorrent URLs and credentials without creating a second Media Stack entry. Playwright has a Retry action when its worker connection is in an error state. Other MCP tool lists are collapsed by default and can be expanded per server. Direct Tool Runner allows an authenticated MCP Hub user to invoke an exposed tool without asking the agent to call it; agent prompt routing does not restrict this UI path.

### Remote MCP transports

User-configured remote MCP servers support:

- Streamable HTTP (the default).
- Stateless HTTP via JSON-RPC POST.
- Server-Sent Events (SSE).
- Stdio configuration export for Claude Code; the server stores and exports the command/arguments but does not spawn that process as a Jarvis-managed MCP connection.

For remote connections, Jarvis validates the URL and resolves DNS to block disallowed local/private/metadata targets. Streamable HTTP can fall back to stateless HTTP and then SSE on eligible non-auth failures; HTTP 401/403 failures do not trigger an authentication bypass fallback. Connections can use a Bearer token, client identifier/secret headers, Cloudflare Access headers, or custom headers. Secrets are not included in server summaries.

## OAuth lifecycle and persistence

Remote MCP OAuth uses Authorization Code with PKCE S256. Jarvis discovers Protected Resource Metadata, then RFC 8414 or OpenID Connect Authorization Server metadata. It includes the canonical resource identifier in authorization and token requests, validates callback state and issuer, and supports:

1. A pre-registered Client ID.
2. Client ID Metadata Documents (CIMD) when the Jarvis public URL uses HTTPS and the issuer advertises support.
3. Dynamic Client Registration (DCR) when available.
4. A user-provided Client ID when automatic registration is not available.

The browser-session's pending state and PKCE verifier remain in memory. Established MCP connection metadata and access/refresh tokens are persisted in `JARVIS_DATA_DIR/mcp-registry.enc` using AES-256-GCM and `JARVIS_TOKEN_ENCRYPTION_KEY`. DCR client registration metadata is stored separately in `oauth-clients.json`. Jarvis refuses to overwrite an encrypted registry it cannot decrypt.

## Dynamic WebUI

The `present_webui` tool accepts a discriminated payload defined by `WebUiPayload` in `src/types/assistant.ts`. The supported kinds are:

- `home_dashboard`
- `tactical_map`
- `analytics_dashboard`
- `code_workspace`
- `briefing_page`
- `web_embed` (YouTube or external webpage)

External webpage embeds require a same-turn `web_inspect_url` call for the exact URL. The server checks the HTTP result and relevant framing headers. A page that blocks framing can queue a desktop-browser fallback; Jarvis does not claim that the browser actually opened until the client reports the result. YouTube embeds use a real video ID returned by `web_search_youtube`.

## Voice pipeline

- `src/hooks/useVoiceEngine.ts` handles browser microphone capture, recording, audio context startup, playback, and Open Convo voice activity detection.
- Push-to-Talk records a single user turn. Open Convo keeps the microphone active for the active conversation session, uses adaptive RMS noise-floor tracking, and automatically ends a turn after the configured pause. Ending Open Convo immediately stops microphone capture and prevents another automatic turn, but it does not cancel a transcript/assistant request already in progress or interrupt that reply's audio playback; the session remains stopped after the reply completes.
- `/api/transcribe` sends recorded audio to Gemini transcription using the v1beta client. The model fallback order is `gemini-3.5-transcribe`, `gemini-3.1-flash-lite`, then `gemini-4-hydrogen`.
- `/api/tts` uses the independent TTS router. Voice Studio can select ElevenLabs or Gemini, or Auto with configurable provider priority. Browser `speechSynthesis` is the client-side playback fallback when server-generated audio cannot be used.
- Persona/style prompts and the selected prebuilt Gemini voice are independent of which AI agent provider handled the request.

## Persistence model

| Data | Location | Notes |
| --- | --- | --- |
| Theme, persona, engine mode, AI priority, TTS settings | Browser local storage | Non-secret, browser-specific preferences. |
| App password hash, provider API keys, public URL, session secret | Deployment environment | Keep private; do not commit secrets. |
| MCP OAuth tokens and connection metadata | `JARVIS_DATA_DIR/mcp-registry.enc` | AES-256-GCM encrypted at rest. |
| Media Stack service URLs and API credentials | `JARVIS_DATA_DIR/media-stack.enc` | AES-256-GCM encrypted at rest with `JARVIS_TOKEN_ENCRYPTION_KEY`; secrets are not returned to the browser. |
| DCR client registrations | `JARVIS_DATA_DIR/oauth-clients.json` | File permissions are restricted by the server. |
| Scheduler entries and unacknowledged notifications | `JARVIS_DATA_DIR/scheduler.json` | Persistent JSON state; file mode `0600`, data-directory mode `0700`; includes schedule lifecycle and one-time execution-recovery state. |
| Active app/OAuth sessions, pending OAuth state, MCP client managers | Server memory | Session state is not a distributed/shared session store. |
| Playwright browser context | Playwright worker memory | Isolated mode; not a durable user profile. |

## Main implementation map

| Area | Files |
| --- | --- |
| HTTP server, authentication middleware, API routes | `server.ts`, `server/authGate.ts` |
| Agent engine routing and tool loops | `server/agentOrchestrator.ts`, `src/types/providers.ts` |
| MCP, built-ins, transports, SSRF validation | `server/mcpManager.ts` |
| Scheduler service, recurrence, persistence, notification queue and MCP tools | `server/scheduler.ts`, `tests/scheduler.test.ts` |
| Media Stack service config, API adapters, and read-only MCP tools | `server/mediaStack.ts`, `src/components/MediaStackConfigPanel.tsx` |
| OAuth discovery, PKCE, tokens, persistence | `server/oauthManager.ts` |
| Desktop Browser Control | `server/browserControl.ts` |
| Gemini models, TTS and STT clients | `server/geminiClient.ts` |
| Independent TTS router | `server/ttsRouter.ts`, `src/types/providers.ts` |
| UI/root state | `src/App.tsx` |
| Theme and voice catalogs | `src/config/themes.ts`, `src/config/voices.ts` |
| Shared data contracts | `src/types/assistant.ts`, `src/types/providers.ts` |
| Automated tests | `tests/core.test.ts` |
| Build and CI | `package.json`, `vite.config.ts`, `.github/workflows/ci.yml`, `Dockerfile`, `docker-compose.yml` |
