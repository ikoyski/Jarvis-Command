import crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

export type SchedulerKind = 'timer' | 'alarm' | 'reminder' | 'home_assistant_action';
export type SchedulerStatus = 'scheduled' | 'running' | 'completed' | 'cancelled' | 'failed';
export type SchedulerFrequency = 'daily' | 'weekdays' | 'weekends' | 'weekly';

export interface SchedulerRecurrence {
  frequency: SchedulerFrequency;
  localTime: string;
  dayOfWeek?: number;
}

export interface ScheduledHomeAssistantAction {
  entityId: string;
  action: 'turn_on' | 'turn_off';
  brightness?: number;
}

export interface SchedulerCalendarEventSource {
  type: 'google_calendar_event';
  calendarId: string;
  eventId: string;
  leadMinutes: number;
}

export interface SchedulerEntry {
  id: string;
  kind: SchedulerKind;
  title: string;
  message?: string;
  dueAt: string;
  timeZone: string;
  recurrence?: SchedulerRecurrence;
  homeAssistantAction?: ScheduledHomeAssistantAction;
  source?: SchedulerCalendarEventSource;
  status: SchedulerStatus;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  lastRunAt?: string;
  lastRunStatus?: 'running' | 'completed' | 'failed' | 'skipped';
  lastError?: string;
  runCount: number;
}

export interface SchedulerNotification {
  id: string;
  type: 'scheduler';
  status: 'completed' | 'error';
  title: string;
  text: string;
  timestamp: string;
  engineUsed: 'Jarvis Scheduler';
}

interface PersistedSchedulerState {
  version: 1;
  schedules: SchedulerEntry[];
  pendingNotifications: SchedulerNotification[];
}

interface SchedulerServiceOptions {
  dataDir?: string;
  timeZone?: string;
  clock?: () => number;
  executeHomeAssistantAction?: (
    action: ScheduledHomeAssistantAction
  ) => Promise<{ entityName: string; state: string }>;
  publishNotification?: (notification: SchedulerNotification) => void;
}

const MAX_TIMER_SECONDS = 7 * 24 * 60 * 60;
const MAX_SCHEDULES = 500;
const MAX_PENDING_NOTIFICATIONS = 250;
const MAX_ACTION_LATENESS_MS = 5 * 60 * 1000;
const DEFAULT_TIME_ZONE = 'Asia/Manila';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function validateTimeZone(value: string): string {
  const timeZone = value.trim();
  if (!timeZone || timeZone.length > 100) throw new Error('A valid IANA timezone is required.');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(0);
  } catch {
    throw new Error('Timezone must be a valid IANA timezone, such as Asia/Manila.');
  }
  return timeZone;
}

function formatClockInTimeZone(timestamp: number, timeZone: string): {
  localDate: string;
  localTime: string;
  utcOffset: string;
  localTimestamp: string;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'longOffset',
  }).formatToParts(new Date(timestamp));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const localDate = String(values.year) + '-' + String(values.month) + '-' + String(values.day);
  const localTime = String(values.hour) + ':' + String(values.minute) + ':' + String(values.second);
  const rawOffset = String(values.timeZoneName || 'GMT');
  const utcOffset = rawOffset.replace(/^GMT/, '') || '+00:00';
  return { localDate, localTime, utcOffset, localTimestamp: localDate + 'T' + localTime + utcOffset };
}

function validateDueAt(value: string, now: number, timeZone = DEFAULT_TIME_ZONE): string {
  if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value.trim())) {
    throw new Error('Provide a full ISO-8601 date and time with an explicit timezone offset.');
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new Error('The requested date and time is invalid.');
  if (timestamp <= now) {
    const current = formatClockInTimeZone(now, timeZone);
    throw new Error(
      'The requested date and time must be in the future. Current scheduler time is ' +
      current.localTimestamp + ' (' + timeZone + '; UTC ' + new Date(now).toISOString() + ').'
    );
  }
  return new Date(timestamp).toISOString();
}

function validateRecurrence(recurrence: SchedulerRecurrence): SchedulerRecurrence {
  if (!['daily', 'weekdays', 'weekends', 'weekly'].includes(recurrence.frequency)) {
    throw new Error('Unsupported recurrence frequency.');
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(recurrence.localTime)) {
    throw new Error('Recurring schedules require a local time in HH:mm 24-hour format.');
  }
  if (recurrence.frequency === 'weekly' &&
      (!Number.isInteger(recurrence.dayOfWeek) || recurrence.dayOfWeek! < 0 || recurrence.dayOfWeek! > 6)) {
    throw new Error('Weekly schedules require dayOfWeek from 0 (Sunday) to 6 (Saturday).');
  }
  return clone(recurrence);
}

function localDateParts(timestamp: number, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestamp));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

function localDateTimeToEpoch(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): number {
  const desired = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = desired;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const actual = localDateParts(guess, timeZone);
    const represented = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second
    );
    const difference = desired - represented;
    if (difference === 0) return guess;
    guess += difference;
  }
  const verified = localDateParts(guess, timeZone);
  if (
    verified.year !== year ||
    verified.month !== month ||
    verified.day !== day ||
    verified.hour !== hour ||
    verified.minute !== minute
  ) {
    throw new Error('That local time does not exist in the selected timezone because of a clock change.');
  }
  return guess;
}

