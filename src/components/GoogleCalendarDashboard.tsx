import { useEffect, useState, type FormEvent } from 'react';
import { Bell, CalendarDays, Check, ExternalLink, MapPin, Plus, RefreshCw } from 'lucide-react';
import type { WebUiPayload, WorkspaceCalendarEvent } from '../types/assistant.ts';
import { ALL_CALENDARS_ID, attachCalendarIdToEvents, parseGoogleWorkspaceDashboard, type GoogleWorkspaceDashboardService } from '../webui/googleWorkspace.ts';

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

interface CalendarReminderSummary {
  id: string;
  dueAt: string;
  leadMinutes: number;
}

const REMINDER_OFFSETS = [0, 5, 10, 15, 30, 60];

function reminderKey(calendarId: string, eventId: string): string {
  return calendarId + ':' + eventId;
}

function formatReminderOffset(minutes: number): string {
  if (minutes === 0) return 'At event time';
  return minutes < 60 ? minutes + ' min before' : (minutes / 60) + ' hour before';
}

function localDateTimeToIso(date: string, time: string, timeZone: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  if (![year, month, day, hour, minute].every(Number.isFinite)) {
    throw new Error('The all-day event date is invalid.');
  }
  const desired = Date.UTC(year!, month! - 1, day!, hour!, minute!, 0);
  let guess = desired;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(guess));
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const represented = Date.UTC(
      Number(values.year),
      Number(values.month) - 1,
      Number(values.day),
      Number(values.hour),
      Number(values.minute),
      Number(values.second)
    );
    const difference = desired - represented;
    if (difference === 0) return new Date(guess).toISOString();
    guess += difference;
  }
  throw new Error('Unable to resolve the event reminder time in ' + timeZone + '.');
}

