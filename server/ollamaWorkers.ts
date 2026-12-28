export type OllamaWorkerKind = 'cloud' | 'local';

export interface OllamaWorker {
  id: string;
  name: string;
  kind: OllamaWorkerKind;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  apiKey: string;
  configured: boolean;
  detail?: string;
}

export interface OllamaWorkerStatus {
  id: string;
  name: string;
  kind: OllamaWorkerKind;
  baseUrl: string;
  model: string;
  configured: boolean;
  detail?: string;
}

export interface OllamaWorkerRegistry {
  workers: OllamaWorker[];
  error: string | null;
}

type Environment = Record<string, string | undefined>;

function normalizeBaseUrl(value: string, index: number): string {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error('workers[' + index + '].baseUrl must be a valid absolute URL.');
  }

  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('workers[' + index + '].baseUrl must use HTTP or HTTPS without credentials, query parameters, or fragments.');
  }

  const pathname = parsed.pathname.replace(/\/+$/, '');
  if (pathname !== '' && pathname !== '/api') {
    throw new Error('workers[' + index + '].baseUrl may contain only the server root or /api path.');
  }

  if (pathname === '/api') return parsed.origin + '/api';
  return parsed.origin;
}

function parseWorker(value: unknown, index: number, env: Environment): OllamaWorker {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('workers[' + index + '] must be an object.');
  }

  const entry = value as Record<string, unknown>;
  const id = typeof entry.id === 'string' ? entry.id.trim() : '';
  const name = typeof entry.name === 'string' ? entry.name.trim() : '';
  const kind = entry.kind;
  const model = typeof entry.model === 'string' ? entry.model.trim() : '';
  const rawBaseUrl = typeof entry.baseUrl === 'string' ? entry.baseUrl : '';

  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id)) {
    throw new Error('workers[' + index + '].id must be a short alphanumeric identifier.');
  }
  if (!name || name.length > 100) {
    throw new Error('workers[' + index + '].name must contain 1 to 100 characters.');
  }
  if (kind !== 'cloud' && kind !== 'local') {
    throw new Error('workers[' + index + '].kind must be "cloud" or "local".');
  }
  if (!model || model.length > 200) {
    throw new Error('workers[' + index + '].model must contain 1 to 200 characters.');
  }

  const baseUrl = normalizeBaseUrl(rawBaseUrl, index);
  if (kind === 'cloud' && !baseUrl.startsWith('https://')) {
    throw new Error('Cloud workers must use HTTPS.');
  }

  const configuredDefaultTimeout = Number(env.OLLAMA_TIMEOUT_MS);
  const defaultTimeoutMs = Number.isFinite(configuredDefaultTimeout) && configuredDefaultTimeout >= 1_000
    ? Math.min(configuredDefaultTimeout, 600_000)
    : 120_000;
  let timeoutMs = defaultTimeoutMs;
  if (entry.timeoutMs !== undefined) {
    if (typeof entry.timeoutMs !== 'number' || !Number.isFinite(entry.timeoutMs) || entry.timeoutMs < 1_000 || entry.timeoutMs > 600_000) {
      throw new Error('workers[' + index + '].timeoutMs must be a number from 1000 to 600000.');
    }
    timeoutMs = entry.timeoutMs;
  }

  let apiKeyEnv = '';
  if (entry.apiKeyEnv !== undefined) {
    if (typeof entry.apiKeyEnv !== 'string' || !/^[A-Z][A-Z0-9_]{0,63}$/.test(entry.apiKeyEnv.trim())) {
      throw new Error('workers[' + index + '].apiKeyEnv must be an environment-variable name.');
    }
    apiKeyEnv = entry.apiKeyEnv.trim();
  }
  if (kind === 'cloud' && !apiKeyEnv) {
    throw new Error('workers[' + index + '] cloud workers must specify apiKeyEnv; secret values belong in the private .env.');
  }

  const apiKey = apiKeyEnv ? env[apiKeyEnv]?.trim() || '' : '';
  const configured = !apiKeyEnv || Boolean(apiKey);

  return {
    id,
    name,
    kind,
    baseUrl,
    model,
    timeoutMs,
    apiKey,
    configured,
    ...(configured ? {} : { detail: 'Set ' + apiKeyEnv + ' in the private environment.' }),
  };
}

