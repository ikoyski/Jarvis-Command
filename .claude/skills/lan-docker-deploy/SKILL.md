---
name: lan-docker-deploy
description: Deploy and operate Jarvis Command with Docker Compose on a LAN host, configure its supported agent providers, and connect local Home Assistant or Ollama services.
---

# LAN Docker Deployment Skill

Use this skill when deploying Jarvis Command with Docker Compose on a trusted LAN, configuring agent providers, or connecting LAN services such as Ollama and Home Assistant.

## Current Deployment Shape

- `Dockerfile` — Node 22 Alpine multi-stage build (supports both `package-lock.json` via `npm ci` and lockless `npm install --no-audit --no-fund`); production server listens on container port `3000`.
- `docker-compose.yml` — One `jarvis-command` service, host port `8087` mapped to container port `3000`, plus the persistent `jarvis_data` volume.
- `.env.example` — Environment variable template for application security, Gemini, OpenRouter, Anthropic, Ollama, and Home Assistant.
- `server/agentOrchestrator.ts` — Direct agent orchestration for Claude Code CLI, OpenRouter, Ollama Local/Cloud, Anthropic API, and Gemini.
- `src/components/EngineConfigView.tsx` — Engine selection and provider readiness display.

The former Claude Code Docker exec and Claude Code LAN HTTP Bridge engines have been removed. Do not configure or reintroduce `CLAUDE_CODE_DOCKER_CONTAINER`, `CLAUDE_CODE_BRIDGE_URL`, or `CLAUDE_CODE_BRIDGE_TOKEN`.

## Deploy or Update

From the repository directory:

```bash
docker compose up -d --build jarvis-command
```

For routine updates, pull the intended branch before rebuilding:

```bash
git switch main
git pull origin main
docker compose up -d --build jarvis-command
```

On hosts where Docker requires elevated privileges, prefix Docker commands with `sudo`. Do not run Git or npm commands with sudo unless the host's repository ownership specifically requires it.

## Agent Engines and Auto Priority

The Agent Engine tab provides explicit provider selection plus Auto mode. Auto tries configured/available engines in this order:

1. Claude Code CLI
2. OpenRouter
3. Ollama Local
4. Ollama Cloud
5. Anthropic API
6. Gemini 4

Auto falls through to the next provider when an earlier provider fails. Ollama Local is **opt-in**: leave `OLLAMA_BASE_URL` blank unless you actually run an Ollama server so Auto mode never wastes timeout budget trying an unreachable LAN IP.

### OpenRouter

- Set `OPENROUTER_API_KEY` in the private server environment.
- Default model is `anthropic/claude-sonnet-4` (or set `OPENROUTER_MODEL=openrouter/free` for OpenRouter's free-model router, though free-tier tool calling varies).

### Ollama Local

- Explicitly set `OLLAMA_BASE_URL` to the Ollama server root, for example `http://192.168.0.22:11434`; do not include `/api/chat`.
- Set `OLLAMA_LOCAL_MODEL` to an installed model (default `qwen3.5:0.8b` in `.env.example` / `docker-compose.yml`). Pull the model on the Ollama host before selecting it.
- Jarvis constructs the local chat endpoint as `/api/chat`.
- `OLLAMA_KEEP_ALIVE` controls how long the local model remains loaded (default `30m`).
- `OLLAMA_TIMEOUT_MS` defaults to `120000` ms (`120s`, configurable up to `600000` ms) for slow CPU cold starts.
- Ollama's default local listener is HTTP. Use it only on a trusted network unless TLS is explicitly configured through a reverse proxy.

### Ollama Cloud

- Set `OLLAMA_API_KEY` and `OLLAMA_CLOUD_MODEL` (default `gemma4:31b`).
- Jarvis calls `https://ollama.com/api/chat` with Bearer authentication using `OLLAMA_TIMEOUT_MS`.

### Claude Code CLI

- The `claude` executable must be installed and available to the Jarvis server process (`CLAUDE_CODE_PATH` overrides the binary name/path).
- The stock Docker image does not install Claude Code CLI, so this engine is unavailable in an unmodified Compose deployment.

### Anthropic API and Gemini

- Set `ANTHROPIC_API_KEY` to enable the direct Anthropic Messages API engine.
- `GEMINI_API_KEY` is required for Gemini agent mode and powers persona TTS + audio transcription across all engines (with browser `speechSynthesis` playback fallback).

## Home Assistant on LAN

- Set `HOME_ASSISTANT_URL` (e.g., `http://homeassistant.local:8123`) and `HOME_ASSISTANT_TOKEN` in `.env` to connect live Home Assistant. Without them, the built-in stateful local MCP bridge remains active.

## Operational Checks

- Check service status with `docker compose ps`.
- Inspect application logs with `docker compose logs --since 15m jarvis-command`.
- For a local Ollama connection, test `http://<ollama-host>:11434/api/tags` from inside the container if troubleshooting connectivity.
- Never expose Ollama or an HTTP-only Jarvis port directly to the public Internet without HTTPS and network access controls.
