import { Check, Copy, Terminal } from 'lucide-react';
import { useState } from 'react';

interface ClaudeCodeConfigPanelProps {
  config: Record<string, unknown>;
}

export function ClaudeCodeConfigPanel({ config }: ClaudeCodeConfigPanelProps) {
  const [copied, setCopied] = useState(false);
  const configText = JSON.stringify(config, null, 2);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(configText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard access may be unavailable in an insecure or restricted context.
    }
  };

  return (
    <section
      aria-labelledby="claude-code-config-heading"
      className="p-5 rounded-xl border ui-surface space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 ui-accent-text shrink-0" />
            <h2
              id="claude-code-config-heading"
              className="text-base font-semibold ui-text-primary"
            >
              Claude Code Configuration
            </h2>
          </div>
          <p className="text-xs ui-text-muted mt-1">
            Generate a .mcp.json using the MCP servers currently registered in Jarvis.
          </p>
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
    </section>
  );
}
