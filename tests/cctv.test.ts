import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { test } from 'node:test';
import { buildCctvCameraInventory, CCTV_CAMERA_OVERRIDES, getCctvCamerasForSite, isValidCctvEntityId } from '../src/config/cctv.ts';
import { CCTV_HLS_SESSION_TTL_MS, CCTV_SNAPSHOT_TIMEOUT_MS, CCTV_STREAM_STARTUP_TIMEOUT_MS, registerCctvRoutes, resolveCctvEffectiveStreamLimit, resolveCctvMaxConcurrentStreams } from '../server/cctv.ts';
import { parsePresentWebUiArgs, PRESENT_WEBUI_JSON_SCHEMA } from '../server/agentOrchestrator.ts';

async function withCctvServer(
  options: {
    maxConcurrentStreams?: number;
    inventoryCacheMs?: number;
    cameraStates?: () => unknown[];
    fetchImpl?: typeof fetch;
    createWebSocket?: (url: string) => WebSocket;
  } = {},
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  const upstreamFetch = options.fetchImpl || fetch;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    if (url.pathname === '/api/states') {
      return new Response(JSON.stringify(options.cameraStates?.() ?? TEST_HA_CAMERA_STATES), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return upstreamFetch(input, init);
  };
  registerCctvRoutes(app, {
    isAuthenticated: req => req.header('x-test-session') === 'approved',
    maxConcurrentStreams: options.maxConcurrentStreams,
    inventoryCacheMs: options.inventoryCacheMs,
    fetchImpl,
    createWebSocket: options.createWebSocket,
  });
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  try {
    await run('http://127.0.0.1:' + address.port);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
}

const authHeaders = { 'x-test-session': 'approved' };
const TEST_HA_CAMERA_STATES = [
  ...CCTV_CAMERA_OVERRIDES.map(camera => ({ entity_id: camera.entityId, state: 'idle', attributes: { friendly_name: camera.name } })),
  { entity_id: 'camera.lot_7_outside_2', state: 'idle', attributes: { friendly_name: 'Lot 7 Outside 2' } },
  { entity_id: 'camera.lot_1_garage_outside', state: 'idle', attributes: { friendly_name: 'lot_1_garage_outside' } },
  { entity_id: 'light.unrelated', state: 'on', attributes: { friendly_name: 'Not a camera' } },
];

test('CCTV inventory discovers Home Assistant camera entities and groups them by friendly name', () => {
  const cameras = buildCctvCameraInventory(TEST_HA_CAMERA_STATES);
  assert.equal(cameras.length, 12);
  assert.equal(getCctvCamerasForSite(cameras, 'lot-1').length, 10);
  assert.equal(getCctvCamerasForSite(cameras, 'lot-7').length, 2);
  assert.equal(getCctvCamerasForSite(cameras, 'other').length, 0);
  assert.equal(cameras.find(camera => camera.entityId === 'camera.lot_7_outside_2')?.name, 'Lot 7 Outside 2');
  assert.equal(cameras.find(camera => camera.entityId === 'camera.lot_1_garage_outside')?.name, 'Lot 1 Garage Outside');
  assert.equal(getCctvCamerasForSite(cameras, 'lot-1').some(camera => camera.entityId === 'camera.lot_1_garage_outside'), true);
  assert.equal(isValidCctvEntityId('camera.lot_1_garage_outside'), true);
  assert.equal(isValidCctvEntityId('light.unrelated'), false);
  assert.equal(isValidCctvEntityId('camera.bad/entity'), false);
});

test('CCTV stairs and balcony labels match the observed physical camera feeds', () => {
  const stairs = CCTV_CAMERA_OVERRIDES.find(camera =>
    camera.entityId === 'camera.xmeye_192_168_0_75_lot_1_balcony'
  );
  const balcony = CCTV_CAMERA_OVERRIDES.find(camera =>
    camera.entityId === 'camera.xmeye_192_168_0_75_lot_1_stairs'
  );

  assert.equal(stairs?.name, 'Lot 1 Stairs');
  assert.equal(balcony?.name, 'Lot 1 Balcony');
});

test('CCTV slow-camera timeouts allow delayed Wi-Fi camera responses and bound stream startup', () => {
  assert.equal(CCTV_SNAPSHOT_TIMEOUT_MS, 30_000);
  assert.equal(CCTV_STREAM_STARTUP_TIMEOUT_MS, 15_000);
});

test('CCTV abandoned HLS sessions have a short inactivity lease', () => {
  assert.equal(CCTV_HLS_SESSION_TTL_MS, 30_000);
});

test('CCTV stream capacity defaults to sixteen and clamps configured ceilings', () => {
  assert.equal(resolveCctvMaxConcurrentStreams(''), 16);
  assert.equal(resolveCctvMaxConcurrentStreams('4'), 4);
  assert.equal(resolveCctvMaxConcurrentStreams('12'), 12);
  assert.equal(resolveCctvMaxConcurrentStreams('0'), 1);
  assert.equal(resolveCctvMaxConcurrentStreams('99'), 16);
  assert.equal(resolveCctvMaxConcurrentStreams('invalid'), 16);
});

test('CCTV effective stream limit follows discovered camera count up to the configured ceiling', () => {
  assert.equal(resolveCctvEffectiveStreamLimit(0, 16), 0);
  assert.equal(resolveCctvEffectiveStreamLimit(10, 16), 10);
  assert.equal(resolveCctvEffectiveStreamLimit(13, 16), 13);
  assert.equal(resolveCctvEffectiveStreamLimit(16, 16), 16);
  assert.equal(resolveCctvEffectiveStreamLimit(20, 16), 16);
  assert.equal(resolveCctvEffectiveStreamLimit(-2, 16), 0);
  assert.equal(resolveCctvEffectiveStreamLimit(Number.NaN, 16), 0);
});

test('present_webui schema permits the CCTV viewer kind', () => {
  const kinds = (PRESENT_WEBUI_JSON_SCHEMA.properties.kind as { enum: string[] }).enum;
  assert.ok(kinds.includes('cctv_viewer'));
});

test('CCTV WebUI payload accepts dynamic camera IDs and zero as show-all sentinel', () => {
  const payload = parsePresentWebUiArgs({
    kind: 'cctv_viewer', title: 'CCTV', subtitle: 'Lot 1',
    payloadJson: JSON.stringify({
      displayCount: 0, siteFilter: 'lot-1',
      selectedCameras: ['camera.xmeye_192_168_0_75_lot_1_main_gate','camera.lot_1_garage_outside','not-a-camera-entity'],
      focusedCamera: 'camera.lot_1_garage_outside',
    }),
  });
  assert.ok(payload);
  assert.equal(payload.kind, 'cctv_viewer');
  if (payload.kind !== 'cctv_viewer') return;
  assert.equal(payload.displayCount, 0);
  assert.equal(payload.siteFilter, 'lot-1');
  assert.equal(payload.focusedCamera, 'camera.lot_1_garage_outside');
  assert.deepEqual(payload.selectedCameras, ['camera.xmeye_192_168_0_75_lot_1_main_gate','camera.lot_1_garage_outside']);
});

test('CCTV inventory endpoint enforces the authenticated Jarvis session', async () => {
  await withCctvServer({}, async baseUrl => {
    const denied = await fetch(baseUrl + '/api/cctv/cameras');
    assert.equal(denied.status, 401);
    const allowed = await fetch(baseUrl + '/api/cctv/cameras', { headers: authHeaders });
    assert.equal(allowed.status, 200);
    const data = await allowed.json() as { cameras: unknown[]; configured: boolean; cameraCount: number; maxConcurrentStreams: number; maxStreamCapacity: number };
    assert.equal(data.cameras.length, 0);
    assert.equal(data.configured, false);
    assert.equal(data.cameraCount, 0);
    assert.equal(data.maxConcurrentStreams, 0);
    assert.equal(data.maxStreamCapacity, 16);
  });
});

test('CCTV inventory endpoint discovers additional Home Assistant Generic Camera entities', async () => {
  const oldUrl = process.env.HOME_ASSISTANT_URL, oldToken = process.env.HOME_ASSISTANT_TOKEN;
  process.env.HOME_ASSISTANT_URL = 'http://127.0.0.1:8123';
  process.env.HOME_ASSISTANT_TOKEN = 'test-token';
  try {
    await withCctvServer({}, async baseUrl => {
      const response = await fetch(baseUrl + '/api/cctv/cameras', { headers: authHeaders });
      assert.equal(response.status, 200);
      const data = await response.json() as { cameras: Array<{ entityId: string; name: string; site: string }>; configured: boolean; cameraCount: number; maxConcurrentStreams: number; maxStreamCapacity: number };
      assert.equal(data.configured, true);
      assert.equal(data.cameras.length, 12);
      assert.equal(data.cameras.find(camera => camera.entityId === 'camera.lot_7_outside_2')?.site, 'lot-7');
      assert.equal(data.cameras.find(camera => camera.entityId === 'camera.lot_1_garage_outside')?.site, 'lot-1');
      assert.equal(data.cameraCount, 12);
      assert.equal(data.maxConcurrentStreams, 12);
      assert.equal(data.maxStreamCapacity, 16);
    });
  } finally {
    if (oldUrl === undefined) delete process.env.HOME_ASSISTANT_URL; else process.env.HOME_ASSISTANT_URL = oldUrl;
    if (oldToken === undefined) delete process.env.HOME_ASSISTANT_TOKEN; else process.env.HOME_ASSISTANT_TOKEN = oldToken;
  }
});

test('CCTV stream limit increases and decreases with the live Home Assistant inventory', async () => {
  const oldUrl = process.env.HOME_ASSISTANT_URL;
  const oldToken = process.env.HOME_ASSISTANT_TOKEN;
  process.env.HOME_ASSISTANT_URL = 'http://127.0.0.1:8123';
  process.env.HOME_ASSISTANT_TOKEN = 'test-token';
  let cameraStates: unknown[] = [...TEST_HA_CAMERA_STATES];
  try {
    await withCctvServer({
      inventoryCacheMs: 0,
      cameraStates: () => cameraStates,
    }, async baseUrl => {
      const readLimit = async () => {
        const response = await fetch(baseUrl + '/api/cctv/cameras', { headers: authHeaders });
        assert.equal(response.status, 200);
        return await response.json() as { cameraCount: number; maxConcurrentStreams: number; maxStreamCapacity: number };
      };

      const initial = await readLimit();
      assert.equal(initial.cameraCount, 12);
      assert.equal(initial.maxConcurrentStreams, 12);
      assert.equal(initial.maxStreamCapacity, 16);

      cameraStates = [
        ...cameraStates,
        { entity_id: 'camera.lot_7_gate', state: 'idle', attributes: { friendly_name: 'Lot 7 Gate' } },
      ];
      const added = await readLimit();
      assert.equal(added.cameraCount, 13);
      assert.equal(added.maxConcurrentStreams, 13);

      cameraStates = cameraStates.filter(item =>
        (item as { entity_id?: string }).entity_id !== 'camera.lot_7_gate'
      );
      const removed = await readLimit();
      assert.equal(removed.cameraCount, 12);
      assert.equal(removed.maxConcurrentStreams, 12);
    });
  } finally {
    if (oldUrl === undefined) delete process.env.HOME_ASSISTANT_URL; else process.env.HOME_ASSISTANT_URL = oldUrl;
    if (oldToken === undefined) delete process.env.HOME_ASSISTANT_TOKEN; else process.env.HOME_ASSISTANT_TOKEN = oldToken;
  }
});

test('CCTV status verifies Home Assistant API authentication without depending on camera snapshots', async () => {
  let requestCount = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    requestCount += 1;
    const url = new URL(String(input));
    assert.equal(url.pathname, '/api/');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-token');
    return new Response(JSON.stringify({ message: 'API running.' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const oldUrl = process.env.HOME_ASSISTANT_URL;
  const oldToken = process.env.HOME_ASSISTANT_TOKEN;
  process.env.HOME_ASSISTANT_URL = 'http://127.0.0.1:8123';
  process.env.HOME_ASSISTANT_TOKEN = 'test-token';
  try {
    await withCctvServer({ fetchImpl }, async baseUrl => {
      const response = await fetch(baseUrl + '/api/cctv/status', { headers: authHeaders });
      const data = await response.json() as { haStatus: string; configured: boolean; inventoryAvailable: boolean; cameraCount: number; activeStreams: number; maxConcurrentStreams: number; maxStreamCapacity: number };
      assert.equal(response.status, 200);
      assert.equal(data.configured, true);
      assert.equal(data.haStatus, 'connected');
      assert.equal(data.inventoryAvailable, true);
      assert.equal(data.cameraCount, 12);
      assert.equal(data.maxConcurrentStreams, 12);
      assert.equal(data.maxStreamCapacity, 16);
      assert.equal(requestCount, 1);
    });
  } finally {
    if (oldUrl === undefined) delete process.env.HOME_ASSISTANT_URL;
    else process.env.HOME_ASSISTANT_URL = oldUrl;
    if (oldToken === undefined) delete process.env.HOME_ASSISTANT_TOKEN;
    else process.env.HOME_ASSISTANT_TOKEN = oldToken;
  }
});

test('CCTV status reports unauthorized when the Home Assistant API rejects the Bearer token', async () => {
  const fetchImpl: typeof fetch = async () => new Response('Unauthorized', { status: 401 });
  const oldUrl = process.env.HOME_ASSISTANT_URL;
  const oldToken = process.env.HOME_ASSISTANT_TOKEN;
  process.env.HOME_ASSISTANT_URL = 'http://127.0.0.1:8123';
  process.env.HOME_ASSISTANT_TOKEN = 'test-token';
  try {
    await withCctvServer({ fetchImpl }, async baseUrl => {
      const response = await fetch(baseUrl + '/api/cctv/status', { headers: authHeaders });
      const data = await response.json() as { haStatus: string };
      assert.equal(response.status, 200);
      assert.equal(data.haStatus, 'unauthorized');
    });
  } finally {
    if (oldUrl === undefined) delete process.env.HOME_ASSISTANT_URL;
    else process.env.HOME_ASSISTANT_URL = oldUrl;
    if (oldToken === undefined) delete process.env.HOME_ASSISTANT_TOKEN;
    else process.env.HOME_ASSISTANT_TOKEN = oldToken;
  }
});


class MockHaWebSocket extends EventTarget {
  readonly url: string;
  readyState = 1;
  sentMessages: Record<string, unknown>[] = [];

  constructor(url: string) {
    super();
    this.url = url;
    queueMicrotask(() => this.emit({ type: 'auth_required' }));
  }

  send(raw: string): void {
    const message = JSON.parse(raw) as Record<string, unknown>;
    this.sentMessages.push(message);
    if (message.type === 'auth') {
      queueMicrotask(() => this.emit({ type: 'auth_ok' }));
    } else if (message.type === 'camera/stream') {
      queueMicrotask(() => this.emit({
        id: message.id,
        type: 'result',
        success: true,
        result: { url: '/api/hls/abcdef0123456789/master_playlist.m3u8' },
      }));
    }
  }

  close(): void {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }

  private emit(payload: Record<string, unknown>): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(payload) }));
  }
}

test('CCTV HLS proxy preserves Home Assistant 429 responses and Retry-After', async () => {
  const oldUrl = process.env.HOME_ASSISTANT_URL;
  const oldToken = process.env.HOME_ASSISTANT_TOKEN;
  process.env.HOME_ASSISTANT_URL = 'http://127.0.0.1:8123';
  process.env.HOME_ASSISTANT_TOKEN = 'test-token';
  const logMessages: string[] = [];
  const fetchImpl: typeof fetch = async input => {
    const url = new URL(String(input));
    assert.equal(url.pathname, '/api/hls/abcdef0123456789/master_playlist.m3u8');
    return new Response(JSON.stringify({ error: 'rate limited' }), {
      status: 429,
      headers: { 'content-type': 'application/json', 'retry-after': '5' },
    });
  };

  try {
    await withCctvServer({
      fetchImpl,
      log: message => logMessages.push(message),
      createWebSocket: url => new MockHaWebSocket(url) as unknown as WebSocket,
    } as Parameters<typeof withCctvServer>[0] & { log?: (message: string) => void }, async baseUrl => {
      const started = await fetch(
        baseUrl + '/api/cctv/cameras/' + encodeURIComponent(CCTV_CAMERA_OVERRIDES[0].entityId) + '/hls',
        { method: 'POST', headers: authHeaders }
      );
      assert.equal(started.status, 201);
      const session = await started.json() as { streamId: string; url: string };

      const response = await fetch(baseUrl + session.url, { headers: authHeaders });
      assert.equal(response.status, 429);
      assert.equal(response.headers.get('retry-after'), '5');
      const body = await response.json() as { error: string };
      assert.match(body.error, /rate-limited/i);
      assert.ok(logMessages.some(message => message.includes('Home Assistant rate-limited HLS resource')));

      await fetch(baseUrl + '/api/cctv/hls/' + session.streamId, {
        method: 'DELETE',
        headers: authHeaders,
      });
    });
  } finally {
    if (oldUrl === undefined) delete process.env.HOME_ASSISTANT_URL;
    else process.env.HOME_ASSISTANT_URL = oldUrl;
    if (oldToken === undefined) delete process.env.HOME_ASSISTANT_TOKEN;
    else process.env.HOME_ASSISTANT_TOKEN = oldToken;
  }
});

test('CCTV HLS route authenticates with HA WebSocket and rewrites playlists through Jarvis', async () => {
  const oldUrl = process.env.HOME_ASSISTANT_URL;
  const oldToken = process.env.HOME_ASSISTANT_TOKEN;
  process.env.HOME_ASSISTANT_URL = 'http://127.0.0.1:8123';
  process.env.HOME_ASSISTANT_TOKEN = 'test-token';

  let socketUrl = '';
  const sockets: MockHaWebSocket[] = [];
  const fetchImpl: typeof fetch = async input => {
    const url = new URL(String(input));
    assert.equal(url.origin, 'http://127.0.0.1:8123');
    if (url.pathname.endsWith('/master_playlist.m3u8')) {
      return new Response([
        '#EXTM3U',
        '#EXT-X-STREAM-INF:BANDWIDTH=400000',
        'playlist.m3u8',
        '',
      ].join('\n'), {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      });
    }
    if (url.pathname.endsWith('/playlist.m3u8')) {
      return new Response([
        '#EXTM3U',
        '#EXT-X-MAP:URI="init.mp4"',
        '#EXTINF:2,',
        'segment/1.0.m4s',
        '',
      ].join('\n'), {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      });
    }
    if (url.pathname.endsWith('/init.mp4')) {
      return new Response('init-segment', { status: 200, headers: { 'content-type': 'video/mp4' } });
    }
    if (url.pathname.endsWith('/1.0.m4s')) {
      return new Response('video-segment', { status: 200, headers: { 'content-type': 'video/iso.segment' } });
    }
    throw new Error('Unexpected upstream HLS request: ' + url.pathname);
  };

  try {
    await withCctvServer({
      fetchImpl,
      createWebSocket: url => {
        socketUrl = url;
        const socket = new MockHaWebSocket(url);
        sockets.push(socket);
        return socket as unknown as WebSocket;
      },
    }, async baseUrl => {
      const started = await fetch(
        baseUrl + '/api/cctv/cameras/' + encodeURIComponent(CCTV_CAMERA_OVERRIDES[1].entityId) + '/hls',
        { method: 'POST', headers: authHeaders }
      );
      assert.equal(started.status, 201);
      const session = await started.json() as { streamId: string; url: string };
      assert.match(session.streamId, /^[a-f0-9]{32}$/);
      assert.equal(session.url, '/api/cctv/hls/' + session.streamId + '/master');
      assert.equal(socketUrl, 'ws://127.0.0.1:8123/api/websocket');
      const mockSocket = sockets[0];
      assert.ok(mockSocket);
      assert.equal(mockSocket.sentMessages[0]?.type, 'auth');
      assert.equal(mockSocket.sentMessages[0]?.access_token, 'test-token');
      assert.equal(mockSocket.sentMessages[1]?.type, 'camera/stream');
      assert.equal(mockSocket.sentMessages[1]?.entity_id, CCTV_CAMERA_OVERRIDES[1].entityId);
      assert.equal(mockSocket.sentMessages[1]?.format, 'hls');

      const masterResponse = await fetch(baseUrl + session.url, { headers: authHeaders });
      assert.equal(masterResponse.status, 200);
      const master = await masterResponse.text();
      assert.ok(master.includes('/api/cctv/hls/' + session.streamId + '/'));
      assert.ok(!master.includes('abcdef0123456789'));

      const playlistPath = master.split('\n').find(line => line.startsWith('/api/cctv/hls/'));
      assert.ok(playlistPath);
      const playlistResponse = await fetch(baseUrl + playlistPath, { headers: authHeaders });
      assert.equal(playlistResponse.status, 200);
      const playlist = await playlistResponse.text();
      assert.ok(playlist.includes('URI="/api/cctv/hls/'));
      assert.ok(playlist.includes('\n/api/cctv/hls/'));

      const closeBeaconResponse = await fetch(
        baseUrl + '/api/cctv/hls/' + session.streamId + '/close',
        { method: 'POST', headers: authHeaders }
      );
      assert.equal(closeBeaconResponse.status, 204);

      const statusResponse = await fetch(baseUrl + '/api/cctv/status', { headers: authHeaders });
      const status = await statusResponse.json() as { activeStreams: number };
      assert.equal(status.activeStreams, 0);

      const expired = await fetch(baseUrl + session.url, { headers: authHeaders });
      assert.equal(expired.status, 404);
    });
  } finally {
    if (oldUrl === undefined) delete process.env.HOME_ASSISTANT_URL;
    else process.env.HOME_ASSISTANT_URL = oldUrl;
    if (oldToken === undefined) delete process.env.HOME_ASSISTANT_TOKEN;
    else process.env.HOME_ASSISTANT_TOKEN = oldToken;
  }
});

test('CCTV HLS startup rejects playlist URLs outside the configured Home Assistant origin', async () => {
  const oldUrl = process.env.HOME_ASSISTANT_URL;
  const oldToken = process.env.HOME_ASSISTANT_TOKEN;
  process.env.HOME_ASSISTANT_URL = 'http://127.0.0.1:8123';
  process.env.HOME_ASSISTANT_TOKEN = 'test-token';

  class RedirectingSocket extends MockHaWebSocket {
    send(raw: string): void {
      const message = JSON.parse(raw) as Record<string, unknown>;
      this.sentMessages.push(message);
      if (message.type === 'auth') {
        queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
          data: JSON.stringify({ type: 'auth_ok' }),
        })));
      } else if (message.type === 'camera/stream') {
        queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
          data: JSON.stringify({
            id: message.id,
            type: 'result',
            success: true,
            result: { url: 'https://not-home-assistant.example/api/hls/token/master_playlist.m3u8' },
          }),
        })));
      }
    }
  }

  try {
    await withCctvServer({
      createWebSocket: url => new RedirectingSocket(url) as unknown as WebSocket,
    }, async baseUrl => {
      const response = await fetch(
        baseUrl + '/api/cctv/cameras/' + encodeURIComponent(CCTV_CAMERA_OVERRIDES[1].entityId) + '/hls',
        { method: 'POST', headers: authHeaders }
      );
      assert.equal(response.status, 502);
      const data = await response.json() as { error: string };
      assert.match(data.error, /unexpected HLS playlist URL/i);
    });
  } finally {
    if (oldUrl === undefined) delete process.env.HOME_ASSISTANT_URL;
    else process.env.HOME_ASSISTANT_URL = oldUrl;
    if (oldToken === undefined) delete process.env.HOME_ASSISTANT_TOKEN;
    else process.env.HOME_ASSISTANT_TOKEN = oldToken;
  }
});

