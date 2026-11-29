import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { validateExternalUrl } from './mcpManager.ts';

export type OAuthMcpTransport = 'streamable-http' | 'stateless-http' | 'sse';

export interface OAuthMcpConnection {
  id: string;
  name: string;
  url: string;
  transport: OAuthMcpTransport;
  issuer?: string;
  scope?: string;
  clientId?: string;
}

interface AuthorizationServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
}

interface RegisteredClient {
  clientId: string;
  issuer: string;
  redirectUri: string;
  scope: string;
}

interface OAuthTokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope: string;
}

interface PendingAuthorization {
  connection: OAuthMcpConnection;
  clientId: string;
  issuer: string;
  tokenEndpoint: string;
  redirectUri: string;
  codeVerifier: string;
}

interface JarvisSession {
  id: string;
  createdAt: number;
  lastActivityAt: number;
  connections: Map<string, OAuthMcpConnection>;
  tokens: Map<string, OAuthTokenSet>;
  pending: Map<string, PendingAuthorization>;
}

export interface OAuthConnectionStatus {
  id: string;
  name: string;
  url: string;
  issuer?: string;
  scope: string;
  connected: boolean;
  expiresAt?: number;
  refreshAvailable: boolean;
}

const TOKEN_EXPIRY_SKEW_MS = 60_000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function safeUrl(raw: string, label: string): URL {
  let parsed: URL;
  try {
    parsed = validateExternalUrl(raw);
  } catch (error) {
    throw new Error(label + ' is not a permitted remote URL: ' +
      (error instanceof Error ? error.message : String(error)));
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(label + ' must use HTTPS.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(label + ' must not contain credentials, query parameters, or fragments.');
  }
  return parsed;
}

function absoluteHttpsEndpoint(raw: unknown, label: string): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('Authorization Server metadata is missing ' + label + '.');
  }
  const parsed = safeUrl(raw, label);
  return parsed.toString();
}


function safePublicUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('JARVIS_PUBLIC_URL must be a valid absolute URL.');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const octets = host.split('.').map(Number);
  const isPrivateIpv4 = octets.length === 4 && octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) &&
    (octets[0] === 10 ||
      (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets[0] === 192 && octets[1] === 168));
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && (isPrivateIpv4 || isLoopback))) {
    throw new Error('JARVIS_PUBLIC_URL must use HTTPS, or HTTP on a private LAN/loopback address.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('JARVIS_PUBLIC_URL must not contain credentials, query parameters, or fragments.');
  }
  return parsed;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function validateConnection(input: Omit<OAuthMcpConnection, 'id'>): Omit<OAuthMcpConnection, 'id'> {
  const name = input.name.trim();
  if (!name || name.length > 100) throw new Error('MCP connection name must contain 1 to 100 characters.');
  const url = safeUrl(input.url.trim(), 'MCP Server URL').toString();
  if (!['streamable-http', 'stateless-http', 'sse'].includes(input.transport)) {
    throw new Error('Unsupported MCP transport for an OAuth connection.');
  }
  const issuer = input.issuer?.trim() ? safeUrl(input.issuer.trim(), 'OAuth issuer').toString().replace(/\/$/, '') : undefined;
  const scope = (input.scope || '').trim().replace(/\s+/g, ' ');
  if (scope.length > 1000) throw new Error('OAuth scopes are too long.');
  const clientId = input.clientId?.trim() || undefined;
  if (clientId && clientId.length > 512) throw new Error('OAuth Client ID is too long.');
  return { name, url, transport: input.transport, issuer, scope, clientId };
}

export class JarvisOAuthManager {
  private readonly redirectUri: string;
  private readonly dataFile: string;
  private readonly sessions = new Map<string, JarvisSession>();
  private readonly clients = new Map<string, RegisteredClient>();
  private readonly metadata = new Map<string, AuthorizationServerMetadata>();
  private readonly refreshOperations = new Map<string, Promise<string>>();

  constructor() {
    const publicUrlRaw = process.env.JARVIS_PUBLIC_URL?.trim() ||
      (process.env.NODE_ENV === 'production'
        ? ''
        : 'http://localhost:' + (process.env.PORT || '3000'));
    if (!publicUrlRaw) {
      throw new Error('JARVIS_PUBLIC_URL must be set to the URL users enter in their browser.');
    }
    const publicUrl = safePublicUrl(publicUrlRaw);
    if (publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash) {
      throw new Error('JARVIS_PUBLIC_URL must contain only the app origin, without a path, query, or fragment.');
    }
    this.redirectUri = new URL('/auth/callback', publicUrl).toString();

    this.dataFile = path.resolve(
      process.env.JARVIS_DATA_DIR?.trim() || path.join(process.cwd(), 'data'),
      'oauth-clients.json'
    );
  }

  async initialize(): Promise<void> {
    try {
      const raw = await fs.readFile(this.dataFile, 'utf8');
      const stored = JSON.parse(raw) as Record<string, RegisteredClient>;
      for (const [key, item] of Object.entries(stored)) {
        if (
          item &&
          typeof item.clientId === 'string' &&
          typeof item.issuer === 'string' &&
          item.redirectUri === this.redirectUri &&
          typeof item.scope === 'string'
        ) {
          this.clients.set(key, item);
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error('Unable to read persisted OAuth client registrations: ' +
          (error instanceof Error ? error.message : String(error)));
      }
    }
  }

  createSession(): string {
    const id = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    this.sessions.set(id, {
      id,
      createdAt: now,
      lastActivityAt: now,
      connections: new Map(),
      tokens: new Map(),
      pending: new Map(),
    });
    return id;
  }

  hasSession(sessionId: string): boolean {
    return this.getSession(sessionId) !== undefined;
  }

  getConnections(sessionId: string): OAuthMcpConnection[] {
    return [...this.requireSession(sessionId).connections.values()];
  }

  getStatus(sessionId: string): OAuthConnectionStatus[] {
    const session = this.getSession(sessionId);
    if (!session) return [];
    return [...session.connections.values()].map((connection) => {
      const token = session.tokens.get(connection.id);
      return {
        id: connection.id,
        name: connection.name,
        url: connection.url,
        issuer: connection.issuer,
        scope: connection.scope || '',
        connected: Boolean(token && token.expiresAt > Date.now()),
        expiresAt: token?.expiresAt,
        refreshAvailable: Boolean(token?.refreshToken),
      };
    });
  }

  async createAuthorizationUrl(
    sessionId: string,
    input: Omit<OAuthMcpConnection, 'id'>
  ): Promise<{ authorizationUrl: string; connection: OAuthMcpConnection }> {
    const session = this.requireSession(sessionId);
    const validated = validateConnection(input);
    const connection: OAuthMcpConnection = {
      ...validated,
      id: crypto.randomBytes(16).toString('hex'),
    };
    const issuer = connection.issuer || await this.discoverIssuer(connection.url);
    connection.issuer = issuer;
    const metadata = await this.getMetadata(issuer);
    const clientId = connection.clientId || (await this.ensureClient(connection, metadata)).clientId;
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    const state = crypto.randomBytes(32).toString('base64url');

    session.pending.set(state, {
      connection,
      clientId,
      issuer,
      tokenEndpoint: metadata.token_endpoint,
      redirectUri: this.redirectUri,
      codeVerifier,
    });
    session.lastActivityAt = Date.now();

    const authorizationUrl = new URL(metadata.authorization_endpoint);
    authorizationUrl.searchParams.set('response_type', 'code');
    authorizationUrl.searchParams.set('client_id', clientId);
    authorizationUrl.searchParams.set('redirect_uri', this.redirectUri);
    if (connection.scope) authorizationUrl.searchParams.set('scope', connection.scope);
    authorizationUrl.searchParams.set('state', state);
    authorizationUrl.searchParams.set('code_challenge', codeChallenge);
    authorizationUrl.searchParams.set('code_challenge_method', 'S256');
    authorizationUrl.searchParams.set('resource', connection.url);
    return { authorizationUrl: authorizationUrl.toString(), connection };
  }

  async completeAuthorization(
    sessionId: string,
    code: string,
    state: string
  ): Promise<OAuthMcpConnection> {
    const session = this.requireSession(sessionId);
    const pending = session.pending.get(state);
    if (!pending) {
      throw new Error('The OAuth state is missing, expired, or does not match this browser session.');
    }
    session.pending.delete(state);

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: pending.clientId,
      code,
      redirect_uri: pending.redirectUri,
      code_verifier: pending.codeVerifier,
      resource: pending.connection.url,
    });
    const payload = await this.postToken(pending.tokenEndpoint, body);
    session.tokens.set(pending.connection.id, this.parseTokenSet(payload, pending.connection.scope || ''));
    session.connections.set(pending.connection.id, pending.connection);
    session.lastActivityAt = Date.now();
    return pending.connection;
  }

  async getAccessToken(sessionId: string, connectionId: string): Promise<string> {
    const session = this.requireSession(sessionId);
    const connection = session.connections.get(connectionId);
    const current = session.tokens.get(connectionId);
    if (!connection || !current) {
      throw new Error('This MCP connection has not been authorized in the current browser session.');
    }
    if (current.expiresAt > Date.now() + TOKEN_EXPIRY_SKEW_MS) {
      session.lastActivityAt = Date.now();
      return current.accessToken;
    }
    if (!current.refreshToken) {
      throw new Error('The access token expired and this provider did not issue a refresh token. Reconnect the MCP server.');
    }

    const key = sessionId + ':' + connectionId;
    const existing = this.refreshOperations.get(key);
    if (existing) return existing;
    const operation = this.refreshAccessToken(session, connection, current);
    this.refreshOperations.set(key, operation);
    try {
      return await operation;
    } finally {
      this.refreshOperations.delete(key);
    }
  }

  removeConnection(sessionId: string, connectionId: string): void {
    const session = this.requireSession(sessionId);
    session.connections.delete(connectionId);
    session.tokens.delete(connectionId);
    for (const key of this.refreshOperations.keys()) {
      if (key === sessionId + ':' + connectionId) this.refreshOperations.delete(key);
    }
  }

  logout(sessionId: string): void {
    this.sessions.delete(sessionId);
    for (const key of this.refreshOperations.keys()) {
      if (key.startsWith(sessionId + ':')) this.refreshOperations.delete(key);
    }
  }

  cleanupExpiredSessions(): string[] {
    const expired: string[] = [];
    const cutoff = Date.now() - SESSION_TTL_MS;
    for (const [sessionId, session] of this.sessions.entries()) {
      if (session.lastActivityAt < cutoff) {
        this.sessions.delete(sessionId);
        expired.push(sessionId);
      }
    }
    return expired;
  }

  private getSession(sessionId: string): JarvisSession | undefined {
    const session = this.sessions.get(sessionId);
    if (!session) return undefined;
    if (Date.now() - session.lastActivityAt > SESSION_TTL_MS) {
      this.sessions.delete(sessionId);
      return undefined;
    }
    session.lastActivityAt = Date.now();
    return session;
  }

  private requireSession(sessionId: string): JarvisSession {
    const session = this.getSession(sessionId);
    if (!session) throw new Error('Your Jarvis browser session has expired. Reload Jarvis and reconnect the MCP server.');
    return session;
  }

  private async discoverIssuer(resourceUrl: string): Promise<string> {
    const resource = new URL(resourceUrl);
    const initial = await fetch(resource, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(10000) });
    const challenge = initial.headers.get('www-authenticate') || '';
    const match = challenge.match(/resource_metadata\s*=\s*"?([^",\s]+)"?/i);
    const candidates: string[] = [];
    if (match?.[1]) {
      try {
        candidates.push(safeUrl(new URL(match[1], resource).toString(), 'Protected-resource metadata URL').toString());
      } catch {
        // Ignore unsafe metadata URLs supplied by an MCP endpoint.
      }
    }
    const resourcePath = resource.pathname === '/' ? '' : resource.pathname;
    for (const candidate of [
      new URL('/.well-known/oauth-protected-resource' + resourcePath, resource.origin).toString(),
      new URL('/.well-known/oauth-protected-resource', resource.origin).toString(),
    ]) {
      try {
        candidates.push(safeUrl(candidate, 'Protected-resource metadata URL').toString());
      } catch {
        // Do not fetch private or loopback metadata targets.
      }
    }

    for (const candidate of [...new Set(candidates)]) {
      try {
        const response = await fetch(candidate, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
        if (!response.ok) continue;
        const metadata = await response.json() as { authorization_servers?: unknown };
        const servers = metadata.authorization_servers;
        if (Array.isArray(servers) && typeof servers[0] === 'string') {
          return safeUrl(servers[0], 'Discovered OAuth issuer').toString().replace(/\/$/, '');
        }
      } catch {
        // Try the next standards-based protected-resource metadata location.
      }
    }
    throw new Error('OAuth issuer discovery failed for this MCP server. Enter its Authorization Server issuer URL and try again.');
  }

  private async getMetadata(issuer: string): Promise<AuthorizationServerMetadata> {
    const cached = this.metadata.get(issuer);
    if (cached) return cached;
    const issuerUrl = safeUrl(issuer, 'OAuth issuer');
    const wellKnownPath = issuerUrl.pathname === '/'
      ? '/.well-known/oauth-authorization-server'
      : '/.well-known/oauth-authorization-server' + issuerUrl.pathname;
    const candidates = [
      new URL(wellKnownPath, issuerUrl.origin).toString(),
      new URL('.well-known/oauth-authorization-server', issuerUrl.toString().replace(/\/?$/, '/')).toString(),
    ];
    let payload: Record<string, unknown> | undefined;
    for (const candidate of [...new Set(candidates)]) {
      try {
        const response = await fetch(candidate, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
        if (response.ok) {
          payload = await response.json() as Record<string, unknown>;
          break;
        }
      } catch {
        // Continue to the alternate RFC 8414 location.
      }
    }
    if (!payload) throw new Error('Unable to retrieve OAuth Authorization Server metadata from the configured issuer.');
    const metadataIssuer = stringValue(payload.issuer);
    const normalizedMetadataIssuer = metadataIssuer?.replace(/\/$/, '');
    if (
      normalizedMetadataIssuer !== issuer.replace(/\/$/, '') ||
      typeof payload.authorization_endpoint !== 'string' ||
      typeof payload.token_endpoint !== 'string'
    ) {
      throw new Error('Authorization Server metadata is missing required endpoints or declares a different issuer.');
    }
    const metadata: AuthorizationServerMetadata = {
      issuer,
      authorization_endpoint: absoluteHttpsEndpoint(payload.authorization_endpoint, 'authorization_endpoint'),
      token_endpoint: absoluteHttpsEndpoint(payload.token_endpoint, 'token_endpoint'),
      registration_endpoint: payload.registration_endpoint
        ? absoluteHttpsEndpoint(payload.registration_endpoint, 'registration_endpoint')
        : undefined,
    };
    this.metadata.set(issuer, metadata);
    return metadata;
  }

  private async ensureClient(
    connection: OAuthMcpConnection,
    metadata: AuthorizationServerMetadata
  ): Promise<RegisteredClient> {
    const cacheKey = [connection.issuer || metadata.issuer, this.redirectUri, connection.scope || ''].join('|');
    const cached = this.clients.get(cacheKey);
    if (cached) return cached;
    if (!metadata.registration_endpoint) {
      throw new Error('This Authorization Server does not advertise Dynamic Client Registration. Provide an existing public OAuth Client ID.');
    }
    const response = await fetch(metadata.registration_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_name: 'Jarvis Command',
        redirect_uris: [this.redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        ...(connection.scope ? { scope: connection.scope } : {}),
      }),
      signal: AbortSignal.timeout(15000),
    });
    const payload = await this.readJsonResponse(response, 'Dynamic Client Registration');
    const clientId = stringValue(payload.client_id);
    if (!clientId) throw new Error('Dynamic Client Registration did not return a client_id.');
    const registered = {
      clientId,
      issuer: metadata.issuer,
      redirectUri: this.redirectUri,
      scope: connection.scope || '',
    };
    this.clients.set(cacheKey, registered);
    await this.persistClients();
    return registered;
  }

  private async refreshAccessToken(
    session: JarvisSession,
    connection: OAuthMcpConnection,
    current: OAuthTokenSet
  ): Promise<string> {
    try {
      const issuer = connection.issuer;
      if (!issuer) throw new Error('OAuth issuer is missing for this MCP connection.');
      const metadata = await this.getMetadata(issuer);
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: connection.clientId || this.findClientId(issuer, connection.scope || ''),
        refresh_token: current.refreshToken || '',
        resource: connection.url,
      });
      if (connection.scope) body.set('scope', connection.scope);
      const payload = await this.postToken(metadata.token_endpoint, body);
      const next = this.parseTokenSet(payload, connection.scope || '', current.refreshToken);
      session.tokens.set(connection.id, next);
      session.lastActivityAt = Date.now();
      return next.accessToken;
    } catch (error) {
      session.tokens.delete(connection.id);
      throw new Error('The OAuth session for ' + connection.name + ' could not be refreshed. Reconnect it. ' +
        (error instanceof Error ? error.message : String(error)));
    }
  }

  private findClientId(issuer: string, scope: string): string {
    const key = [issuer, this.redirectUri, scope].join('|');
    const client = this.clients.get(key);
    if (!client) throw new Error('The OAuth client registration is missing. Reconnect this MCP server.');
    return client.clientId;
  }

  private parseTokenSet(
    payload: Record<string, unknown>,
    requestedScope: string,
    previousRefreshToken?: string
  ): OAuthTokenSet {
    const accessToken = stringValue(payload.access_token);
    const refreshToken = stringValue(payload.refresh_token) || previousRefreshToken;
    const tokenType = stringValue(payload.token_type);
    const expiresIn = typeof payload.expires_in === 'number' ? payload.expires_in : 3600;
    if (!accessToken || (tokenType && tokenType.toLowerCase() !== 'bearer')) {
      throw new Error('The Authorization Server did not return a bearer access token.');
    }
    if (!Number.isFinite(expiresIn) || expiresIn <= 0 || expiresIn > 31 * 24 * 60 * 60) {
      throw new Error('The Authorization Server returned an invalid access-token lifetime.');
    }
    return {
      accessToken,
      refreshToken,
      expiresAt: Date.now() + expiresIn * 1000,
      scope: stringValue(payload.scope) || requestedScope,
    };
  }

  private async postToken(endpoint: string, body: URLSearchParams): Promise<Record<string, unknown>> {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body,
      signal: AbortSignal.timeout(15000),
    });
    return this.readJsonResponse(response, 'OAuth token request');
  }

  private async readJsonResponse(response: Response, operation: string): Promise<Record<string, unknown>> {
    const raw = await response.text();
    let payload: Record<string, unknown>;
    try {
      payload = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    } catch {
      throw new Error(operation + ' returned invalid JSON (HTTP ' + response.status + ').');
    }
    if (!response.ok) {
      const description = stringValue(payload.error_description) || stringValue(payload.error) || response.statusText;
      throw new Error(operation + ' failed (HTTP ' + response.status + '): ' + description);
    }
    return payload;
  }

  private async persistClients(): Promise<void> {
    await fs.mkdir(path.dirname(this.dataFile), { recursive: true });
    const values = Object.fromEntries(this.clients.entries());
    await fs.writeFile(this.dataFile, JSON.stringify(values, null, 2), { encoding: 'utf8', mode: 0o600 });
    await fs.chmod(this.dataFile, 0o600);
  }
}
