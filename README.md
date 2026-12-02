# Jarvis Command

A voice-first AI command console inspired by J.A.R.V.I.S. and StarCraft tactical comms. Jarvis Command pairs 11 selectable accent/character voice personas with hands-free **Open Convo** voice detection, 5 customizable HUD themes, real Model Context Protocol (MCP) tool orchestration, multi-engine agent routing (Claude Code CLI, OpenRouter, Ollama Local/Cloud, Anthropic API, and Gemini 4), and a collapsible dynamic WebUI stage that renders smart home dashboards, tactical maps, analytics, code workspaces, briefings, YouTube videos, and preflight-verified webpages on demand.

---

## Key Capabilities

- **Acoustic Voice Console, 11 Personas & Open Convo VAD**
  - Built-in voice personas: **Jarvis (Iron Man Inspired)**, **Terran Adjutant (StarCraft)** (with real-time 68 Hz Web Audio ring modulation, metallic comb filters, and transmission chirps), **Terran Battlecruiser Commander** (with radio DSP saturation), **Eleanor (British Female)**, **Amara (West African)**, **Zuri (East African)**, **Wei (Chinese Accent)**, **Viktor (Russian Accent)**, **Camille (French Accent)**, **Arjun (Indian Male Accent)**, and **Tariq (Middle Eastern Accent)**, plus a **Custom Voice Designer**.
  - **Open Convo Mode**: Optional hands-free continuous voice loop using adaptive RMS noise-floor tracking and automatic pause detection (`1.15s` tail silence) so Jarvis automatically transcribes, replies, speaks aloud, and resumes listening.
  - Neural TTS uses a dedicated `GEMINI_TTS_API_KEY` (`gemini-3.8-flash-tts` with `gemini-3.8-flash-lite-tts` fallback on `v1beta`) with persona-specific style prompts, automatically falling back to accent-matched browser `speechSynthesis` voices if unavailable. Set it equal to `GEMINI_API_KEY` to share usage, or use a different key to isolate TTS usage.
  - Voice input transcription uses Gemini (`gemini-3.5-transcribe`, with `gemini-3.1-flash-lite` and `gemini-4-hydrogen` fallbacks).
  - **Browser Control**: Opens common web apps and arbitrary HTTP/HTTPS URLs in the user's desktop browser; the agent can show, hide, or toggle the WebUI. It does not automate page interactions. A click-to-open fallback appears if a browser blocks an automatic new tab.
  - **Built-in Playwright Browser Automation**: Operates websites in a separate managed, headless Chromium browser for navigation, page inspection, clicks, typing, selection, and forms. Playwright tools are added to native MCP tool-calling agent contexts only for website-interaction tasks; simple desktop tab opening remains Browser Control. Auto mode skips Claude Code CLI for tasks requiring Playwright, because its separate CLI MCP bridge is not part of this integration yet. The MCP Hub exposes a Built-in status and retryable tool list. Unsafe arbitrary-code execution and file upload tools are not exposed.
  - **Web Search & Research**: Tavily Search and Extract tools support MCP-capable agent engines. Jarvis orchestrates multi-query research, source extraction, comparison, and citations itself.
  - **Google Maps handoff**: Opens Maps searches and directions in the user's browser; interactive navigation uses Google Maps and browser location permissions.
  - **Multiline chat composer**: Auto-grows up to a bounded height, sends on **Enter**, inserts line breaks with **Shift+Enter**.

- **5 HUD Themes & Collapsible Viewport-Locked Workspace**
  - Switch live between **Dark Slate**, **Light Mode**, **Matrix Mode**, **Star Trek LCARS**, and **Stark HUD** using CSS custom properties with accessible contrast across every panel and status badge.
  - On desktop, the console stays locked cleanly to the viewport height (`100dvh`) with independent scrollable chat and WebUI stage panes. The right-hand **Dynamic WebUI** column starts collapsed by default so chat expands full-width, opening automatically whenever a visual view is generated or toggled via **Show / Hide WebUI**.

