# Jarvis Command

**A self-hosted AI command console for voice, connected tools, automation, and operational visibility.**

Jarvis Command brings several AI engines and connected systems into one browser-based workspace. It is designed for people who want to run an assistant against their own services while retaining control over which providers, tools, and actions are available.

Jarvis is not one model, one MCP server, or one chat window. It is an application that coordinates distinct capabilities: agent routing, speech, MCP integrations, website automation, structured dashboards, scheduling, CCTV viewing, and Grafana incident notifications.

- **Project site:** https://pages.ikoyski.top/Jarvis-Command/
- **Privacy Policy:** https://pages.ikoyski.top/Jarvis-Command/privacy.html
- **Terms of Service:** https://pages.ikoyski.top/Jarvis-Command/terms.html
- **Repository:** https://github.com/ikoyski/Jarvis-Command
- **Deployment:** Docker Compose or a Node.js process
- **Application:** React, TypeScript, Vite, Express, and MCP

## What it does

| Area | Current capability |
| --- | --- |
| Agent Engine | Auto priority and fallback across AI providers and individually reorderable Ollama workers, or manual engine selection. |
| Voice Studio | ElevenLabs and Gemini TTS routing, 11 voice personas, custom voice styling, Gemini transcription, and optional wake-phrase gating. |
| MCP Hub | Built-in integrations, remote MCP connections, OAuth 2.1 with PKCE, tool discovery, direct tool execution, and connection controls. |
| Smart home | Live Home Assistant entity discovery, device controls, scenes, Area-aware dashboards, and protected power-off confirmation. |
| Scheduler | Persistent timers, alarms, reminders, recurring schedules, and validated scheduled Home Assistant actions. |
| Media Stack | Jellyfin discovery/playback plus controlled Radarr, Sonarr, and Lidarr additions; Prowlarr and qBittorrent status/queue inspection. |
| CCTV | Dynamic Home Assistant camera discovery and authenticated HLS viewing. |
| Browser tools | Desktop Browser Control, a separate managed Playwright browser, Tavily Search/Extract, and a multi-step Web Research workflow. |
| Dynamic WebUI | Dashboards, maps, code workspaces, briefings, webpage/video embeds, CCTV, and Sentinel incident reports. |
| Sentinel | Grafana webhook handling, optional read-only Homelab MCP evidence gathering, structured incident reports, recovery notifications, and offline-aware Auto routing. |

The application has ten visual themes: Dark, Light, Dark v2, Light v2, Matrix Mode, Star Trek LCARS, Stark HUD, and StarCraft Terran, Zerg, and Protoss. Dark and Light are the lightweight choices; the other themes use animated presentation.

## Important capability boundaries

Jarvis deliberately keeps similar-looking features separate:

- **Agent Engine** chooses the model/engine that reasons about a request and calls tools.
- **TTS Router** chooses the speech-synthesis provider independently of the agent.
- **Speech transcription** currently uses Gemini; it is not selected by the TTS Router.
- **Web Search** retrieves sources through Tavily. **Web Research** coordinates multiple searches, extraction, comparison, and synthesis.
- **Browser Control** opens a destination in the user's desktop browser; it does not interact with page elements.
- **Playwright** interacts with websites in a separate managed headless browser.
- **Dynamic WebUI** presents structured, tool-backed data; it is not a general-purpose browser.
- **Sentinel investigation** is read-only. It does not share the broader set of device and media actions available to an authenticated Jarvis user.

See [Architecture](docs/architecture.md) for the full system map and [Integrations](docs/integrations.md) for the MCP service boundaries.

## Get started

For a guided installation, see [Getting Started](docs/getting-started.md).

### Local development

Requirements: Node.js 20 or newer (Node.js 22 recommended) and npm.

