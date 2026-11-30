# Jarvis Command

A voice-first AI command console inspired by J.A.R.V.I.S. and StarCraft tactical comms. Jarvis Command pairs 11 selectable accent/character voice personas with real Model Context Protocol (MCP) tool orchestration, multi-engine agent routing (Claude Code CLI, OpenRouter, Ollama Local/Cloud, Anthropic API, and Gemini 4), and a dynamic WebUI stage that renders smart home dashboards, tactical maps, analytics, code workspaces, briefings, YouTube videos, and webpages on demand.

---

## Key Capabilities

- **Acoustic Voice Console & 11 Personas**
  - Built-in voice personas: **Jarvis (Iron Man Inspired)**, **Terran Adjutant (StarCraft)**, **Terran Battlecruiser Commander**, **Eleanor (British Female)**, **Amara (West African)**, **Zuri (East African)**, **Wei (Chinese Accent)**, **Viktor (Russian Accent)**, **Camille (French Accent)**, **Arjun (Indian Male Accent)**, and **Tariq (Middle Eastern Accent)**, plus a **Custom Voice Designer**.
  - Neural TTS uses Gemini (`gemini-3.8-flash-tts` with `gemini-3.8-flash-lite-tts` fallback on `v1beta`) and persona-specific style prompts. If Gemini TTS is unavailable, playback falls back to the browser's `speechSynthesis` voices.
  - Voice input transcription uses Gemini (`gemini-3.5-transcribe`, with `gemini-3.1-flash-lite` and `gemini-4-hydrogen` fallbacks) with browser SpeechRecognition support.
  - **Multiline chat composer** preserves pasted paragraphs and lists, auto-grows to a bounded height, sends with **Enter**, and inserts a line break with **Shift+Enter**.
- **Multi-Engine Agent Routing**
  - **Auto** (fallback priority: Claude Code CLI → OpenRouter → Ollama Local → Ollama Cloud → Anthropic API → Gemini 4)
  - **Claude Code CLI** (local `claude` binary + generated `.mcp.json`)
  - **OpenRouter** (configurable model ID; `openrouter/free` can route to available free models, whose availability and capabilities vary by provider)
  - **Ollama Local / Cloud** (native chat API with MCP tool calling; connect to your LAN server or directly to `ollama.com`)
  - **Anthropic Claude API** (direct Messages API + MCP tools)
  - **Gemini 4 + MCP Orchestrator** (`gemini-4-hydrogen` with automatic backoff and `gemini-3.1-flash-lite` fallback)
- **MCP Hub (Built-in + Remote Servers)**
  - **Home Assistant MCP**: Lists entities and controls lights, climate thermostats, locks, switches, and media players (connects to live `HOME_ASSISTANT_URL` + `HOME_ASSISTANT_TOKEN` or local MCP bridge state).
  - **Workspace & Host MCP**: Safe workspace file inspection and host/process telemetry.
  - **Spatial & Weather MCP**: Geocoding, coordinates, and live weather forecasts (Open-Meteo).
  - **Web & YouTube MCP**: Searches playable YouTube videos and inspects public webpage embeddability.
  - **Remote MCP Support**: Connect external MCP servers over **Streamable HTTP**, **Stateless HTTP (POST JSON-RPC)**, **SSE**, or **Stdio Config** export for Claude Code. Manual connectors support bearer tokens and custom headers.
  - **OAuth-protected Remote MCP**: Connect to independently configured MCP servers using Authorization Code + PKCE, Authorization Server discovery, Dynamic Client Registration when available, and per-connection token refresh. OAuth is optional; Jarvis itself does not require a central account or a specific service provider.
- **Dynamic WebUI Stage (`present_webui`)**
  - Renders `home_dashboard`, `tactical_map`, `analytics_dashboard`, `code_workspace`, `briefing_page`, and `web_embed` (YouTube player + webpage iframe viewer with external launch fallback).

---

## Project Structure

