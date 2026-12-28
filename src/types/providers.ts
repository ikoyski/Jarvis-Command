export type AiProviderId =
  | 'claude-code-cli'
  | 'openrouter-claude'
  | 'ollama'
  | 'anthropic-api'
  | 'gemini-mcp';

export type AutoAiProviderId =
  | Exclude<AiProviderId, 'ollama'>
  | 'ollama'
  | `ollama-worker:${string}`;

export const DEFAULT_AUTO_AI_PROVIDER_ORDER: AiProviderId[] = [
  'claude-code-cli',
  'openrouter-claude',
  'ollama',
  'anthropic-api',
  'gemini-mcp',
];

const AI_PROVIDER_IDS = new Set<AiProviderId>(DEFAULT_AUTO_AI_PROVIDER_ORDER);
const OLLAMA_WORKER_ROUTE_PREFIX = 'ollama-worker:';

export function getOllamaWorkerRouteId(workerId: string): AutoAiProviderId {
  return (OLLAMA_WORKER_ROUTE_PREFIX + workerId) as AutoAiProviderId;
}

export function getOllamaWorkerIdFromRoute(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith(OLLAMA_WORKER_ROUTE_PREFIX)) return null;
  const workerId = value.slice(OLLAMA_WORKER_ROUTE_PREFIX.length);
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(workerId) ? workerId : null;
}

function migrateLegacyOllamaProviderId(value: unknown): unknown {
  return value === 'ollama-local' || value === 'ollama-cloud' || value === 'ollama-lan'
    ? 'ollama'
    : value;
}

/**
 * Normalizes the combined Auto routing list. The former single Ollama entry is
 * expanded in place into the configured worker entries, preserving the user's
 * position for Ollama relative to other providers.
 */
export function normalizeAiProviderOrder(
  value: unknown,
  ollamaWorkerIds?: string[]
): AutoAiProviderId[] {
  const knownWorkerIds = ollamaWorkerIds === undefined
    ? undefined
    : [...new Set(ollamaWorkerIds.filter((id) => /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id)))];
  const workerRoutes = (knownWorkerIds || []).map(getOllamaWorkerRouteId);
  const expandLegacyOllama = (): AutoAiProviderId[] =>
    workerRoutes.length > 0 ? workerRoutes : ['ollama'];

  const requested: AutoAiProviderId[] = [];
  if (Array.isArray(value)) {
    for (const raw of value) {
      const item = migrateLegacyOllamaProviderId(raw);
      if (item === 'ollama') {
        requested.push(...expandLegacyOllama());
        continue;
      }
      const workerId = getOllamaWorkerIdFromRoute(item);
      if (workerId) {
        if (knownWorkerIds === undefined || (knownWorkerIds.length > 0 && knownWorkerIds.includes(workerId))) {
          requested.push(getOllamaWorkerRouteId(workerId));
        }
        continue;
      }
      if (typeof item === 'string' && AI_PROVIDER_IDS.has(item as AiProviderId) && item !== 'ollama') {
        requested.push(item as AutoAiProviderId);
      }
    }
  }

  const defaults: AutoAiProviderId[] = DEFAULT_AUTO_AI_PROVIDER_ORDER.flatMap((provider) =>
    provider === 'ollama' ? expandLegacyOllama() : [provider]
  );
  return [...new Set([...requested, ...defaults])];
}

/**
 * Migrates the former separate Ollama modes into the worker-routed experience.
 * Existing Auto ordering keeps its Ollama position; configured workers are
 * expanded into individual entries after the registry is loaded.
 */
export function migrateLegacyOllamaPreferences(storage: {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}): void {
  const versionKey = 'jarvis-ollama-routing-version';
  if (storage.getItem(versionKey) === '4') return;

  const mode = storage.getItem('jarvis-engine-mode');
  if (mode === 'ollama-local' || mode === 'ollama-cloud' || mode === 'ollama-lan') {
    storage.setItem('jarvis-engine-mode', 'ollama');
  }

  const orderKey = 'jarvis-ai-provider-order';
  const rawOrder = storage.getItem(orderKey);
  if (rawOrder) {
    try {
      const parsed: unknown = JSON.parse(rawOrder);
      if (Array.isArray(parsed)) {
        storage.setItem(orderKey, JSON.stringify(normalizeAiProviderOrder(parsed)));
      }
    } catch {
      // Leave malformed preferences untouched; the normalizer restores defaults.
    }
  }
  storage.setItem(versionKey, '4');
}

export type TtsProviderId = 'elevenlabs' | 'gemini';
export type TtsRoutingMode = 'auto' | TtsProviderId;

export interface TtsRouterSettings { mode: TtsRoutingMode; priority: TtsProviderId[]; elevenLabsVoiceId: string; }

export const DEFAULT_TTS_ROUTER_SETTINGS: TtsRouterSettings = { mode: 'auto', priority: ['elevenlabs', 'gemini'], elevenLabsVoiceId: '' };

export function normalizeTtsProviderOrder(value: unknown): TtsProviderId[] {
  const allowed: TtsProviderId[] = ['elevenlabs', 'gemini'];
  const requested = Array.isArray(value) ? value.filter((item): item is TtsProviderId => allowed.includes(item as TtsProviderId)) : [];
  return [...new Set([...requested, ...allowed])];
}

export interface TtsProviderVoice { voiceId: string; name: string; category?: string; }
export interface TtsProviderInfo { id: TtsProviderId; name: string; configured: boolean; state: 'configured' | 'not-configured' | 'error'; detail?: string; }
export interface TtsProviderCatalog { providers: TtsProviderInfo[]; elevenLabsVoices: TtsProviderVoice[]; elevenLabsDefaultVoiceId: string; elevenLabsModelId: string; elevenLabsError?: string; }

/**
 * Converts persisted pre-standardization engine names into the current UI labels.
 * Internal provider IDs and stored request records are intentionally unchanged.
 */
export function normalizeAgentRuntimeLabel(label: string): string {
  const legacyExactLabels: Record<string, string> = {
    'Claude Code CLI': 'Claude Code CLI Agent',
    'Anthropic Claude API + MCP': 'Anthropic API Agent',
    'Gemini 4 + MCP Orchestrator': 'Gemini Agent (gemini-4-hydrogen)',
    'Gemini 3.1 Flash Lite + MCP Orchestrator': 'Gemini Agent (gemini-3.1-flash-lite)',
    'Gemini + MCP fallback (API key not configured)': 'Gemini Agent (API key not configured)',
  };
  const exactMatch = legacyExactLabels[label];
  if (exactMatch) return exactMatch;

  const legacyModelLabels: Array<[RegExp, string]> = [
    [/^Claude Code CLI \((.+)\)$/, 'Claude Code CLI Agent ($1)'],
    [/^OpenRouter \((.+)\)$/, 'OpenRouter Agent ($1)'],
    [/^Ollama (?:Local|Cloud|LAN)(?: Agent)? \((.+)\)$/, 'Ollama Agent ($1)'],
    [/^Ollama (?:Local|Cloud|LAN) Agent \((.+)\)$/, 'Ollama Agent ($1)'],
  ];

  for (const [pattern, replacement] of legacyModelLabels) {
    if (pattern.test(label)) return label.replace(pattern, replacement);
  }
  return label;
}