function readLegacyWorkers(env: Environment): OllamaWorkerRegistry {
  const workers: OllamaWorker[] = [];
  const localBaseUrl = env.OLLAMA_BASE_URL?.trim() || '';
  if (localBaseUrl) {
    try {
      workers.push(parseWorker({
        id: 'legacy-local',
        name: 'Ollama Local (legacy configuration)',
        kind: 'local',
        baseUrl: localBaseUrl,
        model: env.OLLAMA_LOCAL_MODEL?.trim() || env.OLLAMA_MODEL?.trim() || 'qwen3.5:0.8b',
      }, 0, env));
    } catch (error) {
      return {
        workers: [],
        error: error instanceof Error ? 'Legacy Ollama configuration: ' + error.message : 'Legacy Ollama configuration is invalid.',
      };
    }
  }

  if (env.OLLAMA_API_KEY?.trim()) {
    try {
      workers.push(parseWorker({
        id: 'legacy-cloud',
        name: 'Ollama Cloud (legacy configuration)',
        kind: 'cloud',
        baseUrl: 'https://ollama.com',
        model: env.OLLAMA_CLOUD_MODEL?.trim() || 'gemma4:31b',
        apiKeyEnv: 'OLLAMA_API_KEY',
      }, workers.length, env));
    } catch (error) {
      return {
        workers: [],
        error: error instanceof Error ? 'Legacy Ollama configuration: ' + error.message : 'Legacy Ollama configuration is invalid.',
      };
    }
  }

  return { workers, error: null };
}

/**
 * Reads the ordered worker registry. API keys are referenced by environment-variable
 * name and are resolved server-side; they are never included in worker status objects.
 *
 * When OLLAMA_WORKERS is absent, legacy OLLAMA_BASE_URL / OLLAMA_LOCAL_MODEL and
 * OLLAMA_API_KEY / OLLAMA_CLOUD_MODEL values remain supported during migration.
 */
export function readOllamaWorkerRegistry(env: Environment = process.env): OllamaWorkerRegistry {
  const raw = env.OLLAMA_WORKERS?.trim() || '';
  if (!raw) return readLegacyWorkers(env);

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error('OLLAMA_WORKERS must be a JSON array.');
    }
    if (parsed.length > 12) {
      throw new Error('OLLAMA_WORKERS may contain at most 12 workers.');
    }

    const workers = parsed.map((entry, index) => parseWorker(entry, index, env));
    const ids = new Set<string>();
    for (const worker of workers) {
      if (ids.has(worker.id)) throw new Error('Worker IDs must be unique: ' + worker.id + '.');
      ids.add(worker.id);
    }
    return { workers, error: null };
  } catch (error) {
    return {
      workers: [],
      error: error instanceof Error ? error.message : 'OLLAMA_WORKERS is invalid.',
    };
  }
}

export function getEligibleOllamaWorkers(
  workers: readonly OllamaWorker[],
  connectivity: 'unknown' | 'online' | 'offline'
): OllamaWorker[] {
  return workers.filter((worker) =>
    worker.configured && (connectivity !== 'offline' || worker.kind === 'local')
  );
}

/**
 * Applies an explicit worker selection or priority list to the eligible registry.
 * A string selection is intentionally exclusive for Manual mode: it returns at
 * most that one worker and never substitutes another worker on failure/unavailability.
 */
export function getOllamaWorkersForRequest(
  workers: readonly OllamaWorker[],
  connectivity: 'unknown' | 'online' | 'offline',
  selection?: string | readonly string[]
): OllamaWorker[] {
  const eligible = getEligibleOllamaWorkers(workers, connectivity);
  if (typeof selection === 'string') {
    return eligible.filter((worker) => worker.id === selection);
  }
  if (Array.isArray(selection)) {
    const priority = new Map(selection.map((id, index) => [id, index]));
    return eligible
      .filter((worker) => priority.has(worker.id))
      .sort((a, b) =>
        (priority.get(a.id) ?? Number.MAX_SAFE_INTEGER)
        - (priority.get(b.id) ?? Number.MAX_SAFE_INTEGER)
      );
  }
  return eligible;
}

export function toOllamaWorkerStatus(worker: OllamaWorker): OllamaWorkerStatus {
  return {
    id: worker.id,
    name: worker.name,
    kind: worker.kind,
    baseUrl: worker.baseUrl,
    model: worker.model,
    configured: worker.configured,
    ...(worker.detail ? { detail: worker.detail } : {}),
  };
}

export function getOllamaChatEndpoint(baseUrl: string): string {
  const normalized = baseUrl.replace(/\/+$/, '');
  const apiBase = /\/api$/i.test(normalized) ? normalized : normalized + '/api';
  return apiBase + '/chat';
}
