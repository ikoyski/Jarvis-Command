# Scheduler Guide

The built-in Scheduler runs inside the Jarvis server. It persists timers, alarms, reminders, and validated Home Assistant actions, so an individual browser tab or chat session does not have to remain open for the schedule itself to stay active.

## What can be scheduled

| Type | Behavior |
| --- | --- |
| Timer | One-shot countdown, from 1 second to 7 days. |
| Alarm | One-time future alarm or a recurring local-time alarm. |
| Reminder | One-time or recurring task notification. |
| Home Assistant action | One-time or recurring `turn_on` / `turn_off` for a live eligible light or approved relay switch. |

Supported recurrence patterns are `daily`, `weekdays`, `weekends`, and `weekly` with a selected weekday. Recurring schedules use an IANA timezone and a local `HH:mm` time. The default timezone is `Asia/Manila`; `SCHEDULER_TIME_ZONE` changes the server default.

## Sample commands

### Timers

- “Jarvis, give me 30 minutes.”
- “Jarvis, wake me up in one hour.”
- “Jarvis, how much time is left?”
- “Jarvis, add another 10 minutes.”
- “Jarvis, cancel my timer.”

A timer is a countdown, not a recurring alarm. Extending a timer is allowed only while it is still pending. A timer cannot be extended beyond seven days from the current server time.

### Alarms

- “Jarvis, set an alarm for 7 PM.”
- “Jarvis, set an alarm for 6:30 tomorrow morning.”
- “Jarvis, set an alarm every weekday at 6:30 AM.”
- “Jarvis, what alarms do I have?”
- “Jarvis, move that alarm to 7:05 PM.”
- “Jarvis, snooze my morning alarm for 5 minutes.”

### Reminders

- “Jarvis, remind me to check the server in one hour.”
- “Jarvis, remind me to review the backups tomorrow at 9 AM.”
- “Jarvis, remind me to check the server every weekday at 8 AM.”
- “Jarvis, what reminders are pending?”
- “Jarvis, cancel my server reminder.”

The Google Calendar dashboard also offers a **Notify me** action on each event. Timed events default to 30 minutes before the start, with per-event choices for the event start, 5, 10, 15, 30, or 60 minutes before. All-day events are notified at 9:00 AM in the dashboard timezone on the event date. These reminders use the same persistent Scheduler and browser notification delivery as reminders created through chat.

### Scheduled Home Assistant actions

- “Jarvis, turn on the 3rd floor hallway light 2 at 6 PM.”
- “Jarvis, turn off the bedroom ceiling light in 30 minutes.”
- “Jarvis, turn on the garden path light every day at 6 PM.”
- “Jarvis, what actions do I have scheduled?”
- “Jarvis, cancel the hallway light schedule.”

For relative scheduled device actions, the server calculates the due time from its own clock. The agent should pass a relative delay rather than inventing a timestamp. For explicit clock/calendar requests, the schedule uses a future ISO-8601 timestamp with an explicit timezone offset.

## Scheduled Home Assistant safety rules

Scheduled device actions are deliberately more limited than immediate Home Assistant controls.

- The target must be an exact live Home Assistant entity discovered by `ha_list_entities`.
- The entity must be a `light.*` or a server-marked eligible `switch.*` with `scheduledActionEligible=true`.
- Only `turn_on` and `turn_off` are supported. Brightness is optional for `light.turn_on`.
- An outlet-classified switch is eligible only when its exact entity ID is in `HOME_ASSISTANT_SCHEDULED_RELAY_ALLOWLIST` and has been confirmed as an in-wall relay.
- Plug-in smart plugs and protected power devices remain ineligible. Locks, climate controls, scenes, and sensor entities cannot be scheduled.
- The server checks the target at creation and again immediately before execution.

The allowlist is a comma-separated list of exact Home Assistant switch entity IDs. Do not add an entity unless you have verified that it controls an in-wall relay and not an outlet or protected power device. Never add the server's protected smart plug.

An action more than five minutes late is skipped. For a recurring action, that occurrence is skipped and the next occurrence remains scheduled. If Home Assistant is unavailable at execution, the attempted occurrence is recorded as failed; the recurring schedule remains for its next occurrence.

## Runtime clock and relative dates

