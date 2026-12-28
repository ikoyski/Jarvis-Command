import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  getEngineStatus,
  getFallbackCompletionText,
  resolveAutoProviderCandidate,
  parsePresentWebUiArgs,
  prepareWebUiPresentation,
  recordWebInspection,
  shouldExposePlaywrightTools,
  type WebInspectionIndex,
} from '../server/agentOrchestrator.ts';
import { AppAuthGate } from '../server/authGate.ts';
import { resolveDirectBrowserCommand } from '../server/browserControl.ts';
import { migrateLegacyOllamaPreferences, normalizeAgentRuntimeLabel, normalizeAiProviderOrder, normalizeTtsProviderOrder } from '../src/types/providers.ts';
import { deriveSystemTelemetry } from '../src/types/telemetry.ts';
import type { AgentEngineStatus, McpServerSummary, ToolExecutionLog } from '../src/types/assistant.ts';
import { DEFAULT_TTS_ROUTER_SETTINGS } from '../src/types/providers.ts';
import { activityStateAfterEndingContinuousSession, isContinuousSessionStartCurrent } from '../src/hooks/continuousSessionState.ts';
import { getConfiguredTrustedInternalMcpRoutes, isTrustedInternalMcpUrl, validateExternalUrl } from '../server/mcpManager.ts';
import { JarvisOAuthManager } from '../server/oauthManager.ts';
import { MediaStackConfigStore, normalizeMediaServiceBaseUrl } from '../server/mediaStack.ts';
import {
  ANIMATED_THEMES,
  LIGHTWEIGHT_THEMES,
  THEME_OPTIONS,
  isAnimatedTheme,
  isDarkTheme,
} from '../src/config/themes.ts';


