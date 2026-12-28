export type AiProviderId =
  | 'claude-code-cli'
  | 'openrouter-claude'
  | 'ollama'
  | 'anthropic-api'
  | 'gemini-mcp';

export const DEFAULT_AUTO_AI_PROVIDER_ORDER: AiProviderId[] = [
  'claude-code-cli',
  'openrouter-claude',
  'ollama',
  'anthropic-api',
  'gemini-mcp',
];

const AI_PROVIDER_IDS = new Set<AiProviderId>(DEFAULT_AUTO_AI_PROVIDER_ORDER);

function migrateLegacyOllamaProviderId(value: unknown): unknown {
  return value === 'ollama-local' || value === 'ollama-cloud' || value === 'ollama-lan'
    ? 'ollama'
    : value;
}

export function normalizeAiProviderOrder(value: unknown): AiProviderId[] {
  const requested = Array.isArray(value)
    ? value
        .map(migrateLegacyOllamaProviderId)
        .filter((item): item is AiProviderId =>
          typeof item === 'string' && AI_PROVIDER_IDS.has(item as AiProviderId))
    : [];
  return [...new Set([...requested, ...DEFAULT_AUTO_AI_PROVIDER_ORDER])];
}

/**
 * Collapses the former separate Ollama modes into the single worker-routed
 * Ollama provider while preserving each browser's other provider priorities.
 */
export function migrateLegacyOllamaPreferences(storage: {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}): void {
  const versionKey = 'jarvis-ollama-routing-version';
  if (storage.getItem(versionKey) === '3') return;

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
  storage.setItem(versionKey, '3');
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
