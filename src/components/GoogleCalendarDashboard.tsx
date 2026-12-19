import { useState, type FormEvent } from 'react';
import { CalendarDays, ExternalLink, MapPin, Plus, RefreshCw } from 'lucide-react';
import type { WebUiPayload, WorkspaceCalendarEvent } from '../types/assistant.ts';
import { parseGoogleWorkspaceDashboard, type GoogleWorkspaceDashboardService } from '../webui/googleWorkspace.ts';

type CalendarDashboardData = Extract<WebUiPayload, { kind: 'calendar_dashboard' }>;

interface GoogleCalendarDashboardProps {
  data: CalendarDashboardData;
  onCallWorkspaceTool: (service: GoogleWorkspaceDashboardService, toolName: string, args: Record<string, unknown>) => Promise<unknown>;
  onUpdateWebUi: (payload: WebUiPayload) => void;
}

interface EventDraft {
  summary: string;
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  description: string;
}

function todayInZone(timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return values.year + '-' + values.month + '-' + values.day;
}

function localDateTime(value: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return values.year + '-' + values.month + '-' + values.day + 'T' + values.hour + ':' + values.minute + ':' + values.second;
}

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

function eventRows(value: unknown): unknown[] {
  const record = asRecord(value);
  if (Array.isArray(record.events)) return record.events;
  if (Array.isArray(record.items)) return record.items;
  return [];
}

function approvalRequired(value: unknown): boolean {
  const record = asRecord(value);
  return record.approvalRequired === true || record.resultType === 'input_required';
}

function formatEventTime(event: WorkspaceCalendarEvent, timeZone: string): string {
  if (event.allDay) {
    const parts = event.start.split('-').map(Number);
    const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12));
    return 'All day · ' + new Intl.DateTimeFormat('en-PH', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(date);
  }
  const formatter = new Intl.DateTimeFormat('en-PH', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const start = new Date(event.start);
  if (Number.isNaN(start.getTime())) return event.start;
  const left = formatter.format(start);
  if (!event.end) return left;
  const end = new Date(event.end);
  return Number.isNaN(end.getTime()) ? left : left + ' – ' + formatter.format(end);
}

