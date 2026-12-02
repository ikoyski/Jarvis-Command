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
