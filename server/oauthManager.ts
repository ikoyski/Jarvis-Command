import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { validateExternalUrl } from './mcpManager.ts';
import { isGoogleWorkspaceServiceUrl } from '../src/config/googleWorkspace.ts';

export type OAuthMcpTransport = 'streamable-http' | 'stateless-http' | 'sse';

export interface OAuthMcpConnection {
  id: string;
  name: string;
  url: string;
  resourceUri?: string;
  transport: OAuthMcpTransport;
  issuer?: string;
  scope?: string;
  clientId?: string;
  /** Confidential OAuth client secret; persisted only inside the encrypted MCP registry. */
  clientSecret?: string;
}

export interface PersistedRemoteMcpServer {
  id: string;
  name: string;
  url: string;
  transport: OAuthMcpTransport;
  bearerToken?: string;
  clientId?: string;
  clientSecret?: string;
  headerMode?: 'auto' | 'cloudflare-access' | 'custom';
  customHeaders?: Record<string, string>;
}

interface ProtectedResourceMetadata {
  resource?: string;
  authorization_servers?: string[];
  scopes_supported?: string[];
}

interface AuthorizationServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  client_id_metadata_document_supported?: boolean;
  authorization_response_iss_parameter_supported?: boolean;
  code_challenge_methods_supported: string[];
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

interface GoogleWorkspaceOAuthClientProfile {
  clientId: string;
  clientSecret: string;
}

interface PendingAuthorization {
  connection: OAuthMcpConnection;
  clientId: string;
  clientSecret?: string;
  issuer: string;
  tokenEndpoint: string;
  redirectUri: string;
  codeVerifier: string;
  requireResponseIssuer: boolean;
}

