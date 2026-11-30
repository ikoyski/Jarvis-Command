# CLAUDE.md

This file provides guidance to Claude Code (`claude`) and coding agents when working in this repository.

## Project Overview

**Jarvis Command** is a full-stack TypeScript voice-first AI command console built with React 19, Vite 8, Tailwind CSS v4, Express, `@google/genai`, and `@modelcontextprotocol/sdk`. It combines:
1. Voice capture (Push-to-Talk and **Open Convo** continuous adaptive-VAD hands-free conversation) plus Gemini-backed persona TTS and Web Audio DSP chains across 11 built-in personas and a Custom Voice Designer. TTS remains independent of the selected agent engine, with browser `speechSynthesis` as the playback fallback.
2. Multi-engine agent routing (`auto`, `claude-code-cli`, `openrouter-claude`, `ollama-local`, `ollama-cloud`, `anthropic-api`, `gemini-mcp`). Auto priority is Claude Code CLI → OpenRouter → Ollama Local → Ollama Cloud → Anthropic API → Gemini 4.
3. Five selectable UI themes (`dark`, `light`, `matrix`, `startrek`, `stark`) powered by semantic CSS custom properties in `src/index.css`.
4. A collapsible right-hand Dynamic WebUI stage (`present_webui`, collapsed by default inside a viewport-locked scrollable console layout) capable of displaying dashboards, tactical maps, analytics, code workspaces, briefings, and verified YouTube/webpage embeds.
5. An MCP Hub hosting built-in MCP servers (`home-assistant`, `workspace-ops`, `spatial-weather`, `web-media`) plus dynamic remote MCP servers (`streamable-http`, `stateless-http`, `sse`, `stdio-config`) with provider-neutral OAuth 2.1 + PKCE.

---

## Development & Verification Commands

```bash
# Install dependencies
npm install

# Run full-stack dev server (Express API + Vite HMR-disabled middleware on port 3000)
npm run dev

# Typecheck (must pass with zero errors)
npm run lint

# Run unit & security tests
npm test

# Production client build & start
npm run build
npm run start
```

Always run `npm run lint`, `npm test`, and `npm run build` after modifying TypeScript, server, or client modules.

---

## Architecture & Key Files

- `server.ts` — Express server entry point (port `3000`, `0.0.0.0`, `trust proxy` enabled). Mounts auth gate, per-session MCP context wiring, `/api/*` endpoints, OAuth callback, and Vite dev middleware or `dist/` in production. Never mount Express inside `vite.config.ts`.
- `server/authGate.ts` — `AppAuthGate` handling `JARVIS_APP_PASSWORD_HASH` SHA-256 + `timingSafeEqual` verification, `req.ip` login rate limiting, signed `jarvis.sid` cookies (`SameSite=None; Secure; Partitioned` over HTTPS iframes, `SameSite=Lax` over HTTP LAN), `Origin` CSRF validation, and the `/login` page.
- `server/geminiClient.ts` — Shared `GoogleGenAI` factory:
  - `getGeminiClient()` (`v1` default) for `gemini-4-hydrogen` / `gemini-3.1-flash-lite` agent turns.
  - `getGeminiBetaClient()` (`apiVersion: 'v1beta'`) for **`gemini-3.8-flash-tts` / `gemini-3.8-flash-lite-tts`** (`speechMetadata` / `speechConfig`) and **`gemini-3.5-transcribe`**.
