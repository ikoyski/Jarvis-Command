import { Info, LogOut, Mic, MicOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AssistantActivityState } from './components/AcousticCore.tsx';
import { AboutDialog } from './components/AboutDialog.tsx';
import { ConsoleWorkspace } from './components/ConsoleWorkspace.tsx';
import { EngineConfigView } from './components/EngineConfigView.tsx';
import { LcarsFrame } from './components/LcarsChrome.tsx';
import { StarkHudFrame } from './components/StarkHudChrome.tsx';
import { StandardTelemetryFrame } from './components/StandardTelemetryChrome.tsx';
import { AnimatedTelemetryFrame } from './components/AnimatedTelemetryChrome.tsx';
import { StarcraftFactionFrame } from './components/StarcraftFactionChrome.tsx';
import { McpHubView } from './components/McpHubView.tsx';
import { ThemeBackdrop } from './components/ThemeBackdrop.tsx';
import { VoiceStudioView } from './components/VoiceStudioView.tsx';
import {
  DEFAULT_THEME_ID,
  THEME_OPTIONS,
  isDarkTheme,
  type ThemeId,
} from './config/themes.ts';
import { VOICE_PERSONAS } from './config/voices.ts';
import { persistSelectedVoiceId, readSelectedVoiceId } from './config/voicePreferences.ts';
import { DEFAULT_WAKE_PHRASE_SETTINGS, normalizeWakePhraseSettings } from './config/wakePhrase.ts';
import type { WakePhraseSettings } from './config/wakePhrase.ts';
import { useVoiceEngine } from './hooks/useVoiceEngine.ts';
import {
  DEFAULT_AUTO_AI_PROVIDER_ORDER,
  DEFAULT_TTS_ROUTER_SETTINGS,
  normalizeAiProviderOrder,
  migrateLegacyOllamaPreferences,
  normalizeTtsProviderOrder,
  type AutoAiProviderId,
  type TtsRouterSettings,
} from './types/providers.ts';
import { deriveSystemTelemetry } from './types/telemetry.ts';
import { HOME_WEBUI_TAB, addOrUpdateWebUiTab, closeWebUiTab, getWebUiTabId, type WebUiTab } from './webui/tabs.ts';
import { ALL_CALENDARS_ID, attachCalendarIdToEvents, parseGoogleWorkspaceDashboard, type GoogleWorkspaceDashboardService } from './webui/googleWorkspace.ts';
import type { DirectDashboardId } from './webui/registry.ts';
import type { SentinelUiEvent } from './types/sentinel.ts';
import type {
  AgentEngineStatus,
  BrowserAction,
  ChatMessage,
  EngineMode,
  HomeEntity,
  McpServerSummary,
  PrebuiltVoiceName,
  ToolExecutionLog,
  WebUiPayload,
} from './types/assistant.ts';