export function calculateNextOccurrence(
  afterTimestamp: number,
  inputRecurrence: SchedulerRecurrence,
  inputTimeZone = DEFAULT_TIME_ZONE
): Date {
  const recurrence = validateRecurrence(inputRecurrence);
  const timeZone = validateTimeZone(inputTimeZone);
  const current = localDateParts(afterTimestamp, timeZone);
  const baseDay = Date.UTC(current.year, current.month - 1, current.day);

  for (let offset = 0; offset <= 14; offset += 1) {
    const date = new Date(baseDay + offset * 24 * 60 * 60 * 1000);
    const weekday = date.getUTCDay();
    const matches = recurrence.frequency === 'daily'
      || (recurrence.frequency === 'weekdays' && weekday >= 1 && weekday <= 5)
      || (recurrence.frequency === 'weekends' && (weekday === 0 || weekday === 6))
      || (recurrence.frequency === 'weekly' && weekday === recurrence.dayOfWeek);
    if (!matches) continue;

    const [hour, minute] = recurrence.localTime.split(':').map(Number);
    try {
      const candidate = localDateTimeToEpoch(
        date.getUTCFullYear(),
        date.getUTCMonth() + 1,
        date.getUTCDate(),
        hour!,
        minute!,
        timeZone
      );
      if (candidate > afterTimestamp) return new Date(candidate);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('does not exist')) throw error;
    }
  }

  throw new Error('Unable to calculate the next recurring schedule occurrence.');
}

export class SchedulerService {
  private readonly dataDir: string;
  private readonly filePath: string;
  private readonly clock: () => number;
  private readonly configuredTimeZone: string;
  private state: PersistedSchedulerState = {
    version: 1,
    schedules: [],
    pendingNotifications: [],
  };
  private initialized = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private processing = false;
  private lock: Promise<void> = Promise.resolve();
  private actionExecutor?: SchedulerServiceOptions['executeHomeAssistantAction'];
  private notificationPublisher?: SchedulerServiceOptions['publishNotification'];

  constructor(options: SchedulerServiceOptions = {}) {
    this.dataDir = options.dataDir || process.env.JARVIS_DATA_DIR?.trim() || path.resolve(process.cwd(), 'data');
    this.filePath = path.join(this.dataDir, 'scheduler.json');
    this.clock = options.clock || Date.now;
    this.configuredTimeZone = validateTimeZone(
      options.timeZone || process.env.SCHEDULER_TIME_ZONE?.trim() || DEFAULT_TIME_ZONE
    );
    this.actionExecutor = options.executeHomeAssistantAction;
    this.notificationPublisher = options.publishNotification;
  }

  get timeZone(): string {
    return this.configuredTimeZone;
  }

  getCurrentDateTime(): {
    epochMilliseconds: number;
    utcTimestamp: string;
    timeZone: string;
    localDate: string;
    localTime: string;
    utcOffset: string;
    localTimestamp: string;
    serverTimeZone: string;
  } {
    const now = this.clock();
    const local = formatClockInTimeZone(now, this.configuredTimeZone);
    return {
      epochMilliseconds: now,
      utcTimestamp: new Date(now).toISOString(),
      timeZone: this.configuredTimeZone,
      ...local,
      serverTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown',
    };
  }

  setHomeAssistantActionExecutor(
    executor: NonNullable<SchedulerServiceOptions['executeHomeAssistantAction']>
  ): void {
    this.actionExecutor = executor;
  }

  setNotificationPublisher(
    publisher: NonNullable<SchedulerServiceOptions['publishNotification']>
  ): void {
    this.notificationPublisher = publisher;
  }