export function GoogleCalendarDashboard({ data, onCallWorkspaceTool, onUpdateWebUi }: GoogleCalendarDashboardProps) {
  const timeZone = data.timeZone || 'Asia/Manila';
  const defaultCalendarId = data.selectedCalendarId || data.calendars.find((calendar) => calendar.primary)?.id || data.calendars[0]?.id || 'primary';
  const [selectedCalendarId, setSelectedCalendarId] = useState(defaultCalendarId);
  const selectedCalendar = data.calendars.find((calendar) => calendar.id === selectedCalendarId);
  const [showCreate, setShowCreate] = useState(false);
  const [review, setReview] = useState(false);
  const [draft, setDraft] = useState<EventDraft>({
    summary: '',
    date: todayInZone(timeZone),
    startTime: '09:00',
    endTime: '10:00',
    location: '',
    description: '',
  });
  const [isBusy, setIsBusy] = useState(false);
  const [approvalPending, setApprovalPending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = async (calendarId = selectedCalendarId, force = false) => {
    if (isBusy && !force) return;
    setIsBusy(true);
    setError(null);
    try {
      const start = new Date();
      const finish = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
      const startTime = localDateTime(start, timeZone);
      const endTime = localDateTime(finish, timeZone);
      const raw = await onCallWorkspaceTool('calendar', 'list_events', {
        calendarId,
        pageSize: 30,
        startTime,
        endTime,
        timeZone,
        orderBy: 'startTime',
      });
      const record = asRecord(raw);
      const parsed = parseGoogleWorkspaceDashboard('calendar_dashboard', data.title || 'Google Calendar', 'Upcoming events', {
        ...record,
        calendars: data.calendars,
        events: eventRows(raw),
        timeZone,
        selectedCalendarId: calendarId,
        rangeStart: startTime.slice(0, 10),
        rangeEnd: endTime.slice(0, 10),
        view: 'week',
      });
      if (!parsed || parsed.kind !== 'calendar_dashboard') throw new Error('Google Calendar returned an unexpected event list.');
      onUpdateWebUi(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh Google Calendar.');
    } finally {
      setIsBusy(false);
    }
  };

  const changeCalendar = (calendarId: string) => {
    if (!calendarId || calendarId === selectedCalendarId) return;
    setSelectedCalendarId(calendarId);
    setStatus(null);
    setError(null);
    void refresh(calendarId);
  };

  const openCreate = () => {
    setDraft((current) => ({ ...current, date: todayInZone(timeZone) }));
    setReview(false);
    setStatus(null);
    setError(null);
    setShowCreate(true);
  };

  const submitReview = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!draft.summary.trim()) {
      setError('Enter an event title.');
      return;
    }
    if (!draft.date || !draft.startTime || !draft.endTime || draft.endTime <= draft.startTime) {
      setError('Choose a date and a valid end time after the start time.');
      return;
    }
    setReview(true);
  };

  const createEvent = async () => {
    if (isBusy) return;
    setIsBusy(true);
    setError(null);
    setStatus(null);
    try {
      const raw = await onCallWorkspaceTool('calendar', 'create_event', {
        summary: draft.summary.trim(),
        startTime: draft.date + 'T' + draft.startTime,
        endTime: draft.date + 'T' + draft.endTime,
        calendarId: selectedCalendarId,
        timeZone,
        ...(draft.location.trim() ? { location: draft.location.trim() } : {}),
        ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
      });
      if (approvalRequired(raw)) {
        setApprovalPending(true);
        setStatus('Google requested approval. Review the approval card in the Jarvis chat. Event creation is paused to prevent a duplicate.');
        return;
      }
      setStatus('Calendar event created.');
      setShowCreate(false);
      setReview(false);
      setDraft({ summary: '', date: todayInZone(timeZone), startTime: '09:00', endTime: '10:00', location: '', description: '' });
      await refresh(selectedCalendarId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create the calendar event.');
    } finally {
      setIsBusy(false);
    }
  };

  const sortedEvents = [...data.events].sort((a, b) => a.start.localeCompare(b.start));

  return (
    <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-hidden">
      <header className="px-4 sm:px-6 py-4 border-b ui-border flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-5 h-5 ui-accent-text shrink-0" />
            <h2 className="text-lg font-semibold ui-text-primary">{data.title || 'Google Calendar'}</h2>
          </div>
          <p className="text-xs ui-text-muted mt-1">Upcoming events · {selectedCalendar?.name || 'Calendar'} · {timeZone}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.calendars.length > 1 && (
            <label className="inline-flex items-center gap-2 text-xs ui-text-secondary">
              <span>Calendar</span>
              <select
                aria-label="Select calendar"
                value={selectedCalendarId}
                onChange={(event) => changeCalendar(event.target.value)}
                disabled={isBusy}
                className="max-w-[220px] rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary disabled:opacity-50"
              >
                {data.calendars.map((calendar) => (
                  <option key={calendar.id} value={calendar.id}>
                    {calendar.name}{calendar.primary ? ' (Primary)' : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          <a href="https://calendar.google.com/calendar/u/0/r" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">
            Open Calendar <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button type="button" onClick={openCreate} className="inline-flex items-center gap-1.5 rounded-lg border ui-accent-soft px-3 py-2 text-xs font-medium">
            <Plus className="w-3.5 h-3.5" /> Add event
          </button>
          <button type="button" onClick={() => void refresh()} disabled={isBusy} className="inline-flex items-center gap-1.5 rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary disabled:opacity-50">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </header>

      {status && <div role="status" className="mx-4 sm:mx-6 mt-3 rounded-lg border ui-border ui-subsurface px-3 py-2 text-xs">{status}</div>}
      {error && <div role="alert" className="mx-4 sm:mx-6 mt-3 rounded-lg border ui-status-error-box px-3 py-2 text-xs">{error}</div>}

      {showCreate && (
        <section className="m-4 sm:m-6 rounded-xl border ui-border ui-subsurface overflow-hidden shrink-0">
          <div className="px-4 py-3 border-b ui-border flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold ui-text-primary">{review ? 'Review event' : 'New calendar event'}</h3>
            <button type="button" onClick={() => { setShowCreate(false); setReview(false); }} className="text-xs ui-text-muted hover:ui-text-primary">Close</button>
          </div>
          {review ? (
            <div className="p-4 space-y-3">
              <div className="text-sm font-semibold ui-text-primary">{draft.summary}</div>
              <div className="text-xs ui-text-secondary">{draft.date} · {draft.startTime}–{draft.endTime} ({timeZone})</div>
              {draft.location && <div className="text-xs ui-text-secondary">{draft.location}</div>}
              {draft.description && <p className="text-xs ui-text-secondary whitespace-pre-wrap">{draft.description}</p>}
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setReview(false)} disabled={isBusy} className="rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">Back to edit</button>
                <button type="button" onClick={() => void createEvent()} disabled={isBusy || approvalPending} className="rounded-lg border ui-accent-soft px-3 py-2 text-xs font-semibold disabled:opacity-50">{approvalPending ? 'Approval pending' : isBusy ? 'Creating…' : 'Create event'}</button>
              </div>
              <p className="text-[11px] ui-text-muted">The event is created only after you confirm here. Google may request an additional approval in the Jarvis chat.</p>
            </div>
          ) : (
            <form onSubmit={submitReview} className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs ui-text-secondary sm:col-span-2">Event title
                <input value={draft.summary} onChange={(event) => setDraft((current) => ({ ...current, summary: event.target.value }))} required placeholder="Meeting, appointment, reminder…" className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary" />
              </label>
              <label className="text-xs ui-text-secondary">Calendar
                <div className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">
                  {data.calendars.find((calendar) => calendar.id === selectedCalendarId)?.name || 'Primary calendar'}
                </div>
              </label>
              <label className="text-xs ui-text-secondary">Date
                <input type="date" value={draft.date} onChange={(event) => setDraft((current) => ({ ...current, date: event.target.value }))} required className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary" />
              </label>
              <label className="text-xs ui-text-secondary">Start time
                <input type="time" value={draft.startTime} onChange={(event) => setDraft((current) => ({ ...current, startTime: event.target.value }))} required className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary" />
              </label>
              <label className="text-xs ui-text-secondary">End time
                <input type="time" value={draft.endTime} onChange={(event) => setDraft((current) => ({ ...current, endTime: event.target.value }))} required className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary" />
              </label>
              <label className="text-xs ui-text-secondary sm:col-span-2">Location (optional)
                <input value={draft.location} onChange={(event) => setDraft((current) => ({ ...current, location: event.target.value }))} placeholder="Location" className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary" />
              </label>
              <label className="text-xs ui-text-secondary sm:col-span-2">Description (optional)
                <textarea value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} rows={3} placeholder="Event details" className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary resize-y" />
              </label>
              <div className="sm:col-span-2 flex items-center justify-end gap-2">
                <button type="button" onClick={() => setShowCreate(false)} className="rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">Cancel</button>
                <button type="submit" className="rounded-lg border ui-accent-soft px-3 py-2 text-xs font-semibold">Review event</button>
              </div>
            </form>
          )}
        </section>
      )}

      <div className="px-4 sm:px-6 py-3 border-b ui-border flex items-center justify-between gap-2 shrink-0">
        <div className="text-sm font-semibold ui-text-primary">Upcoming</div>
        <div className="text-xs ui-text-muted">{data.events.length} event{data.events.length === 1 ? '' : 's'}</div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto divide-y ui-border">
        {sortedEvents.length === 0 ? (
          <div className="min-h-48 flex flex-col items-center justify-center text-center gap-2 p-6">
            <CalendarDays className="w-8 h-8 ui-text-muted" />
            <div className="text-sm font-medium ui-text-primary">No upcoming events</div>
            <p className="text-xs ui-text-muted max-w-md">Add an event here or open Google Calendar to view your full schedule.</p>
          </div>
        ) : sortedEvents.slice(0, 30).map((event) => (
          <article key={event.calendarId + ':' + event.id} className="px-4 sm:px-6 py-3.5 hover:ui-subsurface transition-colors">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold ui-text-primary break-words">{event.summary}</div>
                <div className="text-xs font-medium ui-accent-text mt-1">{formatEventTime(event, timeZone)}</div>
                {event.location && <div className="mt-1.5 flex items-center gap-1.5 text-xs ui-text-secondary"><MapPin className="w-3 h-3 shrink-0" /><span className="break-words">{event.location}</span></div>}
                {event.description && <p className="mt-1 text-xs ui-text-muted line-clamp-2">{event.description}</p>}
              </div>
              <a href={event.htmlLink || 'https://calendar.google.com/calendar/u/0/r'} target="_blank" rel="noopener noreferrer" aria-label={'Open ' + event.summary + ' in Google Calendar'} className="rounded-lg border ui-control p-2 ui-text-muted shrink-0">
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </article>
        ))}
      </div>
      <footer className="px-4 sm:px-6 py-3 border-t ui-border text-[11px] ui-text-muted shrink-0">
        Jarvis shows your upcoming agenda and supports quick event creation. Open Google Calendar for full scheduling and event management.
      </footer>
    </div>
  );
}
