import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildJarvisWakeKeywords,
  isLocalWakePhraseSupported,
  resampleMonoAudio,
} from '../src/voice/wake/sherpaWakeWord.ts';
import { DEFAULT_WAKE_PHRASE_SETTINGS, normalizeWakePhraseSettings } from '../src/config/wakePhrase.ts';

test('the default Jarvis name is supported for local Open Convo wake detection', () => {
  assert.equal(isLocalWakePhraseSupported(DEFAULT_WAKE_PHRASE_SETTINGS), true);
});

test('custom assistant names and aliases are not silently mapped to the Jarvis model', () => {
  assert.equal(isLocalWakePhraseSupported(normalizeWakePhraseSettings({
    enabled: true,
    assistantName: 'Computer',
  })), false);
  assert.equal(isLocalWakePhraseSupported(normalizeWakePhraseSettings({
    enabled: true,
    assistantName: 'Jarvis',
    aliases: ['Friday'],
  })), false);
});

test('Jarvis keyword variants respect Hey and Okay prefix settings', () => {
  const defaults = buildJarvisWakeKeywords(DEFAULT_WAKE_PHRASE_SETTINGS);
  assert.equal(defaults.length, 1);
  assert.deepEqual(defaults[0].matches.map((match) => match.tokens), [
    ['JH', 'AA1', 'R', 'V', 'IH0', 'S'],
    ['HH', 'EY1', 'JH', 'AA1', 'R', 'V', 'IH0', 'S'],
    ['OW2', 'K', 'EY1', 'JH', 'AA1', 'R', 'V', 'IH0', 'S'],
  ]);

  const noPrefixes = buildJarvisWakeKeywords(normalizeWakePhraseSettings({
    enabled: true,
    assistantName: 'Jarvis',
    allowHeyPrefix: false,
    allowOkayPrefix: false,
  }));
  assert.deepEqual(noPrefixes[0].matches.map((match) => match.tokens), [
    ['JH', 'AA1', 'R', 'V', 'IH0', 'S'],
  ]);
});

test('resampling converts 48 kHz audio to the expected 16 kHz frame length', () => {
  const input = new Float32Array(4_800).fill(0.25);
  const output = resampleMonoAudio(input, 48_000);
  assert.equal(output.length, 1_600);
  assert.ok(output.every((sample) => Math.abs(sample - 0.25) < 1e-6));
});

test('resampling copies audio when the input is already 16 kHz', () => {
  const input = new Float32Array([0.1, -0.2, 0.3]);
  const output = resampleMonoAudio(input, 16_000);
  assert.deepEqual(Array.from(output), Array.from(input));
  assert.notEqual(output, input);
});
