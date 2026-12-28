import 'dotenv/config';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';
import path from 'path';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import { executeAssistantTurn, getEngineStatus } from './server/agentOrchestrator.ts';
import { AppAuthGate } from './server/authGate.ts';
import { TtsQuotaError, transcribeAudioClip } from './server/geminiClient.ts';
import { getTtsProviderCatalog, synthesizeSpeechWithRouter } from './server/ttsRouter.ts';
import { createMcpManager, isTrustedInternalMcpUrl, mcpManager, runWithMcpManager, type McpHubManager } from './server/mcpManager.ts';
import { JarvisOAuthManager, type OAuthMcpTransport } from './server/oauthManager.ts';
import { isGoogleWorkspaceServiceUrl as isGoogleWorkspaceMcpUrl } from './src/config/googleWorkspace.ts';
import { MEDIA_STACK_SERVICES, mediaStackConfigStore, type MediaStackServiceId } from './server/mediaStack.ts';
import { VOICE_PERSONAS } from './src/config/voices.ts';
import { registerCctvRoutes } from './server/cctv.ts';
import { connectivityMonitor } from './server/sentinel/connectivityMonitor.ts';
import { publishSentinelEvent, subscribeSentinelEvents, createSentinelEvent } from './server/sentinel/eventBus.ts';
import { normalizeGrafanaWebhook } from './server/sentinel/grafanaWebhook.ts';
import { normalizePlayframeWebhook } from './server/sentinel/playframeWebhook.ts';
import { SentinelService } from './server/sentinel/service.ts';
import { SentinelHomelabInvestigator } from './server/sentinel/homelabInvestigator.ts';
import { diagnoseSentinelIncident } from './server/sentinel/diagnosis.ts';
import { schedulerService } from './server/scheduler.ts';
import type { AutoAiProviderId, TtsRoutingMode } from './src/types/providers.ts';
import type { EngineMode, HomeEntity, PrebuiltVoiceName, VoicePersona } from './src/types/assistant.ts';

const authGate = new AppAuthGate();
const oauthManager = new JarvisOAuthManager();
const acceptedPlayframeEvents = new Map<string, number>();
const PLAYFRAME_EVENT_DEDUPE_TTL_MS = 24 * 60 * 60 * 1000;
const PLAYFRAME_EVENT_DEDUPE_MAX_ENTRIES = 1000;

const sessionManagers = new Map<string, { manager: McpHubManager; lastUsedAt: number }>();
const sessionInitLocks = new Map<string, Promise<McpHubManager>>();
const sessionSyncLocks = new Map<string, Promise<void>>();
const connectedTokenFingerprints = new Map<string, Map<string, string>>();
const connectionErrors = new Map<string, Map<string, string>>();


function getMcpConnectionTransportUrl(connection: { url: string }): string {
  // OAuth resource URLs are no longer rewritten; the allowlist matches the exact registered URL.
  return connection.url;
}

async function connectAuthorizedMcpConnection(
  manager: McpHubManager,
  connection: { id: string; name: string; url: string; transport: OAuthMcpTransport },
  accessToken: string
): Promise<void> {
  if (isGoogleWorkspaceMcpUrl(connection.url)) {
    await manager.addRemoteMcpServer({
      id: `ext-google-${connection.id}`,
      name: connection.name,
      transport: 'stateless-http',
      url: connection.url,
      bearerToken: accessToken,
      oauthConnectionId: connection.id,
    });
    return;
  }

  if (isTrustedInternalMcpUrl(connection.url)) {
    await manager.addTrustedInternalMcpServer({
      name: connection.name,
      url: connection.url,
      bearerToken: accessToken,
    });
    return;
  }

  await manager.addRemoteMcpServer({
    name: connection.name,
    transport: connection.transport,
    url: connection.url,
    bearerToken: accessToken,
  });
}

function isAuthenticated(req: Request): boolean {
  if (!authGate.enabled) return true;
  const sessionId = authGate.getSessionId(req);
  return Boolean(
    sessionId && authGate.isSessionAuthenticated(sessionId) && oauthManager.hasSession(sessionId)
  );
}

function ensureSessionId(req: Request, res: Response): string {
  const existing = authGate.getSessionId(req);
  if (existing && oauthManager.hasSession(existing)) return existing;
  const sessionId = oauthManager.createSession();
  authGate.setSessionCookie(res, sessionId);
  return sessionId;
}

async function getSessionMcpManager(sessionId: string): Promise<McpHubManager> {
  const existing = sessionManagers.get(sessionId);
  if (existing) {
    existing.lastUsedAt = Date.now();
    return existing.manager;
  }

  const inflight = sessionInitLocks.get(sessionId);
  if (inflight) return inflight;

  const initPromise = (async () => {
    const manager = createMcpManager({
      resolveGoogleWorkspaceAccessToken: (connectionId) => oauthManager.getAccessToken(sessionId, connectionId),
    });
    await manager.init();
    sessionManagers.set(sessionId, { manager, lastUsedAt: Date.now() });
    return manager;
  })().finally(() => {
    sessionInitLocks.delete(sessionId);
  });

  sessionInitLocks.set(sessionId, initPromise);
  return initPromise;
}

async function removeSessionManager(sessionId: string): Promise<void> {
  const entry = sessionManagers.get(sessionId);
  if (entry) await entry.manager.close();
  sessionManagers.delete(sessionId);
  sessionInitLocks.delete(sessionId);
  sessionSyncLocks.delete(sessionId);
  connectedTokenFingerprints.delete(sessionId);
  connectionErrors.delete(sessionId);
}

async function cleanupExpiredSessions(): Promise<void> {
  const expired = new Set(oauthManager.cleanupExpiredSessions());
  const cutoff = Date.now() - 12 * 60 * 60 * 1000;
  for (const [sessionId, entry] of sessionManagers.entries()) {
    if (entry.lastUsedAt < cutoff) expired.add(sessionId);
  }
  for (const sessionId of expired) {
    authGate.revokeSession(sessionId);
    await removeSessionManager(sessionId);
    oauthManager.logout(sessionId);
  }
}

