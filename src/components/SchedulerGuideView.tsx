import {
  AlarmClock,
  ArrowLeft,
  Bell,
  CalendarClock,
  Check,
  Clock3,
  Copy,
  Home,
  Info,
  Lightbulb,
  ListChecks,
  Repeat,
  ShieldCheck,
  Timer,
} from 'lucide-react';
import { useState } from 'react';

interface SchedulerGuideViewProps {
  onBack: () => void;
}

const COMMAND_GROUPS = [
  {
    id: 'timers',
    title: 'Timers',
    description: 'Start a countdown for a focused task, a break, or a nap.',
    icon: Timer,
    commands: [
      'Jarvis, give me 30 minutes.',
      'Jarvis, wake me up in one hour. I am taking a nap.',
      'Jarvis, how much time is left?',
      'Jarvis, add another 10 minutes.',
      'Jarvis, cancel my timer.',
    ],
  },
  {
    id: 'alarms',
    title: 'Alarms',
    description: 'Ask Jarvis to alert you at a particular local time.',
    icon: AlarmClock,
    commands: [
      'Jarvis, set an alarm for 7 PM.',
      'Jarvis, set an alarm for 6:30 tomorrow morning.',
      'Jarvis, what alarms do I have?',
      'Jarvis, move my 7 PM alarm to 7:05 PM.',
      'Jarvis, snooze my morning alarm for 5 minutes.',
      'Jarvis, cancel my 7 PM alarm.',
    ],
  },
  {
    id: 'reminders',
    title: 'Reminders',
    description: 'Remember a task and notify you when it is due.',
    icon: Bell,
    commands: [
      'Jarvis, remind me to check the server in one hour.',
      'Jarvis, remind me to review the backups tomorrow at 9 AM.',
      'Jarvis, what reminders are pending?',
      'Jarvis, cancel my server reminder.',
    ],
  },
  {
    id: 'actions',
    title: 'Scheduled Home Assistant actions',
    description: 'Schedule a supported Home Assistant light to turn on or off later.',
    icon: Home,
    commands: [
      'Jarvis, turn on the 3rd floor hallway light 2 at 6 PM.',
      'Jarvis, turn off the bedroom ceiling light in 30 minutes.',
      'Jarvis, turn on the garden path light every day at 6 PM.',
      'Jarvis, what actions do I have scheduled?',
      'Jarvis, cancel the hallway light schedule.',
    ],
  },
  {
    id: 'management',
    title: 'Managing schedules',
    description: 'Use follow-up instructions to inspect or change an existing schedule.',
    icon: ListChecks,
    commands: [
      'Jarvis, list my upcoming schedules.',
      'Jarvis, move that alarm to 7:30 PM.',
      'Jarvis, give me another 10 minutes.',
      'Jarvis, cancel the reminder I just created.',
      'Jarvis, did you complete the scheduled action?',
    ],
  },
] as const;

