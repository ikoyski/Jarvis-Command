import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { AssistantActivityState } from '../components/AcousticCore.tsx';
import { VOICE_PERSONAS } from '../config/voices.ts';
import type { PrebuiltVoiceName, VoicePersona } from '../types/assistant.ts';
import type { TtsProviderId, TtsRouterSettings } from '../types/providers.ts';
import { matchWakePhrase, type WakePhraseSettings } from '../config/wakePhrase.ts';
import {
  activityStateAfterEndingContinuousSession,
  isContinuousSessionStartCurrent,
  isFollowUpWindowExpired,
  OPEN_CONVO_FOLLOW_UP_WINDOW_MS,
} from './continuousSessionState.ts';
import {
  connectSherpaWakeWordAudio,
  createJarvisWakeWordDetector,
  isLocalWakePhraseSupported,
  type WakeWordAudioListener,
} from '../voice/wake/sherpaWakeWord.ts';

interface UseVoiceEngineOptions {
  ttsSettings: TtsRouterSettings;
  wakePhraseSettings: WakePhraseSettings;
  selectedVoiceId: string;
  useCustomVoice: boolean;
  customPrebuiltVoice: PrebuiltVoiceName;
  customStylePrompt: string;
  activityState: AssistantActivityState;
  setActivityState: Dispatch<SetStateAction<AssistantActivityState>>;
  onTranscriptReady: (transcript: string) => Promise<void>;
  onError: (message: string) => void;
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to encode recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const byteString = atob(base64);
  const buffer = new ArrayBuffer(byteString.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < byteString.length; i++) {
    bytes[i] = byteString.charCodeAt(i);
  }
  return bytes;
}

