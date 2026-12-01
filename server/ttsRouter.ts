import { TtsQuotaError, isGeminiTtsConfigured, synthesizePersonaSpeech } from './geminiClient.ts';
import { normalizeTtsProviderOrder } from '../src/types/providers.ts';
import type { TtsProviderCatalog, TtsProviderId, TtsRoutingMode, TtsProviderVoice } from '../src/types/providers.ts';
import type { PrebuiltVoiceName } from '../src/types/assistant.ts';

const ELEVENLABS_API_BASE = 'https://api.elevenlabs.io';
const ELEVENLABS_DEFAULT_MODEL = 'eleven_multilingual_v2';
function getElevenLabsKey(): string { return process.env.ELEVENLABS_API_KEY?.trim() || ''; }
function getElevenLabsModel(): string { return process.env.ELEVENLABS_MODEL_ID?.trim() || ELEVENLABS_DEFAULT_MODEL; }

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 20000): Promise<Response> {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { return await fetch(url, { ...init, signal: controller.signal }); } finally { clearTimeout(timer); }
}
function safeProviderError(value: string): string { return value.replace(/\s+/g, ' ').trim().slice(0, 700); }

async function fetchElevenLabsVoices(): Promise<TtsProviderVoice[]> {
  const apiKey = getElevenLabsKey(); if (!apiKey) return [];
  const response = await fetchWithTimeout(ELEVENLABS_API_BASE + '/v2/voices?page_size=100', { headers: { 'xi-api-key': apiKey, Accept: 'application/json' } }, 15000);
  if (!response.ok) { const detail = safeProviderError(await response.text()); throw new Error('ElevenLabs voice catalog request failed (' + response.status + ')' + (detail ? ': ' + detail : '')); }
  const payload = await response.json() as { voices?: Array<{ voice_id?: string; name?: string; category?: string }> };
  return (payload.voices || []).filter(v => typeof v.voice_id === 'string' && typeof v.name === 'string')
    .map(v => ({ voiceId: v.voice_id as string, name: v.name as string, ...(v.category ? { category: v.category } : {}) }));
}

export async function getTtsProviderCatalog(): Promise<TtsProviderCatalog> {
  const elevenLabsConfigured = Boolean(getElevenLabsKey()); const geminiConfigured = isGeminiTtsConfigured();
  let elevenLabsVoices: TtsProviderVoice[] = [];
  let elevenLabsState: 'configured' | 'not-configured' | 'error' = elevenLabsConfigured ? 'configured' : 'not-configured';
  let elevenLabsError: string | undefined;
  if (elevenLabsConfigured) { try { elevenLabsVoices = await fetchElevenLabsVoices(); } catch (error) { elevenLabsState = 'error'; elevenLabsError = safeProviderError(error instanceof Error ? error.message : String(error)); } }
  return {
    providers: [
      { id: 'elevenlabs', name: 'ElevenLabs', configured: elevenLabsConfigured, state: elevenLabsState, ...(elevenLabsError ? { detail: 'Credential present, but provider test failed.' } : {}) },
      { id: 'gemini', name: 'Gemini TTS', configured: geminiConfigured, state: geminiConfigured ? 'configured' : 'not-configured', ...(geminiConfigured ? { detail: 'Credential configured; tested when speech is generated.' } : {}) },
    ],
    elevenLabsVoices, elevenLabsDefaultVoiceId: process.env.ELEVENLABS_VOICE_ID?.trim() || '', elevenLabsModelId: getElevenLabsModel(),
    ...(elevenLabsError ? { elevenLabsError } : {}),
  };
}

async function synthesizeElevenLabs(params: { text: string; voiceId?: string }): Promise<{ base64Wav: string; mimeType: string }> {
  const apiKey = getElevenLabsKey(); if (!apiKey) throw new Error('ELEVENLABS_API_KEY is not configured in server secrets.');
  const voiceId = params.voiceId?.trim() || process.env.ELEVENLABS_VOICE_ID?.trim() || '';
  if (!voiceId) throw new Error('Select an ElevenLabs voice in Voice Studio or set ELEVENLABS_VOICE_ID.');
  const response = await fetchWithTimeout(ELEVENLABS_API_BASE + '/v1/text-to-speech/' + encodeURIComponent(voiceId) + '?output_format=mp3_44100_128',
    { method: 'POST', headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text: params.text, model_id: getElevenLabsModel(), voice_settings: { stability: 0.5, similarity_boost: 0.75 } }) }, 45000);
  if (!response.ok) { const detail = safeProviderError(await response.text()); throw new Error('ElevenLabs TTS failed (' + response.status + ')' + (detail ? ': ' + detail : '')); }
  const audio = Buffer.from(await response.arrayBuffer()); if (!audio.length) throw new Error('ElevenLabs returned an empty audio response.');
  return { base64Wav: audio.toString('base64'), mimeType: response.headers.get('content-type') || 'audio/mpeg' };
}

export async function synthesizeSpeechWithRouter(params: { text: string; provider?: TtsRoutingMode; providerOrder?: unknown; elevenLabsVoiceId?: string; prebuiltVoice: PrebuiltVoiceName; stylePrompt: string; }): Promise<{ base64Wav: string; mimeType: string; providerUsed: TtsProviderId }> {
  const cleanText = params.text.trim().slice(0, 1500); if (!cleanText) throw new Error('Cannot synthesize empty text.');
  const mode: TtsRoutingMode = params.provider === 'elevenlabs' || params.provider === 'gemini' ? params.provider : 'auto';
  const order = mode === 'auto' ? normalizeTtsProviderOrder(params.providerOrder) : [mode];
  const configured = { elevenlabs: Boolean(getElevenLabsKey()), gemini: isGeminiTtsConfigured() }; const errors: string[] = [];
  for (const provider of order) {
    if (!configured[provider]) { const message = (provider === 'elevenlabs' ? 'ElevenLabs' : 'Gemini TTS') + ' is not configured.'; if (mode !== 'auto') throw new Error(message); errors.push(message); continue; }
    try {
      const audio = provider === 'elevenlabs' ? await synthesizeElevenLabs({ text: cleanText, voiceId: params.elevenLabsVoiceId })
        : await synthesizePersonaSpeech({ text: cleanText, prebuiltVoice: params.prebuiltVoice, stylePrompt: params.stylePrompt });
      return { ...audio, providerUsed: provider };
    } catch (error) {
      if (mode !== 'auto') throw error; const message = error instanceof Error ? error.message : String(error);
      errors.push((provider === 'elevenlabs' ? 'ElevenLabs' : 'Gemini TTS') + ': ' + safeProviderError(message));
      if (error instanceof TtsQuotaError) errors[errors.length - 1] = error.message;
    }
  }
  throw new Error('All configured TTS providers failed. ' + errors.join(' | '));
}