export function SchedulerGuideView({ onBack }: SchedulerGuideViewProps) {
  const [copiedCommand, setCopiedCommand] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  const copyCommand = async (command: string) => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard access is unavailable in this browser context.');
      }
      await navigator.clipboard.writeText(command);
      setCopiedCommand(command);
      setCopyError(null);
    } catch (error) {
      setCopiedCommand(null);
      setCopyError(error instanceof Error ? error.message : 'Unable to copy this command.');
    }
  };

  return (
    <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-hidden">
      <header className="px-5 sm:px-6 py-4 border-b ui-border flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to WebUI Homepage"
          title="Back to homepage"
          className="p-2 rounded-lg border ui-control hover:ui-accent-soft transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-5 h-5 ui-accent-text" />
            <h2 className="text-lg font-semibold ui-text-primary">Jarvis Scheduler Guide</h2>
          </div>
          <p className="text-xs ui-text-muted mt-0.5">Persistent timers, alarms, reminders, and eligible Home Assistant light or relay actions.</p>
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-6">
        <section className="rounded-xl border ui-border ui-subsurface p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <Info className="w-5 h-5 ui-status-warn shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-1.5">
              <h3 className="text-sm font-semibold ui-text-primary">Available now</h3>
              <p className="text-xs ui-text-secondary leading-relaxed">
                Jarvis now creates schedules on the server and stores them persistently. Timers, alarms,
                and reminders continue while this browser or chat is closed, as long as the Jarvis server
                remains running. Due notifications are queued and delivered in chat when a browser session
                reconnects. Auto-speech requires a connected browser with Auto Speak enabled; operating-system
                notifications are shown only when browser notification permission is already granted.
              </p>
            </div>
          </div>
        </section>

        <section className="rounded-xl border ui-border ui-subsurface p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 ui-status-ok shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-1.5">
              <h3 className="text-sm font-semibold ui-text-primary">Scheduled Home Assistant actions are limited to eligible lights and approved relay switches</h3>
              <p className="text-xs ui-text-secondary leading-relaxed">
                Jarvis verifies the exact live Home Assistant entity before saving a scheduled action.
                Only light.turn_on/light.turn_off and approved relay switch on/off actions are supported. Ordinary smart plugs,
                protected power devices, locks, climate devices, and scenes are excluded. Home Assistant must
                be reachable when the action is due; actions more than five minutes late are skipped.
              </p>
            </div>
          </div>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-lg border ui-border ui-subsurface p-3.5">
            <Timer className="w-5 h-5 ui-accent-text mb-2" />
            <h3 className="text-sm font-semibold ui-text-primary">Timers</h3>
            <p className="text-xs ui-text-muted mt-1">Count down from a duration and notify you when time is up.</p>
          </div>
          <div className="rounded-lg border ui-border ui-subsurface p-3.5">
            <AlarmClock className="w-5 h-5 ui-accent-text mb-2" />
            <h3 className="text-sm font-semibold ui-text-primary">Alarms & reminders</h3>
            <p className="text-xs ui-text-muted mt-1">Trigger a wake-up call or a task notification at a chosen time.</p>
          </div>
          <div className="rounded-lg border ui-border ui-subsurface p-3.5">
            <Home className="w-5 h-5 ui-accent-text mb-2" />
            <h3 className="text-sm font-semibold ui-text-primary">Scheduled actions</h3>
            <p className="text-xs ui-text-muted mt-1">Run a validated Home Assistant device action when due.</p>
          </div>
        </section>

        {COMMAND_GROUPS.map(({ id, title, description, icon: Icon, commands }) => (
          <section key={id} className="space-y-3">
            <div className="flex items-start gap-2.5">
              <Icon className="w-4 h-4 ui-accent-text mt-0.5 shrink-0" />
              <div>
                <h3 className="text-sm font-semibold ui-text-primary">{title}</h3>
                <p className="text-xs ui-text-muted mt-0.5">{description}</p>
              </div>
            </div>
            <div className="rounded-lg border ui-border divide-y divide-[var(--border-subtle)]">
              {commands.map((command) => {
                const isCopied = copiedCommand === command;
                return (
                  <div key={command} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <p className="text-xs sm:text-sm ui-text-secondary leading-relaxed">{command}</p>
                    <button
                      type="button"
                      onClick={() => void copyCommand(command)}
                      aria-label={isCopied ? 'Command copied' : 'Copy sample command'}
                      title={isCopied ? 'Copied' : 'Copy command'}
                      className="shrink-0 p-2 rounded-md border ui-control hover:ui-accent-soft transition-colors"
                    >
                      {isCopied ? <Check className="w-3.5 h-3.5 ui-status-ok" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        ))}

        <section className="space-y-3">
          <h3 className="text-sm font-semibold ui-text-primary">How scheduling is intended to work</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-lg border ui-border ui-subsurface p-4">
              <div className="flex items-center gap-2 mb-2">
                <Clock3 className="w-4 h-4 ui-accent-text" />
                <h4 className="text-xs font-semibold ui-text-primary">Time and timezone</h4>
              </div>
              <p className="text-xs ui-text-muted leading-relaxed">
                Jarvis uses Asia/Manila by default. You can override the timezone with a valid IANA zone. One-time dates
                are stored as absolute timestamps; recurring schedules retain their local time and timezone.
              </p>
            </div>
            <div className="rounded-lg border ui-border ui-subsurface p-4">
              <div className="flex items-center gap-2 mb-2">
                <Repeat className="w-4 h-4 ui-accent-text" />
                <h4 className="text-xs font-semibold ui-text-primary">Recurring schedules</h4>
              </div>
              <p className="text-xs ui-text-muted leading-relaxed">
                Recurring alarms, reminders, and eligible Home Assistant actions are supported. Choose daily, weekdays,
                weekends, or weekly repetition, and specify the local time clearly.
              </p>
            </div>
            <div className="rounded-lg border ui-border ui-subsurface p-4">
              <div className="flex items-center gap-2 mb-2">
                <ShieldCheck className="w-4 h-4 ui-accent-text" />
                <h4 className="text-xs font-semibold ui-text-primary">Device safety</h4>
              </div>
              <p className="text-xs ui-text-muted leading-relaxed">
                Jarvis validates the exact live entity at schedule creation and again at execution. Lights and specifically
                allowlisted in-wall relay switches are eligible; plug-in smart plugs and protected power devices are not.
              </p>
            </div>
            <div className="rounded-lg border ui-border ui-subsurface p-4">
              <div className="flex items-center gap-2 mb-2">
                <Lightbulb className="w-4 h-4 ui-accent-text" />
                <h4 className="text-xs font-semibold ui-text-primary">Notifications</h4>
              </div>
              <p className="text-xs ui-text-muted leading-relaxed">
                Due events are stored by the server and queued for connected browsers. Auto Speak and Audio Alerts are separate;
                enable Audio Alerts on each device for independent spoken event notifications.
              </p>
            </div>
          </div>
        </section>

        {copyError && (
          <p role="alert" className="text-xs ui-status-error">{copyError}</p>
        )}
        <p className="text-[11px] ui-text-muted border-t ui-border pt-4">
          Schedules run while the Jarvis server remains available. Device actions more than five minutes overdue are skipped.
          An interrupted in-flight device action is not retried after a restart to prevent duplicate physical actions.
        </p>
      </div>
    </div>
  );
}