export function useVoiceEngine({
  ttsSettings,
  wakePhraseSettings,
  selectedVoiceId,
  useCustomVoice,
  customPrebuiltVoice,
  customStylePrompt,
  activityState,
  setActivityState,
  onTranscriptReady,
  onError,
}: UseVoiceEngineOptions) {
  const [audioLevel, setAudioLevel] = useState(0);
  const [continuousVoice, setContinuousVoiceState] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('jarvis-continuous-voice') === 'true';
    } catch {
      return false;
    }
  });
  const [isContinuousSession, setIsContinuousSession] = useState(false);
  const [speechDetected, setSpeechDetected] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const micChunksRef = useRef<Blob[]>([]);
  const levelRafRef = useRef<number>(0);
  const nextTurnTimerRef = useRef<number | null>(null);
  const followUpWindowEndsAtRef = useRef<number | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const bufferSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const dspCleanupRef = useRef<(() => void) | null>(null);
  const continuousVoiceRef = useRef(continuousVoice);
  const continuousSessionActiveRef = useRef(false);
  const continuousSessionGenerationRef = useRef(0);
  const suppressNextTranscribeRef = useRef(false);
  const startContinuousTurnRef = useRef<() => void>(() => {});
  const onTranscriptReadyRef = useRef(onTranscriptReady);
  const onErrorRef = useRef(onError);
  const wakePhraseSettingsRef = useRef(wakePhraseSettings);
  const wakePhraseSessionActivatedRef = useRef(!wakePhraseSettings.enabled);
  const localWakeWordListenerRef = useRef<WakeWordAudioListener | null>(null);
  const localWakeWordAbortControllerRef = useRef<AbortController | null>(null);
  const localWakeWordInitPromiseRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    onTranscriptReadyRef.current = onTranscriptReady;
  }, [onTranscriptReady]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    wakePhraseSettingsRef.current = wakePhraseSettings;
    wakePhraseSessionActivatedRef.current = !wakePhraseSettings.enabled;
  }, [wakePhraseSettings]);

  const activePersona =
    VOICE_PERSONAS.find((v) => v.id === selectedVoiceId) || VOICE_PERSONAS[0];

  useEffect(() => {
    continuousVoiceRef.current = continuousVoice;
    try {
      window.localStorage.setItem('jarvis-continuous-voice', String(continuousVoice));
    } catch {
      // ignore storage errors
    }
  }, [continuousVoice]);

  const isContinuousActive = useCallback(() => continuousSessionActiveRef.current, []);

  const abortActiveRecording = useCallback(() => {
    if (nextTurnTimerRef.current !== null) {
      window.clearTimeout(nextTurnTimerRef.current);
      nextTurnTimerRef.current = null;
    }
    const recorder = mediaRecorderRef.current;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // ignore if already stopped
        }
      }
      mediaRecorderRef.current = null;
    }
    cancelAnimationFrame(levelRafRef.current);
    setSpeechDetected(false);
    setAudioLevel(0);
  }, []);

  const disposeLocalWakeWord = useCallback(() => {
    localWakeWordAbortControllerRef.current?.abort();
    localWakeWordAbortControllerRef.current = null;
    localWakeWordListenerRef.current?.dispose();
    localWakeWordListenerRef.current = null;
    localWakeWordInitPromiseRef.current = null;
  }, []);

  const releaseMicStream = useCallback(() => {
    disposeLocalWakeWord();
    abortActiveRecording();
    if (micSourceRef.current) {
      try {
        micSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      micSourceRef.current = null;
    }
    micAnalyserRef.current = null;
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
  }, [abortActiveRecording, disposeLocalWakeWord]);

  const scheduleNextContinuousTurn = useCallback(
    (delayMs = 280) => {
      if (nextTurnTimerRef.current !== null) {
        window.clearTimeout(nextTurnTimerRef.current);
        nextTurnTimerRef.current = null;
      }
      if (!continuousSessionActiveRef.current) {
        setActivityState('idle');
        return;
      }
      nextTurnTimerRef.current = window.setTimeout(() => {
        nextTurnTimerRef.current = null;
        if (continuousSessionActiveRef.current) {
          startContinuousTurnRef.current();
        }
      }, delayMs);
    },
    [setActivityState]
  );

  const handlePlaybackCompleted = useCallback(() => {
    cancelAnimationFrame(levelRafRef.current);
    setAudioLevel(0);
    if (continuousSessionActiveRef.current) {
      // With wake gating enabled, accept follow-ups for eight seconds after
      // each response, then return to local wake-word standby.
      followUpWindowEndsAtRef.current = wakePhraseSettingsRef.current.enabled
        ? performance.now() + OPEN_CONVO_FOLLOW_UP_WINDOW_MS
        : null;
      scheduleNextContinuousTurn(280);
    } else {
      followUpWindowEndsAtRef.current = null;
      setActivityState('idle');
    }
  }, [scheduleNextContinuousTurn, setActivityState]);

  const stopSpeaking = useCallback(
    (opts?: { resumeContinuous?: boolean }) => {
      if (dspCleanupRef.current) {
        dspCleanupRef.current();
        dspCleanupRef.current = null;
      }
      if (bufferSourceRef.current) {
        try {
          bufferSourceRef.current.onended = null;
          bufferSourceRef.current.stop();
          bufferSourceRef.current.disconnect();
        } catch {
          // ignore if already stopped
        }
        bufferSourceRef.current = null;
      }
      if (audioElRef.current) {
        audioElRef.current.onended = null;
        audioElRef.current.onerror = null;
        audioElRef.current.pause();
        audioElRef.current.currentTime = 0;
        audioElRef.current = null;
      }
      if (activeUtteranceRef.current) {
        activeUtteranceRef.current.onend = null;
        activeUtteranceRef.current.onerror = null;
        activeUtteranceRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      cancelAnimationFrame(levelRafRef.current);
      setAudioLevel(0);
      if (opts?.resumeContinuous && continuousSessionActiveRef.current) {
        scheduleNextContinuousTurn(120);
      } else {
        setActivityState((prev) => (prev === 'speaking' ? 'idle' : prev));
      }
    },
    [scheduleNextContinuousTurn, setActivityState]
  );

  useEffect(() => {
    return () => {
      continuousSessionActiveRef.current = false;
      suppressNextTranscribeRef.current = true;
      stopSpeaking();
      releaseMicStream();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => undefined);
      }
    };
  }, [releaseMicStream, stopSpeaking]);

  const ensureRunningAudioContext = useCallback(async () => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = audioCtxRef.current || new AudioCtx();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      return ctx.state === 'running' ? ctx : null;
    } catch {
      return null;
    }
  }, []);

  // Run from an explicit user gesture. On iPadOS, an AudioContext can report
  // "running" while its output clock is stalled; recreate it on Resume and
  // verify that the clock advances before claiming alerts are ready.
  const unlockAudioOutput = useCallback(async (options?: { forceRefresh?: boolean }) => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      let ctx = audioCtxRef.current;

      if (options?.forceRefresh && !micStreamRef.current) {
        const previousContext = ctx;
        // Construct synchronously inside the tap handler to preserve activation.
        ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        if (previousContext && previousContext.state !== 'closed') {
          void previousContext.close().catch(() => undefined);
        }
      } else if (!ctx || ctx.state === 'closed') {
        ctx = new AudioCtx();
        audioCtxRef.current = ctx;
      }

      const resumePromise = ctx.state === 'suspended' ? ctx.resume() : Promise.resolve();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.045;
      oscillator.frequency.value = 880;
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
      };

      const startedAt = ctx.currentTime;
      oscillator.start();
      oscillator.stop(startedAt + 0.12);

      await resumePromise;
      await new Promise<void>((resolve) => window.setTimeout(resolve, 180));

      return ctx.state === 'running' && ctx.currentTime > startedAt ? ctx : null;
    } catch {
      return null;
    }
  }, []);

  const playTerranTransmissionChirp = useCallback((ctx: AudioContext, destination: AudioNode) => {
    const now = ctx.currentTime;
    const chirpGain = ctx.createGain();
    chirpGain.gain.setValueAtTime(0.0001, now);
    chirpGain.gain.exponentialRampToValueAtTime(0.065, now + 0.012);
    chirpGain.gain.setValueAtTime(0.065, now + 0.052);
    chirpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.068);
    chirpGain.gain.setValueAtTime(0.0001, now + 0.074);
    chirpGain.gain.exponentialRampToValueAtTime(0.07, now + 0.084);
    chirpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.145);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1850;
    bp.Q.value = 2.0;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1320, now);
    osc.frequency.setValueAtTime(1760, now + 0.072);

    osc.connect(bp);
    bp.connect(chirpGain);
    chirpGain.connect(destination);

    osc.start(now);
    osc.stop(now + 0.15);
  }, []);

  const speakWithWebSpeechFallback = useCallback(
    (
      text: string,
      personaOverride?: VoicePersona,
      ctxPromise?: Promise<AudioContext | null>
    ): Promise<void> => {
      if (
        typeof window === 'undefined' ||
        !('speechSynthesis' in window) ||
        typeof SpeechSynthesisUtterance === 'undefined'
      ) {
        return Promise.reject(new Error('This browser does not support built-in speech synthesis.'));
      }

      const persona = personaOverride || activePersona;
      if (activeUtteranceRef.current) {
        activeUtteranceRef.current.onend = null;
        activeUtteranceRef.current.onerror = null;
        activeUtteranceRef.current = null;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      const voices = window.speechSynthesis.getVoices();

      const maleHint =
        /\b(male|daniel|arthur|george|oliver|david|mark|ryan|guy|alex|fred|thomas|dmitri|yuri|ivan|wei|yunxi|tarik|majed|rishi|prabhat)\b/i;
      const femaleHint =
        /\b(female|samantha|victoria|karen|zira|aria|jenny|serena|kate|amelie|audrey|thomasina|mei|ting|xiaoxiao|milena|salma|laila|sara|neerja|heera)\b/i;
      const matchesGender = (v: SpeechSynthesisVoice) => {
        if (!persona.webSpeechGender) return true;
        if (persona.webSpeechGender === 'male') {
          return maleHint.test(v.name) && !femaleHint.test(v.name);
        }
        return femaleHint.test(v.name) && !maleHint.test(v.name);
      };

      const candidateLangs =
        persona.webSpeechAccentLangs && persona.webSpeechAccentLangs.length > 0
          ? persona.webSpeechAccentLangs
          : [persona.webSpeechLang];

      let chosenVoice: SpeechSynthesisVoice | undefined;
      for (const langTag of candidateLangs) {
        const lower = langTag.toLowerCase();
        const prefix = lower.split('-')[0];
        chosenVoice =
          voices.find((v) => v.lang.toLowerCase() === lower && matchesGender(v)) ||
          voices.find((v) => v.lang.toLowerCase() === lower) ||
          voices.find((v) => v.lang.toLowerCase().startsWith(`${prefix}-`) && matchesGender(v)) ||
          voices.find((v) => v.lang.toLowerCase().startsWith(`${prefix}-`));
        if (chosenVoice) break;
      }

      if (!chosenVoice && persona.webSpeechGender) {
        chosenVoice = voices.find((v) => matchesGender(v));
      }

      if (chosenVoice) {
        utterance.voice = chosenVoice;
        utterance.lang = chosenVoice.lang;
      } else {
        utterance.lang = persona.webSpeechLang;
      }
      utterance.pitch = persona.webSpeechPitch;
      utterance.rate = persona.webSpeechRate;

      if (persona.audioEffect === 'terran-adjutant' && ctxPromise) {
        void ctxPromise.then((runningCtx) => {
          if (runningCtx) {
            playTerranTransmissionChirp(runningCtx, runningCtx.destination);
          }
        });
      }

      setActivityState('speaking');
      setAudioLevel(0.45);

      return new Promise<void>((resolve, reject) => {
        const wordCount = Math.max(1, text.trim().split(/\\s+/).filter(Boolean).length);
        const estimatedDurationMs = (wordCount * 60_000) / (165 * Math.max(0.5, utterance.rate));
        const watchdogMs = Math.min(90_000, Math.max(8_000, estimatedDurationMs + 5_000));
        let settled = false;

        const finish = (error?: Error, cancelIfStuck = false) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(watchdog);

          const isCurrentUtterance = activeUtteranceRef.current === utterance;
          if (isCurrentUtterance) {
            activeUtteranceRef.current = null;
            if (cancelIfStuck) window.speechSynthesis.cancel();
            handlePlaybackCompleted();
          }

          if (error) reject(error);
          else resolve();
        };

        const watchdog = window.setTimeout(() => {
          finish(
            new Error('The device browser speech engine did not finish playback. Tap Resume Alerts to retry.'),
            true
          );
        }, watchdogMs);

        utterance.onend = () => finish();
        utterance.onerror = () => {
          finish(new Error('The device browser speech engine failed to speak the notification.'));
        };

        activeUtteranceRef.current = utterance;
        try {
          window.speechSynthesis.speak(utterance);
        } catch (error) {
          finish(error instanceof Error ? error : new Error('Unable to start browser speech synthesis.'));
        }
      });
    },
    [activePersona, handlePlaybackCompleted, playTerranTransmissionChirp, setActivityState]
  );

  const applyVoiceDspChain = useCallback(
    (
      ctx: AudioContext,
      source: AudioNode,
      destination: AudioNode,
      effect: 'none' | 'terran-adjutant' | 'terran-comms'
    ): (() => void) => {
      if (effect === 'none') {
        source.connect(destination);
        return () => {};
      }

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = effect === 'terran-adjutant' ? 290 : 240;
      hp.Q.value = 0.8;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = effect === 'terran-adjutant' ? 5200 : 3400;
      lp.Q.value = 0.9;

      const presence = ctx.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = effect === 'terran-adjutant' ? 1850 : 1550;
      presence.Q.value = 1.25;
      presence.gain.value = effect === 'terran-adjutant' ? 2.8 : 4.2;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = effect === 'terran-adjutant' ? -20 : -20;
      comp.knee.value = 6;
      comp.ratio.value = effect === 'terran-adjutant' ? 4.5 : 5;
      comp.attack.value = 0.002;
      comp.release.value = 0.09;

      const makeup = ctx.createGain();
      makeup.gain.value = effect === 'terran-adjutant' ? 1.12 : 1.18;

      source.connect(hp);
      hp.connect(lp);
      lp.connect(presence);

      if (effect === 'terran-comms') {
        const dry = ctx.createGain();
        dry.gain.value = 0.88;
        const microDelay = ctx.createDelay(0.05);
        microDelay.delayTime.value = 0.0038;
        const wet = ctx.createGain();
        wet.gain.value = 0.16;

        presence.connect(dry);
        presence.connect(microDelay);
        microDelay.connect(wet);
        dry.connect(comp);
        wet.connect(comp);
        comp.connect(makeup);
        makeup.connect(destination);
        return () => {};
      }

      const dry = ctx.createGain();
      // Keep the unprocessed voice dominant; electronic layers should be supporting texture only.
      dry.gain.value = 0.74;

      const carrierOsc = ctx.createOscillator();
      carrierOsc.type = 'sine';
      carrierOsc.frequency.value = 68;
      const carrierDepth = ctx.createGain();
      carrierDepth.gain.value = 0.18;
      const ringModGain = ctx.createGain();
      ringModGain.gain.value = 0.0;
      carrierOsc.connect(carrierDepth);
      carrierDepth.connect(ringModGain.gain);
      carrierOsc.start();

      presence.connect(ringModGain);
      const ringWet = ctx.createGain();
      ringWet.gain.value = 0.24;
      ringModGain.connect(ringWet);

      const combDelayA = ctx.createDelay(0.05);
      combDelayA.delayTime.value = 0.0046;
      const combToneA = ctx.createBiquadFilter();
      combToneA.type = 'lowpass';
      combToneA.frequency.value = 2400;
      const combFeedbackA = ctx.createGain();
      combFeedbackA.gain.value = 0.18;
      const combWetA = ctx.createGain();
      combWetA.gain.value = 0.14;

      presence.connect(combDelayA);
      combDelayA.connect(combToneA);
      combToneA.connect(combFeedbackA);
      combFeedbackA.connect(combDelayA);
      combToneA.connect(combWetA);

      const combDelayB = ctx.createDelay(0.05);
      combDelayB.delayTime.value = 0.0065;
      const chorusLfo = ctx.createOscillator();
      chorusLfo.type = 'sine';
      chorusLfo.frequency.value = 1.6;
      const chorusDepth = ctx.createGain();
      chorusDepth.gain.value = 0.00012;
      chorusLfo.connect(chorusDepth);
      chorusDepth.connect(combDelayB.delayTime);
      chorusLfo.start();
      const combWetB = ctx.createGain();
      combWetB.gain.value = 0.09;
      presence.connect(combDelayB);
      combDelayB.connect(combWetB);

      const shaper = ctx.createWaveShaper();
      const samples = 1024;
      const curve = new Float32Array(samples);
      for (let i = 0; i < samples; i++) {
        const x = (i * 2) / samples - 1;
        // Gentle soft saturation instead of the previous aggressive radio-style clipping.
        curve[i] = Math.tanh(x * 1.15) / Math.tanh(1.15);
      }
      shaper.curve = curve;
      shaper.oversample = '2x';

      presence.connect(dry);
      dry.connect(shaper);
      ringWet.connect(shaper);
      combWetA.connect(shaper);
      combWetB.connect(shaper);

      shaper.connect(comp);
      comp.connect(makeup);
      makeup.connect(destination);

      return () => {
        for (const osc of [carrierOsc, chorusLfo]) {
          try {
            osc.stop();
            osc.disconnect();
          } catch {
            // ignore
          }
        }
      };
    },
    []
  );

  const playTtsAudio = useCallback(
    async (opts: {
      text: string;
      voiceId?: string;
      prebuiltVoice?: PrebuiltVoiceName;
      stylePrompt?: string;
      ttsProvider?: TtsProviderId;
    }) => {
      abortActiveRecording();
      stopSpeaking();
      const ctxUnlockPromise = ensureRunningAudioContext();
      const targetVoiceId = opts.voiceId || selectedVoiceId;
      const targetPersona =
        VOICE_PERSONAS.find((v) => v.id === targetVoiceId) || activePersona;
      const isUsingCustomVoice = !opts.voiceId && useCustomVoice;
      const resolvedPrebuilt =
        opts.prebuiltVoice || (isUsingCustomVoice ? customPrebuiltVoice : undefined);
      const resolvedStyle =
        opts.stylePrompt || (isUsingCustomVoice ? customStylePrompt : undefined);
      const activeAudioEffect = isUsingCustomVoice
        ? 'none'
        : targetPersona.audioEffect || 'none';

      let res: Response;
      try {
        res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: opts.text,
            voiceId: targetVoiceId,
            prebuiltVoice: resolvedPrebuilt,
            stylePrompt: resolvedStyle,
            // Custom style prompts are a Gemini TTS feature; never spend ElevenLabs credits for them.
            ttsProvider: opts.ttsProvider || (isUsingCustomVoice ? 'gemini' : ttsSettings.mode),
            ttsProviderOrder: ttsSettings.priority,
            elevenLabsVoiceId: ttsSettings.elevenLabsVoiceId || undefined,
          }),
        });
      } catch (err) {
        const providerError = err instanceof Error ? err.message : 'Network error reaching TTS.';
        try {
          await speakWithWebSpeechFallback(opts.text, targetPersona, ctxUnlockPromise);
          return;
        } catch (fallbackError) {
          const fallbackMessage = fallbackError instanceof Error
            ? fallbackError.message
            : 'Unknown browser speech error.';
          throw new Error(`${providerError} Browser speech fallback also failed: ${fallbackMessage}`);
        }
      }

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
        const providerError = errData.error || 'Configured TTS providers are unavailable.';
        try {
          await speakWithWebSpeechFallback(opts.text, targetPersona, ctxUnlockPromise);
          return;
        } catch (fallbackError) {
          const fallbackMessage = fallbackError instanceof Error
            ? fallbackError.message
            : 'Unknown browser speech error.';
          throw new Error(`${providerError} Browser speech fallback also failed: ${fallbackMessage}`);
        }
      }

      const data = (await res.json()) as { base64Wav: string; mimeType: string };
      const bytes = base64ToUint8Array(data.base64Wav);

      const runningCtx = await ctxUnlockPromise;
      if (runningCtx) {
        const clockBeforeCheck = runningCtx.currentTime;
        await new Promise<void>((resolve) => window.setTimeout(resolve, 100));
        if (runningCtx.state !== 'running' || runningCtx.currentTime <= clockBeforeCheck) {
          try {
            await speakWithWebSpeechFallback(opts.text, targetPersona, ctxUnlockPromise);
            return;
          } catch (fallbackError) {
            const fallbackMessage = fallbackError instanceof Error
              ? fallbackError.message
              : 'Unknown browser speech error.';
            throw new Error(
              `The browser audio output is stalled, and browser speech fallback failed: ${fallbackMessage}. Tap Resume Alerts to rebuild the audio output.`
            );
          }
        }

        try {
          const decodedBuffer = await runningCtx.decodeAudioData(bytes.buffer.slice(0));
          const source = runningCtx.createBufferSource();
          source.buffer = decodedBuffer;
          source.playbackRate.value = activeAudioEffect === 'terran-adjutant' ? 1.04 : 1.0;
          bufferSourceRef.current = source;

          const analyser = runningCtx.createAnalyser();
          analyser.fftSize = 128;
          dspCleanupRef.current = applyVoiceDspChain(
            runningCtx,
            source,
            analyser,
            activeAudioEffect
          );
          analyser.connect(runningCtx.destination);

          const freqData = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (!bufferSourceRef.current) return;
            analyser.getByteFrequencyData(freqData);
            let sum = 0;
            for (let i = 0; i < freqData.length; i++) sum += freqData[i];
            const avg = sum / (freqData.length * 255);
            setAudioLevel(Math.min(1, avg * 2.4));
            levelRafRef.current = requestAnimationFrame(tick);
          };

          source.onended = () => {
            if (dspCleanupRef.current) {
              dspCleanupRef.current();
              dspCleanupRef.current = null;
            }
            bufferSourceRef.current = null;
            handlePlaybackCompleted();
          };

          const startAt =
            activeAudioEffect === 'terran-adjutant'
              ? runningCtx.currentTime + 0.14
              : runningCtx.currentTime;
          if (activeAudioEffect === 'terran-adjutant') {
            playTerranTransmissionChirp(runningCtx, analyser);
          }

          setActivityState('speaking');
          levelRafRef.current = requestAnimationFrame(tick);
          source.start(startAt);
          return;
        } catch {
          // Fall back cleanly to HTMLAudioElement if decodeAudioData fails
        }
      }

      const blob = new Blob([bytes], { type: data.mimeType || 'audio/wav' });
      const blobUrl = URL.createObjectURL(blob);
      const audio = new Audio(blobUrl);
      audioElRef.current = audio;

      audio.onplay = () => {
        setActivityState('speaking');
        setAudioLevel(0.45);
      };

      audio.onended = () => {
        URL.revokeObjectURL(blobUrl);
        audioElRef.current = null;
        handlePlaybackCompleted();
      };

      audio.onerror = () => {
        URL.revokeObjectURL(blobUrl);
        audioElRef.current = null;
        handlePlaybackCompleted();
      };

      try {
        await audio.play();
      } catch (error) {
        URL.revokeObjectURL(blobUrl);
        audioElRef.current = null;
        const reason = error instanceof Error ? error.message : 'Playback was blocked by the browser.';
        try {
          await speakWithWebSpeechFallback(opts.text, targetPersona, ctxUnlockPromise);
          return;
        } catch (fallbackError) {
          const fallbackMessage = fallbackError instanceof Error
            ? fallbackError.message
            : 'Unknown browser speech error.';
          throw new Error(
            `Browser audio playback failed: ${reason}. Browser speech fallback also failed: ${fallbackMessage}`
          );
        }
      }
    },
    [
      abortActiveRecording,
      activePersona,
      applyVoiceDspChain,
      customPrebuiltVoice,
      customStylePrompt,
      ensureRunningAudioContext,
      handlePlaybackCompleted,
      playTerranTransmissionChirp,
      selectedVoiceId,
      setActivityState,
      speakWithWebSpeechFallback,
      stopSpeaking,
      useCustomVoice,
      ttsSettings,
    ]
  );

  const ensureLocalWakeWord = useCallback((
    context: AudioContext,
    source: MediaStreamAudioSourceNode,
    settings: WakePhraseSettings
  ): Promise<void> => {
    if (localWakeWordListenerRef.current) return Promise.resolve();
    if (localWakeWordInitPromiseRef.current) return localWakeWordInitPromiseRef.current;

    if (!isLocalWakePhraseSupported(settings)) {
      return Promise.reject(new Error(
        'Local Open Convo wake detection currently supports the default Jarvis name without aliases. ' +
        'Custom names and aliases remain available with Push-to-Talk.'
      ));
    }

    const controller = new AbortController();
    const expectedGeneration = continuousSessionGenerationRef.current;
    localWakeWordAbortControllerRef.current = controller;

    const initialize = async () => {
      const detector = await createJarvisWakeWordDetector(settings, controller.signal);
      if (
        controller.signal.aborted ||
        !isContinuousSessionStartCurrent(
          expectedGeneration,
          continuousSessionActiveRef.current,
          continuousSessionGenerationRef.current
        ) ||
        wakePhraseSessionActivatedRef.current
      ) {
        detector.dispose();
        return;
      }

      const listener = connectSherpaWakeWordAudio(
        context,
        source,
        detector,
        () => {
          if (controller.signal.aborted) return;
          // The recorder is already capturing this utterance, including the wake phrase.
          wakePhraseSessionActivatedRef.current = true;
          localWakeWordListenerRef.current = null;
          localWakeWordAbortControllerRef.current = null;
        },
        (error) => {
          if (controller.signal.aborted) return;
          localWakeWordListenerRef.current = null;
          localWakeWordAbortControllerRef.current = null;
          continuousSessionActiveRef.current = false;
          continuousSessionGenerationRef.current += 1;
          setIsContinuousSession(false);
          suppressNextTranscribeRef.current = true;
          releaseMicStream();
          setActivityState('idle');
          onErrorRef.current(`Local wake-word detection failed: ${error.message}`);
        }
      );

      if (
        controller.signal.aborted ||
        !continuousSessionActiveRef.current ||
        wakePhraseSessionActivatedRef.current
      ) {
        listener.dispose();
        return;
      }

      localWakeWordListenerRef.current = listener;
    };

    const promise = initialize().finally(() => {
      if (localWakeWordInitPromiseRef.current === promise) {
        localWakeWordInitPromiseRef.current = null;
      }
    });
    localWakeWordInitPromiseRef.current = promise;
    return promise;
  }, [releaseMicStream, setActivityState]);

  const endContinuousSession = useCallback(() => {
    continuousSessionActiveRef.current = false;
    wakePhraseSessionActivatedRef.current = !wakePhraseSettingsRef.current.enabled;
    followUpWindowEndsAtRef.current = null;
    continuousSessionGenerationRef.current += 1;
    setIsContinuousSession(false);
    suppressNextTranscribeRef.current = true;
    releaseMicStream();

    // Ending Open Convo stops capture and future turns, not the response already
    // being processed or spoken. Its normal completion path will return to idle.
    setActivityState((current) => activityStateAfterEndingContinuousSession(current));
  }, [releaseMicStream, setActivityState]);

  const beginRecordingTurn = useCallback(async () => {
    const continuousSessionGeneration = continuousSessionActiveRef.current
      ? continuousSessionGenerationRef.current
      : null;
    const isStaleContinuousStart = () =>
      !isContinuousSessionStartCurrent(
        continuousSessionGeneration,
        continuousSessionActiveRef.current,
        continuousSessionGenerationRef.current
      );

    try {
      let stream = micStreamRef.current;
      const hasLiveTrack = stream?.getAudioTracks().some((t) => t.readyState === 'live');
      if (!stream || !hasLiveTrack) {
        const acquiredStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (isStaleContinuousStart()) {
          acquiredStream.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = acquiredStream;
        micStreamRef.current = stream;
      }

      const runningCtx = await ensureRunningAudioContext();
      if (isStaleContinuousStart()) {
        if (micStreamRef.current === stream) {
          releaseMicStream();
        } else {
          stream.getTracks().forEach((track) => track.stop());
        }
        return;
      }
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = runningCtx || audioCtxRef.current || new AudioCtx();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (isStaleContinuousStart()) {
        if (micStreamRef.current === stream) {
          releaseMicStream();
        } else {
          stream.getTracks().forEach((track) => track.stop());
        }
        return;
      }

      if (!micSourceRef.current || !micAnalyserRef.current) {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        micSourceRef.current = source;
        micAnalyserRef.current = analyser;
      }

      const analyser = micAnalyserRef.current;

      // Open Convo uses local keyword spotting only for the first utterance.
      // Push-to-Talk keeps its existing transcript-based wake phrase behavior.
      const wakeSettings = wakePhraseSettingsRef.current;
      if (
        continuousSessionActiveRef.current &&
        wakeSettings.enabled &&
        !wakePhraseSessionActivatedRef.current
      ) {
        setActivityState('thinking');
        await ensureLocalWakeWord(ctx, micSourceRef.current!, wakeSettings);
        if (isStaleContinuousStart()) return;
      }

      const timeDomain = new Uint8Array(analyser.fftSize);
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/mp4';

      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;
      micChunksRef.current = [];
      suppressNextTranscribeRef.current = false;
      setSpeechDetected(false);

      let turnSpeechDetected = false;
      let speechStartTime = 0;
      let lastSpeechTime = 0;
      let consecutiveSpeechFrames = 0;
      let noiseFloor = 0.012;
      const turnStartedAt = performance.now();

      const updateMicAndVad = () => {
        if (mediaRecorderRef.current !== recorder || recorder.state !== 'recording') {
          return;
        }
        analyser.getByteTimeDomainData(timeDomain);
        let sumSq = 0;
        for (let i = 0; i < timeDomain.length; i++) {
          const norm = (timeDomain[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / timeDomain.length);
        setAudioLevel(Math.min(1, rms * 7.5));

        if (continuousSessionActiveRef.current) {
          const now = performance.now();
          if (!turnSpeechDetected) {
            if (
              wakePhraseSettingsRef.current.enabled &&
              isFollowUpWindowExpired(followUpWindowEndsAtRef.current, now, turnSpeechDetected)
            ) {
              // No follow-up began within the grace period. Stop this empty
              // capture and require the local wake phrase for the next turn.
              followUpWindowEndsAtRef.current = null;
              wakePhraseSessionActivatedRef.current = false;
              cancelAnimationFrame(levelRafRef.current);
              setAudioLevel(0);
              recorder.stop();
              return;
            }
            noiseFloor = Math.min(0.04, Math.max(0.006, noiseFloor * 0.94 + rms * 0.06));
            const startThresh = Math.max(0.025, noiseFloor * 2.4);
            if (now - turnStartedAt > 180 && rms > startThresh) {
              consecutiveSpeechFrames += 1;
            } else {
              consecutiveSpeechFrames = 0;
            }
            if (consecutiveSpeechFrames >= 3) {
              turnSpeechDetected = true;
              followUpWindowEndsAtRef.current = null;
              setSpeechDetected(true);
              speechStartTime = now;
              lastSpeechTime = now;
            }
          } else {
            const holdThresh = Math.max(0.017, noiseFloor * 1.65);
            if (rms > holdThresh) {
              lastSpeechTime = now;
            }
            const silenceMs = now - lastSpeechTime;
            const totalSpeechMs = now - speechStartTime;
            if (
              (silenceMs >= 1150 && totalSpeechMs >= 350) ||
              now - speechStartTime >= 24000
            ) {
              cancelAnimationFrame(levelRafRef.current);
              setAudioLevel(0);
              recorder.stop();
              return;
            }
          }
        }

        levelRafRef.current = requestAnimationFrame(updateMicAndVad);
      };

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          micChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        cancelAnimationFrame(levelRafRef.current);
        setAudioLevel(0);
        const hadSpeechInContinuous = turnSpeechDetected;
        setSpeechDetected(false);
        mediaRecorderRef.current = null;

        if (!continuousSessionActiveRef.current && micStreamRef.current) {
          if (micSourceRef.current) {
            try {
              micSourceRef.current.disconnect();
            } catch {
              // ignore
            }
            micSourceRef.current = null;
          }
          micAnalyserRef.current = null;
          micStreamRef.current.getTracks().forEach((t) => t.stop());
          micStreamRef.current = null;
        }

        if (suppressNextTranscribeRef.current) {
          suppressNextTranscribeRef.current = false;
          if (!continuousSessionActiveRef.current) {
            setActivityState('idle');
          }
          return;
        }

        if (continuousSessionActiveRef.current && !hadSpeechInContinuous) {
          scheduleNextContinuousTurn(150);
          return;
        }

        // Do not send background speech to Gemini while Open Convo is waiting
        // for its local wake-word detector. The detector remains active for the
        // next recording turn and no transcription request is made.
        if (
          continuousSessionActiveRef.current &&
          wakePhraseSettingsRef.current.enabled &&
          !wakePhraseSessionActivatedRef.current
        ) {
          // Let any audio blocks already queued in the KWS worker finish before
          // deciding that this utterance did not contain the wake phrase.
          await localWakeWordListenerRef.current?.flush();
          if (
            continuousSessionActiveRef.current &&
            wakePhraseSettingsRef.current.enabled &&
            !wakePhraseSessionActivatedRef.current
          ) {
            scheduleNextContinuousTurn(150);
            return;
          }
        }

        setActivityState('thinking');
        const audioBlob = new Blob(micChunksRef.current, { type: mimeType });
        if (audioBlob.size < 250) {
          if (continuousSessionActiveRef.current) {
            scheduleNextContinuousTurn(180);
          } else {
            setActivityState('idle');
          }
          return;
        }

        try {
          const base64Audio = await blobToBase64(audioBlob);
          const res = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ base64Audio, mimeType }),
          });
          const data = (await res.json()) as { transcript?: string; error?: string };
          if (!res.ok) {
            throw new Error(data.error || 'Voice transcription failed.');
          }
          const cleaned = (data.transcript || '').trim();
          const isNoiseArtifact = /^(\[.*?\]|\(.*?\)|[.…,!?\s]+)$/.test(cleaned);
          if (cleaned && !isNoiseArtifact) {
            let transcriptForAgent = cleaned;
            const wakeSettings = wakePhraseSettingsRef.current;

            if (wakeSettings.enabled) {
              const wakeMatch = matchWakePhrase(cleaned, wakeSettings);
              if (!wakePhraseSessionActivatedRef.current) {
                if (!wakeMatch.matched) {
                  if (continuousSessionActiveRef.current) {
                    scheduleNextContinuousTurn(150);
                  } else {
                    setActivityState('idle');
                  }
                  return;
                }
                wakePhraseSessionActivatedRef.current = true;
                transcriptForAgent = wakeMatch.command;
              } else if (wakeMatch.matched) {
                transcriptForAgent = wakeMatch.command;
              }
            }

            if (transcriptForAgent) {
              await onTranscriptReadyRef.current(transcriptForAgent);
            } else if (continuousSessionActiveRef.current) {
              scheduleNextContinuousTurn(150);
            } else {
              setActivityState('idle');
            }
          } else if (continuousSessionActiveRef.current) {
            scheduleNextContinuousTurn(150);
          } else {
            setActivityState('idle');
          }
        } catch (err) {
          onErrorRef.current(
            err instanceof Error ? err.message : 'Unable to transcribe microphone recording.'
          );
          if (continuousSessionActiveRef.current) {
            continuousSessionActiveRef.current = false;
            setIsContinuousSession(false);
            releaseMicStream();
          }
          setActivityState('idle');
        }
      };

      recorder.start(continuousSessionActiveRef.current ? 200 : undefined);
      setActivityState('listening');
      levelRafRef.current = requestAnimationFrame(updateMicAndVad);
    } catch (err) {
      if (isStaleContinuousStart()) return;
      continuousSessionActiveRef.current = false;
      setIsContinuousSession(false);
      releaseMicStream();
      setActivityState('idle');
      onErrorRef.current(
        err instanceof Error
          ? err.message
          : 'Microphone access denied. You can also type commands below.'
      );
    }
  }, [ensureLocalWakeWord, ensureRunningAudioContext, releaseMicStream, scheduleNextContinuousTurn, setActivityState]);

  useEffect(() => {
    startContinuousTurnRef.current = () => {
      void beginRecordingTurn();
    };
  }, [beginRecordingTurn]);

  const toggleListening = useCallback(async () => {
    if (isContinuousSession || continuousSessionActiveRef.current) {
      endContinuousSession();
      return;
    }

    if (activityState === 'listening') {
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
      }
      return;
    }

    stopSpeaking();
    const wakeSettings = wakePhraseSettingsRef.current;
    if (continuousVoiceRef.current && wakeSettings.enabled && !isLocalWakePhraseSupported(wakeSettings)) {
      onErrorRef.current(
        'Local Open Convo wake detection currently supports the default Jarvis name without aliases. ' +
        'Custom names and aliases remain available with Push-to-Talk.'
      );
      return;
    }
    wakePhraseSessionActivatedRef.current = !wakeSettings.enabled;
    followUpWindowEndsAtRef.current = null;

    if (continuousVoiceRef.current) {
      continuousSessionGenerationRef.current += 1;
      continuousSessionActiveRef.current = true;
      setIsContinuousSession(true);
    }

    await beginRecordingTurn();
  }, [
    activityState,
    beginRecordingTurn,
    endContinuousSession,
    isContinuousSession,
    stopSpeaking,
  ]);

  const toggleContinuousMode = useCallback(() => {
    const next = !continuousVoice;
    setContinuousVoiceState(next);
    continuousVoiceRef.current = next;
    if (!next && continuousSessionActiveRef.current) {
      endContinuousSession();
    } else if (next && activityState === 'listening' && !continuousSessionActiveRef.current) {
      continuousSessionGenerationRef.current += 1;
      continuousSessionActiveRef.current = true;
      setIsContinuousSession(true);
    }
  }, [activityState, continuousVoice, endContinuousSession]);

  return {
    audioLevel,
    continuousVoice,
    isContinuousSession,
    speechDetected,
    isContinuousActive,
    ensureRunningAudioContext,
    unlockAudioOutput,
    abortActiveRecording,
    stopSpeaking,
    handlePlaybackCompleted,
    scheduleNextContinuousTurn,
    playTtsAudio,
    speakWithDeviceSpeech: speakWithWebSpeechFallback,
    toggleListening,
    toggleContinuousMode,
    endContinuousSession,
  };
}
