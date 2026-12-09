import { randomUUID } from 'node:crypto';
import type { Application, NextFunction, Request, Response } from 'express';
import { buildCctvCameraInventory, type CctvCamera } from '../src/config/cctv.ts';

const DEFAULT_MAX_CONCURRENT_STREAMS = 16;
const MAX_CONCURRENT_STREAMS = 16;
const CCTV_INVENTORY_CACHE_MS = 15_000;
const CCTV_INVENTORY_TIMEOUT_MS = 10_000;
const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;
const MAX_HLS_PLAYLIST_BYTES = 512 * 1024;
const MAX_HLS_RESOURCES_PER_SESSION = 1_000;
export const CCTV_HLS_SESSION_TTL_MS = 30_000;
export const CCTV_SNAPSHOT_TIMEOUT_MS = 30_000;
export const CCTV_STREAM_STARTUP_TIMEOUT_MS = 15_000;
const STREAM_CONTENT_TYPE = 'multipart/x-mixed-replace';
const HLS_CONTENT_TYPE = 'application/vnd.apple.mpegurl';

interface HaConfig {
  baseUrl: string;
  token: string;
}

interface CctvHlsSession {
  id: string;
  entityId: string;
  origin: string;
  masterPlaylistUrl: string;
  createdAt: number;
  lastAccessedAt: number;
  resources: Map<string, string>;
  resourceIds: Map<string, string>;
}

type HaStatus = 'not_configured' | 'connected' | 'unauthorized' | 'unavailable';

export function resolveCctvMaxConcurrentStreams(raw: string | undefined = process.env.CCTV_MAX_CONCURRENT_STREAMS): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_MAX_CONCURRENT_STREAMS;
  const value = Number(raw);
  if (!Number.isFinite(value)) return DEFAULT_MAX_CONCURRENT_STREAMS;
  return Math.min(MAX_CONCURRENT_STREAMS, Math.max(1, Math.floor(value)));
}

export function resolveCctvEffectiveStreamLimit(cameraCount: number, capacity = resolveCctvMaxConcurrentStreams()): number {
  const availableCameras = Number.isFinite(cameraCount) ? Math.max(0, Math.floor(cameraCount)) : 0;
  const safeCapacity = Number.isFinite(capacity) ? Math.max(0, Math.floor(capacity)) : DEFAULT_MAX_CONCURRENT_STREAMS;
  return Math.min(availableCameras, safeCapacity);
}

function readHaConfig(): HaConfig | null {
  const rawUrl = process.env.HOME_ASSISTANT_URL?.trim();
  const token = process.env.HOME_ASSISTANT_TOKEN?.trim();
  if (!rawUrl || !token) return null;

  try {
    const parsed = new URL(rawUrl);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        parsed.username || parsed.password || parsed.search || parsed.hash ||
        (parsed.pathname !== '/' && parsed.pathname !== '')) {
      return null;
    }
    return { baseUrl: parsed.origin, token };
  } catch {
    return null;
  }
}

function haUrl(config: HaConfig, path: string): string {
  return new URL(path, config.baseUrl + '/').toString();
}

function createAbortError(): Error {
  const error = new Error('The camera stream was cancelled.');
  error.name = 'AbortError';
  return error;
}

function requireAuthenticated(isAuthenticated: (req: Request) => boolean) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!isAuthenticated(req)) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    next();
  };
}

function waitForDrain(res: Response, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      res.off('drain', onDrain);
      res.off('close', onClose);
      res.off('error', onError);
      signal.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve();
    };
    const onDrain = () => finish();
    const onClose = () => finish(createAbortError());
    const onError = (error: Error) => finish(error);
    const onAbort = () => finish(createAbortError());

    res.once('drain', onDrain);
    res.once('close', onClose);
    res.once('error', onError);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted || res.destroyed) onAbort();
  });
}

async function pipeBody(body: ReadableStream<Uint8Array>, res: Response, signal: AbortSignal): Promise<void> {
  const reader = body.getReader();
  let completed = false;
  try {
    while (!signal.aborted && !res.destroyed) {
      const item = await reader.read();
      if (item.done) {
        completed = true;
        break;
      }
      if (!item.value || item.value.byteLength === 0) continue;
      if (!res.write(Buffer.from(item.value))) await waitForDrain(res, signal);
    }
    if (signal.aborted || res.destroyed) throw createAbortError();
  } finally {
    if (!completed) {
      try { await reader.cancel(); } catch { /* upstream may already be aborted */ }
    }
    reader.releaseLock();
  }
}

