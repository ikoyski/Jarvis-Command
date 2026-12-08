# Voice Wake Phrase

Jarvis can optionally require users to address the assistant by a configured name before a voice command is sent to the AI Agent Engine.

## Configuration

Open **Voice Studio → Voice Activation & Wake Phrase**.

- **Require wake phrase** enables or disables transcript filtering. It is off by default to preserve existing voice behavior.
- **Assistant name** sets the primary name, such as Jarvis, Bob, Computer, or Optimus.
- **Additional accepted names** accepts up to five comma-separated aliases.
- **Hey** and **Okay** prefixes can be enabled independently.

Settings are stored in the current browser profile under `jarvis-wake-phrase`. They do not change the selected voice persona or the TTS/AI provider routing configuration.

## Voice behavior

When enabled:

- Each Push-to-Talk recording must begin with the primary name or an alias.
- The first utterance in an Open Convo session must begin with the primary name or an alias.
- After the first accepted utterance, follow-up turns in that same Open Convo session may omit the name.
- Repeating the name in a follow-up turn is also supported; the name is removed before the command reaches the agent.
- A transcript without the required name is discarded before `sendPrompt` runs. It does not invoke an AI provider or MCP tool.
- Saying only the configured name activates the Open Convo session without sending an empty command.

Matching is case-insensitive, ignores punctuation between words, and normalizes common diacritics. The configured name must be at the beginning of the transcript; a later mention in an unrelated sentence does not activate the assistant.

## Important limitation

This feature is **transcript filtering, not an always-listening wake-word detector**. The user must first start voice capture or Open Convo through the existing UI. While the microphone is active, Jarvis records speech and uses the configured Gemini transcription service; the wake phrase is checked after transcription, before the AI Agent Engine receives the command.

It does not activate the microphone from an idle browser tab, and it does not eliminate speech-to-text processing for recordings that are subsequently discarded. A future hands-free idle-state wake feature would require a separate local wake-word detection component and its own microphone lifecycle, permissions, and browser support design.

## Implementation boundaries

- `src/config/wakePhrase.ts` owns the settings contract, safe normalization, and pure transcript matching.
- `src/hooks/useVoiceEngine.ts` applies the gate between transcription and the AI callback.
- `src/components/VoiceStudioView.tsx` exposes the settings.
- `src/App.tsx` persists the preferences per browser profile and passes them to the voice engine.
- `tests/wakePhrase.test.ts` covers matching, aliases, prefixes, malformed settings, and non-leading name mentions.
