# CLAUDE.md

This file provides guidance to Claude Code (`claude`) and coding agents when working in this repository.

## Project Overview

**Jarvis Command** is a full-stack TypeScript voice-first AI command console built with React 19, Vite 8, Tailwind CSS v4, Express, `@google/genai`, and `@modelcontextprotocol/sdk`. It combines:
1. Voice capture, transcription, and persona-styled TTS playback.
2. Multi-engine agent routing (`auto`, `claude-code-cli`, `claude-docker-bridge`, `openrouter-claude`, `anthropic-api`, `gemini-mcp`).
3. An MCP Hub hosting built-in MCP servers (`home-assistant`, `workspace-ops`, `spatial-weather`, `web-media`) plus dynamic remote MCP servers (`streamable-http`, `stateless-http`, `sse`).
4. A dynamic WebUI stage (`present_webui`) capable of displaying dashboards, tactical maps, analytics, code workspaces, briefings, and YouTube/webpage embeds.

---

## Development & Verification Commands

```bash
# Install dependencies
npm install

# Run full-stack dev server (Express API + Vite HMR-disabled middleware on port 3000)
npm run dev

# Typecheck (must pass with zero errors)
npm run lint

# Production client build
npm run build

# Production start
npm run start
```

Always run `npm run lint` and `npm run build` after modifying TypeScript or server/client modules.

---

## Architecture & Key Files

- `server.ts` — Express server entry point (port `3000`, `0.0.0.0`). Mounts `/api/*` endpoints and serves Vite in dev or `dist/` in production. Never mount Express inside `vite.config.ts`.
- `server/geminiClient.ts` — Shared `GoogleGenAI` factory:
  - `getGeminiClient()` (`v1` default) for `gemini-4-hydrogen` / `gemini-3.1-flash-lite` agent turns.
  - `getGeminiBetaClient()` (`apiVersion: 'v1beta'`) for **`gemini-3.8-flash-tts` / `gemini-3.8-flash-lite-tts`** (required for `speechMetadata` and `speechConfig`) and **`gemini-3.5-transcribe`**.
  - Includes `withExponentialBackoff()`, `isTransientModelError()`, and `formatApiErrorMessage()`.
- `server/agentOrchestrator.ts` — Routes turns to the active engine, converts MCP tool schemas into tool declarations, injects `present_webui`, validates `web_embed` YouTube/HTTP URLs via `parsePresentWebUiArgs()`, and handles `503`/`429` transient fallbacks.
- `server/mcpManager.ts` — Manages `McpServer` instances connected over `InMemoryTransport`, plus external MCP clients (`StreamableHTTPClientTransport`, `SSEClientTransport`, and custom `sendStatelessJsonRpc()` for `stateless-http`).
- `src/config/voices.ts` — Defines the 10 `VOICE_PERSONAS` (`jarvis-butler`, `terran-adjutant`, `terran-commander`, `british-female`, `west-african`, `east-african`, `chinese-accent`, `russian-accent`, `french-accent`, `middle-eastern-accent`) with `prebuiltVoice`, `stylePrompt`, `systemPersonaHint`, and `webSpeech*` fallback settings.
- `src/types/assistant.ts` — Canonical TypeScript interfaces shared across `server/` and `src/`.
- `src/App.tsx` — Root console state, `AudioContext` gesture unlocking (prevents silent `<audio>` playback when `AudioContext` is suspended), TTS playback with WebSpeech fallback, and tab navigation.
- `src/components/` — `AcousticCore.tsx`, `DynamicWebUiStage.tsx`, `VoiceStudioView.tsx`, `McpHubView.tsx`, `EngineConfigView.tsx`.

---

## Critical Engineering Invariants

1. **Production Webtools OAuth**
   - Use only `https://auth.ikoyski.top`, the production Kanban MCP, and the production Homelab MCP. Do not add Render-test endpoints to this integration.
   - Register two separate public PKCE clients through Auth Server DCR: Kanban (`kanban.read kanban.write`) and Homelab (`homelab.read`). Never combine their scopes or audiences.
   - The Jarvis callback must exactly match the operator-configured `auth.mcp.client-registration.additional-redirect-uris` entry and use `/auth/callback`.
   - Keep OAuth tokens in the server-side session. Never return access tokens, refresh tokens, bearer headers or DCR secrets to the browser.
   - Every authenticated browser session gets its own `McpHubManager`; use `runWithMcpManager()` around request execution. Never use a process-global mutable bearer token or remote connection for all users.
   - `buildClaudeCodeMcpConfig()` is redacted by default. Only local server-side agent execution may request `buildClaudeCodeMcpConfig(true)`; protect temporary files and require HTTPS before forwarding configured MCP headers to a remote Claude bridge.
2. **Jarvis API Authentication**
   - All `/api/*` endpoints except `/api/auth/status` and `/api/auth/logout` must remain behind the signed HttpOnly session middleware.
   - Production requires `JARVIS_SESSION_SECRET`, `JARVIS_OAUTH_REDIRECT_URI`, HTTPS, and persistent `/data` for the DCR client cache.
3. **MCP Protocol Compatibility**
   - Use Streamable HTTP for the production Kanban and Homelab connections.
   - Legacy Stateless HTTP requests use protocol version `2025-11-25` and send the `MCP-Protocol-Version` header on every POST.
4. **Gemini API Version Split (`v1` vs `v1beta`)**
   - Keep `synthesizePersonaSpeech` and `transcribeAudioClip` on `getGeminiBetaClient()` (`apiVersion: 'v1beta'`). Standard `v1` rejects `speechMetadata`/`speechConfig` (HTTP 400) and `gemini-3.5-transcribe` (HTTP 404).
2. **Browser Audio Playback**
   - Never wire `<audio>` through `AudioContext.createMediaElementSource()` unless `AudioContext.state === 'running'`. Unlock `AudioContext` synchronously inside user click/submit handlers before async `fetch` calls.
3. **Security & Secret Handling**
   - Never return `bearerToken`, `clientSecret`, or `customHeaders` from `mcpManager.toSummary()` or `/api/mcp/servers`. Keep all credentials in server memory or `process.env`.
   - Always validate remote MCP and `web_inspect_url` targets through `validateExternalUrl()` in `server/mcpManager.ts` (blocks loopback, private IPv4/IPv6 ranges, `.local`/`.internal`, and non-HTTP/HTTPS schemes).
   - Sanitize user-provided HTTP header names (`^[a-zA-Z0-9-]+$`) and strip `\r`/`\n` from header values.
   - Use `execFile` / `spawn(..., { shell: false })` with validated binary/container names when invoking CLI or Docker commands—never concatenate shell strings.
4. **Remote Stateless MCP Support**
   - `stateless-http` sends JSON-RPC 2.0 `POST` requests without relying on a persistent `GET` SSE stream, and parses both `application/json` and `text/event-stream` (`data:` frame) responses.
   - `streamable-http` automatically falls back to `stateless-http` and then `sse` on non-auth connection errors (`401`/`403` still surface immediately).
5. **WebUI Rendering (`present_webui`)**
   - Only `http:` / `https:` URLs (and validated 11-char YouTube IDs) may be emitted in `web_embed` payloads. For YouTube requests, call `web_search_youtube` first to retrieve a real `videoId` before calling `present_webui`.

---

## Project Skills

Domain-specific workflows are documented in `.claude/skills/`:
- `.claude/skills/mcp-integration/SKILL.md`
- `.claude/skills/webui-stage/SKILL.md`
- `.claude/skills/voice-persona-studio/SKILL.md`
- `.claude/skills/lan-docker-deploy/SKILL.md`
