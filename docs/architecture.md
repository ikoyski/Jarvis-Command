# System Architecture

Jarvis Command is a self-hosted web application with a React client, Express server, server-side provider adapters, in-process MCP servers, and a separate Playwright worker.

## Runtime overview

```text
Browser
  ├─ React application
  │   ├─ Console and chat
  │   ├─ Voice Studio / Agent Engine / MCP Hub
  │   └─ Dynamic WebUI renderer and view tabs
  │
  └─ Same-origin HTTP / Server-Sent Events
       └─ Express application
            ├─ Authentication and session handling
            ├─ Agent orchestration and provider adapters
            ├─ MCP manager and built-in MCP servers
            ├─ OAuth manager
            ├─ Scheduler service
            ├─ TTS and transcription routes
            ├─ Home Assistant and CCTV proxies
            └─ Sentinel webhook and evidence pipeline

Separate util-pve Compose service
  └─ Microsoft Playwright MCP worker (headless Chromium)
       └─ Jarvis Compose default bridge: jarvis-command_default (no host-published port)

External services
  ├─ AI and speech providers
  ├─ Remote MCP servers, including planned Google Workspace MCP services
  ├─ Home Assistant
  ├─ Jellyfin / Sonarr / Radarr / Lidarr / Prowlarr / qBittorrent
  ├─ Grafana
  └─ Tavily / Open-Meteo / YouTube lookup
```

The browser does not hold provider API keys. It holds user preferences such as the selected agent mode, provider order, persona, theme, wake phrase settings, and audio-alert preference. The server reads secrets from its environment and stores supported integration credentials in the persistent data directory.

## Application entry points

- `server.ts` creates the Express application, authentication gates, REST/SSE routes, and service startup.
- `src/App.tsx` owns the main workspace tabs, chat state, Sentinel event subscription, Auto Speak, and Audio Alerts lifecycle.
- `src/components/` contains the Console, Agent Engine, MCP Hub, Voice Studio, dashboards, and in-app guides.
- `src/webui/` defines the shared WebUI payload/view registry and tab helpers.
- `server/agentOrchestrator.ts` chooses the agent engine and performs provider-specific tool-call loops.
- `server/mcpManager.ts` registers built-in MCP services and manages connected remote MCP servers.
- `server/oauthManager.ts` handles OAuth discovery, PKCE, client registration, token refresh, and persistence.
- `server/scheduler.ts`, `server/mediaStack.ts`, and `server/cctv.ts` implement their respective server-side services.
- `server/sentinel/` contains Grafana webhook processing, connectivity monitoring, bounded evidence collection, diagnosis, and report generation.
- `server/ttsRouter.ts` handles speech synthesis independently of agent selection.

## Request and tool execution flow

1. The browser sends an authenticated request to the Express application.
2. The selected Agent Engine mode and provider priority determine which engine receives the request.
3. The orchestration layer exposes the connected MCP tool catalog in the format expected by that provider. API-based providers use Jarvis-managed tool execution. Claude Code CLI receives a generated MCP configuration and owns its MCP tool loop.
4. Tool calls are routed to the currently connected MCP server, validated by the integration, and recorded in a bounded recent execution log.
5. Results are returned to the agent and then to the browser. When a visual payload is produced, the shared WebUI renderer selects the matching view.
6. Speech synthesis, transcription, Sentinel events, and scheduled notifications use their own routes and state flows; they are not all part of the agent provider router.

A successful HTTP response from an external service is not always proof that an end-user-visible operation completed. Playback, for example, is rechecked against the destination Jellyfin session.

## Built-in MCP topology

The MCP manager creates in-process MCP servers for:

- Home Assistant
- Jarvis Scheduler
- Workspace Ops
- Spatial Geo
- Web & Media
- Media Stack

The Playwright Browser MCP is a separate worker connection. Remote MCP services are added through MCP Hub and can use supported HTTP/SSE transports and OAuth.

Google Workspace is planned as a grouped set of remote Google-hosted MCP connections, one per enabled Workspace service. It is not planned as a second in-process agent or a duplicate set of native Google REST adapters. Its Google-specific OAuth client-secret handling and MCP form-elicitation approval flow must be implemented before connection.

MCP is a shared agent capability, not a Gemini-specific feature. Provider adapters translate tool definitions to each agent API. Claude Code CLI is the exception because it receives a generated MCP server configuration.

## Provider separation

