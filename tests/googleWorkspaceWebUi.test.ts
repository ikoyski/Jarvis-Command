import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGoogleWorkspaceDashboard } from '../src/webui/googleWorkspace.ts';

test('Calendar dashboard keeps all-day dates, normalizes dateTime objects, and only accepts Google Calendar links', () => {
  const result = parseGoogleWorkspaceDashboard('calendar_dashboard', 'Calendar', 'Upcoming', {
    timeZone: 'Asia/Manila',
    view: 'week',
    selectedCalendarId: 'primary',
    calendars: [{ id: 'primary', name: 'Personal', primary: true }],
    events: [
      {
        id: 'all-day-1',
        calendarId: 'primary',
        summary: 'Holiday',
        start: { date: '2026-12-25' },
        end: { date: '2026-12-26' },
        htmlLink: 'https://calendar.google.com/calendar/event?eid=abc',
      },
      {
        id: 'timed-1',
        calendarId: 'primary',
        summary: 'Meeting',
        start: { dateTime: '2026-12-18T10:00:00+08:00' },
        end: { dateTime: '2026-12-18T11:00:00+08:00' },
        htmlLink: 'https://evil.example/calendar/event',
      },
      { id: 'missing-start', summary: 'Invalid event' },
    ],
  });

  assert.ok(result);
  assert.equal(result.kind, 'calendar_dashboard');
  if (result.kind !== 'calendar_dashboard') return;
  assert.equal(result.events.length, 2);
  assert.equal(result.events[0].allDay, true);
  assert.equal(result.events[0].start, '2026-12-25');
  assert.equal(result.events[0].end, '2026-12-26');
  assert.equal(result.events[0].htmlLink, 'https://calendar.google.com/calendar/event?eid=abc');
  assert.equal(result.events[1].start, '2026-12-18T10:00:00+08:00');
  assert.equal(result.events[1].htmlLink, undefined);
  assert.equal(result.selectedCalendarId, 'primary');
});

test('Gmail dashboard derives unread state, bounds thread content, and rejects non-Gmail links', () => {
  const longBody = 'x'.repeat(20000);
  const result = parseGoogleWorkspaceDashboard('gmail_dashboard', 'Gmail', 'Inbox', {
    folder: 'inbox',
    messages: [
      {
        id: 'thread-1',
        threadId: 'thread-1',
        sender: 'alerts@example.com',
        subject: 'Alert',
        date: '2026-12-18T08:00:00Z',
        snippet: 'Service alert',
        messageCount: 2,
        labels: ['INBOX', 'UNREAD'],
        viewUrl: 'https://mail.google.com/mail/u/0/#all/thread-1',
      },
      {
        id: 'thread-2',
        sender: 'sender@example.com',
        subject: 'Unsafe link',
        date: '2026-12-17T08:00:00Z',
        snippet: 'Preview',
        labels: [],
        viewUrl: 'https://evil.example/thread-2',
      },
    ],
    selectedThread: {
      id: 'thread-1',
      subject: 'Alert',
      messages: [{
        id: 'message-1',
        sender: 'alerts@example.com',
        subject: 'Alert',
        date: '2026-12-18T08:00:00Z',
        bodyText: longBody,
        attachments: [{ fileName: 'report.txt', mimeType: 'text/plain', sizeBytes: 1024 }],
      }],
    },
  });

  assert.ok(result);
  assert.equal(result.kind, 'gmail_dashboard');
  if (result.kind !== 'gmail_dashboard') return;
  assert.equal(result.messages[0].unread, true);
  assert.equal(result.messages[0].viewUrl, 'https://mail.google.com/mail/u/0/#all/thread-1');
  assert.equal(result.messages[1].viewUrl, undefined);
  assert.equal(result.selectedThread?.messages[0].bodyText.length, 16000);
  assert.equal(result.selectedThread?.messages[0].attachments[0].fileName, 'report.txt');
});

test('unknown Workspace dashboard kinds are not accepted', () => {
  assert.equal(parseGoogleWorkspaceDashboard('unknown', 'Unknown', '', {}), undefined);
});

