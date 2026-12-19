import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  calculateNextOccurrence,
  SchedulerService,
  type SchedulerNotification,
} from '../server/scheduler.ts';

async function withScheduler(
  run: (service: SchedulerService, dataDir: string) => Promise<void>,
  initialNow = Date.parse('2026-12-12T08:00:00.000Z')
): Promise<void> {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-scheduler-'));
  let now = initialNow;
  const service = new SchedulerService({
    dataDir,
    timeZone: 'Asia/Manila',
    clock: () => now,
  });
  try {
    await service.initialize();
    await run(service, dataDir);
  } finally {
    service.stop();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
}

test('daily recurrence resolves local Asia/Manila time to the correct UTC instant', () => {
  const after = Date.parse('2026-12-12T08:00:00.000Z');
  const next = calculateNextOccurrence(after, {
    frequency: 'daily',
    localTime: '17:30',
  }, 'Asia/Manila');
  assert.equal(next.toISOString(), '2026-12-12T09:30:00.000Z');
});

test('recurring schedules use the selected timezone across daylight-saving transitions', () => {
  const after = Date.parse('2026-03-07T15:00:00.000Z');
  const next = calculateNextOccurrence(after, {
    frequency: 'daily',
    localTime: '09:15',
  }, 'America/New_York');
  assert.equal(next.toISOString(), '2026-03-08T13:15:00.000Z');
});

test('runtime clock exposes the Scheduler timezone and past-time errors include the actual clock', async () => {
  await withScheduler(async (service) => {
    const clock = service.getCurrentDateTime();
    assert.equal(clock.utcTimestamp, '2026-12-18T01:00:00.000Z');
    assert.equal(clock.timeZone, 'Asia/Manila');
    assert.equal(clock.localDate, '2026-12-18');
    assert.equal(clock.localTime, '09:00:00');
    assert.equal(clock.utcOffset, '+08:00');
    assert.equal(clock.localTimestamp, '2026-12-18T09:00:00+08:00');

    await assert.rejects(
      service.createAlarm({ dueAt: '2026-12-18T08:59:00+08:00' }),
      /Current scheduler time is 2026-12-18T09:00:00\+08:00.*UTC 2026-12-18T01:00:00\.000Z/
    );
  }, Date.parse('2026-12-18T01:00:00.000Z'));
});

test('timers persist across service restarts and produce an acknowledged notification when due', async () => {
  await withScheduler(async (service, dataDir) => {
    const created = await service.createTimer(30, 'Tea break');
    const persisted = JSON.parse(await fs.readFile(path.join(dataDir, 'scheduler.json'), 'utf8')) as {
      schedules: Array<{ id: string; kind: string }>;
    };
    assert.equal(persisted.schedules[0]?.id, created.id);
    assert.equal(persisted.schedules[0]?.kind, 'timer');

    const restarted = new SchedulerService({
      dataDir,
      timeZone: 'Asia/Manila',
      clock: () => Date.parse(created.dueAt) + 1_000,
    });
    await restarted.initialize();
    assert.equal(restarted.listSchedules({ status: 'scheduled' }).length, 1);

    await restarted.processDueSchedules(Date.parse(created.dueAt) + 1_000);
    assert.equal(restarted.listSchedules({ status: 'completed' })[0]?.id, created.id);
    const notifications = restarted.getPendingNotifications();
    assert.equal(notifications.length, 1);
    assert.match(notifications[0]!.text, /Tea break.*finished/i);

    assert.equal(await restarted.acknowledgeNotification(notifications[0]!.id), true);
    assert.equal(await restarted.acknowledgeNotification(notifications[0]!.id), false);
    const afterAck = new SchedulerService({ dataDir, clock: () => Date.parse(created.dueAt) + 2_000 });
    await afterAck.initialize();
    assert.deepEqual(afterAck.getPendingNotifications(), []);
    afterAck.stop();
  });
});

test('one-time alarms require an explicit timezone offset and recurring alarms calculate the next occurrence', async () => {
  await withScheduler(async (service) => {
    await assert.rejects(
      service.createAlarm({ dueAt: '2026-12-13T07:00:00' }),
      /explicit timezone offset/i
    );
    const alarm = await service.createAlarm({
      recurrence: { frequency: 'weekdays', localTime: '07:00' },
      label: 'Morning alarm',
    });
    assert.equal(alarm.timeZone, 'Asia/Manila');
    assert.equal(alarm.recurrence?.frequency, 'weekdays');
    assert.equal(alarm.dueAt, '2026-12-13T23:00:00.000Z');
  });
});

test('reminders can be snoozed and rescheduled using their exact schedule ID', async () => {
  await withScheduler(async (service) => {
    const reminder = await service.createReminder({
      message: 'Check the backup job',
      dueAt: '2026-12-12T17:00:00+08:00',
    });
    const snoozed = await service.snooze(reminder.id, 10);
    assert.equal(snoozed.dueAt, '2026-12-12T00:10:00.000Z');

    const rescheduled = await service.reschedule(reminder.id, '2026-12-12T11:00:00+08:00');
    assert.equal(rescheduled.dueAt, '2026-12-12T03:00:00.000Z');
  }, Date.parse('2026-12-12T00:00:00.000Z'));
});

test('calendar event reminders persist their source and avoid duplicate active reminders', async () => {
  await withScheduler(async (service, dataDir) => {
    const input = {
      calendarId: 'work-calendar@example.com',
      eventId: 'event-123',
      title: 'Planning meeting',
      message: 'Your calendar event "Planning meeting" starts in 30 minutes.',
      dueAt: '2026-12-13T09:30:00+08:00',
      timeZone: 'Asia/Manila',
      leadMinutes: 30,
    };
    const first = await service.createCalendarEventReminder(input);
    assert.equal(first.alreadyScheduled, false);
    assert.equal(first.schedule.kind, 'reminder');
    assert.equal(first.schedule.source?.type, 'google_calendar_event');
    assert.equal(first.schedule.source?.calendarId, input.calendarId);
    assert.equal(first.schedule.source?.eventId, input.eventId);
    assert.equal(first.schedule.source?.leadMinutes, 30);

    const duplicate = await service.createCalendarEventReminder({
      ...input,
      dueAt: '2026-12-13T09:45:00+08:00',
      leadMinutes: 15,
    });
    assert.equal(duplicate.alreadyScheduled, true);
    assert.equal(duplicate.schedule.id, first.schedule.id);
    assert.equal(duplicate.schedule.source?.leadMinutes, 30);

    const anotherCalendar = await service.createCalendarEventReminder({
      ...input,
      calendarId: 'personal-calendar@example.com',
    });
    assert.equal(anotherCalendar.alreadyScheduled, false);
    assert.notEqual(anotherCalendar.schedule.id, first.schedule.id);

    const persisted = JSON.parse(await fs.readFile(path.join(dataDir, 'scheduler.json'), 'utf8')) as {
      schedules: Array<{ source?: { type: string; eventId: string } }>;
    };
    assert.equal(persisted.schedules.length, 2);
    assert.equal(persisted.schedules[0]?.source?.eventId, 'event-123');
  });
});

test('timers can be extended and cancelled but cannot exceed seven days', async () => {
  await withScheduler(async (service) => {
    const timer = await service.createTimer(60, 'Focus');
    const extended = await service.extendTimer(timer.id, 120);
    assert.equal(extended.dueAt, '2026-12-12T08:03:00.000Z');
    const cancelled = await service.cancelSchedule(timer.id);
    assert.equal(cancelled.status, 'cancelled');
    await assert.rejects(service.cancelSchedule(crypto.randomUUID()), /not found/i);
  });
});

test('scheduled Home Assistant actions accept light and ordinary switch entity IDs only', async () => {
  await withScheduler(async (service) => {
    const switchAction = await service.createHomeAssistantAction({
      entityId: 'switch.bedroom_relay',
      action: 'turn_off',
      dueAt: '2026-12-12T17:00:00+08:00',
    });
    assert.equal(switchAction.homeAssistantAction?.entityId, 'switch.bedroom_relay');
    assert.equal(switchAction.homeAssistantAction?.action, 'turn_off');

    const lightAction = await service.createHomeAssistantAction({
      entityId: 'light.bedroom',
      action: 'turn_on',
      brightness: 60,
      dueAt: '2026-12-12T17:00:00+08:00',
    });
    assert.equal(lightAction.homeAssistantAction?.brightness, 60);

    await assert.rejects(
      service.createHomeAssistantAction({
        entityId: 'fan.bedroom',
        action: 'turn_off',
        dueAt: '2026-12-12T17:00:00+08:00',
      }),
      /light or ordinary relay switch entity ID/i
    );
    await assert.rejects(
      service.createHomeAssistantAction({
        entityId: 'switch.bedroom_relay',
        action: 'turn_on',
        brightness: 60,
        dueAt: '2026-12-12T17:00:00+08:00',
      }),
      /brightness can only be set for a scheduled light turn_on/i
    );
    await assert.rejects(
      service.createHomeAssistantAction({
        entityId: 'light.bedroom',
        action: 'turn_off',
        brightness: 60,
        dueAt: '2026-12-12T17:00:00+08:00',
      }),
      /only be set for a scheduled turn_on/i
    );
  });
});


test('scheduled Home Assistant relative delays are calculated from the Scheduler server clock', async () => {
  await withScheduler(async (service) => {
    const schedule = await service.createHomeAssistantAction({
      entityId: 'switch.altar_relay',
      action: 'turn_off',
      delaySeconds: 60,
    });
    assert.equal(schedule.dueAt, '2026-12-12T08:01:00.000Z');
    assert.equal(schedule.timeZone, 'Asia/Manila');
  });
});

test('scheduled Home Assistant actions require exactly one timing mode and validate relative delays', async () => {
  await withScheduler(async (service) => {
    const base = { entityId: 'light.office', action: 'turn_on' as const };
    await assert.rejects(service.createHomeAssistantAction(base), /exactly one scheduling mode/i);
    await assert.rejects(service.createHomeAssistantAction({
      ...base, delaySeconds: 60, dueAt: '2026-12-12T17:00:00+08:00',
    }), /exactly one scheduling mode/i);
    await assert.rejects(service.createHomeAssistantAction({
      ...base, delaySeconds: 60, recurrence: { frequency: 'daily', localTime: '17:00' },
    }), /exactly one scheduling mode/i);
    await assert.rejects(service.createHomeAssistantAction({ ...base, delaySeconds: 0 }), /1 second up to 7 days/i);
    await assert.rejects(service.createHomeAssistantAction({ ...base, delaySeconds: 604801 }), /1 second up to 7 days/i);
    await assert.rejects(service.createHomeAssistantAction({ ...base, delaySeconds: 1.5 }), /1 second up to 7 days/i);
  });
});

test('overdue scheduled Home Assistant actions are skipped rather than replayed after an outage', async () => {
  await withScheduler(async (service) => {
    let calls = 0;
    const notifications: SchedulerNotification[] = [];
    service.setHomeAssistantActionExecutor(async () => {
      calls += 1;
      return { entityName: 'Bedroom light', state: 'off' };
    });
    service.setNotificationPublisher((notification) => notifications.push(notification));
    const schedule = await service.createHomeAssistantAction({
      entityId: 'light.bedroom',
      action: 'turn_off',
      dueAt: '2026-12-12T16:01:00+08:00',
    });
    await service.processDueSchedules(Date.parse(schedule.dueAt) + 5 * 60 * 1000 + 1);
    assert.equal(calls, 0);
    assert.equal(service.listSchedules({ status: 'failed' })[0]?.id, schedule.id);
    assert.match(service.listSchedules({ status: 'failed' })[0]?.lastError || '', /more than five minutes/i);
    assert.equal(service.getPendingNotifications().length, 1);
    assert.equal(notifications.length, 1);
  });
});

test('a running one-time device action is not replayed after a restart', async () => {
  await withScheduler(async (service, dataDir) => {
    const schedule = await service.createHomeAssistantAction({
      entityId: 'light.office',
      action: 'turn_on',
      dueAt: '2026-12-12T16:01:00+08:00',
    });

    const stored = JSON.parse(await fs.readFile(path.join(dataDir, 'scheduler.json'), 'utf8')) as {
      schedules: Array<Record<string, unknown>>;
    };
    stored.schedules[0]!.status = 'running';
    stored.schedules[0]!.lastRunStatus = 'running';
    await fs.writeFile(path.join(dataDir, 'scheduler.json'), JSON.stringify(stored), { mode: 0o600 });

    const restarted = new SchedulerService({
      dataDir,
      timeZone: 'Asia/Manila',
      clock: () => Date.parse('2026-12-12T08:02:00.000Z'),
      executeHomeAssistantAction: async () => {
        throw new Error('This must never be called for a recovered running action.');
      },
    });
    await restarted.initialize();
    assert.equal(restarted.listSchedules({ status: 'failed' })[0]?.id, schedule.id);
    assert.equal(restarted.getPendingNotifications().length, 1);
    await restarted.processDueSchedules(Date.parse('2026-12-12T08:02:00.000Z'));
    assert.equal(restarted.listSchedules({ status: 'failed' }).length, 1);
    restarted.stop();
  });
});

test('a fired one-time alarm can be snoozed into a new pending notification', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-scheduler-snooze-'));
  let now = Date.parse('2026-12-12T08:00:00.000Z');
  const service = new SchedulerService({ dataDir, timeZone: 'Asia/Manila', clock: () => now });
  try {
    await service.initialize();
    const alarm = await service.createAlarm({ dueAt: '2026-12-12T16:01:00+08:00' });
    now = Date.parse(alarm.dueAt);
    await service.processDueSchedules(now);
    assert.equal(service.listSchedules({ status: 'completed' })[0]?.id, alarm.id);
    const snoozed = await service.snooze(alarm.id, 5);
    assert.equal(snoozed.status, 'scheduled');
    assert.equal(snoozed.dueAt, '2026-12-12T08:06:00.000Z');
    now = Date.parse(snoozed.dueAt);
    await service.processDueSchedules(now);
    assert.equal(service.listSchedules({ status: 'completed' }).length, 1);
    assert.equal(service.getPendingNotifications().length, 2);
  } finally {
    service.stop();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});


test('the Scheduler claims only one Home Assistant action per processing cycle', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-scheduler-batch-'));
  const now = Date.parse('2026-12-12T08:00:00.000Z');
  let calls = 0;
  const service = new SchedulerService({
    dataDir,
    timeZone: 'Asia/Manila',
    clock: () => now,
    executeHomeAssistantAction: async (action) => {
      calls += 1;
      if (calls === 1) throw new Error('Simulated first light action failure.');
      return { entityName: action.entityId, state: action.action === 'turn_on' ? 'on' : 'off' };
    },
  });
  try {
    await service.initialize();
    const first = await service.createHomeAssistantAction({
      entityId: 'light.first',
      action: 'turn_off',
      dueAt: '2026-12-12T17:00:00+08:00',
    });
    const second = await service.createHomeAssistantAction({
      entityId: 'light.second',
      action: 'turn_off',
      dueAt: '2026-12-12T17:00:00+08:00',
    });
    const dueAt = Date.parse(first.dueAt);

    await service.processDueSchedules(dueAt);
    assert.equal(calls, 1);
    assert.equal(service.listSchedules({ status: 'failed' })[0]?.id, first.id);
    assert.equal(service.listSchedules({ status: 'scheduled' })[0]?.id, second.id);

    await service.processDueSchedules(dueAt);
    assert.equal(calls, 2);
    assert.equal(service.listSchedules({ status: 'completed' })[0]?.id, second.id);
  } finally {
    service.stop();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