- **Multi-Engine Agent Routing**
  - **Auto** priority: Claude Code CLI → OpenRouter → Ollama Local → Ollama Cloud → Anthropic API → Gemini 4
  - **Claude Code CLI** (local `claude` binary + generated temporary `.mcp.json`)
  - **OpenRouter** (defaults to `anthropic/claude-sonnet-4`; configurable via `OPENROUTER_MODEL`)
  - **Ollama Local / Cloud** (native `/api/chat` with MCP tool calling; opt-in local URL or direct `https://ollama.com` Bearer auth)
  - **Anthropic Claude API** (direct Messages API + MCP tools)
  - **Gemini 4 + MCP Orchestrator** (`gemini-4-hydrogen` with automatic backoff and `gemini-3.1-flash-lite` fallback)

- **MCP Hub (Built-in + Remote & OAuth-Protected Servers)**
  - **Home Assistant MCP**: `ha_list_entities`, `ha_control_device`, `ha_activate_scene` (connects to live `HOME_ASSISTANT_URL` + `HOME_ASSISTANT_TOKEN` or stateful local MCP bridge).
  - **Workspace & Host MCP**: `workspace_list_files`, `workspace_read_file`, `system_runtime_metrics`.
  - **Spatial & Weather MCP**: `geo_compute_route` and `geo_open_meteo_weather` (live Open-Meteo forecasts).
  - **Web & YouTube MCP**: `web_search_youtube`, `web_inspect_url`, `web_search_tavily`, and `web_extract_tavily` (source-backed Tavily search and webpage extraction).
  - **Playwright Browser Automation**: The `jarvis-playwright` Compose sidecar provides an isolated managed Chromium session over the private Compose network. Approved browser tools are exposed with the `playwright_browser_*` prefix and loaded only for website-operation requests. Tool lists remain collapsed by default. Playwright runs separately from the user's desktop browser; it does not open or control desktop Chrome.
  - **Remote MCP Support**: Connect external endpoints via **Streamable HTTP** (auto-fallback), **Stateless HTTP (`POST` JSON-RPC)**, **SSE**, or export **Stdio Config** entries for Claude Code. Supports Bearer tokens, custom headers, or **OAuth 2.1 Authorization Code + PKCE** via popup flow.

---

## Project Structure

```text
.
├── server.ts                       # Express API, per-session MCP locking, OAuth callbacks, Vite/dist serving
├── server/
│   ├── authGate.ts                 # App password SHA-256 verification, rate limiting, signed cookies, Origin CSRF checks
│   ├── agentOrchestrator.ts        # Multi-engine agent loops, MCP/browser dispatch, WebUI presentation & preflight enforcement
│   ├── browserControl.ts           # Direct natural-language browser command resolver
│   ├── geminiClient.ts             # Gemini v1/v1beta clients, TTS synthesis, STT transcription, retry/backoff
│   ├── mcpManager.ts               # Built-in MCP servers, Playwright worker client, remote MCP clients, SSRF DNS/IP validation
│   └── oauthManager.ts             # Provider-neutral OAuth 2.1 discovery, CIMD, DCR, PKCE, AES-256-GCM registry
├── src/
│   ├── App.tsx                     # Root state coordinator and navigation tabs
│   ├── hooks/
│   │   └── useVoiceEngine.ts       # Web Audio DSP chains, VAD Open Convo capture, Gemini TTS & Web Speech fallback
│   ├── config/
│   │   ├── themes.ts               # 5 UI theme presets
│   │   └── voices.ts               # 11 voice personas & style prompts
│   ├── types/assistant.ts          # Shared frontend/backend TypeScript contracts
│   └── components/
│       ├── AcousticCore.tsx        # Reactive audio orb & Open Convo indicators
│       ├── ConsoleWorkspace.tsx    # Scrollable chat/tool feed, toolbar, composer, collapsible WebUI stage
│       ├── DynamicWebUiStage.tsx   # Renderers for home, map, analytics, code, briefing, and web/YouTube embeds
│       ├── VoiceStudioView.tsx     # Persona gallery & Custom Voice Designer
│       ├── McpHubView.tsx          # Remote MCP & OAuth PKCE popup connector, tool runner, audit log
│       └── EngineConfigView.tsx    # Engine status & .mcp.json exporter
├── tests/
│   └── core.test.ts                # Unit tests for SSRF blocking, engine defaults, WebUI preflight, AuthGate, OAuth
├── .claude/skills/                 # Project skills (mcp-integration, webui-stage, voice-persona-studio, lan-docker-deploy)
├── setup.sh                        # Environment & prerequisite verification script
├── Dockerfile & docker-compose.yml # Multi-stage Alpine container & persistent jarvis_data volume
└── .env.example                    # Environment variable template
```