test('Gmail dashboard accepts native Gmail MCP thread and draft resource shapes', () => {
  const result = parseGoogleWorkspaceDashboard('gmail_dashboard', 'Gmail', 'Inbox', {
    folder: 'inbox',
    threads: [{
      id: 'thread-native',
      messageCount: 3,
      viewUrl: 'https://mail.google.com/mail/u/0/#all/thread-native',
      messages: [{
        id: 'message-latest',
        sender: 'noreply@example.com',
        addressDisplayNames: [{ emailAddress: 'noreply@example.com', displayName: 'Example Alerts' }],
        subject: 'Native result shape',
        date: '2026-12-18T08:00:00Z',
        snippet: 'Summary from the latest message',
        labelIds: ['INBOX', 'UNREAD'],
      }],
    }],
    selectedThread: {
      id: 'thread-native',
      subject: 'Native result shape',
      viewUrl: 'https://mail.google.com/mail/u/0/#all/thread-native',
      messages: [{
        id: 'message-latest',
        sender: 'noreply@example.com',
        toRecipients: [{ emailAddress: 'ikoyski@gmail.com' }],
        subject: 'Native result shape',
        date: '2026-12-18T08:00:00Z',
        plaintextBody: 'Plain text from Gmail.',
        attachments: [{ fileName: 'report.txt', sizeEstimatedBytes: 2048 }],
      }],
    },
  });

  assert.ok(result);
  assert.equal(result.kind, 'gmail_dashboard');
  if (result.kind !== 'gmail_dashboard') return;
  assert.equal(result.messages[0].sender, 'Example Alerts');
  assert.equal(result.messages[0].messageCount, 3);
  assert.equal(result.messages[0].unread, true);
  assert.equal(result.selectedThread?.viewUrl, 'https://mail.google.com/mail/u/0/#all/thread-native');
  assert.equal(result.selectedThread?.messages[0].bodyText, 'Plain text from Gmail.');
  assert.equal(result.selectedThread?.messages[0].to, 'ikoyski@gmail.com');
  assert.equal(result.selectedThread?.messages[0].attachments[0].sizeBytes, 2048);
});

test('Gmail dashboard accepts a plain-text draft detail response without exposing HTML', () => {
  const result = parseGoogleWorkspaceDashboard('gmail_dashboard', 'Gmail', 'Drafts', {
    folder: 'drafts',
    messages: [{
      id: 'draft-123',
      threadId: 'thread-456',
      sender: 'ikoyski@gmail.com',
      toRecipients: ['recipient@example.com'],
      subject: 'Draft subject',
      date: '2026-12-18T08:00:00Z',
      snippet: 'Draft preview',
      viewUrl: 'https://mail.google.com/mail/u/0/#drafts/draft-123',
      labelIds: ['DRAFT'],
    }],
    selectedThread: {
      id: 'draft-123',
      subject: 'Draft subject',
      viewUrl: 'https://mail.google.com/mail/u/0/#drafts/draft-123',
      messages: [{
        messageId: 'message-456',
        sender: 'ikoyski@gmail.com',
        toRecipients: ['recipient@example.com'],
        subject: 'Draft subject',
        date: '2026-12-18T08:00:00Z',
        plaintextBody: 'This is a saved draft.',
        htmlBody: '<p>This must not be displayed.</p>',
      }],
    },
  });

  assert.ok(result);
  assert.equal(result.kind, 'gmail_dashboard');
  if (result.kind !== 'gmail_dashboard') return;
  assert.equal(result.folder, 'drafts');
  assert.equal(result.messages[0].id, 'draft-123');
  assert.equal(result.messages[0].sender, 'Draft to recipient@example.com');
  assert.equal(result.selectedThread?.messages[0].id, 'message-456');
  assert.equal(result.selectedThread?.messages[0].bodyText, 'This is a saved draft.');
  assert.equal(result.selectedThread?.viewUrl, 'https://mail.google.com/mail/u/0/#drafts/draft-123');
});