- `server/agentOrchestrator.ts` — Routes turns across engines via shared OpenAI-compatible and Anthropic/Gemini tool loops, injects `present_webui`, validates `web_embed` URLs + mandatory `web_inspect_url` preflight in `parsePresentWebUiArgs()` / `prepareWebUiPresentation()`.
- `server/mcpManager.ts` — Manages built-in `McpServer` instances over `InMemoryTransport` plus remote MCP clients (`StreamableHTTPClientTransport`, `SSEClientTransport`, `sendStatelessJsonRpc()`), URL/DNS SSRF checks (`validateExternalUrl()`, `validateExternalUrlWithDns()`), and bounded response reads.
- `server/oauthManager.ts` — Provider-neutral OAuth 2.1 Discovery, CIMD, DCR (`oauth-clients.json`), PKCE S256, token refresh, and shared AES-256-GCM encrypted MCP registry (`mcp-registry.enc`).
- `src/config/voices.ts` & `src/config/themes.ts` — Defines the 11 `VOICE_PERSONAS` and 5 `THEME_OPTIONS`.
- `src/hooks/useVoiceEngine.ts` — Manages `AudioContext` gesture unlocking, `decodeAudioData` + `AudioBufferSourceNode` DSP chains, `HTMLAudioElement` & Web Speech fallbacks, microphone `MediaRecorder`, and Open Convo adaptive RMS VAD.
- `src/components/ConsoleWorkspace.tsx` — Viewport-locked split console (`lg:h-dvh`), toolbar, `AcousticCore`, scrollable message/tool feed, multiline composer, and collapsible `DynamicWebUiStage`.
- `src/components/` — `AcousticCore.tsx`, `DynamicWebUiStage.tsx`, `VoiceStudioView.tsx`, `McpHubView.tsx`, `EngineConfigView.tsx`.
- `tests/core.test.ts` — Unit tests for SSRF blocking, opt-in Ollama detection, WebUI preflight checks, `AppAuthGate`, and encrypted registry safety.

---

## Critical Engineering Invariants

1. **Provider-neutral MCP OAuth**
   - OAuth is optional and configured per remote MCP connection in the MCP Hub. Never add a default issuer, service endpoint, scope, audience, or account identity for a particular deployment.
   - Use Authorization Code with PKCE (S256), RFC 9207 `iss` validation, canonical `resource` parameter, CIMD on HTTPS (`/oauth/client-metadata.json`), and DCR fallback.
   - The callback ends in `/auth/callback` (derived from `JARVIS_PUBLIC_URL`, `APP_URL`, or localhost in dev) and posts `JARVIS_OAUTH_COMPLETE` to `window.opener` when opened as a popup (with same-tab redirect fallback).
   - Keep tokens server-side encrypted at rest in `JARVIS_DATA_DIR/mcp-registry.enc` (AES-256-GCM via `JARVIS_TOKEN_ENCRYPTION_KEY`); never overwrite an unreadable registry on key mismatch.
   - Every authenticated browser session receives an isolated `McpHubManager` inside `runWithMcpManager()`, protected by per-session initialization/sync locks.
2. **Jarvis Application Authentication & CSRF Protection**
   - Production requires `JARVIS_APP_PASSWORD_HASH`, `JARVIS_PUBLIC_URL`, `JARVIS_SESSION_SECRET` (min 32 chars), and `JARVIS_TOKEN_ENCRYPTION_KEY` (base64 32-byte key).
   - Enforce `isSameOriginMutation(req)` on state-changing `/api/*` requests when `Origin` is present, and clean up revoked/expired sessions across `authGate`, `oauthManager`, and `sessionManagers`.
3. **MCP Protocol Compatibility & SSRF Safety**
   - Prefer Streamable HTTP (`stateless-http` sends `MCP-Protocol-Version: 2025-11-25`). Fail fast on HTTP `401`/`403` rather than bypassing auth.
   - Enforce `validateExternalUrl()` and `validateExternalUrlWithDns()` on all remote MCP URLs and `web_inspect_url` targets (blocking loopback, private IPv4/IPv6, CGNAT `100.64.0.0/10`, link-local metadata, `.local`, `.internal`, `.localhost`).
4. **Opt-in Local Ollama & Gemini Version Split**
   - Never hardcode a LAN IP fallback for `OLLAMA_BASE_URL`; local Ollama is active only when explicitly configured.
   - Keep TTS/STT on `getGeminiBetaClient()` (`apiVersion: 'v1beta'`).
5. **Browser Audio & Viewport Invariants**
   - Call `ensureRunningAudioContext()` synchronously inside user gestures. Always tear down streams, timers, animation frames, and DSP oscillators on unmount.
   - Keep the WebUI column collapsed by default (`isWebUiOpen === false`) and keep Console scrollbars contained within each panel (`min-h-0 overflow-y-auto`) without stretching document height on desktop (`lg:h-dvh`).
