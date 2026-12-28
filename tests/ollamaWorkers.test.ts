import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getEligibleOllamaWorkers,
  getOllamaWorkersForRequest,
  getOllamaChatEndpoint,
  readOllamaWorkerRegistry,
  toOllamaWorkerStatus,
} from '../server/ollamaWorkers.ts';

const workerRegistry = [
  {
    id: 'cloud',
    name: 'Ollama Cloud',
    kind: 'cloud',
    baseUrl: 'https://ollama.com',
    model: 'gemma4:31b',
    timeoutMs: 120_000,
    apiKeyEnv: 'OLLAMA_CLOUD_TEST_KEY',
  },
  {
    id: 'laptop-gpu',
    name: 'Laptop RTX 2050',
    kind: 'local',
    baseUrl: 'http://192.168.0.131:11434',
    model: 'gemma4-local',
    timeoutMs: 600_000,
  },
  {
    id: 'ai-pve-cpu',
    name: 'ai-pve CPU',
    kind: 'local',
    baseUrl: 'http://192.168.0.29:11434',
    model: 'qwen3:0.6b',
    timeoutMs: 120_000,
  },
];

test('Ollama worker registry preserves configured order and resolves server-side API keys', () => {
  const registry = readOllamaWorkerRegistry({
    OLLAMA_WORKERS: JSON.stringify(workerRegistry),
    OLLAMA_CLOUD_TEST_KEY: 'private-test-value',
  });

  assert.equal(registry.error, null);
  assert.deepEqual(registry.workers.map((worker) => worker.id), [
    'cloud',
    'laptop-gpu',
    'ai-pve-cpu',
  ]);
  assert.equal(registry.workers[0].apiKey, 'private-test-value');
  assert.equal(registry.workers[0].timeoutMs, 120_000);
  assert.equal(registry.workers[1].apiKey, '');
  assert.equal(registry.workers[1].timeoutMs, 600_000);
  assert.equal(registry.workers.every((worker) => worker.configured), true);

  const publicStatuses = registry.workers.map(toOllamaWorkerStatus);
  assert.equal(JSON.stringify(publicStatuses).includes('private-test-value'), false);
  assert.equal(publicStatuses[0].model, 'gemma4:31b');
});

test('Ollama offline eligibility skips cloud and preserves local worker order', () => {
  const registry = readOllamaWorkerRegistry({
    OLLAMA_WORKERS: JSON.stringify(workerRegistry),
    OLLAMA_CLOUD_TEST_KEY: 'private-test-value',
  });
  assert.equal(registry.error, null);

  const offlineWorkers = getEligibleOllamaWorkers(registry.workers, 'offline');
  assert.deepEqual(offlineWorkers.map((worker) => worker.id), [
    'laptop-gpu',
    'ai-pve-cpu',
  ]);

  const onlineWorkers = getEligibleOllamaWorkers(registry.workers, 'online');
  assert.deepEqual(onlineWorkers.map((worker) => worker.id), [
    'cloud',
    'laptop-gpu',
    'ai-pve-cpu',
  ]);
});

test('Manual Ollama worker selection is exclusive and never falls back', () => {
  const registry = readOllamaWorkerRegistry({
    OLLAMA_WORKERS: JSON.stringify(workerRegistry),
    OLLAMA_CLOUD_TEST_KEY: 'private-test-value',
  });
  assert.equal(registry.error, null);

  const selected = getOllamaWorkersForRequest(registry.workers, 'online', 'ai-pve-cpu');
  assert.deepEqual(selected.map((worker) => worker.id), ['ai-pve-cpu']);

  const missing = getOllamaWorkersForRequest(registry.workers, 'online', 'not-configured');
  assert.deepEqual(missing, []);

  const offlineCloud = getOllamaWorkersForRequest(registry.workers, 'offline', 'cloud');
  assert.deepEqual(offlineCloud, []);

  const offlineAuto = getOllamaWorkersForRequest(
    registry.workers,
    'offline',
    ['laptop-gpu', 'ai-pve-cpu', 'cloud']
  );
  assert.deepEqual(offlineAuto.map((worker) => worker.id), [
    'laptop-gpu',
    'ai-pve-cpu',
  ]);
});

