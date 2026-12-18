import { useEffect, useState, type FormEvent } from 'react';
import { ChevronDown, ExternalLink, Mail, PenLine, RefreshCw, Search, Send, Inbox, FileText } from 'lucide-react';
import type { WebUiPayload, GmailThreadSummary } from '../types/assistant.ts';

type GmailDashboardData = Extract<WebUiPayload, { kind: 'gmail_dashboard' }>;
type GmailFolder = GmailDashboardData['folder'];

interface GmailDashboardProps {
  data: GmailDashboardData;
  onSendPrompt: (prompt: string) => void;
}

function formatReceivedDate(value: string): string {
  if (!value) return 'Date unavailable';
  const numeric = /^\d{10,13}$/.test(value) ? Number(value) : undefined;
  const date = numeric !== undefined
    ? new Date(value.length === 10 ? numeric * 1000 : numeric)
    : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function folderLabel(folder: GmailFolder): string {
  if (folder === 'sent') return 'Sent';
  if (folder === 'drafts') return 'Drafts';
  if (folder === 'search') return 'Search results';
  return 'Inbox';
}

function folderQuery(folder: GmailFolder): string {
  if (folder === 'sent') return 'in:sent';
  if (folder === 'drafts') return 'in:drafts';
  return 'in:inbox';
}

function requestFolderPrompt(folder: GmailFolder, query: string, pageToken?: string): string {
  if (folder === 'drafts') {
    return 'Refresh the Gmail dashboard Drafts folder. Use the Gmail list_drafts tool with pageSize 20' +
      (pageToken ? ' and pageToken "' + pageToken + '"' : '') +
      '. Return the exact nextPageToken when provided. Normalize each Gmail Draft resource into a gmail_dashboard message using the draft ID, nested message threadId/recipients/subject/date/snippet, messageCount=1, unread=false, labels=["DRAFT"], and viewUrl only when returned. Do not send, edit, or delete drafts.';
  }
  const effectiveQuery = folder === 'search' ? query : folderQuery(folder);
  return 'Refresh the Gmail dashboard for ' + folderLabel(folder) + '. Use Gmail search_threads with query "' +
    effectiveQuery + '", pageSize 20, view THREAD_VIEW_SUMMARY' +
    (pageToken ? ', and pageToken "' + pageToken + '"' : '') +
    '. Return the exact nextPageToken and resultCountEstimate when provided. Do not mark messages as read, archive, label, delete, or modify anything. Present a gmail_dashboard payload with folder="' +
    folder + '", searchQuery="' + query.replace(/"/g, '\\"') +
    '", messages containing threadId, sender, subject, date, snippet, messageCount, unread, labels, and viewUrl when returned.';
}

export function GmailDashboard({ data, onSendPrompt }: GmailDashboardProps) {
  const [folder, setFolder] = useState<GmailFolder>(data.folder || 'inbox');
  const [searchText, setSearchText] = useState(data.searchQuery || '');

  useEffect(() => {
    setFolder(data.folder);
    setSearchText(data.searchQuery || '');
  }, [data.folder, data.searchQuery]);

  const openFolder = (nextFolder: GmailFolder) => {
    setFolder(nextFolder);
    onSendPrompt(requestFolderPrompt(nextFolder, ''));
  };

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = searchText.trim();
    if (!query) return;
    setFolder('search');
    onSendPrompt(requestFolderPrompt('search', query));
  };

  const refresh = () => {
    onSendPrompt(requestFolderPrompt(folder, searchText.trim()));
  };

  const openThread = (thread: GmailThreadSummary) => {
    if (folder === 'drafts') {
      onSendPrompt(
        'Open Gmail draft ID "' + thread.id +
        '" using the connected Gmail MCP get_draft tool with messageFormat PLAIN_TEXT. This is strictly read-only: do not send, update, or delete the draft. Return a gmail_dashboard payload with folder="drafts" and selectedThread whose id is the exact draft ID, subject and viewUrl are from the draft, and messages contains the draft message ID, sender, toRecipients, ccRecipients, date, plaintextBody as bodyText, and attachment metadata when available. Do not include HTML or attachment bytes.'
      );
      return;
    }
    onSendPrompt(
      'Open Gmail conversation thread ID "' + thread.threadId +
      '" using the connected Gmail MCP get_thread tool with messageFormat PLAIN_TEXT. This is strictly read-only: do not mark it as read, archive, label, delete, or modify it. Retrieve plain-text bodies only (not HTML), preserve message order, and return a gmail_dashboard payload with folder="' +
      folder + '" and selectedThread containing the exact thread ID, subject, viewUrl, and each message ID, sender, recipients, date, plain-text bodyText, and attachment metadata when available. Do not include attachment bytes.'
    );
  };

  const unreadCount = data.messages.filter((message) => message.unread).length;
  const selectedThread = data.selectedThread;
  const selectedThreadSummary = selectedThread
    ? data.messages.find((message) => message.threadId === selectedThread.id || message.id === selectedThread.id)
    : undefined;

  return (
    <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-hidden">
      <header className="px-4 sm:px-6 py-4 border-b ui-border flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Mail className="w-5 h-5 ui-accent-text shrink-0" />
            <h2 className="text-lg font-semibold ui-text-primary">{data.title || 'Gmail'}</h2>
          </div>
          <p className="text-xs ui-text-muted mt-1">{data.subtitle || 'Your mail and conversations'} · Read-only browsing</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => onSendPrompt('Help me compose a Gmail message. Ask me for recipient, subject, and body as needed. Create a draft only after the message details are clear. Do not send it.')} className="inline-flex items-center gap-1.5 rounded-lg border ui-accent-soft px-3 py-2 text-xs font-medium">
            <PenLine className="w-3.5 h-3.5" /> Compose draft
          </button>
          <button type="button" onClick={refresh} className="inline-flex items-center gap-1.5 rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </header>

      <div className="px-4 sm:px-6 py-3 border-b ui-border flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Gmail folders">
          {([
            { id: 'inbox', label: 'Inbox', Icon: Inbox },
            { id: 'sent', label: 'Sent', Icon: Send },
            { id: 'drafts', label: 'Drafts', Icon: FileText },
          ] as const).map(({ id, label, Icon }) => (
            <button key={id} type="button" aria-pressed={folder === id} onClick={() => openFolder(id)} className={'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs ' + (folder === id ? 'ui-accent-soft font-semibold' : 'ui-text-secondary hover:ui-text-primary')}>
              <Icon className="w-3.5 h-3.5" />
              {label}
              {id === 'inbox' && unreadCount > 0 && <span className="rounded-full border ui-border px-1.5 py-0.5 text-[10px] tabular-nums">{unreadCount}</span>}
            </button>
          ))}
        </div>
        <form onSubmit={submitSearch} className="flex min-w-0 w-full lg:max-w-md items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 ui-text-muted" />
            <input value={searchText} onChange={(event) => setSearchText(event.target.value)} aria-label="Search Gmail" placeholder='Search emails (e.g. from:alerts)' className="w-full rounded-lg border ui-control pl-9 pr-3 py-2 text-xs ui-text-primary placeholder:ui-text-muted" />
          </div>
          <button type="submit" className="rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">Search</button>
        </form>
      </div>

      {selectedThread ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <button type="button" onClick={() => onSendPrompt(requestFolderPrompt(folder, searchText.trim()))} className="text-xs ui-accent-text hover:underline mb-2">← Back to {folderLabel(folder)}</button>
              <h3 className="text-base font-semibold ui-text-primary break-words">{selectedThread.subject}</h3>
              <p className="text-xs ui-text-muted mt-1">{selectedThread.messages.length} message{selectedThread.messages.length === 1 ? '' : 's'} in this conversation</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {folder !== 'drafts' && (
                <button type="button" onClick={() => onSendPrompt('Create a Gmail reply draft to conversation thread ID "' + selectedThread.id + '". Use the latest message as the reply context, ask me for the reply content if it is not supplied, and save a draft only. Do not send the reply.')} className="inline-flex items-center gap-1.5 rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">
                  <PenLine className="w-3.5 h-3.5" /> Reply as draft
                </button>
              )}
              {(selectedThread.viewUrl || selectedThreadSummary?.viewUrl) && <a href={selectedThread.viewUrl || selectedThreadSummary?.viewUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">Open in Gmail <ExternalLink className="w-3 h-3" /></a>}
            </div>
          </div>

          {selectedThread.messages.map((message) => (
            <article key={message.id} className="rounded-lg border ui-subsurface overflow-hidden">
              <div className="px-4 py-3 border-b ui-border flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium ui-text-primary break-words">{message.sender}</div>
                  {message.to && <div className="text-xs ui-text-muted mt-0.5">To: {message.to}</div>}
                  {message.cc && <div className="text-xs ui-text-muted mt-0.5">Cc: {message.cc}</div>}
                </div>
                <time className="text-[11px] ui-text-muted whitespace-nowrap">{formatReceivedDate(message.date)}</time>
              </div>
              <div className="p-4 text-xs ui-text-secondary whitespace-pre-wrap break-words leading-relaxed">{message.bodyText || '(No plain-text body was returned.)'}</div>
              {message.attachments.length > 0 && (
                <div className="px-4 pb-4 flex flex-wrap gap-2">
                  {message.attachments.map((attachment, index) => (
                    <div key={message.id + '-attachment-' + index} className="rounded-lg border ui-border px-3 py-2 text-[11px] ui-text-secondary">
                      <div className="font-medium break-all">{attachment.fileName}</div>
                      <div className="ui-text-muted mt-0.5">{attachment.mimeType || 'Attachment'}{typeof attachment.sizeBytes === 'number' ? ' · ' + Math.round(attachment.sizeBytes / 1024) + ' KB' : ''}</div>
                    </div>
                  ))}
                </div>
              )}
            </article>
          ))}
          <p className="text-[11px] ui-text-muted">Opening a conversation here does not mark it as read or change its labels.</p>
        </div>
      ) : (
        <>
          <div className="px-4 sm:px-6 py-3 border-b ui-border flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="text-sm font-semibold ui-text-primary">{folderLabel(folder)}{folder === 'search' && data.searchQuery ? ': ' + data.searchQuery : ''}</div>
            <div className="text-xs ui-text-muted">{data.messages.length} shown{data.resultCountEstimate ? ' · about ' + data.resultCountEstimate + ' results' : ''}</div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto divide-y ui-border">
            {data.messages.length === 0 ? (
              <div className="min-h-48 flex flex-col items-center justify-center text-center gap-2 p-6">
                <Mail className="w-8 h-8 ui-text-muted" />
                <div className="text-sm font-medium ui-text-primary">No conversations returned</div>
                <p className="text-xs ui-text-muted max-w-md">Refresh this folder or search Gmail to load conversations.</p>
              </div>
            ) : data.messages.map((message) => (
              <article key={message.id} className={'px-4 sm:px-6 py-3.5 hover:ui-subsurface transition-colors ' + (message.unread ? 'border-l-2 ui-accent-border' : 'border-l-2 border-transparent')}>
                <div className="flex items-start gap-3">
                  <button type="button" onClick={() => openThread(message)} className="flex-1 min-w-0 text-left">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <span className={'text-xs break-all ' + (message.unread ? 'font-semibold ui-text-primary' : 'font-medium ui-text-secondary')}>{message.sender}</span>
                      <time className="text-[11px] ui-text-muted whitespace-nowrap">{formatReceivedDate(message.date)}</time>
                    </div>
                    <div className={'text-sm mt-1 break-words ' + (message.unread ? 'font-semibold ui-text-primary' : 'ui-text-secondary')}>{message.subject}</div>
                    <p className="text-xs ui-text-muted mt-1 line-clamp-2 break-words">{message.snippet}</p>
                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
                      {message.messageCount > 1 && <span className="rounded-full border ui-border px-2 py-0.5 text-[10px] ui-text-muted">{message.messageCount} messages</span>}
                      {message.labels.filter((label) => !['INBOX', 'UNREAD', 'SENT', 'DRAFT'].includes(label)).slice(0, 3).map((label) => <span key={label} className="rounded-full border ui-border px-2 py-0.5 text-[10px] ui-text-muted">{label.replace(/^CATEGORY_/, '').toLowerCase()}</span>)}
                    </div>
                  </button>
                  {message.viewUrl && <a href={message.viewUrl} target="_blank" rel="noopener noreferrer" aria-label="Open conversation in Gmail" className="rounded-lg border ui-control p-2 ui-text-muted shrink-0"><ExternalLink className="w-3.5 h-3.5" /></a>}
                </div>
              </article>
            ))}
          </div>
          {data.nextPageToken && (
            <div className="px-4 sm:px-6 py-3 border-t ui-border shrink-0">
              <button type="button" onClick={() => onSendPrompt(requestFolderPrompt(folder, searchText.trim(), data.nextPageToken))} className="inline-flex items-center gap-1.5 rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">
                <ChevronDown className="w-3.5 h-3.5" /> Load older conversations
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
