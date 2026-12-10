# Provider Routing

Jarvis keeps provider selection separate for each capability. This allows the agent model, speech synthesis, speech recognition, search, and research workflow to evolve independently.

## Capability registry

| Capability | Current implementation | Configuration / selection |
| --- | --- | --- |
| AI agent | Claude Code CLI Agent, OpenRouter Agent, Ollama Local Agent, Ollama Cloud Agent, Anthropic API Agent, Gemini Agent | Agent Engine tab; Auto priority or manual engine mode |
| Text-to-speech | ElevenLabs, Gemini TTS | Voice Studio; Auto priority or manual provider |
| Speech-to-text | Gemini transcription models | `GEMINI_API_KEY`; model fallback is server-managed |
| Web Search | Tavily Search MCP tool | `TAVILY_API_KEY`; query can choose depth, topic and time range |
| Web Research | Jarvis-managed search, extract, compare and synthesis | Uses the search tools; no separate research-provider registry |
| Browser Control | Jarvis desktop-browser handoff | Built into the orchestration layer |
| Browser automation | Microsoft Playwright MCP worker | Built-in MCP service; task-sensitive tool exposure |
| Dynamic WebUI | Jarvis presentation tool and renderers | Built into agent orchestration and frontend |

## AI Agent Auto Router

The Agent Engine supports Auto mode and manual selection.

Default Auto priority:

1. Claude Code CLI Agent
2. OpenRouter Agent
3. Ollama Local Agent
4. Ollama Cloud Agent
5. Anthropic API Agent
6. Gemini Agent

The Agent Engine UI lets the user reorder the priority. The order is stored in browser local storage under `jarvis-ai-provider-order`; the selected engine mode is stored under `jarvis-engine-mode`. Invalid/duplicate provider IDs are filtered and missing registered providers are appended so the list remains complete.

Auto mode skips providers that are not configured or not available and continues after provider execution errors. Gemini Agent is the built-in final fallback. Manual selection bypasses Auto priority and invokes only the chosen engine.

The Agent Engine status panel distinguishes the **Auto Router First Choice** from **Last Runtime**. The first choice is calculated from the saved provider order and configuration/readiness reported by the server; it is not a guarantee that the provider will complete a request. Task-specific constraints and provider execution errors can move a request to a later fallback. Last Runtime is taken from the `engineUsed` value returned by the most recent completed assistant request and is retained in browser storage.

| Provider | Server configuration | Notes |
| --- | --- | --- |
| Claude Code CLI Agent | `CLAUDE_CODE_PATH` (default `claude`) | Runs the local CLI with a generated MCP configuration; Claude Code manages its own MCP tool loop. The stock Docker image does not install it. |
| OpenRouter Agent | `OPENROUTER_API_KEY`, optional `OPENROUTER_MODEL` | Default model is `anthropic/claude-sonnet-4`; Jarvis adapts connected MCP tools to the OpenAI-compatible tool loop. |
| Ollama Local Agent | `OLLAMA_BASE_URL`, `OLLAMA_LOCAL_MODEL` | Uses the Jarvis-managed MCP tool loop; the selected model must support tool calling. Opt-in, with no hard-coded LAN fallback. |
| Ollama Cloud Agent | `OLLAMA_API_KEY`, `OLLAMA_CLOUD_MODEL` | Direct Bearer-authenticated request to `https://ollama.com/api/chat`, using the Jarvis-managed MCP tool loop; the selected model must support tool calling. |
| Anthropic API Agent | `ANTHROPIC_API_KEY`, optional `ANTHROPIC_MODEL` | Direct Messages API with Jarvis-managed MCP tool execution. |
| Gemini Agent | `GEMINI_API_KEY` | Built-in Gemini function-calling loop with Jarvis-managed MCP tool execution; also used by STT. |

MCP is a shared agent capability, not a Gemini-specific feature. OpenRouter, Ollama Local/Cloud, Anthropic API, and Gemini receive the connected MCP tool catalog through Jarvis’s server-side orchestration, which adapts tool definitions to each provider’s calling format and executes the calls. Claude Code CLI is the exception: Jarvis passes it a generated MCP server configuration, and Claude Code performs its own MCP orchestration. Dynamic WebUI presentation tools are part of Jarvis’s server-side agent loop and are available to the API-based engines.

Additional Ollama settings:

- `OLLAMA_TIMEOUT_MS` controls local/cloud request timeouts (default 120000 ms; implementation allows up to 600000 ms).
- `OLLAMA_KEEP_ALIVE` controls local model retention (default `30m`).
- `OLLAMA_LOCAL_MODEL` defaults to `qwen3.5:0.8b` in the sample Compose configuration.
- `OLLAMA_CLOUD_MODEL` defaults to `gemma4:31b`.