test('CCTV stream proxies multipart MJPEG frames and preserves the content boundary', async () => {
  const fetchImpl: typeof fetch = async (_input) => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('--frameboundary\r\nContent-Type: image/jpeg\r\n\r\nframe-data'));
      controller.close();
    },
  }), {
    status: 200,
    headers: { 'content-type': 'multipart/x-mixed-replace; boundary=--frameboundary' },
  });
  const oldUrl = process.env.HOME_ASSISTANT_URL;
  const oldToken = process.env.HOME_ASSISTANT_TOKEN;
  process.env.HOME_ASSISTANT_URL = 'http://127.0.0.1:8123';
  process.env.HOME_ASSISTANT_TOKEN = 'test-token';
  try {
    await withCctvServer({ fetchImpl }, async baseUrl => {
      const response = await fetch(
        baseUrl + '/api/cctv/cameras/' + encodeURIComponent(CCTV_CAMERA_OVERRIDES[0].entityId) + '/stream',
        { headers: authHeaders }
      );
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type') || '', /^multipart\/x-mixed-replace/i);
      assert.match(await response.text(), /frame-data/);
    });
  } finally {
    if (oldUrl === undefined) delete process.env.HOME_ASSISTANT_URL;
    else process.env.HOME_ASSISTANT_URL = oldUrl;
    if (oldToken === undefined) delete process.env.HOME_ASSISTANT_TOKEN;
    else process.env.HOME_ASSISTANT_TOKEN = oldToken;
  }
});

