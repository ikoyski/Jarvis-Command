import type { SentinelUiEvent } from './types.ts';

type Listener = (event: SentinelUiEvent) => void;

const listeners = new Set<Listener>();

export function publishSentinelEvent(event: SentinelUiEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (error) {
      console.warn('Sentinel event listener failed:', error);
    }
  }
}

export function subscribeSentinelEvents(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function createSentinelEvent(
  event: Omit<SentinelUiEvent, 'id' | 'timestamp'>
): SentinelUiEvent {
  return {
    ...event,
    id: `sentinel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
  };
}
