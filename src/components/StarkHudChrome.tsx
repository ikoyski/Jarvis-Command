import {
  Activity,
  AudioWaveform,
  BrainCircuit,
  CircleDot,
  Cpu,
  Network,
  RadioTower,
  ShieldCheck,
  TerminalSquare,
  Zap,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { SystemTelemetry } from '../types/telemetry.ts';

interface StarkHudFrameProps {
  telemetry: SystemTelemetry;
  children: ReactNode;
}

const ACTIVITY_TONE: Record<SystemTelemetry['activity']['state'], string> = {
  idle: 'nominal',
  listening: 'active',
  thinking: 'warning',
  speaking: 'active',
};

function clockLabel(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? 'TIME UNAVAILABLE'
    : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function Readout({
  label,
  value,
  detail,
  icon,
  tone = 'cyan',
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  icon: ReactNode;
  tone?: 'cyan' | 'blue' | 'amber' | 'green';
}) {
  return (
    <section className={`stark-readout stark-readout-${tone} min-w-0`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="stark-readout-icon" aria-hidden="true">{icon}</span>
          <h2 className="stark-micro-label truncate">{label}</h2>
        </div>
        <span className="stark-readout-index" aria-hidden="true">SYS</span>
      </div>
      <div className="stark-readout-value mt-2 break-words">{value}</div>
      {detail !== undefined && <div className="stark-readout-detail mt-1 break-words">{detail}</div>}
    </section>
  );
}

function EngineReadout({ telemetry }: { telemetry: SystemTelemetry }) {
  const isAuto = telemetry.engine.routingMode === 'AUTO ROUTER';
  const primary = isAuto ? telemetry.engine.firstChoice : telemetry.engine.selectedRuntime;

  return (
    <Readout
      label="COGNITIVE ENGINE"
      icon={<BrainCircuit size={15} />}
      tone="blue"
      value={
        <>
          <span className="block stark-readout-kicker">{telemetry.engine.routingMode}</span>
          <span className="block mt-1">{primary ?? 'NOT REPORTED'}</span>
        </>
      }
      detail={
        <>
          <span className="block">{isAuto ? 'ROUTER FIRST CHOICE' : 'SELECTED RUNTIME'}</span>
          <span className="block mt-1 text-cyan-100/80">LAST EXECUTED · {telemetry.engine.lastRuntime}</span>
        </>
      }
    />
  );
}

function McpReadout({ telemetry }: { telemetry: SystemTelemetry }) {
  const connected = telemetry.mcp.connectedServers === null
    ? '—'
    : String(telemetry.mcp.connectedServers);
  const total = telemetry.mcp.totalServers === null ? '—' : String(telemetry.mcp.totalServers);
  const tools = telemetry.mcp.connectedTools === null ? '—' : String(telemetry.mcp.connectedTools);

  return (
    <Readout
      label="MCP NETWORK"
      icon={<Network size={15} />}
      tone="cyan"
      value={<><span>{connected}</span><span className="stark-readout-unit"> / {total} LINKS</span></>}
      detail={
        <>
          <span className="block">{tools} TOOLS ON CONNECTED LINKS</span>
          {telemetry.mcp.errorServers !== null && telemetry.mcp.errorServers > 0 && (
            <span className="block mt-1 text-rose-300">{telemetry.mcp.errorServers} CONNECTION ERRORS</span>
          )}
        </>
      }
    />
  );
}

function VoiceReadout({ telemetry }: { telemetry: SystemTelemetry }) {
  return (
    <Readout
      label="VOICE INTERFACE"
      icon={<AudioWaveform size={15} />}
      tone="blue"
      value={telemetry.voice.persona}
      detail={<>SPEECH SYNTHESIS · {telemetry.voice.ttsMode}</>}
    />
  );
}

function RecentReadout({ telemetry }: { telemetry: SystemTelemetry }) {
  const event = telemetry.recentActivity;
  return (
    <Readout
      label="LAST TOOL EVENT"
      icon={<TerminalSquare size={15} />}
      tone={event?.status === 'error' ? 'amber' : 'green'}
      value={event?.toolName ?? 'NO RECENT EXECUTION'}
      detail={
        event
          ? <>{event.serverName} · {clockLabel(event.timestamp)} · {event.status === 'ok' ? 'SUCCESS' : 'ERROR'}</>
          : 'WAITING FOR FIRST TOOL EXECUTION'
      }
    />
  );
}

function ActivityState({ telemetry }: { telemetry: SystemTelemetry }) {
  const tone = ACTIVITY_TONE[telemetry.activity.state];
  return (
    <div className={`stark-primary-status stark-state-${tone}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Activity size={15} aria-hidden="true" />
          <span className="stark-micro-label">ASSISTANT ACTIVITY</span>
        </div>
        <span className="stark-state-indicator" aria-hidden="true" />
      </div>
      <div className="stark-primary-status-value mt-2">{telemetry.activity.label}</div>
      <div className="stark-readout-detail mt-1">
        {telemetry.workspace.toUpperCase()} · VOICE / AGENT PIPELINE
      </div>
    </div>
  );
}

function TelemetrySummary({ telemetry }: { telemetry: SystemTelemetry }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="stark-mobile-cell">
        <span className="stark-micro-label">AI ROUTING</span>
        <span className="stark-mobile-value">{telemetry.engine.firstChoice ?? telemetry.engine.selectedRuntime ?? telemetry.engine.routingMode}</span>
      </div>
      <div className="stark-mobile-cell">
        <span className="stark-micro-label">MCP LINKS</span>
        <span className="stark-mobile-value">
          {telemetry.mcp.connectedServers === null ? '—' : `${telemetry.mcp.connectedServers}/${telemetry.mcp.totalServers}`}
        </span>
      </div>
      <div className="stark-mobile-cell">
        <span className="stark-micro-label">VOICE PROFILE</span>
        <span className="stark-mobile-value">{telemetry.voice.persona}</span>
      </div>
      <div className="stark-mobile-cell">
        <span className="stark-micro-label">LAST EXECUTION</span>
        <span className="stark-mobile-value">{telemetry.recentActivity?.toolName ?? 'None yet'}</span>
      </div>
    </div>
  );
}

export function StarkHudFrame({ telemetry, children }: StarkHudFrameProps) {
  return (
    <div className="stark-hud-frame relative z-10 flex-1 min-h-0 w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-3 flex flex-col lg:flex-row gap-3 lg:gap-4">
      <aside aria-label="J.A.R.V.I.S. system telemetry" className="stark-telemetry-rail hidden lg:flex w-60 xl:w-64 shrink-0 flex-col gap-2">
        <div className="stark-identity-panel">
          <div className="stark-identity-mark" aria-hidden="true">
            <Cpu size={22} />
            <span />
          </div>
          <div className="min-w-0">
            <div className="stark-micro-label">STARK INDUSTRIES</div>
            <div className="stark-identity-title">J.A.R.V.I.S.</div>
            <div className="stark-identity-subtitle">INTELLIGENT SYSTEMS</div>
          </div>
          <ShieldCheck className="stark-identity-shield" size={16} aria-hidden="true" />
        </div>

        <ActivityState telemetry={telemetry} />
        <EngineReadout telemetry={telemetry} />
        <McpReadout telemetry={telemetry} />
        <VoiceReadout telemetry={telemetry} />
        <RecentReadout telemetry={telemetry} />

        <div className="stark-rail-footer" aria-hidden="true">
          <span>STARK // COMMAND INTERFACE</span>
          <span className="flex items-center gap-1"><CircleDot size={9} /> TELEMETRY LINK</span>
        </div>
      </aside>

      <section className="flex-1 min-w-0 min-h-0 flex flex-col gap-3">
        <div className="stark-command-header">
          <div className="flex items-center gap-3 min-w-0">
            <div className="stark-header-reactor" aria-hidden="true"><Zap size={17} /></div>
            <div className="min-w-0">
              <div className="stark-micro-label">STARK INDUSTRIES // PERSONAL ASSISTANT SYSTEM</div>
              <div className="stark-command-title">COMMAND DECK</div>
            </div>
          </div>
          <div className="hidden sm:flex items-center gap-4">
            <div className="stark-header-readout">
              <span className="stark-micro-label">ACTIVE VIEW</span>
              <span>{telemetry.workspace.toUpperCase()}</span>
            </div>
            <div className="stark-header-readout">
              <span className="stark-micro-label">CORE STATE</span>
              <span>{telemetry.activity.label}</span>
            </div>
            <RadioTower size={17} className="text-cyan-300/80" aria-hidden="true" />
          </div>
        </div>

        <details className="stark-mobile-telemetry lg:hidden">
          <summary>
            <span className="flex items-center gap-2"><Activity size={14} /> SYSTEM TELEMETRY</span>
            <span className="stark-mobile-state">{telemetry.activity.label}</span>
          </summary>
          <div className="px-3 pb-3">
            <TelemetrySummary telemetry={telemetry} />
          </div>
        </details>

        <div className="stark-workspace-shell flex-1 min-h-0 min-w-0">
          <div className="stark-workspace-label" aria-hidden="true">
            <span>LIVE INTERFACE</span>
            <span>{telemetry.workspace.toUpperCase()}</span>
          </div>
          <div
            className={`stark-workspace-content min-h-0 min-w-0 ${telemetry.workspace === 'Console' ? '' : 'px-4 py-4 sm:px-6 sm:py-6'}`}
            style={telemetry.workspace === 'Console'
              ? { display: 'flex', flexDirection: 'column', overflow: 'hidden' }
              : undefined}
          >
            {children}
          </div>
        </div>

        <div className="stark-bottom-strip hidden sm:flex items-center justify-between" aria-hidden="true">
          <span>J.A.R.V.I.S. // ADAPTIVE COMMAND INTERFACE</span>
          <span>STARK INDUSTRIES · SYSTEM TELEMETRY</span>
        </div>
      </section>
    </div>
  );
}
