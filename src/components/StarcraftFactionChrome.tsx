import {
  Activity,
  AudioWaveform,
  BrainCircuit,
  Gem,
  Network,
  RadioTower,
  Shield,
  TerminalSquare,
  Waves,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { SystemTelemetry } from '../types/telemetry.ts';

export type StarcraftFaction = 'terran' | 'zerg' | 'protoss';

interface StarcraftFactionFrameProps {
  faction: StarcraftFaction;
  telemetry: SystemTelemetry;
  children: ReactNode;
}

const FACTION_META: Record<StarcraftFaction, {
  affiliation: string;
  title: string;
  subtitle: string;
  deck: string;
  mark: ReactNode;
  signal: string;
}> = {
  terran: {
    affiliation: 'TERRAN DOMINION',
    title: 'COMMAND CENTER',
    subtitle: 'TACTICAL OPERATIONS NETWORK',
    deck: 'BATTLESPACE COMMAND DECK',
    mark: <Shield size={21} />,
    signal: 'UPLINK',
  },
  zerg: {
    affiliation: 'THE SWARM',
    title: 'HIVE MIND',
    subtitle: 'SYNAPTIC COMMAND ORGANISM',
    deck: 'SWARM SYNAPTIC CHAMBER',
    mark: <Waves size={21} />,
    signal: 'SYNAPSE',
  },
  protoss: {
    affiliation: 'KHALAI CONCLAVE',
    title: 'PSIONIC NEXUS',
    subtitle: 'KHAYDARIN COMMAND MATRIX',
    deck: 'NEXUS CONTROL SANCTUM',
    mark: <Gem size={21} />,
    signal: 'KHAYDARIN',
  },
};

const ACTIVITY_STATUS: Record<SystemTelemetry['activity']['state'], string> = {
  idle: 'nominal',
  listening: 'active',
  thinking: 'processing',
  speaking: 'active',
};

function displayTime(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? 'TIME UNAVAILABLE'
    : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

function engineChoice(telemetry: SystemTelemetry): string {
  return telemetry.engine.routingMode === 'AUTO ROUTER'
    ? telemetry.engine.firstChoice ?? 'NOT REPORTED'
    : telemetry.engine.selectedRuntime ?? 'NOT REPORTED';
}

function connectionCount(telemetry: SystemTelemetry): string {
  if (telemetry.mcp.connectedServers === null || telemetry.mcp.totalServers === null) {
    return 'NOT REPORTED';
  }
  return `${telemetry.mcp.connectedServers} / ${telemetry.mcp.totalServers}`;
}

function FactionReadout({
  label,
  icon,
  children,
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="faction-readout min-w-0">
      <div className="faction-readout-heading flex items-center gap-2">
        <span className="faction-readout-icon" aria-hidden="true">{icon}</span>
        <h2 className="faction-micro-label min-w-0 truncate">{label}</h2>
        <span className="faction-readout-mark" aria-hidden="true" />
      </div>
      <div className="mt-2 min-w-0">{children}</div>
    </section>
  );
}

function FactionTelemetryReadouts({ telemetry }: { telemetry: SystemTelemetry }) {
  const recent = telemetry.recentActivity;
  const activityStatus = ACTIVITY_STATUS[telemetry.activity.state];

  return (
    <>
      <FactionReadout label="COMMAND STATUS" icon={<Activity size={14} />}>
        <div className="flex items-center gap-2.5">
          <span className={`faction-state-light faction-state-${activityStatus}`} aria-hidden="true" />
          <span className="faction-readout-value">{telemetry.activity.label}</span>
        </div>
        <p className="faction-readout-detail mt-1">
          ACTIVE SECTOR · {telemetry.workspace.toUpperCase()}
        </p>
      </FactionReadout>

      <FactionReadout label="AI COMMAND INTELLIGENCE" icon={<BrainCircuit size={14} />}>
        <p className="faction-readout-kicker">
          {telemetry.engine.routingMode === 'AUTO ROUTER'
            ? 'AUTO ROUTER · FIRST CHOICE'
            : 'MANUAL · SELECTED RUNTIME'}
        </p>
        <p className="faction-readout-value mt-1 break-words">{engineChoice(telemetry)}</p>
        <p className="faction-readout-kicker mt-2">LAST EXECUTED RUNTIME</p>
        <p className="faction-readout-detail mt-0.5 break-words">{telemetry.engine.lastRuntime}</p>
      </FactionReadout>

      <FactionReadout label="MCP NETWORK" icon={<Network size={14} />}>
        <p className="faction-readout-value">{connectionCount(telemetry)} LINKS CONNECTED</p>
        <p className="faction-readout-detail mt-1">
          {telemetry.mcp.connectedTools === null
            ? 'TOOL COUNT NOT REPORTED'
            : `${telemetry.mcp.connectedTools} TOOLS ON CONNECTED LINKS`}
        </p>
        <p className={`faction-readout-detail mt-1 ${telemetry.mcp.errorServers !== null && telemetry.mcp.errorServers > 0 ? 'faction-error' : ''}`}>
          {telemetry.mcp.errorServers === null
            ? 'CONNECTION ERRORS NOT REPORTED'
            : `${telemetry.mcp.errorServers} CONNECTION ERRORS`}
        </p>
      </FactionReadout>

      <FactionReadout label="VOICE CHANNEL" icon={<AudioWaveform size={14} />}>
        <p className="faction-readout-value break-words">{telemetry.voice.persona}</p>
        <p className="faction-readout-detail mt-1">TTS ROUTER · {telemetry.voice.ttsMode}</p>
      </FactionReadout>

      <FactionReadout label="LAST TOOL OPERATION" icon={<TerminalSquare size={14} />}>
        {recent ? (
          <>
            <p className="faction-readout-value break-words">{recent.toolName}</p>
            <p className="faction-readout-detail mt-1 break-words">{recent.serverName}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className={`faction-operation-status ${recent.status === 'ok' ? 'faction-success' : 'faction-error'}`}>
                {recent.status === 'ok' ? 'OPERATION COMPLETE' : 'OPERATION FAILED'}
              </span>
              <span className="faction-readout-detail">{displayTime(recent.timestamp)}</span>
            </div>
          </>
        ) : (
          <p className="faction-readout-detail">NO TOOL OPERATIONS RECORDED</p>
        )}
      </FactionReadout>
    </>
  );
}

function FactionTelemetryMobile({ telemetry, faction }: {
  telemetry: SystemTelemetry;
  faction: StarcraftFaction;
}) {
  return (
    <details className="faction-mobile-telemetry lg:hidden">
      <summary>
        <span className="flex min-w-0 items-center gap-2">
          <span className="faction-state-light faction-state-active" aria-hidden="true" />
          <span className="truncate">FACTION SYSTEMS TELEMETRY</span>
        </span>
        <span className="faction-mobile-state">{telemetry.activity.label}</span>
      </summary>
      <div className="faction-mobile-grid">
        <FactionTelemetryReadouts telemetry={telemetry} />
      </div>
      <span className="sr-only">Faction interface: {faction}</span>
    </details>
  );
}

export function StarcraftFactionFrame({
  faction,
  telemetry,
  children,
}: StarcraftFactionFrameProps) {
  const meta = FACTION_META[faction];

  return (
    <div
      data-faction={faction}
      className={`faction-frame faction-frame-${faction} relative z-10 mx-auto flex w-full max-w-[1600px] flex-1 min-h-0 flex-col gap-3 px-4 py-3 sm:px-6 sm:py-4 lg:flex-row lg:gap-4`}
    >
      <aside
        aria-label={`${meta.affiliation} system telemetry`}
        className="faction-telemetry-rail hidden w-64 shrink-0 flex-col gap-2 overflow-y-auto pr-1 xl:w-[276px] lg:flex"
      >
        <div className="faction-identity-panel">
          <div className="faction-emblem" aria-hidden="true">
            {meta.mark}
            <span />
          </div>
          <div className="min-w-0">
            <p className="faction-micro-label">{meta.affiliation}</p>
            <h1 className="faction-identity-title">{meta.title}</h1>
            <p className="faction-identity-subtitle">{meta.subtitle}</p>
          </div>
        </div>

        <FactionTelemetryReadouts telemetry={telemetry} />

        <div className="faction-rail-footer">
          <span>{meta.affiliation} // {meta.signal} LINK</span>
          <span>LIVE APPLICATION DATA · NO ESTIMATED METRICS</span>
        </div>
      </aside>

      <section className="faction-command-column flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <header className="faction-command-header">
          <div className="flex min-w-0 items-center gap-3">
            <div className="faction-header-emblem" aria-hidden="true">{meta.mark}</div>
            <div className="min-w-0">
              <p className="faction-micro-label">{meta.affiliation} // PERSONAL COMMAND SYSTEM</p>
              <h2 className="faction-command-title">{meta.deck}</h2>
            </div>
          </div>
          <div className="faction-header-state hidden sm:flex">
            <div>
              <span className="faction-micro-label">CURRENT WORKSPACE</span>
              <span className="faction-header-value">{telemetry.workspace.toUpperCase()}</span>
            </div>
            <div>
              <span className="faction-micro-label">ASSISTANT STATE</span>
              <span className="faction-header-value">{telemetry.activity.label}</span>
            </div>
            <span className="faction-header-signal" aria-hidden="true"><RadioTower size={17} /></span>
          </div>
        </header>

        <FactionTelemetryMobile telemetry={telemetry} faction={faction} />

        <div className="faction-workspace-shell flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="faction-workspace-label">
            <span>{meta.signal} // LIVE SYSTEM CHANNEL</span>
            <span>{telemetry.workspace.toUpperCase()}</span>
          </div>
          <div
            className={`faction-workspace-content min-h-0 min-w-0 flex-1 ${telemetry.workspace === 'Console' ? '' : 'px-4 py-4 sm:px-6 sm:py-6'}`}
            style={telemetry.workspace === 'Console'
              ? { display: 'flex', flexDirection: 'column', overflow: 'hidden' }
              : undefined}
          >
            {children}
          </div>
        </div>

        <footer className="faction-bottom-strip hidden items-center justify-between sm:flex">
          <span>{meta.affiliation} · {meta.signal} INTERFACE</span>
          <span>ACTIVITY AND CONNECTION STATES ARE SOURCE-VERIFIED</span>
        </footer>
      </section>
    </div>
  );
}
