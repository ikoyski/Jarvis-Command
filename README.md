# Jarvis Command

Jarvis Command is a voice-first AI command console built with React, TypeScript, Vite, and Express. It combines configurable AI-agent routing, voice personas and independent speech-provider routing, an MCP Hub, managed browser automation, and a structured Dynamic WebUI stage.

## Capabilities

- **Voice console** — Push-to-Talk and Open Convo interaction, adaptive voice-activity detection, optional configurable wake-phrase filtering (custom assistant name and aliases), 11 voice personas, and a Custom Voice Designer. Wake-phrase filtering applies while voice capture is active; it is not an idle-state wake-word detector.
- **Independent speech routing** — Voice Studio supports Auto or manual ElevenLabs/Gemini TTS selection with configurable priority and fallback. Speech recognition currently uses Gemini; browser speech synthesis is the playback fallback. Wake-phrase filtering runs after transcription and before the AI Agent Engine.
- **AI Agent Engine** — Auto or manual selection across Claude Code CLI Agent, OpenRouter Agent, Ollama Local/Cloud Agents, Anthropic API Agent, and Gemini Agent. Auto priority is configurable independently of TTS; Sentinel can route Auto mode to Ollama Local during internet outages.
- **MCP Hub** — Six built-in MCP services, including dynamic Home Assistant entity discovery and controls, a grouped Smart Home WebUI dashboard, and Media Stack MCP for Jellyfin, Sonarr, Radarr, Lidarr, Prowlarr, and qBittorrent. Home Assistant discovery resolves live states and Areas, exposes safe controls for lights/switches, climate and locks, and keeps sensors read-only. Recognized smart plugs require an explicit one-time confirmation before power-off; the Server plug warns that it cuts power to the Proxmox host. Media Stack supports movie/TV/music discovery, Jellyfin client discovery and playback controls, Radarr movie additions, Sonarr series additions, and Lidarr artist additions. Arr additions use the configured root folders and profiles, perform a duplicate check, and require a one-time confirmation code before adding an item and triggering its missing-media search. Download/import queues can be inspected across Sonarr, Radarr, Lidarr, and qBittorrent. The hub also supports user-configured remote MCP connections, OAuth 2.1 + PKCE, direct tool execution, per-server tool discovery, retry controls, and recent tool logs.
- **Playwright Browser Automation** — Operates websites in a separate managed headless Chromium browser. It is distinct from desktop Browser Control, Web Search, and Web Research.
- **Browser Control** — Opens supported destinations in the user's desktop browser and controls WebUI visibility; it does not interact with page elements.
- **Web Search and Web Research** — Tavily search/extract tools plus an agent-managed workflow for multi-query research and synthesis.
- **Dynamic WebUI** — Collapsible stage for home dashboards, tactical maps, analytics, code workspaces, briefings, YouTube videos, and preflight-checked webpage embeds.
- **Sentinel** — Stateless Grafana Alerting webhook processing, optional read-only Homelab MCP investigation, evidence-grounded AI diagnosis, and an automatically opened structured Console incident report with voice notifications. Auto AI routing can use Ollama Local during internet outages. See the [Sentinel operations guide](docs/sentinel.md).
- **Ten visual themes** — Dark and Light lightweight themes, plus Dark v2, Light v2, Matrix, Star Trek LCARS, Stark HUD, StarCraft Terran, Zerg, and Protoss animated themes.

## Feature boundaries

| Feature | Responsibility |
| --- | --- |
| AI Agent Router | Selects the model/engine that interprets requests and uses tools. |
| TTS Router | Selects ElevenLabs or Gemini independently from the AI engine. |
| Web Search | Retrieves source-backed web results through Tavily. |
| Web Research | Orchestrates sub-questions, search, extraction, comparison, and synthesis. |
| Browser Control | Opens a URL in the user's desktop browser or toggles the WebUI. |
| Playwright | Navigates and interacts with pages in a separate managed browser. |
| Dynamic WebUI | Renders supported structured content inside Jarvis. |
| Sentinel | Reacts to Grafana alerts, investigates read-only evidence, diagnoses, and notifies; it does not store incident history or perform remediation. |

These are separate capability paths. Connected MCP tools are shared across the API-based agent engines through Jarvis’s provider-specific tool-calling adapters; Claude Code CLI instead receives a generated MCP configuration and manages its own MCP tool loop. Do not use Playwright as a replacement for Search/Research, or Browser Control as a replacement for website automation.

## Quick start — local development

Requirements: Node.js 20+ (Node 22 recommended) and npm.

```bash
npm install
cp .env.example .env
```

Generate the encryption key used for persistent MCP OAuth tokens:

```bash
openssl rand -base64 32
```

Set it as `JARVIS_TOKEN_ENCRYPTION_KEY` in `.env`. Add credentials for the providers and integrations you intend to use. For the Gemini agent and transcription, configure `GEMINI_API_KEY`; Gemini TTS has its own dedicated `GEMINI_TTS_API_KEY` and does not fall back to the agent key.

Start the full-stack development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Docker Compose deployment

The Compose stack contains two services:

- `jarvis-command`: application, published on host port 8087 and listening on container port 3000.
- `jarvis-playwright`: separate Playwright MCP worker. Its port is available only within the Compose network and is not published on the host.

The Compose deployment requires a private `.env` containing at least:

- `JARVIS_APP_PASSWORD_HASH` — SHA-256 hash of the application password.
- `JARVIS_SESSION_SECRET` — at least 32 characters.
- `JARVIS_TOKEN_ENCRYPTION_KEY` — base64-encoded 32-byte key.
- `JARVIS_PUBLIC_URL` — exact URL users open, including scheme and published port.

