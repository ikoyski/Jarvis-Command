import { ArrowDown, ArrowUp, Check, Copy, Cpu, Terminal } from 'lucide-react';
import { normalizeAgentRuntimeLabel, type AiProviderId } from '../types/providers.ts';
import { useState } from 'react';
import type { AgentEngineStatus, EngineMode } from '../types/assistant.ts';

interface EngineConfigViewProps {
  status: AgentEngineStatus | null;
  preferredMode: EngineMode;
  claudeMcpConfig: Record<string, unknown>;
  onChangeMode: (mode: EngineMode) => void;
  autoProviderOrder: AiProviderId[];
  onChangeAutoProviderOrder: (order: AiProviderId[]) => void;
  lastRuntime: string | null;
}

const ENGINE_OPTIONS: Array<{
  mode: EngineMode;
  title: string;
  subtitle: string;
  detail: string;
}> = [
  {
    mode: 'auto',
    title: 'Auto Agent Router',
    subtitle: 'Configurable provider priority with automatic fallback',
    detail: 'Tries configured and available AI providers in your chosen order. Manual provider selection bypasses automatic routing.',
  },
  {
    mode: 'claude-code-cli',
    title: 'Claude Code CLI Agent',
    subtitle: 'Headless `claude -p` · generated MCP configuration',
    detail:
      'Runs the local `claude` executable in headless mode and passes connected MCP servers through a generated configuration. Claude Code manages its own MCP tool loop; it does not use Jarvis’s server-side tool loop or Dynamic WebUI tools.',
  },
  {
    mode: 'ollama-local',
    title: 'Ollama Agent',
    subtitle: 'Native Ollama Chat API · Local or Cloud',
    detail: 'Uses the selected Ollama model with Jarvis-managed MCP tool execution and Dynamic WebUI presentation. Choose the local server or direct Ollama Cloud endpoint below. The selected model must support tool calling.',
  },
  {
    mode: 'openrouter-claude',
    title: 'OpenRouter Agent',
    subtitle: 'OpenAI-compatible Chat Completions API · `OPENROUTER_MODEL`',
    detail:
      'Uses the configured model through OpenRouter with Jarvis-managed MCP tool execution and Dynamic WebUI presentation. The model is selected with `OPENROUTER_MODEL`.',
  },
  {
    mode: 'anthropic-api',
    title: 'Anthropic API Agent',
    subtitle: 'Direct Anthropic Messages API',
    detail:
      'Calls the Anthropic Messages API and executes connected MCP tools through Jarvis’s server-side orchestrator, including Dynamic WebUI presentation.',
  },
  {
    mode: 'gemini-mcp',
    title: 'Gemini Agent',
    subtitle: 'Built-in model · `gemini-4-hydrogen`',
    detail:
      'Uses Gemini function calling with Jarvis-managed MCP tool execution across connected servers and Dynamic WebUI presentation.',
  },
];