---

## Quick Start

### 1. Run Setup Script or Manual Setup

```bash
chmod +x setup.sh
./setup.sh
```

Or manually:

```bash
npm install
cp .env.example .env
openssl rand -base64 32   # Paste into JARVIS_TOKEN_ENCRYPTION_KEY in .env
```

### 2. Configure Environment (`.env`)

Edit `.env` and configure credentials for the features you use. `GEMINI_API_KEY` is used by the Gemini agent/transcription, `GEMINI_TTS_API_KEY` by neural TTS, and `TAVILY_API_KEY` by Web Search and Web Research:

```env
GEMINI_API_KEY="your-gemini-agent-and-transcription-key"
GEMINI_TTS_API_KEY="your-gemini-tts-key" # May be the same key as above
TAVILY_API_KEY="your-tavily-key"

# Required in production: 64-char SHA-256 hash of your Jarvis application password
JARVIS_APP_PASSWORD_HASH=""
# Required for encrypted persistent MCP OAuth registry (generate once with `openssl rand -base64 32`)
JARVIS_TOKEN_ENCRYPTION_KEY=""
# Required in production (>= 32 chars)
JARVIS_SESSION_SECRET=""
JARVIS_PUBLIC_URL=""

# Optional: OpenRouter model routing
OPENROUTER_API_KEY=""
OPENROUTER_MODEL="anthropic/claude-sonnet-4"

# Optional: Direct Anthropic API or locally installed Claude Code CLI
ANTHROPIC_API_KEY=""
CLAUDE_CODE_PATH="claude"

# Optional (opt-in): Ollama Local (leave empty unless you run an Ollama host)
OLLAMA_BASE_URL=""
OLLAMA_LOCAL_MODEL="qwen3.5:0.8b"
OLLAMA_CLOUD_MODEL="gemma4:31b"
OLLAMA_API_KEY=""
OLLAMA_TIMEOUT_MS="120000"
OLLAMA_KEEP_ALIVE="30m"

# Optional: Live Home Assistant instance
HOME_ASSISTANT_URL=""
HOME_ASSISTANT_TOKEN=""
```

### 3. Run, Test & Build

```bash
# Development server (Express API + Vite middleware on port 3000)
npm run dev

# Typecheck, tests, and production build
npm run lint
npm test
npm run build
npm run start
```

Open `http://localhost:3000` in your browser and allow microphone access when using Push-to-Talk or Open Convo mode.

---

## Jarvis Application Password

Production deployments require a single shared application password before accessing the SPA or API. This is separate from per-server MCP OAuth credentials.

Generate the SHA-256 hash locally (never commit passwords or hashes to Git):

**Linux / macOS:**
```bash
read -s -p "Enter Jarvis password: " PASSWORD && echo && printf '%s' "$PASSWORD" | sha256sum && unset PASSWORD
```

**Windows PowerShell:**
```powershell
$p = Read-Host "Enter Jarvis password" -AsSecureString
$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($p)
try {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)))).Replace('-', '').ToLowerInvariant()
} finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
```

Paste the 64-character hex hash into `JARVIS_APP_PASSWORD_HASH` in `.env`. Sessions last 12 hours, rotate on sign-in, rate-limit failed logins, and support **Sign out** from the header. Prefer HTTPS so credentials and session cookies stay encrypted in transit.

---

## OAuth for Remote MCP Servers

OAuth is configured per remote MCP connection in **MCP Hub** (`OAuth 2.1 Authorization Code + PKCE`). Jarvis includes no hardcoded issuer, default scopes, or vendor lock-in:

