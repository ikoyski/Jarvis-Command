import 'dotenv/config';
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { executeAssistantTurn, getEngineStatus } from './server/agentOrchestrator.ts';
import {
  TtsQuotaError,
  synthesizePersonaSpeech,
  transcribeAudioClip,
} from './server/geminiClient.ts';
import { createMcpManager, mcpManager, runWithMcpManager, type McpHubManager } from './server/mcpManager.ts';
import { JarvisOAuthManager, isOAuthResource, type OAuthResource } from './server/oauthManager.ts';
import { VOICE_PERSONAS } from './src/config/voices.ts';
import type { EngineMode, PrebuiltVoiceName, VoicePersona } from './src/types/assistant.ts';


const oauthManager = new JarvisOAuthManager();
const sessionManagers = new Map<string, { manager: McpHubManager; lastUsedAt: number }>();
const connectedTokens = new Map<string, Partial<Record<OAuthResource, string>>>();
const connectionErrors = new Map<string, Partial<Record<OAuthResource, string>>>();
const sessionSecret = (() => {
  const configured = process.env.JARVIS_SESSION_SECRET?.trim();
  if (process.env.NODE_ENV === 'production' && (!configured || configured.length < 32)) {
    throw new Error('JARVIS_SESSION_SECRET must contain at least 32 characters in production.');
  }
  if (configured) return configured;
  const generated = crypto.randomBytes(32).toString('base64url');
  console.warn('JARVIS_SESSION_SECRET is not configured; browser sessions will reset on restart.');
  return generated;
})();
const configuredCookieSecure = process.env.JARVIS_COOKIE_SECURE?.trim().toLowerCase();
if (
  configuredCookieSecure !== undefined &&
  configuredCookieSecure !== 'true' &&
  configuredCookieSecure !== 'false'
) {
  throw new Error('JARVIS_COOKIE_SECURE must be true or false.');
}
if (process.env.NODE_ENV === 'production' && configuredCookieSecure === 'false') {
  throw new Error('JARVIS_COOKIE_SECURE cannot be disabled in production.');
}
const secureCookies =
  process.env.NODE_ENV === 'production' || configuredCookieSecure === 'true';

function signSessionId(sessionId: string): string {
  return crypto.createHmac('sha256', sessionSecret).update(sessionId).digest('base64url');
}

function setSessionCookie(res: Response, sessionId: string): void {
  const parts = [
    'jarvis.sid=' + encodeURIComponent(sessionId + '.' + signSessionId(sessionId)),
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=43200',
  ];
  if (secureCookies) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res: Response): void {
  const parts = ['jarvis.sid=', 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secureCookies) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function getSessionId(req: Request): string | undefined {
  const cookieHeader = req.headers.cookie || '';
  const cookie = cookieHeader.split(';').map((part) => part.trim())
    .find((part) => part.startsWith('jarvis.sid='));
  if (!cookie) return undefined;
  let value = '';
  try {
    value = decodeURIComponent(cookie.slice('jarvis.sid='.length));
  } catch {
    return undefined;
  }
  const separator = value.lastIndexOf('.');
  if (separator <= 0) return undefined;
  const sessionId = value.slice(0, separator);
  const suppliedSignature = value.slice(separator + 1);
  const expectedSignature = signSessionId(sessionId);
  const supplied = Buffer.from(suppliedSignature);
  const expected = Buffer.from(expectedSignature);
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return undefined;
  }
  return sessionId;
}

function ensureSessionId(req: Request, res: Response): string {
  const existing = getSessionId(req);
  if (existing && oauthManager.hasSession(existing)) return existing;
  const sessionId = oauthManager.createSession();
  setSessionCookie(res, sessionId);
  return sessionId;
}

async function getSessionMcpManager(sessionId: string): Promise<McpHubManager> {
  const existing = sessionManagers.get(sessionId);
  if (existing) {
    existing.lastUsedAt = Date.now();
    return existing.manager;
  }
  const manager = createMcpManager();
  await manager.init();
  sessionManagers.set(sessionId, { manager, lastUsedAt: Date.now() });
  return manager;
}

