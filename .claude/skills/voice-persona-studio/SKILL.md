---
name: voice-persona-studio
description: Configure, debug, or add accent/character voice personas, Gemini TTS (v1beta speechMetadata/speechConfig), Web Audio DSP filters, Open Convo VAD capture, and browser AudioContext fallback in Jarvis Command.
---

# Voice Persona Studio Skill

Use this skill when adding new accent personas, adjusting voice delivery prompts, tuning Web Audio DSP chains, or debugging microphone transcription and Open Convo pause detection.

## Key Files
- `src/config/voices.ts` — `VOICE_PERSONAS` array (`jarvis-butler`, `terran-adjutant`, `terran-commander`, `british-female`, `west-african`, `east-african`, `chinese-accent`, `russian-accent`, `french-accent`, `indian-male`, `middle-eastern-accent`).
- `server/geminiClient.ts` — `synthesizePersonaSpeech()` and `transcribeAudioClip()` using `getGeminiBetaClient()` (`apiVersion: 'v1beta'`).
- `src/components/VoiceStudioView.tsx` — Persona gallery, preview playback, and Custom Voice Designer.
- `src/hooks/useVoiceEngine.ts` — `ensureRunningAudioContext()`, `playTtsAudio()`, `applyVoiceDspChain()` (Terran Adjutant 68 Hz ring mod + dual metallic comb filters + chirp; Battlecruiser Comms radio chain), `speakWithWebSpeechFallback()`, and Open Convo adaptive RMS VAD loop.
- `src/components/AcousticCore.tsx` — Interactive ring visualizer with idle/listening/thinking/speaking states and Open Convo badges.

## Model & API Version Requirements
- **TTS**: Use `getGeminiBetaClient()` (`apiVersion: 'v1beta'`) with `gemini-3.8-flash-tts` and automatic fallback to `gemini-3.8-flash-lite-tts`. Standard `v1` rejects `speechMetadata` and `speechConfig` with HTTP 400.
- **Prebuilt Voices**: Valid `prebuiltVoice` values are `Charon`, `Kore`, `Fenrir`, `Zephyr`, `Puck`. Pair with a descriptive `stylePrompt` for accent, cadence, and timbre.
- **STT Transcription**: Use `getGeminiBetaClient()` (`apiVersion: 'v1beta'`) with `gemini-3.5-transcribe`, falling back to `gemini-3.1-flash-lite` then `gemini-4-hydrogen`.
- **Provider separation**: Agent Engine selection does not change the TTS provider. Voice synthesis remains Gemini-backed for every agent engine; browser `speechSynthesis` is the playback fallback when Gemini TTS is unavailable.
- **Indian English preset**: `indian-male` is presented as Arjun (`Charon` + `en-IN` style prompt; browser fallback tries `en-IN` male voices before secondary locales).

## Browser Audio & VAD Invariants
- Call `ensureRunningAudioContext()` synchronously inside user-initiated event handlers (`onClick`/`onSubmit`).
- Play Gemini WAV responses via `AudioContext.decodeAudioData()` + `AudioBufferSourceNode` when `AudioContext.state === 'running'`, falling back to direct `HTMLAudioElement` playback otherwise so suspended contexts never mute speech.
- Release microphone tracks immediately after single push-to-talk turns; keep tracks alive only during an active Open Convo session and always stop tracks + cancel RAF/timers on unmount.