1. **Discovery & Scopes**: Discovers Protected Resource Metadata → RFC 8414 / OIDC Authorization Server metadata; prioritizes `401` challenge scopes → `scopes_supported` → manual input.
2. **Client Registration**: Pre-registered Client ID → CIMD (`/oauth/client-metadata.json` when hosted over HTTPS) → Dynamic Client Registration (`oauth-clients.json`).
3. **Callback**: Derived from `JARVIS_PUBLIC_URL` as `<JARVIS_PUBLIC_URL>/auth/callback` (exact match required on the Authorization Server). **MCP Hub** launches OAuth in a popup window posting completion back to the console without clearing chat history, with automatic full-tab fallback if blocked.
4. **Encrypted Persistence**: Connected server definitions and tokens are encrypted at rest with AES-256-GCM in `JARVIS_DATA_DIR/mcp-registry.enc` using `JARVIS_TOKEN_ENCRYPTION_KEY`. Back up your key separately from `jarvis_data`; Jarvis refuses to overwrite an unreadable registry on key mismatch.

---

## Docker Compose Deployment

The repository `Dockerfile` and `docker-compose.yml` build the Jarvis Node 22 Alpine app (host port `8087` → container port `3000`) and start a separate Microsoft Playwright MCP sidecar for headless Chromium. The Playwright MCP port is exposed only to the Compose network, not published on the host. Browser sessions are isolated and in-memory; closing a browser session clears its session storage.

```bash
docker compose up -d --build jarvis-command jarvis-playwright
```

The Compose file sets `PLAYWRIGHT_MCP_URL` to the private sidecar endpoint automatically. Check logs with `docker compose logs --since 15m jarvis-command` and `docker compose logs --since 15m jarvis-playwright`. If the sidecar starts after Jarvis's initial connection attempt, use **Retry** on the Playwright entry in MCP Hub. Jarvis validates direct `browser_navigate` destinations against private and loopback addresses. That check does not inspect every page-driven link, redirect, or subresource. The browser worker is a separate container, not a security boundary; retain appropriate container/network egress controls and do not use it to access private services unless a deliberate access policy is added. Because `OLLAMA_BASE_URL` is blank by default, Auto mode immediately skips local Ollama unless you explicitly point it to your Ollama server root (e.g., `http://192.168.0.22:11434`).

---

## HTTP API Reference

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/auth/status` | Reports whether password protection is enabled and session authentication state. |
| `POST` | `/api/auth/login` | Verifies password, rotates session, and sets signed `HttpOnly` cookie. |
| `POST` | `/api/auth/logout` | Revokes session, clears cookie, and tears down session MCP state. |
| `GET` | `/oauth/client-metadata.json` | Serves CIMD JSON metadata when `JARVIS_PUBLIC_URL` uses HTTPS. |
| `GET` | `/auth/callback` | Completes PKCE OAuth authorization and notifies popup opener or redirects. |
| `GET` | `/api/status?mode=auto` | Returns engine readiness, MCP servers, recent logs, home snapshot, and `.mcp.json`. |
| `POST` | `/api/assistant/chat` | Runs an orchestrated turn with MCP tools and optional `present_webui` payload. |
| `POST` | `/api/tts` | Synthesizes persona speech audio (`base64Wav`, `mimeType`) via Gemini TTS (`v1beta`). |
| `POST` | `/api/transcribe` | Transcribes recorded `base64Audio` clips via `gemini-3.5-transcribe` with fallbacks. |
| `GET` | `/api/mcp/servers` | Lists active MCP servers (credentials redacted), logs, and `.mcp.json`. |
| `POST` | `/api/mcp/servers` | Connects a remote HTTP/SSE MCP server or exports a `stdio-config` entry. |
| `POST` | `/api/mcp/servers/:id/retry` | Retries an OAuth-authorized remote MCP server or the built-in Playwright worker in the active session. |
| `POST` | `/api/mcp/servers/:id/reauthorize` | Starts OAuth PKCE reauthorization for an existing remote MCP server. |
| `DELETE` | `/api/mcp/servers/:id` | Disconnects and removes a user-added MCP or OAuth connection. |
| `GET` | `/api/mcp/oauth/status` | Returns OAuth connection readiness and connection errors for the active session. |
| `POST` | `/api/mcp/oauth/start` | Discovers/registers an OAuth client and returns an authorization URL. |
| `POST` | `/api/mcp/call` | Directly executes an MCP tool from the UI Direct Tool Runner or WebUI stage. |
