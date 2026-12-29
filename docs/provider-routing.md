# Provider Routing

Jarvis chooses providers independently for agent reasoning, speech synthesis, transcription, web retrieval, and browser interaction. A configured key is not a guarantee that a request will succeed.

## Capability registry

| Capability | Current implementation | Configuration |
| --- | --- | --- |
| AI Agent | Claude Code CLI, OpenRouter, Ollama Agent, Anthropic API, Gemini Agent | Agent Engine; Auto priority or manual selection |
| Text-to-speech | ElevenLabs and Gemini TTS, with browser speech fallback | Voice Studio; Auto priority or manual selection |
| Speech-to-text | Gemini transcription models | `GEMINI_API_KEY` |
| Web Search | Tavily search | `TAVILY_API_KEY` |
| Web Research | Jarvis-managed search, extraction, comparison, synthesis | Uses Web Search tools; no separate provider registry |
| Browser Control | Desktop-browser handoff | Built into Jarvis |
| Website automation | Microsoft Playwright MCP worker | Built-in managed MCP connection |
| Dynamic WebUI | Shared payload renderer | Built into Jarvis |

## AI Agent Router

Agent Engine supports **Auto** and **Manual**.

The default Auto priority is:

1. Claude Code CLI Agent
2. OpenRouter Agent
3. Ollama workers (expanded individually in the order listed in `OLLAMA_WORKERS`)
4. Anthropic API Agent
5. Gemini Agent

Each configured Ollama worker appears as its own entry in the same reorderable list. You can move a worker above or below any other AI provider. For example, prioritize a configured local laptop worker before Cloud. Add another local worker only after its host is provisioned, its API is reachable from Jarvis, and the network policy explicitly allows that source. Provider order and mode are stored in browser local storage. Auto skips entries that are not configured or eligible and continues after request failures. Selecting **Manual — Ollama Agent** exposes a separate worker selector for the workers present in the configured registry. Manual Ollama sends requests only to the selected worker and does not fall back to another worker or provider.

| Provider | Environment | Notes |
| --- | --- | --- |
| Claude Code CLI Agent | `CLAUDE_CODE_PATH` (default `claude`) | Runs a local CLI process with generated MCP configuration. The stock Docker image does not install Claude Code CLI. |
| OpenRouter Agent | `OPENROUTER_API_KEY`, optional `OPENROUTER_MODEL` | OpenAI-compatible tool-calling loop managed by Jarvis. Current default model is `anthropic/claude-sonnet-4`; model availability depends on OpenRouter. |
| Ollama Agent | `OLLAMA_WORKERS`, optional `OLLAMA_TIMEOUT_MS`, `OLLAMA_KEEP_ALIVE` | One provider backed by an ordered JSON worker registry. Each worker may override `timeoutMs`; failures fall through to the next eligible worker. Each model must support tool calling. |
| Anthropic API Agent | `ANTHROPIC_API_KEY`, optional `ANTHROPIC_MODEL` | Direct Anthropic Messages API with Jarvis-managed tool execution. |
| Gemini Agent | `GEMINI_API_KEY` | Gemini function-calling loop; also used for current speech transcription. |

### Ollama worker registry

Set `OLLAMA_WORKERS` in the private server-side `.env` as a JSON array. The array defines the available workers and their initial Auto ordering:

1. Ollama Cloud at `https://ollama.com`, authenticated with a key referenced by `apiKeyEnv`.
2. The laptop Ollama server (RTX 2050).

CT102 `ai-pve` is deployed (operator-confirmed) at `192.168.0.29`. Its intended Ollama endpoint is `http://192.168.0.29:11434`. It is not a usable worker until the Ollama listener and selected model pass an inference test, and the Proxmox firewall explicitly allows CT100 (`192.168.0.22`) to reach TCP/11434 while blocking unapproved sources. Do not enable or prioritize this worker before those checks pass.

After the registry loads, Agent Engine expands these workers into individual entries in **Auto AI Provider Router**. The browser's saved priority controls Auto order and can interleave workers with other providers. The registry array order supplies the initial Auto order before a browser preference is saved. Manual Ollama mode has a separate browser-saved worker selection and invokes only the selected configured worker.

A worker entry has an `id`, display `name`, `kind` (`cloud` or `local`), server-root `baseUrl`, and `model`. Optional `timeoutMs` can be set from 1000 to 600000 milliseconds; otherwise the worker inherits `OLLAMA_TIMEOUT_MS` (default 120000). Cloud entries must use HTTPS and provide `apiKeyEnv`, which names an environment variable containing the secret. Do not place API-key values inside the JSON registry. Status responses expose worker identity, endpoint, model, and readiness only; they never expose key values.

Example structure (keep actual secrets in the private `.env`):

```dotenv
OLLAMA_WORKERS='[{"id":"cloud","name":"Ollama Cloud","kind":"cloud","baseUrl":"https://ollama.com","model":"your-cloud-model","timeoutMs":120000,"apiKeyEnv":"OLLAMA_API_KEY"},{"id":"laptop-gpu","name":"Laptop GPU","kind":"local","baseUrl":"<LAPTOP_OLLAMA_URL>","model":"your-local-model","timeoutMs":600000}]'
OLLAMA_API_KEY=""
```