### Playwright and engine selection

Playwright tools are inserted into native MCP tool-calling engine contexts only when the current prompt or recent user context indicates website interaction. Plain desktop-open requests and research-only requests do not load Playwright tools.

The separate Claude Code CLI path generates its own MCP configuration and does not consume the built-in Playwright client. Auto mode therefore skips Claude Code CLI for a task requiring Playwright. Manually selecting Claude Code CLI for such a task produces an explicit unsupported-mode error.

## Sentinel connectivity override

Sentinel monitors outbound internet reachability locally, independently of any AI provider. Its periodic probes use two independent public endpoints; state transitions require consecutive failures or successes to avoid switching on a single transient request.

When connectivity is offline and Agent Engine is set to Auto, the existing Auto AI Provider Router routes directly to configured Ollama Local and skips cloud providers. When connectivity recovers, the saved Auto priority is used again. If Ollama Local is not configured, the request returns a clear availability error rather than repeatedly trying cloud providers. Manual engine selection remains an explicit override.

Provider availability is still distinct from internet connectivity. When internet is online but one configured provider is unavailable or rate-limited, the existing Auto router continues to the next configured provider. Sentinel does not maintain a second AI provider registry or make test calls to cloud models merely to announce that connectivity has returned.

Sentinel incident diagnosis reuses this provider router in text-only mode, disables Claude Code CLI and all tool execution for the diagnosis step, and feeds it only the Grafana payload plus bounded read-only evidence gathered before the model call.

## TTS Auto Router

TTS is independent of the selected AI agent. Voice Studio offers:

- **Auto** — attempts configured providers in the saved priority order and falls back when a provider fails.
- **Manual — ElevenLabs** — invokes only ElevenLabs.
- **Manual — Gemini** — invokes only Gemini TTS.

Default priority is ElevenLabs, then Gemini. The mode, priority and selected ElevenLabs voice ID are stored in browser local storage under `jarvis-tts-router`.

| Provider | Environment | Behavior |
| --- | --- | --- |
| ElevenLabs | `ELEVENLABS_API_KEY`, optional `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL_ID` | Voice catalog is queried by `/api/tts/providers`; default model is `eleven_multilingual_v2`. A voice must be selected or configured. |
| Gemini TTS | `GEMINI_TTS_API_KEY` | Dedicated key, intentionally separate from `GEMINI_API_KEY`; no implicit fallback to the agent key. Uses Gemini v1beta TTS. |

Gemini TTS tries `gemini-3.8-flash-tts` and can fall back to `gemini-3.8-flash-lite-tts` for transient/model availability or quota handling. When server-side audio cannot be synthesized or played, the client can use browser `speechSynthesis` as the playback fallback.

## Speech recognition

Audio transcription is currently Gemini-backed and uses `GEMINI_API_KEY` through the v1beta client. Model fallback order:

1. `gemini-3.5-transcribe`
2. `gemini-3.1-flash-lite`
3. `gemini-4-hydrogen`

The client manages microphone capture and sends the recorded base64 audio and MIME type to `POST /api/transcribe`.

## Web Search and Web Research

Tavily is the current Web Search provider. Configure `TAVILY_API_KEY` on the server. The `web_search_tavily` MCP tool accepts:

- `searchDepth`: `basic` or `advanced`
- `topic`: `general`, `news`, or `finance`
- `timeRange`: `day`, `week`, `month`, or `year`
- `limit`: up to 10 results

`web_extract_tavily` extracts up to five pages from URLs supplied to it after URL validation. Web Research is a Jarvis-managed execution pattern over these tools: formulate sub-questions, search, extract relevant sources, compare findings, and synthesize. It is not a model provider and it is not the same feature as Playwright.

## Browser and presentation capabilities

Browser Control, Playwright, and Dynamic WebUI are not provider fallbacks:

- Browser Control opens sites in the user's desktop browser and toggles the WebUI.
- Playwright controls a separate managed browser when the task calls for website interaction.
- Dynamic WebUI displays supported structured content in the console stage.

The detailed contracts and security limits are in [System Architecture](architecture.md).

## Configuration semantics

A credential being present means the provider is configured; it does not prove that the provider is reachable or that a request will succeed. ElevenLabs voice catalog retrieval performs an upstream check. Gemini TTS is exercised when audio is generated. AI provider readiness is reported by `/api/status` and actual availability can still change between checks.

Secrets remain in the server environment. Provider IDs, priorities, persona selection, and other non-secret preferences are browser-local.
