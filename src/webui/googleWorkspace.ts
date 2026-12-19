export type GoogleWorkspaceDashboardService = 'calendar' | 'gmail' | 'drive';

import type { WebUiPayload } from '../types/assistant.ts';

type RecordValue = Record<string, unknown>;

function asRecord(value: unknown): RecordValue | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as RecordValue
    : undefined;
}

function text(value: unknown, maxLength = 2000): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return normalized ? normalized.slice(0, maxLength) : undefined;
}

function stringArray(value: unknown, maxItems = 40): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()))
    .slice(0, maxItems)
    .map((entry) => entry.trim().slice(0, 300));
}

function safeGoogleLink(value: unknown, hostname: 'calendar.google.com' | 'mail.google.com'): string | undefined {
  const candidate = text(value, 2048);
  if (!candidate) return undefined;
  try {
    const url = new URL(candidate);
    const allowedHost = hostname === 'calendar.google.com'
      ? url.hostname === 'calendar.google.com' || (url.hostname === 'www.google.com' && url.pathname === '/calendar/event')
      : url.hostname === 'mail.google.com';
    if (url.protocol !== 'https:' || !allowedHost || url.username || url.password) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

function safeDriveLink(value: unknown): string | undefined {
  const candidate = text(value, 2048);
  if (!candidate) return undefined;
  try {
    const url = new URL(candidate);
    const allowedHosts = new Set([
      'drive.google.com',
      'docs.google.com',
      'sheets.google.com',
      'slides.google.com',
    ]);
    if (url.protocol !== 'https:' || !allowedHosts.has(url.hostname) || url.username || url.password) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

function recipientsText(value: unknown): string | undefined {
  if (!Array.isArray(value)) return text(value, 1000);
  const entries = value.slice(0, 20).map((entry) => {
    if (typeof entry === 'string') return entry;
    const record = asRecord(entry);
    return record ? text(record.email ?? record.emailAddress ?? record.address, 250) : undefined;
  }).filter((entry): entry is string => Boolean(entry));
  return entries.length ? entries.join(', ').slice(0, 1000) : undefined;
}

function dateString(value: unknown): string | undefined {
  const candidate = text(value, 100);
  if (!candidate) return undefined;
  // Preserve Google all-day values as YYYY-MM-DD. Timed events must be valid ISO dates.
  if (/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return candidate;
  const parsed = new Date(candidate);
  return Number.isNaN(parsed.getTime()) ? undefined : candidate;
}

function parseCalendarDashboard(
  title: string,
  subtitle: string,
  extra: RecordValue
): WebUiPayload {
  const calendars = (Array.isArray(extra.calendars) ? extra.calendars : Array.isArray(extra.items) ? extra.items : [])
    .slice(0, 30)
    .map((raw) => {
      const calendar = asRecord(raw);
      if (!calendar) return undefined;
      const id = text(calendar.id ?? calendar.calendarId, 512);
      const name = text(calendar.name ?? calendar.summary, 300);
      if (!id || !name) return undefined;
      return {
        id,
        name,
        ...(calendar.primary === true ? { primary: true } : {}),
        ...(typeof calendar.accessRole === 'string' ? { accessRole: calendar.accessRole.slice(0, 40) } : {}),
      };
    })
    .filter((value): value is NonNullable<typeof value> => Boolean(value));

  const selectedCalendarId = text(extra.selectedCalendarId, 512);
  const events = (Array.isArray(extra.events) ? extra.events : Array.isArray(extra.items) ? extra.items : [])
    .slice(0, 200)
    .map((raw) => {
      const event = asRecord(raw);
      if (!event) return undefined;
      const id = text(event.id ?? event.eventId, 512);
      const summary = text(event.summary ?? event.title, 500);
      const startRaw = event.start;
      const endRaw = event.end;
      const startValue = typeof startRaw === 'string' ? startRaw : asRecord(startRaw)?.dateTime ?? asRecord(startRaw)?.date;
      const endValue = typeof endRaw === 'string' ? endRaw : asRecord(endRaw)?.dateTime ?? asRecord(endRaw)?.date;
      const start = dateString(startValue);
      const end = dateString(endValue);
      if (!id || !summary || !start) return undefined;
      return {
        id,
        calendarId: text(event.calendarId, 512) || selectedCalendarId || '',
        summary,
        start,
        ...(end ? { end } : {}),
        allDay: event.allDay === true || /^\d{4}-\d{2}-\d{2}$/.test(start),
        ...(text(event.location, 1000) ? { location: text(event.location, 1000) } : {}),
        ...(text(event.description, 4000) ? { description: text(event.description, 4000) } : {}),
        ...(text(event.status, 40) ? { status: text(event.status, 40) } : {}),
        ...(safeGoogleLink(event.htmlLink ?? event.url, 'calendar.google.com')
          ? { htmlLink: safeGoogleLink(event.htmlLink ?? event.url, 'calendar.google.com') }
          : {}),
        ...(typeof event.attendeesCount === 'number' && Number.isFinite(event.attendeesCount)
          ? { attendeesCount: Math.max(0, Math.min(500, Math.floor(event.attendeesCount))) }
          : {}),
      };
    })
    .filter((value): value is NonNullable<typeof value> => Boolean(value));

  const view = extra.view === 'day' || extra.view === 'month' ? extra.view : 'week';
  return {
    kind: 'calendar_dashboard',
    title,
    subtitle,
    timeZone: text(extra.timeZone, 100) || 'Asia/Manila',
    calendars,
    events,
    view,
    ...(selectedCalendarId ? { selectedCalendarId } : {}),
    ...(text(extra.rangeStart, 20) ? { rangeStart: text(extra.rangeStart, 20) } : {}),
    ...(text(extra.rangeEnd, 20) ? { rangeEnd: text(extra.rangeEnd, 20) } : {}),
  };
}

export const ALL_CALENDARS_ID = '__all_calendars__';

/** Attach the owning calendar ID when a per-calendar list_events response omits it. */
export function attachCalendarIdToEvents(events: unknown[], calendarId: string): unknown[] {
  const fallbackCalendarId = text(calendarId, 512) || '';
  return events.map((raw) => {
    const event = asRecord(raw);
    if (!event) return raw;
    return {
      ...event,
      calendarId: text(event.calendarId, 512) || fallbackCalendarId,
    };
  });
}

function parseGmailDashboard(
  title: string,
  subtitle: string,
  extra: RecordValue
): WebUiPayload {
  const folder = extra.folder === 'sent' || extra.folder === 'drafts' || extra.folder === 'search'
    ? extra.folder
    : 'inbox';
  const rawMessageItems = Array.isArray(extra.messages)
    ? extra.messages
    : Array.isArray(extra.threads)
      ? extra.threads
      : Array.isArray(extra.drafts)
        ? extra.drafts
        : [];
  const messages = rawMessageItems
    .slice(0, 50)
    .map((raw) => {
      const wrapper = asRecord(raw);
      if (!wrapper) return undefined;
      // Gmail list_drafts wraps the message resource in a Draft object.
      const nestedMessage = asRecord(wrapper.message);
      const thread = nestedMessage || wrapper;
      const id = text(wrapper.id ?? thread.id ?? thread.threadId, 512);
      if (!id) return undefined;
      const latestMessages = Array.isArray(thread.messages) ? thread.messages : [];
      const latest = asRecord(latestMessages[latestMessages.length - 1]);
      const labels = stringArray(thread.labels ?? thread.labelIds ?? latest?.labelIds, 40);
      const sender = text(thread.sender ?? thread.from ?? latest?.sender ?? latest?.from, 500);
      const displayNames = Array.isArray(latest?.addressDisplayNames) ? latest.addressDisplayNames : [];
      const displayName = displayNames
        .map((entry) => asRecord(entry))
        .find((entry) => entry && entry.emailAddress === sender);
      const senderLabel = text(displayName?.displayName, 300) || sender;
      const recipientLabel = recipientsText(thread.toRecipients ?? latest?.toRecipients);
      const snippet = text(thread.snippet ?? latest?.snippet, 2000) || '';
      return {
        id,
        threadId: text(thread.threadId ?? wrapper.threadId, 512) || id,
        sender: folder === 'drafts' ? (recipientLabel ? 'Draft to ' + recipientLabel : 'Draft') : (senderLabel || 'Unknown sender'),
        subject: text(thread.subject ?? latest?.subject, 500) || '(No subject)',
        date: text(thread.date ?? thread.internalDate ?? latest?.date ?? latest?.internalDate, 100) || '',
        snippet,
        messageCount: typeof wrapper.messageCount === 'number' && Number.isFinite(wrapper.messageCount)
          ? Math.max(1, Math.min(500, Math.floor(wrapper.messageCount)))
          : typeof thread.messageCount === 'number' && Number.isFinite(thread.messageCount)
            ? Math.max(1, Math.min(500, Math.floor(thread.messageCount)))
            : 1,
        unread: thread.unread === true || labels.includes('UNREAD'),
        labels,
        ...(safeGoogleLink(wrapper.viewUrl ?? thread.viewUrl ?? latest?.viewUrl, 'mail.google.com')
          ? { viewUrl: safeGoogleLink(wrapper.viewUrl ?? thread.viewUrl ?? latest?.viewUrl, 'mail.google.com') }
          : {}),
      };
    })
    .filter((value): value is NonNullable<typeof value> => Boolean(value));

  const selectedRaw = asRecord(extra.selectedThread);
  let selectedThread: Extract<WebUiPayload, { kind: 'gmail_dashboard' }>['selectedThread'];
  if (selectedRaw) {
    const id = text(selectedRaw.id ?? selectedRaw.threadId, 512);
    const detailMessages = (Array.isArray(selectedRaw.messages) ? selectedRaw.messages : [])
      .slice(0, 20)
      .map((raw) => {
        const message = asRecord(raw);
        if (!message) return undefined;
        const messageId = text(message.id ?? message.messageId, 512);
        if (!messageId) return undefined;
        const attachments = (Array.isArray(message.attachments) ? message.attachments : [])
          .slice(0, 25)
          .map((rawAttachment) => {
            const attachment = asRecord(rawAttachment);
            if (!attachment) return undefined;
            const fileName = text(attachment.fileName ?? attachment.filename ?? attachment.name, 500);
            if (!fileName) return undefined;
            return {
              fileName,
              ...(text(attachment.mimeType, 200) ? { mimeType: text(attachment.mimeType, 200) } : {}),
              ...(typeof (attachment.sizeBytes ?? attachment.sizeEstimatedBytes) === 'number' && Number.isFinite(attachment.sizeBytes ?? attachment.sizeEstimatedBytes)
                ? { sizeBytes: Math.max(0, Math.min(100_000_000, Math.floor(Number(attachment.sizeBytes ?? attachment.sizeEstimatedBytes)))) }
                : {}),
            };
          })
          .filter((value): value is NonNullable<typeof value> => Boolean(value));
        return {
          id: messageId,
          sender: text(message.sender ?? message.from, 500) || 'Unknown sender',
          ...(recipientsText(message.to ?? message.toRecipients) ? { to: recipientsText(message.to ?? message.toRecipients) } : {}),
          ...(recipientsText(message.cc ?? message.ccRecipients) ? { cc: recipientsText(message.cc ?? message.ccRecipients) } : {}),
          subject: text(message.subject, 500) || '(No subject)',
          date: text(message.date ?? message.internalDate, 100) || '',
          bodyText: text(message.bodyText ?? message.plaintextBody ?? message.plainText ?? message.snippet, 16000) || '',
          attachments,
        };
      })
      .filter((value): value is NonNullable<typeof value> => Boolean(value));
    if (id && detailMessages.length > 0) {
      selectedThread = {
        id,
        subject: text(selectedRaw.subject, 500) || detailMessages[0].subject,
        messages: detailMessages,
        ...(safeGoogleLink(selectedRaw.viewUrl, 'mail.google.com') ? { viewUrl: safeGoogleLink(selectedRaw.viewUrl, 'mail.google.com') } : {}),
      };
    }
  }

  return {
    kind: 'gmail_dashboard',
    title,
    subtitle,
    folder,
    messages,
    ...(text(extra.searchQuery, 500) ? { searchQuery: text(extra.searchQuery, 500) } : {}),
    ...(text(extra.nextPageToken, 2048) ? { nextPageToken: text(extra.nextPageToken, 2048) } : {}),
    ...(text(extra.resultCountEstimate, 40) ? { resultCountEstimate: text(extra.resultCountEstimate, 40) } : {}),
    ...(selectedThread ? { selectedThread } : {}),
  };
}

function parseDriveDashboard(
  title: string,
  subtitle: string,
  extra: RecordValue
): WebUiPayload {
  const view = extra.view === 'search' || extra.view === 'folder' ? extra.view : 'recent';
  const folderId = text(extra.folderId, 512);
  const rawFiles = Array.isArray(extra.files)
    ? extra.files
    : Array.isArray(extra.items)
      ? extra.items
      : Array.isArray(extra.results)
        ? extra.results
        : [];
  const files = rawFiles
    .slice(0, 100)
    .map((raw) => {
      const wrapper = asRecord(raw);
      if (!wrapper) return undefined;
      const file = asRecord(wrapper.file) || wrapper;
      const id = text(file.id ?? file.fileId ?? wrapper.id, 512);
      const name = text(file.name ?? file.title ?? wrapper.name, 500);
      if (!id || !name) return undefined;
      const mimeType = text(file.mimeType ?? file.mime_type ?? wrapper.mimeType, 200) || 'application/octet-stream';
      const ownerRaw = file.owner ?? file.owners ?? file.lastModifyingUser;
      const ownerEntry = Array.isArray(ownerRaw) ? ownerRaw[0] : ownerRaw;
      const ownerRecord = asRecord(ownerEntry);
      const owner = typeof ownerEntry === 'string'
        ? text(ownerEntry, 300)
        : text(ownerRecord?.displayName ?? ownerRecord?.emailAddress ?? ownerRecord?.email, 300);
      const rawSize = file.sizeBytes ?? file.fileSize ?? file.size ?? wrapper.sizeBytes;
      const parsedSize = typeof rawSize === 'number'
        ? rawSize
        : typeof rawSize === 'string' && /^\d+$/.test(rawSize)
          ? Number(rawSize)
          : undefined;
      const parentsRaw = Array.isArray(file.parents) ? file.parents : file.parentId ? [file.parentId] : [];
      const parents = parentsRaw
        .map((entry) => typeof entry === 'string' ? entry : text(asRecord(entry)?.id, 512))
        .filter((entry): entry is string => Boolean(entry))
        .slice(0, 10);
      const webViewLink = safeDriveLink(file.webViewLink ?? file.webViewUrl ?? file.viewUrl ?? file.url ?? wrapper.webViewLink);
      return {
        id,
        name,
        mimeType,
        ...(text(file.modifiedTime ?? file.modified_time ?? file.modifiedAt, 100)
          ? { modifiedTime: text(file.modifiedTime ?? file.modified_time ?? file.modifiedAt, 100) }
          : {}),
        ...(typeof parsedSize === 'number' && Number.isFinite(parsedSize) && parsedSize >= 0
          ? { sizeBytes: Math.min(Math.floor(parsedSize), 1_000_000_000_000) }
          : {}),
        ...(owner ? { owner } : {}),
        ...(text(file.description, 1000) ? { description: text(file.description, 1000) } : {}),
        ...(webViewLink ? { webViewLink } : {}),
        ...(parents.length > 0 ? { parents } : {}),
      };
    })
    .filter((value): value is NonNullable<typeof value> => Boolean(value));

  const selectedRaw = asRecord(extra.selectedFile);
  let selectedFile: Extract<WebUiPayload, { kind: 'drive_dashboard' }>['selectedFile'];
  if (selectedRaw) {
    const selectedId = text(selectedRaw.id ?? selectedRaw.fileId, 512);
    const selectedName = text(selectedRaw.name ?? selectedRaw.title, 500);
    if (selectedId && selectedName) {
      const matchingFile = files.find((file) => file.id === selectedId);
      const rawContent = selectedRaw.fileContent
        ?? selectedRaw.plainText
        ?? selectedRaw.textContent
        ?? selectedRaw.extractedText
        ?? selectedRaw.bodyText
        ?? selectedRaw.contentText
        ?? selectedRaw.content;
      const content = typeof rawContent === 'string' ? rawContent.slice(0, 32_000) : '';
      const mimeType = text(selectedRaw.mimeType ?? selectedRaw.mime_type, 200)
        || matchingFile?.mimeType
        || 'application/octet-stream';
      const selectedLink = safeDriveLink(selectedRaw.webViewLink ?? selectedRaw.webViewUrl ?? selectedRaw.viewUrl ?? selectedRaw.url);
      const webViewLink = selectedLink || matchingFile?.webViewLink;
      const rawSize = selectedRaw.sizeBytes ?? selectedRaw.fileSize ?? selectedRaw.size;
      const parsedSize = typeof rawSize === 'number'
        ? rawSize
        : typeof rawSize === 'string' && /^\d+$/.test(rawSize)
          ? Number(rawSize)
          : matchingFile?.sizeBytes;
      const selectedOwner = text(selectedRaw.owner, 300) || matchingFile?.owner;
      const modifiedTime = text(selectedRaw.modifiedTime ?? selectedRaw.modified_time, 100)
        || matchingFile?.modifiedTime;
      selectedFile = {
        id: selectedId,
        name: selectedName,
        mimeType,
        content,
        ...(modifiedTime ? { modifiedTime } : {}),
        ...(typeof parsedSize === 'number' && Number.isFinite(parsedSize) && parsedSize >= 0
          ? { sizeBytes: Math.min(Math.floor(parsedSize), 1_000_000_000_000) }
          : {}),
        ...(selectedOwner ? { owner: selectedOwner } : {}),
        ...(webViewLink ? { webViewLink } : {}),
        ...(matchingFile?.parents ? { parents: matchingFile.parents } : {}),
      };
    }
  }

  return {
    kind: 'drive_dashboard',
    title,
    subtitle,
    view,
    files,
    ...(text(extra.searchQuery, 500) ? { searchQuery: text(extra.searchQuery, 500) } : {}),
    ...(folderId ? { folderId } : {}),
    ...(text(extra.folderName, 500) ? { folderName: text(extra.folderName, 500) } : {}),
    ...(text(extra.parentFolderId, 512) ? { parentFolderId: text(extra.parentFolderId, 512) } : {}),
    ...(text(extra.nextPageToken, 2048) ? { nextPageToken: text(extra.nextPageToken, 2048) } : {}),
    ...(extra.resultCountEstimate !== undefined && extra.resultCountEstimate !== null
      ? { resultCountEstimate: String(extra.resultCountEstimate).slice(0, 40) }
      : {}),
    ...(selectedFile ? { selectedFile } : {}),
  };
}

export function parseGoogleWorkspaceDashboard(
  kind: unknown,
  title: string,
  subtitle: string,
  extra: RecordValue
): WebUiPayload | undefined {
  if (kind === 'calendar_dashboard') return parseCalendarDashboard(title, subtitle, extra);
  if (kind === 'gmail_dashboard') return parseGmailDashboard(title, subtitle, extra);
  if (kind === 'drive_dashboard') return parseDriveDashboard(title, subtitle, extra);
  return undefined;
}