async function verifyHaBearer(fetchImpl: typeof fetch, config: HaConfig): Promise<HaStatus> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetchImpl(haUrl(config, '/api/'), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + config.token, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403) return 'unauthorized';
    return response.ok ? 'connected' : 'unavailable';
  } catch {
    return 'unavailable';
  } finally {
    clearTimeout(timeout);
  }
}

async function readSnapshot(
  fetchImpl: typeof fetch,
  config: HaConfig,
  entityId: string,
  signal: AbortSignal
): Promise<{ body: Buffer; contentType: string } | null> {
  const response = await fetchImpl(haUrl(config, '/api/camera_proxy/' + encodeURIComponent(entityId)), {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + config.token, Accept: 'image/*' },
    signal,
  });
  if (!response.ok || !response.body) return null;

  const contentType = response.headers.get('content-type') || 'image/jpeg';
  if (!contentType.toLowerCase().startsWith('image/')) {
    try { await response.body.cancel(); } catch { /* ignore */ }
    return null;
  }

  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > MAX_SNAPSHOT_BYTES) {
    try { await response.body.cancel(); } catch { /* ignore */ }
    throw new Error('Snapshot exceeds the 2 MiB size limit.');
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      if (!item.value) continue;
      total += item.value.byteLength;
      if (total > MAX_SNAPSHOT_BYTES) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new Error('Snapshot exceeds the 2 MiB size limit.');
      }
      chunks.push(Buffer.from(item.value));
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) return null;
  return { body: Buffer.concat(chunks, total), contentType };
}

function requestHaHlsUrl(
  config: HaConfig,
  entityId: string,
  createWebSocket: (url: string) => WebSocket
): Promise<string> {
  const socketUrl = new URL('/api/websocket', config.baseUrl);
  socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:';

  return new Promise((resolve, reject) => {
    let settled = false;
    let streamCommandSent = false;
    const commandId = 1;
    const socket = createWebSocket(socketUrl.toString());
    let timeout: ReturnType<typeof setTimeout>;

    function finish(error?: Error, playlistUrl?: string): void {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      socket.removeEventListener('message', onMessage);
      socket.removeEventListener('error', onError);
      socket.removeEventListener('close', onClose);
      try { socket.close(); } catch { /* socket may already be closed */ }
      if (error) reject(error);
      else if (playlistUrl) resolve(playlistUrl);
      else reject(new Error('Home Assistant returned no HLS playlist URL.'));
    }

    function onError(): void {
      finish(new Error('Could not connect to the Home Assistant WebSocket API.'));
    }

    function onClose(): void {
      if (!settled) finish(new Error('Home Assistant closed the WebSocket before returning an HLS URL.'));
    }

    function onMessage(event: MessageEvent): void {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        finish(new Error('Home Assistant returned an invalid WebSocket message.'));
        return;
      }

      if (message.type === 'auth_required') {
        socket.send(JSON.stringify({ type: 'auth', access_token: config.token }));
        return;
      }
      if (message.type === 'auth_invalid') {
        finish(new Error('Home Assistant rejected the configured access token.'));
        return;
      }
      if (message.type === 'auth_ok') {
        if (streamCommandSent) return;
        streamCommandSent = true;
        socket.send(JSON.stringify({
          id: commandId,
          type: 'camera/stream',
          entity_id: entityId,
          format: 'hls',
        }));
        return;
      }
      if (message.type !== 'result' || message.id !== commandId) return;

      if (message.success !== true) {
        const error = message.error as { message?: string } | undefined;
        finish(new Error(error?.message || 'Home Assistant could not start the camera HLS stream.'));
        return;
      }

      const result = message.result as { url?: unknown } | undefined;
      if (typeof result?.url !== 'string' || !result.url) {
        finish(new Error('Home Assistant returned an invalid HLS playlist URL.'));
        return;
      }

      try {
        const playlist = new URL(result.url, config.baseUrl);
        const base = new URL(config.baseUrl);
        if (playlist.origin !== base.origin ||
            !playlist.pathname.startsWith('/api/hls/') ||
            !playlist.pathname.endsWith('/master_playlist.m3u8')) {
          throw new Error('Home Assistant returned an unexpected HLS playlist URL.');
        }
        finish(undefined, playlist.toString());
      } catch (error) {
        finish(error instanceof Error ? error : new Error('Invalid HLS playlist URL.'));
      }
    }

    timeout = setTimeout(() => finish(new Error('Timed out starting Home Assistant HLS stream.')), CCTV_STREAM_STARTUP_TIMEOUT_MS);
    socket.addEventListener('message', onMessage);
    socket.addEventListener('error', onError);
    socket.addEventListener('close', onClose);
  });
}

