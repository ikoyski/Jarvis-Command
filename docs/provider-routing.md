# Provider Routing Architecture

Jarvis uses separate provider registries and routing policies for distinct capabilities. Provider credentials remain server-side; browser preferences contain provider IDs, priority, and non-secret voice selections.

## Capability boundaries

| Capability | Current implementation | Extension point |
| --- | --- | --- |
| AI agent | Claude Code CLI, OpenRouter, Ollama Local/Cloud, Anthropic API, Gemini MCP | Add an AI adapter, availability check, execution mapping, and provider metadata |
| Web search | Tavily MCP tools | Add a search adapter/tool set independently of AI routing |
| Web research | Jarvis-managed query, extraction, comparison, and synthesis workflow | Add a research executor independently of the search provider |
| Text-to-speech | ElevenLabs and Gemini TTS | Add a TTS adapter returning encoded audio plus a MIME type |

## AI Auto Router

Agent Engine Auto mode uses the provider order saved in browser local storage. The server validates IDs against the registered list, skips unconfigured providers, and tries the next provider after an execution failure. Manual selection bypasses Auto routing. Gemini MCP remains the final fallback.

Default priority: Claude Code CLI, OpenRouter, Ollama Local, Ollama Cloud, Anthropic API, Gemini MCP.

## TTS Auto Router

Voice Studio stores a routing mode (`auto`, `elevenlabs`, or `gemini`) and provider priority. Auto mode skips providers without credentials and falls back when synthesis fails. Manual mode uses only the selected provider. Browser speech remains the client-side final fallback.

Server environment variables:

- `GEMINI_TTS_API_KEY` — Gemini speech synthesis; intentionally separate from `GEMINI_API_KEY`.
- `ELEVENLABS_API_KEY` — ElevenLabs API credential.
- `ELEVENLABS_VOICE_ID` — optional default ElevenLabs voice ID.
- `ELEVENLABS_MODEL_ID` — optional model override; defaults to `eleven_multilingual_v2`.

The API key is never returned to the browser. `/api/tts/providers` reports configuration state and, when the ElevenLabs key is valid, available voice IDs and names.

## Search and research independence

Tavily is the current Web Search provider. Jarvis-managed research is the current research executor. They are separate configuration dimensions: additional search providers can be added without replacing the research workflow, and additional research executors can use any registered search provider.

## Persistence and health semantics

AI provider priority, TTS routing mode, TTS priority, and selected ElevenLabs voice ID are saved in browser local storage. Secrets stay in the deployment environment. A key being present means Configured; it does not prove reachability. ElevenLabs catalog retrieval validates its key; Gemini is tested when speech is generated.