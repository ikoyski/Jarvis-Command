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

/** Duration of the post-response period in which Open Convo accepts follow-ups. */
export const OPEN_CONVO_FOLLOW_UP_WINDOW_MS = 8_000;

/**
 * The follow-up window expires only while waiting for speech to begin.
 * Once speech starts, the utterance is allowed to finish normally.
 */
export function isFollowUpWindowExpired(
  deadline: number | null,
  now: number,
  speechDetected: boolean
): boolean {
  return deadline !== null && !speechDetected && now >= deadline;
}
