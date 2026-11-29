---
name: lan-docker-deploy
description: Deploy and connect Jarvis Command on a LAN Docker host alongside an OpenRouter-backed Claude Code container and a local Home Assistant instance.
---

# LAN Docker & Claude Code Bridge Skill

Use this skill when deploying Jarvis Command via Docker Compose on a local network or connecting it to a separate Claude Code container and LAN Home Assistant server.

## Key Files
- `Dockerfile` — Node 22 Alpine multi-stage build (`npm ci`, `npm run build`, `CMD ["npm", "run", "start"]` on port `3000`).
- `docker-compose.yml` — Service definition mapping port `3000` and passing engine/Home Assistant environment variables.
- `.env.example` — Full environment variable reference.
- `server/agentOrchestrator.ts` — Engine precedence in `auto` mode and `runClaudeDockerOrBridgeTurn()` / `runOpenRouterClaudeTurn()`.
- `src/components/EngineConfigView.tsx` — Live status view + `.mcp.json` generator for Claude Code.

## Recommended LAN Topologies (No Direct `ANTHROPIC_API_KEY` Required)
1. **OpenRouter Direct (`OPENROUTER_API_KEY`)**:
   - Set `OPENROUTER_API_KEY` and `OPENROUTER_MODEL="anthropic/claude-sonnet-4"`.
   - Jarvis Command calls OpenRouter directly and executes all built-in + remote MCP tools (`home-assistant`, `present_webui`, etc.) inside the turn loop.
2. **Claude Code LAN HTTP Bridge (`CLAUDE_CODE_BRIDGE_URL`)**:
   - Expose an HTTP POST endpoint in your Claude Code container that accepts `{ prompt, systemPrompt, history, mcpConfig }` (authenticated with `Authorization: Bearer <CLAUDE_CODE_BRIDGE_TOKEN>`) and returns `{ text, webUi? }`.
3. **Same-Host Docker Exec (`CLAUDE_CODE_DOCKER_CONTAINER`)**:
   - Set `CLAUDE_CODE_DOCKER_CONTAINER` (validated `^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$`) when `docker` CLI can reach the sibling container (`spawn('docker', ['exec', '-i', container, 'claude', '-p', ...], { shell: false })`).

## Home Assistant on LAN
- Set `HOME_ASSISTANT_URL` (e.g. `http://192.168.1.50:8123` or `http://homeassistant.local:8123`) and `HOME_ASSISTANT_TOKEN` (Long-Lived Access Token).
- If `HOME_ASSISTANT_TOKEN` is omitted, Jarvis Command reports URL readiness and safely uses the local MCP Home Assistant state until the token is supplied.