test('CCTV stream endpoint rejects entities outside the discovered Home Assistant inventory', async () => {
  const oldUrl = process.env.HOME_ASSISTANT_URL;
  const oldToken = process.env.HOME_ASSISTANT_TOKEN;
  process.env.HOME_ASSISTANT_URL = 'http://127.0.0.1:8123';
  process.env.HOME_ASSISTANT_TOKEN = 'test-token';
  let upstreamCalls = 0;
  const fetchImpl: typeof fetch = async () => {
    upstreamCalls += 1;
    return new Response('unexpected', { status: 200 });
  };
  try {
    await withCctvServer({ fetchImpl }, async baseUrl => {
      const response = await fetch(baseUrl + '/api/cctv/cameras/camera.untrusted_entity/stream', {
        headers: authHeaders,
      });
      assert.equal(response.status, 404);
      assert.equal(upstreamCalls, 0);
    });
  } finally {
    if (oldUrl === undefined) delete process.env.HOME_ASSISTANT_URL;
    else process.env.HOME_ASSISTANT_URL = oldUrl;
    if (oldToken === undefined) delete process.env.HOME_ASSISTANT_TOKEN;
    else process.env.HOME_ASSISTANT_TOKEN = oldToken;
  }
});

test('CCTV stream gate expands and contracts with the discovered camera inventory', async () => {
  const oldUrl = process.env.HOME_ASSISTANT_URL;
  const oldToken = process.env.HOME_ASSISTANT_TOKEN;
  process.env.HOME_ASSISTANT_URL = 'http://127.0.0.1:8123';
  process.env.HOME_ASSISTANT_TOKEN = 'test-token';

  const firstCamera = TEST_HA_CAMERA_STATES.find(item =>
    (item as { entity_id?: string }).entity_id === CCTV_CAMERA_OVERRIDES[0].entityId
  );
  assert.ok(firstCamera);
  let cameraStates: unknown[] = [firstCamera];
  let upstreamAbortCount = 0;
  const fetchImpl: typeof fetch = async (_input, init) => {
    const signal = init?.signal;
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('--frameboundary\\r\\n'));
        signal?.addEventListener('abort', () => {
          upstreamAbortCount += 1;
          try { controller.close(); } catch { /* stream may already be cancelled */ }
        }, { once: true });
      },
    }), {
      status: 200,
      headers: { 'content-type': 'multipart/x-mixed-replace; boundary=--frameboundary' },
    });
  };

  try {
    await withCctvServer({
      maxConcurrentStreams: 16,
      inventoryCacheMs: 0,
      cameraStates: () => cameraStates,
      fetchImpl,
    }, async baseUrl => {
      const openStream = async (entityId: string) => {
        const controller = new AbortController();
        const response = await fetch(
          baseUrl + '/api/cctv/cameras/' + encodeURIComponent(entityId) + '/stream',
          { headers: authHeaders, signal: controller.signal }
        );
        return { response, controller };
      };
      const closeStream = async (stream: Awaited<ReturnType<typeof openStream>>) => {
        stream.controller.abort();
        await stream.response.body?.cancel().catch(() => undefined);
      };

      const first = await openStream(CCTV_CAMERA_OVERRIDES[0].entityId);
      assert.equal(first.response.status, 200);

      const blockedAtOneCamera = await openStream(CCTV_CAMERA_OVERRIDES[0].entityId);
      assert.equal(blockedAtOneCamera.response.status, 429);
      assert.equal(blockedAtOneCamera.response.headers.get('retry-after'), '2');
      await blockedAtOneCamera.response.body?.cancel();

      cameraStates = [
        ...cameraStates,
        { entity_id: 'camera.lot_7_gate', state: 'idle', attributes: { friendly_name: 'Lot 7 Gate' } },
      ];
      const second = await openStream('camera.lot_7_gate');
      assert.equal(second.response.status, 200);

      cameraStates = [firstCamera];
      const blockedAfterRemoval = await openStream(CCTV_CAMERA_OVERRIDES[0].entityId);
      assert.equal(blockedAfterRemoval.response.status, 429);
      await blockedAfterRemoval.response.body?.cancel();

      await closeStream(first);
      await closeStream(second);
      await new Promise(resolve => setTimeout(resolve, 30));

      const retry = await openStream(CCTV_CAMERA_OVERRIDES[0].entityId);
      assert.equal(retry.response.status, 200);
      await closeStream(retry);
      await new Promise(resolve => setTimeout(resolve, 30));
      assert.ok(upstreamAbortCount >= 3);
    });
  } finally {
    if (oldUrl === undefined) delete process.env.HOME_ASSISTANT_URL;
    else process.env.HOME_ASSISTANT_URL = oldUrl;
    if (oldToken === undefined) delete process.env.HOME_ASSISTANT_TOKEN;
    else process.env.HOME_ASSISTANT_TOKEN = oldToken;
  }
});

