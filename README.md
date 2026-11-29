# Jarvis Command

A voice-first AI command console inspired by J.A.R.V.I.S. and StarCraft tactical comms. Jarvis Command pairs selectable accent/character voice personas with real Model Context Protocol (MCP) tool orchestration, multi-engine agent routing (Claude Code CLI, LAN Docker/HTTP bridge, OpenRouter, Anthropic API, and Gemini 4), and a dynamic WebUI stage that renders smart home dashboards, tactical maps, analytics, code workspaces, briefings, YouTube videos, and webpages on demand.

---

## Key Capabilities

- **Acoustic Voice Console & 10+ Personas**
  - Built-in voice personas: **Jarvis (Iron Man Inspired)**, **Terran Adjutant (StarCraft)**, **Terran Battlecruiser Commander**, **Eleanor (British Female)**, **Amara (West African)**, **Zuri (East African)**, **Wei (Chinese Accent)**, **Viktor (Russian Accent)**, **Camille (French Accent)**, and **Tariq (Middle Eastern Accent)**, plus a **Custom Voice Designer**.
  - High-expressivity neural TTS via Gemini (`gemini-3.8-flash-tts` with `gemini-3.8-flash-lite-tts` fallback on `v1beta`) with browser `speechSynthesis` fallback and real-time audio reactivity.
  - Voice input transcription via `gemini-3.5-transcribe` (with `gemini-3.1-flash-lite` and `gemini-4-hydrogen` fallbacks) and browser SpeechRecognition support.
- **Multi-Engine Agent Routing**
  - **Auto** (cascades cleanly through available engines)
  - **Claude Code CLI** (local `claude` binary + generated `.mcp.json`)
  - **Claude Code LAN Bridge / Docker Exec** (connects to a remote HTTP bridge or `docker exec` into a running Claude Code container)
  - **OpenRouter** (e.g. `anthropic/claude-sonnet-4` with full MCP tool calling)
  - **Anthropic Claude API** (direct Messages API + MCP tools)
  - **Gemini 4 + MCP Orchestrator** (`gemini-4-hydrogen` with automatic backoff and `gemini-3.1-flash-lite` fallback)
- **MCP Hub (Built-in + Remote Servers)**
  - **Home Assistant MCP**: Lists entities and controls lights, climate thermostats, locks, switches, and media players (connects to live `HOME_ASSISTANT_URL` + `HOME_ASSISTANT_TOKEN` or local MCP bridge state).
  - **Workspace & Host MCP**: Safe workspace file inspection and host/process telemetry.
  - **Spatial & Weather MCP**: Geocoding, coordinates, and live weather forecasts (Open-Meteo).
  - **Web & YouTube MCP**: Searches playable YouTube videos and inspects public webpage embeddability.
  - **Remote MCP Support**: Connect external MCP servers over **Streamable HTTP**, **Stateless HTTP (POST JSON-RPC)**, **SSE**, or **Stdio Config** export for Claude Code. Manual connectors support bearer tokens and custom headers.
  - **Production Webtools OAuth**: Uses the production Auth Server, Dynamic Client Registration, Authorization Code + PKCE, refresh-token rotation, and separate least-privilege Kanban and Homelab MCP registrations. OAuth tokens remain server-side and MCP connections are isolated per browser session.
- **Dynamic WebUI Stage (`present_webui`)**
  - Renders `home_dashboard`, `tactical_map`, `analytics_dashboard`, `code_workspace`, `briefing_page`, and `web_embed` (YouTube player + webpage iframe viewer with external launch fallback).

---

## Project Structure

```text
.
├── server.ts                    # Express API + Vite dev middleware / static prod server (port 3000)
├── server/
│   ├── agentOrchestrator.ts     # Engine router (Claude CLI, Docker/Bridge, OpenRouter, Anthropic, Gemini)
│   ├── geminiClient.ts          # Gemini v1/v1beta clients, TTS, STT transcription, retry/backoff
│   └── mcpManager.ts            # Built-in MCP servers + remote Streamable/Stateless/SSE MCP client
├── src/
│   ├── App.tsx                  # Main console, voice loop, AudioContext handling, view switching
│   ├── config/voices.ts         # 10 built-in voice personas & style prompts
│   ├── types/assistant.ts       # Shared TypeScript contracts
│   └── components/
│       ├── AcousticCore.tsx     # Voice visualizer, mic/push-to-talk, prompt bar
│       ├── DynamicWebUiStage.tsx# Interactive renderer for dashboards, maps, code, briefings, embeds
│       ├── VoiceStudioView.tsx  # Persona selector & Custom Voice Designer
│       ├── McpHubView.tsx       # Remote MCP connector, tool runner, execution audit log
│       └── EngineConfigView.tsx # Agent engine status, Home Assistant & .mcp.json export
├── .claude/skills/              # Project-specific Claude Code skills
├── setup.sh                     # Automated setup & verification script
├── Dockerfile & docker-compose.yml
├── CLAUDE.md                    # Instructions for Claude Code agents
└── .env.example                 # Environment variable template
```