```text
.
├── server.ts                    # Express API + Vite dev middleware / static prod server (port 3000)
├── server/
│   ├── agentOrchestrator.ts     # Engine router (Claude CLI, Ollama Local/Cloud, OpenRouter, Anthropic, Gemini)
│   ├── geminiClient.ts          # Gemini v1/v1beta clients, TTS, STT transcription, retry/backoff
│   └── mcpManager.ts            # Built-in MCP servers + remote Streamable/Stateless/SSE MCP client
├── src/
│   ├── App.tsx                  # Main console, multiline composer, voice loop, AudioContext handling, view switching
│   ├── config/voices.ts         # 11 built-in voice personas & style prompts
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
# Generate a persistent AES-256-GCM key and place it in .env:
openssl rand -base64 32
```

### 2. Configure Environment (`.env`)

Edit `.env` and provide at least `GEMINI_API_KEY` (required for Gemini voice synthesis, transcription, and Gemini MCP orchestration):

```env
GEMINI_API_KEY="your-gemini-api-key"

# Required in production: SHA-256 hash of your Jarvis application password.
JARVIS_APP_PASSWORD_HASH="your-64-character-sha256-hash"

# Required: generate once with `openssl rand -base64 32`; back up separately from jarvis_data.
JARVIS_TOKEN_ENCRYPTION_KEY="your-base64-encoded-32-byte-key"

# Optional: OpenRouter model routing. The free router is a free-first option;
# free model/provider availability and tool-calling quality can vary.
OPENROUTER_API_KEY=""
OPENROUTER_MODEL="openrouter/free"

# Optional: Direct Anthropic API or a directly installed Claude Code CLI
ANTHROPIC_API_KEY=""
# Process-level binary path override. The stock Docker image does not install Claude Code CLI.
CLAUDE_CODE_PATH="claude"

# Optional: Ollama Local and direct Ollama Cloud
# Local URL is the server root; Jarvis appends /api/chat (or preserves a trailing /api).
OLLAMA_BASE_URL="http://192.168.0.22:11434"
# Lightweight CPU-only example; pull the model on the Ollama host first.
OLLAMA_LOCAL_MODEL="qwen3.5:0.8b"
OLLAMA_CLOUD_MODEL="gemma4:31b"
OLLAMA_API_KEY=""
# Per-request timeout for Ollama Local and Cloud; increase for slow CPU cold starts.
OLLAMA_TIMEOUT_MS="600000"
# Keep the local model loaded after a request.
OLLAMA_KEEP_ALIVE="30m"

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


## Jarvis Application Password

Production deployments require a single shared application password before anyone can use the Jarvis interface or API. This is separate from OAuth: the application password protects Jarvis itself, while each remote MCP connection can independently use OAuth, a bearer token, or custom headers.

Set `JARVIS_APP_PASSWORD_HASH` in your private `.env` file. Do not put the actual password or its hash in Git, `.env.example`, screenshots, or public documentation. The repository template intentionally leaves this value blank.

### Generate the SHA-256 hash locally

**Windows PowerShell** (built into Windows; no extra software required):

```powershell
$password = Read-Host "Enter Jarvis password" -AsSecureString
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
try {
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($plain)
        $hash = $sha.ComputeHash($bytes)
        [BitConverter]::ToString($hash).Replace('-', '').ToLowerInvariant()
    } finally {
        $sha.Dispose()
    }
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    Remove-Variable plain, password -ErrorAction SilentlyContinue
}
```

**Linux**:

```bash
read -s -p "Enter Jarvis password: " PASSWORD
echo
printf '%s' "$PASSWORD" | sha256sum
unset PASSWORD
```

You can also use the [RandomKeygen SHA-256 Generator](https://randomkeygen.com/sha256-generator), but generating the hash locally is preferable because it avoids submitting your password to a third-party website.

Copy the resulting 64-character hexadecimal hash (not the original password) into your private `.env`:

```env
JARVIS_APP_PASSWORD_HASH=put_your_generated_sha256_hash_here
```

Restart/recreate Jarvis after changing the value. The login page is served at `/login`; successful sign-in creates a server-side authenticated browser session using the existing signed, HttpOnly session cookie. Sessions expire after 12 hours. Use **Sign out** in the Jarvis header to end the current session. Failed login attempts are rate-limited.

**Security note:** SHA-256 is a general-purpose hash, not a password-hashing algorithm. It is faster to brute-force than Argon2id or bcrypt. Use a unique passphrase of at least 16 characters and keep the hash private. This simple shared-password gate does not provide individual accounts or per-user audit history. HTTPS is strongly recommended: with plain HTTP, the password and session cookie are not encrypted in transit. If using HTTP on a private LAN, restrict access to trusted devices and never expose the port directly to the Internet.

## OAuth for Remote MCP Servers

OAuth is configured per MCP connection in the **MCP Hub**. Jarvis is a standalone application: it does not ship with a default authorization issuer, MCP endpoint, scope set, or dependency on a particular service provider. The Jarvis application password described below is separate from OAuth credentials used to connect individual MCP servers.

When adding a remote MCP server, choose **OAuth 2.1 Authorization Code + PKCE**. Enter the MCP URL and, where needed, the Authorization Server issuer and requested scopes. If the issuer is omitted, Jarvis discovers it through the MCP server's protected-resource metadata. Jarvis selects scopes from the MCP server's 401 challenge first, then from its protected-resource metadata; use the scope field only when the server does not publish scope guidance. For client registration, Jarvis uses a pre-registered Client ID when supplied, then Client ID Metadata Documents (CIMD) when the Authorization Server advertises support and Jarvis has an HTTPS public URL, then Dynamic Client Registration (DCR) as a backward-compatibility fallback. DCR is not used as the preferred path when CIMD is available.

Jarvis uses Authorization Code with PKCE (S256) and keeps access and refresh tokens on the server. OAuth-protected MCP connections are stored in one shared Jarvis registry, so every authenticated Jarvis browser session can use the same configured servers. Tokens are encrypted at rest with AES-256-GCM; the encryption key is supplied separately through JARVIS_TOKEN_ENCRYPTION_KEY. It accepts opaque or JWT access tokens and does not assume that different MCP servers share the same user identity. Refresh tokens are used when the provider issues them; otherwise the user must reauthorize after the access token expires.

### Deployment and callback configuration

Set JARVIS_PUBLIC_URL to the exact origin users open in their browsers. Jarvis derives the callback as <JARVIS_PUBLIC_URL>/auth/callback. The Docker Compose deployment publishes container port `3000` on host port `8087` (`8087:3000`). Use that host port in the browser URL and in `JARVIS_PUBLIC_URL`. Do not use host port `87`: browsers such as Chrome block it as an unsafe port.

For a Docker host on a LAN, for example:

```env
JARVIS_PUBLIC_URL=http://192.168.1.100:8087
JARVIS_SESSION_SECRET=<at-least-32-random-characters>
JARVIS_TOKEN_ENCRYPTION_KEY=<base64-encoded-32-byte-key>
JARVIS_DATA_DIR=/data
```

Generate the encryption key once with `openssl rand -base64 32`. Keep it in your private `.env` file, never commit it, and back it up separately from the `jarvis_data` volume. **Do not regenerate it during routine updates:** losing or changing the key makes the encrypted MCP registry unreadable. Restoring the `jarvis_data` volume without the matching key will not restore MCP authorization.

Open Jarvis at `http://192.168.1.100:8087` (replace the address with your Docker host's LAN address). The Authorization Server must allow-list the exact callback URI, in this example `http://192.168.1.100:8087/auth/callback`, for DCR or include it in the hosted CIMD document. This is an Authorization Server/operator trust setting, not a Jarvis environment variable. Wildcards are not appropriate. If the callback uses a private LAN HTTP address, the server must explicitly support that exact operator-configured URI. Prefer HTTPS wherever practical. HTTP on a LAN does not encrypt the browser session cookie or authorization code in transit; use it only on a trusted network and do not publish the HTTP port to the Internet. The application password protects the interface and API. Restrict the port to trusted devices on your LAN, and prefer HTTPS. The shared password is not an individual identity system.

