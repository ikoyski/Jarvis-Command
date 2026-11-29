import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export type OAuthResource = 'kanban' | 'homelab';

interface AuthorizationServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
}

interface ResourceConfig {
  name: string;
  scope: string;
  mcpUrl: string;
}

interface RegisteredClient {
  clientId: string;
  issuer: string;
  redirectUri: string;
}

interface OAuthTokenSet {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  scope: string;
}

interface PendingAuthorization {
  resource: OAuthResource;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}

interface JarvisSession {
  id: string;
  createdAt: number;
  lastActivityAt: number;
  centralUserId?: string;
  email?: string;
  tokens: Partial<Record<OAuthResource, OAuthTokenSet>>;
  pending: Map<string, PendingAuthorization>;
}

export interface AuthStatus {
  authenticated: boolean;
  centralUserId?: string;
  email?: string;
  resources: Record<OAuthResource, { connected: boolean; scope: string; expiresAt?: number }>;
}

const DEFAULT_ISSUER = 'https://auth.ikoyski.top';
const DEFAULT_KANBAN_MCP_URL = 'https://api.ikoyski.top/kanban-mcp/mcp';
const DEFAULT_HOMELAB_MCP_URL = 'https://homelab-mcp.ikoyski.top/mcp';
const TOKEN_EXPIRY_SKEW_MS = 60_000;

function requiredHttpsUrl(raw: string, settingName: string): URL {
  let value: URL;
  try {
    value = new URL(raw);
  } catch {
    throw new Error(settingName + ' must be a valid absolute URL.');
  }
  const isHttps = value.protocol === 'https:';
  const isLocalHttp =
    value.protocol === 'http:' &&
    (value.hostname === 'localhost' || value.hostname === '127.0.0.1');
  if (!isHttps && !isLocalHttp) {
    throw new Error(settingName + ' must use HTTPS, except HTTP on localhost or 127.0.0.1 for local development.');
  }
  if (value.username || value.password || value.search || value.hash) {
    throw new Error(settingName + ' must not contain credentials, query parameters, or fragments.');
  }
  return value;
}

function decodeJwtClaims(token: string): Record<string, unknown> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('The authorization server returned a malformed access token.');
  }
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new Error('The authorization server returned an unreadable access token.');
  }
}

