---
name: lan-docker-deploy
description: Deploy and operate Jarvis Command with Docker Compose on a LAN host, configure its supported agent providers, and connect local Home Assistant or Ollama services.
---

# LAN Docker Deployment Skill

Use this skill when deploying Jarvis Command with Docker Compose on a trusted LAN, configuring agent providers, or connecting LAN services such as Ollama and Home Assistant.

## Current Deployment Shape

- `Dockerfile` — Node 22 Alpine multi-stage build; production server listens on container port `3000`.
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

Auto falls through to the next provider when an earlier provider fails. The direct selectors are useful for testing one provider independently of Auto.

### OpenRouter (free-first example)

- Set `OPENROUTER_API_KEY` in the private server environment.
- Set `OPENROUTER_MODEL=openrouter/free` to use OpenRouter's free-model router.
- `openrouter/free` may select different eligible models/providers between requests. Free capacity, rate limits, model quality, and tool-calling behavior can vary.
- Set an explicit OpenRouter model ID instead when deliberately testing a specific provider/model.

### Ollama Local

- Set `OLLAMA_BASE_URL` to the Ollama server root, for example `http://192.168.0.22:11434`; do not include `/api/chat`.
- Set `OLLAMA_LOCAL_MODEL` to an installed model. The repository example uses `qwen3.5:0.8b` as a lightweight CPU-oriented starting point; pull the model on the Ollama host before selecting it.
- Jarvis constructs the local chat endpoint as `/api/chat`. A base URL that already ends in `/api` is also accepted.
- No Ollama API key is required for a local server.
- `OLLAMA_KEEP_ALIVE` controls the local model's keep-alive value.
- `OLLAMA_TIMEOUT_MS` is the per-request timeout used for both local and cloud Ollama calls. Larger values can accommodate slow CPU cold starts; they do not make inference faster.
- Ollama's default local listener is HTTP. Use it only on a trusted network unless TLS is explicitly configured through a reverse proxy.

### Ollama Cloud

- Set `OLLAMA_API_KEY` using an Ollama Cloud API key and keep it private.
- Set `OLLAMA_CLOUD_MODEL` to the cloud model identifier, for example `gemma4:31b`.
- Jarvis calls `https://ollama.com/api/chat` with Bearer authentication.
- Cloud requests use the same `OLLAMA_TIMEOUT_MS` per-request timeout. The local `OLLAMA_KEEP_ALIVE` setting is not sent to cloud requests.

### Claude Code CLI

- The `claude` executable must be installed and available to the Jarvis server process. `CLAUDE_CODE_PATH` is a process-level binary-path override for deployments that pass it into the server environment.
- This is direct CLI invocation from the Jarvis server process with a generated temporary MCP configuration.
- It is separate from the removed Docker exec and LAN HTTP Bridge approaches. The standard repository Docker image does not install Claude Code CLI, and the current Compose service does not install, mount, or pass through a host CLI binary. The engine is therefore unavailable in an unmodified Compose deployment.

### Anthropic API and Gemini

- Set `ANTHROPIC_API_KEY` to enable the direct Anthropic Messages API engine.
- `GEMINI_API_KEY` is required for Gemini agent mode and is also used for persona TTS and audio transcription.
- Voice TTS is independent of the selected Agent Engine: Gemini TTS is the primary synthesizer, with browser `speechSynthesis` as the playback fallback.

## Home Assistant on LAN

- Set `HOME_ASSISTANT_URL` (for example, `http://homeassistant.local:8123`) and `HOME_ASSISTANT_TOKEN` (a Home Assistant Long-Lived Access Token) to connect the live Home Assistant integration.
- Keep the token in the private server `.env`; do not put it in source control or frontend configuration.
- Without live Home Assistant credentials, the built-in local MCP Home Assistant state is still available, but it is not a live connection to the Home Assistant instance.

## Operational Checks

- Check service status with `docker compose ps`.
- Inspect application logs with `docker compose logs --since 15m jarvis-command`.
- For a local Ollama connection, test `http://<ollama-host>:11434/api/tags` from the Docker host and from inside the Jarvis container. A successful host-side test alone does not prove that the container can reach Ollama.
- Never expose the Ollama API or the Jarvis HTTP port directly to the public Internet without appropriate network controls and HTTPS/reverse-proxy protection.