For example, on a LAN, use `http://<server-ip>:8087` (or the HTTPS reverse-proxy URL). Do not use port 87.

Start or update the application and browser worker together:

```bash
docker compose up -d --build jarvis-command jarvis-playwright
```

To enable the optional same-host Homelab MCP LAN route, first configure `SENTINEL_WEBHOOK_SECRET` in `.env` for Grafana. Then use the additional Compose overlay (the `utility_default` network must already exist):

```bash
docker compose -f docker-compose.yml -f docker-compose.sentinel.yml up -d --build jarvis-command jarvis-playwright
```

The overlay does not publish Homelab MCP ports or change the base Compose deployment. See [Security and Operations](docs/security-and-operations.md) for secrets, backups, network controls, browser limitations, and operational checks.

## Project structure

```text
server.ts                         Express server, auth middleware, HTTP API
server/sentinel/                  Grafana webhook, investigation and connectivity modules
server/
  agentOrchestrator.ts            AI engine routing and MCP/WebUI tool loops
  authGate.ts                     App password, signed sessions, Origin checks
  browserControl.ts               Direct desktop browser command resolver
  geminiClient.ts                 Gemini agent, TTS and STT clients
  mcpManager.ts                   Built-in/remote MCP clients, Playwright, URL validation
  oauthManager.ts                  OAuth discovery, PKCE, token refresh and persistence
  ttsRouter.ts                     Independent ElevenLabs/Gemini TTS router
src/
  App.tsx                          Root UI state and navigation
  components/                      Console, WebUI, voice, MCP and engine views
  config/                          Theme, voice and wake-phrase configuration
  hooks/useVoiceEngine.ts           Microphone, VAD and audio playback pipeline
  types/                           Shared assistant and provider contracts
tests/core.test.ts                 Unit and security-oriented tests
docs/                              Architecture, provider, API and operations guides
.claude/skills/                    Project-specific agent skills
```

## Development and verification

Available npm scripts:

```bash
npm run dev       # Express + Vite development server
npm run lint      # TypeScript typecheck (tsc --noEmit)
npm test          # Node test runner via tsx
npm run build     # Vite production build
npm run start     # Run the Express server
```

GitHub Actions currently uses Bun with `bun.lock` and runs the typecheck, tests, and production build on pushes and pull requests targeting `main`.

## Project website

The [Jarvis Command project site](https://pages.ikoyski.top/Jarvis-Command/) introduces the main capabilities and Sentinel. See [GitHub Pages publishing](docs/website-publishing.md) for the one-time repository setup.

## Documentation

- [System Architecture](docs/architecture.md) — Application layers, agent routing, browser boundaries, MCP services, OAuth, WebUI, and voice pipeline.
- [Provider Routing](docs/provider-routing.md) — AI Auto Router, TTS Auto Router, Web Search, Web Research, and persistence.
- [HTTP API Reference](docs/api-reference.md) — API routes and request contracts.
- [Sentinel Operations](docs/sentinel.md) — Grafana webhook setup, optional Homelab MCP, read-only investigation, report interpretation, offline routing, and troubleshooting.
- [Security and Operations](docs/security-and-operations.md) — Authentication, secrets, URL validation, Playwright safety, Docker operations, and CI.
- [Claude Code project guidance](CLAUDE.md) — Repository architecture, invariants, and verification requirements.
- [MCP Integration skill](.claude/skills/mcp-integration/SKILL.md) — Built-in/remote MCP and OAuth implementation guidance.
- [LAN Docker deployment skill](.claude/skills/lan-docker-deploy/SKILL.md) — Homelab deployment and provider configuration.
- [Voice Persona Studio skill](.claude/skills/voice-persona-studio/SKILL.md) — Personas, TTS providers, STT, and audio behavior.
- [Voice Wake Phrase](docs/voice-wake-phrase.md) — Configurable assistant names, transcript gating, session behavior, and idle-state detection limitations.
- [Dynamic WebUI skill](.claude/skills/webui-stage/SKILL.md) — WebUI schemas, rendering, preflight, and security rules.
- [WebUI Architecture](docs/webui-architecture.md) — Shared view registry, tab lifecycle, and cross-agent dashboard conventions.

When changing behavior, update the relevant documentation in the same change. Treat code and tests as authoritative if a document disagrees with the current implementation.

## Screenshots

<img width="1454" height="861" alt="image" src="https://github.com/user-attachments/assets/4a963c9e-cff4-40f9-a130-30b0bd1a3e49" />
<img width="1455" height="860" alt="image" src="https://github.com/user-attachments/assets/6017b763-befa-4e55-b5be-4f3cdaf637b5" />
<img width="1454" height="860" alt="image" src="https://github.com/user-attachments/assets/9f05c7be-d7be-4cde-b1d8-037c0bffdeba" />
<img width="1451" height="860" alt="image" src="https://github.com/user-attachments/assets/f25993ae-0ea4-4818-93b9-386cce7b8123" />
<img width="1453" height="858" alt="image" src="https://github.com/user-attachments/assets/7fdd5273-a168-49ef-9d74-7f627604e4ac" />
<img width="1451" height="860" alt="image" src="https://github.com/user-attachments/assets/e6b56b5f-bfc0-4e71-9f9d-e8f066ea69dd" />
<img width="1453" height="857" alt="image" src="https://github.com/user-attachments/assets/f32ab69b-c65a-4dcb-9249-8762088a4400" />
<img width="1452" height="862" alt="image" src="https://github.com/user-attachments/assets/1be6e5a6-c956-4f1d-8e79-8e63fb70c6fc" />






