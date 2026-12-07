import type { Application, NextFunction, Request, Response } from 'express';
import { CCTV_CAMERAS, isAllowedCctvEntity } from '../src/config/cctv.ts';

const DEFAULT_MAX_CONCURRENT_STREAMS = 10;
const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;
export const CCTV_SNAPSHOT_TIMEOUT_MS = 30_000;
export const CCTV_STREAM_STARTUP_TIMEOUT_MS = 15_000;
const STREAM_CONTENT_TYPE = 'multipart/x-mixed-replace';

interface HaConfig {
  baseUrl: string;
  token: string;
}

type HaStatus = 'not_configured' | 'connected' | 'unauthorized' | 'unavailable';

export function resolveCctvMaxConcurrentStreams(raw: string | undefined = process.env.CCTV_MAX_CONCURRENT_STREAMS): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_MAX_CONCURRENT_STREAMS;
  const value = Number(raw);
  if (!Number.isFinite(value)) return DEFAULT_MAX_CONCURRENT_STREAMS;
  return Math.min(10, Math.max(1, Math.floor(value)));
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
  const apiController = new AbortController();
  const apiTimeout = setTimeout(() => apiController.abort(), 5000);
  try {
    const apiResponse = await fetchImpl(haUrl(config, '/api/'), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + config.token, Accept: 'application/json' },
      signal: apiController.signal,
    });
    if (apiResponse.status === 401 || apiResponse.status === 403) return 'unauthorized';
    if (!apiResponse.ok) return 'unavailable';
  } catch {
    return 'unavailable';
  } finally {
    clearTimeout(apiTimeout);
  }

  // /api/ success alone is not enough: verify the camera proxy accepts the same
  // Bearer token. Cancel immediately after response headers; no frames are relayed.
  const streamController = new AbortController();
  const streamTimeout = setTimeout(() => streamController.abort(), 5000);
  try {
    const streamResponse = await fetchImpl(
      haUrl(config, '/api/camera_proxy_stream/' + encodeURIComponent(CCTV_CAMERAS[0].entityId)),
      {
        method: 'GET',
        headers: {
          Authorization: 'Bearer ' + config.token,
          Accept: STREAM_CONTENT_TYPE,
        },
        signal: streamController.signal,
      }
    );
    if (streamResponse.status === 401 || streamResponse.status === 403) return 'unauthorized';
    const contentType = streamResponse.headers.get('content-type') || '';
    if (!streamResponse.ok || !streamResponse.body ||
        !contentType.toLowerCase().startsWith(STREAM_CONTENT_TYPE)) {
      return 'unavailable';
    }
    try { await streamResponse.body.cancel(); } catch { /* the probe is already closing */ }
    return 'connected';
  } catch {
    return 'unavailable';
  } finally {
    streamController.abort();
    clearTimeout(streamTimeout);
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

export interface CctvDeps {
  isAuthenticated: (req: Request) => boolean;
  fetchImpl?: typeof fetch;
  maxConcurrentStreams?: number;
  log?: (message: string) => void;
}

export function registerCctvRoutes(app: Application, deps: CctvDeps): void {
  const fetchImpl = deps.fetchImpl || fetch;
  const maxConcurrentStreams = deps.maxConcurrentStreams === undefined
    ? resolveCctvMaxConcurrentStreams()
    : Math.min(10, Math.max(1, Math.floor(deps.maxConcurrentStreams)));
  const log = deps.log || (() => undefined);
  let activeStreams = 0;
  const gate = requireAuthenticated(deps.isAuthenticated);

  app.get('/api/cctv/cameras', gate, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      cameras: CCTV_CAMERAS,
      configured: readHaConfig() !== null,
      maxConcurrentStreams,
    });
  });

  app.get('/api/cctv/status', gate, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = readHaConfig();
    const haStatus: HaStatus = config ? await verifyHaBearer(fetchImpl, config) : 'not_configured';
    res.json({
      configured: config !== null,
      haStatus,
      activeStreams,
      maxConcurrentStreams,
    });
  });

  app.get('/api/cctv/cameras/:entityId/snapshot', gate, async (req, res) => {
    const entityId = String(req.params.entityId || '');
    if (!isAllowedCctvEntity(entityId)) {
      res.status(404).json({ error: 'Unknown or disallowed camera.' });
      return;
    }
    const config = readHaConfig();
    if (!config) {
      res.status(503).json({ error: 'Home Assistant is not configured.', unavailable: true });
      return;
    }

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
    if (!isAllowedCctvEntity(entityId)) {
      res.status(404).json({ error: 'Unknown or disallowed camera.' });
      return;
    }
    const config = readHaConfig();
    if (!config) {
      res.status(503).json({ error: 'Home Assistant is not configured.', unavailable: true });
      return;
    }
    if (activeStreams >= maxConcurrentStreams) {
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
    log('[cctv] stream opened: ' + entityId + ' (' + activeStreams + '/' + maxConcurrentStreams + ')');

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
      log('[cctv] stream closed: ' + entityId + ' after ' + (Date.now() - startedAt) + 'ms (' + activeStreams + '/' + maxConcurrentStreams + ')');
    }
  });
}