async function removeSessionManager(sessionId: string): Promise<void> {
  const entry = sessionManagers.get(sessionId);
  if (entry) await entry.manager.close();
  sessionManagers.delete(sessionId);
  connectedTokens.delete(sessionId);
  connectionErrors.delete(sessionId);
}

async function cleanupExpiredSessions(): Promise<void> {
  const expired = new Set(oauthManager.cleanupExpiredSessions());
  const cutoff = Date.now() - 12 * 60 * 60 * 1000;
  for (const [sessionId, entry] of sessionManagers.entries()) {
    if (entry.lastUsedAt < cutoff) expired.add(sessionId);
  }
  for (const sessionId of expired) {
    await removeSessionManager(sessionId);
    oauthManager.logout(sessionId);
  }
}

async function ensureRemoteMcpConnections(
  sessionId: string,
  manager: McpHubManager
): Promise<void> {
  const tokens = connectedTokens.get(sessionId) || {};
  const errors = connectionErrors.get(sessionId) || {};

  for (const resource of ['kanban', 'homelab'] as const) {
    let accessToken: string;
    try {
      accessToken = await oauthManager.getAccessToken(sessionId, resource);
    } catch (error) {
      const existing = manager.listServers().find((server) => server.name === 'Jarvis ' + resource + ' MCP');
      if (existing) await manager.removeServer(existing.id);
      delete tokens[resource];
      errors[resource] = error instanceof Error ? error.message : 'OAuth authorization is required.';
      continue;
    }

    if (tokens[resource] === accessToken) continue;

    const existing = manager.listServers().find((server) => server.name === 'Jarvis ' + resource + ' MCP');
    if (existing) await manager.removeServer(existing.id);

    try {
      await manager.addRemoteMcpServer({
        name: 'Jarvis ' + resource + ' MCP',
        transport: 'streamable-http',
        url: oauthManager.getMcpUrl(resource),
        bearerToken: accessToken,
      });
      tokens[resource] = accessToken;
      delete errors[resource];
    } catch (error) {
      delete tokens[resource];
      errors[resource] = error instanceof Error ? error.message : 'MCP connection failed.';
    }
  }

  connectedTokens.set(sessionId, tokens);
  connectionErrors.set(sessionId, errors);
}

const loginPage = String.raw`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Jarvis Command — Connect</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #080d16; color: #e7edf7; }
    main { width: min(92vw, 520px); box-sizing: border-box; padding: 32px; border: 1px solid #26344a; border-radius: 20px; background: #101927; }
    h1 { margin: 0 0 8px; letter-spacing: .04em; } p { color: #a7b4c8; line-height: 1.55; }
    a, button { display: block; width: 100%; box-sizing: border-box; margin-top: 14px; padding: 13px 16px; border: 1px solid #39516e; border-radius: 10px; background: #172a43; color: #eef5ff; text-align: center; text-decoration: none; font: inherit; cursor: pointer; }
    a:hover, button:hover { background: #203a5c; } .muted { color: #8494aa; font-size: 13px; } .status { padding: 12px; border-radius: 10px; background: #0b1421; }
    .error { color: #ff9c9c; } .ok { color: #9ee6b1; }
  </style>
</head>
<body>
  <main>
    <h1>JARVIS COMMAND</h1>
    <p>Connect your production Webtools identity to the MCP services. Kanban and Homelab receive separate, least-privilege OAuth authorizations.</p>
    <div id="status" class="status">Checking connection status…</div>
    <a href="/auth/login">Connect production services</a>
    <a href="/auth/login/kanban">Connect Kanban only</a>
    <a href="/auth/login/homelab">Connect Homelab only</a>
    <button id="logout" type="button">Sign out of Jarvis</button>
    <p class="muted">Tokens remain on the Jarvis server. This browser receives only an HttpOnly session cookie.</p>
    <p id="error" class="error"></p>
  </main>
  <script>
    const params = new URLSearchParams(location.search);
    const error = params.get('error');
    if (error) document.getElementById('error').textContent = error;
    fetch('/api/auth/status').then(r => r.json()).then(data => {
      const status = document.getElementById('status');
      status.replaceChildren();
      const identity = document.createElement('div');
      identity.textContent = 'Identity: ' + (data.email || 'Not signed in');
      status.appendChild(identity);
      for (const name of ['kanban', 'homelab']) {
        const row = document.createElement('div');
        const strong = document.createElement('strong');
        strong.className = data.resources[name].connected ? 'ok' : '';
        strong.textContent = data.resources[name].connected ? 'Connected' : 'Not connected';
        row.textContent = name === 'kanban' ? 'Kanban: ' : 'Homelab: ';
        row.appendChild(strong);
        status.appendChild(row);
      }
      if (data.authenticated) {
        const open = document.createElement('a');
        open.href = '/';
        open.textContent = 'Open Jarvis Command';
        status.appendChild(open);
      }
      if (data.connectionErrors) {
        for (const value of Object.values(data.connectionErrors)) {
          const p = document.createElement('p');
          p.className = 'error';
          p.textContent = value;
          status.appendChild(p);
        }
      }
    }).catch(() => { document.getElementById('status').textContent = 'Unable to read connection status.'; });
    document.getElementById('logout').addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST' });
      location.assign('/login');
    });
  </script>
</body>
</html>`;