---

## Quick Start

### 1. Run Setup Script

```bash
chmod +x setup.sh
./setup.sh
```

Or set up manually:

```bash
npm install
cp .env.example .env
```

### 2. Configure Environment (`.env`)

Edit `.env` and provide at least `GEMINI_API_KEY` (required for Gemini voice synthesis, transcription, and Gemini MCP orchestration):

```env
GEMINI_API_KEY="your-gemini-api-key"

# Optional: Use OpenRouter (great if you run Claude models via OpenRouter)
OPENROUTER_API_KEY=""
OPENROUTER_MODEL="anthropic/claude-sonnet-4"

# Optional: Direct Anthropic API or local Claude Code CLI
ANTHROPIC_API_KEY=""
CLAUDE_CODE_PATH="claude"

# Optional: Claude Code in Docker or LAN HTTP Bridge
CLAUDE_CODE_DOCKER_CONTAINER=""
CLAUDE_CODE_BRIDGE_URL=""
CLAUDE_CODE_BRIDGE_TOKEN=""

# Optional: Live Home Assistant instance
HOME_ASSISTANT_URL=""
HOME_ASSISTANT_TOKEN=""
```

### 3. Start the Server

```bash
# Development server (Express + Vite middleware on port 3000)
npm run dev

# Typecheck & Production build
npm run lint
npm run build
npm run start
```

Open `http://localhost:3000` in your browser and allow microphone access if using voice capture.

---


## Production Webtools OAuth and MCP

Jarvis connects to the production Webtools services only:

| Service | Endpoint |
|---|---|
| Auth Server | `https://auth.ikoyski.top` |
| Kanban MCP | `https://api.ikoyski.top/kanban-mcp/mcp` |
| Homelab MCP | `https://homelab-mcp.ikoyski.top/mcp` |

Jarvis discovers the production Authorization Server metadata, registers two public OAuth clients through the restricted `/oauth2/register` endpoint, and uses Authorization Code with PKCE (`S256`). The registrations are deliberately separate:

- Kanban: `kanban.read kanban.write`; receives the Kanban MCP and backing Kanban API audiences.
- Homelab: `homelab.read`; receives only the Homelab MCP audience.

The browser starts at `/login`. Jarvis initiates the two authorization flows in sequence, reusing the Auth Server's SSO session where available. Both tokens must identify the same central Webtools identity. Jarvis stores access and refresh tokens only in server memory, refreshes access tokens before expiry, and supplies the bearer token to the matching MCP connection. Each browser session has its own MCP manager and remote connection set. API endpoints under `/api` require a signed, HttpOnly session cookie; an unauthenticated API request returns HTTP 401.

### Required configuration

Set these values in the Jarvis runtime environment:

```env
JARVIS_AUTH_ISSUER=https://auth.ikoyski.top
JARVIS_OAUTH_REDIRECT_URI=https://jarvis.example.net/auth/callback
JARVIS_KANBAN_MCP_URL=https://api.ikoyski.top/kanban-mcp/mcp
JARVIS_HOMELAB_MCP_URL=https://homelab-mcp.ikoyski.top/mcp
JARVIS_SESSION_SECRET=<at-least-32-random-characters>
JARVIS_COOKIE_SECURE=true
JARVIS_DATA_DIR=/data
```

Replace the example Jarvis hostname with the actual HTTPS URL used to access this deployment. The callback must be reachable by the browser and must exactly match the value registered at the Auth Server. Production startup fails if `JARVIS_OAUTH_REDIRECT_URI` or a sufficiently long `JARVIS_SESSION_SECRET` is missing.

In the private Auth Server configuration, add the same exact callback to the operator-controlled DCR allowlist:

```yaml
auth:
  mcp:
    client-registration:
      enabled: true
      additional-redirect-uris: https://jarvis.example.net/auth/callback
```

The Auth Server validates configured callbacks as exact HTTPS URLs (or exact HTTP loopback callbacks for local development); wildcards, query strings, fragments, user-info, and non-loopback HTTP are rejected. Do not broaden this allowlist. The Auth Server source change must be deployed before Jarvis can dynamically register the callback.