test('Auto worker routing respects the interleaved worker priority supplied by the browser', () => {
  const registry = readOllamaWorkerRegistry({
    OLLAMA_WORKERS: JSON.stringify(workerRegistry),
    OLLAMA_CLOUD_TEST_KEY: 'private-test-value',
  });
  assert.equal(registry.error, null);

  const prioritized = getOllamaWorkersForRequest(registry.workers, 'online', [
    'ai-pve-cpu',
    'cloud',
    'laptop-gpu',
  ]);
  assert.deepEqual(prioritized.map((worker) => worker.id), [
    'ai-pve-cpu',
    'cloud',
    'laptop-gpu',
  ]);
});

test('Ollama workers with missing referenced secrets are visible but unavailable', () => {
  const registry = readOllamaWorkerRegistry({
    OLLAMA_WORKERS: JSON.stringify([workerRegistry[0]]),
  });

  assert.equal(registry.error, null);
  assert.equal(registry.workers.length, 1);
  assert.equal(registry.workers[0].configured, false);
  assert.match(registry.workers[0].detail || '', /OLLAMA_CLOUD_TEST_KEY/);
  assert.deepEqual(getEligibleOllamaWorkers(registry.workers, 'online'), []);
});

test('invalid Ollama worker registry rejects duplicates, unsafe URLs, and unkeyed cloud workers', () => {
  const duplicate = readOllamaWorkerRegistry({
    OLLAMA_WORKERS: JSON.stringify([workerRegistry[1], workerRegistry[1]]),
  });
  assert.equal(duplicate.workers.length, 0);
  assert.match(duplicate.error || '', /unique/);

  const unsafeCloud = readOllamaWorkerRegistry({
    OLLAMA_WORKERS: JSON.stringify([{ ...workerRegistry[0], apiKeyEnv: undefined }]),
  });
  assert.equal(unsafeCloud.workers.length, 0);
  assert.match(unsafeCloud.error || '', /apiKeyEnv/);

  const unsafeUrl = readOllamaWorkerRegistry({
    OLLAMA_WORKERS: JSON.stringify([{
      ...workerRegistry[1],
      baseUrl: 'http://user:password@127.0.0.1:11434',
    }]),
  });
  assert.equal(unsafeUrl.workers.length, 0);
  assert.match(unsafeUrl.error || '', /without credentials/);
});

test('legacy Ollama environment settings remain supported when OLLAMA_WORKERS is absent', () => {
  const registry = readOllamaWorkerRegistry({
    OLLAMA_BASE_URL: 'http://192.168.0.131:11434/',
    OLLAMA_LOCAL_MODEL: 'gemma4-local',
    OLLAMA_API_KEY: 'legacy-cloud-key',
    OLLAMA_CLOUD_MODEL: 'gemma4:31b',
  });

  assert.equal(registry.error, null);
  assert.deepEqual(registry.workers.map((worker) => worker.id), [
    'legacy-local',
    'legacy-cloud',
  ]);
  assert.equal(registry.workers[0].baseUrl, 'http://192.168.0.131:11434');
  assert.equal(registry.workers[1].apiKey, 'legacy-cloud-key');
});

test('Ollama chat endpoint accepts server roots and /api base URLs', () => {
  assert.equal(getOllamaChatEndpoint('http://192.168.0.29:11434'), 'http://192.168.0.29:11434/api/chat');
  assert.equal(getOllamaChatEndpoint('https://ollama.com/'), 'https://ollama.com/api/chat');
  assert.equal(getOllamaChatEndpoint('https://ollama.com/api/'), 'https://ollama.com/api/chat');
});
