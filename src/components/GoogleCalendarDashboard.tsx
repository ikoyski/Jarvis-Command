import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, ExternalLink, MapPin, Plus, RefreshCw } from 'lucide-react';
import type { WebUiPayload, WorkspaceCalendarEvent } from '../types/assistant.ts';

type CalendarDashboardData = Extract<WebUiPayload, { kind: 'calendar_dashboard' }>;
type CalendarView = CalendarDashboardData['view'];

interface GoogleCalendarDashboardProps {
  data: CalendarDashboardData;
  onSendPrompt: (prompt: string) => void;
}

function validDateKey(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return undefined;
  const year = match[1];
  const month = match[2];
  const day = match[3];
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return Number.isNaN(date.getTime()) ? undefined : year + '-' + month + '-' + day;
}

function todayInZone(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function rangeFor(anchor: string, view: CalendarView): { start: string; end: string } {
  const safeAnchor = validDateKey(anchor) || new Date().toISOString().slice(0, 10);
  const parts = safeAnchor.split('-').map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (view === 'day') return { start: dateKey(date), end: dateKey(addDays(date, 1)) };
  if (view === 'month') {
    const start = new Date(Date.UTC(parts[0], parts[1] - 1, 1));
    const end = new Date(Date.UTC(parts[0], parts[1], 1));
    return { start: dateKey(start), end: dateKey(end) };
  }
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  const start = addDays(date, -mondayOffset);
  return { start: dateKey(start), end: dateKey(addDays(start, 7)) };
}

function formatDayLabel(value: string): string {
  const parts = value.split('-').map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12));
  return new Intl.DateTimeFormat('en-PH', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function formatEventTime(event: WorkspaceCalendarEvent, timeZone: string): string {
  if (event.allDay) return 'All day';
  const formatter = new Intl.DateTimeFormat('en-PH', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  });
  const format = (value: string | undefined) => {
    if (!value) return undefined;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? undefined : formatter.format(parsed);
  };
  const start = format(event.start);
  const end = format(event.end);
  if (!start) return event.start;
  return end ? start + ' – ' + end : start;
}