function eventReminderDueAt(event: WorkspaceCalendarEvent, leadMinutes: number, timeZone: string): string {
  if (event.allDay) return localDateTimeToIso(event.start, '09:00', timeZone);
  const eventStart = Date.parse(event.start);
  if (!Number.isFinite(eventStart)) throw new Error('This event has no valid start time.');
  return new Date(eventStart - leadMinutes * 60_000).toISOString();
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
  const defaultCalendarId = data.selectedCalendarId || (data.calendars.length > 1
    ? ALL_CALENDARS_ID
    : data.calendars.find((calendar) => calendar.primary)?.id || data.calendars[0]?.id || 'primary');
  const [selectedCalendarId, setSelectedCalendarId] = useState(defaultCalendarId);
  const defaultEventCalendarId = data.calendars.find((calendar) => calendar.primary)?.id || data.calendars[0]?.id || 'primary';
  const [eventTargetCalendarId, setEventTargetCalendarId] = useState(
    defaultCalendarId === ALL_CALENDARS_ID ? defaultEventCalendarId : defaultCalendarId
  );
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
  const [eventReminders, setEventReminders] = useState<Record<string, CalendarReminderSummary>>({});
  const [reminderOffsets, setReminderOffsets] = useState<Record<string, number>>({});
  const [reminderBusyKey, setReminderBusyKey] = useState<string | null>(null);
  const [reminderErrors, setReminderErrors] = useState<Record<string, string>>({});
  const [reminderFeedback, setReminderFeedback] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    void fetch('/api/scheduler', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Unable to load scheduled reminders.');
        return response.json() as Promise<{ schedules?: Array<{
          id: string;
          kind: string;
          status: string;
          dueAt: string;
          source?: { type?: string; calendarId?: string; eventId?: string; leadMinutes?: number };
        }> }>;
      })
      .then((payload) => {
        if (!active) return;
        const next: Record<string, CalendarReminderSummary> = {};
        for (const schedule of payload.schedules || []) {
          const source = schedule.source;
          if (
            schedule.kind === 'reminder' &&
            schedule.status === 'scheduled' &&
            source?.type === 'google_calendar_event' &&
            source.calendarId &&
            source.eventId
          ) {
            next[reminderKey(source.calendarId, source.eventId)] = {
              id: schedule.id,
              dueAt: schedule.dueAt,
              leadMinutes: Number.isInteger(source.leadMinutes) ? source.leadMinutes! : 30,
            };
          }
        }
        setEventReminders(next);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [data.events, selectedCalendarId]);

  const refresh = async (calendarId = selectedCalendarId, force = false) => {
    if (isBusy && !force) return;
    setIsBusy(true);
    setError(null);
    try {
      const start = new Date();
      const finish = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
      const startTime = localDateTime(start, timeZone);
      const endTime = localDateTime(finish, timeZone);
      const targetCalendars = calendarId === ALL_CALENDARS_ID
        ? (data.calendars.length > 0 ? data.calendars : [{ id: 'primary', name: 'Primary calendar' }])
        : [{ id: calendarId, name: data.calendars.find((calendar) => calendar.id === calendarId)?.name || 'Calendar' }];
      const combinedEvents: unknown[] = [];
      let nextCalendarIndex = 0;
      let successfulCalendars = 0;
      let failedCalendars = 0;
      const loadCalendarEvents = async () => {
        while (nextCalendarIndex < targetCalendars.length) {
          const calendar = targetCalendars[nextCalendarIndex++];
          if (!calendar) continue;
          try {
            const raw = await onCallWorkspaceTool('calendar', 'list_events', {
              calendarId: calendar.id,
              pageSize: 30,
              startTime,
              endTime,
              timeZone,
              orderBy: 'startTime',
            });
            successfulCalendars += 1;
            combinedEvents.push(...attachCalendarIdToEvents(eventRows(raw), calendar.id));
          } catch {
            failedCalendars += 1;
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(4, targetCalendars.length) }, () => loadCalendarEvents())
      );
      if (successfulCalendars === 0) {
        throw new Error('Unable to load events from any selected Google Calendar. Check calendar permissions and the MCP connection.');
      }
      const parsed = parseGoogleWorkspaceDashboard('calendar_dashboard', data.title || 'Google Calendar', 'Upcoming events', {
        calendars: data.calendars,
        events: combinedEvents,
        timeZone,
        selectedCalendarId: calendarId,
        rangeStart: startTime.slice(0, 10),
        rangeEnd: endTime.slice(0, 10),
        view: 'week',
      });
      if (!parsed || parsed.kind !== 'calendar_dashboard') throw new Error('Google Calendar returned an unexpected event list.');
      setStatus(failedCalendars > 0
        ? 'Loaded ' + successfulCalendars + ' calendar(s); ' + failedCalendars + ' could not be read.'
        : null);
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
    setEventTargetCalendarId(calendarId === ALL_CALENDARS_ID ? defaultEventCalendarId : calendarId);
    setStatus(null);
    setError(null);
    void refresh(calendarId);
  };

  const openCreate = () => {
    setEventTargetCalendarId(selectedCalendarId === ALL_CALENDARS_ID ? defaultEventCalendarId : selectedCalendarId);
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
        calendarId: eventTargetCalendarId,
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

  const notifyMe = async (event: WorkspaceCalendarEvent, leadMinutes: number) => {
    const key = reminderKey(event.calendarId || selectedCalendarId, event.id);
    if (eventReminders[key] || reminderBusyKey) return;
    setReminderBusyKey(key);
    setReminderErrors((current) => ({ ...current, [key]: '' }));
    setReminderFeedback((current) => ({ ...current, [key]: '' }));
    try {
      const dueAt = eventReminderDueAt(event, leadMinutes, timeZone);
      if (Date.parse(dueAt) <= Date.now()) {
        throw new Error(event.allDay
          ? 'The 9:00 AM reminder time for this all-day event has already passed.'
          : 'That reminder time has already passed. Choose a shorter lead time.');
      }
      const safeSummary = event.summary.slice(0, 180);
      const message = event.allDay
        ? 'Your all-day calendar event "' + safeSummary + '" is today.'
        : leadMinutes === 0
          ? 'Your calendar event "' + safeSummary + '" is starting now.'
          : 'Your calendar event "' + safeSummary + '" starts in ' + (leadMinutes < 60
            ? leadMinutes + ' minutes.'
            : (leadMinutes / 60) + ' hour' + (leadMinutes === 60 ? '' : 's') + '.');
      const response = await fetch('/api/scheduler/calendar-event-reminders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          calendarId: event.calendarId || selectedCalendarId,
          eventId: event.id,
          title: event.summary,
          message,
          dueAt,
          timeZone,
          leadMinutes,
        }),
      });
      const payload = await response.json() as {
        error?: string;
        alreadyScheduled?: boolean;
        schedule?: { id: string; dueAt: string; source?: { leadMinutes?: number } };
      };
      if (!response.ok) throw new Error(payload.error || 'Unable to schedule this event reminder.');
      if (!payload.schedule) throw new Error('Jarvis did not return the saved reminder.');
      const savedLeadMinutes = Number.isInteger(payload.schedule.source?.leadMinutes)
        ? payload.schedule.source!.leadMinutes!
        : leadMinutes;
      setEventReminders((current) => ({
        ...current,
        [key]: {
          id: payload.schedule!.id,
          dueAt: payload.schedule!.dueAt,
          leadMinutes: savedLeadMinutes,
        },
      }));
      setReminderFeedback((current) => ({
        ...current,
        [key]: payload.alreadyScheduled
          ? 'A reminder is already scheduled for this event.'
          : event.allDay
            ? 'Reminder set for 9:00 AM on the event day.'
            : 'Reminder set — ' + formatReminderOffset(savedLeadMinutes).toLowerCase() + '.',
      }));
    } catch (err) {
      setReminderErrors((current) => ({
        ...current,
        [key]: err instanceof Error ? err.message : 'Unable to schedule this event reminder.',
      }));
    } finally {
      setReminderBusyKey(null);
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
          <p className="text-xs ui-text-muted mt-1">Upcoming events · {selectedCalendar?.name || (selectedCalendarId === ALL_CALENDARS_ID ? 'All calendars' : 'Calendar')} · {timeZone}</p>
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
                <option value={ALL_CALENDARS_ID}>All calendars</option>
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
              <div className="text-xs ui-text-secondary">{data.calendars.find((calendar) => calendar.id === eventTargetCalendarId)?.name || 'Primary calendar'}</div>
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
                {data.calendars.length > 1 ? (
                  <select
                    aria-label="Event destination calendar"
                    value={eventTargetCalendarId}
                    onChange={(event) => setEventTargetCalendarId(event.target.value)}
                    className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary"
                  >
                    {data.calendars.map((calendar) => (
                      <option key={calendar.id} value={calendar.id}>
                        {calendar.name}{calendar.primary ? ' (Primary)' : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="mt-1 w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">
                    {data.calendars[0]?.name || 'Primary calendar'}
                  </div>
                )}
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
              <div className="flex flex-col items-end gap-2 shrink-0">
                <a href={event.htmlLink || 'https://calendar.google.com/calendar/u/0/r'} target="_blank" rel="noopener noreferrer" aria-label={'Open ' + event.summary + ' in Google Calendar'} className="rounded-lg border ui-control p-2 ui-text-muted">
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                {eventReminders[reminderKey(event.calendarId || selectedCalendarId, event.id)] ? (
                  <div className="inline-flex items-center gap-1 text-[11px] ui-accent-text" role="status">
                    <Check className="w-3.5 h-3.5" />
                    <span>{event.allDay ? 'Reminder set · 9 AM' : 'Reminder set · ' + formatReminderOffset(eventReminders[reminderKey(event.calendarId || selectedCalendarId, event.id)]!.leadMinutes).toLowerCase()}</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {event.allDay ? (
                      <span className="text-[11px] ui-text-muted">9:00 AM</span>
                    ) : (
                      <select
                        aria-label={'Reminder time for ' + event.summary}
                        value={reminderOffsets[reminderKey(event.calendarId || selectedCalendarId, event.id)] ?? 30}
                        onChange={(change) => setReminderOffsets((current) => ({
                          ...current,
                          [reminderKey(event.calendarId || selectedCalendarId, event.id)]: Number(change.target.value),
                        }))}
                        className="max-w-[125px] rounded-lg border ui-control px-2 py-1.5 text-[11px] ui-text-secondary"
                      >
                        {REMINDER_OFFSETS.map((minutes) => (
                          <option key={minutes} value={minutes}>{formatReminderOffset(minutes)}</option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      onClick={() => void notifyMe(event, event.allDay ? 0 : reminderOffsets[reminderKey(event.calendarId || selectedCalendarId, event.id)] ?? 30)}
                      disabled={reminderBusyKey !== null || (() => {
                        try {
                          const lead = event.allDay ? 0 : reminderOffsets[reminderKey(event.calendarId || selectedCalendarId, event.id)] ?? 30;
                          return Date.parse(eventReminderDueAt(event, lead, timeZone)) <= Date.now();
                        } catch {
                          return true;
                        }
                      })()}
                      className="inline-flex items-center gap-1 rounded-lg border ui-control px-2 py-1.5 text-[11px] ui-text-secondary disabled:opacity-50"
                    >
                      <Bell className="w-3.5 h-3.5" />
                      {reminderBusyKey === reminderKey(event.calendarId || selectedCalendarId, event.id) ? 'Setting…' : 'Notify me'}
                    </button>
                  </div>
                )}
                {reminderErrors[reminderKey(event.calendarId || selectedCalendarId, event.id)] && (
                  <span role="alert" className="max-w-[220px] text-right text-[10px] ui-status-error-text">
                    {reminderErrors[reminderKey(event.calendarId || selectedCalendarId, event.id)]}
                  </span>
                )}
                {reminderFeedback[reminderKey(event.calendarId || selectedCalendarId, event.id)] && (
                  <span role="status" className="max-w-[220px] text-right text-[10px] ui-text-muted">
                    {reminderFeedback[reminderKey(event.calendarId || selectedCalendarId, event.id)]}
                  </span>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>
      <footer className="px-4 sm:px-6 py-3 border-t ui-border text-[11px] ui-text-muted shrink-0">
        Jarvis shows your upcoming agenda, quick event creation, and persistent event reminders. Timed events default to 30 minutes before; all-day events notify at 9:00 AM. Open Google Calendar for full scheduling and event management.
      </footer>
    </div>
  );
}
