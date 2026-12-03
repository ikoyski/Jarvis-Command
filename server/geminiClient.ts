import { GoogleGenAI } from '@google/genai';
import type { PrebuiltVoiceName } from '../src/types/assistant.ts';

let cachedClient: GoogleGenAI | null = null;
let cachedBetaClient: GoogleGenAI | null = null;
let cachedTtsClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export function getGeminiBetaClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  if (!cachedBetaClient) {
    cachedBetaClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedBetaClient;
}

export function isGeminiTtsConfigured(): boolean {
  return Boolean(process.env.GEMINI_TTS_API_KEY?.trim());
}

export function getGeminiTtsClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_TTS_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_TTS_API_KEY is not configured. Set it explicitly; TTS does not fall back to GEMINI_API_KEY.');
  }
  if (!cachedTtsClient) {
    cachedTtsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedTtsClient;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

export function isTransientModelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT')
  );
}

export function formatApiErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as {
      error?: { code?: number; message?: string; status?: string };
    };
    if (parsed?.error?.message) {
      const code = parsed.error.code ? `(${parsed.error.code}) ` : '';
      return `${code}${parsed.error.message}`;
    }
  } catch {
    // Not raw JSON
  }
  return raw;
}

export async function withExponentialBackoff<T>(
  fn: () => Promise<T>,
  attempts = 3,
  baseDelayMs = 450
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i === attempts - 1 || !isTransientModelError(err)) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, i);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

export class TtsQuotaError extends Error {
  readonly statusCode = 429;
  readonly code = 'TTS_QUOTA_EXCEEDED';
  constructor(message: string) {
    super(message);
    this.name = 'TtsQuotaError';
  }
}

export function isDailyQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('exceeded your current quota') ||
    msg.includes('free_tier_requests') ||
    msg.includes('PerDay')
  );
}

const ttsAudioCache = new Map<string, { base64Wav: string; mimeType: string }>();

function setTtsCache(key: string, value: { base64Wav: string; mimeType: string }) {
  if (ttsAudioCache.size >= 64) {
    const oldestKey = ttsAudioCache.keys().next().value;
    if (oldestKey) ttsAudioCache.delete(oldestKey);
  }
  ttsAudioCache.set(key, value);
}

export async function synthesizePersonaSpeech(params: {
  text: string;
  prebuiltVoice: PrebuiltVoiceName;
  stylePrompt: string;
}): Promise<{ base64Wav: string; mimeType: string }> {
  const ai = getGeminiTtsClient();
  const cleanText = params.text.trim().slice(0, 1500);
  if (!cleanText) {
    throw new Error('Cannot synthesize empty text.');
  }

  const cacheKey = `${params.prebuiltVoice}::${params.stylePrompt.trim()}::${cleanText}`;
  const cached = ttsAudioCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const callTts = async (model: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts') =>
    ai.models.generateContent({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: cleanText,
              speechMetadata: {
                style: params.stylePrompt,
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: params.prebuiltVoice,
            },
          },
        },
      },
    });

  let response;
  try {
    response = await callTts('gemini-3.8-flash-tts');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isNotFound = msg.includes('404') || msg.includes('NOT_FOUND') || msg.includes('not found');
    if (!isTransientModelError(err) && !isNotFound) {
      throw new Error(formatApiErrorMessage(err));
    }
    try {
      response = isDailyQuotaError(err)
        ? await callTts('gemini-3.8-flash-lite-tts')
        : await withExponentialBackoff(() => callTts('gemini-3.8-flash-lite-tts'), 2, 400);
    } catch (fallbackErr) {
      if (isDailyQuotaError(fallbackErr)) {
        throw new TtsQuotaError(
          'Gemini TTS daily quota reached. Using browser speech fallback until the quota resets or the project quota/billing configuration changes.'
        );
      }
      throw new Error(formatApiErrorMessage(fallbackErr));
    }
  }

  const audioPart = response.candidates?.[0]?.content?.parts?.find(
    (part) => part.inlineData?.data
  );

  const base64Wav = audioPart?.inlineData?.data;
  if (!base64Wav) {
    throw new Error('TTS model did not return audio data.');
  }

  const result = {
    base64Wav,
    mimeType: audioPart?.inlineData?.mimeType || 'audio/wav',
  };
  setTtsCache(cacheKey, result);
  return result;
}

export async function transcribeAudioClip(params: {
  base64Audio: string;
  mimeType: string;
}): Promise<string> {
  const ai = getGeminiBetaClient();
  const candidateModels = [
    'gemini-3.5-transcribe',
    'gemini-3.1-flash-lite',
    'gemini-4-hydrogen',
  ] as const;

  let lastErr: unknown;
  for (const model of candidateModels) {
    try {
      const response = await withExponentialBackoff(
        () =>
          ai.models.generateContent({
            model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: params.mimeType,
                    data: params.base64Audio,
                  },
                },
                {
                  text: 'Transcribe the spoken user command accurately as plain text. Return only the spoken words with no commentary.',
                },
              ],
            },
          }),
        2,
        350
      );

      return (response.text ?? '').trim();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isModelNotFound =
        msg.includes('404') || msg.includes('NOT_FOUND') || msg.includes('not found');
      if (isModelNotFound || isTransientModelError(err)) {
        continue;
      }
      throw new Error(formatApiErrorMessage(err));
    }
  }

  throw new Error(formatApiErrorMessage(lastErr));
}
