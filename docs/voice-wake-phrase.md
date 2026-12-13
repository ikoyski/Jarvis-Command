# Voice Wake Phrase

Jarvis offers optional wake-phrase gating for voice interaction. The current local detector is based on sherpa-onnx and runs in the browser during Open Convo.

## How it works

When wake-phrase gating is off, Open Convo uses the existing continuous voice interaction behavior.

When gating is on:

1. Open Convo starts the browser microphone and initializes the local wake detector.
2. Audio is evaluated locally for the supported wake phrase. Background speech is not sent to Gemini transcription merely to decide whether Jarvis was addressed.
3. When the wake phrase is detected, the utterance is passed into the normal conversation capture path.
4. After Jarvis responds, follow-up speech is accepted for eight seconds without repeating the wake phrase.
5. If no follow-up begins within that window, the detector returns to standby and another wake phrase is required.

The microphone is active only while Open Convo is enabled. Turning Open Convo off disposes the wake detector and audio listener.

## Supported phrase vocabulary

The current sherpa-onnx model supports:

- `Jarvis`
- `Hey Jarvis`
- `Okay Jarvis`

The first browser use downloads the WASM runtime and wake-word model (approximately 25 MB); the browser caches those assets for later sessions.

## Custom assistant names and aliases

Voice Studio can store an assistant name, aliases, and optional “Hey” / “Okay” prefixes. These settings continue to support transcript-based wake phrase matching in Push-to-Talk.

The local sherpa model is currently limited to the Jarvis phrase vocabulary above. Custom names and aliases do not automatically become new local keywords. Do not assume a configured custom name has the same offline/local detection capability.

## Browser requirements and troubleshooting

- Use a secure browser context (HTTPS or localhost) so microphone access is available.
- Grant microphone permission to the Jarvis site.
- Keep the browser tab active enough for audio capture and WASM processing.
- If local wake initialization fails, inspect the visible voice error and browser console/network request for the sherpa runtime/model assets.
- If follow-up speech is missed, check microphone permission and the eight-second follow-up interval.
- If the local detector is not supported by the current browser/device, disable wake gating and use Push-to-Talk or the supported voice mode.

## Scope

Wake-phrase detection is separate from AI agent provider routing, speech-to-text, text-to-speech, Audio Alerts, and Sentinel notifications. It does not provide system-wide microphone monitoring, a background native service, or a universal wake word that works when the Jarvis page is closed.