import {
  Activity,
  AudioWaveform,
  BrainCircuit,
  Cpu,
  Network,
  TerminalSquare,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { SystemTelemetry } from '../types/telemetry.ts';

export type AnimatedTelemetryVariant = 'dark-v2' | 'light-v2' | 'matrix';

interface AnimatedTelemetryFrameProps {
  telemetry: SystemTelemetry;
  variant: AnimatedTelemetryVariant;
  children: ReactNode;
}

const ACTIVITY_TONES: Record<SystemTelemetry['activity']['state'], string> = {
  idle: 'telemetry-tone-idle',
  listening: 'telemetry-tone-listening',
  thinking: 'telemetry-tone-thinking',
  speaking: 'telemetry-tone-speaking',
};

function formatTime(timestamp: string): string {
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

function TelemetryCard({
  label,
  icon,
  children,
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="themed-telemetry-card min-w-0 rounded-xl border px-3.5 py-3">
      <div className="themed-telemetry-card-heading flex items-center gap-2">
        <span className="themed-telemetry-icon" aria-hidden="true">{icon}</span>
        <h2 className="themed-telemetry-label min-w-0 truncate">{label}</h2>
      </div>
      <div className="mt-2 min-w-0">{children}</div>
    </section>
  );
}

function TelemetryReadouts({ telemetry }: { telemetry: SystemTelemetry }) {
  const recent = telemetry.recentActivity;
  const isError = recent?.status === 'error';

  return (
    <>
      <TelemetryCard label="Assistant activity" icon={<Activity size={14} />}>
        <div className="flex items-center gap-2.5">
          <span className={`themed-telemetry-status-dot ${ACTIVITY_TONES[telemetry.activity.state]}`} aria-hidden="true" />
          <span className="themed-telemetry-value text-sm font-semibold">
            {telemetry.activity.label}
          </span>
        </div>
        <p className="themed-telemetry-detail mt-1 text-xs">
          Workspace · {telemetry.workspace}
        </p>
      </TelemetryCard>

      <TelemetryCard label="AI engine" icon={<BrainCircuit size={14} />}>
        <p className="themed-telemetry-kicker text-[10px] font-semibold uppercase tracking-wider">
          {telemetry.engine.routingMode === 'AUTO ROUTER'
            ? 'AUTO ROUTER · FIRST CHOICE'
            : 'MANUAL · SELECTED RUNTIME'}
        </p>
        <p className="themed-telemetry-value mt-1 break-words text-sm font-semibold">
          {engineChoice(telemetry)}
        </p>
        <p className="themed-telemetry-kicker mt-2 text-[10px] font-semibold uppercase tracking-wider">
          Last executed runtime
        </p>
        <p className="themed-telemetry-detail mt-0.5 break-words text-xs">
          {telemetry.engine.lastRuntime}
        </p>
      </TelemetryCard>

      <TelemetryCard label="MCP network" icon={<Network size={14} />}>
        <p className="themed-telemetry-value text-sm font-semibold">
          {connectionCount(telemetry)} CONNECTED SERVERS
        </p>
        <p className="themed-telemetry-detail mt-1 text-xs">
          {telemetry.mcp.connectedTools === null
            ? 'Tool count not reported'
            : `${telemetry.mcp.connectedTools} tools on connected servers`}
        </p>
        <p className={`themed-telemetry-detail mt-1 text-xs ${telemetry.mcp.errorServers !== null && telemetry.mcp.errorServers > 0 ? 'telemetry-error' : ''}`}>
          {telemetry.mcp.errorServers === null
            ? 'Connection errors not reported'
            : `${telemetry.mcp.errorServers} connection errors`}
        </p>
      </TelemetryCard>

      <TelemetryCard label="Voice profile" icon={<AudioWaveform size={14} />}>
        <p className="themed-telemetry-value break-words text-sm font-semibold">
          {telemetry.voice.persona}
        </p>
        <p className="themed-telemetry-detail mt-1 text-xs">
          Speech synthesis · {telemetry.voice.ttsMode}
        </p>
      </TelemetryCard>

      <TelemetryCard label="Last tool event" icon={<TerminalSquare size={14} />}>
        {recent ? (
          <>
            <p className="themed-telemetry-value break-words text-sm font-semibold">
              {recent.toolName}
            </p>
            <p className="themed-telemetry-detail mt-1 break-words text-xs">
              {recent.serverName}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className={`themed-telemetry-result text-[10px] font-semibold uppercase tracking-wider ${isError ? 'telemetry-error' : 'telemetry-success'}`}>
                {isError ? 'EXECUTION ERROR' : 'EXECUTION OK'}
              </span>
              <span className="themed-telemetry-detail text-[10px]">
                {formatTime(recent.timestamp)}
              </span>
            </div>
          </>
        ) : (
          <p className="themed-telemetry-detail text-xs">No tool executions recorded yet.</p>
        )}
      </TelemetryCard>
    </>
  );
}

export function AnimatedTelemetryFrame({
  telemetry,
  variant,
  children,
}: AnimatedTelemetryFrameProps) {
  const activityTone = ACTIVITY_TONES[telemetry.activity.state];

  return (
    <div
      data-variant={variant}
      className={`themed-telemetry-frame themed-telemetry-frame-${variant} mx-auto flex w-full max-w-[1600px] flex-1 min-h-0 flex-col gap-3 px-4 py-4 sm:px-6 lg:flex-row lg:gap-4`}
    >
      <aside
        aria-label="System telemetry"
        className="hidden w-60 shrink-0 flex-col gap-2 overflow-y-auto pr-1 lg:flex xl:w-64"
      >
        <div className="themed-telemetry-identity flex items-center gap-3 rounded-xl border px-3.5 py-3">
          <div className="themed-telemetry-brandmark flex h-9 w-9 shrink-0 items-center justify-center rounded-lg">
            <Cpu size={19} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="themed-telemetry-kicker text-[10px] font-semibold uppercase tracking-[0.14em]">
              Jarvis Command
            </p>
            <p className="themed-telemetry-value truncate text-sm font-semibold">
              {variant === 'matrix' ? 'SYSTEM DIAGNOSTICS' : 'System overview'}
            </p>
          </div>
        </div>

        <TelemetryReadouts telemetry={telemetry} />

        <div className="themed-telemetry-footer px-2 pt-1 text-[9px] font-medium uppercase tracking-[0.14em]">
          {variant === 'matrix' ? 'END OF STATUS BUFFER' : 'Application telemetry · No synthetic metrics'}
        </div>
      </aside>

      <details className="themed-telemetry-mobile rounded-xl border lg:hidden">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-3 [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 items-center gap-2.5">
            <span className={`themed-telemetry-status-dot ${activityTone}`} aria-hidden="true" />
            <span className="themed-telemetry-value truncate text-xs font-semibold uppercase tracking-wider">
              {variant === 'matrix' ? 'SYSTEM STATUS BUFFER' : 'System telemetry'}
            </span>
          </span>
          <span className="themed-telemetry-detail shrink-0 text-[10px]">
            {telemetry.activity.label}
          </span>
        </summary>
        <div className="themed-telemetry-mobile-content grid grid-cols-1 gap-2 border-t p-2 sm:grid-cols-2">
          <TelemetryReadouts telemetry={telemetry} />
        </div>
      </details>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        {children}
      </section>
    </div>
  );
}