export function EngineConfigView({
  status,
  preferredMode,
  claudeMcpConfig,
  onChangeMode,
  autoProviderOrder,
  onChangeAutoProviderOrder,
  lastRuntime,
}: EngineConfigViewProps) {
  const [copied, setCopied] = useState(false);
  const configText = JSON.stringify(claudeMcpConfig, null, 2);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(configText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard permissions error
    }
  };

  return (
    <div className="max-w-[1200px] mx-auto space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b ui-border">
        <div>
          <h1 className="text-2xl font-semibold ui-text-primary">
            Agent Engine
          </h1>
          <p className="text-sm ui-text-muted mt-1">
            Choose which AI engine handles your voice commands and inspect the connected runtime integrations.
          </p>
        </div>
        {status && (
          <div className="text-xs ui-text-secondary text-right space-y-1">
            {preferredMode === 'auto' ? (
              <div>
                Auto Router First Choice:{' '}
                <span className="ui-accent-text font-medium">{status.autoProviderCandidate}</span>
              </div>
            ) : (
              <div>
                Effective Runtime:{' '}
                <span className="ui-accent-text font-medium">{status.effectiveEngine}</span>
              </div>
            )}
            <div>
              Last Runtime:{' '}
              <span className="ui-text-primary font-medium">{lastRuntime ? normalizeAgentRuntimeLabel(lastRuntime) : 'No request yet'}</span>
            </div>
          </div>
        )}
      </div>

      <section className="p-5 rounded-xl border ui-surface space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-base font-semibold ui-text-primary">Auto AI Provider Router</h2><p className="text-xs ui-text-muted mt-1">Choose the order Jarvis tries providers when Agent Engine is set to Auto.</p></div>
          <span className={preferredMode === 'auto' ? 'text-xs ui-status-ok' : 'text-xs ui-text-muted'}>{preferredMode === 'auto' ? 'Automatic routing active' : 'Manual provider selected'}</span></div>
        <div className="space-y-2">{autoProviderOrder.map((provider, index) => {
          const labels: Record<AiProviderId, string> = { 'claude-code-cli': 'Claude Code CLI Agent', 'openrouter-claude': 'OpenRouter Agent', 'ollama-local': 'Ollama Local Agent', 'ollama-cloud': 'Ollama Cloud Agent', 'anthropic-api': 'Anthropic API Agent', 'gemini-mcp': 'Gemini Agent' };
          const configured = provider === 'claude-code-cli' ? Boolean(status?.claudeCliAvailable) : provider === 'openrouter-claude' ? Boolean(status?.openRouterConfigured) : provider === 'ollama-local' ? Boolean(status?.ollamaLocalConfigured) : provider === 'ollama-cloud' ? Boolean(status?.ollamaCloudConfigured) : provider === 'anthropic-api' ? Boolean(status?.anthropicApiConfigured) : Boolean(status?.geminiConfigured);
          const move = (direction: -1 | 1) => { const next = [...autoProviderOrder]; const target = index + direction; if (target < 0 || target >= next.length) return; [next[index], next[target]] = [next[target], next[index]]; onChangeAutoProviderOrder(next); };
          return <div key={provider} className="flex items-center gap-3 rounded-lg border ui-border px-3 py-2"><span className="w-5 text-xs font-mono ui-text-muted">{index + 1}.</span><span className="flex-1 text-sm ui-text-primary">{labels[provider]}</span>
            <span className={configured ? 'text-[10px] ui-status-ok' : 'text-[10px] ui-text-muted'}>{configured ? 'Configured' : 'Unavailable'}</span>
            <button type="button" aria-label={'Move ' + labels[provider] + ' up'} disabled={index === 0} onClick={() => move(-1)} className="p-1 ui-control rounded disabled:opacity-30"><ArrowUp className="w-3.5 h-3.5" /></button>
            <button type="button" aria-label={'Move ' + labels[provider] + ' down'} disabled={index === autoProviderOrder.length - 1} onClick={() => move(1)} className="p-1 ui-control rounded disabled:opacity-30"><ArrowDown className="w-3.5 h-3.5" /></button></div>;
        })}</div><p className="text-[11px] ui-text-muted">The first choice follows your saved order and configured provider readiness. Task-specific constraints or provider errors can move execution to a later fallback. Last Runtime records the engine that handled the most recent completed request. Priority is saved in this browser.</p>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {ENGINE_OPTIONS.map((opt) => {
          const isOllama = opt.mode === 'ollama-local';
          const active = isOllama
            ? preferredMode === 'ollama-local' || preferredMode === 'ollama-cloud'
            : preferredMode === opt.mode;
          const unavailable =
            (opt.mode === 'claude-code-cli' && status && !status.claudeCliAvailable) ||
            (opt.mode === 'openrouter-claude' && status && !status.openRouterConfigured) ||
            (opt.mode === 'anthropic-api' && status && !status.anthropicApiConfigured);

          if (isOllama) {
            return (
              <div key="ollama-engine" className={`text-left p-5 rounded-xl border transition-colors flex flex-col justify-between gap-3 ${active ? 'ui-accent-soft' : 'ui-surface'}`}>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Cpu className="w-4 h-4 ui-accent-text shrink-0" />
                      <span className="text-sm font-semibold ui-text-primary">Ollama</span>
                    </div>
                    {active && <span className="text-xs font-medium ui-accent-text flex items-center gap-1 shrink-0"><Check className="w-3.5 h-3.5" />Selected</span>}
                  </div>
                  <div className="text-[11px] font-mono ui-text-muted mt-1.5">{opt.subtitle}</div>
                  <p className="text-xs ui-text-secondary mt-2.5 leading-relaxed">{opt.detail}</p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" aria-pressed={preferredMode === 'ollama-local'} disabled={!status?.ollamaLocalConfigured} onClick={() => onChangeMode('ollama-local')} className={`min-w-0 rounded-lg border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${preferredMode === 'ollama-local' ? 'ui-accent-soft' : 'ui-control'}`}>
                    <span className="block text-xs font-semibold">Local</span>
                    <span className="block truncate text-[10px] ui-text-muted mt-1">{status?.ollamaLocalModel || 'Not configured'}</span>
                  </button>
                  <button type="button" aria-pressed={preferredMode === 'ollama-cloud'} disabled={!status?.ollamaCloudConfigured} onClick={() => onChangeMode('ollama-cloud')} className={`min-w-0 rounded-lg border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${preferredMode === 'ollama-cloud' ? 'ui-accent-soft' : 'ui-control'}`}>
                    <span className="block text-xs font-semibold">Cloud</span>
                    <span className="block truncate text-[10px] ui-text-muted mt-1">{status?.ollamaCloudConfigured ? status.ollamaCloudModel : 'Set OLLAMA_API_KEY'}</span>
                  </button>
                </div>
                {status && !status.ollamaLocalConfigured && <div className="text-[11px] ui-status-warn">Configure OLLAMA_BASE_URL and OLLAMA_LOCAL_MODEL.</div>}
              </div>
            );
          }

          return (
            <button key={opt.mode} type="button" onClick={() => onChangeMode(opt.mode)} className={`text-left p-5 rounded-xl border transition-colors flex flex-col justify-between gap-3 ${active ? 'ui-accent-soft' : 'ui-surface hover:ui-accent-border'}`}>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2"><Cpu className="w-4 h-4 ui-accent-text shrink-0" /><span className="text-sm font-semibold ui-text-primary">{opt.title}</span></div>
                  {active && <span className="text-xs font-medium ui-accent-text flex items-center gap-1 shrink-0"><Check className="w-3.5 h-3.5" />Selected</span>}
                </div>
                <div className="text-[11px] font-mono ui-text-muted mt-1.5">{opt.subtitle}</div>
                <p className="text-xs ui-text-secondary mt-2.5 leading-relaxed">{opt.detail}</p>
              </div>
              {unavailable && <div className="text-[11px] ui-status-warn pt-2 border-t ui-border">
                {opt.mode === 'claude-code-cli' && 'No local `claude` binary on PATH.'}
                {opt.mode === 'openrouter-claude' && 'Set OPENROUTER_API_KEY in .env.'}
                {opt.mode === 'anthropic-api' && 'Optional · ANTHROPIC_API_KEY not set.'}
              </div>}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-5 rounded-xl border ui-surface space-y-2"><h2 className="text-base font-semibold ui-text-primary">Web Search Provider</h2><div className="flex items-center justify-between gap-3"><span className="text-sm ui-text-primary">Tavily</span><span className={status?.tavilyConfigured ? 'text-xs ui-status-ok' : 'text-xs ui-text-muted'}>{status?.tavilyConfigured ? 'Configured' : 'Not configured'}</span></div><p className="text-xs ui-text-muted">Search providers are independent of AI providers. Additional search adapters can be added without changing the AI router.</p></div>
        <div className="p-5 rounded-xl border ui-surface space-y-2"><h2 className="text-base font-semibold ui-text-primary">Web Research Executor</h2><div className="flex items-center justify-between gap-3"><span className="text-sm ui-text-primary">Jarvis-managed research</span><span className="text-xs ui-status-ok">Active strategy</span></div><p className="text-xs ui-text-muted">Jarvis orchestrates queries, source extraction, comparison, and synthesis. Research execution is independent from the selected search provider.</p></div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-xl border ui-surface space-y-4">
          <h2 className="text-base font-semibold ui-text-primary">Host & LAN Connections</h2>
          <div className="divide-y ui-border text-xs">
            <div className="py-2.5 flex items-center justify-between gap-3">
              <span className="ui-text-muted">Ollama Local</span>
              <span className={status?.ollamaLocalConfigured ? 'ui-status-ok text-right' : 'ui-text-secondary text-right'}>
                {status?.ollamaLocalConfigured ? `${status.ollamaLocalModel} · ${status.ollamaLocalBaseUrl}` : 'Not configured'}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-3">
              <span className="ui-text-muted">Ollama Cloud</span>
              <span className={status?.ollamaCloudConfigured ? 'ui-status-ok text-right' : 'ui-text-secondary text-right'}>
                {status?.ollamaCloudConfigured ? `Ready · ${status.ollamaCloudModel}` : 'Set OLLAMA_API_KEY'}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="ui-text-muted">OpenRouter Agent</span>
              <span className={status?.openRouterConfigured ? 'ui-status-ok' : 'ui-text-secondary'}>
                {status?.openRouterConfigured
                  ? `Ready (${status.openRouterModel})`
                  : 'Optional · Set OPENROUTER_API_KEY'}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between"><span className="ui-text-muted">Tavily Web Search</span><span className={status?.tavilyConfigured ? 'ui-status-ok' : 'ui-text-secondary'}>{status?.tavilyConfigured ? 'Configured' : 'Set TAVILY_API_KEY'}</span></div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="ui-text-muted">Home Assistant LAN Bridge</span>
              <span
                className={
                  status?.homeAssistantLiveConfigured
                    ? 'ui-status-ok'
                    : status?.homeAssistantUrlConfigured
                      ? 'ui-status-warn'
                      : 'ui-text-secondary'
                }
              >
                {status?.homeAssistantLiveConfigured
                  ? 'Live Home Assistant connected'
                  : status?.homeAssistantUrlConfigured
                    ? 'URL set · Waiting for HOME_ASSISTANT_TOKEN'
                    : 'Local Stateful MCP Bridge'}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="ui-text-muted">Gemini Agent</span>
              <span className={status?.geminiConfigured ? 'ui-status-ok' : 'ui-status-warn'}>
                {status?.geminiConfigured ? 'Configured' : 'Configure GEMINI_API_KEY in Secrets'}
              </span>
            </div>
          </div>

          <p className="text-xs ui-text-muted leading-relaxed pt-2">
            Because private LAN addresses (such as <code className="ui-text-secondary">192.168.x.x</code>) are unreachable from the cloud preview sandbox, deploy this container on your LAN Docker host using the included{' '}
            <code className="ui-text-secondary">docker-compose.yml</code> or configure server-side API keys through environment secrets.
          </p>
        </div>

        <div className="p-5 rounded-xl border ui-surface space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 ui-accent-text" />
              <h2 className="text-base font-semibold ui-text-primary">
                Generated Claude Code .mcp.json
              </h2>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="px-3 py-1.5 text-xs font-medium rounded-md border ui-control flex items-center gap-1.5"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 ui-status-ok" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copied ? 'Copied' : 'Copy JSON'}</span>
            </button>
          </div>
          <pre className="p-4 rounded-lg border ui-code text-xs font-mono overflow-x-auto max-h-60">
            <code>{configText}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