The Docker Compose file mounts `jarvis_data` at `/data`. Jarvis stores only the two generated public client IDs and their issuer/callback binding in `/data/oauth-clients.json`, so container restarts do not create duplicate OAuth clients. Access and refresh tokens and browser sessions are intentionally memory-only; after a Jarvis restart, sign in again at `/login`. Keep the named volume backed up as application metadata, but it does not contain OAuth access tokens.

Terminate TLS at a trusted reverse proxy. Restrict direct access to Jarvis's port and do not expose the service directly to the public internet. Keep `JARVIS_COOKIE_SECURE=true` for HTTPS deployments. Setting it to false is only appropriate for isolated local development over HTTP.

### First connection

1. Deploy the Auth Server change and configure the exact Jarvis callback in private Config Server settings.
2. Configure the Jarvis environment values and persistent `jarvis_data` volume.
3. Open `https://<your-jarvis-host>/login`.
4. Select **Connect production services** and complete both OAuth consent flows.
5. Confirm Kanban and Homelab show as connected, then open Jarvis.
6. Verify tool discovery and perform a read-only Homelab call and a Kanban board-list call before testing any write operation.

## Connecting Remote & Stateless MCP Servers

In the **MCP Hub** tab (`+ Add MCP Server`):

1. Enter a **Server Name** (e.g., `homelab-mcp`).
2. Select **Transport Type**:
   - **Streamable HTTP (Auto-Fallback)** — tries MCP Streamable HTTP and automatically falls back to Stateless HTTP POST JSON-RPC, then SSE on non-auth failures.
   - **Stateless HTTP (POST JSON-RPC)** — sends direct JSON-RPC `initialize`, `notifications/initialized`, `tools/list`, and `tools/call` POST requests (supports both `application/json` and `text/event-stream` SSE-framed responses).
   - **SSE Endpoint** — connects using `SSEClientTransport`.
   - **Stdio Entry** — exports a local command/args entry into the Claude Code `.mcp.json` configuration.
3. Provide the **Public HTTPS MCP URL** (e.g., `https://homelab-mcp.ikoyski.top/mcp`).
4. Optional credentials (stored in server memory only, never returned to the browser):
   - **Client ID** & **Client Secret**
   - **Auth Header Mode**: `Auto` (sends `X-Client-Id` + `CF-Access-Client-Id` and sets `clientInfo.name`), `Cloudflare Access Only`, or `Custom Headers JSON`
   - **Bearer Token**
   - **Custom Headers JSON**: e.g. `{"X-Client-Id": "jarvis-client", "X-Api-Key": "..."}`

---

## LAN Docker Deployment (with Claude Code + Home Assistant)

If you run Claude Code in a separate Docker container and Home Assistant on your LAN:

```bash
docker compose up -d --build
```

- Set `OPENROUTER_API_KEY` to call Claude Sonnet via OpenRouter with full built-in and remote MCP tool execution directly from Jarvis Command.
- Or set `CLAUDE_CODE_BRIDGE_URL` (and `CLAUDE_CODE_BRIDGE_TOKEN`) to forward prompts and generated `.mcp.json` configs to a lightweight HTTP wrapper around your LAN Claude Code container.
- Or set `CLAUDE_CODE_DOCKER_CONTAINER` (when Docker socket/CLI is available on the same host) to run `docker exec -i <container> claude -p ...`.
- Set `HOME_ASSISTANT_URL` (e.g. `http://homeassistant.local:8123`) and `HOME_ASSISTANT_TOKEN` (a Long-Lived Access Token) to control live Home Assistant devices.

---

## HTTP API Reference

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/status?mode=auto` | Returns engine readiness, connected MCP servers, recent tool logs, Home Assistant snapshot, and `.mcp.json` config. |
| `POST` | `/api/assistant/chat` | Executes a turn through the selected engine, runs MCP tool calls + `present_webui`, and returns `{ text, engineUsed, toolCalls, webUi }`. |
| `POST` | `/api/tts` | Synthesizes persona speech audio (`base64Wav`, `mimeType`) via Gemini TTS (`v1beta`). |
| `POST` | `/api/transcribe` | Transcribes recorded `base64Audio` clips via `gemini-3.5-transcribe` with fallbacks. |
| `GET` | `/api/mcp/servers` | Lists connected MCP server summaries (secrets redacted), recent logs, and `.mcp.json`. |
| `POST` | `/api/mcp/servers` | Connects a remote MCP server (`streamable-http`, `stateless-http`, `sse`) or adds a `stdio-config` entry. |
| `DELETE` | `/api/mcp/servers/:id` | Disconnects and removes a user-added MCP server. |
| `POST` | `/api/mcp/call` | Directly executes an MCP tool from the UI Direct Tool Runner. |