Jarvis has distinct execution paths for separate capabilities:

| Capability | Implementation |
| --- | --- |
| AI agent | Agent Engine Auto/manual router. |
| Speech synthesis | Voice Studio TTS router, independent of the agent. |
| Speech recognition | Gemini transcription path. |
| Web Search | Tavily MCP search tool. |
| Web Research | Jarvis-managed multi-step workflow over search and extraction. |
| Desktop browser | Browser Control handoff to the user's browser. |
| Website automation | Separate Playwright MCP worker. |
| Visual presentation | `present_webui` payload and shared renderer. |
| Sentinel diagnosis | Existing Auto AI router in text-only mode, without tool execution. |

Ollama is one Agent Engine provider backed by the server-side `OLLAMA_WORKERS` registry. The ordered registry contains Cloud and local worker definitions; each entry selects its own endpoint and model, and Cloud credentials are resolved from a named environment variable. Worker secrets are never returned to the browser. When a worker fails, the Ollama adapter tries the next eligible worker. Offline connectivity excludes Cloud workers and tries configured local workers in registry order. CT102 `ai-pve` is deployed (operator-confirmed), with intended Ollama endpoint `http://192.168.0.29:11434`. Do not treat this endpoint as an available worker until the Ollama listener and selected model pass an inference test, the firewall restricts access to CT100 (`192.168.0.22`), and the CT100-to-CT102 path is verified; guest deployment or registry presence alone does not prove reachability.

## Persistent and transient state

| State | Storage / scope | Notes |
| --- | --- | --- |
| Remote MCP registrations and OAuth tokens | Encrypted `JARVIS_DATA_DIR/mcp-registry.enc` | Requires stable encryption key. |
| Media Stack endpoints and credentials | Encrypted `JARVIS_DATA_DIR/media-stack.enc` | Separate encrypted file. |
| OAuth client metadata | `JARVIS_DATA_DIR/oauth-clients.json` | Persistent client registration metadata. |
| Timers, alarms, reminders, scheduled actions | `JARVIS_DATA_DIR/scheduler.json` | Persistent server-side scheduler state. |
| Agent/TTS selection, theme, persona, wake preferences | Browser local storage | Per browser profile. |
| Audio Alerts opt-in | Browser local storage | Each browser must enable/unlock its own output. |
| Recent MCP tool logs | In-memory bounded collection | Diagnostic view, not a durable audit ledger. |
| Sentinel queue, deduplication, connectivity | In-memory server state | No durable incident history or replay after process loss. |
| Connected remote MCP sessions | Session-scoped manager state | Saved registration does not imply a live connection. |

The Compose deployment mounts `jarvis_data` at `/data`. File names and permissions are described in [Security and Operations](security-and-operations.md).

## Deployment topology

The Jarvis repository's supplied `docker-compose.yml` defines:

- `jarvis-command`: Express/React application on container port 3000, bound to host loopback at `127.0.0.1:8088`.
- `jarvis_data`: persistent named volume for server-managed data.
- The Compose project's default bridge network, `jarvis-command_default`, which is created by this application stack. The util-pve Compose project attaches its Playwright worker to this network as an external network.

The `jarvis-playwright` Microsoft MCP worker is owned by the util-pve Compose project. Jarvis's Compose project creates its default network, `jarvis-command_default`; util-pve joins that existing network as external and attaches the worker to it. Jarvis connects to `http://jarvis-playwright:8931/mcp`. On a first deployment, update Jarvis first to create the network, then start the worker and retry the MCP connection. The worker port is not published on the host and is not routed through Caddy.

The optional `docker-compose.sentinel.yml` overlay supplies exact-URL allowlist and Sentinel Homelab MCP connection settings. It does not create or join a shared Docker network. The current homelab route uses the canonical HTTPS Homelab MCP resource with its own OAuth authorization; Jarvis and Homelab MCP remain on separate guest/ingress boundaries.

## Reliability model

Jarvis is a single application process in the supplied deployment. Server-side in-memory state is not shared across multiple replicas. Persistent files preserve selected configuration and schedules, but they do not make all runtime state durable. Sentinel, browser connections, recent logs, and active tool sessions should be treated as process-local.

The Scheduler persists entries and reconstructs due work after restart, with explicit lateness and at-most-once rules for Home Assistant actions. Sentinel uses bounded in-memory processing and no automated remediation. Integration-specific guarantees are documented in their guides.
