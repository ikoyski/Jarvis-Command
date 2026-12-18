import { useState, type FormEvent } from 'react';
import { ExternalLink, Mail, PenLine, RefreshCw, Send } from 'lucide-react';
import type { WebUiPayload, GmailThreadSummary } from '../types/assistant.ts';
import { parseGoogleWorkspaceDashboard, type GoogleWorkspaceDashboardService } from '../webui/googleWorkspace.ts';

type GmailDashboardData = Extract<WebUiPayload, { kind: 'gmail_dashboard' }>;

interface GmailDashboardProps {
  data: GmailDashboardData;
  onCallWorkspaceTool: (service: GoogleWorkspaceDashboardService, toolName: string, args: Record<string, unknown>) => Promise<unknown>;
  onUpdateWebUi: (payload: WebUiPayload) => void;
}

interface EmailDraft {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
}

const EMPTY_DRAFT: EmailDraft = { to: '', cc: '', bcc: '', subject: '', body: '' };

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function recipientList(value: string): string[] {
  return value.split(/[;,]/).map((entry) => entry.trim()).filter(Boolean);
}

function formatReceivedDate(value: string): string {
  if (!value) return 'Date unavailable';
  const numeric = /^\d{10,13}$/.test(value) ? Number(value) : undefined;
  const date = numeric !== undefined ? new Date(value.length === 10 ? numeric * 1000 : numeric) : new Date(value);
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

function approvalRequired(value: unknown): boolean {
  const record = asRecord(value);
  return record.approvalRequired === true || record.resultType === 'input_required';
}

export function GmailDashboard({ data, onCallWorkspaceTool, onUpdateWebUi }: GmailDashboardProps) {
  const [showCompose, setShowCompose] = useState(false);
  const [review, setReview] = useState(false);
  const [draft, setDraft] = useState<EmailDraft>(EMPTY_DRAFT);
  const [isBusy, setIsBusy] = useState(false);
  const [approvalPending, setApprovalPending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    if (isBusy) return;
    setError(null);
    try {
      const raw = await onCallWorkspaceTool('gmail', 'search_threads', {
        query: 'in:inbox',
        pageSize: 12,
        view: 'THREAD_VIEW_SUMMARY',
      });
      const record = asRecord(raw);
      const parsed = parseGoogleWorkspaceDashboard('gmail_dashboard', data.title || 'Gmail', 'Recent inbox messages', {
        ...record,
        folder: 'inbox',
        messages: Array.isArray(record.threads) ? record.threads : Array.isArray(record.messages) ? record.messages : [],
      });
      if (!parsed || parsed.kind !== 'gmail_dashboard') throw new Error('Gmail returned an unexpected inbox response.');
      onUpdateWebUi(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh Gmail.');
    }
  };

  const startCompose = () => {
    setDraft(EMPTY_DRAFT);
    setReview(false);
    setStatus(null);
    setError(null);
    setApprovalPending(false);
    setShowCompose(true);
  };

  const submitForReview = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    const recipients = recipientList(draft.to);
    if (!draft.body.trim()) {
      setError('Enter a message before continuing.');
      return;
    }
    const allRecipients = [...recipients, ...recipientList(draft.cc), ...recipientList(draft.bcc)];
    if (allRecipients.some((address) => !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(address))) {
      setError('Check the recipient addresses. Separate multiple email addresses with commas.');
      return;
    }
    setReview(true);
  };

  const finishAction = async (action: 'draft' | 'send') => {
    if (isBusy) return;
    const to = recipientList(draft.to);
    const cc = recipientList(draft.cc);
    const bcc = recipientList(draft.bcc);
    if (action === 'send' && to.length === 0) {
      setError('Add at least one recipient before sending.');
      return;
    }
    setIsBusy(true);
    setError(null);
    setStatus(null);
    try {
      const args = {
        ...(to.length ? { to } : {}),
        ...(cc.length ? { cc } : {}),
        ...(bcc.length ? { bcc } : {}),
        ...(draft.subject.trim() ? { subject: draft.subject.trim() } : {}),
        body: draft.body,
        includeSignature: false,
      };
      const raw = await onCallWorkspaceTool('gmail', action === 'draft' ? 'create_draft' : 'send_message', args);
      if (approvalRequired(raw)) {
        setApprovalPending(true);
        setStatus('Google requested approval. Review the approval card in the Jarvis chat. Sending is paused to prevent a duplicate.');
        return;
      }
      setStatus(action === 'draft' ? 'Draft saved in Gmail.' : 'Email sent.');
      setShowCompose(false);
      setReview(false);
      setDraft(EMPTY_DRAFT);
      if (action === 'send') {
        try {
          const refreshed = await onCallWorkspaceTool('gmail', 'search_threads', {
            query: 'in:inbox',
            pageSize: 12,
            view: 'THREAD_VIEW_SUMMARY',
          });
          const record = asRecord(refreshed);
          const payload = parseGoogleWorkspaceDashboard('gmail_dashboard', data.title || 'Gmail', 'Recent inbox messages', {
            ...record,
            folder: 'inbox',
            messages: Array.isArray(record.threads) ? record.threads : Array.isArray(record.messages) ? record.messages : [],
          });
          if (payload && payload.kind === 'gmail_dashboard') onUpdateWebUi(payload);
        } catch {
          setStatus('Email sent. Inbox refresh failed; do not resend the message.');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The Gmail action failed.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-hidden">
      <header className="px-4 sm:px-6 py-4 border-b ui-border flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Mail className="w-5 h-5 ui-accent-text shrink-0" />
            <h2 className="text-lg font-semibold ui-text-primary">{data.title || 'Gmail'}</h2>
          </div>
          <p className="text-xs ui-text-muted mt-1">Recent inbox messages · Compose, save drafts, and send from Jarvis</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a href="https://mail.google.com/mail/u/0/#inbox" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">
            Open Gmail <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button type="button" onClick={startCompose} className="inline-flex items-center gap-1.5 rounded-lg border ui-accent-soft px-3 py-2 text-xs font-medium">
            <PenLine className="w-3.5 h-3.5" /> Compose
          </button>
          <button type="button" onClick={() => void refresh()} disabled={isBusy} className="inline-flex items-center gap-1.5 rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary disabled:opacity-50">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </header>

      {status && <div role="status" className="mx-4 sm:mx-6 mt-3 rounded-lg border ui-border ui-subsurface px-3 py-2 text-xs">{status}</div>}
      {error && <div role="alert" className="mx-4 sm:mx-6 mt-3 rounded-lg border ui-status-error-box px-3 py-2 text-xs">{error}</div>}

      {showCompose && (
        <section className="m-4 sm:m-6 rounded-xl border ui-border ui-subsurface overflow-hidden shrink-0">
          <div className="px-4 py-3 border-b ui-border flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold ui-text-primary">{review ? 'Review email' : 'New email'}</h3>
            <button type="button" onClick={() => { setShowCompose(false); setReview(false); setError(null); }} className="text-xs ui-text-muted hover:ui-text-primary">Close</button>
          </div>
          {review ? (
            <div className="p-4 space-y-3">
              <div className="text-xs ui-text-secondary space-y-1">
                <div><strong>To:</strong> {draft.to || '(none)'}</div>
                {draft.cc && <div><strong>Cc:</strong> {draft.cc}</div>}
                {draft.bcc && <div><strong>Bcc:</strong> {draft.bcc}</div>}
                <div><strong>Subject:</strong> {draft.subject || '(No subject)'}</div>
              </div>
              <pre className="text-xs ui-text-secondary font-sans whitespace-pre-wrap break-words rounded-lg border ui-border p-3 max-h-52 overflow-y-auto">{draft.body}</pre>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setReview(false)} disabled={isBusy} className="rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">Back to edit</button>
                <button type="button" onClick={() => void finishAction('draft')} disabled={isBusy || approvalPending} className="rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary disabled:opacity-50">
                  Save draft
                </button>
                <button type="button" onClick={() => void finishAction('send')} disabled={isBusy || approvalPending || !draft.to.trim()} className="inline-flex items-center gap-1.5 rounded-lg border ui-accent-soft px-3 py-2 text-xs font-semibold disabled:opacity-50">
                  <Send className="w-3.5 h-3.5" /> {isBusy ? 'Working…' : 'Send now'}
                </button>
              </div>
              <p className="text-[11px] ui-text-muted">Nothing is sent until you choose Send now. Google may request an additional approval in the Jarvis chat.</p>
            </div>
          ) : (
            <form onSubmit={submitForReview} className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs ui-text-secondary sm:col-span-2">To
                <input value={draft.to} onChange={(event) => setDraft((current) => ({ ...current, to: event.target.value }))} autoComplete="email" placeholder="recipient@example.com, another@example.com" className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary" />
              </label>
              <label className="text-xs ui-text-secondary">Cc
                <input value={draft.cc} onChange={(event) => setDraft((current) => ({ ...current, cc: event.target.value }))} placeholder="Optional" className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary" />
              </label>
              <label className="text-xs ui-text-secondary">Bcc
                <input value={draft.bcc} onChange={(event) => setDraft((current) => ({ ...current, bcc: event.target.value }))} placeholder="Optional" className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary" />
              </label>
              <label className="text-xs ui-text-secondary sm:col-span-2">Subject
                <input value={draft.subject} onChange={(event) => setDraft((current) => ({ ...current, subject: event.target.value }))} placeholder="Subject" className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary" />
              </label>
              <label className="text-xs ui-text-secondary sm:col-span-2">Message
                <textarea value={draft.body} onChange={(event) => setDraft((current) => ({ ...current, body: event.target.value }))} rows={6} placeholder="Write your message…" className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary resize-y" />
              </label>
              <div className="sm:col-span-2 flex items-center justify-end gap-2">
                <button type="button" onClick={() => { setShowCompose(false); setReview(false); }} className="rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">Cancel</button>
                <button type="submit" className="rounded-lg border ui-accent-soft px-3 py-2 text-xs font-semibold">Review email</button>
              </div>
            </form>
          )}
        </section>
      )}

      <div className="px-4 sm:px-6 py-3 border-b ui-border flex items-center justify-between gap-2 shrink-0">
        <div className="text-sm font-semibold ui-text-primary">Inbox</div>
        <div className="text-xs ui-text-muted">{data.messages.length} shown · {data.messages.filter((message) => message.unread).length} unread</div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto divide-y ui-border">
        {data.messages.length === 0 ? (
          <div className="min-h-48 flex flex-col items-center justify-center text-center gap-2 p-6">
            <Mail className="w-8 h-8 ui-text-muted" />
            <div className="text-sm font-medium ui-text-primary">No recent messages</div>
            <p className="text-xs ui-text-muted max-w-md">Refresh to check your inbox, or open Gmail for full mailbox access.</p>
          </div>
        ) : data.messages.slice(0, 12).map((message: GmailThreadSummary) => (
          <article key={message.id} className={'px-4 sm:px-6 py-3.5 hover:ui-subsurface transition-colors ' + (message.unread ? 'border-l-2 ui-accent-border' : 'border-l-2 border-transparent')}>
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className={'text-xs break-all ' + (message.unread ? 'font-semibold ui-text-primary' : 'font-medium ui-text-secondary')}>{message.sender}</span>
                  <time className="text-[11px] ui-text-muted whitespace-nowrap">{formatReceivedDate(message.date)}</time>
                </div>
                <div className={'text-sm mt-1 break-words ' + (message.unread ? 'font-semibold ui-text-primary' : 'ui-text-secondary')}>{message.subject}</div>
                <p className="text-xs ui-text-muted mt-1 line-clamp-2 break-words">{message.snippet}</p>
              </div>
              <a href={message.viewUrl || 'https://mail.google.com/mail/u/0/#inbox'} target="_blank" rel="noopener noreferrer" aria-label={'Open ' + message.subject + ' in Gmail'} className="rounded-lg border ui-control p-2 ui-text-muted shrink-0">
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </article>
        ))}
      </div>
      <footer className="px-4 sm:px-6 py-3 border-t ui-border text-[11px] ui-text-muted shrink-0">
        This is an inbox overview. Open Gmail for full conversations, search, labels, attachments, and mailbox management.
      </footer>
    </div>
  );
}