  private async exclusive<T>(operation: () => Promise<T> | T): Promise<T> {
    const previous = this.lock;
    let release!: () => void;
    this.lock = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  private assertInitialized(): void {
    if (!this.initialized) throw new Error('Scheduler storage has not been initialized.');
  }

  private async persist(): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    await fs.chmod(this.dataDir, 0o700).catch(() => undefined);
    const temporaryPath = this.filePath + '.' + process.pid + '.' + crypto.randomUUID() + '.tmp';
    const handle = await fs.open(temporaryPath, 'w', 0o600);
    try {
      await handle.writeFile(JSON.stringify(this.state, null, 2) + '\n', 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporaryPath, this.filePath);
    await fs.chmod(this.filePath, 0o600);
  }

  private ensureCapacity(): void {
    if (this.state.schedules.length < MAX_SCHEDULES) return;
    const removable = this.state.schedules
      .filter((item) => item.status !== 'scheduled' && item.status !== 'running')
      .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
    const removeCount = this.state.schedules.length - MAX_SCHEDULES + 1;
    if (removable.length < removeCount) {
      throw new Error('Scheduler is full because all retained entries are still active. Cancel an existing schedule before creating another.');
    }
    const removeIds = new Set(removable.slice(0, removeCount).map((item) => item.id));
    this.state.schedules = this.state.schedules.filter((item) => !removeIds.has(item.id));
  }

  private addNotification(
    schedule: SchedulerEntry,
    text: string,
    status: 'completed' | 'error' = 'completed',
    timestamp = this.clock()
  ): SchedulerNotification {
    const notification: SchedulerNotification = {
      id: 'scheduler-' + crypto.randomUUID(),
      type: 'scheduler',
      status,
      title: schedule.title,
      text,
      timestamp: new Date(timestamp).toISOString(),
      engineUsed: 'Jarvis Scheduler',
    };
    this.state.pendingNotifications.push(notification);
    if (this.state.pendingNotifications.length > MAX_PENDING_NOTIFICATIONS) {
      this.state.pendingNotifications.splice(
        0,
        this.state.pendingNotifications.length - MAX_PENDING_NOTIFICATIONS
      );
    }
    return notification;
  }

  private publish(notifications: SchedulerNotification[]): void {
    for (const notification of notifications) {
      try {
        this.notificationPublisher?.(clone(notification));
      } catch (error) {
        console.warn('Scheduler notification publisher failed:', error);
      }
    }
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    await fs.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    await fs.chmod(this.dataDir, 0o700).catch(() => undefined);

    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as PersistedSchedulerState;
      if (
        parsed?.version !== 1 ||
        !Array.isArray(parsed.schedules) ||
        !Array.isArray(parsed.pendingNotifications)
      ) {
        throw new Error('Scheduler storage has an unsupported or invalid format.');
      }
      this.state = {
        version: 1,
        schedules: parsed.schedules.filter((item) =>
          item && typeof item.id === 'string' &&
          ['timer', 'alarm', 'reminder', 'home_assistant_action'].includes(item.kind) &&
          ['scheduled', 'running', 'completed', 'cancelled', 'failed'].includes(item.status) &&
          typeof item.dueAt === 'string'
        ),
        pendingNotifications: parsed.pendingNotifications.filter((item) =>
          item && typeof item.id === 'string' &&
          item.type === 'scheduler' &&
          typeof item.text === 'string'
        ),
      };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        this.state = { version: 1, schedules: [], pendingNotifications: [] };
      } else if (
        error instanceof SyntaxError ||
        (error instanceof Error && error.message.includes('unsupported or invalid format'))
      ) {
        const backupPath = this.filePath + '.corrupt-' + this.clock();
        await fs.rename(this.filePath, backupPath);
        console.error('Scheduler storage was malformed. A copy was preserved at ' + backupPath, error);
        this.state = { version: 1, schedules: [], pendingNotifications: [] };
      } else {
        throw error;
      }
    }

