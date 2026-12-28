import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { MediaStackConfigStore } from '../server/mediaStack.ts';

const MUSIC_BRAINZ_ID = '12345678-1234-1234-1234-123456789abc';

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

type TestLookupImpl = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

async function withStore(
  run: (store: MediaStackConfigStore, requests: Array<{ path: string; method: string; body?: string }>) => Promise<void>,
  options: { lookupImpl?: TestLookupImpl } = {},
) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-media-stack-test-'));
  const requests: Array<{ path: string; method: string; body?: string }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl);
    const method = (init?.method || 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? init.body : undefined;
    requests.push({ path: url.pathname, method, body });

    if (url.pathname.endsWith('/api/v3/rootfolder') || url.pathname.endsWith('/api/v1/rootfolder')) {
      const root = url.pathname.includes('/api/v1/') ? '/music' : url.hostname.endsWith('31') ? '/tv' : '/movies';
      return jsonResponse([{ path: root, freeSpace: 1_000_000_000 }]);
    }
    if (url.pathname.endsWith('/api/v3/qualityprofile') || url.pathname.endsWith('/api/v1/qualityprofile')) {
      return jsonResponse([{ id: 1, name: 'HD - 1080p' }]);
    }
    if (url.pathname.endsWith('/api/v3/languageprofile')) return jsonResponse([{ id: 2, name: 'English' }]);
    if (url.pathname.endsWith('/api/v1/metadataprofile')) return jsonResponse([{ id: 3, name: 'Standard' }]);
    if (url.pathname.endsWith('/api/v3/movie/lookup')) {
      return jsonResponse([{ title: 'The Matrix', year: 1999, tmdbId: 603, titleSlug: 'the-matrix', images: [] }]);
    }
    if (url.pathname.endsWith('/api/v3/series/lookup')) {
      return jsonResponse([{
        title: 'Breaking Bad', year: 2008, tvdbId: 81189, titleSlug: 'breaking-bad',
        seriesType: 'standard', seasons: [{ seasonNumber: 1, monitored: true }], images: [],
      }]);
    }
    if (url.pathname.endsWith('/api/v1/artist/lookup')) {
      return jsonResponse([{
        artistName: 'Radiohead', foreignArtistId: MUSIC_BRAINZ_ID,
        images: [], links: [], genres: ['alternative rock'],
      }]);
    }
    if (method === 'GET' && [
      '/api/v3/movie', '/api/v3/series', '/api/v1/artist',
    ].includes(url.pathname)) return jsonResponse([]);
    if (method === 'POST' && [
      '/api/v3/movie', '/api/v3/series', '/api/v1/artist',
    ].includes(url.pathname)) return jsonResponse({ id: 77, title: 'Added' }, 201);
    if (url.pathname.endsWith('/api/v1/system/status')) return jsonResponse({ version: '2.0.0' });
    return jsonResponse({ message: 'Unexpected test route: ' + method + ' ' + url.pathname }, 404);
  };
  const store = new MediaStackConfigStore({
    dataDir, encryptionKey: null, fetchImpl,
    ...(options.lookupImpl ? { lookupImpl: options.lookupImpl } : {}),
  });
  try {
    await run(store, requests);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
}

test('Radarr addition requires an exact one-time confirmation before adding and searching', async () => {
  await withStore(async (store, requests) => {
    await store.updateService('radarr', { baseUrl: 'http://192.168.0.30:7878', apiKey: 'test-key' });
    const prepared = await store.prepareArrAdd({
      service: 'radarr', externalId: '603', rootFolderPath: '/movies', qualityProfileId: 1,
    }) as { confirmationId: string; confirmationCode: string; prepared: boolean };
    assert.equal(prepared.prepared, true);
    assert.match(prepared.confirmationCode, /^\d{6}$/);
    assert.equal(requests.some(item => item.method === 'POST' && item.path === '/api/v3/movie'), false);
    await assert.rejects(
      store.confirmArrAdd(prepared.confirmationId, '000000'),
      /confirmation code does not match/i,
    );
    assert.equal(requests.some(item => item.method === 'POST' && item.path === '/api/v3/movie'), false);
    const added = await store.confirmArrAdd(prepared.confirmationId, prepared.confirmationCode) as { added: boolean; searchTriggered: boolean };
    assert.equal(added.added, true);
    assert.equal(added.searchTriggered, true);
    const post = requests.find(item => item.method === 'POST' && item.path === '/api/v3/movie');
    assert.ok(post);
    assert.equal(JSON.parse(post.body || '{}').tmdbId, 603);
    await assert.rejects(store.confirmArrAdd(prepared.confirmationId, prepared.confirmationCode), /missing, expired, or already used/i);
  });
});

test('Sonarr addition validates quality, language, and root-folder choices', async () => {
  await withStore(async (store, requests) => {
    await store.updateService('sonarr', { baseUrl: 'http://192.168.0.31:8989', apiKey: 'test-key' });
    const prepared = await store.prepareArrAdd({
      service: 'sonarr', externalId: '81189', rootFolderPath: '/tv',
      qualityProfileId: 1, languageProfileId: 2,
    }) as { confirmationId: string; confirmationCode: string };
    assert.equal(requests.some(item => item.method === 'POST' && item.path === '/api/v3/series'), false);
    const added = await store.confirmArrAdd(prepared.confirmationId, prepared.confirmationCode) as { added: boolean; searchTriggered: boolean };
    assert.equal(added.added, true);
    assert.equal(added.searchTriggered, true);
    const post = requests.find(item => item.method === 'POST' && item.path === '/api/v3/series');
    assert.ok(post);
    const payload = JSON.parse(post.body || '{}');
    assert.equal(payload.tvdbId, 81189);
    assert.equal(payload.languageProfileId, 2);
    assert.equal(payload.addOptions.searchForMissingEpisodes, true);
  });
});

