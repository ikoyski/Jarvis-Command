import {
  AlertCircle,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Columns2,
  ExternalLink,
  PanelRightClose,
  PanelTop,
  Radio,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ANIMATED_THEMES, LIGHTWEIGHT_THEMES, type ThemeId } from '../config/themes.ts';
import { VOICE_PERSONAS } from '../config/voices.ts';
import type { ChatMessage, HomeEntity, WebUiPayload } from '../types/assistant.ts';
import type { WebUiTab } from '../webui/tabs.ts';
import type { DirectDashboardId } from '../webui/registry.ts';
import type { GoogleWorkspaceDashboardService } from '../webui/googleWorkspace.ts';
import { WebUiTabBar } from './WebUiTabBar.tsx';
import { AcousticCore, type AssistantActivityState } from './AcousticCore.tsx';
import { DynamicWebUiStage } from './DynamicWebUiStage.tsx';

type WebUiLayoutMode = 'hidden' | 'split' | 'wide';

function WebUiLayoutControls({
  mode,
  onChange,
}: {
  mode: WebUiLayoutMode;
  onChange: (mode: WebUiLayoutMode) => void;
}) {
  const options = [
    { value: 'hidden' as const, label: 'Hidden', Icon: PanelRightClose },
    { value: 'split' as const, label: 'Split', Icon: Columns2 },
    { value: 'wide' as const, label: 'Wide', Icon: PanelTop },
  ];

  return (
    <div role="group" aria-label="WebUI layout" className="webui-layout-controls inline-flex items-center gap-0.5 rounded-lg border ui-border ui-subsurface p-0.5">
      {options.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          aria-label={`${label} WebUI layout`}
          aria-pressed={mode === value}
          title={`${label} WebUI`}
          onClick={() => onChange(value)}
          className={`webui-layout-button inline-flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors ${
            mode === value ? 'ui-accent-soft' : 'ui-control border-transparent'
          }`}
        >
          <Icon className="h-3.5 w-3.5 shrink-0" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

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

function renderApprovalMarkdown(markdown: string) {
  const renderInline = (line: string) =>
    line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        return <strong key={index}>{renderMessageText(part.slice(2, -2))}</strong>;
      }
      if (part.startsWith('`') && part.endsWith('`')) {
        return <code key={index} className="px-1 py-0.5 rounded ui-control">{part.slice(1, -1)}</code>;
      }
      return <span key={index}>{renderMessageText(part)}</span>;
    });

  return markdown.split(/\r?\n/).map((line, index) => (
    <p key={index} className={line.trim() ? '' : 'min-h-2'}>
      {renderInline(line)}
    </p>
  ));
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
  audioAlertsEnabled: boolean;
  audioAlertsReady: boolean;
  onToggleAudioAlerts: () => void;
  onToggleAutoSpeak: () => void;
  isWebUiOpen: boolean;
  webUiLayout: WebUiLayoutMode;
  onChangeWebUiLayout: (mode: WebUiLayoutMode) => void;
  isWideJarvisExpanded: boolean;
  onToggleWideJarvis: () => void;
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
  onRespondMcpApproval: (messageId: string, approvalId: string, choiceValue: string | null) => Promise<void>;
  activeWebUi: WebUiPayload | null;
  webUiTabs: WebUiTab[];
  activeWebUiTabId: string;
  unreadWebUiTabIds: string[];
  onSelectWebUiTab: (tabId: string) => void;
  onCloseWebUiTab: (tabId: string) => void;
  onSelectWebUi: (payload: WebUiPayload, openStage?: boolean) => void;
  onOpenDashboard: (dashboardId: DirectDashboardId) => void;
  onCallWorkspaceTool: (service: GoogleWorkspaceDashboardService, toolName: string, args: Record<string, unknown>) => Promise<unknown>;
  onCloseActiveWebUi: () => void;
  homeEntities: HomeEntity[];
  onControlHomeEntity: (
    entityId: string,
    action: 'turn_on' | 'turn_off' | 'toggle' | 'set_temperature' | 'lock' | 'unlock',
    extras?: { brightness?: number; targetTemperature?: number }
  ) => Promise<unknown>;
  onConfirmHomeEntityControl: (confirmationId: string, confirmationCode: string) => Promise<unknown>;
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
  audioAlertsEnabled,
  audioAlertsReady,
  onToggleAudioAlerts,
  onToggleAutoSpeak,
  isWebUiOpen,
  webUiLayout,
  onChangeWebUiLayout,
  isWideJarvisExpanded,
  onToggleWideJarvis,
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
  onRespondMcpApproval,
  activeWebUi,
  webUiTabs,
  activeWebUiTabId,
  unreadWebUiTabIds,
  onSelectWebUiTab,
  onCloseWebUiTab,
  onSelectWebUi,
  onOpenDashboard,
  onCallWorkspaceTool,
  onCloseActiveWebUi,
  homeEntities,
  onControlHomeEntity,
  onConfirmHomeEntityControl,
  onActivateScene,
}: ConsoleWorkspaceProps) {
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const workspaceContainerRef = useRef<HTMLDivElement | null>(null);
  const [hasWideWorkspace, setHasWideWorkspace] = useState(false);
  const [approvalActions, setApprovalActions] = useState<Record<string, boolean>>({});
  const [approvalErrors, setApprovalErrors] = useState<Record<string, string>>({});
  const isWideDesktopSidebar = webUiLayout === 'wide' && hasWideWorkspace;
  const shouldExpandWideJarvis = isWideDesktopSidebar || isWideJarvisExpanded;

  useEffect(() => {
    const container = workspaceContainerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;

    const updateWidth = () => setHasWideWorkspace(container.clientWidth >= 1440);
    updateWidth();

    const observer = new ResizeObserver(updateWidth);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const textarea = chatInputRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [inputText]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onUnlockAudio();
    onSendPrompt(inputText);
  };

  const handleMcpApprovalResponse = async (
    messageId: string,
    approvalId: string,
    choiceValue: string | null
  ) => {
    setApprovalActions((current) => ({ ...current, [approvalId]: true }));
    setApprovalErrors((current) => ({ ...current, [approvalId]: '' }));
    try {
      await onRespondMcpApproval(messageId, approvalId, choiceValue);
    } catch (error) {
      setApprovalErrors((current) => ({
        ...current,
        [approvalId]: error instanceof Error ? error.message : 'Unable to submit this approval.',
      }));
    } finally {
      setApprovalActions((current) => ({ ...current, [approvalId]: false }));
    }
  };

  return (
    <div ref={workspaceContainerRef} className="webui-workspace-container flex-1 min-h-0 min-w-0 flex flex-col">
      <div
      data-jarvis-panel-expanded={webUiLayout === 'wide' ? String(shouldExpandWideJarvis) : undefined}
      className={`flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,var(--console-main-fr))_minmax(0,var(--webui-stage-fr))] ${webUiLayout === 'split' ? 'gap-5' : 'gap-0'} items-stretch webui-grid ${webUiLayout === 'wide' ? 'webui-grid-wide' : ''}`}
      style={{
        '--console-main-fr': webUiLayout === 'hidden' ? '1fr' : '2fr',
        '--webui-stage-fr': webUiLayout === 'hidden' ? '0fr' : '3fr',
        '--jarvis-panel-height': shouldExpandWideJarvis ? 'min(48dvh, 520px)' : '56px',
      } as React.CSSProperties}
    >
      <section className="webui-console-panel min-w-0 flex flex-col min-h-0 h-[78dvh] lg:h-full ui-surface border rounded-xl overflow-hidden transition-all duration-300 ease-in-out theme-panel-frame">
        <div className="webui-console-header px-3 sm:px-5 py-2.5 border-b ui-border flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="webui-wide-title hidden min-w-0 items-center gap-2.5">
            <span className="text-xs font-semibold tracking-[0.14em] ui-accent-text whitespace-nowrap">JARVIS COMMAND</span>
            <span className="h-1.5 w-1.5 rounded-full ui-accent-btn" aria-hidden="true" />
            <span className="text-[10px] uppercase tracking-wider ui-text-muted whitespace-nowrap">{activityState}</span>
          </div>
          <div className="webui-toolbar-settings flex w-full min-w-0 flex-nowrap items-center gap-2 sm:w-auto">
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

          <div className="webui-console-header-actions flex flex-wrap items-center gap-2 shrink-0">
            <div className="webui-toolbar-actions grid grid-cols-3 items-center gap-1 min-w-0">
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
              aria-pressed={audioAlertsEnabled && audioAlertsReady}
              onClick={onToggleAudioAlerts}
              className={`px-2.5 py-1.5 text-xs rounded-md border flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${audioAlertsEnabled && audioAlertsReady ? 'ui-accent-soft font-medium' : 'ui-control'}`}
              title="Enable spoken Sentinel and future Sentry notifications. On iPad, tap again if the browser suspends audio."
            >
              <Volume2 className={`w-3.5 h-3.5 ${audioAlertsEnabled && audioAlertsReady ? 'ui-accent-text' : 'ui-text-muted'}`} />
              <span>{audioAlertsEnabled ? (audioAlertsReady ? 'Alerts On' : 'Resume') : 'Audio Alerts'}</span>
            </button>

            <button
              type="button"
              aria-pressed={autoSpeak}
              onClick={onToggleAutoSpeak}
              className={`px-2.5 py-1.5 text-xs rounded-md border flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${autoSpeak ? 'ui-accent-soft font-medium' : 'ui-control'}`}
            >
              {autoSpeak ? (
                <Volume2 className="w-3.5 h-3.5 ui-accent-text" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 ui-text-muted" />
              )}
              <span>{autoSpeak ? 'Voice On' : 'Muted'}</span>
            </button>

            </div>
            <WebUiLayoutControls mode={webUiLayout} onChange={onChangeWebUiLayout} />
            {webUiLayout === 'wide' && (
              <button
                type="button"
                onClick={onToggleWideJarvis}
                aria-expanded={shouldExpandWideJarvis}
                aria-controls="jarvis-wide-panel-body"
                aria-label={shouldExpandWideJarvis ? 'Collapse Jarvis panel' : 'Expand Jarvis panel'}
                title={shouldExpandWideJarvis ? 'Collapse Jarvis panel' : 'Expand Jarvis panel'}
                className="webui-wide-panel-toggle inline-flex items-center gap-1.5 rounded-md border ui-control px-2.5 py-1.5 text-xs font-medium whitespace-nowrap"
              >
                {shouldExpandWideJarvis ? <ChevronUp className="h-3.5 w-3.5 ui-accent-text" /> : <ChevronDown className="h-3.5 w-3.5 ui-accent-text" />}
                <span>{shouldExpandWideJarvis ? 'Collapse' : 'Expand'}</span>
              </button>
            )}
          </div>
        </div>

        <div
          id="jarvis-wide-panel-body"
          className={`webui-console-body flex min-h-0 flex-1 flex-col overflow-hidden ${webUiLayout === 'wide' && !shouldExpandWideJarvis ? 'webui-console-body-collapsed' : ''}`}
          aria-hidden={webUiLayout === 'wide' && !shouldExpandWideJarvis}
          inert={webUiLayout === 'wide' && !shouldExpandWideJarvis}
        >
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

        <div className="webui-chat-history flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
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

                {msg.role === 'assistant' && msg.toolCalls.some((tc) => tc.pendingApproval) && (
                  <div className="ml-2 max-w-2xl space-y-3">
                    {msg.toolCalls.filter((tc) => tc.pendingApproval).map((tc) => {
                      const approval = tc.pendingApproval!;
                      const busy = Boolean(approvalActions[approval.id]);
                      const error = approvalErrors[approval.id];
                      const expiry = new Date(approval.expiresAt).toLocaleString();
                      const completed = approval.status === 'completed';
                      return (
                        <section
                          key={approval.id}
                          className="rounded-xl border ui-border ui-subsurface p-4 space-y-3"
                          aria-live="polite"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold ui-accent-text">{approval.serviceTitle}</p>
                              <p className="text-[11px] ui-text-muted mt-0.5">
                                {approval.serverName} · {approval.toolName}
                              </p>
                            </div>
                            <span className="text-[10px] uppercase tracking-wide ui-text-muted">
                              {approval.status === 'pending' ? 'Approval required' : approval.status}
                            </span>
                          </div>
                          <div className="rounded-lg border ui-border px-3 py-2.5 space-y-2">
                            <p className="text-xs ui-text-secondary whitespace-pre-wrap">{renderApprovalMarkdown(approval.message)}</p>
                            <p className="text-sm font-semibold ui-text-primary">{approval.question}</p>
                            {approval.status === 'pending' ? (
                              <>
                                {approval.choices.some((choice) => choice.value.startsWith('ALLOW_') && choice.value !== 'ALLOW_ONCE') && (
                                  <p className="text-[11px] ui-text-muted">
                                    “Always allow” options may save permission beyond this request. Choose “Allow once” for a single approval.
                                  </p>
                                )}
                                <div className="flex flex-wrap gap-2 pt-1">
                                {approval.choices.map((choice) => {
                                  const isDeny = choice.value.startsWith('DENY');
                                  const isPersistent = !isDeny && choice.value !== 'ALLOW_ONCE';
                                  return (
                                    <button
                                      key={choice.value}
                                      type="button"
                                      disabled={busy}
                                      title={isPersistent
                                        ? 'This may grant ongoing permission under Google Workspace policy.'
                                        : isDeny
                                          ? 'Decline this action.'
                                          : 'Approve this action once.'}
                                      onClick={() => void handleMcpApprovalResponse(msg.id, approval.id, choice.value)}
                                      className={[
                                        'rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50',
                                        isDeny
                                          ? 'ui-control'
                                          : isPersistent
                                            ? 'ui-control border-dashed'
                                            : 'ui-accent-soft',
                                      ].join(' ')}
                                    >
                                      {busy ? 'Submitting…' : choice.label}
                                    </button>
                                  );
                                })}
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleMcpApprovalResponse(msg.id, approval.id, null)}
                                  className="rounded-lg border ui-control px-3 py-2 text-xs font-medium disabled:opacity-50"
                                >
                                  Cancel
                                </button>
                                </div>
                              </>
                            ) : (
                              <p className="text-xs ui-text-secondary">
                                {completed
                                  ? 'Google Workspace completed the approved request.'
                                  : approval.status === 'continued'
                                    ? 'Google Workspace requested another approval step. Review the next card below.'
                                    : approval.status === 'denied'
                                      ? 'The request was declined. No action was performed.'
                                      : approval.status === 'cancelled'
                                        ? 'The approval was cancelled.'
                                        : approval.status === 'error'
                                          ? 'Google Workspace could not complete this request.'
                                          : 'This approval is no longer active.'}
                              </p>
                            )}
                          </div>
                          {approval.status === 'pending' && (
                            <p className="text-[10px] ui-text-muted">This approval expires {expiry}. Only the decision selected here is sent to Google.</p>
                          )}
                          {approval.resultText && (
                            <pre className="text-[11px] ui-text-secondary whitespace-pre-wrap break-words">{approval.resultText}</pre>
                          )}
                          {error && <p className="text-xs ui-status-error" role="alert">{error}</p>}
                        </section>
                      );
                    })}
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
                          {tc.toolName} · {tc.serverId}{tc.status === 'pending' ? ' · approval pending' : ''}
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
          className="webui-chat-input p-4 border-t ui-border ui-subsurface flex items-center gap-2 shrink-0"
        >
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
        </div>
      </section>

      <section
        aria-hidden={!isWebUiOpen}
        inert={!isWebUiOpen}
        className={"min-w-0 flex flex-col gap-3 min-h-0 h-[78dvh] lg:h-full overflow-hidden webui-stage " + (isWebUiOpen ? 'opacity-100 translate-x-0 max-h-[78dvh] lg:max-h-full' : 'opacity-0 translate-x-3 max-h-0 pointer-events-none')}
      >
          <WebUiTabBar
            tabs={webUiTabs}
            activeTabId={activeWebUiTabId}
            unreadTabIds={unreadWebUiTabIds}
            onSelect={onSelectWebUiTab}
            onClose={onCloseWebUiTab}
          />

          <div className="flex-1 min-h-0 overflow-hidden rounded-xl theme-panel-frame">
            <DynamicWebUiStage
              webUi={activeWebUi}
              homeEntities={homeEntities}
              onControlHomeEntity={onControlHomeEntity}
              onConfirmHomeEntityControl={onConfirmHomeEntityControl}
              onActivateScene={onActivateScene}
              onSendPrompt={onSendPrompt}
              onOpenDashboard={onOpenDashboard}
              onCallWorkspaceTool={onCallWorkspaceTool}
              onUpdateWebUi={onSelectWebUi}
              isVisible={isWebUiOpen}
              onCloseCctvViewer={onCloseActiveWebUi}
            />
          </div>
      </section>
      </div>
    </div>
  );
}
