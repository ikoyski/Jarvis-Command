---
name: voice-persona-studio
description: Configure or debug Jarvis voice personas, ElevenLabs/Gemini TTS routing, Gemini transcription, Web Audio DSP, Open Convo VAD, and browser speech playback fallback.
---

# Voice Persona Studio Skill

Use this skill when adding personas, changing accent/style prompts, modifying speech-provider routing, tuning DSP, or debugging microphone transcription and Open Convo pause detection.

Read [Provider Routing](../../../docs/provider-routing.md) and [System Architecture](../../../docs/architecture.md) before changing provider behavior.

## Key files

- `src/config/voices.ts` — `VOICE_PERSONAS`, the 11 built-in voice personas.
- `src/config/voicePreferences.ts` — Validated browser persistence for the selected voice persona.
- `src/config/wakePhrase.ts` — Wake-phrase settings normalization and pure transcript matching.
- `src/components/VoiceStudioView.tsx` — Persona gallery, Custom Voice Designer, TTS provider mode/priority controls, ElevenLabs voice selector/catalog.
- `src/types/providers.ts` — TTS provider IDs, routing mode, defaults, provider catalog types.
- `server/ttsRouter.ts` — ElevenLabs/Gemini provider catalog and Auto/manual synthesis selection.
- `server/geminiClient.ts` — Gemini TTS and transcription clients, backoff and model fallbacks.
- `src/hooks/useVoiceEngine.ts` — AudioContext setup, microphone recording, Open Convo VAD, wake-phrase gate, playback, DSP and Web Speech fallback.
- `docs/voice-wake-phrase.md` — Wake phrase configuration, session rules, and browser limitations.
- `src/components/AcousticCore.tsx` — Voice activity visualization.

## Personas and customization

There are 11 built-in personas:

- Jarvis (Iron Man Inspired)
- Terran Adjutant (StarCraft Inspired)
- Terran Battlecruiser Commander
- Eleanor (British Female)
- Amara (West African Accent)
- Zuri (East African Accent)
- Wei (Chinese Accent)
- Viktor (Russian Accent)
- Camille (French Accent)
- Arjun (Indian Male Accent)
- Tariq (Middle Eastern Accent)

The Custom Voice Designer selects a prebuilt Gemini voice and accepts a free-form style prompt. Persona style is independent from the AI provider that generated the answer.

## Selected voice persistence

The selected voice persona is stored per browser profile using the `jarvis-selected-voice` key.

- `src/config/voicePreferences.ts` owns storage-key naming, known-persona validation, default fallback, and safe read/write helpers.
- `src/App.tsx` hydrates the selected persona before initializing the voice engine and persists every selection change, including changes made from the console voice control.
- Keep persona validation centralized against `VOICE_PERSONAS`; stale or unknown IDs must fall back to `DEFAULT_VOICE_ID`.
- Browser storage failures must not interrupt app startup or voice playback.

## Text-to-speech provider routing

TTS is its own capability router. Do not couple it to AI Agent provider routing.

- Modes: `auto`, `elevenlabs`, `gemini`.
- Default priority: ElevenLabs, then Gemini.
- User mode, priority, and ElevenLabs voice ID are stored in browser local storage as `jarvis-tts-router`.
- Auto skips unconfigured providers and continues after synthesis errors.
- Manual mode attempts only the selected provider.
- The frontend uses browser `speechSynthesis` as the playback fallback when server-generated audio cannot be produced or played.

### ElevenLabs

- `ELEVENLABS_API_KEY` is required.
- `ELEVENLABS_VOICE_ID` can provide a server default; Voice Studio can select a voice from the provider catalog.
- `ELEVENLABS_MODEL_ID` defaults to `eleven_multilingual_v2`.
- `GET /api/tts/providers` queries the voice catalog when a key is present and reports provider state.

### Gemini TTS

- `GEMINI_TTS_API_KEY` is required and is intentionally separate from `GEMINI_API_KEY`.
- Do not silently fall back to `GEMINI_API_KEY` when the dedicated TTS key is missing.
- Use `getGeminiTtsClient()` with API version `v1beta`.
- Primary model: `gemini-3.8-flash-tts`.
- Fallback model: `gemini-3.8-flash-lite-tts` for supported transient/model availability or quota conditions.

## Speech recognition

STT currently uses `GEMINI_API_KEY` via `getGeminiBetaClient()` with `apiVersion: 'v1beta'`.

Fallback model order:

1. `gemini-3.5-transcribe`
2. `gemini-3.1-flash-lite`
3. `gemini-4-hydrogen`

`POST /api/transcribe` accepts `base64Audio` and `mimeType`, returning a plain-text transcript.

## Browser audio and VAD invariants

- Call `ensureRunningAudioContext()` synchronously from a user gesture (`onClick`/`onSubmit`).
- Keep Gemini/ElevenLabs generated audio MIME type authoritative; do not assume every provider returns WAV.
- Use the AudioContext playback path when it is running, and preserve the HTMLAudio/Web Speech fallback behavior.
- Release microphone tracks immediately after single Push-to-Talk turns.
- Keep tracks active only during Open Convo; stop tracks and cancel animation frames/timers when the session ends or the hook unmounts.
- Preserve adaptive RMS noise-floor tracking and end-of-turn pause detection when adjusting Open Convo behavior.
- Preserve persona-specific DSP only where configured; Terran Adjutant and Battlecruiser Comms have distinct effects.


## Configurable voice wake phrase

Voice Studio can require a configured assistant name before voice transcripts reach the AI Agent Engine.

- Default is disabled for backwards compatibility.
- The primary name and up to five aliases are matched only at the start of the transcript.
- Optional “Hey” and “Okay” prefixes are handled by the pure matcher in `src/config/wakePhrase.ts`.
- Push-to-Talk requires the name on each recording. Open Convo requires it on the first utterance, then permits follow-up turns without repeating it.
- Unmatched transcripts are discarded in `useVoiceEngine` before invoking the app's AI callback.
- This is not an idle-state wake-word detector. Voice capture must already have been started; see [Voice Wake Phrase](../../../docs/voice-wake-phrase.md).

Keep the settings parser and transcript matcher independent of React and browser APIs so the behavior remains easy to unit test.
