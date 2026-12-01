export type AiProviderId =
  | 'claude-code-cli'
  | 'openrouter-claude'
  | 'ollama-local'
  | 'ollama-cloud'
  | 'anthropic-api'
  | 'gemini-mcp';

export const DEFAULT_AUTO_AI_PROVIDER_ORDER: AiProviderId[] = [
  'claude-code-cli',
  'openrouter-claude',
  'ollama-local',
  'ollama-cloud',
  'anthropic-api',
  'gemini-mcp',
];

const AI_PROVIDER_IDS = new Set<AiProviderId>(DEFAULT_AUTO_AI_PROVIDER_ORDER);

export function normalizeAiProviderOrder(value: unknown): AiProviderId[] {
  const requested = Array.isArray(value) ? value.filter((item): item is AiProviderId =>
    typeof item === 'string' && AI_PROVIDER_IDS.has(item as AiProviderId)) : [];
  return [...new Set([...requested, ...DEFAULT_AUTO_AI_PROVIDER_ORDER])];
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