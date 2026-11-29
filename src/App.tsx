import {
  ArrowUpRight,
  Mic,
  MicOff,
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
import { DEFAULT_VOICE_ID, VOICE_PERSONAS } from './config/voices.ts';
import type {
  AgentEngineStatus,
  ChatMessage,
  EngineMode,
  HomeEntity,
  McpServerSummary,
  PrebuiltVoiceName,
  ToolExecutionLog,
  WebUiPayload,
} from './types/assistant.ts';

type NavTab = 'console' | 'voices' | 'mcp' | 'engine';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('console');
  const [activityState, setActivityState] = useState<AssistantActivityState>('idle');
  const [audioLevel, setAudioLevel] = useState(0);

  // Voice settings
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>(DEFAULT_VOICE_ID);
  const [useCustomVoice, setUseCustomVoice] = useState(false);
  const [customPrebuiltVoice, setCustomPrebuiltVoice] = useState<PrebuiltVoiceName>('Charon');
  const [customStylePrompt, setCustomStylePrompt] = useState('');
  const [autoSpeak, setAutoSpeak] = useState(true);

  // Engine & MCP state
  const [preferredMode, setPreferredMode] = useState<EngineMode>('auto');
  const [engineStatus, setEngineStatus] = useState<AgentEngineStatus | null>(null);
  const [servers, setServers] = useState<McpServerSummary[]>([]);
  const [recentLogs, setRecentLogs] = useState<ToolExecutionLog[]>([]);
  const [homeEntities, setHomeEntities] = useState<HomeEntity[]>([]);
  const [claudeMcpConfig, setClaudeMcpConfig] = useState<Record<string, unknown>>({
    mcpServers: {},
  });

  // Conversation & Dynamic WebUI state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [activeWebUi, setActiveWebUi] = useState<WebUiPayload | null>(null);
  const [webUiHistory, setWebUiHistory] = useState<WebUiPayload[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Audio & Recording refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micChunksRef = useRef<Blob[]>([]);
  const levelRafRef = useRef<number>(0);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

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
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const stopSpeaking = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
      audioElRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    cancelAnimationFrame(levelRafRef.current);
    setAudioLevel(0);
    setActivityState((prev) => (prev === 'speaking' ? 'idle' : prev));
  }, []);

  const speakWithWebSpeechFallback = useCallback(
    (text: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setActivityState('idle');
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      const voices = window.speechSynthesis.getVoices();
      const exactMatch = voices.find(
        (v) => v.lang.toLowerCase() === activePersona.webSpeechLang.toLowerCase()
      );
      const regionPrefix = activePersona.webSpeechLang.split('-')[0].toLowerCase();
      const langMatch =
        exactMatch ||
        voices.find((v) => v.lang.toLowerCase().startsWith(`${regionPrefix}-`)) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(regionPrefix));
      if (langMatch) {
        utterance.voice = langMatch;
      }
      utterance.lang = activePersona.webSpeechLang;
      utterance.pitch = activePersona.webSpeechPitch;
      utterance.rate = activePersona.webSpeechRate;
      setActivityState('speaking');
      setAudioLevel(0.45);
      utterance.onend = () => {
        setAudioLevel(0);
        setActivityState('idle');
      };
      utterance.onerror = () => {
        setAudioLevel(0);
        setActivityState('idle');
      };
      window.speechSynthesis.speak(utterance);
    },
    [activePersona]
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

  const playTtsAudio = useCallback(
    async (opts: {
      text: string;
      voiceId?: string;
      prebuiltVoice?: PrebuiltVoiceName;
      stylePrompt?: string;
    }) => {
      stopSpeaking();
      const targetVoiceId = opts.voiceId || selectedVoiceId;
      const resolvedPrebuilt =
        opts.prebuiltVoice || (useCustomVoice ? customPrebuiltVoice : undefined);
      const resolvedStyle =
        opts.stylePrompt || (useCustomVoice ? customStylePrompt : undefined);

      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: opts.text,
          voiceId: targetVoiceId,
          prebuiltVoice: resolvedPrebuilt,
          stylePrompt: resolvedStyle,
        }),
      });

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        speakWithWebSpeechFallback(opts.text);
        throw new Error(errData.error || 'Gemini TTS unavailable, using browser speech fallback.');
      }

      const data = (await res.json()) as { base64Wav: string; mimeType: string };
      const byteString = atob(data.base64Wav);
      const bytes = new Uint8Array(byteString.length);
      for (let i = 0; i < byteString.length; i++) {
        bytes[i] = byteString.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: data.mimeType || 'audio/wav' });
      const blobUrl = URL.createObjectURL(blob);

      const audio = new Audio(blobUrl);
      audioElRef.current = audio;

      const runningCtx = await ensureRunningAudioContext();
      if (runningCtx) {
        try {
          const source = runningCtx.createMediaElementSource(audio);
          const analyser = runningCtx.createAnalyser();
          analyser.fftSize = 128;
          source.connect(analyser);
          analyser.connect(runningCtx.destination);

          const freqData = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (!audioElRef.current || audioElRef.current.paused) return;
            analyser.getByteFrequencyData(freqData);
            let sum = 0;
            for (let i = 0; i < freqData.length; i++) sum += freqData[i];
            const avg = sum / (freqData.length * 255);
            setAudioLevel(Math.min(1, avg * 2.4));
            levelRafRef.current = requestAnimationFrame(tick);
          };

          audio.onplay = () => {
            setActivityState('speaking');
            levelRafRef.current = requestAnimationFrame(tick);
          };
        } catch {
          audio.onplay = () => {
            setActivityState('speaking');
            setAudioLevel(0.45);
          };
        }
      } else {
        audio.onplay = () => {
          setActivityState('speaking');
          setAudioLevel(0.45);
        };
      }

      audio.onended = () => {
        cancelAnimationFrame(levelRafRef.current);
        URL.revokeObjectURL(blobUrl);
        audioElRef.current = null;
        setAudioLevel(0);
        setActivityState('idle');
      };

      audio.onerror = () => {
        cancelAnimationFrame(levelRafRef.current);
        URL.revokeObjectURL(blobUrl);
        audioElRef.current = null;
        setAudioLevel(0);
        setActivityState('idle');
      };

      await audio.play();
    },
    [
      customPrebuiltVoice,
      customStylePrompt,
      ensureRunningAudioContext,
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
      stopSpeaking();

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
            history: messages.slice(-10).map((m) => ({ role: m.role, text: m.text })),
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
        }

        if (autoSpeak && assistantMsg.text) {
          try {
            await playTtsAudio({ text: assistantMsg.text });
          } catch {
            // Fallback already handled inside playTtsAudio
          }
        } else {
          setActivityState('idle');
        }
      } catch (err) {
        setActivityState('idle');
        setErrorBanner(err instanceof Error ? err.message : 'Request failed.');
      }
    },
    [
      autoSpeak,
      customPrebuiltVoice,
      customStylePrompt,
      messages,
      playTtsAudio,
      preferredMode,
      selectedVoiceId,
      stopSpeaking,
      useCustomVoice,
    ]
  );

  const stopRecordingAndTranscribe = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    cancelAnimationFrame(levelRafRef.current);
    setAudioLevel(0);
  }, []);

  const toggleListening = useCallback(async () => {
    if (activityState === 'listening') {
      stopRecordingAndTranscribe();
      return;
    }

    setErrorBanner(null);
    stopSpeaking();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = audioCtxRef.current || new AudioCtx();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const updateMicLevel = () => {
        if (!micStreamRef.current) return;
        analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
        setAudioLevel(Math.min(1, (sum / (dataArray.length * 255)) * 2.8));
        levelRafRef.current = requestAnimationFrame(updateMicLevel);
      };

      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;
      micChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          micChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        setActivityState('thinking');
        const audioBlob = new Blob(micChunksRef.current, { type: mimeType });
        if (audioBlob.size < 250) {
          setActivityState('idle');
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
          if (data.transcript && data.transcript.trim()) {
            await sendPrompt(data.transcript.trim());
          } else {
            setActivityState('idle');
          }
        } catch (err) {
          setActivityState('idle');
          setErrorBanner(
            err instanceof Error ? err.message : 'Unable to transcribe microphone recording.'
          );
        }
      };

      recorder.start();
      setActivityState('listening');
      levelRafRef.current = requestAnimationFrame(updateMicLevel);
    } catch (err) {
      setActivityState('idle');
      setErrorBanner(
        err instanceof Error
          ? err.message
          : 'Microphone access denied. You can also type commands below.'
      );
    }
  }, [activityState, sendPrompt, stopRecordingAndTranscribe, stopSpeaking]);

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

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void ensureRunningAudioContext();
    void sendPrompt(inputText);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0F17] text-slate-100">
      {/* Three-Zone Top Bar Contract */}
      <header className="border-b border-slate-800/90 bg-[#0B0F17]/95 backdrop-blur-sm sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-6 py-3.5 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Title */}
          <a
            href="#console"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('console');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            Jarvis Command
          </a>

          {/* Zone 2: Clean Single-Line Nav Links */}
          <nav className="flex items-center gap-6 text-sm font-medium overflow-x-auto">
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
                    ? 'border-sky-400 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => {
                setActiveTab('console');
                void toggleListening();
              }}
              className={`px-4 py-2 text-xs font-medium rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
                activityState === 'listening'
                  ? 'bg-red-500 text-white hover:bg-red-400'
                  : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
              }`}
            >
              {activityState === 'listening' ? (
                <>
                  <MicOff className="w-3.5 h-3.5" />
                  <span>Stop Voice</span>
                </>
              ) : (
                <>
                  <Mic className="w-3.5 h-3.5" />
                  <span>Start Voice</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-6">
        {errorBanner && (
          <div className="mb-4 px-4 py-2.5 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-200 flex items-center justify-between gap-4">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="text-red-300 hover:text-white font-medium whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'console' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch min-h-[calc(100vh-128px)]">
            {/* Left Voice + Conversation + Tool Trace Column */}
            <section className="lg:col-span-5 flex flex-col bg-[#0F1521] border border-slate-800/80 rounded-xl overflow-hidden">
              <div className="px-5 pt-4 pb-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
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
                    className="px-2.5 py-1.5 text-xs rounded-md border border-slate-700 bg-slate-900 text-slate-200 focus:outline-none focus:border-sky-500 max-w-[220px]"
                  >
                    {VOICE_PERSONAS.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                    {customStylePrompt && <option value="custom">Custom Persona</option>}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (autoSpeak) stopSpeaking();
                    setAutoSpeak((s) => !s);
                  }}
                  className="px-2.5 py-1.5 text-xs rounded-md border border-slate-700 bg-slate-900 text-slate-300 hover:border-sky-500/60 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {autoSpeak ? (
                    <Volume2 className="w-3.5 h-3.5 text-sky-400" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5 text-slate-500" />
                  )}
                  <span>{autoSpeak ? 'Voice On' : 'Muted'}</span>
                </button>
              </div>

              <div className="border-b border-slate-800/80 bg-[#0C111B]">
                <AcousticCore
                  state={activityState}
                  audioLevel={audioLevel}
                  voiceLabel={activeVoiceLabel}
                  onToggleListening={() => void toggleListening()}
                  onStopSpeaking={stopSpeaking}
                />
              </div>

              {/* Conversation & MCP Tool Execution Feed */}
              <div className="flex-1 overflow-y-auto p-5 space-y-4 max-h-[380px] lg:max-h-none">
                {messages.length === 0 ? (
                  <div className="text-xs text-slate-400 space-y-2 py-4">
                    <p className="text-slate-300 font-medium">
                      Ready for voice or text directives.
                    </p>
                    <p className="leading-relaxed">
                      Click the acoustic ring above to speak, or ask me to control Home Assistant devices, inspect project files via Claude Code MCP tools, or summon a dashboard or map.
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
                        className={`inline-block rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                          msg.role === 'user'
                            ? 'bg-sky-500/15 border border-sky-500/30 text-slate-100 text-left'
                            : 'bg-slate-900/90 border border-slate-800 text-slate-200'
                        }`}
                      >
                        <p className="whitespace-pre-wrap">{msg.text}</p>
                        {msg.role === 'assistant' && (
                          <div className="mt-2 pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-400">
                            <span>{msg.engineUsed || 'Agent'}</span>
                            <div className="flex items-center gap-3">
                              {msg.webUi && (
                                <button
                                  type="button"
                                  onClick={() => setActiveWebUi(msg.webUi!)}
                                  className="text-sky-300 hover:text-sky-200 flex items-center gap-0.5 font-medium"
                                >
                                  <span>Show WebUI</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void playTtsAudio({ text: msg.text })}
                                className="text-slate-300 hover:text-sky-300 font-medium"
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
                              className="text-[11px] font-mono text-slate-400 flex items-center justify-between px-3 py-1.5 rounded-md bg-slate-950/60 border border-slate-800/70"
                            >
                              <span className="truncate">
                                {tc.toolName} · {tc.serverId}
                              </span>
                              <span className="tabular-nums text-slate-500 shrink-0 ml-2">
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
                className="p-4 border-t border-slate-800/80 bg-[#0C111B] flex items-center gap-2"
              >
                <button
                  type="button"
                  onClick={() => void toggleListening()}
                  aria-label={activityState === 'listening' ? 'Stop microphone' : 'Start microphone'}
                  className={`p-2.5 rounded-lg border transition-colors shrink-0 ${
                    activityState === 'listening'
                      ? 'border-red-500/60 bg-red-500/15 text-red-300'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-sky-500/60'
                  }`}
                >
                  {activityState === 'listening' ? (
                    <MicOff className="w-4 h-4" />
                  ) : (
                    <Mic className="w-4 h-4" />
                  )}
                </button>

                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="Ask Jarvis to control devices, inspect code, or open a map..."
                  className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-slate-700 bg-slate-900 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />

                <button
                  type="submit"
                  disabled={!inputText.trim() || activityState === 'thinking'}
                  aria-label="Send command"
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-40 transition-colors flex items-center gap-1.5 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send</span>
                </button>
              </form>
            </section>

            {/* Right Generative WebUI Stage */}
            <section className="lg:col-span-7 flex flex-col gap-3">
              {webUiHistory.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {webUiHistory.map((item, idx) => (
                    <button
                      key={`${item.title}-${idx}`}
                      type="button"
                      onClick={() => setActiveWebUi(item)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                        activeWebUi === item
                          ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                          : 'border-slate-800 bg-[#0F1521] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {item.title}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex-1 min-h-[540px]">
                <DynamicWebUiStage
                  webUi={activeWebUi}
                  homeEntities={homeEntities}
                  onControlHomeEntity={handleControlHomeEntity}
                  onActivateScene={handleActivateScene}
                  onSendPrompt={(p) => void sendPrompt(p)}
                />
              </div>
            </section>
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
              void refreshStatus(mode);
            }}
          />
        )}
      </main>
    </div>
  );
}