test('Lidarr can discover options, search an artist, and prepare a confirmed artist addition', async () => {
  await withStore(async (store, requests) => {
    await store.updateService('lidarr', { baseUrl: 'http://192.168.0.32:8686', apiKey: 'test-key' });
    const options = await store.getArrManagementOptions('lidarr') as {
      rootFolders: Array<{ path: string }>;
      qualityProfiles: Array<{ id: number }>;
      metadataProfiles: Array<{ id: number }>;
    };
    assert.equal(options.rootFolders[0]?.path, '/music');
    assert.equal(options.qualityProfiles[0]?.id, 1);
    assert.equal(options.metadataProfiles[0]?.id, 3);

    const artists = await store.searchArtists('Radiohead') as Array<{ artistName: string; foreignArtistId: string }>;
    assert.equal(artists[0]?.artistName, 'Radiohead');
    assert.equal(artists[0]?.foreignArtistId, MUSIC_BRAINZ_ID);

    const prepared = await store.prepareArrAdd({
      service: 'lidarr', externalId: MUSIC_BRAINZ_ID, rootFolderPath: '/music',
      qualityProfileId: 1, metadataProfileId: 3,
    }) as { confirmationId: string; confirmationCode: string };
    assert.equal(requests.some(item => item.method === 'POST' && item.path === '/api/v1/artist'), false);
    const added = await store.confirmArrAdd(prepared.confirmationId, prepared.confirmationCode) as { added: boolean; searchTriggered: boolean };
    assert.equal(added.added, true);
    assert.equal(added.searchTriggered, true);
    const post = requests.find(item => item.method === 'POST' && item.path === '/api/v1/artist');
    assert.ok(post);
    const payload = JSON.parse(post.body || '{}');
    assert.equal(payload.foreignArtistId, MUSIC_BRAINZ_ID);
    assert.equal(payload.metadataProfileId, 3);
    assert.equal(payload.addOptions.searchForMissingAlbums, true);
  });
});

test('Lidarr service connection test uses the v1 system status API', async () => {
  await withStore(async (store) => {
    await store.updateService('lidarr', { baseUrl: 'http://192.168.0.32:8686', apiKey: 'test-key' });
    const result = await store.testService('lidarr');
    assert.equal(result.connected, true);
    assert.match(result.detail, /Lidarr 2\.0\.0 is reachable/);
  });
});


test('Media-PVE HTTPS hostname is allowed only when DNS resolves exclusively to private LAN addresses', async () => {
  const lookedUp: string[] = [];
  await withStore(async (store, requests) => {
    await store.updateService('lidarr', {
      baseUrl: 'https://media.pve.ikoyski.top:8686',
      apiKey: 'test-key',
    });
    const result = await store.testService('lidarr');
    assert.equal(result.connected, true);
    assert.match(result.detail, /Lidarr 2\\.0\\.0 is reachable/);
    assert.deepEqual(lookedUp, ['media.pve.ikoyski.top']);
    assert.equal(requests.length, 1);
    assert.equal(requests[0]?.path, '/api/v1/system/status');
  }, {
    lookupImpl: async (hostname) => {
      lookedUp.push(hostname);
      return [{ address: '192.168.0.23', family: 4 }];
    },
  });
});

test('Media-PVE trusted HTTPS hostname rejects public or mixed DNS answers before making a request', async (t) => {
  const cases = [
    {
      name: 'public address only',
      records: [{ address: '8.8.8.8', family: 4 }],
    },
    {
      name: 'mixed private and public addresses',
      records: [
        { address: '192.168.0.23', family: 4 },
        { address: '8.8.8.8', family: 4 },
      ],
    },
  ];
  for (const entry of cases) {
    await t.test(entry.name, async () => {
      await withStore(async (store, requests) => {
        await store.updateService('lidarr', {
          baseUrl: 'https://media.pve.ikoyski.top:8686',
          apiKey: 'test-key',
        });
        await assert.rejects(
          store.testService('lidarr'),
          /trusted internal media hostname must resolve only to private LAN addresses/i,
        );
        assert.equal(requests.length, 0);
      }, {
        lookupImpl: async () => entry.records,
      });
    });
  }
});

test('a different ikoyski.top hostname does not inherit the Media-PVE private-DNS exception', async () => {
  await withStore(async (store, requests) => {
    await store.updateService('lidarr', {
      baseUrl: 'https://other.pve.ikoyski.top:8686',
      apiKey: 'test-key',
    });
    await assert.rejects(
      store.testService('lidarr'),
      /public HTTPS service hostname must not resolve to private LAN addresses/i,
    );
    assert.equal(requests.length, 0);
  }, {
    lookupImpl: async () => [{ address: '192.168.0.23', family: 4 }],
  });
});