For HTTPS deployments, the session cookie is automatically marked Secure. For an explicitly configured private-LAN HTTP deployment, the cookie is not marked Secure so browsers can send it over HTTP. Production deployments must set a strong JARVIS_SESSION_SECRET. The `jarvis_data` volume stores DCR client-registration metadata in `oauth-clients.json` and the shared OAuth MCP registry in `mcp-registry.enc`. The registry contains server definitions plus access/refresh tokens encrypted with AES-256-GCM. CIMD identifiers are derived from the HTTPS deployment URL and require no per-server registration. Browser login sessions and in-progress OAuth authorization state remain memory-only; established OAuth MCP connections and their tokens survive container restarts. After a restart, Jarvis creates fresh browser sessions and reconnects the saved shared MCP servers automatically. Existing DCR client IDs are reused when the issuer, callback, and scope match.

## MCP Protocol Version Compatibility

The remote MCP transport currently uses `@modelcontextprotocol/sdk` v1.x, which implements the legacy MCP wire protocol through `2025-11-25`. Stateless HTTP requests therefore use `MCP-Protocol-Version: 2025-11-25`. The 2026-07-28 authorization discovery and initial PKCE flow are supported independently, but the modern 2026 MCP wire protocol requires the separate TypeScript SDK v2 packages and a broader transport migration; that migration is not included in this OAuth integration. Automatic scope step-up after a later HTTP 403 `insufficient_scope` challenge is also not included; users must reconnect with the expanded scope set when an MCP server requires additional permissions.