type NavTab = 'console' | 'voices' | 'mcp' | 'engine';
type WebUiLayoutMode = 'hidden' | 'split' | 'wide';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === 'mcp'
      ? 'mcp'
      : 'console'
  );
  const [activityState, setActivityState] = useState<AssistantActivityState>('idle');

  // Voice settings
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>(() => {
    try {
      return readSelectedVoiceId(window.localStorage);
    } catch {
      return readSelectedVoiceId();
    }
  });
  const [useCustomVoice, setUseCustomVoice] = useState(false);
  const [customPrebuiltVoice, setCustomPrebuiltVoice] = useState<PrebuiltVoiceName>('Charon');
  const [customStylePrompt, setCustomStylePrompt] = useState('');
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [audioAlertsEnabled, setAudioAlertsEnabled] = useState(() => {
    try { return window.localStorage.getItem('jarvis-audio-alerts-enabled') === 'true'; }
    catch { return false; }
  });
  const [audioAlertsReady, setAudioAlertsReady] = useState(false);
  const [wakePhraseSettings, setWakePhraseSettings] = useState<WakePhraseSettings>(() => {
    if (typeof window === 'undefined') return DEFAULT_WAKE_PHRASE_SETTINGS;
    try {
      return normalizeWakePhraseSettings(
        JSON.parse(window.localStorage.getItem('jarvis-wake-phrase') || 'null')
      );
    } catch {
      return DEFAULT_WAKE_PHRASE_SETTINGS;
    }
  });
  const [ttsSettings, setTtsSettings] = useState<TtsRouterSettings>(() => {
    if (typeof window === 'undefined') return DEFAULT_TTS_ROUTER_SETTINGS;
    try { const saved = JSON.parse(window.localStorage.getItem('jarvis-tts-router') || 'null') as Partial<TtsRouterSettings> | null;
      return { mode: saved?.mode === 'elevenlabs' || saved?.mode === 'gemini' ? saved.mode : 'auto', priority: normalizeTtsProviderOrder(saved?.priority), elevenLabsVoiceId: typeof saved?.elevenLabsVoiceId === 'string' ? saved.elevenLabsVoiceId : '' };
    } catch { return DEFAULT_TTS_ROUTER_SETTINGS; }
  });
  const [autoProviderOrder, setAutoProviderOrder] = useState<AutoAiProviderId[]>(() => {
    if (typeof window === 'undefined') return DEFAULT_AUTO_AI_PROVIDER_ORDER;
    try {
      migrateLegacyOllamaPreferences(window.localStorage);
      return normalizeAiProviderOrder(JSON.parse(window.localStorage.getItem('jarvis-ai-provider-order') || 'null'));
    } catch { return DEFAULT_AUTO_AI_PROVIDER_ORDER; }
  });
  const [manualOllamaWorkerId, setManualOllamaWorkerId] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try { return window.localStorage.getItem('jarvis-manual-ollama-worker-id') || ''; }
    catch { return ''; }
  });

  // Engine & MCP state
  const [preferredMode, setPreferredMode] = useState<EngineMode>(() => {
    if (typeof window === 'undefined') return 'auto';
    try {
      const saved = window.localStorage.getItem('jarvis-engine-mode');
      const supportedModes: EngineMode[] = [
        'auto',
        'claude-code-cli',
        'ollama',
        'openrouter-claude',
        'anthropic-api',
        'gemini-mcp',
      ];
      return supportedModes.includes(saved as EngineMode) ? (saved as EngineMode) : 'auto';
    } catch {
      return 'auto';
    }
  });
  const [engineStatus, setEngineStatus] = useState<AgentEngineStatus | null>(null);
  const [lastRuntime, setLastRuntime] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try { return window.localStorage.getItem('jarvis-last-engine-used'); }
    catch { return null; }
  });
  const [servers, setServers] = useState<McpServerSummary[]>([]);
  const [recentLogs, setRecentLogs] = useState<ToolExecutionLog[]>([]);
  const [homeEntities, setHomeEntities] = useState<HomeEntity[]>([]);
  const [claudeMcpConfig, setClaudeMcpConfig] = useState<Record<string, unknown>>({
    mcpServers: {},
  });

  // Conversation, Theme, & Dynamic WebUI state (collapsed by default)
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [webUiTabs, setWebUiTabs] = useState<WebUiTab[]>([HOME_WEBUI_TAB]);
  const [activeWebUiTabId, setActiveWebUiTabId] = useState(HOME_WEBUI_TAB.id);
  const [unreadWebUiTabIds, setUnreadWebUiTabIds] = useState<string[]>([]);
  const activeWebUiTab = webUiTabs.find((tab) => tab.id === activeWebUiTabId) || HOME_WEBUI_TAB;
  const activeWebUi = activeWebUiTab.payload;
  const [webUiLayout, setWebUiLayout] = useState<WebUiLayoutMode>(() => {
    if (typeof window === 'undefined') return 'hidden';
    try {
      const saved = window.localStorage.getItem('jarvis-webui-layout');
      return saved === 'split' || saved === 'wide' || saved === 'hidden' ? saved : 'hidden';
    } catch {
      return 'hidden';
    }
  });
  const [isWideJarvisExpanded, setIsWideJarvisExpanded] = useState(false);
  const isWebUiOpen = webUiLayout !== 'hidden';
  const [theme, setTheme] = useState<ThemeId>(() => {
    if (typeof window === 'undefined') return DEFAULT_THEME_ID;
    const saved = window.localStorage.getItem('jarvis-theme') as ThemeId | null;
    return THEME_OPTIONS.some((t) => t.id === saved) && saved ? saved : DEFAULT_THEME_ID;
  });
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [appAuthEnabled, setAppAuthEnabled] = useState(false);
  const [isAboutOpen, setIsAboutOpen] = useState(false);

  const messagesRef = useRef<ChatMessage[]>(messages);
  const sendPromptRef = useRef<(prompt: string) => Promise<void>>(async () => {});
  const activeWebUiTabIdRef = useRef(activeWebUiTabId);
  activeWebUiTabIdRef.current = activeWebUiTabId;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    void fetch('/api/auth/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) setAppAuthEnabled(Boolean(data.enabled));
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const oauthError = params.get('oauth_error');
    const oauthConnected = params.get('oauth_connected');
    if (oauthError) setErrorBanner(oauthError);
    if (oauthError || oauthConnected || params.has('tab')) {
      params.delete('oauth_error');
      params.delete('oauth_connected');
      params.delete('tab');
      const remaining = params.toString();
      const nextUrl = window.location.pathname + (remaining ? `?${remaining}` : '') + window.location.hash;
      window.history.replaceState({}, '', nextUrl);
    }
  }, []);

  useEffect(() => {
    try { window.localStorage.setItem('jarvis-tts-router', JSON.stringify(ttsSettings)); } catch { /* keep settings in memory */ }
  }, [ttsSettings]);
  useEffect(() => {
    try { persistSelectedVoiceId(window.localStorage, selectedVoiceId); } catch { /* keep settings in memory */ }
  }, [selectedVoiceId]);
  useEffect(() => {
    try { window.localStorage.setItem('jarvis-wake-phrase', JSON.stringify(wakePhraseSettings)); } catch { /* keep settings in memory */ }
  }, [wakePhraseSettings]);
  useEffect(() => {
    try { window.localStorage.setItem('jarvis-ai-provider-order', JSON.stringify(autoProviderOrder)); } catch { /* keep priority in memory */ }
  }, [autoProviderOrder]);
  useEffect(() => {
    try { window.localStorage.setItem('jarvis-manual-ollama-worker-id', manualOllamaWorkerId); }
    catch { /* keep manual worker selection in memory */ }
  }, [manualOllamaWorkerId]);
  useEffect(() => {
    try { window.localStorage.setItem('jarvis-webui-layout', webUiLayout); } catch { /* keep the layout in memory */ }
  }, [webUiLayout]);

  const voice = useVoiceEngine({
    ttsSettings,
    wakePhraseSettings,
    selectedVoiceId,
    useCustomVoice,
    customPrebuiltVoice,
    customStylePrompt,
    activityState,
    setActivityState,
    onTranscriptReady: (transcript) => sendPromptRef.current(transcript),
    onError: (msg) => setErrorBanner(msg),
  });

  const voiceRef = useRef(voice);
  const audioAlertsEnabledRef = useRef(audioAlertsEnabled);
  const sentinelSpeechQueueRef = useRef<Promise<void>>(Promise.resolve());
  const processedSchedulerNotificationIdsRef = useRef(new Set<string>());

  useEffect(() => { voiceRef.current = voice; }, [voice]);
  useEffect(() => {
    audioAlertsEnabledRef.current = audioAlertsEnabled;
    try { window.localStorage.setItem('jarvis-audio-alerts-enabled', String(audioAlertsEnabled)); }
    catch { /* Keep the preference in memory when storage is unavailable. */ }
  }, [audioAlertsEnabled]);

  const toggleAudioAlerts = useCallback(async () => {
    if (audioAlertsEnabled && audioAlertsReady) {
      audioAlertsEnabledRef.current = false;
      setAudioAlertsEnabled(false);
      setAudioAlertsReady(false);
      setErrorBanner(null);
      return;
    }

    setErrorBanner(null);
    const confirmationText = 'Jarvis audio alerts are now enabled.';

    // Start device speech synchronously in the tap handler. iPadOS may block
    // SpeechSynthesis when it is first invoked only after an async TTS request.
    const contextUnlockPromise = voice.unlockAudioOutput({ forceRefresh: true });
    const deviceSpeechPromise = voice.speakWithDeviceSpeech(confirmationText)
      .then(() => ({ error: null as string | null }))
      .catch((error) => ({
        error: error instanceof Error ? error.message : 'Unknown browser speech error.',
      }));

    const context = await contextUnlockPromise;
    audioAlertsEnabledRef.current = true;
    setAudioAlertsEnabled(true);

    if (!context) {
      setAudioAlertsReady(false);
      const speechResult = await deviceSpeechPromise;
      setErrorBanner(
        speechResult.error
          ? `The browser audio output did not start, and device speech failed: ${speechResult.error}`
          : 'The browser audio context did not start. Keep Jarvis in the foreground and tap Resume Alerts to retry.'
      );
      return;
    }

    setAudioAlertsReady(true);
    const speechResult = await deviceSpeechPromise;
    if (speechResult.error) {
      // Retain the configured provider as a secondary confirmation path on
      // browsers without a working native speech engine.
      try {
        await voice.playTtsAudio({ text: confirmationText });
      } catch (error) {
        setAudioAlertsReady(false);
        const detail = error instanceof Error ? error.message : speechResult.error;
        setErrorBanner(`Audio Alerts test failed: ${detail}`);
      }
    }
  }, [
    audioAlertsEnabled,
    audioAlertsReady,
    voice.unlockAudioOutput,
    voice.speakWithDeviceSpeech,
    voice.playTtsAudio,
  ]);

  const enqueueAudioAlert = useCallback((text: string) => {
    if (!audioAlertsEnabledRef.current || !text.trim()) return;
    sentinelSpeechQueueRef.current = sentinelSpeechQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        if (!audioAlertsEnabledRef.current) return;
        try {
          await voiceRef.current.playTtsAudio({ text });
          setAudioAlertsReady(true);
        } catch (error) {
          setAudioAlertsReady(false);
          const detail = error instanceof Error ? error.message : 'Unknown playback error.';
          setErrorBanner(`Audio alert playback failed: ${detail} Tap Resume Alerts to retry.`);
        }
      });
  }, []);

  const activePersona =
    VOICE_PERSONAS.find((v) => v.id === selectedVoiceId) || VOICE_PERSONAS[0];
  const activeVoiceLabel = useCustomVoice
    ? `Custom (${customPrebuiltVoice})`
    : activePersona.name;

  const refreshStatus = useCallback(
    async (modeOverride?: EngineMode) => {
      try {
        const mode = modeOverride ?? preferredMode;
        const res = await fetch(`/api/status?mode=${encodeURIComponent(mode)}&providers=${encodeURIComponent(autoProviderOrder.join(','))}&ollamaWorkerId=${encodeURIComponent(manualOllamaWorkerId)}`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          engine: AgentEngineStatus;
          servers: McpServerSummary[];
          recentLogs: ToolExecutionLog[];
          homeEntities: HomeEntity[];
          claudeMcpConfig: Record<string, unknown>;
        };
        setEngineStatus(data.engine);
        setManualOllamaWorkerId((current) => {
          if (current && data.engine.ollamaWorkers.some((worker) => worker.id === current)) return current;
          const firstEligible = data.engine.ollamaWorkers.find((worker) =>
            worker.configured
              && (data.engine.internetConnectivity !== 'offline' || worker.kind === 'local')
          );
          return firstEligible?.id || '';
        });
        setAutoProviderOrder((current) => {
          const next = normalizeAiProviderOrder(
            current,
            data.engine.ollamaWorkers.map((worker) => worker.id)
          );
          return next.length === current.length && next.every((item, index) => item === current[index])
            ? current
            : next;
        });
        setServers(data.servers);
        setRecentLogs(data.recentLogs);
        setHomeEntities(data.homeEntities);
        setClaudeMcpConfig(data.claudeMcpConfig);
      } catch {
        // ignore transient network check on initial boot
      }
    },
    [autoProviderOrder, preferredMode, manualOllamaWorkerId]
  );

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    const handleEvent = (event: SentinelUiEvent) => {
      if (!event || typeof event.text !== 'string' || !event.text.trim()) return;
      if (event.type === 'scheduler') {
        if (!event.id || processedSchedulerNotificationIdsRef.current.has(event.id)) return;
        processedSchedulerNotificationIdsRef.current.add(event.id);
        if (processedSchedulerNotificationIdsRef.current.size > 500) {
          const oldest = processedSchedulerNotificationIdsRef.current.values().next().value;
          if (oldest) processedSchedulerNotificationIdsRef.current.delete(oldest);
        }
        void fetch(`/api/scheduler/notifications/${encodeURIComponent(event.id)}/ack`, {
          method: 'POST',
        }).catch(() => undefined);
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification(event.title || 'Jarvis Scheduler', { body: event.text });
          } catch {
            // The in-app message and voice announcement remain available.
          }
        }
      }

      // Keep diagnosed incident findings in the dedicated report view. The chat
      // and shared audio alert should only announce that the report is ready.
      const notificationText = event.type === 'incident'
        && event.status === 'diagnosed'
        && event.report
        ? 'The Sentinel report is ready for your review.'
        : event.text;

      const assistantMessage: ChatMessage = {
        id: event.id || `sentinel-${Date.now()}`,
        role: 'assistant',
        text: notificationText,
        timestamp: event.timestamp || new Date().toISOString(),
        engineUsed: event.engineUsed || (
          event.type === 'scheduler' ? 'Jarvis Scheduler'
            : event.type === 'production' ? 'SavageEditor'
              : 'Jarvis Sentinel'
        ),
        toolCalls: [],
      };
      setMessages((previous) => [...previous, assistantMessage]);

      if (event.type === 'incident' && event.status === 'diagnosed' && event.report) {
        const reportPayload: WebUiPayload = {
          kind: 'incident_report',
          title: event.report.title,
          subtitle: event.report.subtitle,
          report: event.report,
        };
        const reportTabId = getWebUiTabId(reportPayload);
        setWebUiTabs((previous) => addOrUpdateWebUiTab(previous, reportPayload));
        if (activeTabRef.current !== 'console' || activeWebUiTabIdRef.current !== reportTabId) {
          setUnreadWebUiTabIds((previous) =>
            previous.includes(reportTabId) ? previous : [...previous, reportTabId]
          );
        }
        setWebUiLayout((current) => current === 'hidden' ? 'split' : current);
      }

      if (event.type === 'connectivity') {
        setEngineStatus((previous) => previous
          ? { ...previous, internetConnectivity: event.status === 'offline' ? 'offline' : 'online' }
          : previous);
        void refreshStatus();
      }

      enqueueAudioAlert(notificationText);
    };

    const stream = typeof EventSource === 'undefined'
      ? null
      : new EventSource('/api/sentinel/events');
    if (stream) {
      stream.onmessage = (message) => {
        try {
          handleEvent(JSON.parse(message.data) as SentinelUiEvent);
        } catch {
          // Ignore malformed events; the stream reconnects independently.
        }
      };
    }

    // Open the event stream before reading the durable queue to avoid a gap
    // where a newly due notification could be published between the two.
    void fetch('/api/scheduler/notifications')
      .then((response) => response.ok ? response.json() : null)
      .then((data: { notifications?: SentinelUiEvent[] } | null) => {
        if (Array.isArray(data?.notifications)) {
          data.notifications.forEach(handleEvent);
        }
      })
      .catch(() => undefined);

    return () => stream?.close();
  }, [refreshStatus, enqueueAudioAlert]);

  useEffect(() => {
    if (activeWebUi?.kind !== 'home_dashboard' || typeof EventSource === 'undefined') return;

    const stream = new EventSource('/api/home-assistant/events');
    stream.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as { homeEntities?: HomeEntity[] };
        if (Array.isArray(data.homeEntities)) setHomeEntities(data.homeEntities);
      } catch {
        // Ignore malformed or partial event payloads and keep the last confirmed state.
      }
    };

    return () => stream.close();
  }, [activeWebUi?.kind]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.classList.toggle('dark', isDarkTheme(theme));
    try {
      window.localStorage.setItem('jarvis-theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const sendPrompt = useCallback(
    async (rawPrompt: string) => {
      const prompt = rawPrompt.trim();
      if (!prompt) return;

      setErrorBanner(null);
      voice.abortActiveRecording();
      voice.stopSpeaking();
      void voice.ensureRunningAudioContext();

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
            autoProviderOrder,
            ollamaWorkerId: manualOllamaWorkerId,
          }),
        });

        const data = (await res.json()) as {
          text?: string;
          engineUsed?: string;
          toolCalls?: ToolExecutionLog[];
          webUi?: WebUiPayload;
          browserActions?: BrowserAction[];
          homeEntities?: HomeEntity[];
          recentLogs?: ToolExecutionLog[];
          error?: string;
        };

        if (!res.ok) {
          throw new Error(data.error || 'Assistant request failed.');
        }

        if (typeof data.engineUsed === 'string' && data.engineUsed.trim()) {
          setLastRuntime(data.engineUsed);
          try { window.localStorage.setItem('jarvis-last-engine-used', data.engineUsed); }
          catch { /* Keep the in-memory runtime label when storage is unavailable. */ }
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
          setWebUiTabs((previous) => addOrUpdateWebUiTab(previous, data.webUi!));
          setActiveWebUiTabId(getWebUiTabId(data.webUi));
          setWebUiLayout((current) => current === 'hidden' ? 'split' : current);
        }

        const blockedBrowserActions: BrowserAction[] = [];
        const browserOutcomeMessages: string[] = [];
        for (const action of data.browserActions || []) {
          if (action.action === 'show_webui') {
            setWebUiLayout((current) => current === 'hidden' ? 'split' : current);
          } else if (action.action === 'hide_webui') {
            setWebUiLayout('hidden');
          } else if (action.action === 'toggle_webui') {
            setWebUiLayout((current) => current === 'hidden' ? 'split' : 'hidden');
          } else if (action.action === 'set_webui_layout' && action.layout) {
            setWebUiLayout(action.layout);
            setIsWideJarvisExpanded(false);
          } else if (action.action === 'open_url' && action.url) {
            try {
              const parsed = new URL(action.url);
              if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
              const opened = window.open(parsed.toString(), '_blank');
              const destination = action.label || parsed.hostname;
              if (opened) {
                opened.opener = null;
                browserOutcomeMessages.push(`Opened ${destination} in a new browser tab.`);
              } else {
                blockedBrowserActions.push({ ...action, url: parsed.toString() });
                browserOutcomeMessages.push(`Your browser blocked opening ${destination} automatically. Use the link below to open it.`);
              }
            } catch {
              setErrorBanner('Jarvis could not open that browser URL because it was invalid.');
              browserOutcomeMessages.push('Jarvis could not open the requested website because its URL was invalid.');
            }
          }
        }

        // The server can only queue a browser action; only this client knows whether
        // window.open actually succeeded. Replace optimistic assistant wording when
        // a popup is blocked so the chat and spoken response report the real outcome.
        if (browserOutcomeMessages.length > 0 && (blockedBrowserActions.length > 0 || assistantMsg.engineUsed === 'Browser Control')) {
          assistantMsg.text = browserOutcomeMessages.join(' ');
          setMessages((prev) => prev.map((message) =>
            message.id === assistantMsg.id
              ? { ...message, text: assistantMsg.text, ...(blockedBrowserActions.length > 0 ? { browserFallbacks: blockedBrowserActions } : {}) }
              : message
          ));
        }

        if (autoSpeak && assistantMsg.text) {
          try {
            await voice.playTtsAudio({ text: assistantMsg.text });
          } catch {
            // Browser speech fallback & continuous loop continuation handled inside voice hook
          }
        } else {
          voice.handlePlaybackCompleted();
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Request failed.');
        if (voice.isContinuousActive()) {
          voice.scheduleNextContinuousTurn(400);
        } else {
          setActivityState('idle');
        }
      }
    },
    [
      autoSpeak,
      customPrebuiltVoice,
      customStylePrompt,
      preferredMode,
      selectedVoiceId,
      useCustomVoice,
      voice,
    ]
  );

  useEffect(() => {
    sendPromptRef.current = sendPrompt;
  }, [sendPrompt]);

  const handleCallMcpTool = async (toolName: string, args: Record<string, unknown>) => {
    const res = await fetch('/api/mcp/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toolName, args }),
    });
    const data = (await res.json()) as {
      parsedJson?: unknown;
      log?: ToolExecutionLog;
      homeEntities?: HomeEntity[];
      recentLogs?: ToolExecutionLog[];
      error?: string;
    };
    if (data.homeEntities) setHomeEntities(data.homeEntities);
    if (data.recentLogs) setRecentLogs(data.recentLogs);
    if (!res.ok) throw new Error(data.error || 'MCP call failed');

    if (data.log?.pendingApproval) {
      const approval = data.log;
      setMessages((previous) => [...previous, {
        id: 'msg-' + Date.now() + '-workspace-approval-' + approval.pendingApproval!.id,
        role: 'assistant',
        text: 'Google Workspace needs your approval. Review the approval card in the Jarvis chat before continuing.',
        timestamp: new Date().toISOString(),
        toolCalls: [approval],
      }]);
      return data.parsedJson || { approvalRequired: true };
    }

    if (data.log?.status === 'error') {
      const result = data.log.result && typeof data.log.result === 'object'
        ? data.log.result as Record<string, unknown>
        : {};
      throw new Error(typeof result.error === 'string' ? result.error : 'The connected MCP tool returned an error.');
    }
    return data.parsedJson;
  };

  const handleCallGoogleWorkspaceTool = async (
    serviceId: GoogleWorkspaceDashboardService,
    upstreamToolName: string,
    args: Record<string, unknown>
  ): Promise<unknown> => {
    const hostByService: Record<GoogleWorkspaceDashboardService, string> = {
      calendar: 'calendarmcp.googleapis.com',
      gmail: 'gmailmcp.googleapis.com',
      drive: 'drivemcp.googleapis.com',
    };
    const safeToolName = upstreamToolName.replace(/[^a-zA-Z0-9_-]/g, '_');
    const prefix = 'gws_' + serviceId + '_' + safeToolName + '_';
    const findTool = (availableServers: McpServerSummary[]) => {
      const server = availableServers.find((candidate) =>
        candidate.status === 'connected' && candidate.url?.includes(hostByService[serviceId])
      );
      return server?.tools?.find((tool) => tool.name.startsWith(prefix));
    };

    let tool = findTool(servers);
    if (!tool) {
      const response = await fetch('/api/mcp/servers');
      const data = (await response.json()) as { servers?: McpServerSummary[]; error?: string };
      if (!response.ok) throw new Error(data.error || 'Unable to load connected Google Workspace tools.');
      const availableServers = Array.isArray(data.servers) ? data.servers : [];
      setServers(availableServers);
      tool = findTool(availableServers);
    }

    if (!tool) {
      throw new Error('The Google ' + serviceId + ' MCP tool "' + upstreamToolName + '" is not available. Check that this Workspace service is connected in MCP Hub.');
    }
    return handleCallMcpTool(tool.name, args);
  };

  const handleRespondMcpApproval = async (
    messageId: string,
    approvalId: string,
    choiceValue: string | null
  ) => {
    const res = await fetch('/api/mcp/elicitation/respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        approvalId,
        ...(choiceValue === null ? { cancel: true } : { choiceValue }),
      }),
    });
    const data = (await res.json()) as {
      status?: 'completed' | 'denied' | 'cancelled' | 'pending' | 'error';
      result?: unknown;
      pendingApproval?: ToolExecutionLog['pendingApproval'];
      recentLogs?: ToolExecutionLog[];
      error?: string;
    };
    if (!res.ok) throw new Error(data.error || 'Google Workspace approval failed.');
    if (data.recentLogs) setRecentLogs(data.recentLogs);

    const resultText = data.result === undefined
      ? undefined
      : typeof data.result === 'string'
        ? data.result
        : JSON.stringify(data.result, null, 2);
    setMessages((previous) => previous.map((message) => {
      if (message.id !== messageId) return message;
      let sourceTool: ToolExecutionLog | undefined;
      const updatedTools: ToolExecutionLog[] = message.toolCalls.map((tool) => {
        if (tool.pendingApproval?.id !== approvalId) return tool;
        sourceTool = tool;
        const nextStatus: NonNullable<ToolExecutionLog['pendingApproval']>['status'] = data.status === 'completed'
          ? 'completed'
          : data.status === 'denied'
            ? 'denied'
            : data.status === 'cancelled'
              ? 'cancelled'
              : data.status === 'error'
                ? 'error'
                : 'continued';
        return {
          ...tool,
          status: data.status === 'completed' || data.status === 'pending' ? 'ok' : 'error',
          result: data.result ?? tool.result,
          pendingApproval: {
            ...tool.pendingApproval,
            status: nextStatus,
            ...(resultText ? { resultText } : {}),
          },
        };
      });

      if (data.status === 'pending' && data.pendingApproval && sourceTool) {
        const followUpApprovalLog: ToolExecutionLog = {
          id: `approval-${data.pendingApproval.id}`,
          serverId: sourceTool.serverId,
          toolName: sourceTool.toolName,
          args: sourceTool.args,
          result: { approvalRequired: true, message: 'Waiting for another user approval.' },
          durationMs: 0,
          status: 'pending',
          timestamp: new Date().toISOString(),
          pendingApproval: data.pendingApproval,
        };
        updatedTools.push(followUpApprovalLog);
      }
      return { ...message, toolCalls: updatedTools };
    }));
  };

  const handleControlHomeEntity = async (
    entityId: string,
    action: 'turn_on' | 'turn_off' | 'toggle' | 'set_temperature' | 'lock' | 'unlock',
    extras?: { brightness?: number; targetTemperature?: number }
  ) => {
    return await handleCallMcpTool('ha_control_device', {
      entityId,
      action,
      ...extras,
    });
  };

  const handleConfirmHomeEntityControl = async (confirmationId: string, confirmationCode: string) => {
    return await handleCallMcpTool('ha_confirm_device_control', { confirmationId, confirmationCode });
  };

  const handleActivateScene = async (scene: string) => {
    await handleCallMcpTool('ha_activate_scene', { scene });
  };

  const handleSelectWebUi = (payload: WebUiPayload, openStage = false) => {
    const tabId = getWebUiTabId(payload);
    setWebUiTabs((previous) => addOrUpdateWebUiTab(previous, payload));
    setActiveWebUiTabId(tabId);
    setUnreadWebUiTabIds((previous) => previous.filter((id) => id !== tabId));
    if (openStage) setWebUiLayout((current) => current === 'hidden' ? 'split' : current);
  };

  const handleSelectWebUiTab = (tabId: string) => {
    setActiveWebUiTabId(tabId);
    setUnreadWebUiTabIds((previous) => previous.filter((id) => id !== tabId));
  };

  const handleOpenDirectDashboard = async (dashboardId: DirectDashboardId) => {
    setErrorBanner(null);
    try {
      const unpack = (value: unknown): Record<string, unknown> => {
        let parsed = value;
        if (typeof parsed === 'string') {
          try { parsed = JSON.parse(parsed) as unknown; } catch { return {}; }
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        const record = parsed as Record<string, unknown>;
        const nested = record.structuredContent ?? record.result ?? record.data;
        return nested && typeof nested === 'object' && !Array.isArray(nested)
          ? nested as Record<string, unknown>
          : record;
      };
      const rows = (value: unknown, ...keys: string[]): unknown[] => {
        const record = unpack(value);
        for (const key of keys) if (Array.isArray(record[key])) return record[key] as unknown[];
        return [];
      };
      const localDateTime = (value: Date, timeZone: string): string => {
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
        }).formatToParts(value);
        const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]));
        return fields.year + '-' + fields.month + '-' + fields.day + 'T' + fields.hour + ':' + fields.minute + ':' + fields.second;
      };
      let payload: WebUiPayload;
      let dashboardTitle: string;

      if (dashboardId === 'cctv') {
        dashboardTitle = 'CCTV Surveillance';
        payload = {
          kind: 'cctv_viewer',
          title: dashboardTitle,
          subtitle: 'All cameras discovered by Home Assistant',
          displayCount: 0,
          siteFilter: 'all',
          selectedCameras: [],
        };
      } else if (dashboardId === 'home-assistant') {
        dashboardTitle = 'Smart Home Dashboard';
        const result = await handleCallMcpTool('ha_list_entities', {});
        if (!result || typeof result !== 'object' || Array.isArray(result)) {
          throw new Error('Home Assistant returned an invalid entity inventory.');
        }
        const inventory = result as Record<string, unknown>;
        if (typeof inventory.error === 'string') throw new Error(inventory.error);
        if (!Array.isArray(inventory.entities)) {
          throw new Error('Home Assistant did not return an entity inventory.');
        }
        const entities = inventory.entities as HomeEntity[];
        const scenes = Array.isArray(inventory.scenes)
          ? inventory.scenes.filter((scene): scene is string => typeof scene === 'string')
          : [];
        const totalPowerWatts = typeof inventory.totalPowerWatts === 'number'
          ? inventory.totalPowerWatts
          : entities.reduce((sum, entity) => sum + (entity.attributes.powerWatts || 0), 0);
        payload = {
          kind: 'home_dashboard',
          title: dashboardTitle,
          subtitle: 'Live Home Assistant devices, Areas, sensors, and controls',
          entities,
          scenes,
          totalPowerWatts,
          connectionMode: inventory.connectionMode === 'live-ha' ? 'live-ha' : 'local-mcp-bridge',
        };
      } else if (dashboardId === 'calendar') {
        dashboardTitle = 'Google Calendar';
        const timeZone = 'Asia/Manila';
        const calendarsResult = await handleCallGoogleWorkspaceTool('calendar', 'list_calendars', { pageSize: 20 });
        const calendars = rows(calendarsResult, 'calendars', 'items');
        const calendarTargets = calendars
          .map((item) => item && typeof item === 'object' ? item as Record<string, unknown> : {})
          .map((calendar) => ({
            id: String(calendar.id || calendar.calendarId || ''),
            primary: calendar.primary === true,
          }))
          .filter((calendar) => calendar.id);
        const primaryCalendar = calendarTargets.find((calendar) => calendar.primary) || calendarTargets[0] || { id: 'primary', primary: true };
        const showAllCalendars = calendarTargets.length > 1;
        const selectedCalendarId = showAllCalendars ? ALL_CALENDARS_ID : primaryCalendar.id;
        const eventCalendarTargets = showAllCalendars ? calendarTargets : [primaryCalendar];
        const now = new Date();
        const rangeEndDate = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
        const startTime = localDateTime(now, timeZone);
        const endTime = localDateTime(rangeEndDate, timeZone);
        const combinedEvents: unknown[] = [];
        let nextCalendarIndex = 0;
        let successfulCalendars = 0;
        let failedCalendars = 0;
        const loadCalendarEvents = async () => {
          while (nextCalendarIndex < eventCalendarTargets.length) {
            const calendar = eventCalendarTargets[nextCalendarIndex++];
            if (!calendar) continue;
            try {
              const eventsResult = await handleCallGoogleWorkspaceTool('calendar', 'list_events', {
                calendarId: calendar.id,
                pageSize: 30,
                startTime,
                endTime,
                timeZone,
                orderBy: 'startTime',
              });
              successfulCalendars += 1;
              combinedEvents.push(...attachCalendarIdToEvents(rows(eventsResult, 'events', 'items'), calendar.id));
            } catch {
              failedCalendars += 1;
            }
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(4, eventCalendarTargets.length) }, () => loadCalendarEvents())
        );
        if (successfulCalendars === 0) {
          throw new Error('Unable to load events from any Google Calendar. Check the calendar permissions and MCP connection.');
        }
        if (failedCalendars > 0) {
          setErrorBanner('Google Calendar loaded ' + successfulCalendars + ' calendar(s); ' + failedCalendars + ' could not be read.');
        }
        const calendarPayload = parseGoogleWorkspaceDashboard('calendar_dashboard', dashboardTitle, 'Upcoming events', {
          calendars,
          events: combinedEvents,
          selectedCalendarId,
          rangeStart: startTime.slice(0, 10),
          rangeEnd: endTime.slice(0, 10),
          timeZone,
          view: 'week',
        });
        if (!calendarPayload || calendarPayload.kind !== 'calendar_dashboard') {
          throw new Error('Google Calendar returned an unexpected event list.');
        }
        payload = calendarPayload;
      } else if (dashboardId === 'gmail') {
        dashboardTitle = 'Gmail';
        const inboxResult = await handleCallGoogleWorkspaceTool('gmail', 'search_threads', {
          query: 'in:inbox',
          pageSize: 12,
          view: 'THREAD_VIEW_SUMMARY',
        });
        const inboxRecord = unpack(inboxResult);
        const gmailPayload = parseGoogleWorkspaceDashboard('gmail_dashboard', dashboardTitle, 'Recent inbox messages', {
          ...inboxRecord,
          folder: 'inbox',
          messages: rows(inboxResult, 'threads', 'messages'),
        });
        if (!gmailPayload || gmailPayload.kind !== 'gmail_dashboard') {
          throw new Error('Gmail returned an unexpected inbox response.');
        }
        payload = gmailPayload;
      } else if (dashboardId === 'drive') {
        dashboardTitle = 'Google Drive';
        const filesResult = await handleCallGoogleWorkspaceTool('drive', 'list_recent_files', {
          pageSize: 10,
          orderBy: 'recency',
          excludeContentSnippets: true,
        });
        const driveRecord = unpack(filesResult);
        const drivePayload = parseGoogleWorkspaceDashboard('drive_dashboard', dashboardTitle, 'Recent files', {
          ...driveRecord,
          view: 'recent',
          files: rows(filesResult, 'files', 'items', 'results'),
        });
        if (!drivePayload || drivePayload.kind !== 'drive_dashboard') {
          throw new Error('Google Drive returned an unexpected file list.');
        }
        payload = drivePayload;
      } else {
        dashboardTitle = 'Host Telemetry Dashboard';
        const result = await handleCallMcpTool('system_runtime_metrics', {});
        if (!result || typeof result !== 'object' || Array.isArray(result)) {
          throw new Error('The host telemetry tool returned an invalid response.');
        }
        const metrics = result as Record<string, unknown>;
        if (typeof metrics.error === 'string') throw new Error(metrics.error);
        const readNumber = (key: string) => {
          const value = metrics[key];
          if (typeof value !== 'number' || !Number.isFinite(value)) {
            throw new Error(`Host telemetry is missing the ${key} metric.`);
          }
          return value;
        };
        const totalMemMb = readNumber('totalMemMb');
        const usedMemMb = readNumber('usedMemMb');
        const memoryUsedPct = readNumber('memoryUsedPct');
        const loadAvg1m = readNumber('loadAvg1m');
        const cpuCores = readNumber('cpuCores');
        const uptimeSeconds = readNumber('uptimeSeconds');
        if (totalMemMb <= 0 || usedMemMb < 0 || usedMemMb > totalMemMb) {
          throw new Error('Host telemetry returned inconsistent memory values.');
        }
        const platform = typeof metrics.platform === 'string' ? metrics.platform : 'Unknown platform';
        const architecture = typeof metrics.arch === 'string' ? metrics.arch : 'Unknown architecture';
        const cpuModel = typeof metrics.cpuModel === 'string' ? metrics.cpuModel : 'Unknown CPU';
        const uptimeHours = Math.floor(uptimeSeconds / 3600);
        const uptimeMinutes = Math.floor((uptimeSeconds % 3600) / 60);
        payload = {
          kind: 'analytics_dashboard',
          title: dashboardTitle,
          subtitle: `${platform} · ${architecture} · ${cpuModel}`,
          kpis: [
            { label: 'CPU Cores', value: String(cpuCores) },
            { label: '1-Min Load Average', value: loadAvg1m.toFixed(2) },
            { label: 'Memory Used', value: `${memoryUsedPct.toFixed(1)}%` },
            { label: 'Uptime', value: `${uptimeHours}h ${uptimeMinutes}m` },
          ],
          series: [
            { label: 'Used', value: usedMemMb },
            { label: 'Available', value: totalMemMb - usedMemMb },
          ],
          seriesLabel: 'Memory breakdown (MB)',
          tableHeaders: ['Host Metric', 'Value'],
          tableRows: [
            ['Platform', platform],
            ['Architecture', architecture],
            ['CPU Model', cpuModel],
            ['Total Memory', `${totalMemMb.toLocaleString()} MB`],
            ['Used Memory', `${usedMemMb.toLocaleString()} MB`],
          ],
        };
      }

      handleSelectWebUi(payload, true);
      setMessages((previous) => [...previous, {
        id: `msg-${Date.now()}-direct-dashboard`,
        role: 'assistant',
        text: `Opened ${dashboardTitle} directly. No AI agent was invoked.`,
        timestamp: new Date().toISOString(),
        engineUsed: 'Direct Dashboard',
        toolCalls: [],
      }]);
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : 'Unable to open the dashboard.');
    }
  };

  const handleCloseWebUiTab = (tabId: string) => {
    const next = closeWebUiTab(webUiTabs, activeWebUiTabId, tabId);
    setWebUiTabs(next.tabs);
    setActiveWebUiTabId(next.activeTabId);
    setUnreadWebUiTabIds((previous) => previous.filter((id) => id !== tabId));
  };

  const handleCloseActiveWebUi = () => handleCloseWebUiTab(activeWebUiTabId);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      window.location.replace('/login');
    } catch {
      setErrorBanner('Unable to sign out. Please try again.');
    }
  };

  const closeAbout = useCallback(() => setIsAboutOpen(false), []);

  const tabItems = [
    { id: 'console', label: 'Console' },
    { id: 'voices', label: 'Voice Studio' },
    { id: 'mcp', label: 'MCP Hub' },
    { id: 'engine', label: 'Agent Engine' },
  ] as const;

  const activeTabLabel = tabItems.find((item) => item.id === activeTab)?.label || 'Console';
  const systemTelemetry = deriveSystemTelemetry({
    workspace: activeTabLabel,
    activityState,
    engineMode: preferredMode,
    engineStatus,
    lastRuntime,
    servers,
    recentLogs,
    voicePersona: activeVoiceLabel,
    ttsSettings,
  });

  const workspaceBody = (
    <>
      {errorBanner && (
        <div className="mb-3 px-4 py-2.5 rounded-lg border ui-status-error-box text-xs flex items-center justify-between gap-4 shrink-0">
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
        <ConsoleWorkspace
          selectedVoiceId={selectedVoiceId}
          useCustomVoice={useCustomVoice}
          customStylePrompt={customStylePrompt}
          onSelectVoice={(val) => {
            if (val === 'custom') {
              setUseCustomVoice(true);
            } else {
              setUseCustomVoice(false);
              setSelectedVoiceId(val);
            }
          }}
          theme={theme}
          onChangeTheme={setTheme}
          continuousVoice={voice.continuousVoice}
          isContinuousSession={voice.isContinuousSession}
          speechDetected={voice.speechDetected}
          onToggleContinuousMode={voice.toggleContinuousMode}
          autoSpeak={autoSpeak}
          audioAlertsEnabled={audioAlertsEnabled}
          audioAlertsReady={audioAlertsReady}
          onToggleAudioAlerts={() => void toggleAudioAlerts()}
          onToggleAutoSpeak={() => {
            if (autoSpeak) voice.stopSpeaking();
            setAutoSpeak((s) => !s);
          }}
          isWebUiOpen={isWebUiOpen}
          webUiLayout={webUiLayout}
          onChangeWebUiLayout={(mode) => {
            setWebUiLayout(mode);
            setIsWideJarvisExpanded(false);
          }}
          isWideJarvisExpanded={isWideJarvisExpanded}
          onToggleWideJarvis={() => setIsWideJarvisExpanded((expanded) => !expanded)}
          onToggleWebUi={() => setWebUiLayout((current) => current === 'hidden' ? 'split' : 'hidden')}
          onDismissBrowserFallback={(messageId, actionId) => {
            setMessages((prev) => prev.map((message) =>
              message.id === messageId
                ? { ...message, browserFallbacks: message.browserFallbacks?.filter((action) => action.id !== actionId) }
                : message
            ));
          }}
          activityState={activityState}
          audioLevel={voice.audioLevel}
          voiceLabel={activeVoiceLabel}
          onToggleListening={() => {
            setErrorBanner(null);
            void voice.toggleListening();
          }}
          onStopSpeaking={() =>
            voice.stopSpeaking({ resumeContinuous: voice.isContinuousActive() })
          }
          messages={messages}
          inputText={inputText}
          onChangeInputText={setInputText}
          onSendPrompt={(text) => void sendPrompt(text)}
          onUnlockAudio={() => void voice.ensureRunningAudioContext()}
          onSpeakMessage={(text) => void voice.playTtsAudio({ text })}
          onRespondMcpApproval={handleRespondMcpApproval}
          activeWebUi={activeWebUi}
          webUiTabs={webUiTabs}
          activeWebUiTabId={activeWebUiTabId}
          unreadWebUiTabIds={unreadWebUiTabIds}
          onSelectWebUiTab={handleSelectWebUiTab}
          onCloseWebUiTab={handleCloseWebUiTab}
          onSelectWebUi={handleSelectWebUi}
          onOpenDashboard={handleOpenDirectDashboard}
          onCallWorkspaceTool={handleCallGoogleWorkspaceTool}
          onCloseActiveWebUi={handleCloseActiveWebUi}
          homeEntities={homeEntities}
          onControlHomeEntity={handleControlHomeEntity}
          onConfirmHomeEntityControl={handleConfirmHomeEntityControl}
          onActivateScene={handleActivateScene}
        />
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
          onAuditionVoice={voice.playTtsAudio}
          wakePhraseSettings={wakePhraseSettings}
          onChangeWakePhraseSettings={setWakePhraseSettings}
          ttsSettings={ttsSettings}
          onChangeTtsSettings={setTtsSettings}
        />
      )}

      {activeTab === 'mcp' && (
        <McpHubView
          servers={servers}
          recentLogs={recentLogs}
          claudeMcpConfig={claudeMcpConfig}
          onRefresh={() => refreshStatus()}
          onCallTool={handleCallMcpTool}
        />
      )}

      {activeTab === 'engine' && (
        <EngineConfigView
          status={engineStatus}
          preferredMode={preferredMode}
          autoProviderOrder={autoProviderOrder}
          onChangeAutoProviderOrder={setAutoProviderOrder}
          manualOllamaWorkerId={manualOllamaWorkerId}
          onChangeManualOllamaWorkerId={setManualOllamaWorkerId}
          lastRuntime={lastRuntime}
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
    </>
  );

  return (
    <div
      data-webui-layout={activeTab === 'console' ? webUiLayout : undefined}
      data-app-layout={webUiLayout === 'wide' ? 'wide' : 'standard'}
      className={`${
        activeTab === 'console' ? 'lg:h-dvh lg:overflow-hidden min-h-dvh' : 'min-h-dvh'
      } relative flex flex-col ui-canvas`}
    >
      <ThemeBackdrop theme={theme} activityState={activityState} />
      <header className="border-b ui-header backdrop-blur-sm sticky top-0 z-30 shrink-0">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 sm:gap-x-8 sm:py-3.5">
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

          <nav
            aria-label="Main navigation"
            className="order-3 basis-full min-w-0 flex items-center gap-5 overflow-x-auto whitespace-nowrap pb-1 text-sm font-medium [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:order-none sm:basis-auto sm:flex-1 sm:justify-center sm:gap-6 sm:pb-0"
          >
            {tabItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`${
                  theme === 'startrek'
                    ? `px-3 py-1 rounded-full transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === item.id
                          ? 'bg-[#ff9900] text-black font-semibold'
                          : 'bg-[#1a1f36] text-[#ffd27d] hover:bg-[#9999ff] hover:text-black'
                      }`
                    : `py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === item.id
                          ? 'ui-accent-border ui-text-primary'
                          : 'border-transparent ui-text-muted hover:ui-text-primary'
                      }`
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="shrink-0 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsAboutOpen(true)}
              aria-label="About Jarvis Command"
              title="About Jarvis Command"
              className="p-2 rounded-lg border ui-control hover:ui-accent-soft transition-colors"
            >
              <Info className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('console');
                setErrorBanner(null);
                void voice.toggleListening();
              }}
              className={`px-4 py-2 text-xs font-medium ${
                theme === 'startrek' ? 'rounded-full' : 'rounded-lg'
              } transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
                voice.isContinuousSession || activityState === 'listening'
                  ? 'bg-red-500 text-white hover:bg-red-400'
                  : 'ui-accent-btn'
              }`}
            >
              {voice.isContinuousSession ? (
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
                  <span>{voice.continuousVoice ? 'Open Convo' : 'Start Voice'}</span>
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

      {theme === 'startrek' ? (
        <main className="relative z-10 flex-1 min-h-0 flex flex-col">
          <LcarsFrame telemetry={systemTelemetry}>
            {workspaceBody}
          </LcarsFrame>
        </main>
      ) : theme === 'stark' ? (
        <main className="relative z-10 flex-1 min-h-0 flex flex-col">
          <StarkHudFrame telemetry={systemTelemetry}>
            {workspaceBody}
          </StarkHudFrame>
        </main>
      ) : theme === 'dark' || theme === 'light' ? (
        <main className="relative z-10 flex-1 min-h-0 flex flex-col">
          <StandardTelemetryFrame telemetry={systemTelemetry} variant={theme}>
            {workspaceBody}
          </StandardTelemetryFrame>
        </main>
      ) : theme === 'dark-v2' || theme === 'light-v2' || theme === 'matrix' ? (
        <main className="relative z-10 flex-1 min-h-0 flex flex-col">
          <AnimatedTelemetryFrame telemetry={systemTelemetry} variant={theme}>
            {workspaceBody}
          </AnimatedTelemetryFrame>
        </main>
      ) : theme === 'terran' || theme === 'zerg' || theme === 'protoss' ? (
        <main className="relative z-10 flex-1 min-h-0 flex flex-col">
          <StarcraftFactionFrame faction={theme} telemetry={systemTelemetry}>
            {workspaceBody}
          </StarcraftFactionFrame>
        </main>
      ) : (
        <main
          className={
            activeTab === 'console'
              ? 'relative z-10 flex-1 min-h-0 flex flex-col max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-4'
              : 'relative z-10 flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-6'
          }
        >
          {workspaceBody}
        </main>
      )}
      {isAboutOpen && <AboutDialog onClose={closeAbout} />}
    </div>
  );
}