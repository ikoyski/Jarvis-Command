import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isFollowUpWindowExpired,
  OPEN_CONVO_FOLLOW_UP_WINDOW_MS,
} from '../src/hooks/continuousSessionState.ts';

test('Open Convo follow-up window is eight seconds', () => {
  assert.equal(OPEN_CONVO_FOLLOW_UP_WINDOW_MS, 8_000);
});

test('follow-up window remains open before its deadline', () => {
  assert.equal(isFollowUpWindowExpired(10_000, 9_999, false), false);
});

test('follow-up window expires at its deadline when no speech has started', () => {
  assert.equal(isFollowUpWindowExpired(10_000, 10_000, false), true);
  assert.equal(isFollowUpWindowExpired(10_000, 10_500, false), true);
});

test('speech that starts within the window is allowed to finish after the deadline', () => {
  assert.equal(isFollowUpWindowExpired(10_000, 15_000, true), false);
});

test('a missing deadline does not expire', () => {
  assert.equal(isFollowUpWindowExpired(null, 15_000, false), false);
});