function pruneHlsSessions(sessions: Map<string, CctvHlsSession>): void {
  const cutoff = Date.now() - CCTV_HLS_SESSION_TTL_MS;
  for (const [id, session] of sessions) {
    if (session.lastAccessedAt < cutoff) sessions.delete(id);
  }
}

function proxyHlsResourceUrl(session: CctvHlsSession, upstreamUrl: string): string {
  const target = new URL(upstreamUrl);
  if (target.origin !== session.origin || !target.pathname.startsWith('/api/hls/')) {
    throw new Error('Home Assistant HLS playlist referenced a resource outside its own HLS endpoint.');
  }

  const normalizedUrl = target.toString();
  let resourceId = session.resourceIds.get(normalizedUrl);
  if (!resourceId) {
    resourceId = randomUUID().replace(/-/g, '');
    session.resourceIds.set(normalizedUrl, resourceId);
    session.resources.set(resourceId, normalizedUrl);
    while (session.resources.size > MAX_HLS_RESOURCES_PER_SESSION) {
      const oldest = session.resources.keys().next().value as string | undefined;
      if (!oldest) break;
      const oldestUrl = session.resources.get(oldest);
      session.resources.delete(oldest);
      if (oldestUrl) session.resourceIds.delete(oldestUrl);
    }
  }
  return '/api/cctv/hls/' + session.id + '/' + resourceId;
}

function rewriteHlsPlaylist(body: string, baseUrl: string, session: CctvHlsSession): string {
  return body.split(/\r?\n/).map(line => {
    if (!line) return line;

    const rewriteUri = (uri: string) => proxyHlsResourceUrl(session, new URL(uri, baseUrl).toString());
    if (line.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => 'URI="' + rewriteUri(uri) + '"');
    }
    return rewriteUri(line.trim());
  }).join('\n');
}

export interface CctvDeps {
  isAuthenticated: (req: Request) => boolean;
  fetchImpl?: typeof fetch;
  maxConcurrentStreams?: number;
  inventoryCacheMs?: number;
  log?: (message: string) => void;
  createWebSocket?: (url: string) => WebSocket;
}

