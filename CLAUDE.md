# CLAUDE.md

Guidance for Claude Code and coding agents working in this repository. Read the linked docs and relevant source before changing behavior. The implementation and tests are authoritative when documentation is stale.

## Project overview

Jarvis Command is a full-stack TypeScript voice-first AI command console built with React 19, Vite, Tailwind CSS v4, Express, `@google/genai`, and the Model Context Protocol SDK.

Current application capabilities:

1. Voice capture (Push-to-Talk and Open Convo adaptive VAD), 11 built-in personas, Custom Voice Designer, independent ElevenLabs/Gemini TTS routing, Gemini transcription, Web Audio DSP, and browser speech playback fallback.
2. AI agent orchestration across Claude Code CLI Agent, OpenRouter Agent, the worker-routed Ollama Agent, Anthropic API Agent, and Gemini Agent.
3. Ten themes: Dark, Light, Dark v2, Light v2, Matrix, Star Trek LCARS, Stark HUD, StarCraft Terran, Zerg, and Protoss.
4. A collapsible Dynamic WebUI stage for dashboards, maps, analytics, code workspaces, briefings, YouTube, and verified webpage embeds.
5. MCP Hub with six built-ins, Playwright browser automation, remote MCP transports, provider-neutral OAuth 2.1 + PKCE, Direct Tool Runner, and recent tool logs.

## Read these references

- `docs/architecture.md` — component boundaries, tool routing, MCP lifecycle, browser automation, OAuth, persistence.
- `docs/provider-routing.md` — AI and TTS routing, provider configuration, search/research split.
- `docs/api-reference.md` — Express routes and payload contracts.
- `docs/security-and-operations.md` — authentication, SSRF, OAuth storage, Playwright trust boundaries, Compose operations.
- `docs/website-publishing.md` — public static site source, prod-pve publishing path, and the separate GitHub Pages artifact workflow.
- Relevant skill under `.claude/skills/` when modifying MCP, deployment, voice, or WebUI code.

## Development and verification

```bash
npm install
npm run dev
npm run lint       # TypeScript typecheck
npm test           # tests/*.test.ts
npm run build
npm run start
```

Always run `npm run lint`, `npm test`, and `npm run build` after modifying TypeScript, server, or client modules. GitHub Actions uses Bun with the committed `bun.lock` and runs equivalent lint, test, and build steps. Do not claim a check passed unless it was actually run and its result is known.

## Architecture and key files

### Server

- `server.ts` — Express server, authentication gate, per-session MCP context middleware, OAuth callback, API routes, and Vite/dist serving. The app listens on `PORT` (default 3000) at `0.0.0.0`.
- `server/authGate.ts` — Shared app password hash verification, HMAC-signed `jarvis.sid` cookie, 12-hour session cookie, sign-in rate limiting, and Origin checks for API mutations.
- `server/agentOrchestrator.ts` — AI provider execution, Auto fallback, tool-calling loops, prompt-sensitive Playwright tool exposure, Browser Control, and Dynamic WebUI preflight enforcement.
- `server/browserControl.ts` — Deterministic resolver for simple desktop browser open and WebUI visibility commands.
- `server/mcpManager.ts` — Built-in MCP servers, Playwright MCP client, remote MCP transports, tool dispatch/logging, and external URL/DNS validation.
- `server/mediaStack.ts` — Encrypted Media Stack service configuration, safe service API clients, and read-only Media Stack MCP tools.
- `server/oauthManager.ts` — Protected Resource Metadata, RFC 8414/OIDC discovery, CIMD, DCR, PKCE S256, issuer/state validation, refresh, and AES-256-GCM registry persistence.
- `server/geminiClient.ts` — Gemini agent/STT clients and dedicated Gemini TTS client.
- `server/ttsRouter.ts` — ElevenLabs/Gemini TTS provider catalog, priority/fallback, and synthesis.
  
### Frontend

- `src/App.tsx` — Root state, navigation, local-storage preferences, API orchestration.
- `src/components/AboutDialog.tsx` — Theme-aware About dialog and family dedication, opened from the global header.
- `src/components/ConsoleWorkspace.tsx` — Chat/tool feed, composer, toolbar, collapsible WebUI stage.
- `src/components/AcousticCore.tsx` — Voice activity visualization.
- `src/components/DynamicWebUiStage.tsx` — Renderers for the `WebUiPayload` union.
- `src/components/McpHubView.tsx` — MCP server UI, direct tool execution, OAuth actions, retry and recent logs.
- `src/components/MediaStackConfigPanel.tsx` — Built-in Media Stack service configuration, credential rotation, and connection tests.
- `src/components/EngineConfigView.tsx` — Agent mode and Auto AI provider priority.
- `src/components/VoiceStudioView.tsx` — Persona designer and TTS provider router UI.
- `src/hooks/useVoiceEngine.ts` — Microphone capture, VAD, speech synthesis playback, and DSP.
- `src/config/themes.ts`, `src/config/voices.ts` — Theme/persona catalogs.
- `src/types/assistant.ts`, `src/types/providers.ts` — Shared data contracts and provider registries.

## Critical engineering invariants

### 1. Keep capability-specific routers independent

Do not conflate:
- AI Agent provider routing (Claude Code CLI Agent, OpenRouter Agent, Ollama Agent with ordered Cloud/LAN workers, Anthropic API Agent, Gemini Agent).
- TTS routing (ElevenLabs and Gemini).
- STT (currently Gemini).
- Web Search (Tavily).
- Web Research (Jarvis-managed search/extract/synthesis workflow).
- Browser Control (desktop open and WebUI visibility).
- Playwright (managed browser website interaction).
- Dynamic WebUI (structured in-app presentation).