test('CCTV global stream limit returns HTTP 429 and aborts an upstream stream on client disconnect', async () => {
  const oldUrl = process.env.HOME_ASSISTANT_URL;
  const oldToken = process.env.HOME_ASSISTANT_TOKEN;
  process.env.HOME_ASSISTANT_URL = 'http://127.0.0.1:8123';
  process.env.HOME_ASSISTANT_TOKEN = 'test-token';
  let upstreamAbortCount = 0;
  const fetchImpl: typeof fetch = async (_input, init) => {
    const signal = init?.signal;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('--frameboundary\r\n'));
        signal?.addEventListener('abort', () => {
          upstreamAbortCount += 1;
          try { controller.close(); } catch { /* stream may already be cancelled */ }
        }, { once: true });
      },
    });
    return new Response(body, {
      status: 200,
      headers: { 'content-type': 'multipart/x-mixed-replace; boundary=--frameboundary' },
    });
  };
  try {
    await withCctvServer({ fetchImpl, maxConcurrentStreams: 1 }, async baseUrl => {
      const controller = new AbortController();
      const first = await fetch(
        baseUrl + '/api/cctv/cameras/' + encodeURIComponent(CCTV_CAMERA_OVERRIDES[0].entityId) + '/stream',
        { headers: authHeaders, signal: controller.signal }
      );
      assert.equal(first.status, 200);
      const second = await fetch(
        baseUrl + '/api/cctv/cameras/' + encodeURIComponent(CCTV_CAMERA_OVERRIDES[1].entityId) + '/stream',
        { headers: authHeaders }
      );
      assert.equal(second.status, 429);
      assert.equal(second.headers.get('retry-after'), '2');
      await second.body?.cancel();
      controller.abort();
      await first.body?.cancel().catch(() => undefined);
      await new Promise(resolve => setTimeout(resolve, 30));
      assert.ok(upstreamAbortCount >= 1);
    });
  } finally {
    if (oldUrl === undefined) delete process.env.HOME_ASSISTANT_URL;
    else process.env.HOME_ASSISTANT_URL = oldUrl;
    if (oldToken === undefined) delete process.env.HOME_ASSISTANT_TOKEN;
    else process.env.HOME_ASSISTANT_TOKEN = oldToken;
  }
});
