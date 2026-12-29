# Getting Started

This guide covers a clean local installation and the supported Docker Compose deployment. Jarvis can start without every integration configured; add only the providers and services you intend to use.

## 1. Requirements

### Local development

- Node.js 20 or newer (Node.js 22 recommended).
- npm.
- Network access to install dependencies and reach whichever AI, speech, MCP, or integration services you configure.

### Docker deployment

- Docker Engine and the Docker Compose plugin.
- A persistent Docker volume for `/data` (the supplied Compose file creates `jarvis_data`).
- A LAN or HTTPS reverse-proxy address that browser clients and OAuth providers can reach as required.

The supplied Dockerfile uses Node.js 22 Alpine. In the homelab deployment, the Microsoft Playwright MCP worker is managed by the util-pve Compose project and joins Jarvis's default Docker bridge network, `jarvis-command_default`. Jarvis's Compose project owns and creates that network. Standalone deployments must provide their own reachable Playwright MCP endpoint and network.

## 2. Get the code

```sh
git clone https://github.com/ikoyski/Jarvis-Command.git
cd Jarvis-Command
```

For local development:

```sh
npm install
cp .env.example .env
```

The setup script can also create `.env` from `.env.example` and install npm dependencies:

```sh
./setup.sh
```

The script does not create provider accounts, generate production secrets, or install the optional Claude Code CLI.

## 3. Configure the application

Edit `.env`. The most important settings are:

| Variable | Required when | Purpose |
| --- | --- | --- |
| `JARVIS_APP_PASSWORD_HASH` | Production | SHA-256 hex digest of the shared Jarvis application password. |
| `JARVIS_SESSION_SECRET` | Production | Secret used to sign browser sessions; keep stable across restarts. |
| `JARVIS_PUBLIC_URL` | OAuth or non-local deployment | Exact URL that users open, including scheme, host, and published port. |
| `JARVIS_TOKEN_ENCRYPTION_KEY` | Persistent remote MCP/OAuth or Media Stack credentials | Base64-encoded 32-byte AES-256-GCM key. |
| `GEMINI_API_KEY` | Gemini Agent or speech transcription | Gemini API key for the agent and current STT implementation. |
| `GEMINI_TTS_API_KEY` | Gemini speech synthesis | Dedicated Gemini TTS key; it is intentionally separate from `GEMINI_API_KEY`. |
| `TAVILY_API_KEY` | Web Search and Web Research | Server-side Tavily access. |
| `OPENROUTER_API_KEY` | OpenRouter Agent | OpenRouter access. Requests are attributed as Jarvis Command using `JARVIS_PUBLIC_URL` and hidden from public rankings. |
| `ANTHROPIC_API_KEY` | Anthropic API Agent | Direct Anthropic API access. |
| `OLLAMA_WORKERS` | Ollama Agent | Ordered JSON worker registry. Each worker defines its kind, base URL, model, and optional timeout. |
| `OLLAMA_API_KEY` | Ollama Agent | Optional Cloud worker key referenced by `apiKeyEnv` in `OLLAMA_WORKERS`. |
| `OLLAMA_TIMEOUT_MS`, `OLLAMA_KEEP_ALIVE` | Ollama Agent | Default worker timeout and local model keep-alive; workers may override timeout individually. |
| `ELEVENLABS_API_KEY` | ElevenLabs TTS | ElevenLabs speech synthesis and voice catalog access. |
| `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN` | Live Home Assistant features | Home Assistant base URL and long-lived access token. |
| `SENTINEL_WEBHOOK_SECRET` | Grafana-to-Jarvis notifications | Dedicated Bearer secret for the Sentinel webhook. |

All supported variables and sample values are listed in [`.env.example`](../.env.example). Keep the real `.env` private.

### Generate production secrets

Create a password hash from the password you intend users to enter:

```sh
printf %s 'replace-with-your-password' | sha256sum | awk '{print $1}'
```

Generate a session-signing secret and encryption key:

```sh
openssl rand -base64 48
openssl rand -base64 32
```

Put the first value in `JARVIS_SESSION_SECRET` and the second in `JARVIS_TOKEN_ENCRYPTION_KEY`.

The encryption key must remain stable. Back it up separately from the Jarvis data volume. Losing or changing it prevents Jarvis from decrypting saved remote MCP/OAuth and Media Stack configuration.

For Sentinel, generate a separate shared secret:

```sh
openssl rand -hex 32
```

Set it as `SENTINEL_WEBHOOK_SECRET`, then configure Grafana's Jarvis contact point to send `Authorization: Bearer <secret>`.

## 4. Start locally

With `.env` configured:

```sh
npm run dev
```

Open http://localhost:3000. In development, the application password gate can be omitted; do not use an unauthenticated development setup as a production deployment.

Run the checks before submitting code:

```sh
npm run lint
npm test
npm run build
```

## 5. Deploy with Docker Compose

Create `.env` in the repository root and set at least:

- `JARVIS_APP_PASSWORD_HASH`
- `JARVIS_SESSION_SECRET`
- `JARVIS_TOKEN_ENCRYPTION_KEY`
- `JARVIS_PUBLIC_URL`

The supplied Compose file binds the application backend to `127.0.0.1:8088`; it is not directly exposed to other LAN clients. Use a trusted reverse proxy to publish the browser-facing URL and terminate TLS. For example, if the proxy listens on HTTPS port 8087:

```dotenv
JARVIS_PUBLIC_URL="https://jarvis.example.com:8087"
```

