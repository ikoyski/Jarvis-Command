# Jarvis Scheduler Guide

> **Status: Planned — not enabled yet.** This guide documents the intended Scheduler experience. Timer, alarm, reminder, and scheduled Home Assistant action commands will become available after the Scheduler service is implemented and deployed. The examples below do not currently create schedules.

The Jarvis Scheduler is planned as one native capability for time-based notifications and delayed actions. It will use Jarvis's persistent server-side storage and run independently of the active conversation and selected AI provider.

## Timers

Timers count down from a duration and notify you when the time has elapsed.

Example commands:

- “Jarvis, give me 30 minutes.”
- “Jarvis, wake me up in one hour. I am taking a nap.”
- “Jarvis, how much time is left?”
- “Jarvis, add another 10 minutes.”
- “Jarvis, cancel my timer.”

## Alarms

Alarms notify you at a specific local clock time.

Example commands:

- “Jarvis, wake me up at 7 PM.”
- “Jarvis, set an alarm for 6:30 tomorrow morning.”
- “Jarvis, what alarms do I have?”
- “Jarvis, snooze for 5 minutes.”
- “Jarvis, stop the alarm.”

## Reminders

Reminders notify you about a task at a chosen time.

Example commands:

- “Jarvis, remind me to check the server in one hour.”
- “Jarvis, remind me to review the backups tomorrow at 9 AM.”
- “Jarvis, what reminders are pending?”
- “Jarvis, cancel my server reminder.”

## Scheduled Home Assistant actions

Scheduled actions will let Jarvis perform a validated smart-home operation at a later time.

Example commands:

- “Jarvis, turn on the 3rd floor hallway light 2 at 6 PM.”
- “Jarvis, turn off the bedroom lights in 30 minutes.”
- “Jarvis, turn on the garden lights every day at 6 PM.”
- “Jarvis, what actions do I have scheduled?”
- “Jarvis, cancel the hallway light schedule.”

Jarvis is intended to resolve the exact Home Assistant entity before saving an action. If a device name is ambiguous, Jarvis should ask which device you mean rather than guessing. Sensitive operations such as locks or equipment that can interrupt critical services will require stricter safeguards and may be excluded from the initial scheduled-action scope.

## Managing schedules

Once the Scheduler is available, follow-up commands are intended to let you inspect, change, or cancel an existing schedule:

- “Jarvis, list my upcoming schedules.”
- “Jarvis, move that alarm to 7:30 PM.”
- “Jarvis, give me another 10 minutes.”
- “Jarvis, cancel the reminder I just created.”
- “Jarvis, did you complete the scheduled action?”

Use a clear description when several schedules could match. Jarvis should ask for clarification rather than modify the wrong entry.

## Timezone and notification behavior

- Default timezone: **Asia/Manila**.
- Relative durations will be calculated by the server, not by the AI model.
- Absolute times will be interpreted in the configured timezone and stored as absolute timestamps.
- Due alarms and reminders are intended to use the selected Jarvis voice and TTS settings.
- Browser notifications and voice announcements depend on browser permissions and whether a suitable client is connected. A closed browser, sleeping device, or powered-off computer cannot be relied upon for audible delivery.
- Scheduled actions will execute on the Jarvis server and require Home Assistant to be reachable at the scheduled time.

## Important

This guide is a preview of the planned feature, not a statement that these commands are already supported. The page and examples will be updated as functionality is implemented and tested.
