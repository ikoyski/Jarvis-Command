import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ChevronDown, CircleAlert, Film, RefreshCw, Save, ShieldCheck, Trash2, Wifi } from 'lucide-react';

type MediaServiceId = 'jellyfin' | 'sonarr' | 'radarr' | 'prowlarr' | 'qbittorrent';
interface ServiceConfig {
  id: MediaServiceId;
  name: string;
  baseUrl: string;
  configured: boolean;
  hasApiKey: boolean;
  hasUsername: boolean;
  hasPassword: boolean;
}
interface ConfigResponse { persistent: boolean; services: ServiceConfig[]; }
interface ServiceDraft { baseUrl: string; apiKey: string; username: string; password: string; authMode: 'credentials' | 'api-key'; }
interface TestResult { service: string; connected: boolean; detail: string; }
interface MediaStackConfigPanelProps { onRefresh: () => Promise<void>; }

const SERVICES: Array<{
  id: MediaServiceId; name: string; description: string; placeholder: string;
}> = [
  { id: 'jellyfin', name: 'Jellyfin', description: 'Search your media library and inspect active playback sessions.', placeholder: 'http://media-pve:8096' },
  { id: 'sonarr', name: 'Sonarr', description: 'Search TV series metadata and inspect episode download/import queues.', placeholder: 'http://media-pve:8989' },
  { id: 'radarr', name: 'Radarr', description: 'Search movie metadata and inspect movie download/import queues.', placeholder: 'http://media-pve:7878' },
  { id: 'prowlarr', name: 'Prowlarr', description: 'Inspect configured indexers and their enabled state.', placeholder: 'http://media-pve:9696' },
  { id: 'qbittorrent', name: 'qBittorrent', description: 'Inspect torrent names, states, progress, speeds, and estimated time remaining.', placeholder: 'http://media-pve:8080' },
];
function emptyDraft(): ServiceDraft { return { baseUrl: '', apiKey: '', username: '', password: '', authMode: 'credentials' }; }