    const recovered: SchedulerNotification[] = [];
    const now = this.clock();
    for (const schedule of this.state.schedules) {
      if (schedule.status === 'running') {
        schedule.status = 'failed';
        schedule.lastRunStatus = 'failed';
        schedule.lastError = 'Jarvis restarted while this one-time action was running. It was not retried to prevent duplicate device actions.';
        schedule.completedAt = new Date(now).toISOString();
        recovered.push(this.addNotification(
          schedule,
          'Sir, the scheduled action "' + schedule.title + '" was interrupted by a Jarvis restart and was not retried.',
          'error',
          now
        ));
      } else if (schedule.status === 'scheduled' && schedule.lastRunStatus === 'running') {
        schedule.lastRunStatus = 'failed';
        schedule.lastError = 'Jarvis restarted while this recurring action was running. That occurrence was skipped to prevent duplicate device actions.';
        recovered.push(this.addNotification(
          schedule,
          'Sir, one occurrence of "' + schedule.title + '" was interrupted by a Jarvis restart. The next occurrence remains scheduled.',
          'error',
          now
        ));
      }
    }
    this.initialized = true;
    await this.exclusive(async () => this.persist());
    this.publish(recovered);
  }

  start(): void {
    this.assertInitialized();
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.processDueSchedules().catch((error) => {
        console.error('Scheduler execution cycle failed:', error);
      });
    }, 1_000);
    this.timer.unref?.();
    void this.processDueSchedules().catch((error) => {
      console.error('Scheduler initial execution cycle failed:', error);
    });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  listSchedules(filters: { kind?: SchedulerKind; status?: SchedulerStatus } = {}): SchedulerEntry[] {
    this.assertInitialized();
    return clone(this.state.schedules
      .filter((item) => (!filters.kind || item.kind === filters.kind) && (!filters.status || item.status === filters.status))
      .sort((a, b) => {
        const aActive = a.status === 'scheduled' || a.status === 'running';
        const bActive = b.status === 'scheduled' || b.status === 'running';
        if (aActive !== bActive) return aActive ? -1 : 1;
        if (aActive) return Date.parse(a.dueAt) - Date.parse(b.dueAt);
        return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      })
      .slice(0, 100));
  }

  getPendingNotifications(): SchedulerNotification[] {
    this.assertInitialized();
    return clone(this.state.pendingNotifications);
  }

  async acknowledgeNotification(id: string): Promise<boolean> {
    this.assertInitialized();
    return this.exclusive(async () => {
      const index = this.state.pendingNotifications.findIndex((item) => item.id === id);
      if (index < 0) return false;
      this.state.pendingNotifications.splice(index, 1);
      await this.persist();
      return true;
    });
  }

  async createTimer(durationSeconds: number, label?: string): Promise<SchedulerEntry> {
    this.assertInitialized();
    if (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > MAX_TIMER_SECONDS) {
      throw new Error('Timer duration must be from 1 second up to 7 days.');
    }
    return this.exclusive(async () => {
      this.ensureCapacity();
      const now = this.clock();
      const title = label?.trim().slice(0, 120) || 'Timer';
      const entry: SchedulerEntry = {
        id: crypto.randomUUID(),
        kind: 'timer',
        title,
        dueAt: new Date(now + durationSeconds * 1000).toISOString(),
        timeZone: this.configuredTimeZone,
        status: 'scheduled',
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
        runCount: 0,
      };
      this.state.schedules.push(entry);
      await this.persist();
      return clone(entry);
    });
  }

  async createAlarm(input: {
    dueAt?: string;
    label?: string;
    recurrence?: SchedulerRecurrence;
    timeZone?: string;
  }): Promise<SchedulerEntry> {
    return this.createTimedSchedule('alarm', input.label?.trim() || 'Alarm', undefined, input);
  }

  async createReminder(input: {
    dueAt?: string;
    message: string;
    recurrence?: SchedulerRecurrence;
    timeZone?: string;
  }): Promise<SchedulerEntry> {
    const message = input.message.trim().slice(0, 300);
    if (!message) throw new Error('A reminder message is required.');
    return this.createTimedSchedule('reminder', message, message, input);
  }

  async createCalendarEventReminder(input: {
    calendarId: string;
    eventId: string;
    title: string;
    message: string;
    dueAt: string;
    timeZone?: string;
    leadMinutes: number;
  }): Promise<{ schedule: SchedulerEntry; alreadyScheduled: boolean }> {
    this.assertInitialized();
    const calendarId = input.calendarId.trim().slice(0, 512);
    const eventId = input.eventId.trim().slice(0, 512);
    const title = input.title.trim().slice(0, 120);
    const message = input.message.trim().slice(0, 300);
    if (!calendarId || !eventId || !title || !message) {
      throw new Error('Calendar ID, event ID, event title, and reminder message are required.');
    }
    if (!Number.isInteger(input.leadMinutes) || input.leadMinutes < 0 || input.leadMinutes > 24 * 60) {
      throw new Error('Calendar reminder lead time must be from 0 minutes up to 24 hours.');
    }
    const timeZone = validateTimeZone(input.timeZone || this.configuredTimeZone);

    return this.exclusive(async () => {
      const existing = this.state.schedules.find((item) =>
        item.kind === 'reminder' &&
        item.status === 'scheduled' &&
        item.source?.type === 'google_calendar_event' &&
        item.source.calendarId === calendarId &&
        item.source.eventId === eventId
      );
      if (existing) return { schedule: clone(existing), alreadyScheduled: true };

      this.ensureCapacity();
      const now = this.clock();
      const dueAt = validateDueAt(input.dueAt, now, timeZone);
      const schedule: SchedulerEntry = {
        id: crypto.randomUUID(),
        kind: 'reminder',
        title: 'Calendar: ' + title,
        message,
        dueAt,
        timeZone,
        source: {
          type: 'google_calendar_event',
          calendarId,
          eventId,
          leadMinutes: input.leadMinutes,
        },
        status: 'scheduled',
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
        runCount: 0,
      };
      this.state.schedules.push(schedule);
      await this.persist();
      return { schedule: clone(schedule), alreadyScheduled: false };
    });
  }

  async createHomeAssistantAction(input: {
    dueAt?: string;
    delaySeconds?: number;
    label?: string;
    entityId: string;
    action: 'turn_on' | 'turn_off';
    brightness?: number;
    recurrence?: SchedulerRecurrence;
    timeZone?: string;
  }): Promise<SchedulerEntry> {
    if (!/^(?:light|switch)[.][a-z0-9_]+$/i.test(input.entityId)) {
      throw new Error('Scheduled Home Assistant actions require an exact light or ordinary relay switch entity ID.');
    }
    const entityDomain = input.entityId.split('.')[0]?.toLocaleLowerCase();
    if (input.brightness !== undefined && entityDomain !== 'light') {
      throw new Error('Brightness can only be set for a scheduled light turn_on action.');
    }
    if (input.action === 'turn_off' && input.brightness !== undefined) {
      throw new Error('Brightness can only be set for a scheduled turn_on action.');
    }
    if (input.brightness !== undefined &&
        (!Number.isFinite(input.brightness) || input.brightness < 1 || input.brightness > 100)) {
      throw new Error('Brightness must be between 1 and 100.');
    }
    const action: ScheduledHomeAssistantAction = {
      entityId: input.entityId,
      action: input.action,
      ...(input.brightness !== undefined ? { brightness: input.brightness } : {}),
    };
    const label = input.label?.trim() || (input.action === 'turn_on' ? 'Turn on ' : 'Turn off ') + input.entityId;
    const entry = await this.createTimedSchedule('home_assistant_action', label, undefined, input, action);
    return entry;
  }

  private async createTimedSchedule(
    kind: 'alarm' | 'reminder' | 'home_assistant_action',
    title: string,
    message: string | undefined,
    input: {
      dueAt?: string;
      delaySeconds?: number;
      recurrence?: SchedulerRecurrence;
      timeZone?: string;
    },
    action?: ScheduledHomeAssistantAction
  ): Promise<SchedulerEntry> {
    this.assertInitialized();
    return this.exclusive(async () => {
      if (this.state.schedules.length >= MAX_SCHEDULES) throw new Error('Scheduler is full. Cancel or clear old schedules first.');
      const now = this.clock();
      const timeZone = validateTimeZone(input.timeZone || this.configuredTimeZone);
      let recurrence: SchedulerRecurrence | undefined;
      let dueAt: string;
      const hasDueAt = input.dueAt !== undefined;
      const hasDelay = input.delaySeconds !== undefined;
      const hasRecurrence = input.recurrence !== undefined;
      if (Number(hasDueAt) + Number(hasDelay) + Number(hasRecurrence) !== 1) {
        throw new Error('Provide exactly one scheduling mode: dueAt, delaySeconds, or recurrence.');
      }
      if (hasDelay) {
        if (!Number.isInteger(input.delaySeconds) || input.delaySeconds! < 1 || input.delaySeconds! > MAX_TIMER_SECONDS) {
          throw new Error('Scheduled action delay must be from 1 second up to 7 days.');
        }
        dueAt = new Date(now + input.delaySeconds! * 1000).toISOString();
      } else if (hasRecurrence) {
        recurrence = validateRecurrence(input.recurrence!);
        dueAt = calculateNextOccurrence(now, recurrence, timeZone).toISOString();
      } else {
        dueAt = validateDueAt(input.dueAt!, now, timeZone);
      }
      const entry: SchedulerEntry = {
        id: crypto.randomUUID(),
        kind,
        title: title.slice(0, 120),
        ...(message ? { message } : {}),
        dueAt,
        timeZone,
        ...(recurrence ? { recurrence } : {}),
        ...(action ? { homeAssistantAction: action } : {}),
        status: 'scheduled',
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
        runCount: 0,
      };
      this.state.schedules.push(entry);
      await this.persist();
      return clone(entry);
    });
  }

  async cancelSchedule(id: string): Promise<SchedulerEntry> {
    this.assertInitialized();
    return this.exclusive(async () => {
      const schedule = this.state.schedules.find((item) => item.id === id);
      if (!schedule) throw new Error('Schedule not found. Call scheduler_list to find its exact ID.');
      if (schedule.status !== 'scheduled') throw new Error('Only a pending schedule can be cancelled.');
      schedule.status = 'cancelled';
      schedule.updatedAt = new Date(this.clock()).toISOString();
      await this.persist();
      return clone(schedule);
    });
  }

  async reschedule(id: string, dueAt: string): Promise<SchedulerEntry> {
    this.assertInitialized();
    return this.exclusive(async () => {
      const schedule = this.state.schedules.find((item) => item.id === id);
      if (!schedule) throw new Error('Schedule not found. Call scheduler_list to find its exact ID.');
      if (!['alarm', 'reminder'].includes(schedule.kind)) {
        throw new Error('Only alarms and reminders can be rescheduled. Use scheduler_extend_timer for a timer.');
      }
      if (schedule.status !== 'scheduled') throw new Error('Only a pending schedule can be rescheduled.');
      const now = this.clock();
      schedule.dueAt = validateDueAt(dueAt, now, schedule.timeZone);
      schedule.updatedAt = new Date(now).toISOString();
      await this.persist();
      return clone(schedule);
    });
  }

  async snooze(id: string, minutes: number): Promise<SchedulerEntry> {
    this.assertInitialized();
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 24 * 60) {
      throw new Error('Snooze duration must be from 1 minute up to 24 hours.');
    }
    return this.exclusive(async () => {
      const schedule = this.state.schedules.find((item) => item.id === id);
      if (!schedule) throw new Error('Schedule not found. Call scheduler_list to find its exact ID.');
      if (!['scheduled', 'completed'].includes(schedule.status) || !['alarm', 'reminder'].includes(schedule.kind)) {
        throw new Error('Only an alarm or reminder that is pending or has just fired can be snoozed.');
      }
      const now = this.clock();
      schedule.dueAt = new Date(now + minutes * 60 * 1000).toISOString();
      schedule.status = 'scheduled';
      delete schedule.completedAt;
      delete schedule.lastRunStatus;
      delete schedule.lastError;
      schedule.updatedAt = new Date(now).toISOString();
      await this.persist();
      return clone(schedule);
    });
  }

  async extendTimer(id: string, additionalSeconds: number): Promise<SchedulerEntry> {
    this.assertInitialized();
    if (!Number.isInteger(additionalSeconds) || additionalSeconds < 1 || additionalSeconds > MAX_TIMER_SECONDS) {
      throw new Error('Additional timer time must be from 1 second up to 7 days.');
    }
    return this.exclusive(async () => {
      const schedule = this.state.schedules.find((item) => item.id === id);
      if (!schedule) throw new Error('Timer not found. Call scheduler_list to find its exact ID.');
      if (schedule.status !== 'scheduled' || schedule.kind !== 'timer') {
        throw new Error('Only a pending timer can be extended.');
      }
      const now = this.clock();
      const updatedDue = Math.max(Date.parse(schedule.dueAt), now) + additionalSeconds * 1000;
      if (updatedDue > now + MAX_TIMER_SECONDS * 1000) {
        throw new Error('The updated timer cannot exceed 7 days from now.');
      }
      schedule.dueAt = new Date(updatedDue).toISOString();
      schedule.updatedAt = new Date(now).toISOString();
      await this.persist();
      return clone(schedule);
    });
  }

  private alertText(schedule: SchedulerEntry, lateByMs: number): string {
    const lateNote = lateByMs > 30_000 ? ' It became due while Jarvis was unavailable.' : '';
    if (schedule.kind === 'timer') return 'Sir, your timer "' + schedule.title + '" has finished.' + lateNote;
    if (schedule.kind === 'alarm') return 'Sir, this is your alarm: ' + schedule.title + '.' + lateNote;
    if (schedule.kind === 'reminder') return 'Sir, a reminder is due: ' + (schedule.message || schedule.title) + '.' + lateNote;
    return 'Sir, your scheduled Home Assistant action is due: ' + schedule.title + '.';
  }

  async processDueSchedules(now = this.clock()): Promise<void> {
    this.assertInitialized();
    if (this.processing) return;
    this.processing = true;
    try {
      const prepared = await this.exclusive(async () => {
        const jobs: SchedulerEntry[] = [];
        const notifications: SchedulerNotification[] = [];
        let changed = false;
        const due = this.state.schedules
          .filter((item) => item.status === 'scheduled' && Date.parse(item.dueAt) <= now)
          .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))
          .slice(0, 50);

        let actionClaimed = false;
        for (const schedule of due) {
          const lateBy = Math.max(0, now - Date.parse(schedule.dueAt));
          const overdueAction = schedule.kind === 'home_assistant_action' && lateBy > MAX_ACTION_LATENESS_MS;
          // Persist at most one action as running per cycle. If Jarvis restarts
          // mid-batch, this prevents later, not-yet-attempted actions being lost.
          if (schedule.kind === 'home_assistant_action' && !overdueAction && actionClaimed) continue;
          changed = true;
          if (overdueAction) {
            if (schedule.recurrence) {
              schedule.dueAt = calculateNextOccurrence(now, schedule.recurrence, schedule.timeZone).toISOString();
              schedule.lastRunAt = new Date(now).toISOString();
              schedule.lastRunStatus = 'skipped';
              schedule.lastError = 'This occurrence was more than five minutes overdue. It was skipped for safety; the next occurrence remains scheduled.';
              schedule.runCount += 1;
            } else {
              schedule.status = 'failed';
              schedule.lastRunAt = new Date(now).toISOString();
              schedule.lastRunStatus = 'skipped';
              schedule.lastError = 'This action was more than five minutes overdue and was skipped for safety.';
              schedule.completedAt = new Date(now).toISOString();
            }
            schedule.updatedAt = new Date(now).toISOString();
            notifications.push(this.addNotification(
              schedule,
              'Sir, the scheduled Home Assistant action "' + schedule.title + '" was skipped because it was more than five minutes overdue. No device action was sent.',
              'error',
              now
            ));
            continue;
          }

          if (schedule.recurrence) {
            schedule.dueAt = calculateNextOccurrence(now, schedule.recurrence, schedule.timeZone).toISOString();
            schedule.lastRunAt = new Date(now).toISOString();
            schedule.lastRunStatus = schedule.kind === 'home_assistant_action' ? 'running' : 'completed';
            schedule.lastError = undefined;
            schedule.runCount += 1;
            schedule.updatedAt = new Date(now).toISOString();
            if (schedule.kind === 'home_assistant_action') {
              jobs.push(clone(schedule));
              actionClaimed = true;
            } else {
              notifications.push(this.addNotification(schedule, this.alertText(schedule, lateBy), 'completed', now));
            }
          } else if (schedule.kind === 'home_assistant_action') {
            schedule.status = 'running';
            schedule.lastRunAt = new Date(now).toISOString();
            schedule.lastRunStatus = 'running';
            schedule.updatedAt = new Date(now).toISOString();
            jobs.push(clone(schedule));
            actionClaimed = true;
          } else {
            schedule.status = 'completed';
            schedule.completedAt = new Date(now).toISOString();
            schedule.lastRunAt = new Date(now).toISOString();
            schedule.lastRunStatus = 'completed';
            schedule.runCount += 1;
            schedule.updatedAt = new Date(now).toISOString();
            notifications.push(this.addNotification(schedule, this.alertText(schedule, lateBy), 'completed', now));
          }
        }

        if (changed) await this.persist();
        return { jobs, notifications };
      });

      this.publish(prepared.notifications);
      for (const job of prepared.jobs) {
        await this.executeClaimedAction(job);
      }
    } finally {
      this.processing = false;
    }
  }

  private async executeClaimedAction(job: SchedulerEntry): Promise<void> {
    let notification: SchedulerNotification | undefined;
    try {
      if (!job.homeAssistantAction) throw new Error('Scheduled Home Assistant action data is missing.');
      if (!this.actionExecutor) throw new Error('Scheduled Home Assistant actions are not available because Home Assistant is not configured.');
      const result = await this.actionExecutor(job.homeAssistantAction);
      notification = await this.exclusive(async () => {
        const current = this.state.schedules.find((item) => item.id === job.id);
        if (!current) return undefined;
        current.lastRunStatus = 'completed';
        current.lastError = undefined;
        current.updatedAt = new Date(this.clock()).toISOString();
        if (!current.recurrence && current.status === 'running') {
          current.status = 'completed';
          current.completedAt = new Date(this.clock()).toISOString();
        }
        const text = 'Sir, I have ' + job.homeAssistantAction!.action.replace('_', ' ') +
          ' ' + result.entityName + ' as scheduled. The reported state is ' + result.state + '.';
        const event = this.addNotification(current, text, 'completed');
        await this.persist();
        return event;
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Scheduled Home Assistant action failed.';
      notification = await this.exclusive(async () => {
        const current = this.state.schedules.find((item) => item.id === job.id);
        if (!current) return undefined;
        current.lastRunStatus = 'failed';
        current.lastError = message.slice(0, 500);
        current.updatedAt = new Date(this.clock()).toISOString();
        if (!current.recurrence && current.status === 'running') {
          current.status = 'failed';
          current.completedAt = new Date(this.clock()).toISOString();
        }
        const event = this.addNotification(
          current,
          'Sir, I could not complete the scheduled Home Assistant action "' + current.title + '". ' + message,
          'error'
        );
        await this.persist();
        return event;
      });
    }
    if (notification) this.publish([notification]);
  }
}

export const schedulerService = new SchedulerService();

const recurrenceSchema = z.object({
  frequency: z.enum(['daily', 'weekdays', 'weekends', 'weekly']),
  localTime: z.string().describe('Local 24-hour time in HH:mm format.'),
  dayOfWeek: z.number().int().min(0).max(6).optional().describe('Required for weekly frequency: 0 Sunday through 6 Saturday.'),
});

function toolError(error: unknown) {
  return {
    isError: true,
    content: [{
      type: 'text' as const,
      text: error instanceof Error ? error.message : 'Scheduler operation failed.',
    }],
  };
}

function toolSuccess(value: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  };
}

