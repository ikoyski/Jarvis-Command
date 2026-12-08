import { DEFAULT_VOICE_ID, VOICE_PERSONAS } from './voices.ts';

export const SELECTED_VOICE_STORAGE_KEY = 'jarvis-selected-voice';

type StorageReader = Pick<Storage, 'getItem'>;
type StorageWriter = Pick<Storage, 'setItem'>;

/** Accept only persona IDs from the current catalog; stale IDs fall back safely. */
export function normalizeSelectedVoiceId(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_VOICE_ID;
  return VOICE_PERSONAS.some((persona) => persona.id === value)
    ? value
    : DEFAULT_VOICE_ID;
}

/** Read the selected persona without allowing browser-storage failures to break startup. */
export function readSelectedVoiceId(storage?: StorageReader | null): string {
  try {
    return normalizeSelectedVoiceId(storage?.getItem(SELECTED_VOICE_STORAGE_KEY));
  } catch {
    return DEFAULT_VOICE_ID;
  }
}

/** Persist only a known persona ID. Storage failures leave the current in-memory choice intact. */
export function persistSelectedVoiceId(
  storage: StorageWriter | null | undefined,
  voiceId: unknown
): void {
  try {
    storage?.setItem(SELECTED_VOICE_STORAGE_KEY, normalizeSelectedVoiceId(voiceId));
  } catch {
    // Browser privacy settings or storage quotas may prevent persistence.
  }
}
