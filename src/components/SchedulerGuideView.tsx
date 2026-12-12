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
      'Jarvis, wake me up at 7 PM.',
      'Jarvis, set an alarm for 6:30 tomorrow morning.',
      'Jarvis, what alarms do I have?',
      'Jarvis, snooze for 5 minutes.',
      'Jarvis, stop the alarm.',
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
    description: 'Ask Jarvis to perform a supported smart-home action later.',
    icon: Home,
    commands: [
      'Jarvis, turn on the 3rd floor hallway light 2 at 6 PM.',
      'Jarvis, turn off the bedroom lights in 30 minutes.',
      'Jarvis, turn on the garden lights every day at 6 PM.',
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
          <p className="text-xs ui-text-muted mt-0.5">Learn the planned timer, alarm, reminder, and scheduled-action commands.</p>
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-6">
        <section className="rounded-xl border ui-border ui-subsurface p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <Info className="w-5 h-5 ui-status-warn shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-1.5">
              <h3 className="text-sm font-semibold ui-text-primary">Planned capability — not enabled yet</h3>
              <p className="text-xs ui-text-secondary leading-relaxed">
                These examples describe the intended Jarvis Scheduler experience. Timer, alarm, reminder,
                and scheduled Home Assistant action commands will become available after the Scheduler
                service is implemented and deployed. Copying or speaking these examples now will not create
                a schedule.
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
                Jarvis will use Asia/Manila as the default timezone. Relative durations and explicit local
                times will be resolved by the server and stored as absolute timestamps.
              </p>
            </div>
            <div className="rounded-lg border ui-border ui-subsurface p-4">
              <div className="flex items-center gap-2 mb-2">
                <Repeat className="w-4 h-4 ui-accent-text" />
                <h4 className="text-xs font-semibold ui-text-primary">Recurring schedules</h4>
              </div>
              <p className="text-xs ui-text-muted leading-relaxed">
                Recurring reminders and smart-home actions are planned. Use clear phrases such as
                “every day at 6 PM” or “every Monday at 9 AM.”
              </p>
            </div>
            <div className="rounded-lg border ui-border ui-subsurface p-4">
              <div className="flex items-center gap-2 mb-2">
                <ShieldCheck className="w-4 h-4 ui-accent-text" />
                <h4 className="text-xs font-semibold ui-text-primary">Device safety</h4>
              </div>
              <p className="text-xs ui-text-muted leading-relaxed">
                Jarvis will resolve the exact Home Assistant entity before saving an action. Ambiguous
                devices should trigger a clarification, and sensitive operations will have stricter safeguards.
              </p>
            </div>
            <div className="rounded-lg border ui-border ui-subsurface p-4">
              <div className="flex items-center gap-2 mb-2">
                <Lightbulb className="w-4 h-4 ui-accent-text" />
                <h4 className="text-xs font-semibold ui-text-primary">Notifications</h4>
              </div>
              <p className="text-xs ui-text-muted leading-relaxed">
                Jarvis is intended to announce due events using the configured voice and TTS settings.
                Browser or device sleep, closed tabs, and notification permissions can affect delivery.
              </p>
            </div>
          </div>
        </section>

        {copyError && (
          <p role="alert" className="text-xs ui-status-error">{copyError}</p>
        )}
        <p className="text-[11px] ui-text-muted border-t ui-border pt-4">
          This guide will be updated as Scheduler features are implemented. Commands marked here as planned
          should not be treated as currently supported functionality.
        </p>
      </div>
    </div>
  );
}
