---
name: lan-docker-deploy
description: Deploy and operate Jarvis Command and its Playwright MCP sidecar with Docker Compose on a LAN host; configure agent, speech, search, and Home Assistant providers.
---

# LAN Docker Deployment Skill

Use this skill when deploying Jarvis Command with Docker Compose on a LAN host, configuring server-side providers, or connecting optional LAN services such as Ollama and Home Assistant.

## Current deployment shape

The current Compose stack has two services and one persistent volume:

- `jarvis-command` — Node 22 Alpine application, host port `8087` mapped to container port `3000`, with the persistent `jarvis_data` volume mounted at `/data`.
- `jarvis-playwright` — Microsoft Playwright MCP worker for managed headless Chromium. Port `8931` is exposed only within the Compose network; it is not published on the host.
- `jarvis_data` — stores the encrypted remote MCP OAuth registry and DCR client registration file.

The application receives `PLAYWRIGHT_MCP_URL=http://jarvis-playwright:8931/mcp` from Compose. Do not publish this endpoint to the LAN/Internet by default.

## Production environment

Start from `.env.example`. Configure these values before deploying:

- `JARVIS_APP_PASSWORD_HASH` — 64-character SHA-256 hash of the shared Jarvis password.
- `JARVIS_SESSION_SECRET` — at least 32 characters.
- `JARVIS_PUBLIC_URL` — exact scheme, host, and published port users open; this determines the OAuth callback URL.
- `JARVIS_TOKEN_ENCRYPTION_KEY` — base64-encoded 32-byte AES-256-GCM key. Generate once with `openssl rand -base64 32`; back it up separately from `jarvis_data`.
- `JARVIS_DATA_DIR` — Compose sets this to `/data`.

Provider credentials are optional, depending on enabled capabilities:

- AI: `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `OLLAMA_BASE_URL`, `OLLAMA_LOCAL_MODEL`, `OLLAMA_API_KEY`, `OLLAMA_CLOUD_MODEL`, `OLLAMA_TIMEOUT_MS`, `OLLAMA_KEEP_ALIVE`.
- TTS: `GEMINI_TTS_API_KEY`, `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL_ID`.
- Web search/research: `TAVILY_API_KEY`.
- Home Assistant: `HOME_ASSISTANT_URL`, `HOME_ASSISTANT_TOKEN`.
- Local Playwright development only: `PLAYWRIGHT_MCP_URL`; Compose sets its internal endpoint automatically.

Do not use `GEMINI_API_KEY` as an implicit Gemini TTS fallback. Gemini TTS requires the dedicated `GEMINI_TTS_API_KEY`.

For an HTTP LAN deployment, set `JARVIS_PUBLIC_URL=http://<server-ip>:8087`. For a reverse-proxy deployment, use the exact external HTTPS URL. Do not use port 87.

## Deploy or update

From the repository directory:

```bash
docker compose up -d --build jarvis-command jarvis-playwright
```

Inspect services and logs:

```bash
docker compose ps
docker compose logs --since 15m jarvis-command
docker compose logs --since 15m jarvis-playwright
```

The app's Compose dependency waits for the worker container to start, not for the MCP HTTP endpoint to become healthy. Jarvis retries the initial handshake; when the Playwright entry remains in an error state, use **Retry** in MCP Hub. The worker's CLI also receives `--allowed-hosts jarvis-playwright:8931`, because the HTTP Host header is checked independently of `--host 0.0.0.0`. Keep this narrow service-host allowlist; do not disable it with `*`.

The current Compose file uses `mcr.microsoft.com/playwright/mcp:latest`. For controlled rollouts, evaluate pinning to a tested image version rather than automatically tracking latest.

## Agent engines and Auto priority

The Agent Engine supports Auto and manual engine selection. Default Auto order:

1. Claude Code CLI
2. OpenRouter
3. Ollama Local
4. Ollama Cloud
5. Anthropic API
6. Gemini + MCP

The user can reorder Auto priority in the UI. The list is browser-local. Auto skips providers that are not configured and falls through when a provider execution fails.

### OpenRouter

- Set `OPENROUTER_API_KEY`.
- `OPENROUTER_MODEL` defaults to `anthropic/claude-sonnet-4`.
- `openrouter/free` can be selected as a model route, but free-model tool support is provider-dependent.

### Ollama Local

- Set `OLLAMA_BASE_URL` to the Ollama server root, for example `http://192.168.0.22:11434`; do not append `/api/chat`.
- Set `OLLAMA_LOCAL_MODEL` to an installed model (sample default: `qwen3.5:0.8b`).
- Local Ollama is opt-in. Leave `OLLAMA_BASE_URL` blank when not configured; do not add a hard-coded LAN fallback.
- `OLLAMA_KEEP_ALIVE` defaults to `30m`.
- `OLLAMA_TIMEOUT_MS` defaults to `120000` ms and may be increased up to `600000` ms for slow hosts.

### Ollama Cloud

- Set `OLLAMA_API_KEY` and `OLLAMA_CLOUD_MODEL` (sample default: `gemma4:31b`).
- Jarvis calls `https://ollama.com/api/chat` with Bearer authentication.

### Claude Code CLI

- The `claude` binary must be installed and visible to the Jarvis server process; `CLAUDE_CODE_PATH` can override the executable.
- The stock Docker image does not install Claude Code CLI.
- The separate CLI MCP config does not consume the built-in Playwright session. Auto mode skips CLI for website automation; manual CLI mode reports that built-in Playwright is unsupported.

### Anthropic API and Gemini

- `ANTHROPIC_API_KEY` enables the direct Anthropic Messages API engine.
- `GEMINI_API_KEY` enables Gemini agent mode and transcription. It is not the Gemini TTS key.

## Text-to-speech and transcription

Voice Studio has its own provider router, independent of Agent Engine:

- ElevenLabs: `ELEVENLABS_API_KEY`, optional default voice and model ID.
- Gemini TTS: `GEMINI_TTS_API_KEY` (dedicated key).
- Auto mode tries the browser-saved priority; default is ElevenLabs then Gemini.
- Browser `speechSynthesis` remains the client-side playback fallback.

Transcription currently uses Gemini through `GEMINI_API_KEY`. The STT model fallback is handled by the server.

## Home Assistant

Set both `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN` to use a live Home Assistant REST API bridge. When either is absent, the built-in stateful local MCP bridge is used.

## Operational and security checks

- Check `docker compose ps` and logs before troubleshooting individual integrations.
- Ensure `jarvis_data` is persistent and back up `JARVIS_TOKEN_ENCRYPTION_KEY` separately.
- Keep provider credentials in the private `.env`; never commit it.
- Use HTTPS when exposing the app beyond a trusted LAN.
- Keep the Playwright service private to the Compose network. Its URL checks do not cover every browser redirect, link, or subresource; configure network egress controls appropriate to the target accounts/sites.
- Headless Chromium can consume significant CPU and memory. Monitor constrained hosts when running browser tasks.
