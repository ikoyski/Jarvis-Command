---
name: voice-persona-studio
description: Configure, debug, or add accent/character voice personas, Gemini TTS (v1beta speechMetadata/speechConfig), audio transcription, and browser AudioContext fallback in Jarvis Command.
---

# Voice Persona Studio Skill

Use this skill when adding new accent personas, adjusting voice delivery prompts, or debugging microphone transcription and audio playback.

## Key Files
- `src/config/voices.ts` — `VOICE_PERSONAS` array (`jarvis-butler`, `terran-adjutant`, `terran-commander`, `british-female`, `west-african`, `east-african`, `chinese-accent`, `russian-accent`, `french-accent`, `indian-male`, `middle-eastern-accent`).
- `server/geminiClient.ts` — `synthesizePersonaSpeech()` and `transcribeAudioClip()` using `getGeminiBetaClient()` (`apiVersion: 'v1beta'`).
- `src/components/VoiceStudioView.tsx` — Persona gallery, preview playback, and Custom Voice Designer.
- `src/App.tsx` — `ensureRunningAudioContext()`, `playWavBase64()`, and `speakWithWebSpeechFallback()`.

## Model & API Version Requirements
- **TTS**: Use `getGeminiBetaClient()` (`apiVersion: 'v1beta'`) with `gemini-3.8-flash-tts` and automatic fallback to `gemini-3.8-flash-lite-tts`. Standard `v1` rejects `speechMetadata` and `speechConfig` with HTTP 400.
- **Prebuilt Voices**: Valid `prebuiltVoice` values are `Charon`, `Kore`, `Fenrir`, `Zephyr`, `Puck`. Pair with a descriptive `stylePrompt` for accent, cadence, and timbre.
- **STT Transcription**: Use `getGeminiBetaClient()` (`apiVersion: 'v1beta'`) with `gemini-3.5-transcribe`, falling back to `gemini-3.1-flash-lite` then `gemini-4-hydrogen`.
- **Provider separation**: Agent Engine selection does not change the TTS provider. Voice synthesis remains Gemini-backed for every agent engine; the browser `speechSynthesis` API is the playback fallback when Gemini TTS fails.
- **Indian English preset**: `indian-male` is presented as Arjun. It uses the `Charon` prebuilt voice with an Indian English (`en-IN`) style prompt; browser fallback prefers an available `en-IN` male voice, then tries configured secondary locales.

## Browser Audio Invariant
- Call `ensureRunningAudioContext()` synchronously inside user-initiated event handlers (`onClick`/`onSubmit`).
- Only attach `createMediaElementSource(audio)` for visualization when `ctx.state === 'running'`; otherwise play `<audio>` directly so suspended `AudioContext` instances never mute speech output.
