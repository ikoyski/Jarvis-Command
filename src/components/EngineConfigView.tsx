import { Check, Copy, Cpu, Palette, Terminal } from 'lucide-react';
import { useState } from 'react';
import { THEME_OPTIONS, type ThemeId } from '../config/themes.ts';
import type { AgentEngineStatus, EngineMode } from '../types/assistant.ts';

interface EngineConfigViewProps {
  status: AgentEngineStatus | null;
  preferredMode: EngineMode;
  claudeMcpConfig: Record<string, unknown>;
  activeTheme: ThemeId;
  onChangeMode: (mode: EngineMode) => void;
  onChangeTheme: (theme: ThemeId) => void;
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
  activeTheme,
  onChangeMode,
  onChangeTheme,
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
            Agent Engine & Console Theme
          </h1>
          <p className="text-sm ui-text-muted mt-1">
            Route voice commands to your LAN Claude Code container, OpenRouter, or Gemini 4, and customize the interface theme.
          </p>
        </div>
        {status && (
          <div className="text-xs ui-text-secondary">
            Effective Runtime:{' '}
            <span className="ui-accent-text font-medium">{status.effectiveEngine}</span>
          </div>
        )}
      </div>

      <div className="p-5 rounded-xl border ui-surface space-y-4">
        <div className="flex items-center gap-2">
          <Palette className="w-4 h-4 ui-accent-text" />
          <h2 className="text-base font-semibold ui-text-primary">Console Theme</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {THEME_OPTIONS.map((t) => {
            const isSelected = activeTheme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeTheme(t.id)}
                className={`text-left p-3.5 rounded-lg border transition-colors flex flex-col justify-between gap-2 ${
                  isSelected ? 'ui-accent-soft' : 'ui-subsurface hover:ui-accent-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold ui-text-primary">{t.label}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 ui-accent-text shrink-0" />}
                </div>
                <p className="text-[11px] ui-text-muted leading-snug">{t.description}</p>
              </button>
            );
          })}
        </div>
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
                active ? 'ui-accent-soft' : 'ui-surface hover:ui-accent-border'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 ui-accent-text shrink-0" />
                    <span className="text-sm font-semibold ui-text-primary">{opt.title}</span>
                  </div>
                  {active && (
                    <span className="text-xs font-medium ui-accent-text flex items-center gap-1 shrink-0">
                      <Check className="w-3.5 h-3.5" />
                      Selected
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono ui-text-muted mt-1.5">{opt.subtitle}</div>
                <p className="text-xs ui-text-secondary mt-2.5 leading-relaxed">{opt.detail}</p>
              </div>

              {unavailable && (
                <div className="text-[11px] ui-status-warn pt-2 border-t ui-border">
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
        <div className="p-5 rounded-xl border ui-surface space-y-4">
          <h2 className="text-base font-semibold ui-text-primary">Host & LAN Connections</h2>
          <div className="divide-y ui-border text-xs">
            <div className="py-2.5 flex items-center justify-between">
              <span className="ui-text-muted">Claude Code Docker / LAN Bridge</span>
              <span
                className={
                  status?.claudeBridgeConfigured || status?.claudeDockerContainer
                    ? 'ui-status-ok'
                    : 'ui-text-secondary'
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
              <span className="ui-text-muted">OpenRouter Claude</span>
              <span className={status?.openRouterConfigured ? 'ui-status-ok' : 'ui-text-secondary'}>
                {status?.openRouterConfigured
                  ? `Ready (${status.openRouterModel})`
                  : 'Optional · Set OPENROUTER_API_KEY'}
              </span>
            </div>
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
              <span className="ui-text-muted">Gemini Agent & Voice TTS</span>
              <span className={status?.geminiConfigured ? 'ui-status-ok' : 'ui-status-warn'}>
                {status?.geminiConfigured ? 'Ready' : 'Configure GEMINI_API_KEY in Secrets'}
              </span>
            </div>
          </div>

          <p className="text-xs ui-text-muted leading-relaxed pt-2">
            Because private LAN addresses (such as <code className="ui-text-secondary">192.168.x.x</code>) are unreachable from the cloud preview sandbox, deploy this container on your LAN Docker host using the included{' '}
            <code className="ui-text-secondary">docker-compose.yml</code> or expose your bridge/OpenRouter key via environment secrets.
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