export function registerCctvRoutes(app: Application, deps: CctvDeps): void {
  const fetchImpl = deps.fetchImpl || fetch;
  const createWebSocket = deps.createWebSocket || ((url: string) => new WebSocket(url));
  const maxStreamCapacity = deps.maxConcurrentStreams === undefined
    ? resolveCctvMaxConcurrentStreams()
    : Math.min(MAX_CONCURRENT_STREAMS, Math.max(1, Math.floor(deps.maxConcurrentStreams)));
  const inventoryCacheMs = Number.isFinite(deps.inventoryCacheMs)
    ? Math.max(0, Math.floor(deps.inventoryCacheMs as number))
    : CCTV_INVENTORY_CACHE_MS;
  const log = deps.log || (() => undefined);
  let activeStreams = 0;
  const hlsSessions = new Map<string, CctvHlsSession>();
  const gate = requireAuthenticated(deps.isAuthenticated);
  let inventoryCache: { baseUrl: string; expiresAt: number; cameras: CctvCamera[] } | null = null;
  let inventoryRequest: Promise<CctvCamera[]> | null = null;
  let inventoryRequestBaseUrl = '';

  const getCachedCameraInventory = (config: HaConfig): CctvCamera[] =>
    inventoryCache?.baseUrl === config.baseUrl ? inventoryCache.cameras : [];

  const getCameraInventory = async (config: HaConfig): Promise<CctvCamera[]> => {
    if (inventoryCache && inventoryCache.baseUrl === config.baseUrl && inventoryCache.expiresAt > Date.now()) return inventoryCache.cameras;
    if (inventoryRequest && inventoryRequestBaseUrl === config.baseUrl) return inventoryRequest;
    const request = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), CCTV_INVENTORY_TIMEOUT_MS);
      try {
        const response = await fetchImpl(haUrl(config, '/api/states'), {
          method: 'GET',
          headers: { Authorization: 'Bearer ' + config.token, Accept: 'application/json' },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Home Assistant returned HTTP ' + response.status + ' while loading camera entities.');
        const cameras = buildCctvCameraInventory(await response.json() as unknown);
        inventoryCache = { baseUrl: config.baseUrl, expiresAt: Date.now() + inventoryCacheMs, cameras };
        return cameras;
      } finally {
        clearTimeout(timeout);
      }
    })();
    inventoryRequest = request;
    inventoryRequestBaseUrl = config.baseUrl;
    try {
      return await request;
    } finally {
      if (inventoryRequest === request) {
        inventoryRequest = null;
        inventoryRequestBaseUrl = '';
      }
    }
  };

  const getKnownCameraInventory = async (entityId: string, config: HaConfig, res: Response): Promise<CctvCamera[] | null> => {
    let cameras: CctvCamera[];
    try {
      cameras = await getCameraInventory(config);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Home Assistant inventory error.';
      log('[cctv] camera inventory lookup failed (' + message + ')');
      res.status(502).json({ error: 'Unable to discover camera entities from Home Assistant.', unavailable: true });
      return null;
    }
    if (cameras.some(camera => camera.entityId === entityId)) return cameras;
    res.status(404).json({ error: 'Unknown or unavailable Home Assistant camera entity.' });
    return null;
  };

  app.get('/api/cctv/cameras', gate, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = readHaConfig();
    if (!config) {
      res.json({
        cameras: [],
        configured: false,
        cameraCount: 0,
        maxConcurrentStreams: 0,
        maxStreamCapacity,
      });
      return;
    }
    try {
      const cameras = await getCameraInventory(config);
      res.json({
        cameras,
        configured: true,
        cameraCount: cameras.length,
        maxConcurrentStreams: resolveCctvEffectiveStreamLimit(cameras.length, maxStreamCapacity),
        maxStreamCapacity,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Home Assistant inventory error.';
      const cameraCount = getCachedCameraInventory(config).length;
      log('[cctv] camera inventory request failed (' + message + ')');
      res.status(502).json({
        error: 'Unable to discover camera entities from Home Assistant.',
        unavailable: true,
        configured: true,
        cameras: [],
        cameraCount,
        maxConcurrentStreams: resolveCctvEffectiveStreamLimit(cameraCount, maxStreamCapacity),
        maxStreamCapacity,
      });
    }
  });

  app.get('/api/cctv/status', gate, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = readHaConfig();
    let inventoryAvailable = false;
    const haStatusPromise: Promise<HaStatus> = config ? verifyHaBearer(fetchImpl, config) : Promise.resolve('not_configured');
    const inventoryPromise: Promise<CctvCamera[]> = config
      ? getCameraInventory(config).then(result => {
          inventoryAvailable = true;
          return result;
        }).catch(error => {
          const message = error instanceof Error ? error.message : 'Unknown Home Assistant inventory error.';
          log('[cctv] camera inventory status lookup failed (' + message + ')');
          return getCachedCameraInventory(config);
        })
      : Promise.resolve([]);
    const [haStatus, cameras] = await Promise.all([haStatusPromise, inventoryPromise]);
    pruneHlsSessions(hlsSessions);
    res.json({
      configured: config !== null,
      haStatus,
      inventoryAvailable,
      cameraCount: cameras.length,
      activeStreams: activeStreams + hlsSessions.size,
      maxConcurrentStreams: resolveCctvEffectiveStreamLimit(cameras.length, maxStreamCapacity),
      maxStreamCapacity,
    });
  });

  app.post('/api/cctv/cameras/:entityId/hls', gate, async (req, res) => {
    const entityId = String(req.params.entityId || '');
    const config = readHaConfig();
    if (!config) {
      res.status(503).json({ error: 'Home Assistant is not configured.', unavailable: true });
      return;
    }
    const cameras = await getKnownCameraInventory(entityId, config, res);
    if (!cameras) return;
    const maxConcurrentStreams = resolveCctvEffectiveStreamLimit(cameras.length, maxStreamCapacity);

    pruneHlsSessions(hlsSessions);
    if (activeStreams + hlsSessions.size >= maxConcurrentStreams) {
      res.setHeader('Retry-After', '2');
      res.status(429).json({ error: 'CCTV stream limit reached. Close another camera and retry.', unavailable: true });
      return;
    }

    activeStreams += 1;
    try {
      const masterPlaylistUrl = await requestHaHlsUrl(config, entityId, createWebSocket);
      if (req.aborted || res.destroyed) return;

      const id = randomUUID().replace(/-/g, '');
      const now = Date.now();
      hlsSessions.set(id, {
        id,
        entityId,
        origin: new URL(config.baseUrl).origin,
        masterPlaylistUrl,
        createdAt: now,
        lastAccessedAt: now,
        resources: new Map(),
        resourceIds: new Map(),
      });
      log('[cctv] HLS session opened: ' + entityId + ' (' + hlsSessions.size + '/' + maxConcurrentStreams + ')');
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({
        streamId: id,
        url: '/api/cctv/hls/' + id + '/master',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to start Home Assistant HLS stream.';
      const unauthorized = message.toLowerCase().includes('rejected the configured access token');
      if (!res.destroyed) {
        res.status(502).json({
          error: unauthorized ? message : 'Home Assistant could not start the camera HLS stream: ' + message,
          unavailable: true,
        });
      }
      log('[cctv] HLS session start failed: ' + entityId + ' (' + message + ')');
    } finally {
      activeStreams = Math.max(0, activeStreams - 1);
    }
  });

  app.get('/api/cctv/hls/:sessionId/:resourceId', gate, async (req, res) => {
    const session = hlsSessions.get(String(req.params.sessionId || ''));
    if (!session) {
      res.status(404).json({ error: 'CCTV HLS session expired. Retry the camera.' });
      return;
    }

    const resourceId = String(req.params.resourceId || '');
    let upstreamUrl = resourceId === 'master'
      ? session.masterPlaylistUrl
      : session.resources.get(resourceId);
    if (!upstreamUrl) {
      res.status(404).json({ error: 'Unknown CCTV HLS resource.' });
      return;
    }

    session.lastAccessedAt = Date.now();
    const target = new URL(upstreamUrl);
    for (const [key, rawValue] of Object.entries(req.query)) {
      if (target.searchParams.has(key)) continue;
      const value = Array.isArray(rawValue) ? rawValue[0] : rawValue;
      if (typeof value === 'string') target.searchParams.set(key, value);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    const abortForDisconnect = () => {
      if (!res.writableEnded) controller.abort();
    };
    req.once('aborted', abortForDisconnect);
    res.once('close', abortForDisconnect);

    try {
      const upstream = await fetchImpl(target.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.apple.mpegurl, video/mp4, application/octet-stream',
          ...(req.header('range') ? { Range: req.header('range') as string } : {}),
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        try { await upstream.body?.cancel(); } catch { /* ignore */ }
        if (!res.destroyed) res.status(502).json({ error: 'Home Assistant redirected an HLS resource unexpectedly.' });
        return;
      }
      if (!upstream.ok || !upstream.body) {
        try { await upstream.body?.cancel(); } catch { /* ignore */ }
        const retryAfter = upstream.headers.get('retry-after');
        if (retryAfter) res.setHeader('Retry-After', retryAfter);
        if (upstream.status === 429) {
          log('[cctv] Home Assistant rate-limited HLS resource: ' + session.entityId + ' (HTTP 429)');
        }
        if (!res.destroyed) {
          res.status(upstream.status || 502).json({
            error: upstream.status === 429
              ? 'Home Assistant rate-limited this HLS resource.'
              : 'Home Assistant HLS resource is unavailable.',
          });
        }
        return;
      }

      const contentType = upstream.headers.get('content-type') || '';
      const isPlaylist = contentType.toLowerCase().includes('mpegurl') ||
        new URL(upstreamUrl).pathname.toLowerCase().endsWith('.m3u8');

      res.status(upstream.status);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      if (isPlaylist) {
        const body = await upstream.text();
        if (Buffer.byteLength(body, 'utf8') > MAX_HLS_PLAYLIST_BYTES) {
          res.status(502).json({ error: 'Home Assistant returned an unexpectedly large HLS playlist.' });
          return;
        }
        const rewritten = rewriteHlsPlaylist(body, upstream.url || upstreamUrl, session);
        res.setHeader('Content-Type', contentType || HLS_CONTENT_TYPE);
        res.setHeader('Content-Length', String(Buffer.byteLength(rewritten, 'utf8')));
        res.end(rewritten);
      } else {
        if (contentType) res.setHeader('Content-Type', contentType);
        const contentLength = upstream.headers.get('content-length');
        if (contentLength) res.setHeader('Content-Length', contentLength);
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders();
        await pipeBody(upstream.body, res, controller.signal);
        if (!res.destroyed && !res.writableEnded) res.end();
      }
    } catch (error) {
      if (!res.headersSent && !res.destroyed) {
        res.status(502).json({
          error: controller.signal.aborted
            ? 'Home Assistant HLS resource request timed out.'
            : 'Home Assistant HLS proxy failed.',
          unavailable: true,
        });
      } else if (!res.destroyed && !res.writableEnded) {
        res.end();
      }
      if (error instanceof Error && error.name !== 'AbortError') {
        log('[cctv] HLS resource failed: ' + session.entityId + ' (' + error.name + ')');
      }
    } finally {
      clearTimeout(timeout);
      req.off('aborted', abortForDisconnect);
      res.off('close', abortForDisconnect);
    }
  });

  const closeHlsSession = (id: string): void => {
    const session = hlsSessions.get(id);
    if (!session) return;
    hlsSessions.delete(id);
    log('[cctv] HLS session closed: ' + session.entityId + ' (' + hlsSessions.size + ' sessions remain)');
  };

  // sendBeacon only supports POST, so expose a small close endpoint for pagehide cleanup.
  app.post('/api/cctv/hls/:sessionId/close', gate, (req, res) => {
    closeHlsSession(String(req.params.sessionId || ''));
    res.status(204).end();
  });

  app.delete('/api/cctv/hls/:sessionId', gate, (req, res) => {
    closeHlsSession(String(req.params.sessionId || ''));
    res.status(204).end();
  });

  app.get('/api/cctv/cameras/:entityId/snapshot', gate, async (req, res) => {
    const entityId = String(req.params.entityId || '');
    const config = readHaConfig();
    if (!config) {
      res.status(503).json({ error: 'Home Assistant is not configured.', unavailable: true });
      return;
    }
    if (!(await getKnownCameraInventory(entityId, config, res))) return;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), CCTV_SNAPSHOT_TIMEOUT_MS);
    const abortForDisconnect = () => {
      if (!res.writableEnded) controller.abort();
    };
    req.once('aborted', abortForDisconnect);
    res.once('close', abortForDisconnect);
    try {
      const image = await readSnapshot(fetchImpl, config, entityId, controller.signal);
      if (!image) {
        if (!res.destroyed) res.status(502).json({ error: 'Camera snapshot unavailable.', unavailable: true });
        return;
      }
      if (res.destroyed) return;
      res.status(200);
      res.setHeader('Content-Type', image.contentType);
      res.setHeader('Content-Length', String(image.body.byteLength));
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(image.body);
    } catch (error) {
      if (!res.headersSent && !res.destroyed) {
        const message = error instanceof Error && error.message.includes('2 MiB')
          ? error.message
          : controller.signal.aborted
            ? 'Camera snapshot timed out after 30 seconds waiting for Home Assistant.'
            : 'Camera snapshot request failed. Check Home Assistant connectivity and camera availability.';
        if (controller.signal.aborted) log('[cctv] snapshot timed out: ' + entityId + ' after ' + CCTV_SNAPSHOT_TIMEOUT_MS + 'ms');
        res.status(502).json({ error: message, unavailable: true });
      }
    } finally {
      clearTimeout(timeout);
      req.off('aborted', abortForDisconnect);
      res.off('close', abortForDisconnect);
    }
  });

  app.get('/api/cctv/cameras/:entityId/stream', gate, async (req, res) => {
    const entityId = String(req.params.entityId || '');
    const config = readHaConfig();
    if (!config) {
      res.status(503).json({ error: 'Home Assistant is not configured.', unavailable: true });
      return;
    }
    const cameras = await getKnownCameraInventory(entityId, config, res);
    if (!cameras) return;
    const maxConcurrentStreams = resolveCctvEffectiveStreamLimit(cameras.length, maxStreamCapacity);
    pruneHlsSessions(hlsSessions);
    if (activeStreams + hlsSessions.size >= maxConcurrentStreams) {
      res.setHeader('Retry-After', '2');
      res.status(429).json({ error: 'CCTV stream limit reached. Close another camera and retry.', unavailable: true });
      return;
    }

    activeStreams += 1;
    const controller = new AbortController();
    const abortForDisconnect = () => {
      if (!res.writableEnded) controller.abort();
    };
    req.once('aborted', abortForDisconnect);
    res.once('close', abortForDisconnect);
    const startedAt = Date.now();
    let startupTimedOut = false;
    const startupTimeout = setTimeout(() => {
      startupTimedOut = true;
      controller.abort();
    }, CCTV_STREAM_STARTUP_TIMEOUT_MS);
    log('[cctv] stream opened: ' + entityId + ' (' + (activeStreams + hlsSessions.size) + '/' + maxConcurrentStreams + ')');

    try {
      const upstream = await fetchImpl(haUrl(config, '/api/camera_proxy_stream/' + encodeURIComponent(entityId)), {
        method: 'GET',
        headers: {
          Authorization: 'Bearer ' + config.token,
          Accept: STREAM_CONTENT_TYPE,
        },
        signal: controller.signal,
      });

      clearTimeout(startupTimeout);
      const contentType = upstream.headers.get('content-type') || '';
      if (!upstream.ok || !upstream.body || !contentType.toLowerCase().startsWith(STREAM_CONTENT_TYPE)) {
        try { await upstream.body?.cancel(); } catch { /* ignore */ }
        if (!res.destroyed) {
          const authFailure = upstream.status === 401 || upstream.status === 403;
          res.status(502).json({
            error: authFailure
              ? 'Home Assistant rejected the configured Bearer token for camera streaming.'
              : 'Home Assistant camera stream is unavailable (HTTP ' + upstream.status + ').',
            unavailable: true,
          });
        }
        return;
      }

      res.status(200);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store, no-cache, no-transform');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('X-Accel-Buffering', 'no');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.flushHeaders();

      await pipeBody(upstream.body, res, controller.signal);
      if (!res.destroyed && !res.writableEnded) res.end();
    } catch (error) {
      const clientDisconnected = req.aborted || res.destroyed;
      if (!clientDisconnected && !res.headersSent) {
        res.status(502).json({
          error: startupTimedOut
            ? 'Camera stream timed out after 15 seconds waiting for Home Assistant to start the feed.'
            : 'Camera stream proxy failed. Check Home Assistant connectivity and authentication.',
          unavailable: true,
        });
      } else if (!clientDisconnected && !res.writableEnded) {
        res.end();
      }
      if (!clientDisconnected && startupTimedOut) {
        log('[cctv] stream startup timed out: ' + entityId + ' after ' + CCTV_STREAM_STARTUP_TIMEOUT_MS + 'ms');
      } else if (!clientDisconnected && error instanceof Error && error.name !== 'AbortError') {
        log('[cctv] stream failed: ' + entityId + ' (' + error.name + ')');
      }
    } finally {
      clearTimeout(startupTimeout);
      controller.abort();
      req.off('aborted', abortForDisconnect);
      res.off('close', abortForDisconnect);
      activeStreams = Math.max(0, activeStreams - 1);
      log('[cctv] stream closed: ' + entityId + ' after ' + (Date.now() - startedAt) + 'ms (' + (activeStreams + hlsSessions.size) + '/' + maxConcurrentStreams + ')');
    }
  });
}