Set this to the exact origin users enter in their browser. It also determines the OAuth callback URL (`<JARVIS_PUBLIC_URL>/auth/callback`) and whether secure session cookies are enabled. Do not use port 87; browsers such as Chrome treat it as an unsafe port. If you intentionally deploy without a reverse proxy, change the Compose port binding to a trusted interface and keep `JARVIS_PUBLIC_URL` consistent with that direct URL.

For the homelab deployment, update Jarvis first to create its default network and remove the old bundled Playwright container. Then start the util-pve-owned worker:

```sh
# In the Jarvis-Command repository
docker compose up -d --build --remove-orphans jarvis-command

# In /home/ikoyski/myhomelab/pve/util-pve
cd /home/ikoyski/myhomelab/pve/util-pve
docker compose up -d jarvis-playwright
```

After the worker starts, use **MCP Hub → Playwright Browser Automation → Retry** in Jarvis if its initial connection attempt occurred before the worker was ready. The application listens on container port `3000`, bound to host loopback at `127.0.0.1:8088`. The browser-facing HTTPS port is owned by the util-pve resident Caddy (8087). The Playwright worker listens on port `8931` only on the shared `jarvis-command_default` Docker bridge; its port is not published on the host. The Jarvis container connects to `http://jarvis-playwright:8931/mcp`.

Useful operational commands:

```sh
docker compose ps
docker compose logs --since 15m jarvis-command

cd /home/ikoyski/myhomelab/pve/util-pve
docker compose ps jarvis-playwright
docker compose logs --since 15m jarvis-playwright
```

Use HTTPS through a trusted reverse proxy when exposing Jarvis beyond a private LAN. Restrict the application port to trusted clients. See [Security and Operations](security-and-operations.md).

## 6. Configure the first providers

You can do most provider configuration from the application settings pages:

1. Open **Agent Engine** and choose Auto or a manually selected agent. Reorder the Auto list as required.
2. Open **Voice Studio** and configure ElevenLabs/Gemini TTS, select a persona, and test speech.
3. Open **MCP Hub** to inspect built-in services and connect remote MCP servers.
4. Connect Home Assistant or Media Stack services when you want those features.
5. Open **Console** and use the Dynamic WebUI homepage to launch dashboards or ask Jarvis to prepare a view.

New deployments should use `OLLAMA_WORKERS` to configure Cloud, LAN, and CPU workers in preference order. The former `OLLAMA_BASE_URL` / `OLLAMA_LOCAL_MODEL` and `OLLAMA_CLOUD_MODEL` variables remain supported when `OLLAMA_WORKERS` is unset. Keep API keys in the private server-side `.env`; the worker JSON references a key by environment-variable name and never contains the secret value.

Provider keys remain server-side. Agent mode, provider priorities, selected voice, TTS settings, wake phrase preferences, and visual preferences are stored in the browser profile.

## 7. Optional integrations

- **Home Assistant:** set `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN`. This enables live entities, scenes, device controls, camera discovery, and scheduled device actions.
- **Media Stack:** configure Jellyfin, Sonarr, Radarr, Lidarr, Prowlarr, and qBittorrent from the Media Stack panel in MCP Hub.
- **Remote MCP:** connect a Streamable HTTP, stateless HTTP, or SSE server. OAuth-capable servers can use OAuth 2.1 authorization with PKCE. A Stdio entry is an exportable Claude Code configuration; Jarvis does not launch arbitrary Stdio commands itself.
- **Sentinel Homelab evidence:** optional. It requires an existing authorized Homelab MCP OAuth connection. The optional `docker-compose.sentinel.yml` overlay supplies an exact-URL allowlist and connection settings for the canonical HTTPS Homelab MCP resource; it does not join a shared Docker network, deploy the MCP server, publish a port or create OAuth authorization. It is not needed for Grafana webhook-only Sentinel operation.

## 8. Persistent data and backups

The Compose volume `jarvis_data` is mounted at `/data`. Current server-managed files include:

| File | Purpose |
| --- | --- |
| `mcp-registry.enc` | Encrypted remote MCP registrations and OAuth connection/token data. |
| `media-stack.enc` | Encrypted Media Stack endpoint configuration and credentials. |
| `oauth-clients.json` | OAuth client registration metadata. |
| `scheduler.json` | Persistent timers, alarms, reminders, and scheduled Home Assistant actions. |

Back up the data volume and the encryption key together, but store the key separately from the backup. Keep the application password hash and session secret in your private deployment configuration.

Sentinel incident queue, deduplication state, connectivity state, and browser event delivery are in memory; they are not stored as an incident history.

## 9. Troubleshooting first start

**The browser cannot reach Jarvis.** Confirm the loopback backend binding (`127.0.0.1:8088`), reverse-proxy listener, `JARVIS_PUBLIC_URL`, and firewall.

**OAuth returns to the wrong URL.** Set `JARVIS_PUBLIC_URL` to the exact public HTTPS URL and ensure the OAuth client allows the callback URL `<JARVIS_PUBLIC_URL>/auth/callback`.

**Remote MCP credentials disappear or fail after restart.** Check the persistent `/data` volume and ensure `JARVIS_TOKEN_ENCRYPTION_KEY` has not changed.

**A provider appears configured but requests fail.** Readiness only reflects configuration and limited checks; quotas, model access, tool-calling capability, rate limits, and upstream reachability can change.

**Playwright appears disconnected after startup.** Confirm the util-pve worker is running and both containers are attached to `jarvis-command_default`. The application retries the initial MCP handshake a few times; use the MCP Hub Retry control after checking worker logs if it remains disconnected.

For detailed diagnostics, see [Security and Operations](security-and-operations.md), [Provider Routing](provider-routing.md), and [Integrations](integrations.md).