interface JarvisSession {
  id: string;
  createdAt: number;
  lastActivityAt: number;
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
  return safeUrl(raw, label).toString();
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

function issuerIdentifiersMatch(left: string, right: string): boolean {
  if (left === right) return true;

  try {
    const leftUrl = new URL(left);
    const rightUrl = new URL(right);
    // Google Workspace MCP Protected Resource Metadata currently advertises
    // https://accounts.google.com/ while Google's authorization-server
    // metadata identifies the same root issuer as https://accounts.google.com.
    // Treat only equivalent origin-root identifiers as equal; preserve strict
    // matching for issuer URLs that contain a path.
    return leftUrl.pathname === '/' &&
      rightUrl.pathname === '/' &&
      !leftUrl.search &&
      !leftUrl.hash &&
      !rightUrl.search &&
      !rightUrl.hash &&
      leftUrl.origin === rightUrl.origin;
  } catch {
    return false;
  }
}

function canonicalizeRootIssuer(issuer: string): string {
  const parsed = new URL(issuer);
  return parsed.pathname === '/' && !parsed.search && !parsed.hash
    ? parsed.origin
    : issuer;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalizeScope(value: string | undefined): string {
  return (value || '').trim().split(/\s+/).filter(Boolean).join(' ');
}

function authParameter(header: string, name: string): string | undefined {
  const pattern = new RegExp('(?:^|[,\\s])' + name + '\\s*=\\s*(?:"((?:\\\\.|[^"])*)"|([^,\\s]+))', 'i');
  const match = header.match(pattern);
  if (!match) return undefined;
  return (match[1] || match[2] || '').replace(/\\(["\\])/g, '$1').trim() || undefined;
}

function validateConnection(input: Omit<OAuthMcpConnection, 'id'>): Omit<OAuthMcpConnection, 'id'> {
  const name = input.name.trim();
  if (!name || name.length > 100) throw new Error('MCP connection name must contain 1 to 100 characters.');
  const parsedUrl = safeUrl(input.url.trim(), 'MCP Server URL');
  if (parsedUrl.username || parsedUrl.password || parsedUrl.hash) {
    throw new Error('MCP Server URL must not contain credentials or a fragment.');
  }
  const url = parsedUrl.toString();
  if (!['streamable-http', 'stateless-http', 'sse'].includes(input.transport)) {
    throw new Error('Unsupported MCP transport for an OAuth connection.');
  }
  const issuerRaw = input.issuer?.trim();
  if (issuerRaw) safeUrl(issuerRaw, 'OAuth issuer');
  const scope = normalizeScope(input.scope);
  if (scope.length > 1000) throw new Error('OAuth scopes are too long.');
  const clientId = input.clientId?.trim() || undefined;
  if (clientId && clientId.length > 2048) throw new Error('OAuth Client ID is too long.');
  const clientSecret = input.clientSecret?.trim() || undefined;
  if (clientSecret && (!clientId || clientSecret.length > 2048)) {
    throw new Error('A confidential OAuth Client Secret requires a Client ID and must not exceed 2048 characters.');
  }
  return {
    name,
    url,
    transport: input.transport,
    issuer: issuerRaw,
    scope: scope || undefined,
    clientId,
    ...(clientSecret ? { clientSecret } : {}),
  };
}

export class JarvisOAuthManager {
  private readonly publicUrl: URL;
  private readonly redirectUri: string;
  private readonly dataFile: string;
  private readonly registryFile: string;
  private readonly encryptionKey: Buffer | null;
  private readonly persistRegistryEnabled: boolean;
  private readonly sessions = new Map<string, JarvisSession>();
  private readonly connections = new Map<string, OAuthMcpConnection>();
  private googleWorkspaceOAuthClient: GoogleWorkspaceOAuthClientProfile | null = null;
  private readonly remoteServers = new Map<string, PersistedRemoteMcpServer>();
  private readonly tokens = new Map<string, OAuthTokenSet>();
  private readonly clients = new Map<string, RegisteredClient>();
  private readonly metadata = new Map<string, AuthorizationServerMetadata>();
  private readonly refreshOperations = new Map<string, Promise<string>>();
  private persistenceQueue: Promise<void> = Promise.resolve();

  constructor() {
    const publicUrlRaw = process.env.JARVIS_PUBLIC_URL?.trim() ||
      (process.env.NODE_ENV === 'production'
        ? ''
        : process.env.APP_URL?.trim() || 'http://localhost:' + (process.env.PORT || '3000'));
    if (!publicUrlRaw) {
      throw new Error('JARVIS_PUBLIC_URL must be set to the URL users enter in their browser.');
    }
    this.publicUrl = safePublicUrl(publicUrlRaw);
    if (this.publicUrl.pathname !== '/' || this.publicUrl.search || this.publicUrl.hash) {
      throw new Error('JARVIS_PUBLIC_URL must contain only the app origin, without a path, query, or fragment.');
    }
    this.redirectUri = new URL('/auth/callback', this.publicUrl).toString();

    const dataDir = path.resolve(process.env.JARVIS_DATA_DIR?.trim() || path.join(process.cwd(), 'data'));
    this.dataFile = path.join(dataDir, 'oauth-clients.json');
    this.registryFile = path.join(dataDir, 'mcp-registry.enc');
    const configuredKey = process.env.JARVIS_TOKEN_ENCRYPTION_KEY?.trim() || '';
    if (!configuredKey) {
      if (process.env.NODE_ENV === 'production') {
        throw new Error('JARVIS_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key. Generate one with: openssl rand -base64 32');
      }
      console.warn('JARVIS_TOKEN_ENCRYPTION_KEY is not configured; OAuth MCP tokens will remain memory-only in dev mode.');
      this.encryptionKey = null;
      this.persistRegistryEnabled = false;
    } else {
      let encryptionKey: Buffer;
      try {
        encryptionKey = Buffer.from(configuredKey, 'base64');
      } catch {
        throw new Error('JARVIS_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
      }
      if (encryptionKey.length !== 32 || encryptionKey.toString('base64').replace(/=+$/, '') !== configuredKey.replace(/=+$/, '')) {
        throw new Error('JARVIS_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key. Generate one with: openssl rand -base64 32');
      }
      this.encryptionKey = encryptionKey;
      this.persistRegistryEnabled = true;
    }
  }

  getClientMetadata(): Record<string, unknown> | undefined {
    if (this.publicUrl.protocol !== 'https:') return undefined;
    const clientId = this.getClientMetadataUrl();
    return {
      client_id: clientId,
      client_name: 'Jarvis Command',
      client_uri: this.publicUrl.toString(),
      redirect_uris: [this.redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  private getClientMetadataUrl(): string {
    return new URL('/oauth/client-metadata.json', this.publicUrl).toString();
  }

  async initialize(): Promise<void> {
    await fs.mkdir(path.dirname(this.dataFile), { recursive: true, mode: 0o700 });
    await fs.chmod(path.dirname(this.dataFile), 0o700);
    try {
      const raw = await fs.readFile(this.dataFile, 'utf8');
      const stored = JSON.parse(raw) as Record<string, RegisteredClient>;
      for (const [key, item] of Object.entries(stored)) {
        if (item && typeof item.clientId === 'string' && typeof item.issuer === 'string' &&
            item.redirectUri === this.redirectUri && typeof item.scope === 'string') this.clients.set(key, item);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error('Unable to read persisted OAuth client registrations: ' +
          (error instanceof Error ? error.message : String(error)));
      }
    }
    try {
      const rawRegistry = await fs.readFile(this.registryFile, 'utf8');
      if (!this.encryptionKey) {
        throw new Error('Found an existing persistent MCP registry, but JARVIS_TOKEN_ENCRYPTION_KEY is not configured. No stored credentials were overwritten.');
      }
      const envelope = JSON.parse(rawRegistry) as {
        version?: number; iv?: string; tag?: string; ciphertext?: string;
      };
      if (envelope.version !== 1 || !envelope.iv || !envelope.tag || !envelope.ciphertext) {
        throw new Error('Unsupported or malformed encrypted MCP registry.');
      }
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.encryptionKey, Buffer.from(envelope.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
      const plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final()]).toString('utf8');
      const stored = JSON.parse(plaintext) as { connections?: OAuthMcpConnection[]; tokens?: Record<string, OAuthTokenSet>; remoteServers?: PersistedRemoteMcpServer[]; googleWorkspaceOAuthClient?: GoogleWorkspaceOAuthClientProfile };
      if (!Array.isArray(stored.connections) || !stored.tokens || typeof stored.tokens !== 'object') {
        throw new Error('Encrypted MCP registry payload has an invalid shape.');
      }
      if (stored.googleWorkspaceOAuthClient &&
          typeof stored.googleWorkspaceOAuthClient.clientId === 'string' &&
          typeof stored.googleWorkspaceOAuthClient.clientSecret === 'string') {
        this.googleWorkspaceOAuthClient = {
          clientId: stored.googleWorkspaceOAuthClient.clientId,
          clientSecret: stored.googleWorkspaceOAuthClient.clientSecret,
        };
      }

      let migratedWorkspaceClient = false;
      for (const item of stored.connections) {
        if (!item || typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.url !== 'string' ||
            !['streamable-http', 'stateless-http', 'sse'].includes(item.transport) ||
            typeof item.issuer !== 'string' || typeof item.clientId !== 'string') continue;

        const connection = { ...item };
        if (isGoogleWorkspaceServiceUrl(connection.url)) {
          // Older versions stored the same Google client secret on every service
          // connection. Consolidate it into one encrypted Workspace client profile.
          const legacyClientId = typeof item.clientId === 'string' ? item.clientId.trim() : '';
          const legacyClientSecret = typeof item.clientSecret === 'string' ? item.clientSecret : '';
          if (legacyClientSecret) {
            if (!legacyClientId) {
              throw new Error('A legacy Google Workspace OAuth client secret was found without its Client ID. Reconfigure the Workspace OAuth client and reconnect those services.');
            }
            if (!this.googleWorkspaceOAuthClient) {
              this.googleWorkspaceOAuthClient = {
                clientId: legacyClientId,
                clientSecret: legacyClientSecret,
              };
              migratedWorkspaceClient = true;
            } else if (
              this.googleWorkspaceOAuthClient.clientId !== legacyClientId ||
              this.googleWorkspaceOAuthClient.clientSecret !== legacyClientSecret
            ) {
              throw new Error('The saved Google Workspace connections use different OAuth clients. Reconfigure the Workspace OAuth client and reconnect those services.');
            }
            delete connection.clientSecret;
            migratedWorkspaceClient = true;
          }
        }
        this.connections.set(connection.id, connection);
      }
      for (const [id, token] of Object.entries(stored.tokens)) {
        if (this.connections.has(id) && token && typeof token.accessToken === 'string' &&
            typeof token.expiresAt === 'number' && typeof token.scope === 'string') this.tokens.set(id, token);
      }
      for (const item of Array.isArray(stored.remoteServers) ? stored.remoteServers : []) {
        if (!item || typeof item.id !== 'string' || !/^ext-[a-z0-9-]+$/.test(item.id) ||
            typeof item.name !== 'string' || !item.name.trim() || typeof item.url !== 'string' ||
            !['streamable-http', 'stateless-http', 'sse'].includes(item.transport)) continue;
        let url: string;
        try {
          url = validateExternalUrl(item.url).toString();
        } catch {
          continue;
        }
        const customHeaders = item.customHeaders && typeof item.customHeaders === 'object'
          ? Object.fromEntries(Object.entries(item.customHeaders).filter(([key, value]) =>
              /^[a-zA-Z0-9-]+$/.test(key) && typeof value === 'string' && value.length > 0 && !/[\r\n]/.test(value)
            ))
          : undefined;
        this.remoteServers.set(item.id, {
          id: item.id,
          name: item.name.trim(),
          url,
          transport: item.transport,
          ...(typeof item.bearerToken === 'string' && item.bearerToken ? { bearerToken: item.bearerToken } : {}),
          ...(typeof item.clientId === 'string' && item.clientId ? { clientId: item.clientId } : {}),
          ...(typeof item.clientSecret === 'string' && item.clientSecret ? { clientSecret: item.clientSecret } : {}),
          ...(item.headerMode === 'cloudflare-access' || item.headerMode === 'custom' || item.headerMode === 'auto'
            ? { headerMode: item.headerMode }
            : {}),
          ...(customHeaders && Object.keys(customHeaders).length ? { customHeaders } : {}),
        });
      }
      if (migratedWorkspaceClient) await this.persistRegistry();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error('Unable to decrypt or load the persistent MCP registry. Check JARVIS_TOKEN_ENCRYPTION_KEY; no stored credentials were overwritten. ' +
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
      pending: new Map(),
    });
    return id;
  }

  hasSession(sessionId: string): boolean {
    return this.getSession(sessionId) !== undefined;
  }

  getConnections(sessionId: string): Array<Omit<OAuthMcpConnection, 'clientSecret'>> {
    this.requireSession(sessionId);
    return [...this.connections.values()].map(({ clientSecret: _clientSecret, ...connection }) => connection);
  }

  getRemoteMcpServers(): PersistedRemoteMcpServer[] {
    return [...this.remoteServers.values()].map((server) => ({
      ...server,
      ...(server.customHeaders ? { customHeaders: { ...server.customHeaders } } : {}),
    }));
  }

  async saveRemoteMcpServer(input: PersistedRemoteMcpServer): Promise<void> {
    if (!this.persistRegistryEnabled || !this.encryptionKey) {
      throw new Error('Persistent remote MCP registrations require JARVIS_TOKEN_ENCRYPTION_KEY.');
    }
    const id = input.id.trim();
    const name = input.name.trim();
    if (!/^ext-[a-z0-9-]+$/.test(id)) throw new Error('Invalid remote MCP registration ID.');
    if (!name || name.length > 100) throw new Error('MCP server name must contain 1 to 100 characters.');
    if (!['streamable-http', 'stateless-http', 'sse'].includes(input.transport)) {
      throw new Error('Unsupported remote MCP transport.');
    }
    const url = validateExternalUrl(input.url).toString();
    const customHeaders = input.customHeaders
      ? Object.fromEntries(Object.entries(input.customHeaders).filter(([key, value]) =>
          /^[a-zA-Z0-9-]+$/.test(key.trim()) && typeof value === 'string' &&
          value.length > 0 && !/[\r\n]/.test(value)
        ).map(([key, value]) => [key.trim(), value]))
      : undefined;
    const saved: PersistedRemoteMcpServer = {
      id,
      name,
      url,
      transport: input.transport,
      ...(input.bearerToken?.trim() ? { bearerToken: input.bearerToken.trim() } : {}),
      ...(input.clientId?.trim() ? { clientId: input.clientId.trim() } : {}),
      ...(input.clientSecret?.trim() ? { clientSecret: input.clientSecret.trim() } : {}),
      ...(input.headerMode ? { headerMode: input.headerMode } : {}),
      ...(customHeaders && Object.keys(customHeaders).length ? { customHeaders } : {}),
    };
    const previous = this.remoteServers.get(id);
    this.remoteServers.set(id, saved);
    try {
      await this.persistRegistry();
    } catch (error) {
      if (previous) this.remoteServers.set(id, previous);
      else this.remoteServers.delete(id);
      throw error;
    }
  }

  async removeRemoteMcpServer(id: string): Promise<void> {
    const existing = this.remoteServers.get(id);
    if (!existing) return;
    this.remoteServers.delete(id);
    try {
      await this.persistRegistry();
    } catch (error) {
      this.remoteServers.set(id, existing);
      throw error;
    }
  }

  getGoogleWorkspaceOAuthClientStatus(sessionId: string): { configured: boolean; clientId?: string; redirectUri: string } {
    this.requireSession(sessionId);
    return {
      configured: Boolean(this.googleWorkspaceOAuthClient),
      ...(this.googleWorkspaceOAuthClient ? { clientId: this.googleWorkspaceOAuthClient.clientId } : {}),
      redirectUri: this.redirectUri,
    };
  }

  async saveGoogleWorkspaceOAuthClient(
    sessionId: string,
    clientIdValue: string,
    clientSecretValue: string
  ): Promise<{ configured: boolean; clientId: string; redirectUri: string }> {
    this.requireSession(sessionId);
    const clientId = clientIdValue.trim();
    const clientSecret = clientSecretValue.trim();
    if (!clientId || clientId.length > 2048) {
      throw new Error('Google OAuth Client ID must contain 1 to 2048 characters.');
    }
    if (!clientSecret || clientSecret.length > 2048) {
      throw new Error('Google OAuth Client Secret must contain 1 to 2048 characters.');
    }

    const existing = this.googleWorkspaceOAuthClient;
    const hasWorkspaceConnections = [...this.connections.values()].some(
      (connection) => isGoogleWorkspaceServiceUrl(connection.url)
    );
    if (existing && existing.clientId !== clientId && hasWorkspaceConnections) {
      throw new Error('Disconnect all Google Workspace services before changing the OAuth Client ID. You can rotate the secret while keeping the same Client ID.');
    }

    this.googleWorkspaceOAuthClient = { clientId, clientSecret };
    try {
      await this.persistRegistry();
    } catch (error) {
      this.googleWorkspaceOAuthClient = existing;
      throw error;
    }
    return { configured: true, clientId, redirectUri: this.redirectUri };
  }

  getStatus(sessionId: string): OAuthConnectionStatus[] {
    if (!this.getSession(sessionId)) return [];
    return [...this.connections.values()].map((connection) => {
      const token = this.tokens.get(connection.id);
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
    input: Omit<OAuthMcpConnection, 'id'>,
    existingConnectionId?: string
  ): Promise<{ authorizationUrl: string; connection: Omit<OAuthMcpConnection, 'clientSecret'> }> {
    const session = this.requireSession(sessionId);
    const validated = validateConnection(input);
    const isWorkspaceConnection = isGoogleWorkspaceServiceUrl(validated.url);
    let clientSecret = validated.clientSecret;
    if (isWorkspaceConnection) {
      if (validated.clientId && validated.clientSecret) {
        await this.saveGoogleWorkspaceOAuthClient(sessionId, validated.clientId, validated.clientSecret);
      }
      if (!this.googleWorkspaceOAuthClient) {
        throw new Error('Configure the Google Workspace OAuth Client ID and Secret in MCP Hub before connecting a Workspace service.');
      }
      if (validated.clientId && validated.clientId !== this.googleWorkspaceOAuthClient.clientId) {
        throw new Error('The supplied Google OAuth Client ID does not match the saved Workspace OAuth client.');
      }
      validated.clientId = this.googleWorkspaceOAuthClient.clientId;
      clientSecret = this.googleWorkspaceOAuthClient.clientSecret;
      delete validated.clientSecret;
    }

    const connection: OAuthMcpConnection = {
      ...validated,
      id: existingConnectionId || crypto.randomBytes(16).toString('hex'),
    };

    const resourceMetadata = await this.discoverProtectedResource(connection.url)
      .catch((error) => {
        if (!connection.issuer) throw error;
        return undefined;
      });

    let issuer = connection.issuer;
    if (resourceMetadata) {
      const servers = resourceMetadata.authorization_servers || [];
      if (!servers.length) {
        throw new Error('Protected Resource Metadata does not advertise an Authorization Server.');
      }
      if (issuer && !servers.some((advertisedIssuer) => issuerIdentifiersMatch(advertisedIssuer, issuer!))) {
        throw new Error('The configured issuer is not listed by this MCP server in Protected Resource Metadata.');
      }
      if (!issuer) {
        if (servers.length > 1) {
          throw new Error('This MCP server advertises multiple Authorization Servers. Enter the issuer you want to use.');
        }
        issuer = servers[0];
      }
      // Use the canonical root form expected by Google's authorization-server
      // metadata, even when the resource metadata includes a trailing slash.
      issuer = canonicalizeRootIssuer(issuer);

      const resource = stringValue(resourceMetadata.resource) || connection.url;
      connection.resourceUri = safeUrl(resource, 'Protected Resource identifier').toString();
      const explicitlyRequestedScope = normalizeScope(connection.scope);
      const discoveredScope = resourceMetadata.selectedScope ||
        (resourceMetadata.scopes_supported?.length
          ? resourceMetadata.scopes_supported.join(' ')
          : '');
      connection.scope = normalizeScope(explicitlyRequestedScope || discoveredScope) || undefined;
    } else {
      connection.resourceUri = connection.url;
      connection.scope = normalizeScope(connection.scope) || undefined;
    }

    if (!issuer) {
      throw new Error('OAuth issuer discovery failed. Enter the Authorization Server issuer URL and try again.');
    }
    safeUrl(issuer, 'OAuth issuer');
    connection.issuer = issuer;

    const metadata = await this.getMetadata(issuer);
    const clientId = await this.resolveClientId(connection, metadata);
    connection.clientId = clientId;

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
      ...(clientSecret ? { clientSecret } : {}),
      requireResponseIssuer: metadata.authorization_response_iss_parameter_supported === true,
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
    authorizationUrl.searchParams.set('resource', connection.resourceUri || connection.url);
    if (clientSecret || isWorkspaceConnection) authorizationUrl.searchParams.set('access_type', 'offline');
    if (isWorkspaceConnection) {
      // Google may omit refresh_token after a prior grant to this OAuth client.
      // Explicit consent ensures each Workspace service authorization and
      // reauthorization can receive a refresh token for offline operation.
      authorizationUrl.searchParams.set('prompt', 'consent');
    }
    const { clientSecret: _clientSecret, ...safeConnection } = connection;
    return { authorizationUrl: authorizationUrl.toString(), connection: safeConnection };
  }

  async createReauthorizationUrl(
    sessionId: string,
    connectionId: string
  ): Promise<{ authorizationUrl: string; connection: Omit<OAuthMcpConnection, 'clientSecret'> }> {
    this.requireSession(sessionId);
    const existing = this.connections.get(connectionId);
    if (!existing) {
      throw new Error('The saved OAuth MCP connection no longer exists. Refresh the MCP list and try again.');
    }
    return this.createAuthorizationUrl(sessionId, {
      name: existing.name,
      url: existing.url,
      transport: existing.transport,
      issuer: existing.issuer,
      scope: existing.scope,
      clientId: existing.clientId,
      clientSecret: existing.clientSecret,
    }, existing.id);
  }

  validateAuthorizationResponse(sessionId: string, state: string, responseIssuer?: string): void {
    this.takePendingAuthorization(sessionId, state, responseIssuer);
  }

  async completeAuthorization(
    sessionId: string,
    code: string,
    state: string,
    responseIssuer?: string
  ): Promise<Omit<OAuthMcpConnection, 'clientSecret'>> {
    const session = this.requireSession(sessionId);
    const pending = this.takePendingAuthorization(sessionId, state, responseIssuer);

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: pending.clientId,
      code,
      redirect_uri: pending.redirectUri,
      code_verifier: pending.codeVerifier,
      resource: pending.connection.resourceUri || pending.connection.url,
    });
    if (pending.clientSecret) body.set('client_secret', pending.clientSecret);
    const payload = await this.postToken(pending.tokenEndpoint, body);
    // Google does not always return a new refresh_token on repeat authorization.
    // Preserve the previously stored token instead of replacing it with undefined.
    const previousRefreshToken = this.tokens.get(pending.connection.id)?.refreshToken;
    this.tokens.set(
      pending.connection.id,
      this.parseTokenSet(payload, pending.connection.scope || '', previousRefreshToken)
    );
    this.connections.set(pending.connection.id, pending.connection);
    session.lastActivityAt = Date.now();
    await this.persistRegistry();
    const { clientSecret: _clientSecret, ...safeConnection } = pending.connection;
    return safeConnection;
  }

  private takePendingAuthorization(
    sessionId: string,
    state: string,
    responseIssuer?: string
  ): PendingAuthorization {
    const session = this.requireSession(sessionId);
    const pending = session.pending.get(state);
    if (!pending) {
      throw new Error('The OAuth state is missing, expired, or does not match this browser session.');
    }
    session.pending.delete(state);
    if (responseIssuer && responseIssuer !== pending.issuer) {
      throw new Error('The Authorization Server issuer in the callback does not match the server used to start authorization.');
    }
    if (pending.requireResponseIssuer && !responseIssuer) {
      throw new Error('The Authorization Server metadata requires an issuer parameter, but the callback omitted it.');
    }
    return pending;
  }

  async getAccessToken(sessionId: string, connectionId: string): Promise<string> {
    const session = this.requireSession(sessionId);
    const accessToken = await this.resolveAccessToken(connectionId);
    session.lastActivityAt = Date.now();
    return accessToken;
  }

  /**
   * Server-side integrations such as Sentinel may use an already-authorized,
   * encrypted MCP connection without impersonating a browser session.
   * This method is deliberately internal and is not exposed by an HTTP route.
   */
  async getSystemAccessToken(connectionName: string): Promise<{
    connection: Omit<OAuthMcpConnection, 'clientSecret'>;
    accessToken: string;
  }> {
    const requestedName = connectionName.trim().toLowerCase();
    if (!requestedName) throw new Error('An OAuth MCP connection name is required.');
    const connection = [...this.connections.values()].find(
      (candidate) => candidate.name.trim().toLowerCase() === requestedName
    );
    if (!connection) throw new Error(`The OAuth MCP connection "${connectionName}" is not configured.`);
    const accessToken = await this.resolveAccessToken(connection.id);
    const { clientSecret: _clientSecret, ...safeConnection } = connection;
    return { connection: safeConnection, accessToken };
  }

  private async resolveAccessToken(connectionId: string): Promise<string> {
    const connection = this.connections.get(connectionId);
    const current = this.tokens.get(connectionId);
    if (!connection || !current) {
      throw new Error('This shared MCP connection has not been authorized yet.');
    }
    if (current.expiresAt > Date.now() + TOKEN_EXPIRY_SKEW_MS) return current.accessToken;
    if (!current.refreshToken) {
      throw new Error('The access token expired and this provider did not issue a refresh token. Reconnect the MCP server.');
    }

    const existing = this.refreshOperations.get(connectionId);
    if (existing) return existing;
    const operation = this.refreshAccessToken(connection, current);
    this.refreshOperations.set(connectionId, operation);
    try {
      return await operation;
    } finally {
      this.refreshOperations.delete(connectionId);
    }
  }

  async removeConnection(sessionId: string, connectionId: string): Promise<void> {
    this.requireSession(sessionId);
    this.connections.delete(connectionId);
    this.tokens.delete(connectionId);
    this.refreshOperations.delete(connectionId);
    await this.persistRegistry();
  }

  logout(sessionId: string): void {
    this.sessions.delete(sessionId);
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

  private async discoverProtectedResource(resourceUrl: string): Promise<ProtectedResourceMetadata & { selectedScope?: string }> {
    const resource = new URL(resourceUrl);
    let challenge = '';
    try {
      const initial = await fetch(resource, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
      });
      challenge = initial.headers.get('www-authenticate') || '';
    } catch {
      // Well-known URI discovery below can still succeed when an endpoint rejects GET.
    }

    const metadataLocation = authParameter(challenge, 'resource_metadata');
    const candidates: string[] = [];
    if (metadataLocation) {
      try {
        candidates.push(safeUrl(new URL(metadataLocation, resource).toString(), 'Protected-resource metadata URL').toString());
      } catch {
        // Ignore unsafe metadata URLs supplied by an MCP endpoint.
      }
    }

    const resourcePath = resource.pathname === '/' ? '' : resource.pathname;
    if (!metadataLocation) {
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
    }

    for (const candidate of [...new Set(candidates)]) {
      try {
        const response = await fetch(candidate, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) continue;
        const metadata = await response.json() as ProtectedResourceMetadata;
        if (!Array.isArray(metadata.authorization_servers) ||
            !metadata.authorization_servers.every((entry) => typeof entry === 'string')) {
          continue;
        }
        const issuers = metadata.authorization_servers;
        for (const value of issuers) safeUrl(value, 'Discovered OAuth issuer');
        const declaredResource = stringValue(metadata.resource);
        if (declaredResource) {
          const canonicalResource = safeUrl(declaredResource, 'Protected Resource identifier').toString();
          if (canonicalResource !== resourceUrl) {
            throw new Error('Protected Resource Metadata resource does not exactly match the configured MCP server URL.');
          }
        }
        const supportedScopes = Array.isArray(metadata.scopes_supported)
          ? metadata.scopes_supported.filter((scope) => typeof scope === 'string' && scope.trim())
          : [];
        const challengeScope = authParameter(challenge, 'scope');
        return {
          resource: metadata.resource,
          authorization_servers: issuers,
          scopes_supported: supportedScopes,
          selectedScope: challengeScope || supportedScopes.join(' '),
        };
      } catch {
        // Continue to the next standards-compliant metadata location.
      }
    }
    throw new Error('Protected Resource Metadata discovery failed. Enter a supported Authorization Server issuer and retry.');
  }

  private async getMetadata(issuer: string): Promise<AuthorizationServerMetadata> {
    const cached = this.metadata.get(issuer);
    if (cached) return cached;

    const issuerUrl = safeUrl(issuer, 'OAuth issuer');
    const issuerPath = issuerUrl.pathname === '/' ? '' : issuerUrl.pathname.replace(/\/$/, '');
    const candidates = [
      new URL('/.well-known/oauth-authorization-server' + issuerPath, issuerUrl.origin).toString(),
      new URL('/.well-known/openid-configuration' + issuerPath, issuerUrl.origin).toString(),
      new URL((issuerPath || '') + '/.well-known/openid-configuration', issuerUrl.origin).toString(),
    ];

    let payload: Record<string, unknown> | undefined;
    for (const candidate of [...new Set(candidates)]) {
      try {
        const response = await fetch(candidate, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) continue;
        payload = await response.json() as Record<string, unknown>;
        break;
      } catch {
        // Continue to the next RFC 8414 or OpenID Connect Discovery URL.
      }
    }

    if (!payload) throw new Error('Unable to retrieve OAuth or OpenID Connect Authorization Server metadata.');
    if (payload.issuer !== issuer) {
      throw new Error('Authorization Server metadata does not declare the exact configured issuer identifier.');
    }
    if (
      typeof payload.authorization_endpoint !== 'string' ||
      typeof payload.token_endpoint !== 'string'
    ) {
      throw new Error('Authorization Server metadata is missing required authorization or token endpoints.');
    }
    const challengeMethods = Array.isArray(payload.code_challenge_methods_supported)
      ? payload.code_challenge_methods_supported.filter((method) => typeof method === 'string')
      : [];
    if (!challengeMethods.includes('S256')) {
      throw new Error('Authorization Server metadata does not advertise PKCE S256 support. Jarvis will not start an OAuth flow without advertised PKCE support.');
    }

    const metadata: AuthorizationServerMetadata = {
      issuer,
      authorization_endpoint: absoluteHttpsEndpoint(payload.authorization_endpoint, 'authorization_endpoint'),
      token_endpoint: absoluteHttpsEndpoint(payload.token_endpoint, 'token_endpoint'),
      registration_endpoint: payload.registration_endpoint
        ? absoluteHttpsEndpoint(payload.registration_endpoint, 'registration_endpoint')
        : undefined,
      client_id_metadata_document_supported: payload.client_id_metadata_document_supported === true,
      authorization_response_iss_parameter_supported: payload.authorization_response_iss_parameter_supported === true,
      code_challenge_methods_supported: challengeMethods,
    };
    this.metadata.set(issuer, metadata);
    return metadata;
  }

  private async resolveClientId(
    connection: OAuthMcpConnection,
    metadata: AuthorizationServerMetadata
  ): Promise<string> {
    if (connection.clientId) return connection.clientId;

    if (
      this.publicUrl.protocol === 'https:' &&
      metadata.client_id_metadata_document_supported === true
    ) {
      return this.getClientMetadataUrl();
    }

    const registered = await this.ensureClient(connection, metadata);
    return registered.clientId;
  }

  private async ensureClient(
    connection: OAuthMcpConnection,
    metadata: AuthorizationServerMetadata
  ): Promise<RegisteredClient> {
    const cacheKey = [metadata.issuer, this.redirectUri, connection.scope || ''].join('|');
    const cached = this.clients.get(cacheKey);
    if (cached) return cached;
    if (!metadata.registration_endpoint) {
      throw new Error('This Authorization Server supports neither Client ID Metadata Documents for this deployment nor Dynamic Client Registration. Enter a pre-registered public Client ID.');
    }

    const applicationType = this.publicUrl.hostname === 'localhost' ||
      this.publicUrl.hostname === '127.0.0.1'
      ? 'native'
      : 'web';
    const registrationRequest = {
      client_name: 'Jarvis Command',
      redirect_uris: [this.redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      application_type: applicationType,
      ...(connection.scope ? { scope: connection.scope } : {}),
    };

    const response = await fetch(metadata.registration_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(registrationRequest),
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
        resource: connection.resourceUri || connection.url,
      });
      if (connection.scope) body.set('scope', connection.scope);
      const clientSecret = isGoogleWorkspaceServiceUrl(connection.url)
        ? this.googleWorkspaceOAuthClient?.clientSecret
        : connection.clientSecret;
      if (isGoogleWorkspaceServiceUrl(connection.url) && !clientSecret) {
        throw new Error('The saved Google Workspace OAuth client is not configured. Reconnect the service after saving its Client ID and Secret.');
      }
      if (clientSecret) body.set('client_secret', clientSecret);
      const payload = await this.postToken(metadata.token_endpoint, body);
      const next = this.parseTokenSet(payload, connection.scope || '', current.refreshToken);
      this.tokens.set(connection.id, next);
      await this.persistRegistry();
      return next.accessToken;
    } catch (error) {
      throw new Error('The OAuth credentials for ' + connection.name + ' could not be refreshed. Reauthorize it if the provider revoked the grant. ' +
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

  private async persistRegistry(): Promise<void> {
    if (!this.persistRegistryEnabled || !this.encryptionKey) {
      return;
    }
    this.persistenceQueue = this.persistenceQueue.catch(() => undefined).then(async () => {
      const snapshot = JSON.stringify({
        connections: [...this.connections.values()],
        tokens: Object.fromEntries(this.tokens.entries()),
        remoteServers: [...this.remoteServers.values()],
        ...(this.googleWorkspaceOAuthClient ? { googleWorkspaceOAuthClient: this.googleWorkspaceOAuthClient } : {}),
      });
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', this.encryptionKey!, iv);
      const ciphertext = Buffer.concat([cipher.update(snapshot, 'utf8'), cipher.final()]);
      const envelope = JSON.stringify({
        version: 1,
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        ciphertext: ciphertext.toString('base64'),
      }, null, 2);
      const directory = path.dirname(this.registryFile);
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const temporary = this.registryFile + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
      await fs.writeFile(temporary, envelope, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await fs.chmod(temporary, 0o600);
      await fs.rename(temporary, this.registryFile);
      await fs.chmod(this.registryFile, 0o600);
      await fs.chmod(directory, 0o700);
    });
    await this.persistenceQueue;
  }

  private async persistClients(): Promise<void> {
    await fs.mkdir(path.dirname(this.dataFile), { recursive: true });
    const values = Object.fromEntries(this.clients.entries());
    await fs.writeFile(this.dataFile, JSON.stringify(values, null, 2), { encoding: 'utf8', mode: 0o600 });
    await fs.chmod(this.dataFile, 0o600);
  }
}
