import { ArrowDown, ArrowUp, Check, Cpu } from 'lucide-react';
import { getOllamaWorkerIdFromRoute, normalizeAgentRuntimeLabel, type AutoAiProviderId } from '../types/providers.ts';
import type { AgentEngineStatus, EngineMode } from '../types/assistant.ts';

interface EngineConfigViewProps {
  status: AgentEngineStatus | null;
  preferredMode: EngineMode;
  onChangeMode: (mode: EngineMode) => void;
  autoProviderOrder: AutoAiProviderId[];
  onChangeAutoProviderOrder: (order: AutoAiProviderId[]) => void;
  manualOllamaWorkerId: string;
  onChangeManualOllamaWorkerId: (workerId: string) => void;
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
    mode: 'ollama',
    title: 'Ollama Agent',
    subtitle: 'Ordered Cloud and LAN worker registry',
    detail: 'Manual mode pins requests to the Ollama worker selected below and does not fall back to another worker. The selected model must support tool calling.',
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
  onChangeMode,
  autoProviderOrder,
  onChangeAutoProviderOrder,
  manualOllamaWorkerId,
  onChangeManualOllamaWorkerId,
  lastRuntime,
}: EngineConfigViewProps) {
  return (
    <div className="w-full min-w-0 space-y-8">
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
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-base font-semibold ui-text-primary">Auto AI Provider Router</h2><p className="text-xs ui-text-muted mt-1">Choose the order Jarvis tries AI providers and individual Ollama workers when Agent Engine is set to Auto.</p></div>
          <span className={preferredMode === 'auto' ? 'text-xs ui-status-ok' : 'text-xs ui-text-muted'}>{preferredMode === 'auto' ? 'Automatic routing active' : 'Manual provider selected'}</span></div>
        <div className="space-y-2">{autoProviderOrder.map((provider, index) => {
          const workerId = getOllamaWorkerIdFromRoute(provider);
          const worker = workerId
            ? status?.ollamaWorkers.find((item) => item.id === workerId)
            : undefined;
          const labels: Record<string, string> = {
            'claude-code-cli': 'Claude Code CLI Agent',
            'openrouter-claude': 'OpenRouter Agent',
            'ollama': 'Ollama Agent',
            'anthropic-api': 'Anthropic API Agent',
            'gemini-mcp': 'Gemini Agent',
          };
          const label = worker?.name || (workerId ? 'Ollama worker (' + workerId + ')' : labels[provider] || provider);
          const configured = worker
            ? worker.configured
            : provider === 'claude-code-cli'
              ? Boolean(status?.claudeCliAvailable)
              : provider === 'openrouter-claude'
                ? Boolean(status?.openRouterConfigured)
                : provider === 'ollama'
                  ? Boolean(status?.ollamaConfigured)
                  : provider === 'anthropic-api'
                    ? Boolean(status?.anthropicApiConfigured)
                    : provider === 'gemini-mcp'
                      ? Boolean(status?.geminiConfigured)
                      : false;
          const move = (direction: -1 | 1) => { const next = [...autoProviderOrder]; const target = index + direction; if (target < 0 || target >= next.length) return; [next[index], next[target]] = [next[target], next[index]]; onChangeAutoProviderOrder(next); };
          return <div key={provider} className="flex items-center gap-3 rounded-lg border ui-border px-3 py-2"><span className="w-5 text-xs font-mono ui-text-muted">{index + 1}.</span><span className="flex-1 min-w-0"><span className="block text-sm ui-text-primary">{label}</span>{worker && <span className="block text-[10px] ui-text-muted">{worker.kind === 'cloud' ? 'Ollama Cloud' : 'Ollama LAN'} · {worker.model}</span>}</span>
            <span className={configured ? 'text-[10px] ui-status-ok' : 'text-[10px] ui-text-muted'}>{configured ? 'Configured' : 'Unavailable'}</span>
            <button type="button" aria-label={'Move ' + label + ' up'} disabled={index === 0} onClick={() => move(-1)} className="p-1 ui-control rounded disabled:opacity-30"><ArrowUp className="w-3.5 h-3.5" /></button>
            <button type="button" aria-label={'Move ' + label + ' down'} disabled={index === autoProviderOrder.length - 1} onClick={() => move(1)} className="p-1 ui-control rounded disabled:opacity-30"><ArrowDown className="w-3.5 h-3.5" /></button></div>;
        })}</div><p className="text-[11px] ui-text-muted">Each Ollama worker has its own place in this shared priority list. If a worker fails, Jarvis continues to the next entry. Offline, cloud providers are skipped and local Ollama workers retain their relative saved order. Last Runtime records the engine that handled the most recent completed request. Priority is saved in this browser.</p>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {ENGINE_OPTIONS.map((opt) => {
          const active = preferredMode === opt.mode;
          const unavailable =
            (opt.mode === 'claude-code-cli' && status && !status.claudeCliAvailable) ||
            (opt.mode === 'ollama' && status && !status.ollamaConfigured) ||
            (opt.mode === 'openrouter-claude' && status && !status.openRouterConfigured) ||
            (opt.mode === 'anthropic-api' && status && !status.anthropicApiConfigured);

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
                {opt.mode === 'ollama' && (status?.ollamaConfigurationError || 'No configured Ollama workers. Configure OLLAMA_WORKERS in the private .env.')}
                {opt.mode === 'openrouter-claude' && 'Set OPENROUTER_API_KEY in .env.'}
                {opt.mode === 'anthropic-api' && 'Optional · ANTHROPIC_API_KEY not set.'}
              </div>}
            </button>
          );
        })}
      </div>

      {preferredMode === 'ollama' && (
        <section className="p-5 rounded-xl border ui-surface space-y-3">
          <div>
            <h2 className="text-base font-semibold ui-text-primary">Manual Ollama Worker</h2>
            <p className="text-xs ui-text-muted mt-1">
              Manual mode sends requests only to the selected worker. It will not fall back to another Ollama worker or AI provider if that worker fails.
            </p>
          </div>
          <label htmlFor="manual-ollama-worker" className="block text-xs ui-text-secondary">Selected model worker</label>
          <select
            id="manual-ollama-worker"
            value={manualOllamaWorkerId}
            onChange={(event) => onChangeManualOllamaWorkerId(event.target.value)}
            className="w-full rounded-lg border ui-border ui-control px-3 py-2 text-sm ui-text-primary"
            disabled={!status?.ollamaWorkers.length}
          >
            {!status?.ollamaWorkers.length && <option value="">No Ollama workers configured</option>}
            {status?.ollamaWorkers.map((worker) => {
              const eligible = worker.configured
                && (status?.internetConnectivity !== 'offline' || worker.kind === 'local');
              return (
                <option key={worker.id} value={worker.id} disabled={!eligible}>
                  {worker.name} — {worker.model}{eligible ? '' : ' (unavailable)'}
                </option>
              );
            })}
          </select>
          {status?.ollamaWorkers.find((worker) => worker.id === manualOllamaWorkerId) && (
            <p className="text-[11px] ui-text-muted">
              {status?.ollamaWorkers.find((worker) => worker.id === manualOllamaWorkerId)?.baseUrl}
              {status?.internetConnectivity === 'offline' && status?.ollamaWorkers.find((worker) => worker.id === manualOllamaWorkerId)?.kind === 'cloud'
                ? ' · Cloud workers are unavailable while internet connectivity is offline.'
                : ''}
            </p>
          )}
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-5 rounded-xl border ui-surface space-y-2"><h2 className="text-base font-semibold ui-text-primary">Web Search Provider</h2><div className="flex items-center justify-between gap-3"><span className="text-sm ui-text-primary">Tavily</span><span className={status?.tavilyConfigured ? 'text-xs ui-status-ok' : 'text-xs ui-text-muted'}>{status?.tavilyConfigured ? 'Configured' : 'Not configured'}</span></div><p className="text-xs ui-text-muted">Search providers are independent of AI providers. Additional search adapters can be added without changing the AI router.</p></div>
        <div className="p-5 rounded-xl border ui-surface space-y-2"><h2 className="text-base font-semibold ui-text-primary">Web Research Executor</h2><div className="flex items-center justify-between gap-3"><span className="text-sm ui-text-primary">Jarvis-managed research</span><span className="text-xs ui-status-ok">Active strategy</span></div><p className="text-xs ui-text-muted">Jarvis orchestrates queries, source extraction, comparison, and synthesis. Research execution is independent from the selected search provider.</p></div>
      </div>

      <div className="w-full">
        <div className="p-5 rounded-xl border ui-surface space-y-4">
          <h2 className="text-base font-semibold ui-text-primary">Host & LAN Connections</h2>
          <div className="divide-y ui-border text-xs">
            <div className="py-2.5 flex items-center justify-between gap-3">
              <span className="ui-text-muted">Internet Connectivity</span>
              <span className={
                status?.internetConnectivity === 'online'
                  ? 'ui-status-ok'
                  : status?.internetConnectivity === 'offline'
                    ? 'ui-status-warn'
                    : 'ui-text-secondary'
              }>
                {status?.internetConnectivity === 'online'
                  ? 'Online · Cloud and LAN workers eligible'
                  : status?.internetConnectivity === 'offline'
                    ? status.ollamaWorkers.some((worker) => worker.kind === 'local' && worker.configured)
                      ? 'Offline · local Ollama workers eligible'
                      : 'Offline · no configured local Ollama worker'
                    : 'Checking connectivity'}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-3">
              <span className="ui-text-muted">Ollama worker registry</span>
              <span className={status?.ollamaConfigured ? 'ui-status-ok text-right' : 'ui-text-secondary text-right'}>
                {status?.ollamaConfigured ? `${status.ollamaWorkers.filter((worker) => worker.configured).length} configured worker(s)` : status?.ollamaConfigurationError || 'Not configured'}
              </span>
            </div>
            {status?.ollamaWorkers.map((worker) => (
              <div key={worker.id} className="py-2.5 flex items-start justify-between gap-3">
                <span className="ui-text-muted">{worker.name} · {worker.kind === 'cloud' ? 'Cloud' : 'LAN'}</span>
                <span className={worker.configured ? 'ui-status-ok text-right' : 'ui-text-secondary text-right'}>
                  {worker.configured ? `${worker.model} · ${worker.baseUrl}` : worker.detail || 'Not configured'}
                </span>
              </div>
            ))}
            {status?.ollamaConfigurationError && (
              <div className="py-2.5 ui-status-warn">{status.ollamaConfigurationError}</div>
            )}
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

      </div>
    </div>
  );
}
