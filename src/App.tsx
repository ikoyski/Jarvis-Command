import {
  ArrowUpRight,
  Mic,
  MicOff,
  LogOut,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Radio,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AcousticCore, type AssistantActivityState } from './components/AcousticCore.tsx';
import { DynamicWebUiStage } from './components/DynamicWebUiStage.tsx';
import { EngineConfigView } from './components/EngineConfigView.tsx';
import { McpHubView } from './components/McpHubView.tsx';
import { VoiceStudioView } from './components/VoiceStudioView.tsx';
import { DEFAULT_THEME_ID, THEME_OPTIONS, type ThemeId } from './config/themes.ts';
import { DEFAULT_VOICE_ID, VOICE_PERSONAS } from './config/voices.ts';
import type {
  AgentEngineStatus,
  ChatMessage,
  EngineMode,
  HomeEntity,
  McpServerSummary,
  PrebuiltVoiceName,
  ToolExecutionLog,
  VoicePersona,
  WebUiPayload,
} from './types/assistant.ts';

type NavTab = 'console' | 'voices' | 'mcp' | 'engine';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === 'mcp'
      ? 'mcp'
      : 'console'
  );
  const [activityState, setActivityState] = useState<AssistantActivityState>('idle');
  const [audioLevel, setAudioLevel] = useState(0);

  // Voice settings
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>(DEFAULT_VOICE_ID);
  const [useCustomVoice, setUseCustomVoice] = useState(false);
  const [customPrebuiltVoice, setCustomPrebuiltVoice] = useState<PrebuiltVoiceName>('Charon');
  const [customStylePrompt, setCustomStylePrompt] = useState('');
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [continuousVoice, setContinuousVoice] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('jarvis-continuous-voice') === 'true';
    } catch {
      return false;
    }
  });
  const [isContinuousSession, setIsContinuousSession] = useState(false);
  const [speechDetected, setSpeechDetected] = useState(false);

  // Engine & MCP state
  const [preferredMode, setPreferredMode] = useState<EngineMode>(() => {
    if (typeof window === 'undefined') return 'auto';
    try {
      const saved = window.localStorage.getItem('jarvis-engine-mode');
      const supportedModes: EngineMode[] = [
        'auto',
        'claude-code-cli',
        'ollama-local',
        'ollama-cloud',
        'openrouter-claude',
        'anthropic-api',
        'gemini-mcp',
      ];
      return supportedModes.includes(saved as EngineMode) ? saved as EngineMode : 'auto';
    } catch {
      return 'auto';
    }
  });
  const [engineStatus, setEngineStatus] = useState<AgentEngineStatus | null>(null);
  const [servers, setServers] = useState<McpServerSummary[]>([]);
  const [recentLogs, setRecentLogs] = useState<ToolExecutionLog[]>([]);
  const [homeEntities, setHomeEntities] = useState<HomeEntity[]>([]);
  const [claudeMcpConfig, setClaudeMcpConfig] = useState<Record<string, unknown>>({
    mcpServers: {},
  });

  // Conversation & Dynamic WebUI state (collapsed by default)
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  const [activeWebUi, setActiveWebUi] = useState<WebUiPayload | null>(null);
  const [webUiHistory, setWebUiHistory] = useState<WebUiPayload[]>([]);
  const [isWebUiOpen, setIsWebUiOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeId>(() => {
    if (typeof window === 'undefined') return DEFAULT_THEME_ID;
    const saved = window.localStorage.getItem('jarvis-theme') as ThemeId | null;
    return THEME_OPTIONS.some((t) => t.id === saved) && saved ? saved : DEFAULT_THEME_ID;
  });
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [appAuthEnabled, setAppAuthEnabled] = useState(false);

  useEffect(() => {
    void fetch('/api/auth/status').then((res) => res.ok ? res.json() : null).then((data) => {
      if (data) setAppAuthEnabled(Boolean(data.enabled));
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const oauthError = params.get('oauth_error');
    if (oauthError) setErrorBanner(oauthError);
  }, []);

  // Audio & Recording refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const micChunksRef = useRef<Blob[]>([]);
  const levelRafRef = useRef<number>(0);
  const nextTurnTimerRef = useRef<number | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const bufferSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const dspCleanupRef = useRef<(() => void) | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef<ChatMessage[]>(messages);
  const continuousVoiceRef = useRef(continuousVoice);
  const continuousSessionActiveRef = useRef(false);
  const speechDetectedRef = useRef(false);
  const suppressNextTranscribeRef = useRef(false);
  const startContinuousTurnRef = useRef<() => void>(() => {});

  const activePersona =
    VOICE_PERSONAS.find((v) => v.id === selectedVoiceId) || VOICE_PERSONAS[0];
  const activeVoiceLabel = useCustomVoice
    ? `Custom (${customPrebuiltVoice})`
    : activePersona.name;

  const refreshStatus = useCallback(async (modeOverride?: EngineMode) => {
    try {
      const mode = modeOverride ?? preferredMode;
      const res = await fetch(`/api/status?mode=${encodeURIComponent(mode)}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        engine: AgentEngineStatus;
        servers: McpServerSummary[];
        recentLogs: ToolExecutionLog[];
        homeEntities: HomeEntity[];
        claudeMcpConfig: Record<string, unknown>;
      };
      setEngineStatus(data.engine);
      setServers(data.servers);
      setRecentLogs(data.recentLogs);
      setHomeEntities(data.homeEntities);
      setClaudeMcpConfig(data.claudeMcpConfig);
    } catch {
      // ignore transient network check on initial boot
    }
  }, [preferredMode]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    const isDark = theme !== 'light';
    root.classList.toggle('dark', isDark);
    try {
      window.localStorage.setItem('jarvis-theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    const textarea = chatInputRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [inputText]);

  useEffect(() => {
    messagesRef.current = messages;
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    continuousVoiceRef.current = continuousVoice;
    try {
      window.localStorage.setItem('jarvis-continuous-voice', String(continuousVoice));
    } catch {
      // ignore storage errors
    }
  }, [continuousVoice]);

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
    speechDetectedRef.current = false;
    setSpeechDetected(false);
    setAudioLevel(0);
  }, []);

  const releaseMicStream = useCallback(() => {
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
  }, [abortActiveRecording]);

  useEffect(() => {
    return () => {
      continuousSessionActiveRef.current = false;
      suppressNextTranscribeRef.current = true;
      releaseMicStream();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [releaseMicStream]);

  const scheduleNextContinuousTurn = useCallback((delayMs = 280) => {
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
  }, []);

  const handlePlaybackCompleted = useCallback(() => {
    cancelAnimationFrame(levelRafRef.current);
    setAudioLevel(0);
    if (continuousSessionActiveRef.current) {
      scheduleNextContinuousTurn(280);
    } else {
      setActivityState('idle');
    }
  }, [scheduleNextContinuousTurn]);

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
    [scheduleNextContinuousTurn]
  );

  const playTerranTransmissionChirp = useCallback(
    (ctx: AudioContext, destination: AudioNode) => {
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
    },
    []
  );

  const speakWithWebSpeechFallback = useCallback(
    (
      text: string,
      personaOverride?: VoicePersona,
      ctxPromise?: Promise<AudioContext | null>
    ) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        handlePlaybackCompleted();
        return;
      }
      const persona = personaOverride || activePersona;
      if (activeUtteranceRef.current) {
        activeUtteranceRef.current.onend = null;
        activeUtteranceRef.current.onerror = null;
        activeUtteranceRef.current = null;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      activeUtteranceRef.current = utterance;
      const voices = window.speechSynthesis.getVoices();

      const maleHint = /\b(male|daniel|arthur|george|oliver|david|mark|ryan|guy|alex|fred|thomas|dmitri|yuri|ivan|wei|yunxi|tarik|majed)\b/i;
      const femaleHint = /\b(female|samantha|victoria|karen|zira|aria|jenny|serena|kate|amelie|audrey|thomasina|mei|ting|xiaoxiao|milena|salma|laila|sara)\b/i;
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
          voices.find(
            (v) => v.lang.toLowerCase().startsWith(`${prefix}-`) && matchesGender(v)
          ) ||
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
      utterance.onend = () => {
        if (activeUtteranceRef.current === utterance) {
          activeUtteranceRef.current = null;
        }
        handlePlaybackCompleted();
      };
      utterance.onerror = () => {
        if (activeUtteranceRef.current === utterance) {
          activeUtteranceRef.current = null;
        }
        handlePlaybackCompleted();
      };
      window.speechSynthesis.speak(utterance);
    },
    [activePersona, handlePlaybackCompleted, playTerranTransmissionChirp]
  );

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
      hp.frequency.value = effect === 'terran-adjutant' ? 360 : 240;
      hp.Q.value = 0.8;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = effect === 'terran-adjutant' ? 3600 : 3400;
      lp.Q.value = 0.9;

      const presence = ctx.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = effect === 'terran-adjutant' ? 1850 : 1550;
      presence.Q.value = 1.25;
      presence.gain.value = effect === 'terran-adjutant' ? 5.5 : 4.2;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = effect === 'terran-adjutant' ? -22 : -20;
      comp.knee.value = 6;
      comp.ratio.value = effect === 'terran-adjutant' ? 7 : 5;
      comp.attack.value = 0.002;
      comp.release.value = 0.09;

      const makeup = ctx.createGain();
      makeup.gain.value = effect === 'terran-adjutant' ? 1.3 : 1.18;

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

      // 'terran-adjutant': unmistakable StarCraft Adjutant vocoded cybernetic comms chain
      const dry = ctx.createGain();
      dry.gain.value = 0.56;

      // 1) Subtle 68 Hz synthetic vocal-cord carrier ring modulation (26% blend)
      const carrierOsc = ctx.createOscillator();
      carrierOsc.type = 'sine';
      carrierOsc.frequency.value = 68;
      const carrierDepth = ctx.createGain();
      carrierDepth.gain.value = 0.34;
      const ringModGain = ctx.createGain();
      ringModGain.gain.value = 0.0;
      carrierOsc.connect(carrierDepth);
      carrierDepth.connect(ringModGain.gain);
      carrierOsc.start();

      presence.connect(ringModGain);
      const ringWet = ctx.createGain();
      ringWet.gain.value = 0.72;
      ringModGain.connect(ringWet);

      // 2) Dual metallic comb resonators (hollow robotic chassis resonance)
      const combDelayA = ctx.createDelay(0.05);
      combDelayA.delayTime.value = 0.0046;
      const combToneA = ctx.createBiquadFilter();
      combToneA.type = 'lowpass';
      combToneA.frequency.value = 2400;
      const combFeedbackA = ctx.createGain();
      combFeedbackA.gain.value = 0.34;
      const combWetA = ctx.createGain();
      combWetA.gain.value = 0.42;

      presence.connect(combDelayA);
      combDelayA.connect(combToneA);
      combToneA.connect(combFeedbackA);
      combFeedbackA.connect(combDelayA);
      combToneA.connect(combWetA);

      const combDelayB = ctx.createDelay(0.05);
      combDelayB.delayTime.value = 0.0079;
      const chorusLfo = ctx.createOscillator();
      chorusLfo.type = 'sine';
      chorusLfo.frequency.value = 1.6;
      const chorusDepth = ctx.createGain();
      chorusDepth.gain.value = 0.00022;
      chorusLfo.connect(chorusDepth);
      chorusDepth.connect(combDelayB.delayTime);
      chorusLfo.start();
      const combWetB = ctx.createGain();
      combWetB.gain.value = 0.34;
      presence.connect(combDelayB);
      combDelayB.connect(combWetB);

      // 3) Gentle cockpit-speaker transistor saturation
      const shaper = ctx.createWaveShaper();
      const samples = 1024;
      const curve = new Float32Array(samples);
      for (let i = 0; i < samples; i++) {
        const x = (i * 2) / samples - 1;
        curve[i] = ((3 + 6) * x * 20 * (Math.PI / 180)) / (Math.PI + 6 * Math.abs(x));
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
            // ignore if already stopped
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
          }),
        });
      } catch (err) {
        speakWithWebSpeechFallback(opts.text, targetPersona, ctxUnlockPromise);
        throw err instanceof Error
          ? err
          : new Error('Network error reaching TTS, playing browser speech fallback.');
      }

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
        speakWithWebSpeechFallback(opts.text, targetPersona, ctxUnlockPromise);
        throw new Error(
          errData.error || 'Gemini TTS unavailable, playing browser speech fallback.'
        );
      }

      const data = (await res.json()) as { base64Wav: string; mimeType: string };
      const byteString = atob(data.base64Wav);
      const bytes = new Uint8Array(byteString.length);
      for (let i = 0; i < byteString.length; i++) {
        bytes[i] = byteString.charCodeAt(i);
      }

      const runningCtx = await ctxUnlockPromise;
      if (runningCtx) {
        try {
          const decodedBuffer = await runningCtx.decodeAudioData(bytes.buffer.slice(0));
          const source = runningCtx.createBufferSource();
          source.buffer = decodedBuffer;
          source.playbackRate.value = activeAudioEffect === 'terran-adjutant' ? 1.12 : 1.0;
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
          // Fallback cleanly to <audio> element playback if decodeAudioData fails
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

      await audio.play();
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
      speakWithWebSpeechFallback,
      stopSpeaking,
      useCustomVoice,
    ]
  );

  const sendPrompt = useCallback(
    async (rawPrompt: string) => {
      const prompt = rawPrompt.trim();
      if (!prompt) return;

      setErrorBanner(null);
      abortActiveRecording();
      stopSpeaking();
      void ensureRunningAudioContext();

      const priorHistory = messagesRef.current
        .slice(-10)
        .map((m) => ({ role: m.role, text: m.text }));

      const userMsg: ChatMessage = {
        id: `msg-${Date.now()}-u`,
        role: 'user',
        text: prompt,
        timestamp: new Date().toISOString(),
        toolCalls: [],
      };
      setMessages((prev) => [...prev, userMsg]);
      setInputText('');
      setActivityState('thinking');

      try {
        const res = await fetch('/api/assistant/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt,
            history: priorHistory,
            voiceId: selectedVoiceId,
            customPersona: useCustomVoice
              ? {
                  prebuiltVoice: customPrebuiltVoice,
                  stylePrompt: customStylePrompt,
                }
              : undefined,
            engineMode: preferredMode,
          }),
        });

        const data = (await res.json()) as {
          text?: string;
          engineUsed?: string;
          toolCalls?: ToolExecutionLog[];
          webUi?: WebUiPayload;
          homeEntities?: HomeEntity[];
          recentLogs?: ToolExecutionLog[];
          error?: string;
        };

        if (!res.ok) {
          throw new Error(data.error || 'Assistant request failed.');
        }

        if (data.homeEntities) setHomeEntities(data.homeEntities);
        if (data.recentLogs) setRecentLogs(data.recentLogs);

        const assistantMsg: ChatMessage = {
          id: `msg-${Date.now()}-a`,
          role: 'assistant',
          text: data.text || 'Completed.',
          timestamp: new Date().toISOString(),
          engineUsed: data.engineUsed,
          toolCalls: data.toolCalls || [],
          webUi: data.webUi,
        };

        setMessages((prev) => [...prev, assistantMsg]);

        if (data.webUi) {
          setActiveWebUi(data.webUi);
          setWebUiHistory((prev) => [data.webUi!, ...prev.slice(0, 5)]);
          setIsWebUiOpen(true);
        }

        if (autoSpeak && assistantMsg.text) {
          try {
            await playTtsAudio({ text: assistantMsg.text });
          } catch {
            // Browser speech fallback & continuous loop continuation handled inside playTtsAudio
          }
        } else {
          handlePlaybackCompleted();
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Request failed.');
        if (continuousSessionActiveRef.current) {
          scheduleNextContinuousTurn(400);
        } else {
          setActivityState('idle');
        }
      }
    },
    [
      abortActiveRecording,
      autoSpeak,
      customPrebuiltVoice,
      customStylePrompt,
      ensureRunningAudioContext,
      handlePlaybackCompleted,
      playTtsAudio,
      preferredMode,
      scheduleNextContinuousTurn,
      selectedVoiceId,
      stopSpeaking,
      useCustomVoice,
    ]
  );

  const endContinuousSession = useCallback(() => {
    continuousSessionActiveRef.current = false;
    setIsContinuousSession(false);
    suppressNextTranscribeRef.current = true;
    stopSpeaking();
    releaseMicStream();
    setActivityState('idle');
  }, [releaseMicStream, stopSpeaking]);

  const beginRecordingTurn = useCallback(async () => {
    try {
      let stream = micStreamRef.current;
      const hasLiveTrack = stream?.getAudioTracks().some((t) => t.readyState === 'live');
      if (!stream || !hasLiveTrack) {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        micStreamRef.current = stream;
      }

      const runningCtx = await ensureRunningAudioContext();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = runningCtx || audioCtxRef.current || new AudioCtx();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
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
      const timeDomain = new Uint8Array(analyser.fftSize);
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/mp4';

      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;
      micChunksRef.current = [];
      suppressNextTranscribeRef.current = false;
      speechDetectedRef.current = false;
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
            noiseFloor = Math.min(0.04, Math.max(0.006, noiseFloor * 0.94 + rms * 0.06));
            const startThresh = Math.max(0.025, noiseFloor * 2.4);
            if (now - turnStartedAt > 180 && rms > startThresh) {
              consecutiveSpeechFrames += 1;
            } else {
              consecutiveSpeechFrames = 0;
            }
            if (consecutiveSpeechFrames >= 3) {
              turnSpeechDetected = true;
              speechDetectedRef.current = true;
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
        speechDetectedRef.current = false;
        setSpeechDetected(false);
        mediaRecorderRef.current = null;

        if (!continuousSessionActiveRef.current && micStreamRef.current) {
          // Single push-to-talk turn: release mic immediately after stopping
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
          const arrayBuf = await audioBlob.arrayBuffer();
          const bytes = new Uint8Array(arrayBuf);
          let binary = '';
          for (let i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          const base64Audio = btoa(binary);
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
            await sendPrompt(cleaned);
          } else if (continuousSessionActiveRef.current) {
            scheduleNextContinuousTurn(150);
          } else {
            setActivityState('idle');
          }
        } catch (err) {
          setErrorBanner(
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
      continuousSessionActiveRef.current = false;
      setIsContinuousSession(false);
      releaseMicStream();
      setActivityState('idle');
      setErrorBanner(
        err instanceof Error
          ? err.message
          : 'Microphone access denied. You can also type commands below.'
      );
    }
  }, [ensureRunningAudioContext, releaseMicStream, scheduleNextContinuousTurn, sendPrompt]);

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

    setErrorBanner(null);
    stopSpeaking();

    if (continuousVoiceRef.current) {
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

  const handleCallMcpTool = async (toolName: string, args: Record<string, unknown>) => {
    const res = await fetch('/api/mcp/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toolName, args }),
    });
    const data = (await res.json()) as {
      parsedJson?: unknown;
      homeEntities?: HomeEntity[];
      recentLogs?: ToolExecutionLog[];
      error?: string;
    };
    if (data.homeEntities) setHomeEntities(data.homeEntities);
    if (data.recentLogs) setRecentLogs(data.recentLogs);
    if (!res.ok) throw new Error(data.error || 'MCP call failed');
    return data.parsedJson;
  };

  const handleControlHomeEntity = async (
    entityId: string,
    action: 'turn_on' | 'turn_off' | 'toggle' | 'set_temperature' | 'lock' | 'unlock',
    extras?: { brightness?: number; targetTemperature?: number }
  ) => {
    await handleCallMcpTool('ha_control_device', {
      entityId,
      action,
      ...extras,
    });
  };

  const handleActivateScene = async (scene: string) => {
    await handleCallMcpTool('ha_activate_scene', { scene });
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      window.location.replace('/login');
    } catch {
      setErrorBanner('Unable to sign out. Please try again.');
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void ensureRunningAudioContext();
    void sendPrompt(inputText);
  };

  return (
    <div
      className={`${
        activeTab === 'console' ? 'lg:h-dvh lg:overflow-hidden min-h-dvh' : 'min-h-dvh'
      } flex flex-col ui-canvas`}
    >
      {/* Three-Zone Top Bar Contract */}
      <header className="border-b ui-header backdrop-blur-sm sticky top-0 z-30 shrink-0">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 sm:gap-x-8 sm:py-3.5">
          {/* Zone 1: Brand Title */}
          <a
            href="#console"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('console');
            }}
            className="font-display text-lg font-bold tracking-tight ui-text-primary whitespace-nowrap shrink-0"
          >
            Jarvis Command
          </a>

          {/* Zone 2: Clean Single-Line Nav Links */}
          <nav aria-label="Main navigation" className="order-3 basis-full min-w-0 flex items-center gap-5 overflow-x-auto whitespace-nowrap pb-1 text-sm font-medium [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:order-none sm:basis-auto sm:flex-1 sm:justify-center sm:gap-6 sm:pb-0">
            {(
              [
                { id: 'console', label: 'Console' },
                { id: 'voices', label: 'Voice Studio' },
                { id: 'mcp', label: 'MCP Hub' },
                { id: 'engine', label: 'Agent Engine' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === item.id
                    ? 'ui-accent-border ui-text-primary'
                    : 'border-transparent ui-text-muted hover:ui-text-primary'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="shrink-0 flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveTab('console');
                void toggleListening();
              }}
              className={`px-4 py-2 text-xs font-medium rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
                isContinuousSession || activityState === 'listening'
                  ? 'bg-red-500 text-white hover:bg-red-400'
                  : 'ui-accent-btn'
              }`}
            >
              {isContinuousSession ? (
                <>
                  <MicOff className="w-3.5 h-3.5" />
                  <span>End Convo</span>
                </>
              ) : activityState === 'listening' ? (
                <>
                  <MicOff className="w-3.5 h-3.5" />
                  <span>Stop Voice</span>
                </>
              ) : (
                <>
                  <Mic className="w-3.5 h-3.5" />
                  <span>{continuousVoice ? 'Open Convo' : 'Start Voice'}</span>
                </>
              )}
            </button>
            {appAuthEnabled && (
              <button
                type="button"
                onClick={() => void handleLogout()}
                aria-label="Sign out"
                title="Sign out"
                className="p-2 rounded-lg border ui-control"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      <main
        className={
          activeTab === 'console'
            ? 'flex-1 min-h-0 flex flex-col max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-4'
            : 'flex-1 max-w-[1440px] w-full mx-auto px-6 py-6'
        }
      >
        {errorBanner && (
          <div className="mb-3 px-4 py-2.5 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-400 flex items-center justify-between gap-4 shrink-0">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="hover:underline font-medium whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'console' && (
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Left Voice + Conversation + Tool Trace Column (expands full width when WebUI is hidden) */}
            <section
              className={`${
                isWebUiOpen ? 'lg:col-span-5' : 'lg:col-span-12'
              } flex flex-col min-h-0 h-[78dvh] lg:h-full ui-surface border rounded-xl overflow-hidden transition-all duration-200`}
            >
              <div className="px-3 sm:px-5 pt-3.5 pb-3 border-b ui-border flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 shrink-0">
                <div className="flex w-full min-w-0 flex-nowrap items-center gap-2 sm:w-auto">
                  <label htmlFor="quick-voice-select" className="sr-only">
                    Active Voice Persona
                  </label>
                  <select
                    id="quick-voice-select"
                    value={useCustomVoice ? 'custom' : selectedVoiceId}
                    onChange={(e) => {
                      if (e.target.value === 'custom') {
                        setUseCustomVoice(true);
                      } else {
                        setUseCustomVoice(false);
                        setSelectedVoiceId(e.target.value);
                      }
                    }}
                    className="min-w-0 flex-1 sm:flex-none w-0 sm:w-auto px-2.5 py-1.5 text-xs rounded-md border ui-control focus:outline-none sm:max-w-[220px]"
                  >
                    {VOICE_PERSONAS.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                    {customStylePrompt && <option value="custom">Custom Persona</option>}
                  </select>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <Palette className="w-3.5 h-3.5 ui-accent-text shrink-0" aria-hidden="true" />
                    <label htmlFor="console-theme-select" className="sr-only">
                      Console Theme
                    </label>
                    <select
                      id="console-theme-select"
                      value={theme}
                      onChange={(e) => setTheme(e.target.value as ThemeId)}
                      className="max-w-[132px] px-2.5 py-1.5 text-xs rounded-md border ui-control focus:outline-none"
                    >
                      {THEME_OPTIONS.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    aria-pressed={continuousVoice}
                    onClick={() => {
                      const next = !continuousVoice;
                      setContinuousVoice(next);
                      continuousVoiceRef.current = next;
                      if (!next && continuousSessionActiveRef.current) {
                        endContinuousSession();
                      } else if (next && activityState === 'listening' && !continuousSessionActiveRef.current) {
                        continuousSessionActiveRef.current = true;
                        setIsContinuousSession(true);
                      }
                    }}
                    className={`px-2.5 py-1.5 text-xs rounded-md border flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                      continuousVoice ? 'ui-accent-soft font-medium' : 'ui-control'
                    }`}
                    title="Enable hands-free continuous conversation with automatic pause detection"
                  >
                    <Radio
                      className={`w-3.5 h-3.5 ${
                        continuousVoice ? 'ui-accent-text' : 'ui-text-muted'
                      }`}
                    />
                    <span>Open Convo</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (autoSpeak) stopSpeaking();
                      setAutoSpeak((s) => !s);
                    }}
                    className="px-2.5 py-1.5 text-xs rounded-md border ui-control flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {autoSpeak ? (
                      <Volume2 className="w-3.5 h-3.5 ui-accent-text" />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5 ui-text-muted" />
                    )}
                    <span>{autoSpeak ? 'Voice On' : 'Muted'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsWebUiOpen((open) => !open)}
                    className="px-2.5 py-1.5 text-xs rounded-md border ui-control flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {isWebUiOpen ? (
                      <>
                        <PanelRightClose className="w-3.5 h-3.5 ui-accent-text" />
                        <span>Hide WebUI</span>
                      </>
                    ) : (
                      <>
                        <PanelRightOpen className="w-3.5 h-3.5 ui-accent-text" />
                        <span>Show WebUI</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="border-b ui-border ui-subsurface shrink-0">
                <AcousticCore
                  state={activityState}
                  audioLevel={audioLevel}
                  voiceLabel={activeVoiceLabel}
                  continuousMode={continuousVoice}
                  continuousActive={isContinuousSession}
                  speechDetected={speechDetected}
                  onToggleListening={() => void toggleListening()}
                  onStopSpeaking={() =>
                    stopSpeaking({ resumeContinuous: continuousSessionActiveRef.current })
                  }
                />
              </div>

              {/* Conversation & MCP Tool Execution Feed */}
              <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
                {messages.length === 0 ? (
                  <div className="text-xs ui-text-muted space-y-2 py-4 max-w-2xl">
                    <p className="ui-text-secondary font-medium">
                      Ready for voice or text directives.
                    </p>
                    <p className="leading-relaxed">
                      Click the acoustic ring above to speak, or ask me to control Home Assistant devices, inspect project files via Claude Code MCP tools, or summon a dashboard, map, YouTube video, or webpage.
                    </p>
                  </div>
                ) : (
                  messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`space-y-2 ${
                        msg.role === 'user' ? 'pl-8 text-right' : 'pr-4 text-left'
                      }`}
                    >
                      <div
                        className={`inline-block rounded-xl px-4 py-2.5 text-sm leading-relaxed border ${
                          msg.role === 'user'
                            ? 'ui-accent-soft text-left'
                            : 'ui-subsurface ui-text-primary'
                        }`}
                      >
                        <p className="whitespace-pre-wrap">{msg.text}</p>
                        {msg.role === 'assistant' && (
                          <div className="mt-2 pt-2 border-t ui-border flex flex-wrap items-center justify-between gap-3 text-[11px] ui-text-muted">
                            <span>{msg.engineUsed || 'Agent'}</span>
                            <div className="flex items-center gap-3">
                              {msg.webUi && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveWebUi(msg.webUi!);
                                    setIsWebUiOpen(true);
                                  }}
                                  className="ui-accent-text hover:underline flex items-center gap-0.5 font-medium"
                                >
                                  <span>Show WebUI</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void playTtsAudio({ text: msg.text })}
                                className="ui-text-secondary hover:ui-accent-text font-medium"
                              >
                                Speak
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {msg.toolCalls.length > 0 && (
                        <div className="space-y-1">
                          {msg.toolCalls.map((tc) => (
                            <div
                              key={tc.id}
                              className="text-[11px] font-mono ui-text-muted flex items-center justify-between px-3 py-1.5 rounded-md ui-subsurface border"
                            >
                              <span className="truncate">
                                {tc.toolName} · {tc.serverId}
                              </span>
                              <span className="tabular-nums ui-text-muted shrink-0 ml-2">
                                {tc.durationMs} ms
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
                <div ref={chatEndRef} />
              </div>

              <form
                onSubmit={handleFormSubmit}
                className="p-4 border-t ui-border ui-subsurface flex items-center gap-2 shrink-0"
              >
                <button
                  type="button"
                  onClick={() => void toggleListening()}
                  aria-label={
                    isContinuousSession
                      ? 'End open conversation'
                      : activityState === 'listening'
                        ? 'Stop microphone'
                        : continuousVoice
                          ? 'Start open conversation'
                          : 'Start microphone'
                  }
                  className={`p-2.5 rounded-lg border transition-colors shrink-0 ${
                    isContinuousSession || activityState === 'listening'
                      ? 'border-red-500/60 bg-red-500/15 text-red-400'
                      : 'ui-control'
                  }`}
                >
                  {isContinuousSession || activityState === 'listening' ? (
                    <MicOff className="w-4 h-4" />
                  ) : (
                    <Mic className="w-4 h-4" />
                  )}
                </button>

                <textarea
                  ref={chatInputRef}
                  rows={1}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                  aria-label="Message to Jarvis"
                  placeholder="Ask Jarvis to control devices, inspect code, or open a map..."
                  className="flex-1 min-w-0 min-h-[42px] max-h-40 resize-none overflow-y-auto px-3.5 py-2.5 text-sm leading-relaxed rounded-lg border ui-control focus:outline-none whitespace-pre-wrap"
                />

                <button
                  type="submit"
                  disabled={!inputText.trim() || activityState === 'thinking'}
                  aria-label="Send command"
                  className="px-4 py-2 text-xs font-medium rounded-lg ui-accent-btn disabled:opacity-40 transition-colors flex items-center gap-1.5 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send</span>
                </button>
              </form>
            </section>

            {/* Right Generative WebUI Stage (only rendered when expanded) */}
            {isWebUiOpen && (
              <section className="lg:col-span-7 flex flex-col gap-3 min-h-0 h-[78dvh] lg:h-full">
                {webUiHistory.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 min-w-0 shrink-0">
                    {webUiHistory.map((item, idx) => (
                      <button
                        key={`${item.title}-${idx}`}
                        type="button"
                        onClick={() => setActiveWebUi(item)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                          activeWebUi === item ? 'ui-accent-soft' : 'ui-surface ui-text-muted hover:ui-text-primary'
                        }`}
                      >
                        {item.title}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex-1 min-h-0 overflow-hidden">
                  <DynamicWebUiStage
                    webUi={activeWebUi}
                    homeEntities={homeEntities}
                    onControlHomeEntity={handleControlHomeEntity}
                    onActivateScene={handleActivateScene}
                    onSendPrompt={(p) => void sendPrompt(p)}
                  />
                </div>
              </section>
            )}
          </div>
        )}

        {activeTab === 'voices' && (
          <VoiceStudioView
            selectedVoiceId={selectedVoiceId}
            customStylePrompt={customStylePrompt}
            customPrebuiltVoice={customPrebuiltVoice}
            useCustomVoice={useCustomVoice}
            onSelectPreset={(id) => {
              setUseCustomVoice(false);
              setSelectedVoiceId(id);
            }}
            onApplyCustomVoice={(prebuilt, style) => {
              setCustomPrebuiltVoice(prebuilt);
              setCustomStylePrompt(style);
              setUseCustomVoice(true);
            }}
            onAuditionVoice={playTtsAudio}
          />
        )}

        {activeTab === 'mcp' && (
          <McpHubView
            servers={servers}
            recentLogs={recentLogs}
            onRefresh={() => refreshStatus()}
            onCallTool={handleCallMcpTool}
          />
        )}

        {activeTab === 'engine' && (
          <EngineConfigView
            status={engineStatus}
            preferredMode={preferredMode}
            claudeMcpConfig={claudeMcpConfig}
            onChangeMode={(mode) => {
              setPreferredMode(mode);
              try {
                window.localStorage.setItem('jarvis-engine-mode', mode);
              } catch {
                // Keep the in-memory selection when browser storage is unavailable.
              }
              void refreshStatus(mode);
            }}
          />
        )}
      </main>
    </div>
  );
}