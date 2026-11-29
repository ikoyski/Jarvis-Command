import { Play, Plus, Server, Trash2, Wrench } from 'lucide-react';
import { useState } from 'react';
import type { McpServerSummary, ToolExecutionLog } from '../types/assistant.ts';

interface McpHubViewProps {
  servers: McpServerSummary[];
  recentLogs: ToolExecutionLog[];
  onRefresh: () => Promise<void>;
  onCallTool: (toolName: string, args: Record<string, unknown>) => Promise<unknown>;
}

export function McpHubView({ servers, recentLogs, onRefresh, onCallTool }: McpHubViewProps) {
  const [name, setName] = useState('');
  const [transport, setTransport] = useState<'streamable-http' | 'sse' | 'stdio-config'>(
    'streamable-http'
  );
  const [url, setUrl] = useState('');
  const [bearerToken, setBearerToken] = useState('');
  const [command, setCommand] = useState('npx');
  const [argsText, setArgsText] = useState('-y @modelcontextprotocol/server-filesystem /workspace');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const allTools = servers.flatMap((s) => s.tools);
  const [selectedToolName, setSelectedToolName] = useState<string>(
    allTools[0]?.name || 'ha_list_entities'
  );
  const [toolArgsJson, setToolArgsJson] = useState<string>('{}');
  const [toolResult, setToolResult] = useState<string | null>(null);
  const [runningTool, setRunningTool] = useState(false);

  const handleAddServer = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const payload =
        transport === 'stdio-config'
          ? {
              name,
              transport,
              command,
              args: argsText
                .split(/\s+/)
                .map((s) => s.trim())
                .filter(Boolean),
            }
          : {
              name,
              transport,
              url,
              bearerToken: bearerToken.trim() || undefined,
            };

      const res = await fetch('/api/mcp/servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to add MCP server.');
      }
      setName('');
      setUrl('');
      setBearerToken('');
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to connect MCP server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteServer = async (id: string) => {
    await fetch(`/api/mcp/servers/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await onRefresh();
  };

  const handleRunTool = async () => {
    setRunningTool(true);
    setToolResult(null);
    try {
      const parsed = JSON.parse(toolArgsJson || '{}') as Record<string, unknown>;
      const res = await onCallTool(selectedToolName, parsed);
      setToolResult(JSON.stringify(res, null, 2));
    } catch (err) {
      setToolResult(
        JSON.stringify(
          { error: err instanceof Error ? err.message : 'Invalid JSON arguments' },
          null,
          2
        )
      );
    } finally {
      setRunningTool(false);
    }
  };

  return (
    <div className="max-w-[1200px] mx-auto space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-2xl font-semibold text-slate-100">MCP Server Hub</h1>
          <p className="text-sm text-slate-400 mt-1">
            Connect Model Context Protocol servers, inspect discovered tools, and execute live RPC calls.
          </p>
        </div>
        <div className="text-xs text-slate-400 tabular-nums">
          <span>{servers.length} servers</span>
          <span aria-hidden="true" className="mx-2">·</span>
          <span>{allTools.length} active tools</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          {servers.map((srv) => (
            <div
              key={srv.id}
              className="p-5 rounded-xl border border-slate-800/80 bg-[#0F1521]"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <Server className="w-4 h-4 text-sky-400 shrink-0" />
                    <h2 className="text-base font-semibold text-slate-100">{srv.name}</h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-1">
                    <span
                      className={
                        srv.status === 'connected'
                          ? 'text-emerald-400 font-medium'
                          : srv.status === 'error'
                            ? 'text-red-400 font-medium'
                            : 'text-amber-300 font-medium'
                      }
                    >
                      {srv.status === 'connected'
                        ? 'Connected'
                        : srv.status === 'error'
                          ? 'Connection Error'
                          : 'CLI Config Only'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{srv.transport}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{srv.tools.length} tools</span>
                  </div>
                  <p className="text-xs text-slate-300 mt-2">{srv.description}</p>
                  {srv.url && (
                    <div className="text-xs font-mono text-slate-400 mt-1 truncate">{srv.url}</div>
                  )}
                  {srv.command && (
                    <div className="text-xs font-mono text-slate-400 mt-1">
                      {srv.command} {(srv.args || []).join(' ')}
                    </div>
                  )}
                </div>

                {srv.transport !== 'builtin' && (
                  <button
                    type="button"
                    aria-label={`Remove ${srv.name}`}
                    onClick={() => handleDeleteServer(srv.id)}
                    className="p-2 rounded-lg border border-slate-800 text-slate-400 hover:text-red-300 hover:border-red-500/40 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              {srv.tools.length > 0 && (
                <div className="mt-4 pt-3 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {srv.tools.map((tool) => (
                    <button
                      key={tool.name}
                      type="button"
                      onClick={() => {
                        setSelectedToolName(tool.name);
                        setToolArgsJson('{}');
                      }}
                      className="text-left p-2.5 rounded-lg border border-slate-800 bg-slate-900/50 hover:border-sky-500/50 transition-colors"
                    >
                      <div className="text-xs font-mono text-sky-300">{tool.name}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-2">
                        {tool.description}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="space-y-6">
          <form
            onSubmit={handleAddServer}
            className="p-5 rounded-xl border border-slate-800/80 bg-[#0F1521] space-y-4"
          >
            <div className="flex items-center gap-2">
              <Plus className="w-4 h-4 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-100">Add MCP Server</h2>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Server Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. home-assistant-cloud"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-700 bg-slate-900 text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Transport Type
              </label>
              <select
                value={transport}
                onChange={(e) =>
                  setTransport(e.target.value as 'streamable-http' | 'sse' | 'stdio-config')
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-700 bg-slate-900 text-slate-100 focus:outline-none focus:border-sky-500"
              >
                <option value="streamable-http">Streamable HTTP (Remote MCP)</option>
                <option value="sse">SSE Endpoint (Remote MCP)</option>
                <option value="stdio-config">Stdio Entry (Claude Code .mcp.json)</option>
              </select>
            </div>

            {transport === 'stdio-config' ? (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Command
                  </label>
                  <input
                    type="text"
                    required
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-700 bg-slate-900 text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Arguments
                  </label>
                  <input
                    type="text"
                    value={argsText}
                    onChange={(e) => setArgsText(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-700 bg-slate-900 text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Public HTTPS MCP URL
                  </label>
                  <input
                    type="url"
                    required
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://mcp.example.com/mcp"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-700 bg-slate-900 text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Bearer Token (Optional)
                  </label>
                  <input
                    type="password"
                    value={bearerToken}
                    onChange={(e) => setBearerToken(e.target.value)}
                    placeholder="Stored in server memory only"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-700 bg-slate-900 text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
              </>
            )}

            {formError && (
              <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg p-2.5">
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full px-4 py-2 text-xs font-medium rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Connecting...' : 'Connect MCP Server'}
            </button>
          </form>

          <div className="p-5 rounded-xl border border-slate-800/80 bg-[#0F1521] space-y-4">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-100">Direct Tool Runner</h2>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Tool</label>
              <select
                value={selectedToolName}
                onChange={(e) => setSelectedToolName(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-700 bg-slate-900 text-slate-100 focus:outline-none focus:border-sky-500"
              >
                {allTools.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name} ({t.serverId})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                JSON Arguments
              </label>
              <textarea
                rows={4}
                value={toolArgsJson}
                onChange={(e) => setToolArgsJson(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-700 bg-slate-900 text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </div>

            <button
              type="button"
              disabled={runningTool || allTools.length === 0}
              onClick={handleRunTool}
              className="w-full px-4 py-2 text-xs font-medium rounded-lg border border-sky-500/50 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25 disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{runningTool ? 'Running Tool...' : 'Execute MCP Tool'}</span>
            </button>

            {toolResult && (
              <pre className="p-3 rounded-lg border border-slate-800 bg-[#080C14] text-[11px] font-mono text-slate-200 overflow-x-auto max-h-56">
                <code>{toolResult}</code>
              </pre>
            )}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800/80 bg-[#0F1521] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">MCP Execution Audit Log</h2>
          <span className="text-xs text-slate-400 tabular-nums">{recentLogs.length} entries</span>
        </div>
        {recentLogs.length === 0 ? (
          <div className="p-6 text-xs text-slate-400">
            No MCP tool executions recorded yet. Issue a voice command or run a tool above.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/70 text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Tool</th>
                  <th className="px-4 py-2.5 font-medium">Server</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium text-right">Duration</th>
                  <th className="px-4 py-2.5 font-medium">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {recentLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-2.5 font-mono text-sky-300">{log.toolName}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-300">{log.serverId}</td>
                    <td
                      className={`px-4 py-2.5 font-medium ${
                        log.status === 'ok' ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {log.status === 'ok' ? 'Success' : 'Error'}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-right text-slate-300">
                      {log.durationMs} ms
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-400">
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