## Connecting Remote & Stateless MCP Servers

In the **MCP Hub** tab (`+ Add MCP Server`):

1. Enter a **Server Name** (e.g., `project-tools`).
2. Select **Transport Type**:
   - **Streamable HTTP (Auto-Fallback)** — tries MCP Streamable HTTP and automatically falls back to Stateless HTTP POST JSON-RPC, then SSE on non-auth failures.
   - **Stateless HTTP (POST JSON-RPC)** — sends direct JSON-RPC `initialize`, `notifications/initialized`, `tools/list`, and `tools/call` POST requests (supports both `application/json` and `text/event-stream` SSE-framed responses).
   - **SSE Endpoint** — connects using `SSEClientTransport`.
   - **Stdio Entry** — exports a local command/args entry into the Claude Code `.mcp.json` configuration.
3. Provide the **MCP Server URL** (HTTPS; loopback, private-network, and cloud metadata targets are blocked by the server-side URL safety policy).
4. Select **Authentication**. Choose OAuth 2.1 + PKCE to discover/register a public client and authorize with the server, or choose Bearer Token / Custom Headers for non-OAuth endpoints.
5. For OAuth, the issuer may be discovered from protected-resource metadata. Enter the scopes required by the MCP server, unless the Authorization Server documents a suitable default. Supply an existing public Client ID only when DCR is unavailable. The Authorization Server must allow-list the exact Jarvis callback URL.
6. For manual authentication, optional credentials are stored in server memory only and never returned to the browser:
   - **Client ID** & **Client Secret**
   - **Auth Header Mode**: `Auto` (sends `X-Client-Id` + `CF-Access-Client-Id` and sets `clientInfo.name`), `Cloudflare Access Only`, or `Custom Headers JSON`
   - **Bearer Token**
   - **Custom Headers JSON**: e.g. `{"X-Client-Id": "jarvis-client", "X-Api-Key": "..."}`

---

## Docker Compose Deployment and Agent Providers