export function MediaStackConfigPanel({ onRefresh }: MediaStackConfigPanelProps) {
  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [drafts, setDrafts] = useState<Record<MediaServiceId, ServiceDraft>>({
    jellyfin: emptyDraft(), sonarr: emptyDraft(), radarr: emptyDraft(),
    prowlarr: emptyDraft(), qbittorrent: emptyDraft(),
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<MediaServiceId | null>(null);
  const [testing, setTesting] = useState<MediaServiceId | null>(null);
  const [clearing, setClearing] = useState<MediaServiceId | null>(null);
  const [errors, setErrors] = useState<Partial<Record<MediaServiceId, string>>>({});
  const [results, setResults] = useState<Partial<Record<MediaServiceId, TestResult>>>({});

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/mcp/media-stack/config', { cache: 'no-store' });
      const data = await response.json() as ConfigResponse & { error?: string };
      if (!response.ok) throw new Error(data.error || 'Unable to load Media Stack settings.');
      setConfig(data);
      setDrafts((current) => {
        const next = { ...current };
        for (const service of data.services) next[service.id] = { ...next[service.id], baseUrl: service.baseUrl, ...(service.id === 'qbittorrent' ? { authMode: service.hasApiKey ? 'api-key' as const : 'credentials' as const } : {}) };
        return next;
      });
    } catch (error) {
      setErrors((current) => ({
        ...current, jellyfin: error instanceof Error ? error.message : 'Unable to load Media Stack settings.',
      }));
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void loadConfig(); }, [loadConfig]);

  const updateDraft = (id: MediaServiceId, field: keyof ServiceDraft, value: string) => {
    setDrafts((current) => ({ ...current, [id]: { ...current[id], [field]: value } }));
  };

  const saveService = async (id: MediaServiceId) => {
    setSaving(id);
    setErrors((current) => ({ ...current, [id]: undefined }));
    try {
      const draft = drafts[id];
      const payload: Record<string, unknown> = { baseUrl: draft.baseUrl };
      if (id === 'qbittorrent') {
        payload.authMode = draft.authMode;
        if (draft.authMode === 'api-key') {
          if (draft.apiKey) payload.apiKey = draft.apiKey;
        } else {
          if (draft.username) payload.username = draft.username;
          if (draft.password) payload.password = draft.password;
        }
      } else if (draft.apiKey) payload.apiKey = draft.apiKey;
      const response = await fetch('/api/mcp/media-stack/config/' + id, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const data = await response.json() as ConfigResponse & { error?: string };
      if (!response.ok) throw new Error(data.error || 'Unable to save service settings.');
      setConfig(data);
      setDrafts((current) => ({ ...current, [id]: { ...current[id], apiKey: '', password: '' } }));
      setResults((current) => ({ ...current, [id]: undefined }));
      await onRefresh();
    } catch (error) {
      setErrors((current) => ({
        ...current, [id]: error instanceof Error ? error.message : 'Unable to save service settings.',
      }));
    } finally { setSaving(null); }
  };

  const testService = async (id: MediaServiceId) => {
    setTesting(id);
    setErrors((current) => ({ ...current, [id]: undefined }));
    setResults((current) => ({ ...current, [id]: undefined }));
    try {
      const response = await fetch('/api/mcp/media-stack/test/' + id, { method: 'POST' });
      const data = await response.json() as TestResult & { error?: string };
      if (!response.ok) throw new Error(data.error || 'Connection test failed.');
      setResults((current) => ({ ...current, [id]: data }));
    } catch (error) {
      setErrors((current) => ({
        ...current, [id]: error instanceof Error ? error.message : 'Connection test failed.',
      }));
    } finally { setTesting(null); }
  };

  const clearService = async (id: MediaServiceId) => {
    const serviceName = SERVICES.find((service) => service.id === id)?.name || id;
    if (!window.confirm('Clear the saved URL and credentials for ' + serviceName + '?')) return;
    setClearing(id);
    setErrors((current) => ({ ...current, [id]: undefined }));
    try {
      const response = await fetch('/api/mcp/media-stack/config/' + id, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clearService: true }),
      });
      const data = await response.json() as ConfigResponse & { error?: string };
      if (!response.ok) throw new Error(data.error || 'Unable to clear service settings.');
      setConfig(data);
      setDrafts((current) => ({ ...current, [id]: emptyDraft() }));
      setResults((current) => ({ ...current, [id]: undefined }));
      await onRefresh();
    } catch (error) {
      setErrors((current) => ({
        ...current, [id]: error instanceof Error ? error.message : 'Unable to clear service settings.',
      }));
    } finally { setClearing(null); }
  };

  const configuredCount = config?.services.filter((service) => service.configured).length || 0;

  return (
    <section className="rounded-xl border ui-surface overflow-hidden">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="media-stack-config-content"
        onClick={() => setExpanded((current) => !current)}
        className="flex w-full flex-wrap items-center justify-between gap-3 p-4 sm:p-5 text-left transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.03]"
      >
        <span className="flex min-w-0 items-start gap-3">
          <span className="w-10 h-10 rounded-xl flex items-center justify-center ui-accent-soft shrink-0">
            <Film className="w-5 h-5 ui-accent-text" />
          </span>
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-base font-semibold ui-text-primary">Media Stack MCP</span>
              <span className="text-[10px] uppercase tracking-wider rounded-full border px-2 py-0.5 ui-border ui-text-muted">Built-in integration</span>
            </span>
            <span className="block text-xs ui-text-secondary mt-1">
              Configure Jellyfin, Sonarr, Radarr, Prowlarr, and qBittorrent.
            </span>
          </span>
        </span>
        <span className="flex items-center gap-2 shrink-0">
          <span className="text-xs ui-text-muted tabular-nums">
            {loading ? 'Loading…' : configuredCount + ' of 5 configured'}
          </span>
          <ChevronDown className={'h-4 w-4 ui-text-muted transition-transform duration-200 ' + (expanded ? 'rotate-180' : '')} aria-hidden="true" />
        </span>
      </button>

      {expanded && (
      <div id="media-stack-config-content" className="border-t ui-border p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start gap-2 rounded-lg border ui-border p-3">
          <ShieldCheck className="w-4 h-4 ui-accent-text mt-0.5 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-medium ui-text-primary">Credentials stay on the Jarvis server</p>
            <p className="text-[11px] ui-text-secondary mt-0.5">
              API keys and qBittorrent credentials are encrypted at rest. Saved secrets are never sent back to this page; leave credential fields blank to keep the saved value.
            </p>
            {config && !config.persistent && (
              <p className="text-[11px] ui-status-warn mt-1">
                Persistent encryption is unavailable in this environment. Configure JARVIS_TOKEN_ENCRYPTION_KEY to retain these settings across restarts.
              </p>
            )}
          </div>
        </div>

        {loading ? (
          <div className="text-xs ui-text-muted py-4">Loading Media Stack configuration…</div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            {SERVICES.map((service) => {
              const saved = config?.services.find((item) => item.id === service.id);
              const draft = drafts[service.id];
              const testResult = results[service.id];
              const resultClass = errors[service.id]
                ? 'ui-status-error-box'
                : 'ui-subsurface';
              return (
                <div key={service.id} className="rounded-lg border ui-border p-3 sm:p-4 space-y-3 min-w-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold ui-text-primary">{service.name}</h3>
                      <p className="text-[11px] ui-text-secondary mt-1">{service.description}</p>
                    </div>
                    <span className={'shrink-0 text-[10px] font-medium ' + (saved?.configured ? 'ui-status-ok' : 'ui-text-muted')}>
                      {saved?.configured ? 'Configured' : 'Not configured'}
                    </span>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium ui-text-secondary mb-1">Service URL</label>
                    <input
                      type="url" value={draft.baseUrl}
                      onChange={(event) => updateDraft(service.id, 'baseUrl', event.target.value)}
                      placeholder={service.placeholder} autoComplete="url"
                      className="w-full min-w-0 px-3 py-2 text-xs font-mono rounded-lg border ui-control"
                    />
                  </div>

                  {service.id === 'qbittorrent' ? (
                    <div className="space-y-2">
                      <div>
                        <label className="block text-[11px] font-medium ui-text-secondary mb-1">Authentication method</label>
                        <select value={draft.authMode}
                          onChange={(event) => updateDraft(service.id, 'authMode', event.target.value as 'credentials' | 'api-key')}
                          className="w-full min-w-0 px-3 py-2 text-xs rounded-lg border ui-control">
                          <option value="credentials">Web UI username and password</option>
                          <option value="api-key">API key (qBittorrent 5.2.0+)</option>
                        </select>
                      </div>
                      {draft.authMode === 'api-key' ? (
                        <div>
                          <label className="block text-[11px] font-medium ui-text-secondary mb-1">qBittorrent API key</label>
                          <input type="password" value={draft.apiKey}
                            onChange={(event) => updateDraft(service.id, 'apiKey', event.target.value)}
                            placeholder={saved?.hasApiKey ? 'Saved — leave blank to keep' : 'Paste qbt_ API key'}
                            autoComplete="new-password"
                            className="w-full min-w-0 px-3 py-2 text-xs rounded-lg border ui-control" />
                          <p className="text-[10px] ui-text-muted mt-1">Generate it in qBittorrent Preferences → Web UI → API Key.</p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-medium ui-text-secondary mb-1">Web UI username</label>
                            <input value={draft.username}
                              onChange={(event) => updateDraft(service.id, 'username', event.target.value)}
                              placeholder={saved?.hasUsername ? 'Saved — leave blank to keep' : 'Username'}
                              autoComplete="username"
                              className="w-full min-w-0 px-3 py-2 text-xs rounded-lg border ui-control" />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium ui-text-secondary mb-1">Web UI password</label>
                            <input type="password" value={draft.password}
                              onChange={(event) => updateDraft(service.id, 'password', event.target.value)}
                              placeholder={saved?.hasPassword ? 'Saved — leave blank to keep' : 'Password'}
                              autoComplete="new-password"
                              className="w-full min-w-0 px-3 py-2 text-xs rounded-lg border ui-control" />
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[11px] font-medium ui-text-secondary mb-1">API key</label>
                      <input type="password" value={draft.apiKey}
                        onChange={(event) => updateDraft(service.id, 'apiKey', event.target.value)}
                        placeholder={saved?.hasApiKey ? 'Saved — leave blank to keep' : 'Paste API key'}
                        autoComplete="new-password"
                        className="w-full min-w-0 px-3 py-2 text-xs rounded-lg border ui-control" />
                    </div>
                  )}

                  {(errors[service.id] || testResult) && (
                    <div className={'text-[11px] rounded-lg border p-2 ' + resultClass}>
                      <div className="flex items-start gap-1.5">
                        {errors[service.id]
                          ? <CircleAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          : <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
                        <span>{errors[service.id] || testResult?.detail}</span>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    {saved?.configured && (
                      <button type="button" onClick={() => void testService(service.id)}
                        disabled={testing !== null || saving !== null || clearing !== null}
                        className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[11px] ui-control disabled:opacity-50">
                        <Wifi className="w-3.5 h-3.5" />
                        {testing === service.id ? 'Testing…' : 'Test connection'}
                      </button>
                    )}
                    {saved && (saved.baseUrl || saved.hasApiKey || saved.hasUsername || saved.hasPassword) && (
                      <button type="button" onClick={() => void clearService(service.id)}
                        disabled={testing !== null || saving !== null || clearing !== null}
                        aria-label={'Clear ' + service.name + ' configuration'}
                        className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[11px] ui-control hover:ui-status-error disabled:opacity-50">
                        <Trash2 className="w-3.5 h-3.5" />
                        {clearing === service.id ? 'Clearing…' : 'Clear'}
                      </button>
                    )}
                    <button type="button" onClick={() => void saveService(service.id)}
                      disabled={saving !== null || testing !== null || clearing !== null}
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-medium ui-accent-btn disabled:opacity-50">
                      <Save className="w-3.5 h-3.5" />
                      {saving === service.id ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] ui-text-muted">
          <span>Tools are read-only in this release. No downloads, deletions, or playback controls are exposed.</span>
          <button type="button" onClick={() => void loadConfig()} disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 ui-control disabled:opacity-50">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh settings
          </button>
        </div>
      </div>
      )}
    </section>
  );
}
