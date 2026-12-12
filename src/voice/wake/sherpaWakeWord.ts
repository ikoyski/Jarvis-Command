import {
  createKeywordSpotter,
  type KeywordEntry,
  type KeywordSpotter,
  type KWSModelPack,
} from '@sherpaw/kws';
import type { WakePhraseSettings } from '../../config/wakePhrase.ts';
import { normalizeWakePhraseSettings } from '../../config/wakePhrase.ts';

export const SHERPA_WAKE_SAMPLE_RATE = 16_000;

const MODEL_ID = 'sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20';
const MODEL_REVISION = '1770a4b22db32184c110ac43c601db17cc9c93f8';
const MODEL_BASE_URL =
  `https://huggingface.co/moeru-ai/${MODEL_ID}/resolve/${MODEL_REVISION}/install/bin/wasm`;

let modelPackPromise: Promise<KWSModelPack> | null = null;

export interface WakeWordAudioListener {
  /** Wait for frames already submitted to the worker to finish decoding. */
  flush(): Promise<void>;
  dispose(): void;
}

/**
 * The first local implementation deliberately supports the default Jarvis name only.
 * Arbitrary names require phoneme/token conversion or a separately prepared vocabulary.
 */
export function isLocalWakePhraseSupported(settings: WakePhraseSettings): boolean {
  const normalized = normalizeWakePhraseSettings(settings);
  return normalized.assistantName.trim().toLocaleLowerCase() === 'jarvis'
    && normalized.aliases.length === 0;
}

/** Returns CMU-style phone tokens understood by the sherpa-onnx zh-en KWS model. */
export function buildJarvisWakeKeywords(settings: WakePhraseSettings): KeywordEntry[] {
  const normalized = normalizeWakePhraseSettings(settings);
  if (!isLocalWakePhraseSupported(normalized)) {
    throw new Error(
      'Local Open Convo wake detection currently supports the default Jarvis name without aliases. ' +
      'Custom names and aliases remain available with Push-to-Talk.'
    );
  }

  const jarvis = ['JH', 'AA1', 'R', 'V', 'IH0', 'S'];
  const matches: Array<{ tokens: string[] }> = [{ tokens: jarvis }];

  if (normalized.allowHeyPrefix) {
    matches.push({ tokens: ['HH', 'EY1', ...jarvis] });
  }
  if (normalized.allowOkayPrefix) {
    matches.push({ tokens: ['OW2', 'K', 'EY1', ...jarvis] });
  }

  return [{
    label: 'Jarvis',
    matches,
    score: 1.5,
    threshold: 0.25,
  }];
}

async function fetchModelPack(): Promise<KWSModelPack> {
  const [dataResponse, metadataResponse] = await Promise.all([
    fetch(`${MODEL_BASE_URL}/preload.data`, { cache: 'force-cache' }),
    fetch(`${MODEL_BASE_URL}/preload.js.metadata`, { cache: 'force-cache' }),
  ]);

  if (!dataResponse.ok) {
    throw new Error(`Unable to download the local wake-word model (HTTP ${dataResponse.status}).`);
  }
  if (!metadataResponse.ok) {
    throw new Error(`Unable to download wake-word model metadata (HTTP ${metadataResponse.status}).`);
  }

  const [data, metadata] = await Promise.all([
    dataResponse.arrayBuffer(),
    metadataResponse.json() as Promise<KWSModelPack['metadata']>,
  ]);

  if (metadata.remote_package_size && data.byteLength !== metadata.remote_package_size) {
    throw new Error('The downloaded wake-word model is incomplete. Please retry.');
  }

  return { data, metadata };
}

async function loadModelPack(): Promise<KWSModelPack> {
  if (!modelPackPromise) {
    modelPackPromise = fetchModelPack();
  }

  try {
    return await modelPackPromise;
  } catch (error) {
    modelPackPromise = null;
    throw error;
  }
}

