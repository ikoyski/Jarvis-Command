import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { JarvisOAuthManager } from '../server/oauthManager.ts';

const calendarUrl = 'https://calendarmcp.googleapis.com/mcp/v1';
const issuer = 'https://accounts.google.com';
const clientId = 'jarvis-calendar-test.apps.googleusercontent.com';
const clientSecret = 'google-oauth-client-secret-test';

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('Google Workspace confidential OAuth keeps the client secret server-side and encrypted at rest', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-google-oauth-'));
  const envKeys = ['JARVIS_PUBLIC_URL', 'JARVIS_DATA_DIR', 'JARVIS_TOKEN_ENCRYPTION_KEY'] as const;
  const previousEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  const tokenRequests: URLSearchParams[] = [];
  const key = crypto.randomBytes(32).toString('base64');

  process.env.JARVIS_PUBLIC_URL = 'http://localhost:3210';
  process.env.JARVIS_DATA_DIR = tempDir;
  process.env.JARVIS_TOKEN_ENCRYPTION_KEY = key;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';

    if (url === calendarUrl && method === 'GET') {
      return new Response('', {
        status: 401,
        headers: { 'WWW-Authenticate': 'Bearer realm="google-workspace"' },
      });
    }

    if (url === 'https://calendarmcp.googleapis.com/.well-known/oauth-protected-resource/mcp/v1') {
      return jsonResponse({
        resource: calendarUrl,
        authorization_servers: [`${issuer}/`],
        scopes_supported: [
          'https://www.googleapis.com/auth/calendar.readonly',
          'https://www.googleapis.com/auth/calendar.events',
        ],
      });
    }

    if (url === 'https://accounts.google.com/.well-known/oauth-authorization-server') {
      return jsonResponse({
        issuer,
        authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
        token_endpoint: 'https://oauth2.googleapis.com/token',
        code_challenge_methods_supported: ['S256'],
      });
    }

    if (url === 'https://oauth2.googleapis.com/token' && method === 'POST') {
      const body = init?.body;
      const params = body instanceof URLSearchParams
        ? new URLSearchParams(body)
        : new URLSearchParams(String(body || ''));
      tokenRequests.push(params);
      const tokenPayload: Record<string, unknown> = {
        access_token: 'google-workspace-access-token',
        expires_in: 3600,
        token_type: 'Bearer',
        scope: 'https://www.googleapis.com/auth/calendar.events',
      };
      // Google commonly omits refresh_token after the initial authorization.
      if (tokenRequests.length === 1) {
        tokenPayload.refresh_token = 'google-workspace-refresh-token';
      }
      return jsonResponse(tokenPayload);
    }

    throw new Error(`Unexpected test fetch: ${method} ${url}`);
  }) as typeof fetch;

  try {
    const manager = new JarvisOAuthManager();
    await manager.initialize();
    const sessionId = manager.createSession();
    const started = await manager.createAuthorizationUrl(sessionId, {
      name: 'Google Calendar',
      url: calendarUrl,
      transport: 'stateless-http',
      issuer,
      scope: 'https://www.googleapis.com/auth/calendar.events',
      clientId,
      clientSecret,
    });

    assert.equal('clientSecret' in started.connection, false);
    const authorizationUrl = new URL(started.authorizationUrl);
    assert.equal(authorizationUrl.searchParams.get('client_id'), clientId);
    assert.equal(authorizationUrl.searchParams.get('access_type'), 'offline');
    assert.equal(authorizationUrl.searchParams.get('prompt'), 'consent');
    assert.equal(authorizationUrl.searchParams.get('scope'), 'https://www.googleapis.com/auth/calendar.events');
    assert.equal(authorizationUrl.searchParams.get('client_secret'), null);
    const state = authorizationUrl.searchParams.get('state');
    assert.ok(state);

    const completed = await manager.completeAuthorization(sessionId, 'test-authorization-code', state!);
    assert.equal('clientSecret' in completed, false);
    assert.equal(tokenRequests[0].get('client_secret'), clientSecret);
    assert.ok(tokenRequests[0].get('code_verifier'));

    const registryPath = path.join(tempDir, 'mcp-registry.enc');
    const encryptedRegistry = await fs.readFile(registryPath, 'utf8');
    assert.doesNotMatch(encryptedRegistry, new RegExp(clientSecret));
    assert.doesNotMatch(encryptedRegistry, new RegExp(clientId));

    const reloaded = new JarvisOAuthManager();
    await reloaded.initialize();
    const reloadedSession = reloaded.createSession();
    const listed = reloaded.getConnections(reloadedSession);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].name, 'Google Calendar');
    assert.equal('clientSecret' in listed[0], false);

    const reauthorization = await reloaded.createReauthorizationUrl(reloadedSession, completed.id);
    const reauthorizationUrl = new URL(reauthorization.authorizationUrl);
    assert.equal(reauthorizationUrl.searchParams.get('access_type'), 'offline');
    assert.equal(reauthorizationUrl.searchParams.get('prompt'), 'consent');
    assert.equal('clientSecret' in reauthorization.connection, false);
    const nextState = reauthorizationUrl.searchParams.get('state');
    assert.ok(nextState);

    await reloaded.completeAuthorization(reloadedSession, 'second-authorization-code', nextState!);
    assert.equal(tokenRequests[1].get('client_secret'), clientSecret);

    const internalTokens = (reloaded as unknown as {
      tokens: Map<string, { expiresAt: number; refreshToken?: string }>;
    }).tokens;
    const storedToken = internalTokens.get(completed.id);
    assert.ok(storedToken);
    assert.equal(
      storedToken.refreshToken,
      'google-workspace-refresh-token',
      'reauthorization must preserve the prior refresh token when Google omits a replacement'
    );
    storedToken.expiresAt = Date.now() - 1;

    const systemToken = await reloaded.getSystemAccessToken('Google Calendar');
    assert.equal('clientSecret' in systemToken.connection, false);
    assert.equal(systemToken.accessToken, 'google-workspace-access-token');
    assert.equal(internalTokens.get(completed.id)?.refreshToken, 'google-workspace-refresh-token');
    assert.equal(tokenRequests[2].get('grant_type'), 'refresh_token');
    assert.equal(tokenRequests[2].get('client_secret'), clientSecret);
  } finally {
    globalThis.fetch = originalFetch;
    for (const keyName of envKeys) {
      const previous = previousEnv[keyName];
      if (previous === undefined) delete process.env[keyName];
      else process.env[keyName] = previous;
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('Google Workspace OAuth client is saved once and reused by service-level connections', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-google-workspace-profile-'));
  const envKeys = ['JARVIS_PUBLIC_URL', 'JARVIS_DATA_DIR', 'JARVIS_TOKEN_ENCRYPTION_KEY'] as const;
  const previousEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  const key = crypto.randomBytes(32).toString('base64');

  process.env.JARVIS_PUBLIC_URL = 'http://localhost:3211';
  process.env.JARVIS_DATA_DIR = tempDir;
  process.env.JARVIS_TOKEN_ENCRYPTION_KEY = key;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    if (url === calendarUrl && method === 'GET') {
      return new Response('', {
        status: 401,
        headers: { 'WWW-Authenticate': 'Bearer realm="google-workspace"' },
      });
    }
    if (url === 'https://calendarmcp.googleapis.com/.well-known/oauth-protected-resource/mcp/v1') {
      return jsonResponse({
        resource: calendarUrl,
        authorization_servers: [`${issuer}/`],
        scopes_supported: ['https://www.googleapis.com/auth/calendar.events'],
      });
    }
    if (url === 'https://accounts.google.com/.well-known/oauth-authorization-server') {
      return jsonResponse({
        issuer,
        authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
        token_endpoint: 'https://oauth2.googleapis.com/token',
        code_challenge_methods_supported: ['S256'],
      });
    }
    throw new Error(`Unexpected test fetch: ${method} ${url}`);
  }) as typeof fetch;

  try {
    const manager = new JarvisOAuthManager();
    await manager.initialize();
    const sessionId = manager.createSession();
    assert.deepEqual(manager.getGoogleWorkspaceOAuthClientStatus(sessionId), { configured: false, redirectUri: 'http://localhost:3211/auth/callback' });

    const saved = await manager.saveGoogleWorkspaceOAuthClient(sessionId, clientId, clientSecret);
    assert.deepEqual(saved, { configured: true, clientId, redirectUri: 'http://localhost:3211/auth/callback' });
    assert.deepEqual(manager.getGoogleWorkspaceOAuthClientStatus(sessionId), { configured: true, clientId, redirectUri: 'http://localhost:3211/auth/callback' });

    const started = await manager.createAuthorizationUrl(sessionId, {
      name: 'Google Calendar',
      url: calendarUrl,
      transport: 'stateless-http',
      scope: 'https://www.googleapis.com/auth/calendar.events',
    });
    const authorizationUrl = new URL(started.authorizationUrl);
    assert.equal(authorizationUrl.searchParams.get('client_id'), clientId);
    assert.equal(authorizationUrl.searchParams.get('access_type'), 'offline');
    assert.equal(authorizationUrl.searchParams.get('client_secret'), null);
    assert.equal('clientSecret' in started.connection, false);

    const registryPath = path.join(tempDir, 'mcp-registry.enc');
    const encryptedRegistry = await fs.readFile(registryPath, 'utf8');
    assert.doesNotMatch(encryptedRegistry, new RegExp(clientSecret));

    const reloaded = new JarvisOAuthManager();
    await reloaded.initialize();
    const reloadedSession = reloaded.createSession();
    assert.deepEqual(reloaded.getGoogleWorkspaceOAuthClientStatus(reloadedSession), { configured: true, clientId, redirectUri: 'http://localhost:3211/auth/callback' });
  } finally {
    globalThis.fetch = originalFetch;
    for (const keyName of envKeys) {
      const previous = previousEnv[keyName];
      if (previous === undefined) delete process.env[keyName];
      else process.env[keyName] = previous;
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