function stringClaim(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export class JarvisOAuthManager {
  private readonly issuer: string;
  private readonly redirectUri: string;
  private readonly dataFile: string;
  private readonly resources: Record<OAuthResource, ResourceConfig>;
  private readonly sessions = new Map<string, JarvisSession>();
  private readonly clients = new Map<OAuthResource, RegisteredClient>();
  private readonly metadata = new Map<string, AuthorizationServerMetadata>();
  private readonly refreshOperations = new Map<string, Promise<string>>();

  constructor() {
    const issuerUrl = requiredHttpsUrl(
      process.env.JARVIS_AUTH_ISSUER?.trim() || DEFAULT_ISSUER,
      'JARVIS_AUTH_ISSUER'
    );
    this.issuer = issuerUrl.toString().replace(/\/$/, '');

    const configuredRedirect = process.env.JARVIS_OAUTH_REDIRECT_URI?.trim();
    if (process.env.NODE_ENV === 'production' && !configuredRedirect) {
      throw new Error('JARVIS_OAUTH_REDIRECT_URI must be configured to the exact public Jarvis callback URL in production.');
    }
    const redirectRaw = configuredRedirect || 'http://localhost:3000/auth/callback';
    const redirect = requiredHttpsUrl(redirectRaw, 'JARVIS_OAUTH_REDIRECT_URI');
    if (redirect.pathname !== '/auth/callback') {
      throw new Error('JARVIS_OAUTH_REDIRECT_URI must use the Jarvis callback path /auth/callback.');
    }
    this.redirectUri = redirect.toString();

    this.dataFile = path.resolve(
      process.env.JARVIS_DATA_DIR?.trim() || path.join(process.cwd(), 'data'),
      'oauth-clients.json'
    );

    this.resources = {
      kanban: {
        name: 'Jarvis Command - Kanban',
        scope: 'kanban.read kanban.write',
        mcpUrl: process.env.JARVIS_KANBAN_MCP_URL?.trim() || DEFAULT_KANBAN_MCP_URL,
      },
      homelab: {
        name: 'Jarvis Command - Homelab',
        scope: 'homelab.read',
        mcpUrl: process.env.JARVIS_HOMELAB_MCP_URL?.trim() || DEFAULT_HOMELAB_MCP_URL,
      },
    };

    requiredHttpsUrl(this.resources.kanban.mcpUrl, 'JARVIS_KANBAN_MCP_URL');
    requiredHttpsUrl(this.resources.homelab.mcpUrl, 'JARVIS_HOMELAB_MCP_URL');
  }

  async initialize(): Promise<void> {
    try {
      const raw = await fs.readFile(this.dataFile, 'utf8');
      const stored = JSON.parse(raw) as Partial<Record<OAuthResource, RegisteredClient>>;
      for (const resource of ['kanban', 'homelab'] as const) {
        const item = stored[resource];
        if (
          item &&
          typeof item.clientId === 'string' &&
          item.issuer === this.issuer &&
          item.redirectUri === this.redirectUri
        ) {
          this.clients.set(resource, item);
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error('Unable to read the persisted OAuth client registrations: ' +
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
      tokens: {},
      pending: new Map(),
    });
    return id;
  }

  hasSession(sessionId: string): boolean {
    return this.getSession(sessionId) !== undefined;
  }

  hasAnyToken(sessionId: string): boolean {
    const session = this.getSession(sessionId);
    return Boolean(session && (session.tokens.kanban || session.tokens.homelab));
  }

  isAuthenticated(sessionId: string): boolean {
    return this.hasAnyToken(sessionId);
  }

  getStatus(sessionId?: string): AuthStatus {
    const session = sessionId ? this.getSession(sessionId) : undefined;
    const resourceStatus = (resource: OAuthResource) => ({
      connected: Boolean(session?.tokens[resource]),
      scope: this.resources[resource].scope,
      expiresAt: session?.tokens[resource]?.expiresAt,
    });
    return {
      authenticated: Boolean(session && (session.tokens.kanban || session.tokens.homelab)),
      centralUserId: session?.centralUserId,
      email: session?.email,
      resources: {
        kanban: resourceStatus('kanban'),
        homelab: resourceStatus('homelab'),
      },
    };
  }

  async createAuthorizationUrl(sessionId: string, resource: OAuthResource): Promise<string> {
    const session = this.requireSession(sessionId);
    const client = await this.ensureClient(resource);
    const metadata = await this.getMetadata();
    const state = crypto.randomBytes(32).toString('base64url');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

    session.pending.set(state, {
      resource,
      clientId: client.clientId,
      redirectUri: this.redirectUri,
      codeVerifier,
    });
    session.lastActivityAt = Date.now();

    const authorizeUrl = new URL(metadata.authorization_endpoint);
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('client_id', client.clientId);
    authorizeUrl.searchParams.set('redirect_uri', this.redirectUri);
    authorizeUrl.searchParams.set('scope', this.resources[resource].scope);
    authorizeUrl.searchParams.set('state', state);
    authorizeUrl.searchParams.set('code_challenge', codeChallenge);
    authorizeUrl.searchParams.set('code_challenge_method', 'S256');
    return authorizeUrl.toString();
  }

  async completeAuthorization(sessionId: string, code: string, state: string): Promise<OAuthResource> {
    const session = this.requireSession(sessionId);
    const pending = session.pending.get(state);
    if (!pending) {
      throw new Error('The OAuth state is missing, expired, or does not match this browser session.');
    }
    session.pending.delete(state);

    const metadata = await this.getMetadata();
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: pending.clientId,
      code,
      redirect_uri: pending.redirectUri,
      code_verifier: pending.codeVerifier,
    });
    const tokenResponse = await this.postToken(metadata.token_endpoint, body);
    const tokenSet = this.parseTokenSet(tokenResponse, this.resources[pending.resource].scope);
    this.assertSameIdentity(session, tokenSet.accessToken);
    session.tokens[pending.resource] = tokenSet;
    session.lastActivityAt = Date.now();
    return pending.resource;
  }

  async getAccessToken(sessionId: string, resource: OAuthResource): Promise<string> {
    const session = this.requireSession(sessionId);
    const current = session.tokens[resource];
    if (!current) {
      throw new Error('Jarvis is not authorized for ' + resource + '. Connect it from the login page.');
    }
    if (current.expiresAt > Date.now() + TOKEN_EXPIRY_SKEW_MS) {
      session.lastActivityAt = Date.now();
      return current.accessToken;
    }

    const key = sessionId + ':' + resource;
    const existing = this.refreshOperations.get(key);
    if (existing) return existing;

    const operation = this.refreshAccessToken(session, resource, current);
    this.refreshOperations.set(key, operation);
    try {
      return await operation;
    } finally {
      this.refreshOperations.delete(key);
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
    const cutoff = Date.now() - 12 * 60 * 60 * 1000;
    for (const [sessionId, session] of this.sessions.entries()) {
      if (session.lastActivityAt < cutoff) {
        this.sessions.delete(sessionId);
        expired.push(sessionId);
      }
    }
    return expired;
  }

  getMcpUrl(resource: OAuthResource): string {
    return this.resources[resource].mcpUrl;
  }

  private getSession(sessionId: string): JarvisSession | undefined {
    const session = this.sessions.get(sessionId);
    if (!session) return undefined;
    if (Date.now() - session.lastActivityAt > 12 * 60 * 60 * 1000) {
      this.sessions.delete(sessionId);
      return undefined;
    }
    session.lastActivityAt = Date.now();
    return session;
  }

  private requireSession(sessionId: string): JarvisSession {
    const session = this.getSession(sessionId);
    if (!session) throw new Error('Your Jarvis session has expired. Sign in again.');
    return session;
  }

  private async ensureClient(resource: OAuthResource): Promise<RegisteredClient> {
    const existing = this.clients.get(resource);
    if (existing) return existing;

    const metadata = await this.getMetadata();
    if (!metadata.registration_endpoint) {
      throw new Error('The production Auth Server does not advertise Dynamic Client Registration.');
    }

    const response = await fetch(metadata.registration_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_name: this.resources[resource].name,
        redirect_uris: [this.redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: this.resources[resource].scope,
      }),
    });
    const payload = await this.readJsonResponse(response, 'Dynamic Client Registration');
    const clientId = stringClaim(payload.client_id);
    if (!clientId) {
      throw new Error('The Auth Server did not return a client_id during registration.');
    }

    const registered: RegisteredClient = {
      clientId,
      issuer: this.issuer,
      redirectUri: this.redirectUri,
    };
    this.clients.set(resource, registered);
    await this.persistClients();
    return registered;
  }

  private async getMetadata(): Promise<AuthorizationServerMetadata> {
    const cached = this.metadata.get(this.issuer);
    if (cached) return cached;

    const metadataUrl = new URL('/.well-known/oauth-authorization-server', this.issuer);
    const response = await fetch(metadataUrl);
    const payload = await this.readJsonResponse(response, 'Authorization Server metadata');
    const metadata = payload as unknown as AuthorizationServerMetadata;

    if (
      metadata.issuer !== this.issuer ||
      typeof metadata.authorization_endpoint !== 'string' ||
      typeof metadata.token_endpoint !== 'string'
    ) {
      throw new Error('The Auth Server metadata is missing required OAuth endpoints or has an unexpected issuer.');
    }

    for (const endpoint of [
      metadata.authorization_endpoint,
      metadata.token_endpoint,
      metadata.registration_endpoint,
    ]) {
      if (!endpoint) continue;
      const parsed = new URL(endpoint);
      if (parsed.protocol !== 'https:' || parsed.origin !== new URL(this.issuer).origin) {
        throw new Error('The Auth Server metadata contains an endpoint outside the configured issuer.');
      }
    }

    this.metadata.set(this.issuer, metadata);
    return metadata;
  }

  private async refreshAccessToken(
    session: JarvisSession,
    resource: OAuthResource,
    current: OAuthTokenSet
  ): Promise<string> {
    const client = await this.ensureClient(resource);
    const metadata = await this.getMetadata();
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: client.clientId,
      refresh_token: current.refreshToken,
      scope: this.resources[resource].scope,
    });

    try {
      const payload = await this.postToken(metadata.token_endpoint, body);
      const next = this.parseTokenSet(payload, this.resources[resource].scope, current.refreshToken);
      this.assertSameIdentity(session, next.accessToken);
      session.tokens[resource] = next;
      session.lastActivityAt = Date.now();
      return next.accessToken;
    } catch (error) {
      session.tokens[resource] = undefined;
      throw new Error(
        'The ' + resource + ' OAuth session could not be refreshed. Reconnect it from the login page. ' +
        (error instanceof Error ? error.message : String(error))
      );
    }
  }

  private parseTokenSet(payload: Record<string, unknown>, scope: string, previousRefreshToken?: string): OAuthTokenSet {
    const accessToken = stringClaim(payload.access_token);
    const refreshToken = stringClaim(payload.refresh_token) || previousRefreshToken;
    const tokenType = stringClaim(payload.token_type);
    const expiresIn = typeof payload.expires_in === 'number' ? payload.expires_in : 3600;
    if (!accessToken || !refreshToken || (tokenType && tokenType.toLowerCase() !== 'bearer')) {
      throw new Error('The Auth Server did not return the bearer access token and refresh token required by Jarvis.');
    }
    if (!Number.isFinite(expiresIn) || expiresIn <= 0 || expiresIn > 31 * 24 * 60 * 60) {
      throw new Error('The Auth Server returned an invalid access-token lifetime.');
    }
    return {
      accessToken,
      refreshToken,
      expiresAt: Date.now() + expiresIn * 1000,
      scope: stringClaim(payload.scope) || scope,
    };
  }

  private assertSameIdentity(session: JarvisSession, accessToken: string): void {
    const claims = decodeJwtClaims(accessToken);
    const userId = stringClaim(claims.uid) || stringClaim(claims.sub);
    if (!userId) {
      throw new Error('The Auth Server access token does not contain a central identity.');
    }
    if (session.centralUserId && session.centralUserId !== userId) {
      throw new Error('Kanban and Homelab must be authorized as the same central Webtools identity.');
    }
    session.centralUserId = userId;
    session.email = stringClaim(claims.email);
  }

  private async postToken(endpoint: string, body: URLSearchParams): Promise<Record<string, unknown>> {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body,
    });
    return this.readJsonResponse(response, 'OAuth token request');
  }

  private async readJsonResponse(response: Response, operation: string): Promise<Record<string, unknown>> {
    const raw = await response.text();
    let payload: Record<string, unknown>;
    try {
      payload = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    } catch {
      throw new Error(operation + ' returned an unreadable response (HTTP ' + response.status + ').');
    }
    if (!response.ok) {
      const error = stringClaim(payload.error);
      const description = stringClaim(payload.error_description);
      throw new Error(operation + ' failed (HTTP ' + response.status + '): ' +
        (description || error || response.statusText));
    }
    return payload;
  }

  private async persistClients(): Promise<void> {
    await fs.mkdir(path.dirname(this.dataFile), { recursive: true, mode: 0o700 });
    const values = Object.fromEntries(this.clients.entries());
    const tempFile = this.dataFile + '.tmp';
    await fs.writeFile(tempFile, JSON.stringify(values, null, 2), { encoding: 'utf8', mode: 0o600 });
    await fs.rename(tempFile, this.dataFile);
    await fs.chmod(this.dataFile, 0o600).catch(() => undefined);
  }
}

export function isOAuthResource(value: string): value is OAuthResource {
  return value === 'kanban' || value === 'homelab';
}