export function registerSchedulerTools(
  server: McpServer,
  service: SchedulerService,
  validateHomeAssistantTarget: (entityId: string) => Promise<void>
): void {
  server.registerTool(
    'system_get_current_datetime',
    {
      description: 'Read the authoritative current date and time directly from the Jarvis server runtime clock. Returns the UTC timestamp, configured Scheduler timezone, local date/time with UTC offset, and server/container timezone. Use this instead of model knowledge or web search whenever the current time is requested or relative calendar terms such as today or tomorrow must be resolved.',
      inputSchema: {},
    },
    async () => {
      try { return toolSuccess(service.getCurrentDateTime()); }
      catch (error) { return toolError(error); }
    }
  );

  server.registerTool(
    'scheduler_create_timer',
    {
      description: 'Create a persistent server-side countdown timer. It continues while Jarvis chat is closed or another AI provider is selected, and notifies the browser when due. Use this for requests such as "give me 20 minutes". Duration is limited to 7 days.',
      inputSchema: {
        durationSeconds: z.number().int().min(1).max(MAX_TIMER_SECONDS).describe('Countdown duration in seconds. Convert the user requested duration exactly.'),
        label: z.string().max(120).optional().describe('Optional short timer label.'),
      },
    },
    async ({ durationSeconds, label }) => {
      try { return toolSuccess(await service.createTimer(durationSeconds, label)); }
      catch (error) { return toolError(error); }
    }
  );

  server.registerTool(
    'scheduler_create_alarm',
    {
      description: 'Create a persistent alarm notification. Supply either dueAt as a future ISO-8601 timestamp with an explicit timezone offset, or recurrence with a local HH:mm time. The default timezone is Asia/Manila. Ask the user to clarify an ambiguous time instead of guessing.',
      inputSchema: {
        dueAt: z.string().optional().describe('One-time future ISO-8601 timestamp including Z or an explicit UTC offset, e.g. 2026-12-13T07:00:00+08:00.'),
        label: z.string().max(120).optional().describe('Short alarm label, such as Wake up.'),
        recurrence: recurrenceSchema.optional(),
        timeZone: z.string().max(100).optional().describe('IANA timezone; defaults to Asia/Manila.'),
      },
    },
    async (input) => {
      try { return toolSuccess(await service.createAlarm(input)); }
      catch (error) { return toolError(error); }
    }
  );

  server.registerTool(
    'scheduler_create_reminder',
    {
      description: 'Create a persistent reminder notification. Supply either dueAt as a future ISO-8601 timestamp with an explicit timezone offset, or recurrence with a local HH:mm time. The default timezone is Asia/Manila. Ask for clarification when the requested date or time is ambiguous.',
      inputSchema: {
        message: z.string().min(1).max(300).describe('The reminder text to read to the user when it becomes due.'),
        dueAt: z.string().optional().describe('One-time future ISO-8601 timestamp including Z or an explicit UTC offset.'),
        recurrence: recurrenceSchema.optional(),
        timeZone: z.string().max(100).optional().describe('IANA timezone; defaults to Asia/Manila.'),
      },
    },
    async (input) => {
      try { return toolSuccess(await service.createReminder(input)); }
      catch (error) { return toolError(error); }
    }
  );

  server.registerTool(
    'scheduler_schedule_home_action',
    {
      description: 'Schedule a one-time or recurring Home Assistant action for an exact live light or eligible switch entity. Call ha_list_entities first and use only entities marked scheduledActionEligible=true. A switch classified as an outlet may be scheduled only when its exact entity ID is explicitly listed in HOME_ASSISTANT_SCHEDULED_RELAY_ALLOWLIST as a confirmed in-wall relay; protected power devices are always rejected. Locks, climate devices, scenes, and other domains are excluded. Use only turn_on or turn_off. Brightness is supported only for light.turn_on. For relative delays such as "in one minute", always provide delaySeconds and let the Scheduler calculate the timestamp from its server clock; never calculate dueAt for a relative delay. Use dueAt only for an explicit calendar/clock time, or recurrence for repeating schedules. Provide exactly one of delaySeconds, dueAt, or recurrence.',
      inputSchema: {
        entityId: z.string().describe('Exact Home Assistant entity ID returned by ha_list_entities with scheduledActionEligible=true. Outlet-classified switches require an exact allowlist entry as a confirmed in-wall relay; protected power devices are never allowed.'),
        action: z.enum(['turn_on', 'turn_off']),
        dueAt: z.string().optional().describe('One-time future ISO-8601 timestamp including timezone offset. Use only for an explicit clock/date request, never for a relative delay.'),
        delaySeconds: z.number().int().min(1).max(MAX_TIMER_SECONDS).optional().describe('Relative delay in seconds, e.g. 60 for "in one minute". The Scheduler calculates the due timestamp using its server clock.'),
        label: z.string().max(120).optional(),
        brightness: z.number().min(1).max(100).optional().describe('Optional brightness percentage, only for turn_on.'),
        recurrence: recurrenceSchema.optional(),
        timeZone: z.string().max(100).optional().describe('IANA timezone; defaults to Asia/Manila.'),
      },
    },
    async (input) => {
      try {
        await validateHomeAssistantTarget(input.entityId);
        const schedule = await service.createHomeAssistantAction(input);
        const scheduledForLocal = new Intl.DateTimeFormat('en-PH', {
          timeZone: schedule.timeZone,
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(schedule.dueAt));
        return toolSuccess({ ...schedule, scheduledForLocal });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    'scheduler_list',
    {
      description: 'List scheduled, running, completed, cancelled, and failed timers, alarms, reminders, and Home Assistant light or eligible switch actions. Use this before changing or cancelling an existing item, and match by its ID and title. Ask the user when more than one item matches.',
      inputSchema: {
        kind: z.enum(['timer', 'alarm', 'reminder', 'home_assistant_action']).optional(),
        status: z.enum(['scheduled', 'running', 'completed', 'cancelled', 'failed']).optional(),
      },
    },
    async ({ kind, status }) => {
      try { return toolSuccess({ timeZone: service.timeZone, schedules: service.listSchedules({ kind, status }) }); }
      catch (error) { return toolError(error); }
    }
  );

  server.registerTool(
    'scheduler_cancel',
    {
      description: 'Cancel one pending schedule by its exact ID. Call scheduler_list first to identify the intended item; do not guess an ID or cancel an ambiguous match.',
      inputSchema: { id: z.string().uuid().describe('Exact schedule ID returned by scheduler_list or a create tool.') },
    },
    async ({ id }) => {
      try { return toolSuccess(await service.cancelSchedule(id)); }
      catch (error) { return toolError(error); }
    }
  );

  server.registerTool(
    'scheduler_reschedule',
    {
      description: 'Move one pending alarm or reminder to a new future date and time. Call scheduler_list first and identify the exact schedule ID. Supply a full ISO-8601 timestamp with an explicit timezone offset.',
      inputSchema: {
        id: z.string().uuid(),
        dueAt: z.string().describe('New future ISO-8601 timestamp including Z or an explicit timezone offset.'),
      },
    },
    async ({ id, dueAt }) => {
      try { return toolSuccess(await service.reschedule(id, dueAt)); }
      catch (error) { return toolError(error); }
    }
  );

  server.registerTool(
    'scheduler_snooze',
    {
      description: 'Snooze a pending or just-fired one-time alarm/reminder by scheduling it again a number of minutes from now. Call scheduler_list first to identify the exact item.',
      inputSchema: {
        id: z.string().uuid(),
        minutes: z.number().int().min(1).max(1440),
      },
    },
    async ({ id, minutes }) => {
      try { return toolSuccess(await service.snooze(id, minutes)); }
      catch (error) { return toolError(error); }
    }
  );

  server.registerTool(
    'scheduler_extend_timer',
    {
      description: 'Add more time to an existing pending countdown timer. Call scheduler_list first to identify the exact timer.',
      inputSchema: {
        id: z.string().uuid(),
        additionalSeconds: z.number().int().min(1).max(MAX_TIMER_SECONDS),
      },
    },
    async ({ id, additionalSeconds }) => {
      try { return toolSuccess(await service.extendTimer(id, additionalSeconds)); }
      catch (error) { return toolError(error); }
    }
  );
}
