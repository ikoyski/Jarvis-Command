import { ChevronDown, KeyRound, Play, Plus, RefreshCw, Server, Trash2, Wrench } from 'lucide-react';
import { ClaudeCodeConfigPanel } from './ClaudeCodeConfigPanel.tsx';
import { MediaStackConfigPanel } from './MediaStackConfigPanel.tsx';
import { Fragment, useEffect, useState } from 'react';
import type { McpServerSummary, ToolExecutionLog } from '../types/assistant.ts';
import {
  GOOGLE_WORKSPACE_OAUTH_ISSUER,
  GOOGLE_WORKSPACE_SERVICES,
  getGoogleWorkspaceServiceById,
  isGoogleWorkspaceServiceUrl,
  type GoogleWorkspaceServiceId,
} from '../config/googleWorkspace.ts';

interface McpHubViewProps {
  servers: McpServerSummary[];
  recentLogs: ToolExecutionLog[];
  claudeMcpConfig: Record<string, unknown>;
  onRefresh: () => Promise<void>;
  onCallTool: (toolName: string, args: Record<string, unknown>) => Promise<unknown>;
}

export function McpHubView({ servers, recentLogs, claudeMcpConfig, onRefresh, onCallTool }: McpHubViewProps) {
  const [name, setName] = useState('');
  const [transport, setTransport] = useState<
    'streamable-http' | 'stateless-http' | 'sse' | 'stdio-config'
  >('streamable-http');
  const [url, setUrl] = useState('');
  const [bearerToken, setBearerToken] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [authMode, setAuthMode] = useState<'headers' | 'oauth'>('headers');
  const [workspaceServiceId, setWorkspaceServiceId] = useState<GoogleWorkspaceServiceId>('calendar');
  const [includeOptionalWorkspaceScopes, setIncludeOptionalWorkspaceScopes] = useState(false);
  const [workspaceOAuthClientId, setWorkspaceOAuthClientId] = useState('');
  const [workspaceOAuthClientSecret, setWorkspaceOAuthClientSecret] = useState('');
  const [workspaceOAuthConfigured, setWorkspaceOAuthConfigured] = useState(false);
  const [workspaceOAuthRedirectUri, setWorkspaceOAuthRedirectUri] = useState('');
  const [savingWorkspaceOAuth, setSavingWorkspaceOAuth] = useState(false);
  const [workspaceOAuthError, setWorkspaceOAuthError] = useState<string | null>(null);
  const selectedWorkspaceService = getGoogleWorkspaceServiceById(workspaceServiceId);
  const isWorkspaceOAuthUrl = isGoogleWorkspaceServiceUrl(url);
  const [oauthIssuer, setOauthIssuer] = useState('');
  const [oauthScope, setOauthScope] = useState('');
  const [oauthClientId, setOauthClientId] = useState('');
  const [oauthClientSecret, setOauthClientSecret] = useState('');
  const [headerMode, setHeaderMode] = useState<'auto' | 'cloudflare-access' | 'custom'>('auto');
  const [customHeadersText, setCustomHeadersText] = useState('');
  const [command, setCommand] = useState('npx');
  const [argsText, setArgsText] = useState('-y @modelcontextprotocol/server-filesystem /workspace');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [connectionActions, setConnectionActions] = useState<Record<string, 'retry' | 'reauthorize' | null>>({});
  const [connectionActionErrors, setConnectionActionErrors] = useState<Record<string, string>>({});
  const [expandedToolServers, setExpandedToolServers] = useState<Record<string, boolean>>({});

  const allTools = servers.flatMap((s) => s.tools);
  const getServerGroup = (server: McpServerSummary) =>
    server.transport === 'builtin' ? 'builtin' : server.integrationGroup || 'custom';
  const groupOrder = { builtin: 0, 'google-workspace': 1, custom: 2 } as const;
  const orderedServers = [...servers].sort(
    (a, b) => groupOrder[getServerGroup(a)] - groupOrder[getServerGroup(b)]
  );
  const [selectedToolName, setSelectedToolName] = useState<string>(
    allTools[0]?.name || ''
  );
  const [toolArgsJson, setToolArgsJson] = useState<string>('{}');
  const [toolResult, setToolResult] = useState<string | null>(null);
  const [runningTool, setRunningTool] = useState(false);

  useEffect(() => {
    if (allTools.length === 0) {
      if (selectedToolName !== '') setSelectedToolName('');
      return;
    }
    if (!allTools.some((tool) => tool.name === selectedToolName)) {
      setSelectedToolName(allTools[0].name);
    }
  }, [allTools, selectedToolName]);

  useEffect(() => {
    let cancelled = false;
    const loadWorkspaceOAuthClient = async () => {
      try {
        const response = await fetch('/api/mcp/google-workspace/oauth-client');
        const data = await response.json() as { configured?: boolean; clientId?: string; redirectUri?: string };
        if (!response.ok) throw new Error('Unable to load Google Workspace OAuth settings.');
        if (cancelled) return;
        setWorkspaceOAuthConfigured(data.configured === true);
        setWorkspaceOAuthClientId(data.clientId || '');
        setWorkspaceOAuthRedirectUri(data.redirectUri || '');
      } catch (error) {
        if (!cancelled) setWorkspaceOAuthError(
          error instanceof Error ? error.message : 'Unable to load Google Workspace OAuth settings.'
        );
      }
    };
    void loadWorkspaceOAuthClient();
    return () => { cancelled = true; };
  }, []);

  const handleSaveWorkspaceOAuthClient = async () => {
    setSavingWorkspaceOAuth(true);
    setWorkspaceOAuthError(null);
    try {
      const response = await fetch('/api/mcp/google-workspace/oauth-client', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: workspaceOAuthClientId,
          clientSecret: workspaceOAuthClientSecret,
        }),
      });
      const data = await response.json() as { configured?: boolean; clientId?: string; redirectUri?: string; error?: string };
      if (!response.ok || !data.configured || !data.clientId) {
        throw new Error(data.error || 'Unable to save Google Workspace OAuth settings.');
      }
      setWorkspaceOAuthConfigured(true);
      setWorkspaceOAuthClientId(data.clientId);
      setWorkspaceOAuthRedirectUri(data.redirectUri || '');
      setWorkspaceOAuthClientSecret('');
    } catch (error) {
      setWorkspaceOAuthError(
        error instanceof Error ? error.message : 'Unable to save Google Workspace OAuth settings.'
      );
    } finally {
      setSavingWorkspaceOAuth(false);
    }
  };

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; ok?: boolean; error?: string } | null;
      if (!data || data.type !== 'JARVIS_OAUTH_COMPLETE') return;
      setSubmitting(false);
      setConnectionActions({});
      if (data.ok) {
        setFormError(null);
        setName('');
        setUrl('');
        setOauthIssuer('');
        setOauthScope('');
        setOauthClientId('');
        setOauthClientSecret('');
        void onRefresh();
      } else if (data.error) {
        setFormError(data.error);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onRefresh]);

  const launchOAuthFlow = (authorizationUrl: string) => {
    const popup = window.open(
      authorizationUrl,
      'jarvis_oauth',
      'width=620,height=740,noopener=false,popup=yes'
    );
    if (!popup || popup.closed) {
      window.location.assign(authorizationUrl);
    }
  };

  const applyGoogleWorkspacePreset = () => {
    setName(selectedWorkspaceService.title);
    setUrl(selectedWorkspaceService.endpoint);
    setTransport('stateless-http');
    setAuthMode('oauth');
    setOauthIssuer(GOOGLE_WORKSPACE_OAUTH_ISSUER);
    setOauthScope([
      ...selectedWorkspaceService.scopes,
      ...(includeOptionalWorkspaceScopes ? (selectedWorkspaceService.optionalScopes || []) : []),
    ].join(' '));
    setFormError(null);
  };

  const handleAddServer = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      if (transport !== 'stdio-config' && authMode === 'oauth') {
        const res = await fetch('/api/mcp/oauth/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            url,
            transport,
            issuer: oauthIssuer.trim() || undefined,
            scope: oauthScope.trim() || undefined,
            clientId: isWorkspaceOAuthUrl ? undefined : (oauthClientId.trim() || undefined),
            clientSecret: isWorkspaceOAuthUrl ? undefined : (oauthClientSecret.trim() || undefined),
          }),
        });
        const data = await res.json() as { error?: string; authorizationUrl?: string };
        if (!res.ok || !data.authorizationUrl) {
          throw new Error(data.error || 'Unable to start OAuth authorization.');
        }
        launchOAuthFlow(data.authorizationUrl);
        return;
      }

      let parsedCustomHeaders: Record<string, string> | undefined;
      if (transport !== 'stdio-config' && customHeadersText.trim()) {
        let rawObj: unknown;
        try {
          rawObj = JSON.parse(customHeadersText);
        } catch {
          throw new Error('Custom Headers must be valid JSON (e.g. {"X-Client-Id": "my-id"}).');
        }
        if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) {
          throw new Error('Custom Headers must be a JSON object mapping header names to values.');
        }
        parsedCustomHeaders = Object.fromEntries(
          Object.entries(rawObj as Record<string, unknown>).map(([k, v]) => [k, String(v)])
        );
      }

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
              clientId: clientId.trim() || undefined,
              clientSecret: clientSecret.trim() || undefined,
              headerMode,
              customHeaders: parsedCustomHeaders,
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
      setClientId('');
      setClientSecret('');
      setOauthIssuer('');
      setOauthScope('');
      setOauthClientId('');
      setCustomHeadersText('');
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to connect MCP server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryServer = async (id: string) => {
    setConnectionActions((current) => ({ ...current, [id]: 'retry' }));
    setConnectionActionErrors((current) => ({ ...current, [id]: '' }));
    try {
      const res = await fetch(`/api/mcp/servers/${encodeURIComponent(id)}/retry`, { method: 'POST' });
      const data = await res.json() as { error?: string };
      if (!res.ok) throw new Error(data.error || 'MCP reconnection failed.');
      await onRefresh();
    } catch (err) {
      setConnectionActionErrors((current) => ({
        ...current,
        [id]: err instanceof Error ? err.message : 'MCP reconnection failed.',
      }));
    } finally {
      setConnectionActions((current) => ({ ...current, [id]: null }));
    }
  };

  const handleReauthorizeServer = async (id: string) => {
    setConnectionActions((current) => ({ ...current, [id]: 'reauthorize' }));
    setConnectionActionErrors((current) => ({ ...current, [id]: '' }));
    try {
      const res = await fetch(`/api/mcp/servers/${encodeURIComponent(id)}/reauthorize`, { method: 'POST' });
      const data = await res.json() as { error?: string; authorizationUrl?: string };
      if (!res.ok || !data.authorizationUrl) {
        throw new Error(data.error || 'Unable to start OAuth reauthorization.');
      }
      launchOAuthFlow(data.authorizationUrl);
    } catch (err) {
      setConnectionActionErrors((current) => ({
        ...current,
        [id]: err instanceof Error ? err.message : 'Unable to start OAuth reauthorization.',
      }));
      setConnectionActions((current) => ({ ...current, [id]: null }));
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
    <div className="w-full min-w-0 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b ui-border">
        <div>
          <h1 className="text-2xl font-semibold ui-text-primary">MCP Server Hub</h1>
          <p className="text-sm ui-text-muted mt-1">
            Connect Model Context Protocol servers, inspect discovered tools, and execute live RPC calls.
          </p>
        </div>
        <div className="text-xs ui-text-muted tabular-nums">
          <span>{servers.length} servers</span>
          <span aria-hidden="true" className="mx-2">·</span>
          <span>{allTools.length} active tools</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          {orderedServers.map((srv, index) => {
            const group = getServerGroup(srv);
            const previousGroup = index > 0 ? getServerGroup(orderedServers[index - 1]) : undefined;
            const showGroupHeading = group !== previousGroup;
            const groupTitle = group === 'builtin'
              ? 'Built-in MCPs'
              : group === 'google-workspace'
                ? 'Google Workspace'
                : 'Custom MCPs';
            const groupDescription = group === 'builtin'
              ? 'Native Jarvis integrations and their available tools.'
              : group === 'google-workspace'
                ? 'Google-hosted Workspace services, grouped together with service-level tools and OAuth connections.'
                : 'Your other remote MCP servers and saved CLI configurations.';
            return (
              <Fragment key={srv.id}>
                {showGroupHeading && (
                  <div className={index === 0 ? 'pb-1' : 'pt-3 pb-1'}>
                    <h2 className="text-sm font-semibold ui-text-primary">{groupTitle}</h2>
                    <p className="text-xs ui-text-muted mt-0.5">{groupDescription}</p>
                  </div>
                )}
                <div key={srv.id} className="p-3 sm:p-5 rounded-xl border ui-surface">
              <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <Server className="w-4 h-4 ui-accent-text shrink-0" />
                    <h2 className="min-w-0 break-words text-base font-semibold ui-text-primary">{srv.name}</h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs ui-text-muted mt-1">
                    <span
                      className={
                        srv.status === 'connected'
                          ? 'ui-status-ok font-medium'
                          : srv.status === 'error'
                            ? 'ui-status-error font-medium'
                            : 'ui-status-warn font-medium'
                      }
                    >
                      {srv.status === 'connected'
                        ? 'Connected'
                        : srv.status === 'error'
                          ? 'Connection Error'
                          : 'CLI Config Only'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{srv.transport === 'builtin' ? 'Built-in' : srv.transport}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{srv.tools.length} tools</span>
                  </div>
                  <p className="text-xs ui-text-secondary mt-2">{srv.description}</p>
                  {srv.url && (
                    <div className="text-xs font-mono ui-text-muted mt-1 truncate">{srv.url}</div>
                  )}
                  {srv.error && <p className="text-xs ui-status-error mt-2">{srv.error}</p>}
                  {connectionActionErrors[srv.id] && (
                    <p className="text-xs ui-status-error mt-2">{connectionActionErrors[srv.id]}</p>
                  )}
                  {srv.command && (
                    <div className="text-xs font-mono ui-text-muted mt-1">
                      {srv.command} {(srv.args || []).join(' ')}
                    </div>
                  )}
                </div>

                {(srv.transport !== 'builtin' || (srv.id === 'playwright-browser' && srv.status === 'error')) && (
                  <div className="flex w-full shrink-0 items-center justify-end gap-2 sm:w-auto">
                    {(srv.oauthManaged || (srv.id === 'playwright-browser' && srv.status === 'error')) && (
                      <button
                        type="button"
                        onClick={() => void handleRetryServer(srv.id)}
                        disabled={Boolean(connectionActions[srv.id])}
                        className="inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-2 text-xs ui-control ui-text-secondary transition-colors hover:ui-accent-border disabled:opacity-50 sm:flex-none"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${connectionActions[srv.id] === 'retry' ? 'animate-spin' : ''}`} />
                        {connectionActions[srv.id] === 'retry' ? 'Retrying…' : 'Retry'}
                      </button>
                    )}
                    {srv.oauthManaged && (
                      <button
                        type="button"
                        onClick={() => void handleReauthorizeServer(srv.id)}
                        disabled={Boolean(connectionActions[srv.id])}
                        className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border ui-control text-xs ui-text-secondary hover:ui-accent-border disabled:opacity-50 transition-colors"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        Reauthorize
                      </button>
                    )}
                    {srv.transport !== 'builtin' && (
                      <button
                        type="button"
                        aria-label={`Remove ${srv.name}`}
                        onClick={() => handleDeleteServer(srv.id)}
                        className="flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg border p-2 ui-control ui-text-muted transition-colors hover:ui-status-error"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {srv.tools.length > 0 && (
                <div className="mt-4 pt-3 border-t ui-border">
                  <button
                    type="button"
                    aria-expanded={Boolean(expandedToolServers[srv.id])}
                    aria-controls={`mcp-tools-${srv.id}`}
                    onClick={() =>
                      setExpandedToolServers((current) => ({
                        ...current,
                        [srv.id]: !current[srv.id],
                      }))
                    }
                    className="inline-flex min-h-9 items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium ui-text-secondary transition-colors hover:ui-accent-text hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-300 ease-in-out ${expandedToolServers[srv.id] ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{expandedToolServers[srv.id] ? 'Hide tools' : 'Show tools'}</span>
                    <span className="tabular-nums ui-text-muted">({srv.tools.length})</span>
                  </button>

                  <div
                    id={`mcp-tools-${srv.id}`}
                    className="mcp-collapse-panel"
                    data-expanded={Boolean(expandedToolServers[srv.id])}
                    aria-hidden={!expandedToolServers[srv.id]}
                    inert={!expandedToolServers[srv.id]}
                  >
                    <div className="mcp-collapse-inner">
                      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {srv.tools.map((tool) => (
                          <button
                            key={tool.name}
                            type="button"
                            onClick={() => {
                              setSelectedToolName(tool.name);
                              setToolArgsJson('{}');
                            }}
                            className="text-left p-2.5 rounded-lg border ui-subsurface hover:ui-accent-border transition-colors"
                          >
                            <div className="text-xs font-mono ui-accent-text">{tool.name}</div>
                            <div className="text-[11px] ui-text-muted mt-0.5 line-clamp-2">
                              {tool.description}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
              {srv.id === 'media-stack' && (
                <MediaStackConfigPanel onRefresh={onRefresh} />
              )}
                </div>
              </Fragment>
            );
          })}
          {orderedServers.length === 0 && (
            <div className="rounded-xl border ui-surface p-5 text-sm ui-text-muted">No MCP servers are connected yet. Add a custom MCP server to get started.</div>
          )}
        </div>

        <div className="space-y-6">
          <div className="p-4 rounded-xl border ui-surface space-y-3">
            <div className="text-sm font-semibold ui-text-primary">Google Workspace</div>
            <p className="text-xs ui-text-muted">
              Configure one shared AI-agent OAuth client here, then connect any of the nine Google-hosted services. Each service still receives its own OAuth grant and token.
            </p>
            <div className="rounded-lg border ui-border p-3 space-y-1.5" role="note" aria-label="Google Workspace data privacy notice">
              <div className="text-xs font-semibold ui-text-primary">Google Workspace data and privacy</div>
              <p className="text-[11px] ui-text-secondary">
                When you ask Jarvis to use Google Workspace content, the relevant tool output and prompt are sent to the Agent Engine provider selected for that turn to deliver the requested feature. Jarvis does not sell Google Workspace data or use it for advertising or general-purpose model training. Only configure providers whose terms and settings restrict processing to the requested feature and meet Google's Limited Use requirements.
              </p>
              <a
                href="https://pages.ikoyski.top/Jarvis-Command/privacy.html"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex text-[11px] ui-text-secondary underline underline-offset-2 hover:opacity-80"
              >
                Read the Jarvis Command Privacy Policy ↗
              </a>
            </div>
            <div className="space-y-2 rounded-lg border ui-border p-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-medium ui-text-secondary">Authorized redirect URI</label>
                <div className="rounded-lg border ui-control px-3 py-2 text-[11px] font-mono break-all ui-text-secondary">
                  {workspaceOAuthRedirectUri || 'Set JARVIS_PUBLIC_URL to the HTTPS URL users open in their browser.'}
                </div>
                <p className="text-[10px] ui-text-muted">Register this exact value in Google Cloud under your Web application OAuth client's Authorized redirect URIs.</p>
              </div>
              <label className="block text-[11px] font-medium ui-text-secondary">Google OAuth Client ID</label>
              <input
                type="text"
                value={workspaceOAuthClientId}
                onChange={(event) => setWorkspaceOAuthClientId(event.target.value)}
                placeholder="Web application OAuth client ID"
                autoComplete="off"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border ui-control focus:outline-none"
              />
              <label className="block text-[11px] font-medium ui-text-secondary">Google OAuth Client Secret</label>
              <input
                type="password"
                value={workspaceOAuthClientSecret}
                onChange={(event) => setWorkspaceOAuthClientSecret(event.target.value)}
                placeholder={workspaceOAuthConfigured ? 'Saved securely — enter only to rotate it' : 'Enter client secret'}
                autoComplete="new-password"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border ui-control focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] ui-text-muted">
                  {workspaceOAuthConfigured ? 'OAuth client saved in encrypted server storage.' : 'OAuth client not configured yet.'}
                </span>
                <button
                  type="button"
                  onClick={() => void handleSaveWorkspaceOAuthClient()}
                  disabled={savingWorkspaceOAuth || !workspaceOAuthClientId.trim() || !workspaceOAuthClientSecret.trim()}
                  className="px-3 py-2 text-xs font-medium rounded-lg border ui-control ui-text-secondary hover:ui-accent-border disabled:opacity-50"
                >
                  {savingWorkspaceOAuth ? 'Saving…' : workspaceOAuthConfigured ? 'Update credentials' : 'Save OAuth client'}
                </button>
              </div>
              {workspaceOAuthError && <p className="text-xs ui-status-error">{workspaceOAuthError}</p>}
            </div>
            <select
              value={workspaceServiceId}
              onChange={(event) => {
                setWorkspaceServiceId(event.target.value as GoogleWorkspaceServiceId);
                setIncludeOptionalWorkspaceScopes(false);
              }}
              className="w-full px-3 py-2 text-sm rounded-lg border ui-control focus:outline-none"
            >
              {GOOGLE_WORKSPACE_SERVICES.map((service) => (
                <option key={service.id} value={service.id}>{service.title}</option>
              ))}
            </select>
            {selectedWorkspaceService.setupNote && (
              <p className="text-[11px] ui-text-muted">{selectedWorkspaceService.setupNote}</p>
            )}
            {selectedWorkspaceService.optionalScopes?.length ? (
              <label className="flex items-start gap-2 text-[11px] ui-text-secondary">
                <input
                  type="checkbox"
                  checked={includeOptionalWorkspaceScopes}
                  onChange={(event) => {
                    const include = event.target.checked;
                    setIncludeOptionalWorkspaceScopes(include);
                    if (url === selectedWorkspaceService.endpoint) {
                      setOauthScope([
                        ...selectedWorkspaceService.scopes,
                        ...(include ? (selectedWorkspaceService.optionalScopes || []) : []),
                      ].join(' '));
                    }
                  }}
                  className="mt-0.5"
                />
                Include optional scopes: {selectedWorkspaceService.optionalScopes.join(', ')}
              </label>
            ) : null}
            <p className="text-[11px] ui-text-muted">
              Jarvis fills the official endpoint, issuer, and documented service scopes. Use the same AI-agent OAuth client for each service; its secret is stored encrypted on the server.
            </p>
            <button
              type="button"
              onClick={applyGoogleWorkspacePreset}
              className="w-full px-3 py-2 text-xs font-medium rounded-lg border ui-control ui-text-secondary hover:ui-accent-border transition-colors"
            >
              Configure selected service
            </button>
          </div>

          <form onSubmit={handleAddServer} className="p-5 rounded-xl border ui-surface space-y-4">
            <div className="flex items-center gap-2">
              <Plus className="w-4 h-4 ui-accent-text" />
              <h2 className="text-base font-semibold ui-text-primary">Add MCP Server</h2>
            </div>

            <div>
              <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                Server Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. home-assistant-cloud"
                className="w-full px-3 py-2 text-sm rounded-lg border ui-control focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                Transport Type
              </label>
              <select
                value={transport}
                onChange={(e) =>
                  setTransport(
                    e.target.value as
                      | 'streamable-http'
                      | 'stateless-http'
                      | 'sse'
                      | 'stdio-config'
                  )
                }
                className="w-full px-3 py-2 text-sm rounded-lg border ui-control focus:outline-none"
              >
                <option value="streamable-http">Streamable HTTP (Auto-Fallback)</option>
                <option value="stateless-http">Stateless HTTP (POST JSON-RPC)</option>
                <option value="sse">SSE Endpoint (Remote MCP)</option>
                <option value="stdio-config">Stdio Entry (Claude Code .mcp.json)</option>
              </select>
            </div>

            {transport !== 'stdio-config' && (
              <div>
                <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                  Authentication
                </label>
                <select
                  value={authMode}
                  onChange={(e) => setAuthMode(e.target.value as 'headers' | 'oauth')}
                  className="w-full px-3 py-2 text-sm rounded-lg border ui-control focus:outline-none"
                >
                  <option value="headers">Bearer Token / Custom Headers</option>
                  <option value="oauth">OAuth 2.1 Authorization Code + PKCE</option>
                </select>
              </div>
            )}

            {transport === 'stdio-config' ? (
              <>
                <div>
                  <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                    Command
                  </label>
                  <input
                    type="text"
                    required
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border ui-control focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                    Arguments
                  </label>
                  <input
                    type="text"
                    value={argsText}
                    onChange={(e) => setArgsText(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border ui-control focus:outline-none"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                    MCP Server URL
                  </label>
                  <input
                    type="url"
                    required
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://mcp.example.com/mcp"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border ui-control focus:outline-none"
                  />
                </div>
                {authMode === 'oauth' ? (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                        Authorization Server Issuer (Optional)
                      </label>
                      <input
                        type="url"
                        value={oauthIssuer}
                        onChange={(e) => setOauthIssuer(e.target.value)}
                        placeholder="https://accounts.google.com (Google Workspace)"
                        className="w-full px-3 py-2 text-sm font-mono rounded-lg border ui-control focus:outline-none"
                      />
                      <p className="text-[11px] ui-text-muted mt-1">
                        For Google Workspace, Jarvis defaults to https://accounts.google.com. Other MCP servers may use protected-resource metadata discovery.
                      </p>
                    </div>
                    <div>
                      <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                        OAuth Scopes
                      </label>
                      <input
                        type="text"
                        value={oauthScope}
                        onChange={(e) => setOauthScope(e.target.value)}
                        placeholder="e.g. files.read projects.read"
                        className="w-full px-3 py-2 text-sm font-mono rounded-lg border ui-control focus:outline-none"
                      />
                      <p className="text-[11px] ui-text-muted mt-1">
                        Enter only the scopes this MCP server requires. Leave blank only when the Authorization Server documents a default scope set.
                      </p>
                    </div>
                    {!isWorkspaceOAuthUrl && (
                      <>
                        <div>
                          <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                            OAuth Client ID (Optional)
                          </label>
                          <input
                            type="text"
                            value={oauthClientId}
                            onChange={(e) => setOauthClientId(e.target.value)}
                            placeholder="Pre-registered OAuth client ID"
                            className="w-full px-3 py-2 text-sm font-mono rounded-lg border ui-control focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                            OAuth Client Secret (Confidential Clients)
                          </label>
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={oauthClientSecret}
                            onChange={(e) => setOauthClientSecret(e.target.value)}
                            placeholder="Confidential OAuth client secret"
                            className="w-full px-3 py-2 text-sm font-mono rounded-lg border ui-control focus:outline-none"
                          />
                        </div>
                      </>
                    )}
                    {isWorkspaceOAuthUrl && (
                      <p className="text-[11px] ui-text-muted">
                        Uses the shared Google Workspace OAuth client configured above. The Client Secret is stored only in encrypted server storage and is not repeated for each service.
                      </p>
                    )}
                  </div>
                ) : (
                  <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                      Client ID (Optional)
                    </label>
                    <input
                      type="text"
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      placeholder="e.g. jarvis-client"
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border ui-control focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                      Auth Header Mode
                    </label>
                    <select
                      value={headerMode}
                      onChange={(e) =>
                        setHeaderMode(
                          e.target.value as 'auto' | 'cloudflare-access' | 'custom'
                        )
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg border ui-control focus:outline-none"
                    >
                      <option value="auto">Auto (X-Client-Id + CF-Access)</option>
                      <option value="cloudflare-access">Cloudflare Access Only</option>
                      <option value="custom">Custom Headers JSON</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                    Client Secret (Optional)
                  </label>
                  <input
                    type="password"
                    value={clientSecret}
                    onChange={(e) => setClientSecret(e.target.value)}
                    placeholder="Stored in server memory only"
                    className="w-full px-3 py-2 text-sm rounded-lg border ui-control focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                    Bearer Token (Optional)
                  </label>
                  <input
                    type="password"
                    value={bearerToken}
                    onChange={(e) => setBearerToken(e.target.value)}
                    placeholder="Stored in server memory only"
                    className="w-full px-3 py-2 text-sm rounded-lg border ui-control focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                    Custom Headers JSON (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={customHeadersText}
                    onChange={(e) => setCustomHeadersText(e.target.value)}
                    placeholder='{"X-Client-Id": "my-id", "X-Api-Key": "..."}'
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border ui-control focus:outline-none"
                  />
                </div>
                  </>
                )}
              </>
            )}

            {formError && (
              <div className="text-xs ui-status-error-box border rounded-lg p-2.5">
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full px-4 py-2 text-xs font-medium rounded-lg ui-accent-btn disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Connecting...' : 'Connect MCP Server'}
            </button>
          </form>

          <ClaudeCodeConfigPanel config={claudeMcpConfig} />

          <div className="p-5 rounded-xl border ui-surface space-y-4">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 ui-accent-text" />
              <h2 className="text-base font-semibold ui-text-primary">Direct Tool Runner</h2>
            </div>

            <div>
              <label className="block text-xs font-medium ui-text-secondary mb-1.5">Tool</label>
              <select
                value={selectedToolName}
                onChange={(e) => setSelectedToolName(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border ui-control focus:outline-none"
              >
                {allTools.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name} ({t.serverId})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium ui-text-secondary mb-1.5">
                JSON Arguments
              </label>
              <textarea
                rows={4}
                value={toolArgsJson}
                onChange={(e) => setToolArgsJson(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border ui-control focus:outline-none"
              />
            </div>

            <button
              type="button"
              disabled={runningTool || allTools.length === 0}
              onClick={handleRunTool}
              className="w-full px-4 py-2 text-xs font-medium rounded-lg border ui-accent-soft disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{runningTool ? 'Running Tool...' : 'Execute MCP Tool'}</span>
            </button>

            {toolResult && (
              <pre className="p-3 rounded-lg border ui-code text-[11px] font-mono overflow-x-auto max-h-56">
                <code>{toolResult}</code>
              </pre>
            )}
          </div>
        </div>
      </div>

      <div className="rounded-xl border ui-surface overflow-hidden">
        <div className="px-5 py-3.5 border-b ui-border flex items-center justify-between">
          <h2 className="text-sm font-semibold ui-text-primary">MCP Execution Audit Log</h2>
          <span className="text-xs ui-text-muted tabular-nums">{recentLogs.length} entries</span>
        </div>
        {recentLogs.length === 0 ? (
          <div className="p-6 text-xs ui-text-muted">
            No MCP tool executions recorded yet. Issue a voice command or run a tool above.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="ui-subsurface ui-text-muted border-b ui-border">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Tool</th>
                  <th className="px-4 py-2.5 font-medium">Server</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium text-right">Duration</th>
                  <th className="px-4 py-2.5 font-medium">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y ui-border">
                {recentLogs.map((log) => (
                  <tr key={log.id} className="hover:opacity-90">
                    <td className="px-4 py-2.5 font-mono ui-accent-text">{log.toolName}</td>
                    <td className="px-4 py-2.5 font-mono ui-text-secondary">{log.serverId}</td>
                    <td
                      className={`px-4 py-2.5 font-medium ${
                        log.status === 'ok' ? 'ui-status-ok' : 'ui-status-error'
                      }`}
                    >
                      {log.status === 'ok' ? 'Success' : 'Error'}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-right ui-text-secondary">
                      {log.durationMs} ms
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums ui-text-muted">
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