```sh
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:3000. Configure only the provider keys and integrations you plan to use. For Gemini Agent and speech transcription, set `GEMINI_API_KEY`. Gemini TTS has its own optional `GEMINI_TTS_API_KEY`; the TTS service does not implicitly reuse the Agent/STT key.

### Docker Compose

Create a private `.env` file, set the production secrets described in [Getting Started](docs/getting-started.md), then run:

```sh
docker compose up -d --build --remove-orphans jarvis-command
```

The application listens on port 3000 inside the container and is bound to host loopback at `127.0.0.1:8088`. Put a trusted reverse proxy in front of it; for the util-pve deployment, Caddy terminates HTTPS on host port `8087` and forwards to this loopback backend. Set `JARVIS_PUBLIC_URL` to the exact browser-facing HTTPS URL, including scheme and port. The Playwright worker is managed separately by the util-pve Compose project and joins Jarvis's existing default Docker bridge network, `jarvis-command_default`. The Jarvis Compose project owns and creates this network. On first deployment, update Jarvis first, then start the util-pve worker. The worker does not publish a host port.

For optional read-only Homelab MCP evidence, Jarvis uses its separately authorized OAuth connection to the canonical HTTPS MCP resource. It does not depend on a shared Docker network. See [Sentinel Operations](docs/sentinel.md) for the current integration boundary and configuration.

## Documentation

### Install and use

- [Getting Started](docs/getting-started.md) — prerequisites, secrets, local run, Docker deployment, and first configuration.
- [User Guide](docs/user-guide.md) — the four workspaces, Console controls, dashboards, and common workflows.
- [Voice and Audio](docs/voice-and-audio.md) — Voice Studio, TTS, transcription, Auto Speak, Audio Alerts, and personas.
- [Scheduler Guide](docs/scheduler-guide.md) — timers, alarms, reminders, recurrence, and safe scheduled device actions.
- [CCTV Guide](docs/cctv-guide.md) — Home Assistant camera setup, filtering, live streams, and troubleshooting.
- [Integrations](docs/integrations.md) — Home Assistant, Media Stack, workspace tools, search, maps, Playwright, and remote MCP.
- [Sentinel Operations](docs/sentinel.md) — Grafana, read-only evidence, incident reports, recovery, and limitations.

### Technical reference

- [System Architecture](docs/architecture.md) — runtime, orchestration, persistence, and service boundaries.
- [Provider Routing](docs/provider-routing.md) — AI engines, TTS, transcription, Search, and Research.
- [Dynamic WebUI Architecture](docs/webui-architecture.md) — payload types, view registry, tabs, and resource lifecycle.
- [System Telemetry and Themes](docs/system-telemetry-theme-architecture.md) — the implemented telemetry model and theme catalog.
- [Voice Wake Phrase](docs/voice-wake-phrase.md) — local wake detection and its current vocabulary limits.
- [HTTP API Reference](docs/api-reference.md) — application, scheduler, Sentinel, MCP, and CCTV routes.
- [Security and Operations](docs/security-and-operations.md) — authentication, secrets, network boundaries, backups, and operational safety.
- [Website Publishing](docs/website-publishing.md) — how the static project site is built and deployed.
- [Docker Image Deployment](docs/docker-image-deployment.md) — Docker Hub publishing after successful CI and private Jenkins deployment.

## Development

Available npm scripts:

```sh
npm run dev       # Express + Vite development server
npm run lint      # TypeScript typecheck (tsc --noEmit)
npm test          # Node test runner through tsx
npm run build     # Vite production build
npm run start     # Start the Express application
```

The GitHub Actions CI workflow uses Bun with the committed `bun.lock` and runs the typecheck, tests, and production build on pushes and pull requests targeting `main`.

Core tests cover agent/provider helpers, authentication and URL safety, Home Assistant, scheduler behavior, Media Stack behavior, Sentinel processing, wake phrase handling, and WebUI tab/dashboard logic. Automated tests do not replace testing against real provider accounts, browsers, Home Assistant, Grafana, or media clients.

## Project layout

```text
server.ts                 Express routes, authentication, SSE, and application startup
server/agentOrchestrator.ts
                          AI provider selection and tool orchestration
server/mcpManager.ts      Built-in and remote MCP connections
server/oauthManager.ts    OAuth discovery, PKCE, refresh, and persistence
server/scheduler.ts       Persistent schedule service and MCP tools
server/mediaStack.ts      Jellyfin and Arr/qBittorrent integrations
server/cctv.ts            Authenticated Home Assistant camera proxy
server/sentinel/          Grafana webhook, evidence gathering, diagnosis, reports
server/ttsRouter.ts       Independent speech-synthesis provider routing
src/App.tsx               Root application state and workspace navigation
src/components/           Console, dashboards, MCP Hub, Voice Studio, and themes
src/webui/                Shared Dynamic WebUI registry and tab helpers
src/voice/wake/           Local sherpa-onnx wake-word integration
tests/                    Unit and integration-oriented tests
docs/                     User, operator, architecture, and API documentation
.claude/skills/           Project-specific development skills
```

## Project status and limitations

Provider credentials, account quotas, network access, browser policies, and device capabilities affect what is usable in a particular deployment. “Configured” does not guarantee that an upstream service will accept a request.

Sentinel is intentionally stateless: incident processing, deduplication, connectivity state, and browser event delivery are held in memory. It does not provide a durable incident timeline or automated remediation. Playwright is a separate automation environment, not a security boundary. Scheduled Home Assistant actions use a strict entity allowlist and lateness policy. Read the relevant operational guides before exposing Jarvis beyond a trusted network.

The source code and tests are authoritative when implementation and documentation disagree. Please report documentation or behavior mismatches through the repository issue tracker.

## Homelab deployment context

The public static project site and the interactive Jarvis application are separate deployments. Read [Website Publishing](docs/website-publishing.md) before changing the public site; it documents the prod-pve Pages copy, the distinction from the GitHub Actions artifact workflow, and the host-side verification procedure. Homelab-specific host addresses, Caddy routes, secrets and runtime inventory are maintained in the private `ikoyski/myhomelab` repository. Do not infer or publish private deployment details from this application repository.
