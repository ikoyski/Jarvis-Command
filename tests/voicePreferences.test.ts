import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_VOICE_ID } from '../src/config/voices.ts';
import {
  normalizeSelectedVoiceId,
  persistSelectedVoiceId,
  readSelectedVoiceId,
  SELECTED_VOICE_STORAGE_KEY,
} from '../src/config/voicePreferences.ts';

function createMemoryStorage(initialValue?: string) {
  const values = new Map<string, string>();
  if (initialValue !== undefined) values.set(SELECTED_VOICE_STORAGE_KEY, initialValue);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

test('selected voice preference restores a valid non-default persona', () => {
  const storage = createMemoryStorage('british-female');

  assert.equal(readSelectedVoiceId(storage), 'british-female');
});

test('unknown or malformed persisted voice IDs fall back to the default persona', () => {
  assert.equal(readSelectedVoiceId(createMemoryStorage('removed-persona')), DEFAULT_VOICE_ID);
  assert.equal(normalizeSelectedVoiceId(null), DEFAULT_VOICE_ID);
  assert.equal(normalizeSelectedVoiceId(123), DEFAULT_VOICE_ID);
});

test('selected voice preference persists validated persona IDs', () => {
  const storage = createMemoryStorage();

  persistSelectedVoiceId(storage, 'british-female');

  assert.equal(storage.getItem(SELECTED_VOICE_STORAGE_KEY), 'british-female');
  assert.equal(readSelectedVoiceId(storage), 'british-female');
});

test('invalid selected voice IDs cannot overwrite a valid preference', () => {
  const storage = createMemoryStorage('british-female');

  persistSelectedVoiceId(storage, 'not-a-voice');

  assert.equal(storage.getItem(SELECTED_VOICE_STORAGE_KEY), DEFAULT_VOICE_ID);
});

test('storage exceptions do not prevent Voice Studio from using the default persona', () => {
  const unavailableStorage = {
    getItem() { throw new Error('Storage is blocked'); },
    setItem() { throw new Error('Storage is blocked'); },
  };

  assert.equal(readSelectedVoiceId(unavailableStorage), DEFAULT_VOICE_ID);
  assert.doesNotThrow(() => persistSelectedVoiceId(unavailableStorage, 'british-female'));
  assert.equal(readSelectedVoiceId(null), DEFAULT_VOICE_ID);
});