Jarvis runs as one Docker Compose service. The repository Compose file maps host port `8087` to container port `3000` and persists the shared MCP/OAuth registry in the `jarvis_data` volume.

Build and start the service:

```bash
docker compose up -d --build jarvis-command
```

For an existing deployment after pulling changes:

```bash
git switch main
git pull origin main
docker compose up -d --build jarvis-command
```

Configure only the providers you intend to use:

- **OpenRouter:** Set `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`. For a free-first setup, use `openrouter/free`; it may select different eligible free models on different requests, and free-provider capacity, rate limits, model quality, and tool-calling behavior can vary.
- **Ollama Local:** Set `OLLAMA_BASE_URL` to the Ollama server root (for example, `http://192.168.0.22:11434`) and `OLLAMA_LOCAL_MODEL`. Jarvis sends requests to `/api/chat`; do not add `/api/chat` to the base URL. Local Ollama normally uses HTTP on a trusted LAN unless you have explicitly configured TLS through a reverse proxy.
- **Ollama Cloud:** Set `OLLAMA_API_KEY` and `OLLAMA_CLOUD_MODEL`. Jarvis calls `https://ollama.com/api/chat` using Bearer authentication. Keep the API key in the private `.env` file.
- **Claude Code CLI:** The `claude` executable must be installed and available to the Jarvis server process; `CLAUDE_CODE_PATH` is a process-level binary-path override. The stock Docker image does not install Claude Code CLI, so this engine is unavailable in an unmodified Compose deployment. Claude Code Docker exec and the former LAN HTTP bridge are not supported engines.
- **Anthropic API:** Set `ANTHROPIC_API_KEY` to enable the direct Anthropic Messages API engine.
- **Gemini:** `GEMINI_API_KEY` is used for Gemini agent mode, voice TTS, and transcription. TTS remains Gemini-backed regardless of the selected agent engine, with browser speech synthesis as the playback fallback.
- **Home Assistant:** Set `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN` to connect the live Home Assistant integration. Without the live credentials, the local MCP Home Assistant state remains available.

Auto mode tries configured engines in this order: **Claude Code CLI → OpenRouter → Ollama Local → Ollama Cloud → Anthropic API → Gemini 4**. The direct engine selectors can be used to test one provider without changing the Auto priority.

---

## HTTP API Reference

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/auth/status` | Returns whether application-password protection is enabled and whether this browser session is authenticated. |
| `POST` | `/api/auth/login` | Verifies the configured application password and starts an authenticated session. |
| `POST` | `/api/auth/logout` | Ends the current browser session. |
| `GET` | `/api/status?mode=auto` | Returns engine readiness, connected MCP servers, recent tool logs, Home Assistant snapshot, and `.mcp.json` config. |
| `POST` | `/api/assistant/chat` | Executes a turn through the selected engine, runs MCP tool calls + `present_webui`, and returns `{ text, engineUsed, toolCalls, webUi }`. |
| `POST` | `/api/tts` | Synthesizes persona speech audio (`base64Wav`, `mimeType`) via Gemini TTS (`v1beta`). |
| `POST` | `/api/transcribe` | Transcribes recorded `base64Audio` clips via `gemini-3.5-transcribe` with fallbacks. |
| `GET` | `/api/mcp/servers` | Lists connected MCP server summaries (secrets redacted), recent logs, and `.mcp.json`. |
| `POST` | `/api/mcp/servers` | Connects a remote MCP server with a bearer token/custom headers or adds a `stdio-config` entry. |
| `POST` | `/api/mcp/oauth/start` | Discovers/registers a public OAuth client and starts the PKCE flow for one remote MCP connection. |
| `GET` | `/api/mcp/oauth/status` | Lists OAuth connection state for the current browser session without exposing tokens. |
| `DELETE` | `/api/mcp/servers/:id` | Disconnects and removes a user-added MCP server. |
| `POST` | `/api/mcp/call` | Directly executes an MCP tool from the UI Direct Tool Runner. |