function eventDay(event: WorkspaceCalendarEvent, timeZone: string): string {
  if (event.allDay) return validDateKey(event.start) || event.start.slice(0, 10);
  const date = new Date(event.start);
  if (Number.isNaN(date.getTime())) return event.start.slice(0, 10) || 'Date not available';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function shiftAnchor(anchor: string, view: CalendarView, direction: number): string {
  const safe = validDateKey(anchor) || todayInZone('Asia/Manila');
  const parts = safe.split('-').map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (view === 'day') date.setUTCDate(date.getUTCDate() + direction);
  else if (view === 'week') date.setUTCDate(date.getUTCDate() + (7 * direction));
  else date.setUTCMonth(date.getUTCMonth() + direction, 1);
  return dateKey(date);
}

function rangeLabel(start: string, end: string): string {
  const safeStart = validDateKey(start);
  const safeEnd = validDateKey(end);
  if (!safeStart) return 'Choose a date range';
  const parts = safeStart.split('-').map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12));
  const left = new Intl.DateTimeFormat('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(date);
  if (!safeEnd) return left;
  const endParts = safeEnd.split('-').map(Number);
  const inclusiveEnd = new Date(Date.UTC(endParts[0], endParts[1] - 1, endParts[2] - 1, 12));
  const right = new Intl.DateTimeFormat('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(inclusiveEnd);
  return left + ' – ' + right;
}

export function GoogleCalendarDashboard({ data, onSendPrompt }: GoogleCalendarDashboardProps) {
  const timeZone = data.timeZone || 'Asia/Manila';
  const [view, setView] = useState<CalendarView>(data.view || 'week');
  const [anchorDate, setAnchorDate] = useState(validDateKey(data.rangeStart) || todayInZone(timeZone));
  const [calendarId, setCalendarId] = useState(data.selectedCalendarId || data.calendars.find((calendar) => calendar.primary)?.id || data.calendars[0]?.id || '');

  useEffect(() => {
    if (data.rangeStart && validDateKey(data.rangeStart)) setAnchorDate(validDateKey(data.rangeStart)!);
    if (data.view) setView(data.view);
    if (data.selectedCalendarId) setCalendarId(data.selectedCalendarId);
  }, [data.rangeStart, data.rangeEnd, data.view, data.selectedCalendarId]);

  const activeRange = useMemo(() => rangeFor(anchorDate, view), [anchorDate, view]);
  const groupedEvents = useMemo(() => {
    const groups = new Map<string, WorkspaceCalendarEvent[]>();
    for (const event of data.events) {
      const key = eventDay(event, timeZone);
      const entries = groups.get(key) || [];
      entries.push(event);
      groups.set(key, entries);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, events]) => ({
        day,
        events: events.sort((a, b) => a.start.localeCompare(b.start)),
      }));
  }, [data.events, timeZone]);

  const requestRange = (nextAnchor: string, nextView: CalendarView, nextCalendarId = calendarId) => {
    const range = rangeFor(nextAnchor, nextView);
    const selected = data.calendars.find((calendar) => calendar.id === nextCalendarId);
    onSendPrompt(
      'Refresh the Google Calendar dashboard using the connected Calendar MCP. Retrieve events for calendar ID "' +
      nextCalendarId + '"' + (selected ? ' (' + selected.name + ')' : '') +
      ' from ' + range.start + ' inclusive to ' + range.end + ' exclusive, timezone ' + timeZone +
      '. Use the exact calendar ID and tool arguments supported by the discovered Calendar tools. Do not create, change, or delete events. Present a calendar_dashboard payload with the returned calendars, events, selectedCalendarId "' +
      nextCalendarId + '", rangeStart "' + range.start + '", rangeEnd "' + range.end +
      '", view "' + nextView + '", and timeZone "' + timeZone +
      '". Preserve all-day events as date-only values.'
    );
  };

  const changeView = (nextView: CalendarView) => {
    setView(nextView);
    requestRange(anchorDate, nextView);
  };

  const navigate = (direction: number) => {
    const nextAnchor = shiftAnchor(anchorDate, view, direction);
    setAnchorDate(nextAnchor);
    requestRange(nextAnchor, view);
  };

  const selectedCalendar = data.calendars.find((calendar) => calendar.id === calendarId);
  const monthDays = useMemo(() => {
    const parts = (validDateKey(anchorDate) || todayInZone(timeZone)).split('-').map(Number);
    const first = new Date(Date.UTC(parts[0], parts[1] - 1, 1));
    const mondayOffset = (first.getUTCDay() + 6) % 7;
    const gridStart = addDays(first, -mondayOffset);
    return Array.from({ length: 42 }, (_, index) => dateKey(addDays(gridStart, index)));
  }, [anchorDate, timeZone]);
  const eventCountByDay = new Map(groupedEvents.map((group) => [group.day, group.events.length]));
  const currentMonthKey = anchorDate.slice(0, 7);

  return (
    <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-hidden">
      <header className="px-4 sm:px-6 py-4 border-b ui-border flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-5 h-5 ui-accent-text shrink-0" />
            <h2 className="text-lg font-semibold ui-text-primary">{data.title || 'Google Calendar'}</h2>
          </div>
          <p className="text-xs ui-text-muted mt-1">{data.subtitle || 'Your calendars and upcoming events'} · {timeZone}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => onSendPrompt('Help me create a Google Calendar event. Ask for any missing title, date, start/end time, timezone, and calendar details. Create it only after I provide the details, and honor any Google approval request. Do not modify existing events.')} className="inline-flex items-center gap-1.5 rounded-lg border ui-accent-soft px-3 py-2 text-xs font-medium">
            <Plus className="w-3.5 h-3.5" /> Create event
          </button>
          <button type="button" onClick={() => requestRange(anchorDate, view)} className="inline-flex items-center gap-1.5 rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </header>

      <div className="px-4 sm:px-6 py-3 border-b ui-border flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select calendar"
            value={calendarId}
            onChange={(event) => {
              const next = event.target.value;
              setCalendarId(next);
              requestRange(anchorDate, view, next);
            }}
            className="max-w-full rounded-lg border ui-control px-3 py-2 text-xs ui-text-primary"
            disabled={data.calendars.length === 0}
          >
            {data.calendars.map((calendar) => (
              <option key={calendar.id} value={calendar.id}>{calendar.name}{calendar.primary ? ' · Primary' : ''}</option>
            ))}
          </select>
          <div className="inline-flex items-center rounded-lg border ui-border ui-subsurface p-1" role="group" aria-label="Calendar view">
            {(['day', 'week', 'month'] as const).map((option) => (
              <button key={option} type="button" aria-pressed={view === option} onClick={() => changeView(option)} className={'px-3 py-1.5 rounded-md text-xs capitalize ' + (view === option ? 'ui-accent-soft font-semibold' : 'ui-text-muted hover:ui-text-primary')}>
                {option}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => navigate(-1)} aria-label="Previous range" className="rounded-lg border ui-control p-2 ui-text-secondary"><ChevronLeft className="w-4 h-4" /></button>
          <button type="button" onClick={() => {
            const next = todayInZone(timeZone);
            setAnchorDate(next);
            requestRange(next, view);
          }} className="rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">Today</button>
          <button type="button" onClick={() => navigate(1)} aria-label="Next range" className="rounded-lg border ui-control p-2 ui-text-secondary"><ChevronRight className="w-4 h-4" /></button>
          <input
            aria-label="Choose anchor date"
            type="date"
            value={anchorDate}
            onChange={(event) => {
              const next = event.target.value;
              if (!next) return;
              setAnchorDate(next);
              requestRange(next, view);
            }}
            className="max-w-[145px] rounded-lg border ui-control px-2 py-2 text-xs ui-text-primary"
          />
        </div>
      </div>

      <div className="px-4 sm:px-6 py-3 border-b ui-border flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="text-sm font-semibold ui-text-primary">{rangeLabel(data.rangeStart || activeRange.start, data.rangeEnd || activeRange.end)}</div>
        <div className="text-xs ui-text-muted">{data.events.length} event{data.events.length === 1 ? '' : 's'}{selectedCalendar ? ' · ' + selectedCalendar.name : ''}</div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-5">
        {view === 'month' && (
          <section className="rounded-lg border ui-border ui-subsurface p-2 sm:p-3">
            <div className="grid grid-cols-7 gap-1 mb-1">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => (
                <div key={day} className="px-1 py-2 text-center text-[10px] sm:text-xs font-medium ui-text-muted">{day}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {monthDays.map((day) => {
                const count = eventCountByDay.get(day) || 0;
                const inMonth = day.slice(0, 7) === currentMonthKey;
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => {
                      setAnchorDate(day);
                      setView('day');
                      requestRange(day, 'day');
                    }}
                    className={'min-h-[66px] sm:min-h-[92px] rounded-md border p-1.5 text-left transition-colors hover:ui-accent-border ' + (inMonth ? 'ui-surface ui-border' : 'ui-control opacity-60')}
                    aria-label={formatDayLabel(day) + ', ' + count + ' events. Open day view.'}
                  >
                    <span className="text-[11px] sm:text-xs font-semibold ui-text-primary tabular-nums">{Number(day.slice(-2))}</span>
                    {count > 0 && <span className="block mt-1 text-[9px] sm:text-[10px] ui-accent-text font-medium">{count} event{count === 1 ? '' : 's'}</span>}
                    <span className="hidden sm:block mt-1 text-[10px] ui-text-muted line-clamp-2">
                      {groupedEvents.find((group) => group.day === day)?.events.slice(0, 2).map((event) => event.summary).join(' · ')}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
        {groupedEvents.length === 0 ? (
          <div className="min-h-48 flex flex-col items-center justify-center text-center gap-2">
            <CalendarDays className="w-8 h-8 ui-text-muted" />
            <div className="text-sm font-medium ui-text-primary">No events in this range</div>
            <p className="text-xs ui-text-muted max-w-md">There are no events in the returned date range, or the selected calendar has not been loaded yet. Refresh to check again.</p>
          </div>
        ) : groupedEvents.map(({ day, events }) => (
          <section key={day} className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold ui-text-primary">{formatDayLabel(day)}</h3>
              <span className="text-xs ui-text-muted tabular-nums">{events.length} event{events.length === 1 ? '' : 's'}</span>
            </div>
            <div className="space-y-2">
              {events.map((event) => (
                <article key={event.calendarId + ':' + event.id} className="rounded-lg border ui-subsurface p-3.5 sm:p-4 flex flex-col gap-3">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold ui-text-primary break-words">{event.summary}</span>
                        {event.status && event.status !== 'confirmed' && <span className="rounded-full border ui-border px-2 py-0.5 text-[10px] ui-text-muted capitalize">{event.status}</span>}
                      </div>
                      <div className="mt-1 text-xs font-medium ui-accent-text tabular-nums">{formatEventTime(event, timeZone)}</div>
                      {event.location && <div className="mt-1.5 flex items-center gap-1.5 text-xs ui-text-secondary"><MapPin className="w-3 h-3 shrink-0" /><span className="break-words">{event.location}</span></div>}
                      {event.description && <p className="mt-2 text-xs ui-text-muted whitespace-pre-wrap break-words line-clamp-4">{event.description}</p>}
                      {typeof event.attendeesCount === 'number' && <div className="mt-2 text-[11px] ui-text-muted">{event.attendeesCount} attendee{event.attendeesCount === 1 ? '' : 's'}</div>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button type="button" onClick={() => onSendPrompt('Create a Jarvis reminder 15 minutes before this Google Calendar event: "' + event.summary + '". Event start is ' + event.start + '; allDay=' + event.allDay + '; timezone=' + timeZone + '. Use the exact event time and the Jarvis Scheduler. If it is an all-day event or not in the future, ask me for a reminder time instead of guessing. Do not modify the calendar event.')} className="rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary">Remind me</button>
                      {event.htmlLink && <a href={event.htmlLink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary"><span>Open event</span><ExternalLink className="w-3 h-3" /></a>}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
