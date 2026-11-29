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
import { JarvisOAuthManager, type OAuthMcpTransport } from './server/oauthManager.ts';
import { VOICE_PERSONAS } from './src/config/voices.ts';
import type { EngineMode, PrebuiltVoiceName, VoicePersona } from './src/types/assistant.ts';


const oauthManager = new JarvisOAuthManager();
const sessionManagers = new Map<string, { manager: McpHubManager; lastUsedAt: number }>();
const connectedTokens = new Map<string, Map<string, string>>();
const connectionErrors = new Map<string, Map<string, string>>();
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
const publicUrl = process.env.JARVIS_PUBLIC_URL?.trim() ||
  (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:' + (process.env.PORT || '3000'));
const publicUrlIsHttps = publicUrl.toLowerCase().startsWith('https://');
if (publicUrlIsHttps && configuredCookieSecure === 'false') {
  throw new Error('JARVIS_COOKIE_SECURE cannot be false when JARVIS_PUBLIC_URL uses HTTPS.');
}
if (publicUrl && !publicUrlIsHttps && configuredCookieSecure === 'true') {
  throw new Error('JARVIS_COOKIE_SECURE cannot be true when JARVIS_PUBLIC_URL uses HTTP; browsers will not send Secure cookies over HTTP.');
}
const secureCookies = configuredCookieSecure === 'true' || (!configuredCookieSecure && publicUrlIsHttps);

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
  const tokens = connectedTokens.get(sessionId) || new Map<string, string>();
  const errors = connectionErrors.get(sessionId) || new Map<string, string>();

  for (const connection of oauthManager.getConnections(sessionId)) {
    let accessToken: string;
    try {
      accessToken = await oauthManager.getAccessToken(sessionId, connection.id);
    } catch (error) {
      const existing = manager.listServers().find((server) =>
        server.name === connection.name && server.url === connection.url
      );
      if (existing) await manager.removeServer(existing.id);
      tokens.delete(connection.id);
      errors.set(connection.id, error instanceof Error ? error.message : 'OAuth authorization is required.');
      continue;
    }

    if (tokens.get(connection.id) === accessToken) continue;
    const existing = manager.listServers().find((server) =>
      server.name === connection.name && server.url === connection.url
    );
    if (existing) await manager.removeServer(existing.id);

    try {
      await manager.addRemoteMcpServer({
        name: connection.name,
        transport: connection.transport,
        url: connection.url,
        bearerToken: accessToken,
      });
      tokens.set(connection.id, accessToken);
      errors.delete(connection.id);
    } catch (error) {
      tokens.delete(connection.id);
      errors.set(connection.id, error instanceof Error ? error.message : 'MCP connection failed.');
    }
  }

  connectedTokens.set(sessionId, tokens);
  connectionErrors.set(sessionId, errors);
}