test('agent fallback reports failed MCP tools instead of claiming completion', () => {
  const failed = getFallbackCompletionText([
    {
      id: 'failed-snapshot',
      serverId: 'playwright-browser',
      toolName: 'playwright_browser_snapshot',
      args: {},
      result: { error: 'Snapshot unavailable' },
      durationMs: 8,
      status: 'error',
      timestamp: new Date(0).toISOString(),
    },
  ] as Parameters<typeof getFallbackCompletionText>[0]);
  assert.match(failed, /couldn't complete the request/i);
  assert.match(failed, /playwright_browser_snapshot: Snapshot unavailable/);
  assert.match(failed, /did not verify the requested result/i);

  const incomplete = getFallbackCompletionText([
    {
      id: 'successful-navigation',
      serverId: 'playwright-browser',
      toolName: 'playwright_browser_navigate',
      args: { url: 'https://example.com' },
      result: { title: 'Example Domain' },
      durationMs: 100,
      status: 'ok',
      timestamp: new Date(0).toISOString(),
    },
  ] as Parameters<typeof getFallbackCompletionText>[0]);
  assert.match(incomplete, /couldn't produce a complete answer/i);
  assert.doesNotMatch(incomplete, /^Completed requested operations/i);
});

test('a pending microphone start cannot continue after its Open Convo session ends', () => {
  assert.equal(isContinuousSessionStartCurrent(4, true, 4), true);
  assert.equal(isContinuousSessionStartCurrent(4, false, 5), false);
  assert.equal(isContinuousSessionStartCurrent(4, true, 5), false);
  assert.equal(isContinuousSessionStartCurrent(null, false, 5), true);
});

test('ending Open Convo preserves an active assistant turn but idles a listening session', () => {
  assert.equal(activityStateAfterEndingContinuousSession('listening'), 'idle');
  assert.equal(activityStateAfterEndingContinuousSession('idle'), 'idle');
  assert.equal(activityStateAfterEndingContinuousSession('thinking'), 'thinking');
  assert.equal(activityStateAfterEndingContinuousSession('speaking'), 'speaking');
});

test('persisted legacy runtime labels are displayed with standardized agent names', () => {
  assert.equal(normalizeAgentRuntimeLabel('Gemini 4 + MCP Orchestrator'), 'Gemini Agent (gemini-4-hydrogen)');
  assert.equal(normalizeAgentRuntimeLabel('Gemini 3.1 Flash Lite + MCP Orchestrator'), 'Gemini Agent (gemini-3.1-flash-lite)');
  assert.equal(normalizeAgentRuntimeLabel('Anthropic Claude API + MCP'), 'Anthropic API Agent');
  assert.equal(normalizeAgentRuntimeLabel('OpenRouter (openrouter/free)'), 'OpenRouter Agent (openrouter/free)');
  assert.equal(normalizeAgentRuntimeLabel('Ollama Local (qwen3.5:0.8b)'), 'Ollama Agent (qwen3.5:0.8b)');
  assert.equal(normalizeAgentRuntimeLabel('Ollama Cloud Agent (gemma4:31b)'), 'Ollama Agent (gemma4:31b)');
  assert.equal(normalizeAgentRuntimeLabel('Claude Code CLI'), 'Claude Code CLI Agent');
  assert.equal(normalizeAgentRuntimeLabel('Browser Control'), 'Browser Control');
});

test('AI and TTS provider priorities are normalized and completed with registered providers', () => {
  assert.deepEqual(normalizeAiProviderOrder(['ollama-local', 'openrouter-claude', 'ollama-cloud', 'ollama-lan', 'unknown']), [
    'ollama', 'openrouter-claude', 'claude-code-cli', 'anthropic-api', 'gemini-mcp',
  ]);
  assert.deepEqual(normalizeTtsProviderOrder(['gemini', 'gemini', 'unknown']), ['gemini', 'elevenlabs']);
});

test('Auto priority expands the Ollama entry into individual configured workers', () => {
  assert.deepEqual(
    normalizeAiProviderOrder(
      ['ollama', 'openrouter-claude'],
      ['cloud', 'laptop-gpu', 'ai-pve-cpu']
    ),
    [
      'ollama-worker:cloud',
      'ollama-worker:laptop-gpu',
      'ollama-worker:ai-pve-cpu',
      'openrouter-claude',
      'claude-code-cli',
      'anthropic-api',
      'gemini-mcp',
    ]
  );
  assert.deepEqual(
    normalizeAiProviderOrder(
      ['ollama-worker:ai-pve-cpu', 'openrouter-claude', 'ollama-worker:cloud'],
      ['cloud', 'laptop-gpu', 'ai-pve-cpu']
    ).slice(0, 3),
    ['ollama-worker:ai-pve-cpu', 'openrouter-claude', 'ollama-worker:cloud']
  );
});

test('legacy Ollama modes and priorities migrate to one provider', () => {
  const values = new Map<string, string>([
    ['jarvis-engine-mode', 'ollama-cloud'],
    ['jarvis-ai-provider-order', JSON.stringify(['ollama-local', 'openrouter-claude', 'ollama-cloud'])],
  ]);
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  migrateLegacyOllamaPreferences(storage);
  assert.equal(values.get('jarvis-engine-mode'), 'ollama');
  assert.deepEqual(JSON.parse(values.get('jarvis-ai-provider-order') || '[]'), [
    'ollama', 'openrouter-claude', 'claude-code-cli', 'anthropic-api', 'gemini-mcp',
  ]);
  assert.equal(values.get('jarvis-ollama-routing-version'), '4');
  migrateLegacyOllamaPreferences(storage);
  assert.equal(values.get('jarvis-engine-mode'), 'ollama');
});

test('auto runtime candidate follows saved provider priority and skips unavailable providers', () => {
  const readiness = {
    claudeCliAvailable: false,
    claudeCliVersion: null,
    ollamaConfigured: true,
    ollamaWorkers: [
      { id: 'cloud', name: 'Ollama Cloud', kind: 'cloud' as const, baseUrl: 'https://ollama.com', model: 'gemma4:31b', configured: true },
      { id: 'laptop-gpu', name: 'Laptop RTX 2050', kind: 'local' as const, baseUrl: 'http://192.168.0.131:11434', model: 'gemma4-local', configured: true },
      { id: 'ai-pve-cpu', name: 'ai-pve CPU', kind: 'local' as const, baseUrl: 'http://192.168.0.29:11434', model: 'qwen3:0.6b', configured: true },
    ],
    openRouterConfigured: true,
    openRouterModel: 'openrouter/free',
    anthropicApiConfigured: true,
    geminiConfigured: true,
  };

  assert.equal(
    resolveAutoProviderCandidate(readiness, ['gemini-mcp', 'openrouter-claude']),
    'Gemini Agent (gemini-4-hydrogen)'
  );
  assert.equal(
    resolveAutoProviderCandidate(readiness, ['claude-code-cli', 'openrouter-claude', 'gemini-mcp']),
    'OpenRouter Agent (openrouter/free)'
  );
  assert.equal(
    resolveAutoProviderCandidate(readiness, ['ollama', 'openrouter-claude']),
    'Ollama Agent (Ollama Cloud · gemma4:31b)'
  );
  assert.equal(
    resolveAutoProviderCandidate(readiness, ['ollama'], 'offline'),
    'Ollama Agent (Laptop RTX 2050 · gemma4-local)'
  );
  assert.equal(
    resolveAutoProviderCandidate(readiness, ['ollama-worker:laptop-gpu', 'openrouter-claude']),
    'Ollama Agent (Laptop RTX 2050 · gemma4-local)'
  );
  assert.equal(
    resolveAutoProviderCandidate(readiness, ['openrouter-claude', 'ollama-worker:laptop-gpu']),
    'OpenRouter Agent (openrouter/free)'
  );
  assert.equal(
    resolveAutoProviderCandidate(readiness, ['ollama-worker:cloud', 'ollama-worker:laptop-gpu'], 'offline'),
    'Ollama Agent (Laptop RTX 2050 · gemma4-local)'
  );
  assert.equal(
    resolveAutoProviderCandidate(
      readiness,
      ['ollama-worker:laptop-gpu', 'ollama-worker:ai-pve-cpu', 'ollama-worker:cloud']
    ),
    'Ollama Agent (Laptop RTX 2050 · gemma4-local)'
  );
  assert.equal(
    resolveAutoProviderCandidate(
      readiness,
      ['ollama-worker:ai-pve-cpu', 'ollama-worker:laptop-gpu', 'ollama-worker:cloud'],
      'offline'
    ),
    'Ollama Agent (ai-pve CPU · qwen3:0.6b)'
  );
});

test('Playwright tools are exposed only for website-interaction tasks', () => {
  assert.equal(shouldExposePlaywrightTools('open Spotify'), false);
  assert.equal(shouldExposePlaywrightTools('summarize the latest OpenAI news'), false);
  assert.equal(shouldExposePlaywrightTools('open Investagrams and find the SPY ticker'), true);
  assert.equal(shouldExposePlaywrightTools('check my Render dashboard'), true);
  assert.equal(shouldExposePlaywrightTools('click the Sign in button'), true);
  assert.equal(
    shouldExposePlaywrightTools('continue with the next result', [
      { role: 'user', text: 'Open Investagrams and find the SPY ticker' },
    ]),
    true
  );
});

test('direct browser commands cover visibility, common apps, Maps search, and directions', () => {
  assert.deepEqual(resolveDirectBrowserCommand('Jarvis, hide the WebUI'), {
    action: 'hide_webui',
    label: 'WebUI',
  });
  assert.deepEqual(resolveDirectBrowserCommand('show yourself'), {
    action: 'show_webui',
    label: 'WebUI',
  });
  assert.deepEqual(resolveDirectBrowserCommand('go wide'), {
    action: 'set_webui_layout',
    layout: 'wide',
    label: 'WebUI wide layout',
  });
  assert.deepEqual(resolveDirectBrowserCommand('Jarvis, make the WebUI wide'), {
    action: 'set_webui_layout',
    layout: 'wide',
    label: 'WebUI wide layout',
  });
  assert.deepEqual(resolveDirectBrowserCommand('switch to wide mode'), {
    action: 'set_webui_layout',
    layout: 'wide',
    label: 'WebUI wide layout',
  });
  const wideWebUiPhrases = [
    'show the WebUI in widescreen',
    'display WebUI in wide screen mode',
    'switch the WebUI to wide mode',
    'change the web interface to widescreen',
    'put the WebUI in full-width mode',
    'make the interface full width',
    'set the WebUI layout to wide',
    'widescreen WebUI',
    'go widescreen',
  ];
  for (const phrase of wideWebUiPhrases) {
    assert.deepEqual(resolveDirectBrowserCommand(phrase), {
      action: 'set_webui_layout',
      layout: 'wide',
      label: 'WebUI wide layout',
    }, phrase);
  }
  assert.equal(resolveDirectBrowserCommand('show all cameras in wide view'), undefined);
  assert.equal(resolveDirectBrowserCommand('show Lot 7 cameras in widescreen'), undefined);
  assert.deepEqual(resolveDirectBrowserCommand('open Spotify'), {
    action: 'open_url',
    url: 'https://open.spotify.com/',
    label: 'Spotify',
  });
  assert.equal(
    resolveDirectBrowserCommand('find coffee shops near me')?.url,
    'https://www.google.com/maps/search/?api=1&query=coffee%20shops%20near%20me'
  );
  assert.equal(
    resolveDirectBrowserCommand('show me directions to Manila')?.url,
    'https://www.google.com/maps/dir/?api=1&destination=Manila'
  );
  assert.equal(resolveDirectBrowserCommand('tell me about Spotify'), undefined);
});

test('validateExternalUrl blocks loopback, private, CGNAT, metadata, and IPv6-mapped SSRF targets', () => {
  const blocked = [
    'http://localhost:8080/mcp',
    'http://foo.localhost/mcp',
    'http://127.0.0.1:3000/mcp',
    'http://10.0.0.5/mcp',
    'http://172.16.0.10/mcp',
    'http://192.168.1.50/mcp',
    'http://100.64.0.1/mcp',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]:8000/mcp',
    'http://[::ffff:127.0.0.1]/mcp',
    'http://[::ffff:7f00:1]/mcp',
    'http://homeassistant.local:8123/api',
    'http://metadata.google.internal/computeMetadata/v1/',
    'file:///etc/passwd',
    'javascript:alert(1)',
  ];

  for (const url of blocked) {
    assert.throws(() => validateExternalUrl(url), `Expected SSRF URL to be blocked: ${url}`);
  }

  const allowed = validateExternalUrl('https://mcp.example.com/v1/mcp');
  assert.equal(allowed.hostname, 'mcp.example.com');
  assert.equal(allowed.protocol, 'https:');
});

test('trusted internal MCP bypass requires an exact explicitly configured URL', () => {
  const routes = JSON.stringify([
    { url: 'https://homelab-mcp.ikoyski.top/mcp' },
    { url: 'https://api.ikoyski.top/kanban-mcp/mcp' },
  ]);

  assert.deepEqual(getConfiguredTrustedInternalMcpRoutes(routes), [
    { url: 'https://homelab-mcp.ikoyski.top/mcp' },
    { url: 'https://api.ikoyski.top/kanban-mcp/mcp' },
  ]);
  assert.equal(isTrustedInternalMcpUrl('https://homelab-mcp.ikoyski.top/mcp', routes), true);
  assert.equal(isTrustedInternalMcpUrl('https://api.ikoyski.top/kanban-mcp/mcp', routes), true);
  assert.equal(isTrustedInternalMcpUrl('https://homelab-mcp.ikoyski.top/other', routes), false);
  assert.equal(isTrustedInternalMcpUrl('https://homelab-mcp.ikoyski.top/mcp/', routes), false);
});

test('getEngineStatus reports the single Ollama provider and worker registry without exposing keys', async () => {
  const keys = ['OLLAMA_WORKERS', 'OLLAMA_BASE_URL', 'OLLAMA_LOCAL_MODEL', 'OLLAMA_API_KEY', 'OLLAMA_CLOUD_MODEL'] as const;
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) delete process.env[key];
    const unconfigured = await getEngineStatus('auto');
    assert.equal(unconfigured.ollamaConfigured, false);
    assert.deepEqual(unconfigured.ollamaWorkers, []);
    assert.equal(unconfigured.ollamaConfigurationError, null);

    process.env.OLLAMA_API_KEY = 'unit-test-secret';
    process.env.OLLAMA_WORKERS = JSON.stringify([
      { id: 'cloud', name: 'Ollama Cloud', kind: 'cloud', baseUrl: 'https://ollama.com', model: 'gemma4:31b', apiKeyEnv: 'OLLAMA_API_KEY' },
      { id: 'ai-pve-cpu', name: 'ai-pve CPU', kind: 'local', baseUrl: 'http://192.168.0.29:11434', model: 'qwen3:0.6b' },
    ]);
    const configured = await getEngineStatus('ollama');
    assert.equal(configured.ollamaConfigured, true);
    assert.equal(configured.ollamaWorkers.length, 2);
    assert.equal(configured.ollamaWorkers[0].model, 'gemma4:31b');
    assert.equal(configured.ollamaWorkers[1].baseUrl, 'http://192.168.0.29:11434');
    assert.match(configured.effectiveEngine, /Ollama Agent/);
    assert.doesNotMatch(JSON.stringify(configured.ollamaWorkers), /unit-test-secret/);
  } finally {
    for (const key of keys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('present_webui preflight blocks unchecked webpages and permits verified or YouTube embeds', () => {
  assert.equal(
    parsePresentWebUiArgs({
      kind: 'web_embed',
      title: 'Bad',
      subtitle: 'Bad',
      payloadJson: JSON.stringify({ url: 'javascript:alert(1)', embedMode: 'webpage' }),
    }),
    undefined
  );

  const yt = parsePresentWebUiArgs({
    kind: 'web_embed',
    title: 'Demo Video',
    subtitle: 'YouTube',
    payloadJson: JSON.stringify({ url: 'https://youtu.be/dQw4w9WgXcQ' }),
  });
  assert.ok(yt && yt.kind === 'web_embed');
  assert.equal(yt.embedMode, 'youtube');
  assert.equal(yt.youtubeVideoId, 'dQw4w9WgXcQ');

  const inspections: WebInspectionIndex = new Map();
  const blocked = prepareWebUiPresentation(
    {
      kind: 'web_embed',
      title: 'Docs',
      subtitle: 'Example',
      payloadJson: JSON.stringify({ url: 'https://example.org/docs', embedMode: 'webpage' }),
    },
    inspections
  );
  assert.equal(blocked.status, 'error');
  assert.equal(blocked.webUi, undefined);
  assert.equal(blocked.fallbackBrowserUrl, undefined);

  recordWebInspection(
    inspections,
    'web_inspect_url',
    { url: 'https://example.org/docs' },
    {
      requestedUrl: 'https://example.org/docs',
      url: 'https://example.org/docs',
      status: 200,
      pageTitle: 'Docs',
      iframeFriendly: false,
      reason: 'The site prohibits framing.',
    },
    'ok'
  );
  const blockedWithFallback = prepareWebUiPresentation(
    {
      kind: 'web_embed',
      title: 'Docs',
      subtitle: 'Example',
      payloadJson: JSON.stringify({ url: 'https://example.org/docs', embedMode: 'webpage' }),
    },
    inspections
  );
  assert.equal(blockedWithFallback.status, 'error');
  assert.equal(blockedWithFallback.webUi, undefined);
  assert.equal(blockedWithFallback.fallbackBrowserUrl, 'https://example.org/docs');
  assert.deepEqual(blockedWithFallback.result.browserFallback, {
    status: 'queued',
    url: 'https://example.org/docs',
    note: 'A browser-tab fallback has been queued for the client. Do not claim it has opened; the client will report success or show a click-to-open fallback.',
  });

  const unavailableInspections: WebInspectionIndex = new Map();
  recordWebInspection(
    unavailableInspections,
    'web_inspect_url',
    { url: 'https://example.org/unavailable' },
    {
      requestedUrl: 'https://example.org/unavailable',
      url: 'https://example.org/unavailable',
      status: 503,
      pageTitle: 'Unavailable',
      iframeFriendly: false,
    },
    'ok'
  );
  const unavailable = prepareWebUiPresentation(
    {
      kind: 'web_embed',
      title: 'Unavailable',
      subtitle: 'Example',
      payloadJson: JSON.stringify({ url: 'https://example.org/unavailable', embedMode: 'webpage' }),
    },
    unavailableInspections
  );
  assert.equal(unavailable.status, 'error');
  assert.equal(unavailable.fallbackBrowserUrl, undefined);

  recordWebInspection(
    inspections,
    'web_inspect_url',
    { url: 'https://example.org/docs' },
    {
      requestedUrl: 'https://example.org/docs',
      url: 'https://example.org/docs',
      status: 200,
      pageTitle: 'Docs',
      iframeFriendly: true,
    },
    'ok'
  );

  const allowed = prepareWebUiPresentation(
    {
      kind: 'web_embed',
      title: 'Docs',
      subtitle: 'Example',
      payloadJson: JSON.stringify({ url: 'https://example.org/docs', embedMode: 'webpage' }),
    },
    inspections
  );
  assert.equal(allowed.status, 'ok');
  assert.ok(allowed.webUi && allowed.webUi.kind === 'web_embed');
  assert.equal(allowed.webUi.inspection?.httpStatus, 200);
});


test('present_webui preserves exact Home Assistant Area and entity type filters', () => {
  const filtered = parsePresentWebUiArgs({
    kind: 'home_dashboard',
    title: 'First Floor Switches',
    subtitle: 'Smart Home',
    payloadJson: JSON.stringify({
      entities: [],
      scenes: [],
      totalPowerWatts: 0,
      areaFilter: 'First Floor',
      entityTypeFilter: 'switches',
    }),
  });

  assert.ok(filtered && filtered.kind === 'home_dashboard');
  assert.equal(filtered.areaFilter, 'First Floor');
  assert.equal(filtered.entityTypeFilter, 'switches');

  const unfiltered = parsePresentWebUiArgs({
    kind: 'home_dashboard',
    title: 'All Devices',
    subtitle: 'Smart Home',
    payloadJson: JSON.stringify({ entities: [], scenes: [], totalPowerWatts: 0 }),
  });
  assert.ok(unfiltered && unfiltered.kind === 'home_dashboard');
  assert.equal(unfiltered.entityTypeFilter, 'all');
  assert.equal(unfiltered.areaFilter, undefined);
});

test('AppAuthGate verifies passwords, HMAC-signed cookies, and same-origin mutation checks', () => {
  const prevHash = process.env.JARVIS_APP_PASSWORD_HASH;
  const prevSecret = process.env.JARVIS_SESSION_SECRET;
  try {
    const secret = 'correct-horse-battery-staple';
    process.env.JARVIS_APP_PASSWORD_HASH = crypto
      .createHash('sha256')
      .update(secret, 'utf8')
      .digest('hex');
    process.env.JARVIS_SESSION_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef';

    const gate = new AppAuthGate();
    assert.equal(gate.enabled, true);
    assert.equal(gate.verifyPassword(secret), true);
    assert.equal(gate.verifyPassword('wrong-password'), false);

    let setCookieHeader = '';
    const mockRes = {
      setHeader(name: string, val: string) {
        if (name.toLowerCase() === 'set-cookie') setCookieHeader = val;
      },
    } as unknown as import('express').Response;

    const sid = 'test-session-123';
    gate.setSessionCookie(mockRes, sid);
    assert.match(setCookieHeader, /^jarvis\.sid=/);

    const cookiePair = setCookieHeader.split(';')[0];
    const validHeaders: Record<string, string> = {
      cookie: cookiePair,
      origin: 'https://jarvis.example.com',
      host: 'jarvis.example.com',
    };
    const mockReqValid = {
      headers: validHeaders,
      get(h: string) {
        return validHeaders[h.toLowerCase()];
      },
    } as unknown as import('express').Request;

    assert.equal(gate.getSessionId(mockReqValid), sid);
    assert.equal(gate.isSameOriginMutation(mockReqValid), true);

    const tamperedHeaders: Record<string, string> = {
      cookie: `${cookiePair}tamper`,
      origin: 'https://evil.example',
      host: 'jarvis.example.com',
    };
    const tamperedReq = {
      headers: tamperedHeaders,
      get(h: string) {
        return tamperedHeaders[h.toLowerCase()];
      },
    } as unknown as import('express').Request;

    assert.equal(gate.getSessionId(tamperedReq), undefined);
    assert.equal(gate.isSameOriginMutation(tamperedReq), false);
  } finally {
    if (prevHash === undefined) delete process.env.JARVIS_APP_PASSWORD_HASH;
    else process.env.JARVIS_APP_PASSWORD_HASH = prevHash;
    if (prevSecret === undefined) delete process.env.JARVIS_SESSION_SECRET;
    else process.env.JARVIS_SESSION_SECRET = prevSecret;
  }
});

test('JarvisOAuthManager initializes cleanly in temp data dir and protects mismatched encrypted registry', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-oauth-test-'));
  const prevDir = process.env.JARVIS_DATA_DIR;
  const prevKey = process.env.JARVIS_TOKEN_ENCRYPTION_KEY;
  try {
    process.env.JARVIS_DATA_DIR = tmpDir;
    process.env.JARVIS_TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

    const mgr = new JarvisOAuthManager();
    await mgr.initialize();
    const sid = mgr.createSession();
    assert.equal(mgr.hasSession(sid), true);
    assert.deepEqual(mgr.getConnections(sid), []);

    const savedRemote = {
      id: 'ext-github-test-registration',
      name: 'GitHub MCP',
      url: 'https://api.githubcopilot.com/mcp/',
      transport: 'streamable-http' as const,
      bearerToken: 'github-pat-secret-value',
      clientId: 'client-id-secret-value',
      clientSecret: 'client-secret-value',
      headerMode: 'custom' as const,
      customHeaders: { 'X-Test-Api-Key': 'custom-header-secret-value' },
    };
    await mgr.saveRemoteMcpServer(savedRemote);
    const encryptedRegistry = await fs.readFile(path.join(tmpDir, 'mcp-registry.enc'), 'utf8');
    assert.doesNotMatch(encryptedRegistry, /github-pat-secret-value|client-secret-value|custom-header-secret-value/);

    const reloaded = new JarvisOAuthManager();
    await reloaded.initialize();
    assert.deepEqual(reloaded.getRemoteMcpServers(), [savedRemote]);
    await reloaded.removeRemoteMcpServer(savedRemote.id);

    const afterRemoval = new JarvisOAuthManager();
    await afterRemoval.initialize();
    assert.deepEqual(afterRemoval.getRemoteMcpServers(), []);

    mgr.logout(sid);
    assert.equal(mgr.hasSession(sid), false);

    // Simulate an unreadable encrypted registry file with wrong key: initialize must throw instead of overwriting
    await fs.writeFile(
      path.join(tmpDir, 'mcp-registry.enc'),
      JSON.stringify({
        version: 1,
        iv: crypto.randomBytes(12).toString('base64'),
        tag: crypto.randomBytes(16).toString('base64'),
        ciphertext: Buffer.from('not-decryptable').toString('base64'),
      }),
      'utf8'
    );
    process.env.JARVIS_TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    const mgr2 = new JarvisOAuthManager();
    await assert.rejects(() => mgr2.initialize(), /Unable to decrypt or load the persistent MCP registry/);
  } finally {
    if (prevDir === undefined) delete process.env.JARVIS_DATA_DIR;
    else process.env.JARVIS_DATA_DIR = prevDir;
    if (prevKey === undefined) delete process.env.JARVIS_TOKEN_ENCRYPTION_KEY;
    else process.env.JARVIS_TOKEN_ENCRYPTION_KEY = prevKey;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('theme catalog cleanly separates Lightweight and Animated tiers and dark-mode flags', () => {
  assert.deepEqual(
    LIGHTWEIGHT_THEMES.map((t) => t.id),
    ['dark', 'light']
  );
  assert.deepEqual(
    ANIMATED_THEMES.map((t) => t.id),
    ['dark-v2', 'light-v2', 'matrix', 'startrek', 'stark', 'terran', 'zerg', 'protoss']
  );
  assert.equal(THEME_OPTIONS.length, LIGHTWEIGHT_THEMES.length + ANIMATED_THEMES.length);
  assert.equal(isAnimatedTheme('dark'), false);
  assert.equal(isAnimatedTheme('light'), false);
  assert.equal(isAnimatedTheme('dark-v2'), true);
  assert.equal(isAnimatedTheme('protoss'), true);
  assert.equal(isDarkTheme('light'), false);
  assert.equal(isDarkTheme('light-v2'), false);
  assert.equal(isDarkTheme('stark'), true);
});


test('system telemetry derives truthful engine, MCP, voice, and recent activity values', () => {
  const status: AgentEngineStatus = {
    preferredMode: 'auto',
    internetConnectivity: 'online',
    effectiveEngine: 'OpenRouter Agent',
    autoProviderCandidate: 'Gemini Agent',
    claudeCliAvailable: false,
    claudeCliVersion: null,
    ollamaConfigured: false,
    ollamaWorkers: [],
    ollamaConfigurationError: null,
    openRouterConfigured: true,
    openRouterModel: '',
    anthropicApiConfigured: false,
    geminiConfigured: true,
    tavilyConfigured: false,
    homeAssistantUrlConfigured: false,
    homeAssistantTokenConfigured: false,
    homeAssistantLiveConfigured: false,
    mcpServerCount: 99,
    mcpToolCount: 999,
  };
  const servers: McpServerSummary[] = [
    {
      id: 'workspace',
      name: 'Workspace MCP',
      transport: 'builtin',
      status: 'connected',
      description: 'Local workspace tools',
      tools: [
        { serverId: 'workspace', name: 'read_file', description: 'Read a file', inputSchema: {} },
        { serverId: 'workspace', name: 'list_files', description: 'List files', inputSchema: {} },
      ],
    },
    {
      id: 'remote',
      name: 'Remote MCP',
      transport: 'streamable-http',
      status: 'error',
      description: 'Remote service',
      tools: [{ serverId: 'remote', name: 'remote_tool', description: 'Remote tool', inputSchema: {} }],
    },
    {
      id: 'offline',
      name: 'Offline MCP',
      transport: 'builtin',
      status: 'disconnected',
      description: 'Disconnected service',
      tools: [],
    },
  ];
  const logs: ToolExecutionLog[] = [
    {
      id: 'older',
      serverId: 'workspace',
      toolName: 'list_files',
      args: {},
      result: {},
      durationMs: 4,
      status: 'ok',
      timestamp: '2026-01-01T10:00:00.000Z',
    },
    {
      id: 'newer',
      serverId: 'workspace',
      toolName: 'read_file',
      args: {},
      result: {},
      durationMs: 8,
      status: 'error',
      timestamp: '2026-01-01T11:00:00.000Z',
    },
  ];

  const telemetry = deriveSystemTelemetry({
    workspace: 'Console',
    activityState: 'thinking',
    engineMode: 'auto',
    engineStatus: status,
    lastRuntime: 'Claude Code CLI',
    servers,
    recentLogs: logs,
    voicePersona: 'Jarvis (Iron Man Inspired)',
    ttsSettings: DEFAULT_TTS_ROUTER_SETTINGS,
  });

  assert.equal(telemetry.workspace, 'Console');
  assert.equal(telemetry.activity.label, 'PROCESSING');
  assert.equal(telemetry.engine.routingMode, 'AUTO ROUTER');
  assert.equal(telemetry.engine.firstChoice, 'Gemini Agent');
  assert.equal(telemetry.engine.selectedRuntime, null);
  assert.equal(telemetry.engine.lastRuntime, 'Claude Code CLI Agent');
  assert.equal(telemetry.mcp.connectedServers, 1);
  assert.equal(telemetry.mcp.totalServers, 3);
  assert.equal(telemetry.mcp.connectedTools, 2);
  assert.equal(telemetry.mcp.errorServers, 1);
  assert.equal(telemetry.voice.persona, 'Jarvis (Iron Man Inspired)');
  assert.equal(telemetry.voice.ttsMode, 'AUTO');
  assert.equal(telemetry.recentActivity?.toolName, 'read_file');
  assert.equal(telemetry.recentActivity?.serverName, 'Workspace MCP');
  assert.equal(telemetry.recentActivity?.status, 'error');
});

test('system telemetry keeps missing status unknown and separates manually selected runtime', () => {
  const base = {
    workspace: 'Agent Engine',
    activityState: 'idle' as const,
    engineMode: 'auto' as const,
    engineStatus: null,
    lastRuntime: null,
    servers: [],
    recentLogs: [],
    voicePersona: 'Jarvis',
    ttsSettings: DEFAULT_TTS_ROUTER_SETTINGS,
  };
  const loading = deriveSystemTelemetry(base);
  assert.equal(loading.activity.label, 'STANDBY');
  assert.equal(loading.engine.firstChoice, null);
  assert.equal(loading.engine.lastRuntime, 'NO REQUEST YET');
  assert.equal(loading.mcp.connectedServers, null);
  assert.equal(loading.mcp.connectedTools, null);
  assert.equal(loading.recentActivity, null);

  const manual = deriveSystemTelemetry({
    ...base,
    engineMode: 'anthropic-api',
    engineStatus: {
      preferredMode: 'anthropic-api',
      internetConnectivity: 'online',
      effectiveEngine: 'Anthropic API Agent',
      autoProviderCandidate: 'Gemini Agent',
      claudeCliAvailable: false,
      claudeCliVersion: null,
      ollamaConfigured: false,
      ollamaWorkers: [],
      ollamaConfigurationError: null,
      openRouterConfigured: false,
      openRouterModel: '',
      anthropicApiConfigured: true,
      geminiConfigured: false,
      tavilyConfigured: false,
      homeAssistantUrlConfigured: false,
      homeAssistantTokenConfigured: false,
      homeAssistantLiveConfigured: false,
      mcpServerCount: 0,
      mcpToolCount: 0,
    },
  });
  assert.equal(manual.engine.routingMode, 'MANUAL');
  assert.equal(manual.engine.firstChoice, null);
  assert.equal(manual.engine.selectedRuntime, 'Anthropic API Agent');
});


test('Media Stack service URLs permit private LAN targets and reject unsafe destinations', () => {
  assert.equal(normalizeMediaServiceBaseUrl('http://192.168.0.25:8096'), 'http://192.168.0.25:8096/');
  assert.equal(normalizeMediaServiceBaseUrl('http://media-pve:8989/sonarr'), 'http://media-pve:8989/sonarr/');
  assert.equal(normalizeMediaServiceBaseUrl('https://media.example.com:8096'), 'https://media.example.com:8096/');
  assert.throws(() => normalizeMediaServiceBaseUrl('http://127.0.0.1:8096'), /blocked/i);
  assert.throws(() => normalizeMediaServiceBaseUrl('http://169.254.169.254/latest/meta-data'), /blocked/i);
  assert.throws(() => normalizeMediaServiceBaseUrl('http://example.com:8096'), /HTTPS/i);
  assert.throws(() => normalizeMediaServiceBaseUrl('file:///etc/passwd'), /HTTP or HTTPS/i);
  assert.throws(() => normalizeMediaServiceBaseUrl('http://user:password@192.168.0.25:8096'), /credentials/i);
});

test('Media Stack credentials are AES-GCM encrypted, redacted, and survive restart', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-'));
  const key = crypto.randomBytes(32);
  try {
    const store = new MediaStackConfigStore({ dataDir: dir, encryptionKey: key });
    await store.initialize();
    const view = await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'media-stack-secret-token',
    });
    const jellyfin = view.services.find((service) => service.id === 'jellyfin');
    assert.equal(jellyfin?.configured, true);
    assert.equal(jellyfin?.hasApiKey, true);
    assert.equal(view.persistent, true);

    const encrypted = await fs.readFile(path.join(dir, 'media-stack.enc'), 'utf8');
    assert.doesNotMatch(encrypted, /media-stack-secret-token/);

    const restored = new MediaStackConfigStore({ dataDir: dir, encryptionKey: key });
    await restored.initialize();
    const restoredView = restored.getPublicConfig();
    const restoredJellyfin = restoredView.services.find((service) => service.id === 'jellyfin');
    assert.equal(restoredJellyfin?.configured, true);
    assert.equal(restoredJellyfin?.hasApiKey, true);
    assert.equal(JSON.stringify(restoredView).includes('media-stack-secret-token'), false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack configuration validates qBittorrent credential pairs and clears a service cleanly', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-validation-'));
  try {
    const store = new MediaStackConfigStore({ dataDir: dir, encryptionKey: crypto.randomBytes(32) });
    await store.initialize();
    await assert.rejects(
      store.updateService('qbittorrent', { baseUrl: 'http://192.168.0.25:8080', username: 'admin' }),
      /requires both/i
    );
    const saved = await store.updateService('qbittorrent', {
      baseUrl: 'http://192.168.0.25:8080',
      username: 'admin',
      password: 'private-password',
    });
    assert.equal(saved.services.find((service) => service.id === 'qbittorrent')?.configured, true);
    const cleared = await store.updateService('qbittorrent', { clearService: true });
    const qbit = cleared.services.find((service) => service.id === 'qbittorrent');
    assert.equal(qbit?.configured, false);
    assert.equal(qbit?.hasPassword, false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack connection test uses the configured Jellyfin URL and API key without returning credentials', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-fetch-'));
  const requests: Array<{ url: string; headers: Headers }> = [];
  try {
    const fakeFetch: typeof fetch = async (input, init) => {
      requests.push({ url: String(input), headers: new Headers(init?.headers) });
      return new Response(JSON.stringify({ Version: '10.9.0' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir,
      encryptionKey: crypto.randomBytes(32),
      fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-api-key',
    });
    const result = await store.testService('jellyfin');
    assert.equal(result.connected, true);
    assert.match(result.detail, /10.9.0/);
    assert.equal(requests[0].url, 'http://192.168.0.25:8096/System/Info');
    assert.equal(requests[0].headers.get('X-Emby-Token'), 'test-api-key');
    assert.equal(JSON.stringify(result).includes('test-api-key'), false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});


test('Media Stack browses the full Jellyfin TV series library without a search term and paginates', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-series-'));
  const requests: URL[] = [];
  try {
    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      const startIndex = Number(url.searchParams.get('StartIndex') || 0);
      const items = startIndex === 0
        ? [
            { Id: 'series-1', Name: 'Alpha Show', Type: 'Series', ProductionYear: 2020, Overview: 'First series', Genres: ['Drama'], ImageTags: { Primary: 'poster-a' } },
            { Id: 'series-2', Name: 'Bravo Show', Type: 'Series', ProductionYear: 2021, Overview: 'Second series' },
          ]
        : [{ Id: 'series-3', Name: 'Charlie Show', Type: 'Series', ProductionYear: 2022 }];
      return new Response(JSON.stringify({ Items: items, TotalRecordCount: 3 }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-jellyfin-key',
    });

    const first = await store.listSeries(2, 0) as {
      items: Array<{ id: string; name: string; genres?: string[]; primaryImageTag?: string }>;
      totalCount: number; startIndex: number; hasMore: boolean; nextStartIndex: number | null;
    };
    assert.equal(first.items.length, 2);
    assert.equal(first.items[0].name, 'Alpha Show');
    assert.deepEqual(first.items[0].genres, ['Drama']);
    assert.equal(first.items[0].primaryImageTag, 'poster-a');
    assert.equal(first.totalCount, 3);
    assert.equal(first.startIndex, 0);
    assert.equal(first.hasMore, true);
    assert.equal(first.nextStartIndex, 2);

    const second = await store.listSeries(2, first.nextStartIndex!) as {
      items: Array<{ id: string; name: string }>;
      totalCount: number; startIndex: number; hasMore: boolean; nextStartIndex: number | null;
    };
    assert.equal(second.items.length, 1);
    assert.equal(second.items[0].name, 'Charlie Show');
    assert.equal(second.startIndex, 2);
    assert.equal(second.hasMore, false);
    assert.equal(second.nextStartIndex, null);

    for (const url of requests) {
      assert.equal(url.pathname, '/Items');
      assert.equal(url.searchParams.get('IncludeItemTypes'), 'Series');
      assert.equal(url.searchParams.get('Recursive'), 'true');
      assert.equal(url.searchParams.has('SearchTerm'), false);
      assert.equal(url.searchParams.get('EnableTotalRecordCount'), 'true');
    }
    assert.equal(requests[0].searchParams.get('StartIndex'), '0');
    assert.equal(requests[1].searchParams.get('StartIndex'), '2');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack searches tracks and albums and finds artist names through Jellyfin Artists', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-music-'));
  const requests: URL[] = [];
  try {
    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      if (url.pathname === '/Artists') {
        return new Response(JSON.stringify({
          Items: [{
            Id: 'queen-artist', Name: 'Queen', Type: 'MusicArtist',
            ProductionYear: 1970, Genres: ['Rock'], Overview: 'British rock band',
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      const includeTypes = url.searchParams.get('IncludeItemTypes');
      const items = includeTypes === 'Audio'
        ? [{
            Id: 'track-1', Name: 'Bohemian Rhapsody', Type: 'Audio',
            Artists: ['Queen'], Album: 'A Night at the Opera', AlbumArtist: 'Queen',
            IndexNumber: 11, ParentIndexNumber: 1, RunTimeTicks: 3540000000,
            Genres: ['Rock'],
          }]
        : includeTypes === 'MusicAlbum'
          ? [{
              Id: 'album-1', Name: 'A Night at the Opera', Type: 'MusicAlbum',
              AlbumArtist: 'Queen', ProductionYear: 1975, Genres: ['Rock'],
            }]
          : [
              { Id: 'queen-artist', Name: 'Queen', Type: 'MusicArtist', Genres: ['Rock'] },
              {
                Id: 'track-1', Name: 'Bohemian Rhapsody', Type: 'Audio',
                Artists: ['Queen'], Album: 'A Night at the Opera', AlbumArtist: 'Queen',
                IndexNumber: 11, ParentIndexNumber: 1, RunTimeTicks: 3540000000,
                Genres: ['Rock'],
              },
              {
                Id: 'album-1', Name: 'A Night at the Opera', Type: 'MusicAlbum',
                AlbumArtist: 'Queen', ProductionYear: 1975, Genres: ['Rock'],
              },
            ];
      return new Response(JSON.stringify({ Items: items }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-jellyfin-key',
    });

    const results = await store.searchMusic('Queen', 'All', 10) as Array<{
      id: string; name: string; type: string; artists?: string[]; album?: string;
      albumArtist?: string; trackNumber?: number; discNumber?: number; genres?: string[];
    }>;
    assert.equal(results.length, 3);
    assert.equal(results[0].id, 'queen-artist');
    assert.equal(results[0].name, 'Queen');
    assert.equal(results[0].type, 'MusicArtist');
    assert.equal(results[1].id, 'track-1');
    assert.equal(results[1].name, 'Bohemian Rhapsody');
    assert.deepEqual(results[1].artists, ['Queen']);
    assert.equal(results[1].album, 'A Night at the Opera');
    assert.equal(results[1].albumArtist, 'Queen');
    assert.equal(results[1].trackNumber, 11);
    assert.equal(results[1].discNumber, 1);
    assert.equal(results[2].id, 'album-1');
    assert.equal(results[2].type, 'MusicAlbum');

    const artists = await store.searchMusic('Queen', 'Artist', 10) as Array<{ id: string; name: string }>;
    assert.equal(artists[0].id, 'queen-artist');
    const tracks = await store.searchMusic('Bohemian Rhapsody', 'Track', 10) as Array<{ type: string }>;
    assert.equal(tracks[0].type, 'Audio');
    const albums = await store.searchMusic('A Night at the Opera', 'Album', 10) as Array<{ type: string }>;
    assert.equal(albums[0].type, 'MusicAlbum');

    const artistRequests = requests.filter((url) => url.pathname === '/Artists');
    assert.ok(artistRequests.length >= 2);
    assert.equal(artistRequests[0].searchParams.get('SearchTerm'), 'Queen');
    const itemSearchRequests = requests.filter((url) => url.pathname === '/Items' && url.searchParams.has('searchTerm'));
    assert.ok(itemSearchRequests.some((url) => url.searchParams.get('IncludeItemTypes') === 'Audio,MusicAlbum,MusicArtist'));
    assert.ok(itemSearchRequests.some((url) => url.searchParams.get('IncludeItemTypes') === 'Audio'));
    assert.ok(itemSearchRequests.some((url) => url.searchParams.get('IncludeItemTypes') === 'MusicAlbum'));

    await store.searchLibrary('Blue Monday');
    const generalSearch = requests.find((url) =>
      url.pathname === '/Items' && url.searchParams.get('searchTerm') === 'Blue Monday'
    );
    assert.equal(generalSearch?.searchParams.get('IncludeItemTypes'), 'Movie,Series,Episode,Audio,MusicAlbum,MusicArtist');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack browses Jellyfin music without a search term and paginates each item type', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-music-list-'));
  const requests: URL[] = [];
  try {
    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      const type = (url.searchParams.get('IncludeItemTypes') || '').split(',')[0];
      const item = type === 'Audio'
        ? { Id: 'track-1', Name: 'Blue Monday', Type: 'Audio', Artists: ['New Order'], Album: 'Power, Corruption & Lies', AlbumArtist: 'New Order', IndexNumber: 1, ParentIndexNumber: 1, RunTimeTicks: 2400000000, Genres: ['Alternative'] }
        : type === 'MusicAlbum'
          ? { Id: 'album-1', Name: 'Power, Corruption & Lies', Type: 'MusicAlbum', AlbumArtist: 'New Order', ProductionYear: 1983, Genres: ['Alternative'] }
          : { Id: 'artist-1', Name: 'New Order', Type: 'MusicArtist' };
      return new Response(JSON.stringify({ Items: [item], TotalRecordCount: 2 }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-jellyfin-key',
    });

    const all = await store.listMusic('All', 1, 0) as {
      items: Array<{ id: string; name: string; type: string; artists?: string[]; album?: string; trackNumber?: number }>;
      totalCount: number; startIndex: number; limit: number; hasMore: boolean; nextStartIndex: number | null;
    };
    assert.equal(all.items[0].id, 'track-1');
    assert.equal(all.items[0].name, 'Blue Monday');
    assert.equal(all.items[0].type, 'Audio');
    assert.deepEqual(all.items[0].artists, ['New Order']);
    assert.equal(all.items[0].album, 'Power, Corruption & Lies');
    assert.equal(all.items[0].trackNumber, 1);
    assert.equal(all.totalCount, 2);
    assert.equal(all.startIndex, 0);
    assert.equal(all.limit, 1);
    assert.equal(all.hasMore, true);
    assert.equal(all.nextStartIndex, 1);

    await store.listMusic('Track', 25, 0);
    await store.listMusic('Album', 25, 0);
    await store.listMusic('Artist', 25, 0);

    assert.deepEqual(
      requests.map((url) => url.searchParams.get('IncludeItemTypes')),
      ['Audio,MusicAlbum,MusicArtist', 'Audio', 'MusicAlbum', 'MusicArtist'],
    );
    for (const url of requests) {
      assert.equal(url.pathname, '/Items');
      assert.equal(url.searchParams.get('Recursive'), 'true');
      assert.equal(url.searchParams.has('SearchTerm'), false);
      assert.equal(url.searchParams.get('EnableTotalRecordCount'), 'true');
    }
    assert.equal(requests[0].searchParams.get('StartIndex'), '0');
    assert.equal(requests[0].searchParams.get('Limit'), '1');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack retries a timed-out Sonarr series lookup once', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-sonarr-timeout-retry-'));
  let calls = 0;
  try {
    const fakeFetch: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      return new Response(JSON.stringify([{ title: 'The Mandalorian', year: 2019, tvdbId: 361753 }]), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('sonarr', {
      baseUrl: 'http://192.168.0.25:8989',
      apiKey: 'test-sonarr-key',
    });

    const result = await store.searchSeries('The Mandalorian') as Array<{ title: string; tvdbId: number }>;
    assert.equal(calls, 2);
    assert.equal(result[0].title, 'The Mandalorian');
    assert.equal(result[0].tvdbId, 361753);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack reports repeated Sonarr lookup timeouts with actionable diagnostics', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-sonarr-timeout-'));
  let calls = 0;
  try {
    const fakeFetch: typeof fetch = async () => {
      calls += 1;
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('sonarr', {
      baseUrl: 'http://192.168.0.25:8989',
      apiKey: 'test-sonarr-key',
    });

    await assert.rejects(
      store.searchSeries('The Mandalorian'),
      /series metadata lookup timed out after 12 seconds.*SkyHookProxy/is,
    );
    assert.equal(calls, 2);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack retries Sonarr series lookup after transient 503 responses', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-sonarr-retry-'));
  let calls = 0;
  try {
    const fakeFetch: typeof fetch = async () => {
      calls += 1;
      if (calls < 3) return new Response('Temporarily unavailable', { status: 503 });
      return new Response(JSON.stringify([{ title: 'Example Series', year: 2024, tvdbId: 123 }]), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('sonarr', {
      baseUrl: 'http://192.168.0.25:8989',
      apiKey: 'test-sonarr-key',
    });

    const result = await store.searchSeries('Example Series') as Array<{ title: string; tvdbId: number }>;
    assert.equal(calls, 3);
    assert.equal(result[0].title, 'Example Series');
    assert.equal(result[0].tvdbId, 123);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack reports persistent Sonarr 503 after three bounded attempts', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-sonarr-503-'));
  let calls = 0;
  try {
    const fakeFetch: typeof fetch = async () => {
      calls += 1;
      return new Response('Temporarily unavailable', { status: 503 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('sonarr', {
      baseUrl: 'http://192.168.0.25:8989',
      apiKey: 'test-sonarr-key',
    });

    await assert.rejects(
      store.searchSeries('Example Series'),
      /metadata lookup remained unavailable \(HTTP 503\) after 3 attempts/i,
    );
    assert.equal(calls, 3);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack does not retry non-retryable Sonarr lookup errors', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-sonarr-401-'));
  let calls = 0;
  try {
    const fakeFetch: typeof fetch = async () => {
      calls += 1;
      return new Response('Unauthorized', { status: 401 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('sonarr', {
      baseUrl: 'http://192.168.0.25:8989',
      apiKey: 'test-sonarr-key',
    });

    await assert.rejects(store.searchSeries('Example Series'), /Sonarr returned HTTP 401/i);
    assert.equal(calls, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack refuses to overwrite an encrypted configuration when the key is wrong', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-key-'));
  const key = crypto.randomBytes(32);
  try {
    const original = new MediaStackConfigStore({ dataDir: dir, encryptionKey: key });
    await original.initialize();
    await original.updateService('radarr', {
      baseUrl: 'http://192.168.0.25:7878',
      apiKey: 'radarr-secret',
    });
    const filePath = path.join(dir, 'media-stack.enc');
    const before = await fs.readFile(filePath, 'utf8');
    const wrongKeyStore = new MediaStackConfigStore({ dataDir: dir, encryptionKey: crypto.randomBytes(32) });
    await assert.rejects(wrongKeyStore.initialize(), /Unable to read the encrypted Media Stack configuration/i);
    assert.equal(await fs.readFile(filePath, 'utf8'), before);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack qBittorrent supports modern 204 cookie login and sends the matching Referer', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-qbit-'));
  const calls: Array<{ url: string; method: string; body: string | undefined; cookie: string | null; referer: string | null }> = [];
  try {
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method || 'GET';
      const body = typeof init?.body === 'string' ? init.body : undefined;
      const headers = new Headers(init?.headers);
      calls.push({ url, method, body, cookie: headers.get('Cookie'), referer: headers.get('Referer') });
      if (url.endsWith('/api/v2/auth/login')) {
        return new Response(null, {
          status: 204,
          headers: { 'Set-Cookie': 'SID=test-session; HttpOnly; Path=/' },
        });
      }
      if (url.endsWith('/api/v2/app/version')) return new Response('v5.2.0', { status: 200 });
      if (url.includes('/api/v2/torrents/info')) {
        return new Response(JSON.stringify([{ name: 'Example torrent', state: 'downloading', progress: 0.5, dlspeed: 1024, upspeed: 0, eta: 60, size: 1000 }]), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('qbittorrent', {
      baseUrl: 'http://192.168.0.25:8080',
      authMode: 'credentials',
      username: 'media-user',
      password: 'media-password',
    });
    const connection = await store.testService('qbittorrent');
    assert.equal(connection.connected, true);
    assert.match(connection.detail, /v5.2.0/);
    assert.match(calls[0].body || '', /username=media-user/);
    assert.match(calls[0].body || '', /password=media-password/);
    assert.equal(calls[0].referer, 'http://192.168.0.25:8080/');
    assert.equal(calls[1].cookie, 'SID=test-session');
    assert.equal(calls[1].referer, 'http://192.168.0.25:8080/');
    const queue = await store.getDownloadQueue() as { services: Array<{ service: string; items: Array<{ name: string }> }> };
    const qbit = queue.services.find((entry) => entry.service === 'qbittorrent');
    assert.equal(qbit?.items[0]?.name, 'Example torrent');
    assert.equal(JSON.stringify(connection).includes('media-password'), false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack keeps compatibility with legacy qBittorrent HTTP 200 Ok login responses', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-qbit-legacy-'));
  try {
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/api/v2/auth/login')) {
        return new Response('Ok.', { status: 200, headers: { 'Set-Cookie': 'SID=legacy-session; Path=/' } });
      }
      if (url.endsWith('/api/v2/app/version')) return new Response('v5.0.0', { status: 200 });
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('qbittorrent', {
      baseUrl: 'http://192.168.0.25:8080', username: 'legacy-user', password: 'legacy-password',
    });
    const result = await store.testService('qbittorrent');
    assert.equal(result.connected, true);
    assert.match(result.detail, /v5.0.0/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack supports qBittorrent 5.2+ API-key authentication without cookie login', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-qbit-key-'));
  const calls: Array<{ url: string; authorization: string | null }> = [];
  try {
    const fakeFetch: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      const url = String(input);
      calls.push({ url, authorization: headers.get('Authorization') });
      if (url.endsWith('/api/v2/app/version')) return new Response('v5.2.0', { status: 200 });
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('qbittorrent', {
      baseUrl: 'http://192.168.0.25:8080',
      authMode: 'credentials',
      username: 'old-user',
      password: 'old-password',
    });
    const saved = await store.updateService('qbittorrent', {
      authMode: 'api-key',
      apiKey: 'qbt_1234567890123456789012345678',
    });
    const qbit = saved.services.find((service) => service.id === 'qbittorrent');
    assert.equal(qbit?.configured, true);
    assert.equal(qbit?.hasApiKey, true);
    assert.equal(qbit?.hasUsername, false);
    const result = await store.testService('qbittorrent');
    assert.equal(result.connected, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].authorization, 'Bearer qbt_1234567890123456789012345678');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack gives a clear message for qBittorrent 5.2+ bad credentials', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-qbit-401-'));
  try {
    const fakeFetch: typeof fetch = async () => new Response('Unauthorized', { status: 401 });
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('qbittorrent', {
      baseUrl: 'http://192.168.0.25:8080', username: 'wrong-user', password: 'wrong-password',
    });
    await assert.rejects(store.testService('qbittorrent'), /rejected.*HTTP 401/i);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});


test('Media Stack exposes Jellyfin playback sessions and builds a base-path-safe desktop item URL', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-playback-sessions-'));
  const requests: Array<{ url: URL; method: string; token: string | null }> = [];
  try {
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      requests.push({ url, method: init?.method || 'GET', token: headers.get('X-Emby-Token') });
      if (url.pathname.endsWith('/Sessions')) {
        return new Response(JSON.stringify([
          {
            Id: 'desktop-session', UserName: 'admin', DeviceName: 'Jarvis desktop Chrome',
            DeviceType: 'Desktop', Client: 'Jellyfin Web', ApplicationVersion: '10.11',
            IsActive: true, SupportsMediaControl: true, SupportsRemoteControl: true,
            PlayableMediaTypes: ['Audio', 'Video'], SupportedCommands: ['Play', 'PlayState'],
            NowPlayingItem: { Id: 'playing-1', Name: 'Current film', MediaType: 'Video' },
            PlayState: { IsPaused: false, PositionTicks: 100, VolumeLevel: 60 },
          },
          {
            Id: 'unsupported-session', DeviceName: 'Read-only client', Client: 'Unknown Client',
            SupportsMediaControl: false, PlayableMediaTypes: ['Video'], SupportedCommands: [],
          },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/System/Info/Public')) {
        return new Response(JSON.stringify({ Id: 'server-123' }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096/jellyfin',
      apiKey: 'test-jellyfin-key',
    });

    const sessions = await store.getPlaybackSessions() as Array<{
      sessionId: string; client: string; deviceName: string;
      supportsMediaControl: boolean; supportedCommands: string[];
      nowPlaying: string; volumeLevel: number;
    }>;
    assert.equal(sessions.length, 2);
    assert.equal(sessions[0].sessionId, 'desktop-session');
    assert.equal(sessions[0].client, 'Jellyfin Web');
    assert.equal(sessions[0].deviceName, 'Jarvis desktop Chrome');
    assert.equal(sessions[0].supportsMediaControl, true);
    assert.deepEqual(sessions[0].supportedCommands, ['Play', 'PlayState']);
    assert.equal(sessions[0].nowPlaying, 'Current film');
    assert.equal(sessions[0].volumeLevel, 60);
    assert.equal(sessions[1].supportsMediaControl, false);

    const link = await store.getDesktopWebUrl('movie-1');
    const desktopUrl = new URL(link.url);
    assert.equal(desktopUrl.pathname, '/jellyfin/web/');
    assert.equal(desktopUrl.hash, '#/details?id=movie-1&serverId=server-123');
    assert.equal(link.serverId, 'server-123');
    assert.ok(requests.every((request) => request.token === 'test-jellyfin-key'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack permits large Jellyfin session lists while keeping the generic response limit', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-large-sessions-'));
  const largePayload = 'x'.repeat(1_100_000);
  try {
    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/Sessions')) {
        return new Response(JSON.stringify([{
          Id: 'desktop-session', UserName: 'admin', DeviceName: 'Jarvis desktop Chrome',
          Client: 'Jellyfin Web', IsActive: true, SupportsMediaControl: true,
          PlayableMediaTypes: ['Audio', 'Video'], SupportedCommands: ['Play', 'PlayState'],
          DiagnosticPayload: largePayload,
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/System/Info/Public')) {
        return new Response(JSON.stringify({ Id: 'server-123', DiagnosticPayload: largePayload }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-jellyfin-key',
    });

    const sessions = await store.getPlaybackSessions() as Array<{
      sessionId: string; deviceName: string; supportedCommands: string[];
    }>;
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].sessionId, 'desktop-session');
    assert.equal(sessions[0].deviceName, 'Jarvis desktop Chrome');
    assert.deepEqual(sessions[0].supportedCommands, ['Play', 'PlayState']);

    await assert.rejects(
      store.getDesktopWebUrl('movie-1'),
      /media service response exceeded the 1 MB safety limit/i,
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack starts playback on a selected Jellyfin session and verifies the item type and target capabilities', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-playback-start-'));
  const calls: Array<{ url: URL; method: string; token: string | null }> = [];
  let playbackStarted = false;
  try {
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      calls.push({ url, method: init?.method || 'GET', token: headers.get('X-Emby-Token') });
      if (url.pathname.endsWith('/Sessions')) {
        return new Response(JSON.stringify([{
          Id: 'tv-session', UserId: '11111111-1111-4111-8111-111111111111', DeviceName: 'Living Room TV', Client: 'Jellyfin Android TV',
          SupportsMediaControl: true, PlayableMediaTypes: ['Audio', 'Video'],
          SupportedCommands: ['Play', 'PlayState'],
          ...(playbackStarted ? {
            NowPlayingItem: { Id: 'movie-1', Name: 'Interstellar', MediaType: 'Video' },
            PlayState: { IsPaused: false, PositionTicks: 0 },
            LastPlaybackCheckIn: '2026-12-04T04:00:00Z',
          } : {}),
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Items/movie-1')) {
        return new Response(JSON.stringify({ Id: 'movie-1', Name: 'Interstellar', Type: 'Movie' }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.pathname.endsWith('/Sessions/tv-session/Playing')) {
        playbackStarted = true;
        return new Response(null, { status: 204 });
      }
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-jellyfin-key',
    });

    const result = await store.playItem('tv-session', ['movie-1'], 'PlayNow') as {
      accepted: boolean; deviceName: string; itemNames: string[]; itemIds: string[];
      verification: { status: string; attempts: number; nowPlayingItemId?: string };
    };
    assert.equal(result.accepted, true);
    assert.equal(result.deviceName, 'Living Room TV');
    assert.deepEqual(result.itemNames, ['Interstellar']);
    assert.deepEqual(result.itemIds, ['movie-1']);
    assert.equal(result.verification.status, 'confirmed');
    assert.equal(result.verification.attempts, 1);
    assert.equal(result.verification.nowPlayingItemId, 'movie-1');
    const playCall = calls.find((call) => call.url.pathname.endsWith('/Sessions/tv-session/Playing'));
    assert.ok(playCall);
    assert.equal(playCall.method, 'POST');
    assert.equal(playCall.url.searchParams.get('playCommand'), 'PlayNow');
    assert.equal(playCall.url.searchParams.get('itemIds'), 'movie-1');
    const itemLookup = calls.find((call) => call.url.pathname.endsWith('/Items/movie-1'));
    assert.equal(itemLookup?.url.searchParams.get('userId'), '11111111-1111-4111-8111-111111111111');
    assert.ok(calls.every((call) => call.token === 'test-jellyfin-key'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack resolves a Jellyfin playback session username through the Users API when UserId is absent', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-playback-user-fallback-'));
  const calls: Array<{ url: URL; method: string; token: string | null }> = [];
  let userLookups = 0;
  let playbackStarted = false;
  try {
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      calls.push({ url, method: init?.method || 'GET', token: headers.get('X-Emby-Token') });
      if (url.pathname.endsWith('/Sessions')) {
        return new Response(JSON.stringify([{
          Id: 'chrome-session', UserName: 'ikoyski', DeviceName: 'Desktop Chrome',
          SupportsMediaControl: true, PlayableMediaTypes: ['Video'],
          SupportedCommands: ['Play', 'PlayState'],
          ...(playbackStarted ? {
            NowPlayingItem: { Id: 'movie-1', Name: 'The Animatrix', MediaType: 'Video' },
            PlayState: { IsPaused: false, PositionTicks: 0 },
          } : {}),
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Users')) {
        userLookups += 1;
        return new Response(JSON.stringify([
          { Id: '22222222-2222-4222-8222-222222222222', Name: 'another-user' },
          { Id: '11111111111141118111111111111111', Name: 'Ikoyski' },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Items/movie-1')) {
        return new Response(JSON.stringify({ Id: 'movie-1', Name: 'The Animatrix', Type: 'Movie' }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.pathname.endsWith('/Sessions/chrome-session/Playing')) {
        playbackStarted = true;
        return new Response(null, { status: 204 });
      }
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-jellyfin-key',
    });

    const result = await store.playItem('chrome-session', ['movie-1']) as {
      accepted: boolean; itemIds: string[]; itemNames: string[];
      verification: { status: string; nowPlayingItemId?: string };
    };
    assert.equal(result.accepted, true);
    assert.deepEqual(result.itemIds, ['movie-1']);
    assert.deepEqual(result.itemNames, ['The Animatrix']);
    assert.equal(result.verification.status, 'confirmed');
    assert.equal(result.verification.nowPlayingItemId, 'movie-1');
    assert.equal(userLookups, 2, 'resolve the user initially and revalidate the same identity before playback');

    const itemLookup = calls.find((call) => call.url.pathname.endsWith('/Items/movie-1'));
    assert.equal(itemLookup?.url.searchParams.get('userId'), '11111111111141118111111111111111');
    const playCall = calls.find((call) => call.url.pathname.endsWith('/Sessions/chrome-session/Playing'));
    assert.equal(playCall?.method, 'POST');
    assert.ok(calls.filter((call) => call.url.pathname.endsWith('/Users')).every((call) =>
      call.method === 'GET' && call.token === 'test-jellyfin-key'));
    assert.ok(calls.every((call) => call.token === 'test-jellyfin-key'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack refuses ambiguous Jellyfin username-to-user-ID mappings', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-playback-user-ambiguous-'));
  let itemLookups = 0;
  let playRequests = 0;
  try {
    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/Sessions')) {
        return new Response(JSON.stringify([{
          Id: 'chrome-session', UserName: 'ikoyski', DeviceName: 'Desktop Chrome',
          SupportsMediaControl: true, PlayableMediaTypes: ['Video'],
          SupportedCommands: ['Play', 'PlayState'],
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Users')) {
        return new Response(JSON.stringify([
          { Id: '11111111-1111-4111-8111-111111111111', Name: 'ikoyski' },
          { Id: '22222222-2222-4222-8222-222222222222', Name: 'IKOYSKI' },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Items/movie-1')) itemLookups += 1;
      if (url.pathname.endsWith('/Sessions/chrome-session/Playing')) playRequests += 1;
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-jellyfin-key',
    });

    await assert.rejects(
      store.playItem('chrome-session', ['movie-1']),
      /multiple users matching.*will not guess/i,
    );
    assert.equal(itemLookups, 0);
    assert.equal(playRequests, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack preserves Jellyfin playback HTTP error details', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-playback-http-error-'));
  try {
    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/Sessions')) {
        return new Response(JSON.stringify([{
          Id: 'desktop-session', UserId: '11111111-1111-4111-8111-111111111111', DeviceName: 'Chrome', SupportsMediaControl: true,
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Items/movie-1')) {
        return new Response(JSON.stringify({
          Id: 'movie-1', Name: 'The Animatrix', Type: 'Movie',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Sessions/desktop-session/Playing')) {
        return new Response(JSON.stringify({
          title: 'One or more validation errors occurred.',
          errors: { itemIds: ['The selected item cannot be played by this session.'] },
        }), { status: 400, headers: { 'Content-Type': 'application/problem+json' } });
      }
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-jellyfin-key',
    });

    await assert.rejects(
      store.playItem('desktop-session', ['movie-1'], 'PlayNow'),
      /Jellyfin returned HTTP 400.*One or more validation errors occurred.*itemIds: The selected item cannot be played by this session/i,
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack resolves a Jellyfin artist to an instant mix before remote playback', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-playback-artist-'));
  const calls: URL[] = [];
  let playbackStarted = false;
  try {
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      calls.push(url);
      if (url.pathname.endsWith('/Sessions')) {
        return new Response(JSON.stringify([{
          Id: 'music-session', UserId: '11111111-1111-4111-8111-111111111111', DeviceName: 'Office speaker', Client: 'Jellyfin',
          SupportsMediaControl: true, PlayableMediaTypes: ['Audio'], SupportedCommands: ['Play', 'PlayState'],
          ...(playbackStarted ? {
            NowPlayingItem: { Id: 'track-1', Name: 'Papercut', MediaType: 'Audio' },
            PlayState: { IsPaused: false, PositionTicks: 0 },
          } : {}),
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Items/artist-1')) {
        return new Response(JSON.stringify({ Id: 'artist-1', Name: 'Linkin Park', Type: 'MusicArtist' }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.pathname.endsWith('/Items/artist-1/InstantMix')) {
        return new Response(JSON.stringify({ Items: [
          { Id: 'track-1', Name: 'Papercut', Type: 'Audio' },
          { Id: 'track-2', Name: 'In the End', Type: 'Audio' },
        ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Sessions/music-session/Playing')) {
        playbackStarted = true;
        return new Response(null, { status: 204 });
      }
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-jellyfin-key',
    });

    const result = await store.playItem('music-session', ['artist-1']) as {
      itemIds: string[]; itemNames: string[];
    };
    assert.deepEqual(result.itemIds, ['track-1', 'track-2']);
    assert.deepEqual(result.itemNames, ['Papercut', 'In the End']);
    const playCall = calls.find((url) => url.pathname.endsWith('/Sessions/music-session/Playing'));
    assert.equal(playCall?.searchParams.get('itemIds'), 'track-1,track-2');
    const artistLookup = calls.find((url) => url.pathname.endsWith('/Items/artist-1'));
    const instantMixLookup = calls.find((url) => url.pathname.endsWith('/Items/artist-1/InstantMix'));
    assert.equal(artistLookup?.searchParams.get('userId'), '11111111-1111-4111-8111-111111111111');
    assert.equal(instantMixLookup?.searchParams.get('userId'), '11111111-1111-4111-8111-111111111111');
    assert.ok(instantMixLookup);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack confirms album playback when Jellyfin reports a child track as NowPlayingItem', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-playback-album-'));
  const calls: Array<{ url: URL; method: string; token: string | null }> = [];
  let playbackStarted = false;
  try {
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      calls.push({ url, method: init?.method || 'GET', token: headers.get('X-Emby-Token') });
      if (url.pathname.endsWith('/Sessions')) {
        return new Response(JSON.stringify([{
          Id: 'music-session', UserId: '11111111-1111-4111-8111-111111111111',
          DeviceName: 'Desktop Chrome', Client: 'Jellyfin Web',
          SupportsMediaControl: true, PlayableMediaTypes: ['Audio'],
          SupportedCommands: ['Play', 'PlayState'],
          ...(playbackStarted ? {
            NowPlayingItem: { Id: 'track-1', Name: 'Papercut', MediaType: 'Audio' },
            PlayState: { IsPaused: false, PositionTicks: 0 },
          } : {}),
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Items/album-1')) {
        return new Response(JSON.stringify({
          Id: 'album-1', Name: 'Hybrid Theory', Type: 'MusicAlbum',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Items') && url.searchParams.get('ParentId') === 'album-1') {
        return new Response(JSON.stringify({ Items: [
          { Id: 'track-1', Name: 'Papercut', Type: 'Audio' },
          { Id: 'track-2', Name: 'One Step Closer', Type: 'Audio' },
        ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Sessions/music-session/Playing')) {
        playbackStarted = true;
        return new Response(null, { status: 204 });
      }
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-jellyfin-key',
    });

    const result = await store.playItem('music-session', ['album-1'], 'PlayNow') as {
      accepted: boolean;
      itemIds: string[];
      itemNames: string[];
      verification: { status: string; nowPlayingItemId?: string; nowPlayingItem?: string };
    };
    assert.equal(result.accepted, true);
    assert.deepEqual(result.itemIds, ['album-1']);
    assert.deepEqual(result.itemNames, ['Hybrid Theory']);
    assert.equal(result.verification.status, 'confirmed');
    assert.equal(result.verification.nowPlayingItemId, 'track-1');
    assert.equal(result.verification.nowPlayingItem, 'Papercut');

    const albumTracksLookup = calls.find((call) =>
      call.url.pathname.endsWith('/Items') && call.url.searchParams.get('ParentId') === 'album-1');
    assert.equal(albumTracksLookup?.url.searchParams.get('IncludeItemTypes'), 'Audio');
    assert.equal(albumTracksLookup?.url.searchParams.get('userId'), '11111111-1111-4111-8111-111111111111');
    const playCall = calls.find((call) => call.url.pathname.endsWith('/Sessions/music-session/Playing'));
    assert.equal(playCall?.url.searchParams.get('itemIds'), 'album-1');
    assert.ok(calls.every((call) => call.token === 'test-jellyfin-key'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack sends Jellyfin play-state commands only to sessions advertising PlayState', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-playback-controls-'));
  const calls: Array<{ url: URL; method: string }> = [];
  try {
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      calls.push({ url, method: init?.method || 'GET' });
      if (url.pathname.endsWith('/Sessions')) {
        return new Response(JSON.stringify([{
          Id: 'desktop-session', DeviceName: 'Desktop Chrome', Client: 'Jellyfin Web',
          SupportsMediaControl: true, SupportedCommands: ['Play', 'PlayState'],
          PlayableMediaTypes: ['Audio', 'Video'],
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.includes('/Playing/')) return new Response(null, { status: 204 });
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-jellyfin-key',
    });

    await store.controlPlayback('desktop-session', 'Seek', 123000000);
    const seekCall = calls.find((call) => call.url.pathname.endsWith('/Sessions/desktop-session/Playing/Seek'));
    assert.ok(seekCall);
    assert.equal(seekCall.method, 'POST');
    assert.equal(seekCall.url.searchParams.get('seekPositionTicks'), '123000000');

    await store.controlPlayback('desktop-session', 'Unpause');
    assert.ok(calls.some((call) => call.url.pathname.endsWith('/Sessions/desktop-session/Playing/Unpause')));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack sends volume and mute commands only when the Jellyfin session advertises them', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-playback-volume-'));
  const calls: Array<{ url: URL; method: string; body: string | undefined }> = [];
  try {
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const body = typeof init?.body === 'string' ? init.body : undefined;
      calls.push({ url, method: init?.method || 'GET', body });
      if (url.pathname.endsWith('/Sessions')) {
        return new Response(JSON.stringify([{
          Id: 'tv-session', DeviceName: 'Living Room TV',
          IsActive: true, SupportsMediaControl: true,
          SupportedCommands: ['VolumeUp', 'VolumeDown', 'Unmute', 'ToggleMute', 'SetVolume'],
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Sessions/tv-session/Command/VolumeUp') ||
          url.pathname.endsWith('/Sessions/tv-session/Command/ToggleMute') ||
          url.pathname.endsWith('/Sessions/tv-session/Command')) {
        return new Response(null, { status: 204 });
      }
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-jellyfin-key',
    });

    await store.controlPlayback('tv-session', 'VolumeUp');
    await store.controlPlayback('tv-session', 'ToggleMute');
    await store.controlPlayback('tv-session', 'SetVolume', undefined, 35);

    const volumeUp = calls.find((call) => call.url.pathname.endsWith('/Command/VolumeUp'));
    const mute = calls.find((call) => call.url.pathname.endsWith('/Command/ToggleMute'));
    const setVolume = calls.find((call) => call.url.pathname.endsWith('/Command') && call.body);
    assert.equal(volumeUp?.method, 'POST');
    assert.equal(mute?.method, 'POST');
    assert.equal(setVolume?.method, 'POST');
    assert.deepEqual(JSON.parse(setVolume?.body || '{}'), {
      Name: 'SetVolume', Arguments: { Volume: '35' },
    });
    assert.equal(calls.filter((call) => call.method === 'POST').length, 3);
    await assert.rejects(
      store.controlPlayback('tv-session', 'SetVolume'),
      /requires an integer volume between 0 and 100/i,
    );
    await assert.rejects(
      store.controlPlayback('tv-session', 'SetVolume', undefined, 101),
      /requires an integer volume between 0 and 100/i,
    );
    await assert.rejects(
      store.controlPlayback('tv-session', 'Mute'),
      /does not advertise the Mute volume-control command/i,
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Media Stack refuses unsupported playback targets and non-playable TV containers', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-playback-guard-'));
  let itemLookups = 0;
  let playRequests = 0;
  try {
    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/Sessions')) {
        return new Response(JSON.stringify([
          {
            Id: 'unsupported-session', DeviceName: 'Read-only client',
            SupportsMediaControl: false, SupportedCommands: [],
          },
          {
            Id: 'missing-user-session', DeviceName: 'Session without user context',
            IsActive: true, SupportsMediaControl: true, PlayableMediaTypes: ['Video'],
            SupportedCommands: ['Play', 'PlayState'],
          },
          {
            Id: 'inactive-session', DeviceName: 'Old browser session',
            IsActive: false, SupportsMediaControl: true, PlayableMediaTypes: ['Video'],
            SupportedCommands: ['Play', 'PlayState'],
          },
          {
            Id: 'valid-session', UserId: '11111111-1111-4111-8111-111111111111', DeviceName: 'Living Room TV',
            IsActive: true, SupportsMediaControl: true, PlayableMediaTypes: ['Video'],
            SupportedCommands: ['Play', 'PlayState'],
          },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/Items/series-1')) {
        itemLookups += 1;
        return new Response(JSON.stringify({ Id: 'series-1', Name: 'Example Series', Type: 'Series' }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.pathname.endsWith('/Sessions/valid-session/Playing')) {
        playRequests += 1;
        return new Response(null, { status: 204 });
      }
      return new Response('Not found', { status: 404 });
    };
    const store = new MediaStackConfigStore({
      dataDir: dir, encryptionKey: crypto.randomBytes(32), fetchImpl: fakeFetch,
    });
    await store.initialize();
    await store.updateService('jellyfin', {
      baseUrl: 'http://192.168.0.25:8096',
      apiKey: 'test-jellyfin-key',
    });

    await assert.rejects(
      store.playItem('unsupported-session', ['series-1']),
      /does not advertise remote media playback/i,
    );
    await assert.rejects(
      store.playItem('inactive-session', ['series-1']),
      /is no longer active/i,
    );
    await assert.rejects(
      store.playItem('missing-user-session', ['series-1']),
      /did not provide a valid user ID/i,
    );
    await assert.rejects(
      store.playItem('valid-session', ['series-1']),
      /series or season is a container.*choose an episode/i,
    );
    assert.equal(itemLookups, 1);
    assert.equal(playRequests, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
