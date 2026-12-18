import {
  Activity,
  BookOpen,
  Camera,
  CalendarDays,
  Code2,
  Compass,
  Globe,
  HardDrive,
  Home,
  Mail,
  Server,
  Tv,
  Youtube,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import {
  DASHBOARD_SHORTCUT_REGISTRY,
  type DashboardShortcutId,
  type DirectDashboardId,
} from '../webui/registry.ts';
import { SchedulerGuideView } from './SchedulerGuideView.tsx';

interface WebUiHomepageProps {
  homeEntityCount: number;
  onSendPrompt: (prompt: string) => void;
  onOpenDashboard: (dashboardId: DirectDashboardId) => void;
}

const DASHBOARD_ICONS: Record<DashboardShortcutId, LucideIcon> = {
  cctv: Camera,
  'home-assistant': Home,
  calendar: CalendarDays,
  gmail: Mail,
  drive: HardDrive,
  'host-telemetry': Activity,
  proxmox: Server,
  docker: Activity,
  'media-stack': Tv,
};

const HOMEPAGE_TASKS = [
  {
    title: 'Launch Spatial Route Map',
    description: 'Plot locations, compute route distances, and view weather context.',
    prompt: 'Help me create an interactive route map. Ask for the origin and destination if they are not already provided.',
    icon: Compass,
  },
  {
    title: 'Inspect Project Codebase',
    description: 'Read repository files through Workspace MCP and preview them side by side.',
    prompt: 'List files in this project, inspect package.json, and open a code workspace view.',
    icon: Code2,
  },
  {
    title: 'Play YouTube Video',
    description: 'Search YouTube and embed a playable video in the WebUI.',
    prompt: 'Find and open a YouTube video about building smart home dashboards with Home Assistant.',
    icon: Youtube,
  },
  {
    title: 'Open Live Webpage',
    description: 'Inspect and load documentation, dashboards, or reference pages inline.',
    prompt: 'Open https://en.wikipedia.org/wiki/Model_Context_Protocol in the WebUI browser.',
    icon: Globe,
  },
] as const;

export function WebUiHomepage({
  homeEntityCount,
  onSendPrompt,
  onOpenDashboard,
}: WebUiHomepageProps) {
  const [showSchedulerGuide, setShowSchedulerGuide] = useState(false);
  const directDashboards = DASHBOARD_SHORTCUT_REGISTRY.filter((item) => item.mode === 'direct');
  const agentDashboards = DASHBOARD_SHORTCUT_REGISTRY.filter((item) => item.mode === 'agent');

  if (showSchedulerGuide) {
    return <SchedulerGuideView onBack={() => setShowSchedulerGuide(false)} />;
  }

  return (
    <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-y-auto p-5 sm:p-6">
      <header className="pb-4 border-b ui-border">
        <h2 className="text-lg font-semibold ui-text-primary">WebUI Homepage</h2>
        <p className="text-sm ui-text-muted mt-0.5">
          Open ready-made dashboards directly, or ask Jarvis by voice or chat to inspect and present them.
        </p>
      </header>

      <section className="mt-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider ui-text-secondary">Direct Dashboards</h3>
          <span className="text-[10px] ui-text-muted">No AI agent required</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
          {directDashboards.map((dashboard) => {
            const Icon = DASHBOARD_ICONS[dashboard.id];
            return (
              <button
                key={dashboard.id}
                type="button"
                onClick={() => onOpenDashboard(dashboard.id)}
                className="text-left p-4 rounded-lg border ui-subsurface hover:ui-accent-border transition-colors focus-visible:outline-none focus-visible:ring-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 ui-text-primary font-medium text-sm">
                    <Icon className="w-4 h-4 ui-accent-text shrink-0" />
                    <span>{dashboard.label}</span>
                  </div>
                  <span className="text-[9px] font-semibold uppercase tracking-wider ui-status-ok">Direct</span>
                </div>
                <p className="text-xs ui-text-muted mt-1.5 leading-relaxed">{dashboard.description}</p>
              </button>
            );
          })}
        </div>
      </section>

      <section className="mt-6">
        <div className="flex items-center justify-between gap-3 mb-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider ui-text-secondary">Agent-Powered Dashboards</h3>
          <span className="text-[10px] ui-text-muted">Uses connected MCP tools</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
          {agentDashboards.map((dashboard) => {
            const Icon = DASHBOARD_ICONS[dashboard.id];
            return (
              <button
                key={dashboard.id}
                type="button"
                onClick={() => onSendPrompt(dashboard.prompt)}
                className="text-left p-4 rounded-lg border ui-subsurface hover:ui-accent-border transition-colors focus-visible:outline-none focus-visible:ring-2"
              >
                <div className="flex items-center gap-2.5 ui-text-primary font-medium text-sm">
                  <Icon className="w-4 h-4 ui-accent-text shrink-0" />
                  <span>{dashboard.label} Dashboard</span>
                </div>
                <p className="text-xs ui-text-muted mt-1.5 leading-relaxed">{dashboard.description}</p>
              </button>
            );
          })}
        </div>
      </section>

      <section className="mt-6">
        <h3 className="text-xs font-semibold uppercase tracking-wider ui-text-secondary mb-3">More Tools</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
          {HOMEPAGE_TASKS.map(({ title, description, prompt, icon: Icon }) => (
            <button
              key={title}
              type="button"
              onClick={() => onSendPrompt(prompt)}
              className="text-left p-4 rounded-lg border ui-subsurface hover:ui-accent-border transition-colors focus-visible:outline-none focus-visible:ring-2"
            >
              <div className="flex items-center gap-2.5 ui-text-primary font-medium text-sm">
                <Icon className="w-4 h-4 ui-accent-text shrink-0" />
                <span>{title}</span>
              </div>
              <p className="text-xs ui-text-muted mt-1.5 leading-relaxed">{description}</p>
            </button>
          ))}
        </div>
      </section>

      <section className="mt-6">
        <h3 className="text-xs font-semibold uppercase tracking-wider ui-text-secondary mb-3">Guides & Documentation</h3>
        <button
          type="button"
          onClick={() => setShowSchedulerGuide(true)}
          className="w-full md:max-w-xl text-left p-4 rounded-lg border ui-subsurface hover:ui-accent-border transition-colors focus-visible:outline-none focus-visible:ring-2"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 ui-text-primary font-medium text-sm">
              <BookOpen className="w-4 h-4 ui-accent-text shrink-0" />
              <span>Jarvis Scheduler Guide</span>
            </div>
            <span className="text-[9px] font-semibold uppercase tracking-wider ui-status-warn">Planned</span>
          </div>
          <p className="text-xs ui-text-muted mt-1.5 leading-relaxed">
            Learn the intended voice commands for timers, alarms, reminders, and scheduled Home Assistant actions.
          </p>
        </button>
      </section>

      <footer className="mt-auto pt-5 border-t ui-border flex flex-wrap items-center justify-between gap-3 text-xs ui-text-muted">
        <span>Active Home Entities: <strong className="ui-text-primary tabular-nums">{homeEntityCount}</strong></span>
        <span>Voice and chat can still open any supported dashboard.</span>
      </footer>
    </div>
  );
}
