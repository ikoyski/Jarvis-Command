import type { SentinelIncidentReport } from './sentinel.ts';

export type PrebuiltVoiceName = 'Charon' | 'Fenrir' | 'Kore' | 'Puck' | 'Zephyr';

export interface VoicePersona {
  id: string;
  name: string;
  originLabel: string;
  accentRegion: string;
  description: string;
  prebuiltVoice: PrebuiltVoiceName;
  stylePrompt: string;
  systemPersonaHint: string;
  samplePhrase: string;
  webSpeechLang: string;
  webSpeechPitch: number;
  webSpeechRate: number;
  webSpeechGender?: 'male' | 'female';
  webSpeechAccentLangs?: string[];
  audioEffect?: 'none' | 'terran-adjutant' | 'terran-comms';
}

export interface McpToolInfo {
  serverId: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpServerSummary {
  id: string;
  name: string;
  transport: 'builtin' | 'streamable-http' | 'stateless-http' | 'sse' | 'stdio-config';
  status: 'connected' | 'disconnected' | 'error';
  url?: string;
  command?: string;
  args?: string[];
  description: string;
  tools: McpToolInfo[];
  error?: string;
  oauthManaged?: boolean;
  /** Groups Google-hosted service MCP connections as one Workspace integration in the Hub. */
  integrationGroup?: 'google-workspace';
}

export interface McpApprovalChoice {
  value: string;
  label: string;
}

export interface McpPendingApproval {
  id: string;
  serviceTitle: string;
  serverName: string;
  serverHost: string;
  toolName: string;
  message: string;
  question: string;
  choices: McpApprovalChoice[];
  createdAt: string;
  expiresAt: string;
  status: 'pending' | 'continued' | 'completed' | 'denied' | 'cancelled' | 'error';
  resultText?: string;
}

export interface ToolExecutionLog {
  id: string;
  serverId: string;
  toolName: string;
  args: Record<string, unknown>;
  result: unknown;
  durationMs: number;
  status: 'ok' | 'error' | 'pending';
  timestamp: string;
  pendingApproval?: McpPendingApproval;
  /** Stop the current agent turn after a host-enforced Google Workspace failure. */
  stopAgent?: boolean;
}

export interface HomeEntity {
  entityId: string;
  name: string;
  room: string;
  areaId?: string;
  deviceName?: string;
  safetyClass?: 'smart_plug';
  /** Only Smart Plug - Server requires an explicit power-off confirmation. */
  requiresPowerOffConfirmation?: boolean;
  /** Server-validated eligibility for unattended Scheduler actions. */
  scheduledActionEligible?: boolean;
  /** Home Assistant entity domain, including read-only sensor and diagnostic domains. */
  domain: string;
  state: string;
  attributes: {
    brightness?: number;
    temperature?: number;
    targetTemperature?: number;
    unit?: string;
    powerWatts?: number;
    battery?: number;
    value?: number | string;
    deviceClass?: string;
    stateClass?: string;
  };
}

export interface MapMarker {
  id: string;
  label: string;
  category: string;
  lat: number;
  lng: number;
  status: 'nominal' | 'warning' | 'alert';
  details: string;
}

export interface MapRoute {
  id: string;
  label: string;
  fromId: string;
  toId: string;
  distanceKm: number;
  etaMinutes: number;
}

export interface KpiItem {
  label: string;
  value: string;
  delta?: string;
  tone?: 'nominal' | 'warning' | 'alert' | 'neutral';
}

export interface ChartPoint {
  label: string;
  value: number;
  secondaryValue?: number;
}

export interface CodeFile {
  path: string;
  language: string;
  content: string;
}

export interface BriefingSection {
  heading: string;
  body: string;
  items?: string[];
}

export interface BriefingAction {
  label: string;
  prompt: string;
}

export interface BrowserAction {
  id: string;
  action: 'open_url' | 'show_webui' | 'hide_webui' | 'toggle_webui' | 'set_webui_layout';
  url?: string;
  label?: string;
  layout?: 'hidden' | 'split' | 'wide';
}

export interface WebEmbedInspection {
  checkedUrl: string;
  finalUrl: string;
  httpStatus: number;
  pageTitle: string;
  iframeFriendly: boolean;
  reason?: string;
}

export type WebUiPayload =
  | {
      kind: 'home_dashboard';
      title: string;
      subtitle: string;
      entities: HomeEntity[];
      scenes: string[];
      totalPowerWatts: number;
      connectionMode: 'live-ha' | 'local-mcp-bridge';
      /** Optional case-insensitive Home Assistant Area filter. */
      areaFilter?: string;
      /** Optional entity-domain filter used by focused Smart Home views. */
      entityTypeFilter?: 'all' | 'lights' | 'switches';
    }
  | {
      kind: 'tactical_map';
      title: string;
      subtitle: string;
      centerLat: number;
      centerLng: number;
      markers: MapMarker[];
      routes: MapRoute[];
      weatherSummary?: string;
    }
  | {
      kind: 'analytics_dashboard';
      title: string;
      subtitle: string;
      kpis: KpiItem[];
      series: ChartPoint[];
      seriesLabel: string;
      tableHeaders: string[];
      tableRows: string[][];
    }
  | {
      kind: 'code_workspace';
      title: string;
      subtitle: string;
      files: CodeFile[];
      terminalOutput: string;
      commandRan?: string;
    }
  | {
      kind: 'briefing_page';
      title: string;
      subtitle: string;
      summary: string;
      sections: BriefingSection[];
      actions: BriefingAction[];
    }
  | {
      kind: 'incident_report';
      title: string;
      subtitle: string;
      report: SentinelIncidentReport;
    }
  | {
      kind: 'web_embed';
      title: string;
      subtitle: string;
      url: string;
      embedMode: 'youtube' | 'webpage';
      youtubeVideoId?: string;
      channel?: string;
      autoplay?: boolean;
      inspection?: WebEmbedInspection;
    }
  | {
      kind: 'cctv_viewer';
      title: string;
      subtitle: string;
      displayCount: number;
      siteFilter: 'all' | 'lot-1' | 'lot-7' | 'other';
      focusedCamera?: string;
      selectedCameras: string[];
    };

export type EngineMode =
  | 'auto'
  | 'claude-code-cli'
  | 'ollama-local'
  | 'ollama-cloud'
  | 'openrouter-claude'
  | 'anthropic-api'
  | 'gemini-mcp';

export interface AgentEngineStatus {
  preferredMode: EngineMode;
  internetConnectivity: 'unknown' | 'online' | 'offline';
  effectiveEngine: string;
  autoProviderCandidate: string;
  claudeCliAvailable: boolean;
  claudeCliVersion: string | null;
  ollamaLocalConfigured: boolean;
  ollamaLocalBaseUrl: string;
  ollamaLocalModel: string;
  ollamaCloudConfigured: boolean;
  ollamaCloudModel: string;
  openRouterConfigured: boolean;
  openRouterModel: string;
  anthropicApiConfigured: boolean;
  geminiConfigured: boolean;
  tavilyConfigured: boolean;
  homeAssistantUrlConfigured: boolean;
  homeAssistantTokenConfigured: boolean;
  homeAssistantLiveConfigured: boolean;
  mcpServerCount: number;
  mcpToolCount: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  spokenText?: string;
  timestamp: string;
  engineUsed?: string;
  toolCalls: ToolExecutionLog[];
  webUi?: WebUiPayload;
  browserFallbacks?: BrowserAction[];
}
