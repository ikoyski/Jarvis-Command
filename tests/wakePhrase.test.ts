import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_WAKE_PHRASE_SETTINGS,
  matchWakePhrase,
  normalizeWakePhraseSettings,
} from '../src/config/wakePhrase.ts';

test('custom assistant names match case-insensitively and preserve the command text', () => {
  const settings = normalizeWakePhraseSettings({
    enabled: true,
    assistantName: 'Optimus',
  });

  assert.deepEqual(matchWakePhrase('OPTIMUS, Show all cameras!', settings), {
    matched: true,
    command: 'Show all cameras!',
    matchedName: 'Optimus',
  });
});

test('Hey and Okay prefixes are optional and punctuation is ignored', () => {
  const settings = normalizeWakePhraseSettings({
    enabled: true,
    assistantName: 'Computer',
  });

  assert.equal(matchWakePhrase('Hey, Computer — turn on the lights', settings).command,
    'turn on the lights');
  assert.equal(matchWakePhrase('Okay Computer: check host telemetry', settings).command,
    'check host telemetry');
  assert.equal(matchWakePhrase('Computer, open the dashboard', settings).matched, true);
});

test('configured aliases are accepted with the same prefix rules', () => {
  const settings = normalizeWakePhraseSettings({
    enabled: true,
    assistantName: 'Bob',
    aliases: ['Friday', 'Alfred'],
  });

  assert.deepEqual(matchWakePhrase('Hey Alfred, show the front gate camera', settings), {
    matched: true,
    command: 'show the front gate camera',
    matchedName: 'Alfred',
  });
  assert.equal(matchWakePhrase('Friday, what is the weather?', settings).matched, true);
});

test('a name later in a sentence does not activate the assistant', () => {
  const settings = normalizeWakePhraseSettings({
    enabled: true,
    assistantName: 'Jarvis',
  });

  const result = matchWakePhrase('Please ask Jarvis to show all cameras', settings);
  assert.equal(result.matched, false);
  assert.equal(result.command, 'Please ask Jarvis to show all cameras');
});

test('prefixes can be disabled independently', () => {
  const settings = normalizeWakePhraseSettings({
    enabled: true,
    assistantName: 'Bob',
    allowHeyPrefix: false,
    allowOkayPrefix: false,
  });

  assert.equal(matchWakePhrase('Hey Bob, proceed', settings).matched, false);
  assert.equal(matchWakePhrase('Okay Bob, proceed', settings).matched, false);
  assert.equal(matchWakePhrase('Bob, proceed', settings).matched, true);
});

test('wake phrase alone activates the session without producing an empty command', () => {
  const settings = normalizeWakePhraseSettings({
    enabled: true,
    assistantName: 'Jarvis',
  });

  assert.deepEqual(matchWakePhrase('Jarvis.', settings), {
    matched: true,
    command: '',
    matchedName: 'Jarvis',
  });
});

test('settings normalization falls back safely and limits aliases', () => {
  assert.deepEqual(normalizeWakePhraseSettings(null), DEFAULT_WAKE_PHRASE_SETTINGS);

  const settings = normalizeWakePhraseSettings({
    enabled: true,
    assistantName: '   ',
    aliases: ['Jarvis', 'Bob', 'Computer', 'Optimus', 'Friday', 'Alfred', 'E.D.I.T.H.'],
  });

  assert.equal(settings.assistantName, 'Jarvis');
  assert.deepEqual(settings.aliases, ['Bob', 'Computer', 'Optimus', 'Friday', 'Alfred']);
  assert.equal(settings.enabled, true);
});
