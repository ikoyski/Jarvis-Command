import { Check, Copy, Cpu, Terminal } from 'lucide-react';
import { useState } from 'react';
import type { AgentEngineStatus, EngineMode } from '../types/assistant.ts';

interface EngineConfigViewProps {
  status: AgentEngineStatus | null;
  preferredMode: EngineMode;
  claudeMcpConfig: Record<string, unknown>;
  onChangeMode: (mode: EngineMode) => void;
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
    subtitle: 'CLI -> Docker/LAN Bridge -> OpenRouter -> Anthropic -> Gemini 4',
    detail:
      'Routes automatically to local Claude Code CLI, your LAN Claude Code Docker container or HTTP bridge, OpenRouter Claude, or the built-in Gemini 4 + MCP Orchestrator.',
  },
  {
    mode: 'claude-docker-bridge',
    title: 'Claude Code Docker / LAN Bridge',
    subtitle: 'CLAUDE_CODE_BRIDGE_URL or CLAUDE_CODE_DOCKER_CONTAINER',
    detail:
      'Connects to a Claude Code container running on your LAN via an HTTP bridge or via `docker exec` when hosted on the same Docker node.',
  },
  {
    mode: 'openrouter-claude',
    title: 'OpenRouter (Claude Models)',
    subtitle: 'OPENROUTER_API_KEY + OPENROUTER_MODEL',
    detail:
      'Calls Claude Sonnet/Opus through OpenRouter with full MCP tool calling and dynamic WebUI rendering, without needing an Anthropic API key.',
  },
  {
    mode: 'claude-code-cli',
    title: 'Local Claude Code CLI',
    subtitle: 'Headless `claude -p --output-format json --mcp-config`',
    detail:
      'Spawns the `claude` binary directly on the host machine with generated MCP server configuration.',
  },
  {
    mode: 'anthropic-api',
    title: 'Anthropic Claude API',
    subtitle: 'Direct `/v1/messages` + Server MCP Tool Loop',
    detail:
      'Connects directly to Anthropic Messages API using server-side ANTHROPIC_API_KEY.',
  },
  {
    mode: 'gemini-mcp',
    title: 'Gemini 4 + MCP Orchestrator',
    subtitle: 'Built-in `gemini-4-hydrogen` + MCP SDK',
    detail:
      'Zero-config server-side tool loop wired to every connected MCP server and dynamic WebUI canvas.',
  },
];

export function EngineConfigView({
  status,
  preferredMode,
  claudeMcpConfig,
  onChangeMode,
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
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-2xl font-semibold text-slate-100">
            Agent Engine & LAN Docker Bridge
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Route voice commands to your LAN Claude Code Docker container, OpenRouter, or the built-in MCP orchestrator.
          </p>
        </div>
        {status && (
          <div className="text-xs text-slate-300">
            Effective Runtime:{' '}
            <span className="text-sky-300 font-medium">{status.effectiveEngine}</span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {ENGINE_OPTIONS.map((opt) => {
          const active = preferredMode === opt.mode;
          const unavailable =
            (opt.mode === 'claude-code-cli' && status && !status.claudeCliAvailable) ||
            (opt.mode === 'claude-docker-bridge' &&
              status &&
              !status.claudeBridgeConfigured &&
              !status.claudeDockerContainer) ||
            (opt.mode === 'openrouter-claude' && status && !status.openRouterConfigured) ||
            (opt.mode === 'anthropic-api' && status && !status.anthropicApiConfigured);

          return (
            <button
              key={opt.mode}
              type="button"
              onClick={() => onChangeMode(opt.mode)}
              className={`text-left p-5 rounded-xl border transition-colors flex flex-col justify-between gap-3 ${
                active
                  ? 'bg-sky-500/[0.07] border-sky-500/60'
                  : 'bg-[#0F1521] border-slate-800/80 hover:border-slate-700'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-sky-400 shrink-0" />
                    <span className="text-sm font-semibold text-slate-100">{opt.title}</span>
                  </div>
                  {active && (
                    <span className="text-xs font-medium text-sky-300 flex items-center gap-1 shrink-0">
                      <Check className="w-3.5 h-3.5" />
                      Selected
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-slate-400 mt-1.5">{opt.subtitle}</div>
                <p className="text-xs text-slate-300 mt-2.5 leading-relaxed">{opt.detail}</p>
              </div>

              {unavailable && (
                <div className="text-[11px] text-amber-300 pt-2 border-t border-slate-800/80">
                  {opt.mode === 'claude-code-cli' && 'No local `claude` binary on PATH.'}
                  {opt.mode === 'claude-docker-bridge' &&
                    'Set CLAUDE_CODE_BRIDGE_URL or CLAUDE_CODE_DOCKER_CONTAINER in env.'}
                  {opt.mode === 'openrouter-claude' &&
                    'Set OPENROUTER_API_KEY in Settings -> Secrets or .env.'}
                  {opt.mode === 'anthropic-api' && 'Optional · ANTHROPIC_API_KEY not set.'}
                </div>
              )}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-xl border border-slate-800/80 bg-[#0F1521] space-y-4">
          <h2 className="text-base font-semibold text-slate-100">Host & LAN Connections</h2>
          <div className="divide-y divide-slate-800/80 text-xs">
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-slate-400">Claude Code Docker / LAN Bridge</span>
              <span
                className={
                  status?.claudeBridgeConfigured || status?.claudeDockerContainer
                    ? 'text-emerald-400'
                    : 'text-slate-300'
                }
              >
                {status?.claudeBridgeConfigured
                  ? 'Connected via CLAUDE_CODE_BRIDGE_URL'
                  : status?.claudeDockerContainer
                    ? `Docker container: ${status.claudeDockerContainer}`
                    : 'Not configured'}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-slate-400">OpenRouter Claude</span>
              <span className={status?.openRouterConfigured ? 'text-emerald-400' : 'text-slate-300'}>
                {status?.openRouterConfigured
                  ? `Ready (${status.openRouterModel})`
                  : 'Optional · Set OPENROUTER_API_KEY'}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-slate-400">Home Assistant LAN Bridge</span>
              <span
                className={
                  status?.homeAssistantLiveConfigured
                    ? 'text-emerald-400'
                    : status?.homeAssistantUrlConfigured
                      ? 'text-amber-300'
                      : 'text-slate-300'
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
              <span className="text-slate-400">Gemini Agent & Voice TTS</span>
              <span className={status?.geminiConfigured ? 'text-emerald-400' : 'text-amber-300'}>
                {status?.geminiConfigured ? 'Ready' : 'Configure GEMINI_API_KEY in Secrets'}
              </span>
            </div>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed pt-2">
            Because private LAN addresses (such as <code className="text-slate-200">192.168.x.x</code>) are unreachable from the cloud preview sandbox, deploy this container on your LAN Docker host using the included{' '}
            <code className="text-slate-200">docker-compose.yml</code> or expose your bridge/OpenRouter key via environment secrets.
          </p>
        </div>

        <div className="p-5 rounded-xl border border-slate-800/80 bg-[#0F1521] space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-100">
                Generated Claude Code .mcp.json
              </h2>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-500/60 flex items-center gap-1.5"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copied ? 'Copied' : 'Copy JSON'}</span>
            </button>
          </div>
          <pre className="p-4 rounded-lg border border-slate-800 bg-[#080C14] text-xs font-mono text-slate-200 overflow-x-auto max-h-60">
            <code>{configText}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