Do not make Playwright a web search provider or use Browser Control for page-element interaction. See `docs/provider-routing.md` and `docs/architecture.md`.

### 2. MCP session isolation and secrets

- Keep remote MCP connections and tool clients attached to the current browser session's `McpHubManager` through `runWithMcpManager()`.
- MCP managers are created per authenticated Jarvis browser session; do not accidentally perform session operations against the default manager.
- Never expose OAuth access/refresh tokens, Bearer values, custom headers, client secrets, or provider API keys in summaries, logs, or browser responses.
- Built-in MCP services are non-removable. Media Stack is a native read-only built-in that adapts Jellyfin, Sonarr, Radarr, Prowlarr, and qBittorrent APIs. Store its credentials in the encrypted `media-stack.enc` registry, not browser storage or new environment variables. User-configured remote connections are removable.
- Stdio entries are exported as Claude Code configuration; Jarvis does not spawn those processes itself.

### 3. OAuth protocol and persistence

- Use Authorization Code + PKCE S256. Never downgrade to an unsafe grant.
- Validate Protected Resource Metadata, canonical `resource`, Authorization Server metadata and exact issuer, OAuth `state`, and RFC 9207 `iss` when required/returned.
- Prefer existing Client ID, then CIMD when supported on HTTPS, then DCR, then user-entered public Client ID.
- Keep pending OAuth state and PKCE verifier in memory. Persist established connection metadata and tokens only through the AES-256-GCM encrypted registry.
- Never overwrite an unreadable registry after a key mismatch.

### 4. External URL validation and browser trust

- Enforce `validateExternalUrl()` and, where appropriate, `validateExternalUrlWithDns()` on outbound remote MCP, Tavily extraction, webpage inspection, and direct Playwright navigation destinations.
- Block loopback, private IPv4/IPv6, CGNAT, metadata endpoints, and local/internal hostnames.
- The Playwright navigation check does not intercept all page redirects, links, or subresources. The worker is not a security boundary.
- Page-content distrust and confirmation for consequential actions are prompt instructions, not a deterministic approval system.
- Keep arbitrary JavaScript, unsafe code execution, file upload/drop, network-request tools, screenshots, and browser-wide close excluded unless the tool-result and security designs are deliberately revised.
- Do not expose the Playwright worker port on the host by default.

### 5. Browser and WebUI boundaries

- `browser_control` is for simple desktop URL opening and WebUI show/hide/toggle.
- Use `playwright_browser_*` only for user-directed website navigation/interaction; only add these tools to agent context when website interaction is intended.
- Playwright is unavailable through the separate Claude Code CLI MCP bridge. Auto mode skips Claude Code CLI for a Playwright task; manual CLI mode must return a clear unsupported-mode error.
- All external `web_embed` webpage payloads require an exact-URL `web_inspect_url` preflight in the same turn. Do not claim a popup opened until the client confirms it.

### 6. Provider routing

- Keep AI provider IDs and TTS provider IDs in `src/types/providers.ts`; normalize preferences against registered providers.
- The Auto AI default order is Claude Code CLI Agent → OpenRouter Agent → Ollama Agent → Anthropic API Agent → Gemini Agent.
- Ollama is a single provider backed by the ordered server-side `OLLAMA_WORKERS` JSON array. Worker definitions carry an ID, name, kind, base URL, and model; Cloud workers reference a secret through `apiKeyEnv`. Never place API-key values in the JSON or expose them in status responses.
- When an Ollama worker fails, try the next eligible worker in registry order. When connectivity is offline, exclude Cloud workers and try local workers in registry order (laptop GPU, then CT102 CPU in the homelab deployment).
- Keep legacy `OLLAMA_BASE_URL` / `OLLAMA_LOCAL_MODEL` and `OLLAMA_API_KEY` / `OLLAMA_CLOUD_MODEL` support during migration; browser preferences for old Ollama modes must migrate to the single `ollama` mode.
- Gemini TTS uses `GEMINI_TTS_API_KEY`; do not silently fall back to `GEMINI_API_KEY`.
- Browser `speechSynthesis` remains the client playback fallback, not a server provider.

### 7. Audio and UI lifecycle

- Call `ensureRunningAudioContext()` synchronously inside user gestures.
- Release single-turn microphone tracks after capture; stop Open Convo tracks and cancel RAF/timers on shutdown/unmount.
- Keep the WebUI stage collapsed by default. Preserve contained panel scrolling and the viewport-locked desktop layout. Stark HUD and StarCraft faction wrappers must be `min-height: 0` flex columns with hidden outer overflow in Console mode, so `ConsoleWorkspace` receives a constrained height and its chat history scrolls while the Activity Panel and composer stay fixed. Preserve existing wrapper overflow behavior for non-Console workspaces.
- Do not change theme/persona catalogs without updating the README and the corresponding skill/reference documentation.

## Tests and docs

`tests/core.test.ts` currently covers provider-order normalization, Playwright task classification, direct Browser Control parsing, URL blocking, Ollama opt-in behavior, WebUI preflight, AppAuthGate behavior, encrypted OAuth registry safety, and theme catalog semantics.

Add/update tests when changing contracts. Update `docs/architecture.md`, `docs/api-reference.md`, `docs/provider-routing.md`, and the relevant skill whenever code changes affect their documented behavior.

## Homelab deployment context

The application repository describes Jarvis application code. The public static project site is a separate copy deployed to the homelab's shared Pages host; read `docs/website-publishing.md` before changing it. The interactive Jarvis runtime is separately deployed. Host assignments, Caddy routes, runtime secrets and live service state are maintained in the private `ikoyski/myhomelab` repository; do not infer private infrastructure details or reproduce them in public documentation.
