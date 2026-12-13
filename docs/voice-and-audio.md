# Voice and Audio

Voice Studio controls speech synthesis and voice personas. The Console controls microphone interaction, automatic response speech, and spoken notifications. These are separate features with separate activation states.

## Three controls that should not be confused

| Console control | Function | Does not do |
| --- | --- | --- |
| **Open Convo** | Starts/stops continuous microphone conversation. When wake phrase gating is enabled, the browser uses local wake detection for the next utterance. | It does not enable Audio Alerts on other devices. |
| **Voice On / Muted** | Toggles Auto Speak for assistant responses. | It does not start the microphone or continuous listening. |
| **Audio Alerts / Alerts On / Resume** | Enables a separate spoken-notification queue for events such as Sentinel and Scheduler notifications, and unlocks the browser's audio output. | It does not enable Auto Speak or the microphone. |

Auto Speak and Audio Alerts are independent. A user can mute ordinary assistant responses while keeping event alerts enabled, or use voice input without enabling either form of speech output.

Audio Alerts is stored per browser profile. Each computer, tablet, or phone must be enabled and unlocked separately. Browsers may suspend audio after inactivity; use **Resume** when the control reports that audio must be reactivated. A connected, unlocked browser is required for immediate sound. A browser that is closed, suspended, or offline cannot speak an event as it happens.

## Voice personas

Voice Studio currently includes 11 curated personas:

| Persona | Accent/style direction |
| --- | --- |
| Jarvis (Iron Man Inspired) | British Received Pronunciation male butler, composed baritone. |
| Terran Adjutant (StarCraft Inspired) | Controlled synthetic operations-computer voice. |
| Terran Battlecruiser Commander | Deep, measured fleet-commander style. |
| Eleanor (British Female) | Warm, articulate British RP. |
| Amara (West African Accent) | Nigerian English cadence. |
| Zuri (East African Accent) | Kenyan English cadence. |
| Wei (Chinese Accent) | Mandarin-influenced English. |
| Viktor (Russian Accent) | Russian-accented English baritone. |
| Camille (French Accent) | Parisian French-influenced English. |
| Arjun (Indian Male Accent) | Natural Indian English male baritone. |
| Tariq (Middle Eastern Accent) | Arabic-influenced English baritone. |

These are persona/style configurations, not eleven separately trained voice models. Gemini TTS uses the five supported prebuilt voice choices Charon, Fenrir, Kore, Puck, and Zephyr, combined with each persona's style prompt. ElevenLabs uses the selected provider voice ID. Browser speech fallback uses voices available on the device and may sound different.

Voice Studio also includes a Custom Voice Designer for a custom accent, timbre, and delivery prompt.

## Text-to-speech routing

TTS is independent of the selected AI agent.

| Mode | Behavior |
| --- | --- |
| Auto | Try configured providers in saved priority order; skip providers that are not configured and fall through after synthesis errors. |
| Manual — ElevenLabs | Use ElevenLabs only on the server-side provider route. |
| Manual — Gemini | Use Gemini TTS only on the server-side provider route. |

Current cloud TTS providers:

- **ElevenLabs:** `ELEVENLABS_API_KEY`, with optional `ELEVENLABS_VOICE_ID` and `ELEVENLABS_MODEL_ID`. The default model is `eleven_multilingual_v2`.
- **Gemini TTS:** `GEMINI_TTS_API_KEY`. This is intentionally a separate key from `GEMINI_API_KEY`.

If the server-side TTS provider fails or browser audio playback fails, Jarvis can fall back to the browser's built-in `speechSynthesis`. Browser speech depends on installed voices and the browser/operating-system audio policy. It may not match the selected cloud voice exactly.

Voice selection, provider mode, priority, and other persona preferences are browser-local settings. Credentials remain on the server.

## Speech transcription

Speech transcription is currently Gemini-backed and uses `GEMINI_API_KEY`. It is independent of the TTS provider router. Configuring ElevenLabs or Gemini TTS does not configure speech recognition.

## Wake phrase behavior

Wake phrase settings are in Voice Studio.

- Push-to-Talk can use transcript-based phrase matching with the configured assistant name and aliases.
- Open Convo uses local sherpa-onnx wake-word detection for the initial utterance when wake gating is enabled.
- The current local wake model supports “Jarvis”, “Hey Jarvis”, and “Okay Jarvis”. Custom names and aliases are not currently supported by the local Open Convo detector.
- The wake model and WASM runtime are downloaded by the browser on first use (approximately 25 MB) and then cached.
- After a response, follow-up speech can omit the wake phrase for an eight-second window. If no follow-up starts in that period, the detector returns to standby.
- The microphone is active only while Open Convo is enabled; this is not a system-wide, always-on wake listener.

See [Voice Wake Phrase](voice-wake-phrase.md) for the detailed local detector flow and troubleshooting.

## Browser audio requirements

Browsers commonly require a direct user gesture before starting audio. Enable Audio Alerts from the Console on each device. If speech stops after device sleep or browser suspension, tap **Resume** to rebuild/unlock the output. Keep the Jarvis tab active during first-time testing.

On iPad/iPhone, the first user gesture and the tab lifecycle are particularly important. Test the Audio Alerts confirmation phrase before relying on unattended announcements.

## Troubleshooting

**The mic is not listening.** Check browser microphone permission, ensure Open Convo is on, and confirm another application is not holding the device.

**Jarvis responds to background speech after activation.** The local detector opens a short eight-second follow-up window after a response. If an unrelated utterance begins inside that window, the session may treat it as a follow-up. After the window expires, the wake phrase is required again.

**The selected voice is not heard.** Check the TTS provider status and quota, then try browser speech fallback. Provider credentials can be valid while the account is rate-limited or out of quota.

**Sentinel appears but does not speak.** Verify Audio Alerts is enabled and ready on that browser. Auto Speak controls ordinary assistant responses; Audio Alerts controls event announcements.

**One device speaks and another does not.** Enable Audio Alerts on both devices. The preference and audio unlock are per browser, not synchronized across devices.