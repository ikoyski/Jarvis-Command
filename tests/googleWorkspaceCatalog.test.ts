import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  GOOGLE_WORKSPACE_OAUTH_ISSUER,
  GOOGLE_WORKSPACE_SERVICES,
  getGoogleWorkspaceServiceById,
  getGoogleWorkspaceServiceForUrl,
  isGoogleWorkspaceServiceUrl,
} from '../src/config/googleWorkspace.ts';

test('Workspace catalog defines all nine generally available services with unique canonical endpoints', () => {
  assert.equal(GOOGLE_WORKSPACE_SERVICES.length, 9);
  assert.equal(new Set(GOOGLE_WORKSPACE_SERVICES.map((service) => service.id)).size, 9);
  assert.equal(new Set(GOOGLE_WORKSPACE_SERVICES.map((service) => service.endpoint)).size, 9);
  assert.equal(GOOGLE_WORKSPACE_OAUTH_ISSUER, 'https://accounts.google.com');

  for (const service of GOOGLE_WORKSPACE_SERVICES) {
    assert.equal(getGoogleWorkspaceServiceForUrl(service.endpoint)?.id, service.id);
    assert.equal(isGoogleWorkspaceServiceUrl(service.endpoint), true);
    assert.ok(service.scopes.length > 0, `${service.id} must have an explicit scope preset`);
  }
});

test('Workspace URL resolution rejects non-canonical, non-HTTPS, and nonstandard-port endpoints', () => {
  assert.equal(getGoogleWorkspaceServiceForUrl('http://gmailmcp.googleapis.com/mcp/v1'), undefined);
  assert.equal(getGoogleWorkspaceServiceForUrl('https://gmailmcp.googleapis.com:8443/mcp/v1'), undefined);
  assert.equal(getGoogleWorkspaceServiceForUrl('https://gmailmcp.googleapis.com/mcp/v1?redirect=1'), undefined);
  assert.equal(getGoogleWorkspaceServiceForUrl('https://gmailmcp.googleapis.com/mcp/v1self'), undefined);
  assert.equal(getGoogleWorkspaceServiceForUrl('https://user:pass@gmailmcp.googleapis.com/mcp/v1'), undefined);
  assert.equal(getGoogleWorkspaceServiceForUrl('https://example.com/mcp/v1'), undefined);
});

test('Calendar and Chat presets retain their additional service-specific safeguards', () => {
  const calendar = getGoogleWorkspaceServiceById('calendar');
  assert.deepEqual(calendar.scopes, [
    'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
    'https://www.googleapis.com/auth/calendar.events.freebusy',
    'https://www.googleapis.com/auth/calendar.events.readonly',
    'https://www.googleapis.com/auth/calendar.events',
  ]);

  const chat = getGoogleWorkspaceServiceById('chat');
  assert.match(chat.setupNote || '', /configured Google Chat app/i);
});
