import type { WebUiPayload } from '../types/assistant.ts';

export type WebUiViewKind = WebUiPayload['kind'];

export interface WebUiViewDefinition {
  label: string;
  description: string;
  group: 'dashboard' | 'workspace' | 'media' | 'spatial';
}

/** The single catalog of views supported by the shared WebUI renderer. */
export const WEBUI_VIEW_REGISTRY = {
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