async function startServer() {
  await mcpManager.init();
  await oauthManager.initialize();

  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/oauth/client-metadata.json', (_req, res) => {
    const clientMetadata = oauthManager.getClientMetadata();
    if (!clientMetadata) return res.sendStatus(404);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.type('application/json').json(clientMetadata);
  });

  app.get('/auth/callback', async (req, res) => {
    const sessionId = getSessionId(req);
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const responseIssuer = typeof req.query.iss === 'string' ? req.query.iss : undefined;
    const providerError = typeof req.query.error_description === 'string'
      ? req.query.error_description
      : typeof req.query.error === 'string' ? req.query.error : '';
    if (!sessionId || !oauthManager.hasSession(sessionId)) {
      return res.status(400).send('The Jarvis browser session is missing or expired. Return to Jarvis and start the connection again.');
    }
    try {
      if (!state) {
        return res.type('text').status(400).send('OAuth callback did not include a valid state value. Return to Jarvis and try again.');
      }
      if (providerError || !code) {
        oauthManager.validateAuthorizationResponse(sessionId, state, responseIssuer);
        if (providerError) {
          return res.type('text').status(400).send('OAuth authorization failed: ' + providerError + '. Return to Jarvis and try again.');
        }
        return res.type('text').status(400).send('OAuth callback did not include the authorization code and state. Return to Jarvis and try again.');
      }
      await oauthManager.completeAuthorization(sessionId, code, state, responseIssuer);
      return res.redirect('/?tab=mcp&oauth_connected=1');
    } catch (err) {
      return res.redirect('/?oauth_error=' + encodeURIComponent(err instanceof Error ? err.message : 'OAuth callback failed'));
    }
  });

  app.get('/', (req, res, next) => {
    ensureSessionId(req, res);
    next();
  });

  app.use('/api', async (req: Request, res: Response, next: NextFunction) => {
    const sessionId = ensureSessionId(req, res);
    try {
      await cleanupExpiredSessions();
      const manager = await getSessionMcpManager(sessionId);
      await ensureRemoteMcpConnections(sessionId, manager);
      runWithMcpManager(manager, () => next());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to initialize your MCP session.' });
    }
  });

  app.post('/api/mcp/oauth/start', async (req, res) => {
    try {
      const {
        name,
        url,
        transport,
        issuer,
        scope,
        clientId,
      } = req.body as {
        name?: string;
        url?: string;
        transport?: OAuthMcpTransport;
        issuer?: string;
        scope?: string;
        clientId?: string;
      };
      if (!name || !url || !transport) {
        return res.status(400).json({ error: 'Name, MCP URL, and transport are required.' });
      }
      const sessionId = ensureSessionId(req, res);
      const result = await oauthManager.createAuthorizationUrl(sessionId, {
        name,
        url,
        transport,
        issuer,
        scope,
        clientId,
      });
      res.json({ authorizationUrl: result.authorizationUrl, connection: result.connection });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start OAuth authorization.' });
    }
  });

  app.get('/api/mcp/oauth/status', (req, res) => {
    const sessionId = ensureSessionId(req, res);
    res.json({
      connections: oauthManager.getStatus(sessionId),
      errors: Object.fromEntries(connectionErrors.get(sessionId) || new Map()),
    });
  });

  app.get('/api/status', async (req, res) => {
    try {
      const mode = (String(req.query.mode || 'auto') as EngineMode) || 'auto';
      const engine = await getEngineStatus(mode);
      const sessionId = ensureSessionId(req, res);
      const listedServers = mcpManager.listServers();
      const registeredServers = new Set(listedServers.map((server) => server.name + '|' + (server.url || '')));
      const errors = connectionErrors.get(sessionId) || new Map<string, string>();
      const pendingOAuthServers = oauthManager.getConnections(sessionId)
        .filter((connection) => !registeredServers.has(connection.name + '|' + connection.url))
        .map((connection) => ({
          id: 'oauth-' + connection.id,
          name: connection.name,
          transport: connection.transport,
          status: errors.has(connection.id) ? 'error' as const : 'disconnected' as const,
          url: connection.url,
          description: 'OAuth-authorized remote MCP server',
          tools: [],
          error: errors.get(connection.id) || 'OAuth authorization completed; MCP server connection is pending.',
        }));
      res.json({
        engine,
        servers: [...listedServers, ...pendingOAuthServers],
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
      const requestedId = String(req.params.id || '');
      const existing = mcpManager.listServers().find((server) => server.id === requestedId);
      const sessionId = ensureSessionId(req, res);
      const oauthConnection = oauthManager.getConnections(sessionId).find((connection) =>
        requestedId === 'oauth-' + connection.id ||
        (existing && connection.name === existing.name && connection.url === existing.url)
      );
      if (oauthConnection) {
        oauthManager.removeConnection(sessionId, oauthConnection.id);
        connectedTokens.get(sessionId)?.delete(oauthConnection.id);
        connectionErrors.get(sessionId)?.delete(oauthConnection.id);
      }
      if (existing) await mcpManager.removeServer(requestedId);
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
