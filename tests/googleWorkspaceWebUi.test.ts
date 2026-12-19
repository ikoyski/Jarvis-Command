import assert from 'node:assert/strict';
import test from 'node:test';
import { ALL_CALENDARS_ID, attachCalendarIdToEvents, parseGoogleWorkspaceDashboard } from '../src/webui/googleWorkspace.ts';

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

test('All calendars view keeps the owning calendar ID on each merged event', () => {
  const events = [
    ...attachCalendarIdToEvents([{ id: 'primary-event', summary: 'Personal meeting', start: '2026-12-20T09:00:00+08:00' }], 'primary'),
    ...attachCalendarIdToEvents([{ id: 'work-event', summary: 'Work meeting', start: '2026-12-20T10:00:00+08:00' }], 'work@example.com'),
  ];
  const result = parseGoogleWorkspaceDashboard('calendar_dashboard', 'Calendar', 'Upcoming', {
    timeZone: 'Asia/Manila',
    view: 'week',
    selectedCalendarId: ALL_CALENDARS_ID,
    calendars: [
      { id: 'primary', name: 'Personal', primary: true },
      { id: 'work@example.com', name: 'Work' },
    ],
    events,
  });

  assert.ok(result);
  assert.equal(result.kind, 'calendar_dashboard');
  if (result.kind !== 'calendar_dashboard') return;
  assert.equal(result.selectedCalendarId, ALL_CALENDARS_ID);
  assert.equal(result.events.length, 2);
  assert.equal(result.events[0]?.calendarId, 'primary');
  assert.equal(result.events[1]?.calendarId, 'work@example.com');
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

test('Drive dashboard normalizes native Drive file metadata and only accepts safe Google file links', () => {
  const result = parseGoogleWorkspaceDashboard('drive_dashboard', 'Google Drive', 'Recent files', {
    view: 'recent',
    files: [
      {
        id: 'file-1',
        name: 'Competition rules.pdf',
        mimeType: 'application/pdf',
        modifiedTime: '2026-12-18T08:00:00Z',
        size: '2048',
        owners: [{ displayName: 'Jarvis User', emailAddress: 'owner@example.com' }],
        webViewLink: 'https://drive.google.com/file/d/file-1/view',
        parents: ['folder-1'],
      },
      {
        id: 'file-2',
        name: 'Unsafe link',
        mimeType: 'application/vnd.google-apps.document',
        webViewLink: 'https://evil.example/file-2',
      },
      { name: 'Missing ID' },
    ],
    nextPageToken: 'next-page',
    resultCountEstimate: 42,
  });

  assert.ok(result);
  assert.equal(result.kind, 'drive_dashboard');
  if (result.kind !== 'drive_dashboard') return;
  assert.equal(result.view, 'recent');
  assert.equal(result.files.length, 2);
  assert.equal(result.files[0].owner, 'Jarvis User');
  assert.equal(result.files[0].sizeBytes, 2048);
  assert.equal(result.files[0].parents?.[0], 'folder-1');
  assert.equal(result.files[0].webViewLink, 'https://drive.google.com/file/d/file-1/view');
  assert.equal(result.files[1].webViewLink, undefined);
  assert.equal(result.nextPageToken, 'next-page');
  assert.equal(result.resultCountEstimate, '42');
});

test('Drive dashboard supports folder navigation and caps plain-text previews without rendering HTML', () => {
  const longPreview = 'preview text '.repeat(3000);
  const result = parseGoogleWorkspaceDashboard('drive_dashboard', 'Google Drive', 'Folder', {
    view: 'folder',
    folderId: 'folder-1',
    folderName: 'Documents',
    parentFolderId: 'root',
    files: [{
      id: 'doc-1',
      name: 'Project brief',
      mimeType: 'application/vnd.google-apps.document',
      webViewLink: 'https://docs.google.com/document/d/doc-1/edit',
    }],
    selectedFile: {
      id: 'doc-1',
      name: 'Project brief',
      mimeType: 'application/vnd.google-apps.document',
      webViewLink: 'https://docs.google.com/document/d/doc-1/edit',
      plainText: longPreview,
      htmlContent: '<h1>Do not render this HTML</h1>',
    },
  });

  assert.ok(result);
  assert.equal(result.kind, 'drive_dashboard');
  if (result.kind !== 'drive_dashboard') return;
  assert.equal(result.folderId, 'folder-1');
  assert.equal(result.folderName, 'Documents');
  assert.equal(result.parentFolderId, 'root');
  assert.equal(result.selectedFile?.webViewLink, 'https://docs.google.com/document/d/doc-1/edit');
  assert.equal(result.selectedFile?.content.length, 32_000);
  assert.equal(result.selectedFile?.content.includes('<h1>'), false);
});

test('Drive dashboard accepts the native Google Drive MCP File and read_file_content response fields', () => {
  const result = parseGoogleWorkspaceDashboard('drive_dashboard', 'Google Drive', 'Search results', {
    view: 'search',
    searchQuery: 'competition rules',
    files: [{
      id: 'native-file-id',
      title: 'Competition rules.pdf',
      mimeType: 'application/pdf',
      fileSize: '4096',
      modifiedTime: '2026-12-18T08:00:00Z',
      owner: 'owner@example.com',
      description: 'Official competition rules',
      viewUrl: 'https://drive.google.com/file/d/native-file-id/view',
      parentId: 'folder-123',
    }],
    selectedFile: {
      id: 'native-file-id',
      title: 'Competition rules.pdf',
      mimeType: 'application/pdf',
      fileSize: '4096',
      viewUrl: 'https://drive.google.com/file/d/native-file-id/view',
      fileContent: 'Extracted plain-text document content.',
    },
  });

  assert.ok(result);
  assert.equal(result.kind, 'drive_dashboard');
  if (result.kind !== 'drive_dashboard') return;
  assert.equal(result.view, 'search');
  assert.equal(result.files[0].name, 'Competition rules.pdf');
  assert.equal(result.files[0].sizeBytes, 4096);
  assert.equal(result.files[0].owner, 'owner@example.com');
  assert.equal(result.files[0].parents?.[0], 'folder-123');
  assert.equal(result.files[0].webViewLink, 'https://drive.google.com/file/d/native-file-id/view');
  assert.equal(result.selectedFile?.content, 'Extracted plain-text document content.');
  assert.equal(result.selectedFile?.webViewLink, 'https://drive.google.com/file/d/native-file-id/view');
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