export async function createJarvisWakeWordDetector(
  settings: WakePhraseSettings,
  signal: AbortSignal
): Promise<KeywordSpotter> {
  const keywords = buildJarvisWakeKeywords(settings);
  const model = await loadModelPack();
  signal.throwIfAborted();

  return createKeywordSpotter({
    model,
    keywords,
    maxActivePaths: 8,
    maxPendingAudio: 4,
    signal,
  });
}

/**
 * Convert one microphone block to the model's 16 kHz mono input using area averaging.
 * The caller owns the source buffer; the returned array is a new buffer.
 */
export function resampleMonoAudio(
  input: Float32Array,
  inputSampleRate: number,
  outputSampleRate = SHERPA_WAKE_SAMPLE_RATE
): Float32Array {
  if (!Number.isFinite(inputSampleRate) || inputSampleRate <= 0) {
    throw new RangeError('Input audio sample rate must be positive.');
  }
  if (!Number.isFinite(outputSampleRate) || outputSampleRate <= 0) {
    throw new RangeError('Output audio sample rate must be positive.');
  }
  if (input.length === 0) return new Float32Array(0);
  if (inputSampleRate === outputSampleRate) return new Float32Array(input);

  const ratio = inputSampleRate / outputSampleRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(outputLength);

  for (let outputIndex = 0; outputIndex < outputLength; outputIndex++) {
    const start = outputIndex * ratio;
    const end = Math.min(input.length, (outputIndex + 1) * ratio);
    const firstInputIndex = Math.floor(start);
    const lastInputIndex = Math.ceil(end);
    let weightedSum = 0;
    let totalWeight = 0;

    for (let inputIndex = firstInputIndex; inputIndex < lastInputIndex; inputIndex++) {
      const overlap = Math.max(
        0,
        Math.min(end, inputIndex + 1) - Math.max(start, inputIndex)
      );
      weightedSum += input[inputIndex] * overlap;
      totalWeight += overlap;
    }

    output[outputIndex] = totalWeight > 0 ? weightedSum / totalWeight : 0;
  }

  return output;
}

/**
 * Attaches KWS to the already-open microphone source. A zero-gain output keeps
 * ScriptProcessor active without monitoring microphone audio through speakers.
 */
export function connectSherpaWakeWordAudio(
  context: AudioContext,
  source: MediaStreamAudioSourceNode,
  detector: KeywordSpotter,
  onDetected: (label: string) => void,
  onError: (error: Error) => void
): WakeWordAudioListener {
  const processor = context.createScriptProcessor(4096, 1, 1);
  const silentGain = context.createGain();
  silentGain.gain.value = 0;

  let active = true;
  let pendingFrames = 0;
  const pendingTasks = new Set<Promise<void>>();

  const cleanup = () => {
    if (!active) return;
    active = false;
    processor.onaudioprocess = null;
    try { source.disconnect(processor); } catch { /* already disconnected */ }
    try { processor.disconnect(); } catch { /* already disconnected */ }
    try { silentGain.disconnect(); } catch { /* already disconnected */ }
    detector.dispose();
  };

  processor.onaudioprocess = (event) => {
    if (!active || pendingFrames >= 4) return;

    const input = event.inputBuffer.getChannelData(0);
    const samples = resampleMonoAudio(input, context.sampleRate);
    if (!samples.length) return;

    pendingFrames++;
    const task = detector.processAudio(samples, SHERPA_WAKE_SAMPLE_RATE)
      .then((detections) => {
        if (!active || detections.length === 0) return;
        const label = detections[0].label;
        cleanup();
        onDetected(label);
      })
      .catch((error: unknown) => {
        if (!active) return;
        cleanup();
        onError(error instanceof Error ? error : new Error('Local wake-word processing failed.'));
      })
      .finally(() => {
        pendingFrames = Math.max(0, pendingFrames - 1);
      });
    pendingTasks.add(task);
    void task.finally(() => pendingTasks.delete(task));
  };

  try {
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(context.destination);
  } catch (error) {
    cleanup();
    throw error instanceof Error ? error : new Error('Unable to connect local wake-word audio processing.');
  }

  return {
    async flush() {
      const pending = Array.from(pendingTasks);
      if (pending.length > 0) await Promise.allSettled(pending);
    },
    dispose: cleanup,
  };
}