async function startServer() {
  await mcpManager.init();
  await oauthManager.initialize();

  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/login', (_req, res) => {
    res.type('html').send(loginPage);
  });

  app.get('/auth/login', async (req, res) => {
    try {
      const sessionId = ensureSessionId(req, res);
      const status = oauthManager.getStatus(sessionId);
      if (status.resources.kanban.connected && status.resources.homelab.connected) {
        return res.redirect('/');
      }
      const resource: OAuthResource = status.resources.kanban.connected ? 'homelab' : 'kanban';
      const authorizationUrl = await oauthManager.createAuthorizationUrl(sessionId, resource);
      res.redirect(authorizationUrl);
    } catch (err) {
      res.redirect('/login?error=' + encodeURIComponent(err instanceof Error ? err.message : 'OAuth start failed'));
    }
  });

  app.get('/auth/login/:resource', async (req, res) => {
    try {
      const value = String(req.params.resource || '');
      if (!isOAuthResource(value)) return res.status(404).send('Unknown OAuth resource.');
      const sessionId = ensureSessionId(req, res);
      const authorizationUrl = await oauthManager.createAuthorizationUrl(sessionId, value);
      res.redirect(authorizationUrl);
    } catch (err) {
      res.redirect('/login?error=' + encodeURIComponent(err instanceof Error ? err.message : 'OAuth start failed'));
    }
  });

  app.get('/auth/callback', async (req, res) => {
    const sessionId = getSessionId(req);
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const providerError = typeof req.query.error_description === 'string'
      ? req.query.error_description
      : typeof req.query.error === 'string' ? req.query.error : '';
    if (!sessionId || !oauthManager.hasSession(sessionId)) {
      return res.status(400).send('The Jarvis browser session is missing or expired. Start again at /login.');
    }
    if (providerError) {
      return res.redirect('/login?error=' + encodeURIComponent(providerError));
    }
    if (!code || !state) {
      return res.redirect('/login?error=' + encodeURIComponent('The OAuth callback did not include code and state.'));
    }
    try {
      await oauthManager.completeAuthorization(sessionId, code, state);
      const status = oauthManager.getStatus(sessionId);
      if (!status.resources.kanban.connected || !status.resources.homelab.connected) {
        const nextResource: OAuthResource = status.resources.kanban.connected ? 'homelab' : 'kanban';
        const authorizationUrl = await oauthManager.createAuthorizationUrl(sessionId, nextResource);
        return res.redirect(authorizationUrl);
      }
      const manager = await getSessionMcpManager(sessionId);
      await ensureRemoteMcpConnections(sessionId, manager);
      return res.redirect('/');
    } catch (err) {
      return res.redirect('/login?error=' + encodeURIComponent(err instanceof Error ? err.message : 'OAuth callback failed'));
    }
  });

  app.get('/api/auth/status', (req, res) => {
    const sessionId = getSessionId(req);
    res.json({
      ...oauthManager.getStatus(sessionId),
      connectionErrors: sessionId ? connectionErrors.get(sessionId) || {} : {},
    });
  });

  app.post('/api/auth/logout', async (req, res) => {
    const sessionId = getSessionId(req);
    if (sessionId) {
      await removeSessionManager(sessionId);
      oauthManager.logout(sessionId);
    }
    clearSessionCookie(res);
    res.json({ success: true });
  });

  app.get('/', (req, res, next) => {
    const sessionId = getSessionId(req);
    if (!sessionId || !oauthManager.hasAnyToken(sessionId)) return res.redirect('/login');
    next();
  });

  app.use('/api', async (req: Request, res: Response, next: NextFunction) => {
    const sessionId = getSessionId(req);
    if (!sessionId || !oauthManager.isAuthenticated(sessionId)) {
      return res.status(401).json({ error: 'Sign in at /login to access Jarvis Command.' });
    }
    try {
      await cleanupExpiredSessions();
      const manager = await getSessionMcpManager(sessionId);
      await ensureRemoteMcpConnections(sessionId, manager);
      if (!oauthManager.isAuthenticated(sessionId)) {
        return res.status(401).json({ error: 'Your OAuth session expired. Reconnect at /login.' });
      }
      runWithMcpManager(manager, () => next());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to initialize your MCP session.' });
    }
  });

  app.get('/api/status', async (req, res) => {
    try {
      const mode = (String(req.query.mode || 'auto') as EngineMode) || 'auto';
      const engine = await getEngineStatus(mode);
      res.json({
        engine,
        servers: mcpManager.listServers(),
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
      const { prompt, history, voiceId, customPersona, engineMode } = req.body as {
        prompt?: string;
        history?: Array<{ role: 'user' | 'assistant'; text: string }>;
        voiceId?: string;
        customPersona?: Partial<VoicePersona>;
        engineMode?: EngineMode;
      };

      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Prompt text is required.' });
      }

      const basePersona =
        VOICE_PERSONAS.find((v) => v.id === voiceId) || VOICE_PERSONAS[0];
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

  app.post('/api/tts', async (req, res) => {
    try {
      const { text, voiceId, prebuiltVoice, stylePrompt } = req.body as {
        text?: string;
        voiceId?: string;
        prebuiltVoice?: PrebuiltVoiceName;
        stylePrompt?: string;
      };

      if (!text || typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ error: 'Text is required for speech synthesis.' });
      }

      const persona = VOICE_PERSONAS.find((v) => v.id === voiceId) || VOICE_PERSONAS[0];
      const audio = await synthesizePersonaSpeech({
        text: text.trim(),
        prebuiltVoice: prebuiltVoice || persona.prebuiltVoice,
        stylePrompt: stylePrompt?.trim() || persona.stylePrompt,
      });

      res.json(audio);
    } catch (err) {
      if (err instanceof TtsQuotaError) {
        return res.status(429).json({ error: err.message, code: err.code });
      }
      const message = err instanceof Error ? err.message : 'TTS synthesis failed';
      res.status(500).json({ error: message });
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

  app.get('/api/mcp/servers', (_req, res) => {
    res.json({
      servers: mcpManager.listServers(),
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

      const entry = await mcpManager.addRemoteMcpServer({
        name: name.trim(),
        transport: resolvedTransport,
        url: url.trim(),
        bearerToken: typeof bearerToken === 'string' ? bearerToken : undefined,
        clientId: typeof clientId === 'string' ? clientId : undefined,
        clientSecret: typeof clientSecret === 'string' ? clientSecret : undefined,
        headerMode: resolvedHeaderMode,
        customHeaders: sanitizedCustomHeaders,
      });

      res.json({
        server: entry,
        servers: mcpManager.listServers(),
        claudeMcpConfig: mcpManager.buildClaudeCodeMcpConfig(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add MCP server' });
    }
  });

  app.delete('/api/mcp/servers/:id', async (req, res) => {
    try {
      await mcpManager.removeServer(req.params.id);
      res.json({
        servers: mcpManager.listServers(),
        claudeMcpConfig: mcpManager.buildClaudeCodeMcpConfig(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to remove server' });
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
      res.status(500).json({ error: err instanceof Error ? err.message : 'MCP tool call failed' });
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
