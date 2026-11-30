# CLAUDE.md

This file provides guidance to Claude Code (`claude`) and coding agents when working in this repository.

## Project Overview

**Jarvis Command** is a full-stack TypeScript voice-first AI command console built with React 19, Vite 8, Tailwind CSS v4, Express, `@google/genai`, and `@modelcontextprotocol/sdk`. It combines:
1. Voice capture and transcription plus Gemini-backed, persona-styled TTS across 11 built-in personas and a Custom Voice Designer. TTS remains independent of the selected agent engine, with browser `speechSynthesis` as the playback fallback.
2. Multi-engine agent routing (`auto`, `claude-code-cli`, `openrouter-claude`, `ollama-local`, `ollama-cloud`, `anthropic-api`, `gemini-mcp`). Auto priority is Claude Code CLI → OpenRouter → Ollama Local → Ollama Cloud → Anthropic API → Gemini 4.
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
- `server/agentOrchestrator.ts` — Routes turns to the active engine, converts MCP tool schemas into tool declarations, injects `present_webui`, validates `web_embed` YouTube/HTTP URLs via `parsePresentWebUiArgs()`, and handles provider errors. Ollama Local uses the local `/api/chat` endpoint; Ollama Cloud uses `https://ollama.com/api/chat` with Bearer authentication.
- `server/mcpManager.ts` — Manages `McpServer` instances connected over `InMemoryTransport`, plus external MCP clients (`StreamableHTTPClientTransport`, `SSEClientTransport`, and custom `sendStatelessJsonRpc()` for `stateless-http`).
- `src/config/voices.ts` — Defines the 11 `VOICE_PERSONAS` (`jarvis-butler`, `terran-adjutant`, `terran-commander`, `british-female`, `west-african`, `east-african`, `chinese-accent`, `russian-accent`, `french-accent`, `indian-male`, `middle-eastern-accent`) with `prebuiltVoice`, `stylePrompt`, `systemPersonaHint`, and `webSpeech*` fallback settings.
- `src/types/assistant.ts` — Canonical TypeScript interfaces shared across `server/` and `src/`.
- `src/App.tsx` — Root console state, multiline auto-growing chat composer (Enter sends; Shift+Enter inserts a newline), `AudioContext` gesture unlocking (prevents silent `<audio>` playback when `AudioContext` is suspended), TTS playback with Web Speech fallback, and tab navigation.
- `src/components/` — `AcousticCore.tsx`, `DynamicWebUiStage.tsx`, `VoiceStudioView.tsx`, `McpHubView.tsx`, `EngineConfigView.tsx`.

---

## Critical Engineering Invariants

1. **Provider-neutral MCP OAuth**
   - OAuth is optional and configured per remote MCP connection in the MCP Hub. Never add a default issuer, service endpoint, scope, audience, or account identity for a particular deployment.
   - Discover Authorization Server metadata from protected-resource metadata where available; allow explicit issuer/scope and an existing public Client ID when discovery or DCR is unavailable.
   - Use Authorization Code with PKCE (S256). Use DCR when the Authorization Server advertises it. Never require that separate MCP servers share the same user identity.
   - The callback is derived from `JARVIS_PUBLIC_URL` and ends in `/auth/callback`. The Authorization Server operator must allow-list that exact URI; do not use wildcard callbacks. Private-LAN HTTP is only an explicit trusted-network option; HTTPS is preferred.
   - Keep tokens server-side. Never return access tokens, refresh tokens, bearer headers, client secrets, or DCR credentials to the browser.
   - OAuth-protected remote MCP definitions and token sets are shared across authenticated Jarvis sessions and persisted under `JARVIS_DATA_DIR/mcp-registry.enc`. Encrypt the complete registry with AES-256-GCM using the separately configured `JARVIS_TOKEN_ENCRYPTION_KEY`; never store the key in the data volume or repository.
   - Browser login sessions and pending PKCE authorization state remain memory-only and session-bound. Every browser session gets its own `McpHubManager`; use `runWithMcpManager()` around request execution. Rehydrate shared OAuth connections into each session manager from the persistent registry.
   - DCR client registrations remain persisted under `JARVIS_DATA_DIR/oauth-clients.json`. Use atomic writes and restrictive file/directory permissions for persistent credential data. Never overwrite an unreadable encrypted registry after a key mismatch.
2. **Jarvis Application Authentication & Session Isolation**
   - Production requires `JARVIS_APP_PASSWORD_HASH`, a 64-character hexadecimal SHA-256 digest of the shared application password. Verify with `crypto.createHash('sha256').update(password, 'utf8')`; compare digests with `crypto.timingSafeEqual`.
   - Never store or commit the plaintext password or production hash. `.env.example` must contain only an empty placeholder. The README documents local PowerShell/Linux generation.
   - The application password is separate from per-MCP OAuth credentials. Gate the SPA, static assets, and all application APIs; only the login/status/logout endpoints and public CIMD metadata are unauthenticated. The OAuth callback must require an authenticated browser session.
   - Rate-limit failed login attempts. Rotate the session ID after successful login; use the signed HttpOnly SameSite=Lax cookie and invalidate the server-side authenticated session on logout. Keep the 12-hour session lifetime.
   - Production also requires `JARVIS_PUBLIC_URL`, `JARVIS_SESSION_SECRET` (at least 32 characters), and `JARVIS_TOKEN_ENCRYPTION_KEY` (base64-encoded 32-byte AES-256 key). Generate the encryption key once with `openssl rand -base64 32`; keep it private and back it up separately from the data volume. Cookie Secure behavior follows HTTPS unless explicitly configured for a private-LAN HTTP deployment. HTTP does not encrypt passwords or cookies in transit; prefer HTTPS.
3. **MCP Protocol Compatibility**
   - Prefer Streamable HTTP for remote MCP servers. Stateless HTTP requests use protocol version `2025-11-25` and send the `MCP-Protocol-Version` header on every POST.
   - Do not assume a remote MCP endpoint is stateless or unauthenticated. A 401 must be handled through the server's advertised authorization flow rather than by switching transports to bypass authentication.
4. **Gemini API Version Split (`v1` vs `v1beta`)**
   - Keep `synthesizePersonaSpeech` and `transcribeAudioClip` on `getGeminiBetaClient()` (`apiVersion: 'v1beta'`). Standard `v1` rejects `speechMetadata`/`speechConfig` and `gemini-3.5-transcribe`.
5. **Browser Audio Playback**
   - Never wire `<audio>` through `AudioContext.createMediaElementSource()` unless `AudioContext.state === 'running'`. Unlock `AudioContext` synchronously inside user click/submit handlers before async `fetch` calls.
6. **Security & Secret Handling**
   - Never return `bearerToken`, `clientSecret`, or `customHeaders` from `mcpManager.toSummary()` or `/api/mcp/servers`. Keep all credentials in server memory or `process.env`.
   - Always validate remote MCP and `web_inspect_url` targets through `validateExternalUrl()` in `server/mcpManager.ts` (blocks loopback/private IPv4/IPv6 ranges, `.local`/`.internal`, and non-HTTP/HTTPS schemes).

## Project Skills

Domain-specific workflows are documented in `.claude/skills/`:
- `.claude/skills/mcp-integration/SKILL.md`
- `.claude/skills/webui-stage/SKILL.md`
- `.claude/skills/voice-persona-studio/SKILL.md`
- `.claude/skills/lan-docker-deploy/SKILL.md`
