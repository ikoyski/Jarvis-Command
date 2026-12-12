# Voice Wake Phrase

Jarvis can optionally require users to address the assistant by a configured name before a voice command is sent to the AI Agent Engine.

## Configuration

Open **Voice Studio → Voice Activation & Wake Phrase**.

- **Require wake phrase** enables or disables wake gating. It is off by default to preserve existing voice behavior.
- **Assistant name** sets the primary name, such as Jarvis, Bob, Computer, or Optimus.
- **Additional accepted names** accepts up to five comma-separated aliases.
- **Hey** and **Okay** prefixes can be enabled independently.

Settings are stored in the current browser profile under `jarvis-wake-phrase`. They do not change the selected voice persona or the TTS/AI provider routing configuration.

## Voice behavior

When enabled:

- **Open Convo:** the first utterance is gated by local sherpa-onnx keyword spotting in the browser. Before a wake phrase is detected, audio is analyzed locally and no `/api/transcribe` request is made.
- The initial local model supports **Jarvis**, **Hey Jarvis**, and **Okay Jarvis**. Prefix variants follow the corresponding Voice Studio checkboxes; the bare "Jarvis" keyword is always accepted.
- The microphone recording is already running when the wake phrase is detected, so the first command spoken immediately after the phrase remains in the same recording and is passed to Gemini transcription.
- After each assistant response, an eight-second follow-up window opens. A new utterance that starts within that window may omit the name.
- If no speech begins before the eight-second window expires, Open Convo returns to local sherpa-onnx wake-word detection. The next command must begin with the wake phrase.
- Once a follow-up utterance starts within the window, it may finish normally; the eight-second deadline applies to starting the next utterance, not to completing it.
- Repeating the name in a follow-up turn is supported; the existing transcript matcher removes it before the command reaches the agent.
- **Push-to-Talk:** continues to use the existing Gemini transcription and transcript-matching behavior. Each Push-to-Talk recording must begin with the primary name or an alias.
- A wake phrase by itself activates the Open Convo session without sending an empty command to the agent.

The keyword detector runs in a browser Web Worker using the `@sherpaw/kws` WASM runtime. Microphone audio is processed locally until the local detector recognizes the wake phrase. Only after activation is the recorded utterance sent to Gemini for transcription.

## Current limitations

- The initial acoustic vocabulary supports the default assistant name **Jarvis** without aliases. Custom assistant names and aliases remain available for Push-to-Talk, but Open Convo refuses to start with an unsupported local wake phrase rather than silently reverting to cloud transcription.
- The first activation downloads the WASM runtime and model pack (approximately 25 MB combined). The browser uses its HTTP cache for subsequent loads. The model is pinned to a specific Hugging Face revision.
- Detection accuracy and false-activation thresholds still need testing with the microphones and acoustic environments used by Jarvis. The configured KWS threshold is a starting point, not a claim of validated accuracy.
- The browser microphone is not activated from an idle tab. The user must explicitly start Open Convo first.

## Implementation boundaries

- `src/config/wakePhrase.ts` owns the settings contract, normalization, and transcript matching used by Push-to-Talk and accepted command cleanup.
- `src/voice/wake/sherpaWakeWord.ts` loads the pinned sherpa-onnx KWS model, creates the supported keyword variants, resamples microphone audio, and connects the local audio processor.
- `src/hooks/useVoiceEngine.ts` starts and disposes the detector with the Open Convo microphone lifecycle and gates transcription until a local wake is detected.
- `src/components/VoiceStudioView.tsx` exposes the settings and documents the initial local model limitation.
- `src/App.tsx` persists the preferences per browser profile and passes them to the voice engine.
- `tests/wakePhrase.test.ts` covers transcript matching; `tests/localWakeWord.test.ts` covers supported acoustic vocabulary and audio resampling.
