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
    description: 'Theme-aware day, week, and month agenda with event details and Jarvis reminders.',
    group: 'workspace',
  },
  gmail_dashboard: {
    label: 'Gmail',
    description: 'Theme-aware inbox, search, drafts, and plain-text email thread reader.',
    group: 'workspace',
  },
  drive_dashboard: {
    label: 'Google Drive',
    description: 'Theme-aware recent files, search, folder browsing, and plain-text document previews.',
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
    description: 'Browse your Google calendars and upcoming events in day, week, or month view.',
    viewKind: 'calendar_dashboard',
    mode: 'agent',
    icon: 'calendar-days',
    prompt: 'Open my Google Calendar dashboard. Use the connected Google Calendar MCP tools to list my calendars and retrieve the next seven days of events from my primary calendar in Asia/Manila. Include the available calendars so I can switch calendars in the view. Use only returned event data, preserve all-day dates, and present a calendar_dashboard payload with calendars, events, selectedCalendarId, rangeStart, rangeEnd, view="week", and timeZone="Asia/Manila". This is read-only; do not create or modify events.',
  },
  {
    id: 'gmail',
    label: 'Gmail Inbox',
    description: 'Browse recent inbox conversations, search messages, and read threads without changing read state.',
    viewKind: 'gmail_dashboard',
    mode: 'agent',
    icon: 'mail',
    prompt: 'Open my Gmail dashboard. Use the connected Gmail MCP search_threads tool to retrieve the 15 most recent inbox conversations using THREAD_VIEW_SUMMARY. Keep this read-only: do not mark messages as read, archive, label, delete, or modify anything. Present a gmail_dashboard payload with folder="inbox", messages containing threadId, sender, subject, date, snippet, messageCount, unread, labels, and viewUrl when returned, plus nextPageToken and resultCountEstimate when available.',
  },
  {
    id: 'drive',
    label: 'Google Drive',
    description: 'Browse recent files, search Drive, navigate folders, and preview documents.',
    viewKind: 'drive_dashboard',
    mode: 'agent',
    icon: 'hard-drive',
    prompt: 'Open my Google Drive dashboard. Use the connected Google Drive MCP recent-file listing tool (upstream name list_recent_files, matching its discovered input schema) to retrieve up to 20 recent files. Present a drive_dashboard payload with view="recent", files containing exact returned id, name, mimeType, modifiedTime, sizeBytes, owner, description, webViewLink, and parents where available, plus nextPageToken and resultCountEstimate when returned. Keep this strictly read-only; do not modify, move, share, or delete Drive items.',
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
