import type { WebUiPayload } from '../types/assistant.ts';

export type WebUiViewKind = WebUiPayload['kind'];

export interface WebUiViewDefinition {
  label: string;
  description: string;
  group: 'dashboard' | 'workspace' | 'media' | 'spatial';
}

/** The single catalog of views supported by the shared WebUI renderer. */
export const WEBUI_VIEW_REGISTRY = {
  calendar_dashboard: {
    label: 'Google Calendar',
    description: 'Upcoming agenda at a glance with quick event creation and direct Google Calendar links.',
    group: 'workspace',
  },
  gmail_dashboard: {
    label: 'Gmail',
    description: 'Recent inbox messages with quick compose, save-draft, and send actions.',
    group: 'workspace',
  },
  drive_dashboard: {
    label: 'Google Drive',
    description: 'Recent Drive files and metadata with direct links to open them in Google Drive.',
    group: 'workspace',
  },
  home_dashboard: {
    label: 'Smart Home',
    description: 'Live Home Assistant devices, Area filters, sensors, and safe controls.',
    group: 'dashboard',
  },
  tactical_map: {
    label: 'Spatial Map',
    description: 'Locations, route vectors, and weather context.',
    group: 'spatial',
  },
  analytics_dashboard: {
    label: 'Infrastructure Dashboard',
    description: 'Reusable KPI, chart, and inventory-table view for host, Docker, and media data.',
    group: 'dashboard',
  },
  code_workspace: {
    label: 'Code Workspace',
    description: 'Repository files and command output.',
    group: 'workspace',
  },
  briefing_page: {
    label: 'Briefing',
    description: 'Structured summaries, sections, and suggested actions.',
    group: 'workspace',
  },
  incident_report: {
    label: 'Sentinel Report',
    description: 'Evidence-grounded Grafana incident report with verified findings and next checks.',
    group: 'dashboard',
  },
  web_embed: {
    label: 'Webpage',
    description: 'Preflight-checked webpage or YouTube embed.',
    group: 'media',
  },
  cctv_viewer: {
    label: 'CCTV Viewer',
    description: 'Authenticated Home Assistant camera streams.',
    group: 'media',
  },
} satisfies Record<WebUiViewKind, WebUiViewDefinition>;


export const DASHBOARD_SHORTCUT_REGISTRY = [
  {
    id: 'cctv',
    label: 'CCTV Surveillance',
    description: 'Open all cameras discovered by Home Assistant.',
    viewKind: 'cctv_viewer',
    mode: 'direct',
    icon: 'camera',
  },
  {
    id: 'home-assistant',
    label: 'Smart Home',
    description: 'Open live lights, switches, climate, locks, sensors, and scenes.',
    viewKind: 'home_dashboard',
    mode: 'direct',
    icon: 'home',
  },
  {
    id: 'host-telemetry',
    label: 'Host Telemetry',
    description: 'Open live CPU load, memory, and runtime metrics for the Jarvis host.',
    viewKind: 'analytics_dashboard',
    mode: 'direct',
    icon: 'activity',
  },
  {
    id: 'calendar',
    label: 'Calendar & Agenda',
    description: 'See upcoming events and add new events without opening a full calendar view.',
    viewKind: 'calendar_dashboard',
    mode: 'direct',
    icon: 'calendar-days',
  },
  {
    id: 'gmail',
    label: 'Gmail Inbox',
    description: 'See recent inbox messages and compose, save, or send emails from Jarvis.',
    viewKind: 'gmail_dashboard',
    mode: 'direct',
    icon: 'mail',
  },
  {
    id: 'drive',
    label: 'Google Drive',
    description: 'See recently modified Drive files and open them directly in Google Drive.',
    viewKind: 'drive_dashboard',
    mode: 'direct',
    icon: 'hard-drive',
  },
  {
    id: 'proxmox',
    label: 'Proxmox',
    description: 'Inspect Proxmox nodes, guests, storage, and host health.',
    viewKind: 'analytics_dashboard',
    mode: 'agent',
    icon: 'server',
    prompt: 'Use the Homelab MCP to inspect the Proxmox environment. Display a Proxmox Dashboard using the shared analytics dashboard template, with live node and guest status, CPU, memory, storage, and a guest inventory table. Use only values returned by the tools.',
  },
  {
    id: 'docker',
    label: 'Docker',
    description: 'Review Docker hosts, running containers, and container health.',
    viewKind: 'analytics_dashboard',
    mode: 'agent',
    icon: 'activity',
    prompt: 'Use the Homelab MCP to inspect Docker hosts and containers. Display a Docker Dashboard using the shared analytics dashboard template, with live host/container counts, running and stopped status, and a container inventory table. Use only values returned by the tools.',
  },
  {
    id: 'media-stack',
    label: 'Media Stack',
    description: 'Review Jellyfin and the connected media automation services.',
    viewKind: 'analytics_dashboard',
    mode: 'agent',
    icon: 'tv',
    prompt: 'Use the Media Stack MCP to inspect the connected media services. Display a Media Stack Dashboard using the shared analytics dashboard template, including live service connectivity and any library or queue summaries available from the tools. Do not invent metrics.',
  },
] as const;

export type DashboardShortcutId = (typeof DASHBOARD_SHORTCUT_REGISTRY)[number]['id'];
export type DirectDashboardId = Extract<
  (typeof DASHBOARD_SHORTCUT_REGISTRY)[number],
  { mode: 'direct' }
>['id'];