async function runEnsureRemoteMcpConnections(
  sessionId: string,
  manager: McpHubManager,
  retryConnectionId?: string
): Promise<void> {
  const tokenFingerprints = connectedTokenFingerprints.get(sessionId) || new Map<string, string>();
  const errors = connectionErrors.get(sessionId) || new Map<string, string>();

  for (const connection of oauthManager.getConnections(sessionId)) {
    if (retryConnectionId && connection.id !== retryConnectionId) continue;
    if (!retryConnectionId && errors.has(connection.id)) continue;
    if (retryConnectionId === connection.id) errors.delete(connection.id);

    const transportUrl = getMcpConnectionTransportUrl(connection);
    let accessToken: string;
    try {
      accessToken = await oauthManager.getAccessToken(sessionId, connection.id);
    } catch (error) {
      const existing = manager.listServers().find(
        (server) => server.name === connection.name && (server.url === transportUrl || server.url === connection.url)
      );
      if (existing) await manager.removeServer(existing.id);
      tokenFingerprints.delete(connection.id);
      errors.set(
        connection.id,
        error instanceof Error ? error.message : 'OAuth authorization is required.'
      );
      continue;
    }

    const googleWorkspace = isGoogleWorkspaceMcpUrl(transportUrl);
    const tokenFingerprint = crypto.createHash('sha256').update(accessToken).digest('hex');
    const existing = manager.listServers().find(
      (server) => server.name === connection.name && server.url === transportUrl
    );

    // Google access tokens stay inside JarvisOAuthManager. A connected Workspace
    // server resolves a fresh token for each tool call, so it needs no reconnect
    // when the token rotates or refreshes.
    if (googleWorkspace && existing?.status === 'connected' && retryConnectionId !== connection.id) {
      tokenFingerprints.delete(connection.id);
      errors.delete(connection.id);
      continue;
    }
    if (!googleWorkspace && tokenFingerprints.get(connection.id) === tokenFingerprint && retryConnectionId !== connection.id) {
      continue;
    }
    if (existing) await manager.removeServer(existing.id);

    try {
      await connectAuthorizedMcpConnection(manager, connection, accessToken);
      if (googleWorkspace) tokenFingerprints.delete(connection.id);
      else tokenFingerprints.set(connection.id, tokenFingerprint);
      errors.delete(connection.id);
    } catch (error) {
      tokenFingerprints.delete(connection.id);
      errors.set(
        connection.id,
        error instanceof Error ? error.message : 'MCP connection failed.'
      );
    }
  }

  connectedTokenFingerprints.set(sessionId, tokenFingerprints);
  connectionErrors.set(sessionId, errors);
}

async function ensureRemoteMcpConnections(
  sessionId: string,
  manager: McpHubManager,
  retryConnectionId?: string
): Promise<void> {
  const inflight = sessionSyncLocks.get(sessionId);
  if (inflight) {
    await inflight;
    if (!retryConnectionId) return;
  }

  const syncPromise = runEnsureRemoteMcpConnections(sessionId, manager, retryConnectionId).finally(
    () => {
      if (sessionSyncLocks.get(sessionId) === syncPromise) {
        sessionSyncLocks.delete(sessionId);
      }
    }
  );

  sessionSyncLocks.set(sessionId, syncPromise);
  await syncPromise;
}

async function ensurePersistedRemoteMcpServers(
  sessionId: string,
  manager: McpHubManager,
  retryConnectionId?: string
): Promise<void> {
  const errors = connectionErrors.get(sessionId) || new Map<string, string>();
  for (const saved of oauthManager.getRemoteMcpServers()) {
    if (retryConnectionId && saved.id !== retryConnectionId) continue;
    const current = manager.listServers().find((server) => server.id === saved.id);
    if (current?.status === 'connected' && retryConnectionId !== saved.id) {
      errors.delete(saved.id);
      continue;
    }
    if (!retryConnectionId && errors.has(saved.id)) continue;
    if (current) await manager.removeServer(current.id);

    try {
      await manager.addRemoteMcpServer(saved);
      errors.delete(saved.id);
    } catch (error) {
      errors.set(
        saved.id,
        error instanceof Error ? error.message : 'Saved remote MCP server could not connect.'
      );
    }
  }
  connectionErrors.set(sessionId, errors);
}

function getPendingRemoteMcpServers(sessionId: string, manager: McpHubManager) {
  const connectedIds = new Set(manager.listServers().map((server) => server.id));
  const errors = connectionErrors.get(sessionId) || new Map<string, string>();
  return oauthManager.getRemoteMcpServers()
    .filter((saved) => !connectedIds.has(saved.id))
    .map((saved) => ({
      id: saved.id,
      name: saved.name,
      transport: saved.transport,
      status: errors.has(saved.id) ? ('error' as const) : ('disconnected' as const),
      url: saved.url,
      description: 'Persisted remote MCP server',
      tools: [],
      error: errors.get(saved.id) || 'Saved remote MCP server has not connected in this session.',
    }));
}

