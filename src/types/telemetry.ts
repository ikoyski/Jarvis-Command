import type { AgentEngineStatus, EngineMode, McpServerSummary, ToolExecutionLog } from './assistant.ts';
import { normalizeAgentRuntimeLabel, type TtsRouterSettings } from './providers.ts';

export type TelemetryActivityState = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface SystemTelemetry {
  workspace: string;
  activity: {
    label: string;
    state: TelemetryActivityState;
  };
  engine: {
    routingMode: string;
    firstChoice: string | null;
    selectedRuntime: string | null;
    lastRuntime: string;
  };
  mcp: {
    connectedServers: number | null;
    totalServers: number | null;
    connectedTools: number | null;
    errorServers: number | null;
  };
  voice: {
    persona: string;
    ttsMode: string;
  };
  recentActivity: {
    toolName: string;
    serverName: string;
    status: 'ok' | 'error' | 'pending';
    timestamp: string;
  } | null;
}

export interface SystemTelemetryInput {
  workspace: string;
  activityState: TelemetryActivityState;
  engineMode: EngineMode;
  engineStatus: AgentEngineStatus | null;
  lastRuntime: string | null;
  servers: McpServerSummary[];
  recentLogs: ToolExecutionLog[];
  voicePersona: string;
  ttsSettings: TtsRouterSettings;
}

const ACTIVITY_LABELS: Record<TelemetryActivityState, string> = {
  idle: 'STANDBY',
  listening: 'LISTENING',
  thinking: 'PROCESSING',
  speaking: 'SPEAKING',
};

function nonEmpty(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Derives the theme-independent operational facts shown by theme chrome.
 * It deliberately performs no I/O and never treats missing status as healthy.
 */
export function deriveSystemTelemetry(input: SystemTelemetryInput): SystemTelemetry {
  const statusAvailable = input.engineStatus !== null;
  const connectedServers = input.servers.filter((server) => server.status === 'connected');
  const latestLog = [...input.recentLogs].sort((a, b) => {
    const aTime = Date.parse(a.timestamp);
    const bTime = Date.parse(b.timestamp);
    return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
  })[0];

  const ttsMode = input.ttsSettings.mode === 'auto'
    ? 'AUTO'
    : input.ttsSettings.mode === 'elevenlabs'
      ? 'ELEVENLABS'
      : 'GEMINI';

  return {
    workspace: input.workspace,
    activity: {
      label: ACTIVITY_LABELS[input.activityState],
      state: input.activityState,
    },
    engine: {
      routingMode: input.engineMode === 'auto' ? 'AUTO ROUTER' : 'MANUAL',
      firstChoice: input.engineMode === 'auto'
        ? nonEmpty(input.engineStatus?.autoProviderCandidate)
        : null,
      selectedRuntime: input.engineMode === 'auto'
        ? null
        : nonEmpty(input.engineStatus?.effectiveEngine),
      lastRuntime: nonEmpty(input.lastRuntime)
        ? normalizeAgentRuntimeLabel(input.lastRuntime!)
        : 'NO REQUEST YET',
    },
    mcp: {
      connectedServers: statusAvailable ? connectedServers.length : null,
      totalServers: statusAvailable ? input.servers.length : null,
      connectedTools: statusAvailable
        ? connectedServers.reduce((total, server) => total + server.tools.length, 0)
        : null,
      errorServers: statusAvailable
        ? input.servers.filter((server) => server.status === 'error').length
        : null,
    },
    voice: {
      persona: nonEmpty(input.voicePersona) ?? 'NOT SELECTED',
      ttsMode,
    },
    recentActivity: latestLog
      ? {
          toolName: latestLog.toolName,
          serverName: input.servers.find((server) => server.id === latestLog.serverId)?.name ?? latestLog.serverId,
          status: latestLog.status,
          timestamp: latestLog.timestamp,
        }
      : null,
  };
}