In Auto mode, a failed worker falls through to the next entry in the combined priority list, which may be another Ollama worker or a different AI provider. If connectivity is offline, cloud workers are excluded and local workers are attempted in their saved Auto priority order. Manual Ollama mode calls only the selected worker; while offline, Cloud is unavailable and the user must select a local worker. If the selected manual worker fails, Jarvis reports the failure without switching models.

For backward compatibility, if `OLLAMA_WORKERS` is unset, Jarvis still reads `OLLAMA_BASE_URL` / `OLLAMA_LOCAL_MODEL` and `OLLAMA_API_KEY` / `OLLAMA_CLOUD_MODEL`. New deployments should use the registry.

All API-based engines receive the shared connected-MCP tool catalog through provider-specific adapters. Claude Code CLI receives a generated MCP config and manages its own MCP interaction. Playwright tools are exposed to supported API engines only when the current request context indicates website interaction; the CLI path does not use the built-in Playwright client.

`Auto Router First Choice` is the first provider currently eligible according to readiness and priority. `Last Runtime` identifies the provider that actually handled the last completed request. These values are different by design.

## Offline behavior

Sentinel's local connectivity monitor checks two independent public endpoints and requires consecutive failures or successes before changing state. When connectivity is offline, Agent Engine Auto preserves the combined priority list but skips Cloud workers and other cloud AI providers. It tries configured local Ollama workers in their saved relative order and may also use Claude Code CLI when it is available and eligible. If no local provider is available, Auto returns an availability error rather than calling cloud providers. Manual Ollama mode permits selecting only configured local workers while offline; if Cloud is selected when connectivity is offline, the request reports that it is unavailable rather than silently switching models.

When connectivity is online or unknown, Auto attempts each configured Ollama worker at its own position in the shared provider priority list. If a worker fails, routing continues to the next entry, which may be another Ollama worker or a different AI provider. Manual Ollama mode calls only the selected worker, including Cloud when online. A provider may still fail because of quotas, model access, API rate limits, or tool-calling errors.

## Text-to-speech router

TTS is separate from the selected AI agent.

- **Auto** tries configured providers in saved priority order.
- **Manual — ElevenLabs** uses ElevenLabs only in the server TTS route.
- **Manual — Gemini** uses Gemini TTS only in the server TTS route.

Default priority:

1. ElevenLabs
2. Gemini TTS

| Provider | Environment | Behavior |
| --- | --- | --- |
| ElevenLabs | `ELEVENLABS_API_KEY`, optional `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL_ID` | Voice catalog is queried by `/api/tts/providers`; default model is `eleven_multilingual_v2`. |
| Gemini TTS | `GEMINI_TTS_API_KEY` | Dedicated key; does not implicitly fall back to `GEMINI_API_KEY`. |

When cloud synthesis or browser playback fails, the client can use browser `speechSynthesis` as a final speech-output fallback. Browser speech depends on voices installed on the client device.

Provider mode, priority, voice ID, and persona preferences are browser-local. Credentials and upstream API calls remain server-side.

## Speech recognition

Speech transcription currently uses Gemini through `GEMINI_API_KEY` and is not controlled by the TTS provider router. The client captures audio and sends it to `POST /api/transcribe`.

The current server-managed model fallback order is:

1. `gemini-3.5-transcribe`
2. `gemini-3.1-flash-lite`
3. `gemini-4-hydrogen`

The fallback sequence and model availability can change with the upstream Gemini API.

## Web Search and Web Research

Tavily is the current Web Search provider. `web_search_tavily` accepts:

- `searchDepth`: `basic` or `advanced`
- `topic`: `general`, `news`, or `finance`
- `timeRange`: `day`, `week`, `month`, or `year`
- `limit`: up to 10 results

`web_extract_tavily` extracts readable content from up to five public webpages after URL validation.

Web Research is not another model or another provider registry. It is a Jarvis-managed workflow that can formulate subquestions, search for sources, extract relevant pages, compare evidence, and synthesize findings. Search and research are not Playwright browsing.

## Browser and presentation

- **Browser Control** opens a URL in the user's desktop browser or shows/hides/resizes the Jarvis WebUI. It does not click or inspect page elements.
- **Playwright** operates a separate managed headless browser for website interaction. It is exposed only when the request needs website interaction.
- **Dynamic WebUI** renders structured payloads such as dashboards, maps, briefings, reports, and approved embeds.

These are capabilities alongside the agent router, not provider fallback stages.

## Configuration and diagnostics

Provider status reflects server configuration and available readiness checks. It does not make a test inference or guarantee quota, reachability, or successful tool execution. When a provider is marked configured but fails, inspect the server logs, exact model, upstream account limits, and whether the selected model supports tool calling.

For deployment variable wiring, see [Getting Started](getting-started.md). For the agent/voice distinction, see [Voice and Audio](voice-and-audio.md).