# Jarvis Scheduler Guide

> **Status: Available now.** The Scheduler is a persistent, server-side Jarvis capability. It continues to run while a browser tab or conversation is closed, as long as the Jarvis server itself remains running.

The Scheduler supports countdown timers, one-time and recurring alarms, one-time and recurring reminders, and carefully restricted scheduled Home Assistant actions for lights and ordinary relay switches. Schedules are shared across browser sessions and AI providers.

## Timers

Timers count down from a duration and notify you when the time has elapsed. A timer can run for up to seven days. A timer is notification-only; it does not control a device when it finishes. To perform a supported light or ordinary relay switch action after a delay, say “turn off the altar light in one minute” or “set a one-minute timer to turn off the altar light.” Jarvis should schedule the Home Assistant action for that due time, after resolving the exact entity. You do not need to create a separate timer unless you also want a timer notification.

Example commands:

- “Jarvis, give me 30 minutes.”
- “Jarvis, wake me up in one hour. I am taking a nap.”
- “Jarvis, how much time is left?”
- “Jarvis, add another 10 minutes.”
- “Jarvis, cancel my timer.”

## Alarms

Alarms notify you at a specific local clock time. They can be one-time or recurring.

Example commands:

- “Jarvis, set an alarm for 7 PM.”
- “Jarvis, set an alarm for 6:30 tomorrow morning.”
- “Jarvis, what alarms do I have?”
- “Jarvis, move my 7 PM alarm to 7:05 PM.”
- “Jarvis, snooze my morning alarm for 5 minutes.”
- “Jarvis, cancel my 7 PM alarm.”

An alarm is a scheduled notification; it does not continuously ring until stopped. Moving an alarm changes its next due time. A fired one-time alarm can be snoozed to schedule another notification a few minutes later.

## Reminders

Reminders notify you about a task at a chosen time. Reminders can also repeat.

Example commands:

- “Jarvis, remind me to check the server in one hour.”
- “Jarvis, remind me to review the backups tomorrow at 9 AM.”
- “Jarvis, remind me to check the backups every weekday at 9 AM.”
- “Jarvis, what reminders are pending?”
- “Jarvis, cancel my server reminder.”

## Scheduled Home Assistant actions

Scheduled actions support exact, currently discovered **light** entities and ordinary relay **switch** entities. Both domains support turn-on and turn-off.

Example commands:

- “Jarvis, turn on the 3rd floor hallway light 2 at 6 PM.”
- “Jarvis, turn off the bedroom ceiling light in 30 minutes.”
- “Jarvis, turn on the garden path light every day at 6 PM.”
- “Jarvis, what light actions do I have scheduled?”
- “Jarvis, cancel the hallway light schedule.”

Before creating a scheduled action, Jarvis checks the live Home Assistant inventory, validates the exact entity ID, and re-checks the target before execution. When a device name is ambiguous, Jarvis should ask which entity you mean instead of guessing.

**Scheduled actions support `light.turn_on`, `light.turn_off`, `switch.turn_on`, and `switch.turn_off`.** Switches identified as smart plugs or outlets are excluded by default, as are devices marked as protected power equipment. If a confirmed in-wall relay is exposed by Home Assistant as an outlet, you can explicitly approve that one entity by adding its exact `switch.*` ID to `HOME_ASSISTANT_SCHEDULED_RELAY_ALLOWLIST` in your private `.env` file (comma-separated for multiple relays), then recreate the Jarvis container. Jarvis reports the server-computed `scheduledActionEligible` flag in `ha_list_entities` and revalidates the target again when the action executes. Do not add plug-in smart plugs to this allowlist. Protected power devices, including the Proxmox Server plug, remain blocked even if listed. Locks, climate devices, scenes, and all other entity domains remain unsupported. Brightness can optionally be set only with a scheduled light `turn_on` action; it is never accepted for switches.

Home Assistant must be reachable when the action is due. If the server wakes up more than five minutes after a light or switch action was due, that occurrence is skipped rather than changing a device at a stale time. An action already marked as running is not automatically retried after a Jarvis restart; this at-most-once policy avoids duplicate device changes when the server cannot know whether Home Assistant received the first request.

## Recurrence

Recurring schedules support:

- `daily`
- `weekdays` (Monday to Friday)
- `weekends` (Saturday and Sunday)
- `weekly` (a selected day of the week)

The recurrence is evaluated in the schedule's configured IANA timezone. The default is **Asia/Manila**. Daylight-saving transitions in other configured timezones are handled when calculating future occurrences.

## Managing schedules

Use follow-up commands to inspect or change an existing schedule:

- “Jarvis, list my upcoming schedules.”
- “Jarvis, move that alarm to 7:30 PM.”
- “Jarvis, give me another 10 minutes.”
- “Jarvis, cancel the reminder I just created.”
- “Jarvis, did you complete the scheduled Home Assistant action?”

Jarvis uses the exact schedule ID returned by the Scheduler tools when changing or cancelling an entry. When several entries could match, it should ask for clarification rather than modifying the wrong one.

## Timezone and notification behavior

- Default timezone: **Asia/Manila**.
- Relative timer durations and relative delays for scheduled Home Assistant actions are calculated by the Scheduler server clock, not by the AI model. For a device command such as “turn off the hallway light in one minute,” Jarvis passes a duration in seconds; it does not calculate an absolute timestamp.
- Absolute date/time requests are interpreted in the configured timezone. The agent supplies an ISO-8601 timestamp with an explicit offset to the Scheduler.
- Daily, weekday, weekend, and weekly recurrence uses local wall-clock time in the schedule's timezone.
- Due notifications are stored until a connected Jarvis browser session receives and acknowledges them. A notification that becomes due while all browsers are closed will be delivered when a browser reconnects.
- When a browser is connected, notifications appear in the Jarvis chat. Auto-speech uses the selected TTS settings when Auto Speak is enabled.
- Operating-system browser notifications appear only when browser notification permission has already been granted. Jarvis does not prompt for permission automatically.
- A closed browser, sleeping device, or powered-off computer cannot provide immediate sound or a desktop notification. The server still records the due notification.

## Operational notes

The Scheduler is hosted inside the Jarvis server process and uses `JARVIS_DATA_DIR/scheduler.json` on the persistent data volume. Its file is restricted to the service account (`0600`) and the data directory is restricted (`0700`). Back up this file together with the existing Jarvis persistent data.

The Scheduler worker starts with Jarvis and checks due entries every second. If the server is unavailable, timer/alarm/reminder notifications are generated after it returns. Home Assistant light and ordinary relay switch actions more than five minutes overdue are skipped for safety.

If Jarvis is shut down while a one-time Home Assistant action is already marked as running, Jarvis records the interrupted action as failed and does not retry it. For recurring Home Assistant actions, the interrupted occurrence is marked failed while the next scheduled occurrence remains active.