function renderOAuthCallbackPage(payload: { ok: boolean; error?: string }): string {
  const serialized = JSON.stringify(payload).replace(/</g, '\\u003c');
  const fallbackUrl = payload.ok
    ? '/?tab=mcp&oauth_connected=1'
    : `/?tab=mcp&oauth_error=${encodeURIComponent(payload.error || 'OAuth callback failed')}`;
  const serializedFallback = JSON.stringify(fallbackUrl).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Jarvis Command — OAuth Authorization</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#090e18;color:#e5e7eb;font:15px system-ui,sans-serif}
main{width:min(92vw,420px);padding:28px;border:1px solid #293548;border-radius:14px;background:#111a29;text-align:center}
h1{margin:0 0 8px;font-size:18px}p{color:#9ca3af;line-height:1.5;margin:0 0 14px;font-size:13px}
a{color:#38bdf8;text-decoration:none;font-size:13px;font-weight:600}
</style>
</head>
<body>
<main>
  <h1 id="title">Completing authorization…</h1>
  <p id="status">Returning to Jarvis Command.</p>
  <a id="return-link" href="#">Return to Jarvis Command</a>
</main>
<script>
const result = ${serialized};
const fallbackUrl = ${serializedFallback};
document.getElementById('return-link').href = fallbackUrl;
document.getElementById('title').textContent = result.ok ? 'Authorization Complete' : 'Authorization Failed';
document.getElementById('status').textContent = result.ok
  ? 'This window will close automatically.'
  : (result.error || 'OAuth authorization could not be completed.');
if (window.opener && !window.opener.closed) {
  try {
    window.opener.postMessage({ type: 'JARVIS_OAUTH_COMPLETE', ok: result.ok, error: result.error }, window.location.origin);
    if (result.ok) {
      setTimeout(() => window.close(), 350);
    }
  } catch {
    window.location.replace(fallbackUrl);
  }
} else {
  window.location.replace(fallbackUrl);
}
</script>
</body>
</html>`;
}

async function startServer() {
  await mediaStackConfigStore.initialize();
  await mcpManager.init();
  await oauthManager.initialize();

  schedulerService.setNotificationPublisher((event) => publishSentinelEvent(event));
  schedulerService.setHomeAssistantActionExecutor((action) =>
    mcpManager.executeScheduledHomeAssistantAction(action)
  );
  await schedulerService.initialize();
  schedulerService.start();

  const homelabInvestigator = new SentinelHomelabInvestigator(oauthManager);
  const sentinelService = new SentinelService(async (alerts, webhook) => {
    const evidence = await homelabInvestigator.collectEvidence(alerts);
    return diagnoseSentinelIncident(alerts, webhook, evidence);
  }, publishSentinelEvent);

  connectivityMonitor.subscribe((status, previous) => {
    if (status === 'offline') {
      publishSentinelEvent(createSentinelEvent({
        type: 'connectivity',
        status: 'offline',
        title: 'Internet connection lost',
        text: 'Sir, internet connectivity appears to be unavailable. Auto AI Provider Router will use configured local Ollama workers while the connection is down, and Sentinel will continue checking connectivity.',
      }));
    } else if (status === 'online' && previous === 'offline') {
      publishSentinelEvent(createSentinelEvent({
        type: 'connectivity',
        status: 'online',
        title: 'Internet connection restored',
        text: 'Sir, internet connectivity has been restored. Normal AI provider routing is available again. Individual cloud providers will still be checked by the Auto AI Provider Router when used.',
      }));
    }
  });
  connectivityMonitor.start();
  await connectivityMonitor.checkNow();

  const app = express();
  app.set('trust proxy', 1);
  app.use('/api/sentinel/grafana', express.json({ limit: '256kb' }));
  app.use('/api/playframe/events', express.json({ limit: '32kb' }));
  app.use(express.json({ limit: '15mb' }));

  // Grafana is a server-to-server caller, so this endpoint uses its own shared
  // secret and is intentionally independent of a browser login session.
  app.post('/api/sentinel/grafana', (req, res) => {
    const expectedSecret = process.env.SENTINEL_WEBHOOK_SECRET?.trim() || '';
    if (!expectedSecret) {
      return res.status(503).json({ error: 'Sentinel webhook is not configured.' });
    }
    const authorization = req.get('authorization') || '';
    const suppliedSecret = authorization.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length).trim()
      : '';
    const expected = Buffer.from(expectedSecret);
    const supplied = Buffer.from(suppliedSecret);
    if (
      !suppliedSecret ||
      supplied.length !== expected.length ||
      !crypto.timingSafeEqual(supplied, expected)
    ) {
      return res.status(401).json({ error: 'Invalid Sentinel webhook credentials.' });
    }

    try {
      if (Buffer.byteLength(JSON.stringify(req.body ?? null), 'utf8') > 256 * 1024) {
        return res.status(413).json({ error: 'Grafana webhook payload exceeds the 256 KB limit.' });
      }
      const webhook = normalizeGrafanaWebhook(req.body);
      const accepted = sentinelService.enqueue(webhook);
      if (!accepted.accepted) {
        res.setHeader('Retry-After', '5');
        return res.status(503).json({ error: 'Sentinel investigation queue is full. Grafana may retry.' });
      }
      return res.status(202).json(accepted);
    } catch (error) {
      return res.status(400).json({
        error: error instanceof Error ? error.message : 'Invalid Grafana webhook payload.',
      });
    }
  });

  // Playframe is a server-to-server caller. This endpoint is independent of
  // browser sessions and uses a dedicated secret, separate from Grafana's.
  app.post('/api/playframe/events', (req, res) => {
    const expectedSecret = process.env.PLAYFRAME_WEBHOOK_SECRET?.trim() || '';
    if (!expectedSecret) {
      return res.status(503).json({ error: 'Playframe webhook is not configured.' });
    }
    const authorization = req.get('authorization') || '';
    const suppliedSecret = authorization.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length).trim()
      : '';
    const expected = Buffer.from(expectedSecret);
    const supplied = Buffer.from(suppliedSecret);
    if (
      !suppliedSecret ||
      supplied.length !== expected.length ||
      !crypto.timingSafeEqual(supplied, expected)
    ) {
      return res.status(401).json({ error: 'Invalid Playframe webhook credentials.' });
    }

    try {
      if (Buffer.byteLength(JSON.stringify(req.body ?? null), 'utf8') > 32 * 1024) {
        return res.status(413).json({ error: 'Playframe webhook payload exceeds the 32 KB limit.' });
      }
      const webhook = normalizePlayframeWebhook(req.body);
      const now = Date.now();
      for (const [eventId, timestamp] of acceptedPlayframeEvents) {
        if (now - timestamp > PLAYFRAME_EVENT_DEDUPE_TTL_MS) {
          acceptedPlayframeEvents.delete(eventId);
        }
      }
      if (acceptedPlayframeEvents.has(webhook.event_id)) {
        return res.status(200).json({ accepted: true, duplicate: true, event_id: webhook.event_id });
      }

      acceptedPlayframeEvents.set(webhook.event_id, now);
      while (acceptedPlayframeEvents.size > PLAYFRAME_EVENT_DEDUPE_MAX_ENTRIES) {
        const oldest = acceptedPlayframeEvents.keys().next().value;
        if (!oldest) break;
        acceptedPlayframeEvents.delete(oldest);
      }

      const event = createSentinelEvent({
        type: 'production',
        status: webhook.status === 'completed' ? 'completed' : 'error',
        title: webhook.title,
        text: webhook.text,
        engineUsed: 'Playframe',
      });
      publishSentinelEvent({ ...event, id: `playframe:${webhook.event_id}` });
      return res.status(202).json({ accepted: true, duplicate: false, event_id: webhook.event_id });
    } catch (error) {
      return res.status(400).json({
        error: error instanceof Error ? error.message : 'Invalid Playframe webhook payload.',
      });
    }
  });

  app.get('/login', (req, res) => {
    if (isAuthenticated(req)) return res.redirect('/');
    ensureSessionId(req, res);
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(authGate.renderLoginPage());
  });

  app.get('/api/auth/status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ enabled: authGate.enabled, authenticated: isAuthenticated(req) });
  });

  app.post('/api/auth/login', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!authGate.isSameOriginMutation(req)) {
      return res.status(403).json({ error: 'Cross-origin sign-in is not allowed.' });
    }
    const limit = authGate.checkLoginRateLimit(req);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      return res.status(429).json({ error: 'Too many sign-in attempts. Try again later.' });
    }
    if (!authGate.verifyPassword(req.body?.password)) {
      authGate.recordFailedLogin(req);
      return res.status(401).json({ error: 'Incorrect password.' });
    }
    authGate.clearLoginAttempts(req);
    const previousSessionId = authGate.getSessionId(req);
    if (previousSessionId) {
      authGate.revokeSession(previousSessionId);
      oauthManager.logout(previousSessionId);
      await removeSessionManager(previousSessionId);
    }
    const sessionId = oauthManager.createSession();
    authGate.markAuthenticated(sessionId);
    authGate.setSessionCookie(res, sessionId);
    res.json({ authenticated: true });
  });

  app.post('/api/auth/logout', async (req, res) => {
    if (!authGate.isSameOriginMutation(req)) {
      return res.status(403).json({ error: 'Cross-origin request rejected.' });
    }
    const sessionId = authGate.getSessionId(req);
    if (sessionId) {
      authGate.revokeSession(sessionId);
      oauthManager.logout(sessionId);
      await removeSessionManager(sessionId);
    }
    authGate.clearSessionCookie(res);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ authenticated: false });
  });

  app.get('/oauth/client-metadata.json', (_req, res) => {
    const clientMetadata = oauthManager.getClientMetadata();
    if (!clientMetadata) return res.sendStatus(404);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.type('application/json').json(clientMetadata);
  });

  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const sessionId = authGate.getSessionId(req);
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const responseIssuer = typeof req.query.iss === 'string' ? req.query.iss : undefined;
    const providerError =
      typeof req.query.error_description === 'string'
        ? req.query.error_description
        : typeof req.query.error === 'string'
          ? req.query.error
          : '';
    if (authGate.enabled && (!sessionId || !authGate.isSessionAuthenticated(sessionId))) {
      return res
        .status(401)
        .type('html')
        .send(
          renderOAuthCallbackPage({
            ok: false,
            error: 'Sign in to Jarvis before completing an MCP authorization.',
          })
        );
    }
    if (!sessionId || !oauthManager.hasSession(sessionId)) {
      return res
        .status(400)
        .type('html')
        .send(
          renderOAuthCallbackPage({
            ok: false,
            error: 'The Jarvis browser session is missing or expired. Return to Jarvis and start again.',
          })
        );
    }
    try {
      if (!state) {
        return res
          .status(400)
          .type('html')
          .send(
            renderOAuthCallbackPage({
              ok: false,
              error: 'OAuth callback did not include a valid state value.',
            })
          );
      }
      if (providerError || !code) {
        oauthManager.validateAuthorizationResponse(sessionId, state, responseIssuer);
        const msg = providerError
          ? `OAuth authorization failed: ${providerError}`
          : 'OAuth callback did not include an authorization code.';
        return res.status(400).type('html').send(renderOAuthCallbackPage({ ok: false, error: msg }));
      }
      const connection = await oauthManager.completeAuthorization(
        sessionId,
        code,
        state,
        responseIssuer
      );
      for (const activeSessionId of sessionManagers.keys()) {
        connectedTokenFingerprints.get(activeSessionId)?.delete(connection.id);
        connectionErrors.get(activeSessionId)?.delete(connection.id);
      }
      return res.type('html').send(renderOAuthCallbackPage({ ok: true }));
    } catch (err) {
      return res
        .status(400)
        .type('html')
        .send(
          renderOAuthCallbackPage({
            ok: false,
            error: err instanceof Error ? err.message : 'OAuth callback failed',
          })
        );
    }
  });

  // Global app password gate + CSRF Origin protection for state-changing /api routes
  app.use((req, res, next) => {
    if (
      req.path === '/login' ||
      req.path === '/api/auth/status' ||
      req.path === '/api/auth/login' ||
      req.path === '/api/auth/logout' ||
      req.path === '/oauth/client-metadata.json' ||
      req.path === '/auth/callback' ||
      req.path === '/auth/callback/'
    ) {
      return next();
    }
    if (authGate.enabled && !isAuthenticated(req)) {
      if (req.path.startsWith('/api/')) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      return res.redirect('/login');
    }
    if (
      req.path.startsWith('/api/') &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase()) &&
      !authGate.isSameOriginMutation(req)
    ) {
      return res.status(403).json({ error: 'Cross-origin API mutation is not allowed.' });
    }
    return next();
  });

  app.get('/', (req, res, next) => {
    ensureSessionId(req, res);
    next();
  });

  app.get('/api/sentinel/events', (req, res) => {
    if (!isAuthenticated(req)) return res.status(401).end();
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const sendEvent = (event: ReturnType<typeof createSentinelEvent>) => {
      if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    const unsubscribe = subscribeSentinelEvents(sendEvent);
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': keep-alive\n\n');
    }, 20_000);
    heartbeat.unref?.();
    res.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  app.get('/api/scheduler', (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        timeZone: schedulerService.timeZone,
        schedules: schedulerService.listSchedules(),
      });
    } catch (error) {
      return res.status(500).json({
        error: error instanceof Error ? error.message : 'Unable to load Scheduler entries.',
      });
    }
  });

  app.post('/api/scheduler/calendar-event-reminders', async (req, res) => {
    const input = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? req.body as Record<string, unknown>
      : {};
    const requiredText = ['calendarId', 'eventId', 'title', 'message', 'dueAt'];
    if (requiredText.some((key) => typeof input[key] !== 'string' || !(input[key] as string).trim())) {
      return res.status(400).json({ error: 'Calendar ID, event ID, event title, reminder message, and due time are required.' });
    }
    if (typeof input.leadMinutes !== 'number' || !Number.isInteger(input.leadMinutes) ||
        input.leadMinutes < 0 || input.leadMinutes > 24 * 60) {
      return res.status(400).json({ error: 'Choose a reminder time from event start up to 24 hours before.' });
    }
    try {
      const result = await schedulerService.createCalendarEventReminder({
        calendarId: String(input.calendarId),
        eventId: String(input.eventId),
        title: String(input.title),
        message: String(input.message),
        dueAt: String(input.dueAt),
        leadMinutes: input.leadMinutes,
        ...(typeof input.timeZone === 'string' ? { timeZone: input.timeZone } : {}),
      });
      return res.status(result.alreadyScheduled ? 200 : 201).json(result);
    } catch (error) {
      return res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to schedule the calendar reminder.',
      });
    }
  });

  app.get('/api/scheduler/notifications', (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ notifications: schedulerService.getPendingNotifications() });
    } catch (error) {
      return res.status(500).json({
        error: error instanceof Error ? error.message : 'Unable to load Scheduler notifications.',
      });
    }
  });

  app.post('/api/scheduler/notifications/:id/ack', async (req, res) => {
    try {
      const id = String(req.params.id || '');
      const acknowledged = await schedulerService.acknowledgeNotification(id);
      return res.json({ acknowledged });
    } catch (error) {
      return res.status(500).json({
        error: error instanceof Error ? error.message : 'Unable to acknowledge Scheduler notification.',
      });
    }
  });

  // Reuse Jarvis's authenticated browser session; HA credentials remain server-side.
  registerCctvRoutes(app, { isAuthenticated });

  // Attach per-session McpHubManager only to endpoints that read or mutate MCP state
  app.use(
    ['/api/status', '/api/assistant', '/api/mcp', '/api/home-assistant'],
    async (req: Request, res: Response, next: NextFunction) => {
      const sessionId = ensureSessionId(req, res);
      try {
        await cleanupExpiredSessions();
        const manager = await getSessionMcpManager(sessionId);
        await ensurePersistedRemoteMcpServers(sessionId, manager);
        await ensureRemoteMcpConnections(sessionId, manager);
        runWithMcpManager(manager, () => next());
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to initialize your MCP session.',
        });
      }
    }
  );

  app.post('/api/mcp/oauth/start', async (req, res) => {
    try {
      const { name, url, transport, issuer, scope, clientId, clientSecret } = req.body as {
        name?: string;
        url?: string;
        transport?: OAuthMcpTransport;
        issuer?: string;
        scope?: string;
        clientId?: string;
        clientSecret?: string;
      };
      if (!name || !url || !transport) {
        return res.status(400).json({ error: 'Name, MCP URL, and transport are required.' });
      }
      const googleWorkspace = isGoogleWorkspaceMcpUrl(url);
      const sessionId = ensureSessionId(req, res);
      const result = await oauthManager.createAuthorizationUrl(sessionId, {
        name,
        url,
        transport: googleWorkspace ? 'stateless-http' : transport,
        issuer: googleWorkspace ? (issuer?.trim() || 'https://accounts.google.com') : issuer,
        scope,
        clientId,
        clientSecret,
      });
      res.json({ authorizationUrl: result.authorizationUrl, connection: result.connection });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to start OAuth authorization.',
      });
    }
  });

  app.get('/api/mcp/google-workspace/oauth-client', (req, res) => {
    try {
      const sessionId = ensureSessionId(req, res);
      res.setHeader('Cache-Control', 'no-store');
      res.json(oauthManager.getGoogleWorkspaceOAuthClientStatus(sessionId));
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to read Google Workspace OAuth settings.',
      });
    }
  });

  app.put('/api/mcp/google-workspace/oauth-client', async (req, res) => {
    try {
      const sessionId = ensureSessionId(req, res);
      const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : '';
      const clientSecret = typeof req.body?.clientSecret === 'string' ? req.body.clientSecret : '';
      const status = await oauthManager.saveGoogleWorkspaceOAuthClient(sessionId, clientId, clientSecret);
      res.setHeader('Cache-Control', 'no-store');
      res.json(status);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to save Google Workspace OAuth settings.',
      });
    }
  });

  app.get('/api/mcp/oauth/status', (req, res) => {
    const sessionId = ensureSessionId(req, res);
    res.json({
      connections: oauthManager.getStatus(sessionId),
      errors: Object.fromEntries(connectionErrors.get(sessionId) || new Map()),
    });
  });

  app.post('/api/mcp/elicitation/respond', async (req, res) => {
    try {
      const approvalId = typeof req.body?.approvalId === 'string' ? req.body.approvalId.trim() : '';
      const choiceValue = typeof req.body?.choiceValue === 'string' ? req.body.choiceValue.trim() : '';
      const cancel = req.body?.cancel === true;
      if (!approvalId || approvalId.length > 128 || (!cancel && (!choiceValue || choiceValue.length > 128))) {
        return res.status(400).json({ error: 'A valid Google Workspace approval ID and decision are required.' });
      }

      const decision = cancel
        ? { action: 'cancel' as const }
        : { action: 'accept' as const, value: choiceValue };
      const result = await mcpManager.respondToGoogleWorkspaceApproval(approvalId, decision);
      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        ...result,
        recentLogs: mcpManager.getRecentToolLogs(),
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to submit the Google Workspace approval.',
      });
    }
  });

  app.get('/api/home-assistant/events', (req, res) => {
    try {
      if (!mcpManager.isLiveHomeAssistantConfigured()) return res.status(204).end();

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders();

      const sendSnapshot = (entities: HomeEntity[]) => {
        if (!res.writableEnded) res.write(`data: ${JSON.stringify({ homeEntities: entities })}\n\n`);
      };
      sendSnapshot(mcpManager.getHomeEntitiesSnapshot());
      const unsubscribe = mcpManager.subscribeHomeEntityUpdates(sendSnapshot);
      const heartbeat = setInterval(() => {
        if (!res.writableEnded) res.write(': keep-alive\n\n');
      }, 25_000);
      heartbeat.unref?.();

      res.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    } catch (error) {
      if (!res.headersSent) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Home Assistant event stream failed.' });
      } else {
        res.end();
      }
    }
  });

  app.get('/api/status', async (req, res) => {
    try {
      const mode = (String(req.query.mode || 'auto') as EngineMode) || 'auto';
      const providerOrder = String(req.query.providers || '').split(',').filter(Boolean) as AutoAiProviderId[];
      const ollamaWorkerId = typeof req.query.ollamaWorkerId === 'string' ? req.query.ollamaWorkerId : undefined;
      const engine = await getEngineStatus(mode, providerOrder, ollamaWorkerId);
      const sessionId = ensureSessionId(req, res);
      const listedServers = mcpManager.listServers();
      const pendingRemoteServers = getPendingRemoteMcpServers(sessionId, mcpManager);
      const oauthConnections = oauthManager.getConnections(sessionId);
      const registeredServers = new Set(
        listedServers.map((server) => server.name + '|' + (server.url || ''))
      );
      const errors = connectionErrors.get(sessionId) || new Map<string, string>();
      const oauthManagedServers = listedServers.map((server) => ({
        ...server,
        oauthManaged: oauthConnections.some(
          (connection) => connection.name === server.name && getMcpConnectionTransportUrl(connection) === server.url
        ),
      }));
      const pendingOAuthServers = oauthConnections
        .filter((connection) => !registeredServers.has(connection.name + '|' + getMcpConnectionTransportUrl(connection)))
        .map((connection) => ({
          id: 'oauth-' + connection.id,
          name: connection.name,
          transport: connection.transport,
          status: errors.has(connection.id) ? ('error' as const) : ('disconnected' as const),
          url: getMcpConnectionTransportUrl(connection),
          description: isGoogleWorkspaceMcpUrl(getMcpConnectionTransportUrl(connection))
            ? 'Google Workspace service connection'
            : 'OAuth-authorized remote MCP server',
          tools: [],
          oauthManaged: true,
          ...(isGoogleWorkspaceMcpUrl(getMcpConnectionTransportUrl(connection))
            ? { integrationGroup: 'google-workspace' as const }
            : {}),
          error:
            errors.get(connection.id) ||
            'OAuth authorization completed; MCP server connection is pending.',
        }));
      res.json({
        engine,
        servers: [...oauthManagedServers, ...pendingOAuthServers, ...pendingRemoteServers],
        recentLogs: mcpManager.getRecentToolLogs(),
        homeEntities: mcpManager.getHomeEntitiesSnapshot(),
        claudeMcpConfig: mcpManager.buildClaudeCodeMcpConfig(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Status check failed' });
    }
  });

  app.post('/api/assistant/chat', async (req, res) => {
    try {
      const { prompt, history, voiceId, customPersona, engineMode, autoProviderOrder, ollamaWorkerId } = req.body as {
        prompt?: string;
        history?: Array<{ role: 'user' | 'assistant'; text: string }>;
        voiceId?: string;
        customPersona?: Partial<VoicePersona>;
        engineMode?: EngineMode;
        autoProviderOrder?: AutoAiProviderId[];
        ollamaWorkerId?: string;
      };

      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Prompt text is required.' });
      }

      const basePersona = VOICE_PERSONAS.find((v) => v.id === voiceId) || VOICE_PERSONAS[0];
      const activePersona: VoicePersona = {
        ...basePersona,
        ...(customPersona?.stylePrompt ? { stylePrompt: customPersona.stylePrompt } : {}),
        ...(customPersona?.prebuiltVoice ? { prebuiltVoice: customPersona.prebuiltVoice } : {}),
        ...(customPersona?.systemPersonaHint
          ? { systemPersonaHint: customPersona.systemPersonaHint }
          : {}),
      };

      const result = await executeAssistantTurn({
        prompt: prompt.trim(),
        history: Array.isArray(history) ? history : [],
        voicePersona: activePersona,
        preferredMode: engineMode || 'auto',
        autoProviderOrder: Array.isArray(autoProviderOrder) ? autoProviderOrder : undefined,
        ollamaWorkerId: typeof ollamaWorkerId === 'string' ? ollamaWorkerId : undefined,
      });

      res.json({
        ...result,
        homeEntities: mcpManager.getHomeEntitiesSnapshot(),
        recentLogs: mcpManager.getRecentToolLogs(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Assistant execution failed';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/tts/providers', async (_req, res) => {
    try { res.setHeader('Cache-Control', 'no-store'); res.json(await getTtsProviderCatalog()); }
    catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : 'TTS provider inspection failed.' }); }
  });

  app.post('/api/tts', async (req, res) => {
    try {
      const { text, voiceId, prebuiltVoice, stylePrompt, ttsProvider, ttsProviderOrder, elevenLabsVoiceId } = req.body as {
        text?: string; voiceId?: string; prebuiltVoice?: PrebuiltVoiceName; stylePrompt?: string;
        ttsProvider?: TtsRoutingMode; ttsProviderOrder?: string[]; elevenLabsVoiceId?: string;
      };
      if (!text || typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'Text is required for speech synthesis.' });
      const persona = VOICE_PERSONAS.find((v) => v.id === voiceId) || VOICE_PERSONAS[0];
      const audio = await synthesizeSpeechWithRouter({ text: text.trim(), provider: ttsProvider, providerOrder: ttsProviderOrder,
        elevenLabsVoiceId: typeof elevenLabsVoiceId === 'string' ? elevenLabsVoiceId : undefined,
        prebuiltVoice: prebuiltVoice || persona.prebuiltVoice, stylePrompt: stylePrompt?.trim() || persona.stylePrompt });
      res.json(audio);
    } catch (err) {
      if (err instanceof TtsQuotaError) return res.status(429).json({ error: err.message, code: err.code });
      res.status(502).json({ error: err instanceof Error ? err.message : 'TTS synthesis failed' });
    }
  });

  app.post('/api/transcribe', async (req, res) => {
    try {
      const { base64Audio, mimeType } = req.body as {
        base64Audio?: string;
        mimeType?: string;
      };

      if (!base64Audio || typeof base64Audio !== 'string') {
        return res.status(400).json({ error: 'Audio payload is required.' });
      }

      const transcript = await transcribeAudioClip({
        base64Audio,
        mimeType: mimeType || 'audio/webm',
      });

      res.json({ transcript });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Transcription failed';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/mcp/media-stack/config', async (_req, res) => {
    try {
      await mediaStackConfigStore.initialize();
      res.setHeader('Cache-Control', 'no-store');
      res.json(mediaStackConfigStore.getPublicConfig());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load Media Stack configuration.' });
    }
  });

  app.put('/api/mcp/media-stack/config/:service', async (req, res) => {
    try {
      const service = String(req.params.service || '');
      if (!MEDIA_STACK_SERVICES.includes(service as MediaStackServiceId)) {
        return res.status(404).json({ error: 'Unknown Media Stack service.' });
      }
      const input = req.body as {
        baseUrl?: string;
        apiKey?: string;
        username?: string;
        password?: string;
        clearApiKey?: boolean;
        clearCredentials?: boolean;
        clearService?: boolean;
        authMode?: 'credentials' | 'api-key';
      };
      const config = await mediaStackConfigStore.updateService(service as MediaStackServiceId, input || {});
      res.setHeader('Cache-Control', 'no-store');
      return res.json(config);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save Media Stack settings.' });
    }
  });

  app.post('/api/mcp/media-stack/test/:service', async (req, res) => {
    try {
      const service = String(req.params.service || '');
      if (!MEDIA_STACK_SERVICES.includes(service as MediaStackServiceId)) {
        return res.status(404).json({ error: 'Unknown Media Stack service.' });
      }
      const result = await mediaStackConfigStore.testService(service as MediaStackServiceId);
      res.setHeader('Cache-Control', 'no-store');
      return res.json(result);
    } catch (err) {
      return res.status(502).json({ error: err instanceof Error ? err.message : 'Media Stack connection test failed.' });
    }
  });

  app.get('/api/mcp/servers', (req, res) => {
    const sessionId = ensureSessionId(req, res);
    res.json({
      servers: [...mcpManager.listServers(), ...getPendingRemoteMcpServers(sessionId, mcpManager)],
      recentLogs: mcpManager.getRecentToolLogs(),
      claudeMcpConfig: mcpManager.buildClaudeCodeMcpConfig(),
    });
  });

  app.post('/api/mcp/servers', async (req, res) => {
    try {
      const {
        name,
        transport,
        url,
        bearerToken,
        clientId,
        clientSecret,
        headerMode,
        customHeaders,
        command,
        args,
        description,
      } = req.body as {
        name?: string;
        transport?: 'streamable-http' | 'stateless-http' | 'sse' | 'stdio-config';
        url?: string;
        bearerToken?: string;
        clientId?: string;
        clientSecret?: string;
        headerMode?: 'auto' | 'cloudflare-access' | 'custom';
        customHeaders?: Record<string, string>;
        command?: string;
        args?: string[];
        description?: string;
      };

      if (!name || typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Server name is required.' });
      }

      if (transport === 'stdio-config') {
        if (!command || typeof command !== 'string' || !command.trim()) {
          return res.status(400).json({ error: 'Command is required for stdio config entries.' });
        }
        const entry = mcpManager.addStdioConfigEntry({
          name: name.trim(),
          command: command.trim(),
          args: Array.isArray(args) ? args.map(String) : [],
          description,
        });
        return res.json({
          server: entry,
          servers: mcpManager.listServers(),
          claudeMcpConfig: mcpManager.buildClaudeCodeMcpConfig(),
        });
      }

      if (!url || typeof url !== 'string' || !url.trim()) {
        return res.status(400).json({ error: 'MCP Server URL is required.' });
      }

      const resolvedTransport: 'streamable-http' | 'stateless-http' | 'sse' =
        transport === 'stateless-http'
          ? 'stateless-http'
          : transport === 'sse'
            ? 'sse'
            : 'streamable-http';

      const resolvedHeaderMode: 'auto' | 'cloudflare-access' | 'custom' =
        headerMode === 'cloudflare-access' || headerMode === 'custom' ? headerMode : 'auto';

      const sanitizedCustomHeaders =
        customHeaders && typeof customHeaders === 'object' && !Array.isArray(customHeaders)
          ? Object.fromEntries(
              Object.entries(customHeaders).map(([k, v]) => [String(k), String(v)])
            )
          : undefined;

      const remoteConfig = {
        name: name.trim(),
        transport: resolvedTransport,
        url: url.trim(),
        bearerToken: typeof bearerToken === 'string' ? bearerToken : undefined,
        clientId: typeof clientId === 'string' ? clientId : undefined,
        clientSecret: typeof clientSecret === 'string' ? clientSecret : undefined,
        headerMode: resolvedHeaderMode,
        customHeaders: sanitizedCustomHeaders,
      };
      const entry = await mcpManager.addRemoteMcpServer(remoteConfig);
      try {
        await oauthManager.saveRemoteMcpServer({ ...remoteConfig, id: entry.id });
      } catch (error) {
        await mcpManager.removeServer(entry.id);
        throw error;
      }

      res.json({
        server: entry,
        servers: mcpManager.listServers(),
        claudeMcpConfig: mcpManager.buildClaudeCodeMcpConfig(),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to add MCP server',
      });
    }
  });

  app.post('/api/mcp/servers/:id/retry', async (req, res) => {
    try {
      const sessionId = ensureSessionId(req, res);
      const manager = await getSessionMcpManager(sessionId);
      const requestedId = String(req.params.id || '');
      if (requestedId === 'playwright-browser') {
        const server = await manager.retryBuiltinServer(requestedId);
        if (server.status !== 'connected') {
          return res.status(502).json({
            error: server.error || 'The Playwright browser worker is unavailable.',
            server,
          });
        }
        return res.json({ server });
      }

      const savedRemote = oauthManager.getRemoteMcpServers().find((item) => item.id === requestedId);
      if (savedRemote) {
        await ensurePersistedRemoteMcpServers(sessionId, manager, savedRemote.id);
        const server = manager.listServers().find((item) => item.id === savedRemote.id);
        if (!server) {
          return res.status(502).json({
            error: connectionErrors.get(sessionId)?.get(savedRemote.id) ||
              'The saved remote MCP server could not be reconnected.',
          });
        }
        return res.json({ server });
      }

      const existing = manager.listServers().find((server) => server.id === requestedId);
      const connection = oauthManager.getConnections(sessionId).find(
        (item) =>
          requestedId === 'oauth-' + item.id ||
          (existing && item.name === existing.name && getMcpConnectionTransportUrl(item) === existing.url)
      );
      if (!connection) {
        return res.status(404).json({ error: 'The saved OAuth MCP connection could not be found.' });
      }

      await ensureRemoteMcpConnections(sessionId, manager, connection.id);
      const server = manager.listServers().find(
        (item) => item.name === connection.name && item.url === getMcpConnectionTransportUrl(connection)
      );
      if (!server) {
        const message =
          connectionErrors.get(sessionId)?.get(connection.id) ||
          'The MCP server could not be reconnected. Check the endpoint and try again.';
        return res.status(502).json({ error: message });
      }
      return res.json({ server: { ...server, oauthManaged: true } });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'MCP retry failed.',
      });
    }
  });

  app.post('/api/mcp/servers/:id/reauthorize', async (req, res) => {
    try {
      const sessionId = ensureSessionId(req, res);
      const requestedId = String(req.params.id || '');
      const manager = await getSessionMcpManager(sessionId);
      const existing = manager.listServers().find((server) => server.id === requestedId);
      const connection = oauthManager.getConnections(sessionId).find(
        (item) =>
          requestedId === 'oauth-' + item.id ||
          (existing && item.name === existing.name && getMcpConnectionTransportUrl(item) === existing.url)
      );
      if (!connection) {
        return res.status(404).json({ error: 'The saved OAuth MCP connection could not be found.' });
      }

      const result = await oauthManager.createReauthorizationUrl(sessionId, connection.id);
      return res.json({ authorizationUrl: result.authorizationUrl });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to reauthorize MCP server.',
      });
    }
  });

  app.delete('/api/mcp/servers/:id', async (req, res) => {
    try {
      const requestedId = String(req.params.id || '');
      const existing = mcpManager.listServers().find((server) => server.id === requestedId);
      const sessionId = ensureSessionId(req, res);
      const persistedRemote = oauthManager.getRemoteMcpServers().find(
        (saved) => saved.id === requestedId
      );
      if (persistedRemote) {
        await oauthManager.removeRemoteMcpServer(persistedRemote.id);
        for (const [activeSessionId, entry] of sessionManagers.entries()) {
          const stale = entry.manager.listServers().find(
            (server) => server.id === persistedRemote.id ||
              (server.name === persistedRemote.name && server.url === persistedRemote.url)
          );
          if (stale) await entry.manager.removeServer(stale.id);
          connectionErrors.get(activeSessionId)?.delete(persistedRemote.id);
        }
      }
      const oauthConnection = oauthManager.getConnections(sessionId).find(
        (connection) =>
          requestedId === 'oauth-' + connection.id ||
          (existing && connection.name === existing.name && getMcpConnectionTransportUrl(connection) === existing.url)
      );
      if (oauthConnection) {
        await oauthManager.removeConnection(sessionId, oauthConnection.id);
        for (const [activeSessionId, entry] of sessionManagers.entries()) {
          const stale = entry.manager.listServers().find(
            (server) => server.name === oauthConnection.name && server.url === getMcpConnectionTransportUrl(oauthConnection)
          );
          if (stale) await entry.manager.removeServer(stale.id);
          connectedTokenFingerprints.get(activeSessionId)?.delete(oauthConnection.id);
          connectionErrors.get(activeSessionId)?.delete(oauthConnection.id);
        }
      }
      if (existing && !oauthConnection && !persistedRemote) await mcpManager.removeServer(requestedId);
      res.json({
        servers: [...mcpManager.listServers(), ...getPendingRemoteMcpServers(sessionId, mcpManager)],
        claudeMcpConfig: mcpManager.buildClaudeCodeMcpConfig(),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to remove server',
      });
    }
  });

  app.post('/api/mcp/call', async (req, res) => {
    try {
      const { toolName, args } = req.body as {
        toolName?: string;
        args?: Record<string, unknown>;
      };

      if (!toolName || typeof toolName !== 'string') {
        return res.status(400).json({ error: 'toolName is required.' });
      }

      const outcome = await mcpManager.callTool(toolName, args || {});
      res.json({
        ...outcome,
        homeEntities: mcpManager.getHomeEntitiesSnapshot(),
        recentLogs: mcpManager.getRecentToolLogs(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'MCP tool call failed',
      });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Jarvis Command listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Jarvis Command server:', err);
  process.exit(1);
});
