import {
  AlertCircle,
  ArrowUpRight,
  ExternalLink,
  Mic,
  MicOff,
  PanelRightClose,
  PanelRightOpen,
  Radio,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import { ANIMATED_THEMES, LIGHTWEIGHT_THEMES, type ThemeId } from '../config/themes.ts';
import { VOICE_PERSONAS } from '../config/voices.ts';
import type { ChatMessage, HomeEntity, WebUiPayload } from '../types/assistant.ts';
import { AcousticCore, type AssistantActivityState } from './AcousticCore.tsx';
import { DynamicWebUiStage } from './DynamicWebUiStage.tsx';

function renderMessageText(text: string) {
  const parts = text.split(/(https?:\/\/[^\s<>"']+)/gi);
  return parts.map((part, index) => {
    if (!/^https?:\/\//i.test(part)) return part;
    const trailing = part.match(/[),.;!?]+$/)?.[0] || '';
    const url = trailing ? part.slice(0, -trailing.length) : part;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return part;
      return (
        <span key={index}>
          <a href={parsed.toString()} target="_blank" rel="noopener noreferrer" className="ui-accent-text underline underline-offset-2 break-all">
            {url}
          </a>
          {trailing}
        </span>
      );
    } catch {
      return part;
    }
  });
}

interface ConsoleWorkspaceProps {
  selectedVoiceId: string;
  useCustomVoice: boolean;
  customStylePrompt: string;
  onSelectVoice: (voiceId: string | 'custom') => void;
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
  continuousVoice: boolean;
  isContinuousSession: boolean;
  speechDetected: boolean;
  onToggleContinuousMode: () => void;
  autoSpeak: boolean;
  onToggleAutoSpeak: () => void;
  isWebUiOpen: boolean;
  onToggleWebUi: () => void;
  onDismissBrowserFallback: (messageId: string, actionId: string) => void;
  activityState: AssistantActivityState;
  audioLevel: number;
  voiceLabel: string;
  onToggleListening: () => void;
  onStopSpeaking: () => void;
  messages: ChatMessage[];
  inputText: string;
  onChangeInputText: (text: string) => void;
  onSendPrompt: (text: string) => void;
  onUnlockAudio: () => void;
  onSpeakMessage: (text: string) => void;
  activeWebUi: WebUiPayload | null;
  webUiHistory: WebUiPayload[];
  onSelectWebUi: (payload: WebUiPayload, openStage?: boolean) => void;
  homeEntities: HomeEntity[];
  onControlHomeEntity: (
    entityId: string,
    action: 'turn_on' | 'turn_off' | 'toggle' | 'set_temperature' | 'lock' | 'unlock',
    extras?: { brightness?: number; targetTemperature?: number }
  ) => Promise<void>;
  onActivateScene: (scene: string) => Promise<void>;
}

export function ConsoleWorkspace({
  selectedVoiceId,
  useCustomVoice,
  customStylePrompt,
  onSelectVoice,
  theme,
  onChangeTheme,
  continuousVoice,
  isContinuousSession,
  speechDetected,
  onToggleContinuousMode,
  autoSpeak,
  onToggleAutoSpeak,
  isWebUiOpen,
  onToggleWebUi,
  onDismissBrowserFallback,
  activityState,
  audioLevel,
  voiceLabel,
  onToggleListening,
  onStopSpeaking,
  messages,
  inputText,
  onChangeInputText,
  onSendPrompt,
  onUnlockAudio,
  onSpeakMessage,
  activeWebUi,
  webUiHistory,
  onSelectWebUi,
  homeEntities,
  onControlHomeEntity,
  onActivateScene,
}: ConsoleWorkspaceProps) {
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);
  const chatHistoryRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoScrollRef = useRef(true);

  useEffect(() => {
    const textarea = chatInputRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [inputText]);

  useEffect(() => {
    const chatHistory = chatHistoryRef.current;
    if (!chatHistory || !shouldAutoScrollRef.current) return;
    chatHistory.scrollTo({ top: chatHistory.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onUnlockAudio();
    onSendPrompt(inputText);
  };

  return (
    <div
      className={`flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,var(--console-main-fr))_minmax(0,var(--webui-stage-fr))] ${isWebUiOpen ? "gap-5" : "gap-0"} items-stretch webui-grid`}
      style={{
        '--console-main-fr': isWebUiOpen ? '5fr' : '1fr',
        '--webui-stage-fr': isWebUiOpen ? '7fr' : '0fr',
      } as React.CSSProperties}
    >
      <section className="min-w-0 flex flex-col min-h-0 h-[78dvh] lg:h-full ui-surface border rounded-xl overflow-hidden transition-all duration-300 ease-in-out theme-panel-frame">
        <div className="px-3 sm:px-5 pt-3.5 pb-3 border-b ui-border flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 shrink-0">
          <div className="flex w-full min-w-0 flex-nowrap items-center gap-2 sm:w-auto">
            <label htmlFor="quick-voice-select" className="sr-only">
              Active Voice Persona
            </label>
            <select
              id="quick-voice-select"
              value={useCustomVoice ? 'custom' : selectedVoiceId}
              onChange={(e) => onSelectVoice(e.target.value)}
              className="min-w-0 flex-1 sm:flex-none w-0 sm:w-auto px-2.5 py-1.5 text-xs rounded-md border ui-control focus:outline-none sm:max-w-[220px]"
            >
              {VOICE_PERSONAS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
              {customStylePrompt && <option value="custom">Custom Persona</option>}
            </select>

            <label htmlFor="console-theme-select" className="sr-only">
              Console Theme
            </label>
            <select
              id="console-theme-select"
              value={theme}
              onChange={(e) => onChangeTheme(e.target.value as ThemeId)}
              className="shrink-0 max-w-[164px] px-2.5 py-1.5 text-xs rounded-md border ui-control focus:outline-none"
            >
              <optgroup label="Lightweight">
                {LIGHTWEIGHT_THEMES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Animated">
                {ANIMATED_THEMES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              aria-pressed={continuousVoice}
              onClick={onToggleContinuousMode}
              className={`px-2.5 py-1.5 text-xs rounded-md border flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                continuousVoice ? 'ui-accent-soft font-medium' : 'ui-control'
              }`}
              title="Enable hands-free continuous conversation with automatic pause detection"
            >
              <Radio
                className={`w-3.5 h-3.5 ${continuousVoice ? 'ui-accent-text' : 'ui-text-muted'}`}
              />
              <span>Open Convo</span>
            </button>

            <button
              type="button"
              onClick={onToggleAutoSpeak}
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
              onClick={onToggleWebUi}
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
            voiceLabel={voiceLabel}
            theme={theme}
            continuousMode={continuousVoice}
            continuousActive={isContinuousSession}
            speechDetected={speechDetected}
            onToggleListening={onToggleListening}
            onStopSpeaking={onStopSpeaking}
          />
        </div>

        <div
          ref={chatHistoryRef}
          onScroll={(event) => {
            const element = event.currentTarget;
            shouldAutoScrollRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 120;
          }}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-4"
        >
          {messages.length === 0 ? (
            <div className="text-xs ui-text-muted space-y-2 py-4 max-w-2xl">
              <p className="ui-text-secondary font-medium">Ready for voice or text directives.</p>
              <p className="leading-relaxed">
                Click the acoustic ring above to speak, or ask me to control Home Assistant devices,
                inspect project files via MCP tools, or summon a dashboard, map, YouTube video, or
                webpage.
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
                    msg.role === 'user' ? 'ui-accent-soft text-left' : 'ui-subsurface ui-text-primary'
                  }`}
                >
                  <p className="whitespace-pre-wrap">{renderMessageText(msg.text)}</p>
                  {msg.role === 'assistant' && (
                    <div className="mt-2 pt-2 border-t ui-border flex flex-wrap items-center justify-between gap-3 text-[11px] ui-text-muted">
                      <span>{msg.engineUsed || 'Agent'}</span>
                      <div className="flex items-center gap-3">
                        {msg.webUi && (
                          <button
                            type="button"
                            onClick={() => onSelectWebUi(msg.webUi!, true)}
                            className="ui-accent-text hover:underline flex items-center gap-0.5 font-medium"
                          >
                            <span>Show WebUI</span>
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onSpeakMessage(msg.text)}
                          className="ui-text-secondary hover:ui-accent-text font-medium"
                        >
                          Speak
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {msg.role === 'assistant' && msg.browserFallbacks && msg.browserFallbacks.length > 0 && (
                  <div className="ml-2 max-w-xl space-y-2">
                    {msg.browserFallbacks.map((action) => (
                      <div
                        key={action.id}
                        className="rounded-lg border ui-border ui-subsurface px-3.5 py-3 text-xs space-y-2"
                        role="status"
                        aria-live="polite"
                      >
                        <div className="flex items-center gap-2 font-semibold ui-text-primary">
                          <AlertCircle className="w-3.5 h-3.5 ui-status-warn shrink-0" />
                          <span>Browser blocked automatic opening</span>
                        </div>
                        <p className="ui-text-secondary">
                          Your browser prevented a new tab from opening automatically. Open {action.label || 'the requested page'} using the link below.
                        </p>
                        <div className="flex items-center gap-4">
                          <a
                            href={action.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => onDismissBrowserFallback(msg.id, action.id)}
                            className="ui-accent-text font-semibold hover:underline inline-flex items-center gap-1.5"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Open in browser
                          </a>
                          <button
                            type="button"
                            onClick={() => onDismissBrowserFallback(msg.id, action.id)}
                            className="ui-text-muted hover:ui-text-primary"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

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
        </div>

        <form
          onSubmit={handleFormSubmit}
          className="p-4 border-t ui-border ui-subsurface flex items-center gap-2 shrink-0"
        >
          <button
            type="button"
            onClick={onToggleListening}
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
                ? 'ui-status-error-box'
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
            onChange={(e) => onChangeInputText(e.target.value)}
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

      <section
        aria-hidden={!isWebUiOpen}
        inert={!isWebUiOpen}
        className={"min-w-0 flex flex-col gap-3 min-h-0 h-[78dvh] lg:h-full overflow-hidden webui-stage " + (isWebUiOpen ? 'opacity-100 translate-x-0 max-h-[78dvh] lg:max-h-full' : 'opacity-0 translate-x-3 max-h-0 pointer-events-none')}
      >
          {webUiHistory.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 min-w-0 shrink-0">
              {webUiHistory.map((item, idx) => (
                <button
                  key={`${item.title}-${idx}`}
                  type="button"
                  onClick={() => onSelectWebUi(item)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    activeWebUi === item
                      ? 'ui-accent-soft'
                      : 'ui-surface ui-text-muted hover:ui-text-primary'
                  }`}
                >
                  {item.title}
                </button>
              ))}
            </div>
          )}

          <div className="flex-1 min-h-0 overflow-hidden rounded-xl theme-panel-frame">
            <DynamicWebUiStage
              webUi={activeWebUi}
              homeEntities={homeEntities}
              onControlHomeEntity={onControlHomeEntity}
              onActivateScene={onActivateScene}
              onSendPrompt={onSendPrompt}
            />
          </div>
      </section>
    </div>
  );
}