Jarvis exposes `system_get_current_datetime`, which reads the current timestamp directly from the server process clock and returns both UTC and the configured Scheduler timezone, including the local date, time, and UTC offset. The same snapshot is included in the Agent Engine system context for every normal provider turn. `system_runtime_metrics` also includes this clock snapshot under `dateTime`.

For requests such as “what time is it?”, “today at 10 AM”, or “tomorrow morning”, the agent must use `system_get_current_datetime` rather than model knowledge or web search. The current-time tool reports the server/container timezone separately from the Scheduler timezone so a timezone configuration difference is visible.

If a requested one-time alarm or reminder is already in the past, the Scheduler rejects it and includes its actual local current timestamp, timezone, and UTC timestamp in the error. The agent must report that returned time accurately; it must not silently move the schedule to another day or invent a clock reading.

The clock is only as accurate as the host's system clock. If the reported UTC time is wrong, verify time synchronization on the Docker host and container before changing Jarvis scheduling logic.

## Timezones and recurrence

- The default zone is `Asia/Manila`.
- You may specify another valid IANA timezone per schedule.
- A one-time `dueAt` value must be a future ISO-8601 date/time with `Z` or an explicit UTC offset. A local time without an offset is not accepted by the server API.
- Recurrence uses local time in `HH:mm` 24-hour format.
- Weekly recurrence uses `dayOfWeek`: Sunday is `0`, Monday `1`, through Saturday `6`.
- Calendar transitions that make a selected local time nonexistent are skipped when calculating a recurrence; the scheduler finds the next matching valid occurrence.

Do not let an ambiguous expression such as “tomorrow morning” become an arbitrary time. Ask for the missing hour/minute before creating the schedule.

## Persistence, delivery, and execution

The scheduler writes `JARVIS_DATA_DIR/scheduler.json` using a temporary file and atomic rename. The data directory is created with restrictive permissions (`0700`) and the state file with `0600`. The scheduler checks for due work every second.

The current implementation supports up to 500 retained schedule entries and up to 250 pending notifications. The list tool returns at most 100 entries per call.

Due notifications are persisted until acknowledged by a browser client. When a browser reconnects, pending notifications can be delivered in chat. Auto Speak reads ordinary assistant responses when enabled. Audio Alerts can separately announce Scheduler events when enabled and unlocked on that browser. Operating-system notifications depend on browser notification permission.

Scheduled Home Assistant actions are not replayed blindly:

- A one-time action already marked running when Jarvis restarts is marked failed and is not retried.
- A recurring action whose occurrence was interrupted by a restart records that occurrence as failed/skipped; its next occurrence remains scheduled.
- A recurring action that completes or fails retains its next calculated due time.
- An action more than five minutes overdue is skipped before a service call is made.

Timers, alarms, and reminders are notifications, not a guarantee that a powered-off or unavailable device can make sound at the due time. The server must be running to process due schedules. A closed browser cannot play audio at that moment, but pending notifications remain on the server until acknowledged.

## Managing schedules

Use `scheduler_list` before cancelling, rescheduling, snoozing, or extending anything. Identify the intended entry by title and exact ID. If several items match, ask the user which one.

- `scheduler_cancel` cancels a pending schedule only.
- `scheduler_reschedule` moves a pending alarm or reminder; it does not reschedule scheduled device actions.
- `scheduler_snooze` moves a pending or just-fired alarm/reminder 1 minute to 24 hours into the future.
- `scheduler_extend_timer` adds time to a pending timer only.
- Recurrence is edited by cancelling the existing entry and creating a replacement.

## Troubleshooting

**The schedule exists but no Home Assistant change occurs.** Check that the entity is still live and eligible, that the Jarvis container can reach Home Assistant, and that the server log contains the action result. A target that loses eligibility is rejected at execution time.

**The action is skipped.** Check its `lastRunStatus` and `lastError`. More than five minutes of lateness is an intentional safety skip, not a retryable error.

**An interrupted action is not retried after restart.** This is intentional to avoid duplicate device actions. Verify the physical device state, then create a new schedule if needed.

**A notification appears in chat but is not spoken.** Enable and unlock Audio Alerts on that browser, or enable Auto Speak for ordinary assistant responses. These controls are independent.

**A recurring item fires at an unexpected local time.** Check the schedule's IANA timezone and the server's configured `SCHEDULER_TIME_ZONE`.

See [HTTP API Reference](api-reference.md) for the routes and [Integrations](integrations.md) for the Home Assistant eligibility rules.