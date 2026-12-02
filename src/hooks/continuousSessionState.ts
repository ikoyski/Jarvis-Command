import type { AssistantActivityState } from '../components/AcousticCore.tsx';

/**
 * Ending Open Convo ends microphone capture and future turns. It must not
 * erase the current activity while an assistant turn or its audio response
 * is still in progress.
 */
export function activityStateAfterEndingContinuousSession(
  current: AssistantActivityState
): AssistantActivityState {
  return current === 'thinking' || current === 'speaking' ? current : 'idle';
}

/**
 * A pending microphone request may resolve after the user ends the session.
 * Only the session that initiated it may proceed to create a recorder.
 */
export function isContinuousSessionStartCurrent(
  expectedGeneration: number | null,
  sessionActive: boolean,
  currentGeneration: number
): boolean {
  return expectedGeneration === null ||
    (sessionActive && expectedGeneration === currentGeneration);
}
