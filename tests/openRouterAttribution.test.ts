import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getOpenRouterAttributionHeaders } from '../server/openRouterAttribution.ts';

test('OpenRouter attribution identifies Jarvis and hides it from public rankings', () => {
  assert.deepEqual(
    getOpenRouterAttributionHeaders({
      JARVIS_PUBLIC_URL: ' https://jarvis.example.com:8087 ',
    }),
    {
      'HTTP-Referer': 'https://jarvis.example.com:8087',
      'X-OpenRouter-Title': 'Jarvis Command',
      'X-OpenRouter-App-Visibility': 'hidden',
    }
  );
});

test('OpenRouter attribution does not invent a referer when the public URL is unset', () => {
  assert.deepEqual(
    getOpenRouterAttributionHeaders({ JARVIS_PUBLIC_URL: '' }),
    { 'X-OpenRouter-Title': 'Jarvis Command' }
  );
});
