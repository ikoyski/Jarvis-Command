import {
  Activity,
  AudioWaveform,
  BrainCircuit,
  CircleDot,
  Network,
  TerminalSquare,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { SystemTelemetry } from '../types/telemetry.ts';

export type StandardChromeVariant = 'dark' | 'light';

interface StandardTelemetryFrameProps {
  telemetry: SystemTelemetry;
  variant: StandardChromeVariant;
  children: ReactNode;
}

const ACTIVITY_TONES: Record<SystemTelemetry['activity']['state'], string> = {
  idle: 'bg-emerald-500',
  listening: 'bg-sky-500',
  thinking: 'bg-amber-500',
  speaking: 'bg-cyan-500',
};

function formatTime(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? 'Time unavailable'
    : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

function engineChoice(telemetry: SystemTelemetry): string {
  return telemetry.engine.routingMode === 'AUTO ROUTER'
    ? telemetry.engine.firstChoice ?? 'Not reported'
    : telemetry.engine.selectedRuntime ?? 'Not reported';
}

function mcpConnectionCount(telemetry: SystemTelemetry): string {
  if (telemetry.mcp.connectedServers === null || telemetry.mcp.totalServers === null) {
    return 'Not reported';
  }
  return `${telemetry.mcp.connectedServers} / ${telemetry.mcp.totalServers}`;
}

function TelemetryPanel({
  label,
  icon,
  variant,
  children,
}: {
  label: string;
  icon: ReactNode;
  variant: StandardChromeVariant;
  children: ReactNode;
}) {
  const panelClass = variant === 'light'
    ? 'border-slate-200 bg-white'
    : 'border-slate-700/80 bg-slate-900/75';
  const labelClass = variant === 'light' ? 'text-slate-500' : 'text-slate-400';

  return (
    <section className={`min-w-0 rounded-xl border px-3.5 py-3 ${panelClass}`}>
      <div className="flex items-center gap-2">
        <span className={labelClass} aria-hidden="true">{icon}</span>
        <h2 className={`text-[10px] font-semibold uppercase tracking-[0.14em] ${labelClass}`}>
          {label}
        </h2>
      </div>
      <div className="mt-2 min-w-0">{children}</div>
    </section>
  );
}

function TelemetryReadouts({
  telemetry,
  variant,
}: {
  telemetry: SystemTelemetry;
  variant: StandardChromeVariant;
}) {
  const isLight = variant === 'light';
  const primaryClass = isLight ? 'text-slate-900' : 'text-slate-100';
  const secondaryClass = isLight ? 'text-slate-600' : 'text-slate-300';
  const mutedClass = isLight ? 'text-slate-500' : 'text-slate-400';
  const activityTone = ACTIVITY_TONES[telemetry.activity.state];
  const engineLabel = telemetry.engine.routingMode === 'AUTO ROUTER'
    ? 'AUTO ROUTER · FIRST CHOICE'
    : 'MANUAL · SELECTED RUNTIME';
  const recent = telemetry.recentActivity;

  return (
    <>
      <TelemetryPanel label="Assistant activity" icon={<Activity size={14} />} variant={variant}>
        <div className="flex items-center gap-2.5">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${activityTone}`} aria-hidden="true" />
          <span className={`text-sm font-semibold tracking-wide ${primaryClass}`}>
            {telemetry.activity.label}
          </span>
        </div>
        <p className={`mt-1 text-xs ${mutedClass}`}>Current workspace · {telemetry.workspace}</p>
      </TelemetryPanel>

      <TelemetryPanel label="AI engine" icon={<BrainCircuit size={14} />} variant={variant}>
        <p className={`text-[10px] font-semibold uppercase tracking-wider ${mutedClass}`}>
          {engineLabel}
        </p>
        <p className={`mt-1 break-words text-sm font-semibold ${primaryClass}`}>
          {engineChoice(telemetry)}
        </p>
        <p className={`mt-2 text-[10px] font-semibold uppercase tracking-wider ${mutedClass}`}>
          Last executed runtime
        </p>
        <p className={`mt-0.5 break-words text-xs ${secondaryClass}`}>
          {telemetry.engine.lastRuntime}
        </p>
      </TelemetryPanel>

      <TelemetryPanel label="MCP network" icon={<Network size={14} />} variant={variant}>
        <p className={`text-sm font-semibold ${primaryClass}`}>
          {mcpConnectionCount(telemetry)} connected servers
        </p>
        <p className={`mt-1 text-xs ${secondaryClass}`}>
          {telemetry.mcp.connectedTools === null
            ? 'Tool count not reported'
            : `${telemetry.mcp.connectedTools} tools on connected servers`}
        </p>
        <p className={`mt-1 text-xs ${telemetry.mcp.errorServers !== null && telemetry.mcp.errorServers > 0
          ? isLight ? 'text-red-700' : 'text-red-300'
          : mutedClass}`}>
          {telemetry.mcp.errorServers === null
            ? 'Connection errors not reported'
            : `${telemetry.mcp.errorServers} connection errors`}
        </p>
      </TelemetryPanel>

      <TelemetryPanel label="Voice profile" icon={<AudioWaveform size={14} />} variant={variant}>
        <p className={`break-words text-sm font-semibold ${primaryClass}`}>{telemetry.voice.persona}</p>
        <p className={`mt-1 text-xs ${secondaryClass}`}>Speech synthesis · {telemetry.voice.ttsMode}</p>
      </TelemetryPanel>

      <TelemetryPanel label="Last tool event" icon={<TerminalSquare size={14} />} variant={variant}>
        {recent ? (
          <>
            <p className={`break-words text-sm font-semibold ${primaryClass}`}>{recent.toolName}</p>
            <p className={`mt-1 break-words text-xs ${secondaryClass}`}>{recent.serverName}</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={`text-[10px] font-semibold uppercase tracking-wider ${recent.status === 'error'
                ? isLight ? 'text-red-700' : 'text-red-300'
                : isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                {recent.status === 'ok' ? 'Succeeded' : 'Failed'}
              </span>
              <span className={`text-[10px] ${mutedClass}`}>{formatTime(recent.timestamp)}</span>
            </div>
          </>
        ) : (
          <p className={`text-xs ${mutedClass}`}>No tool executions recorded yet.</p>
        )}
      </TelemetryPanel>
    </>
  );
}

export function StandardTelemetryFrame({
  telemetry,
  variant,
  children,
}: StandardTelemetryFrameProps) {
  const isLight = variant === 'light';
  const frameClass = isLight
    ? 'text-slate-900'
    : 'text-slate-100';
  const identityClass = isLight
    ? 'border-slate-200 bg-white shadow-sm'
    : 'border-slate-700/80 bg-slate-950/80';
  const accentClass = isLight ? 'text-sky-700' : 'text-sky-300';
  const mutedClass = isLight ? 'text-slate-500' : 'text-slate-400';
  const mobileClass = isLight
    ? 'border-slate-200 bg-white'
    : 'border-slate-700/80 bg-slate-950/90';

  return (
    <div className={`standard-telemetry-frame mx-auto flex w-full max-w-[1600px] flex-1 min-h-0 flex-col gap-3 px-4 py-4 sm:px-6 lg:flex-row lg:gap-4 ${frameClass}`}>
      <aside
        aria-label="System telemetry"
        className="hidden w-60 shrink-0 flex-col gap-2 overflow-y-auto pr-1 lg:flex xl:w-64"
      >
        <div className={`flex items-center gap-3 rounded-xl border px-3.5 py-3 ${identityClass}`}>
          <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${isLight ? 'bg-sky-50' : 'bg-sky-400/10'} ${accentClass}`}>
            <CircleDot size={19} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className={`text-[10px] font-semibold uppercase tracking-[0.14em] ${mutedClass}`}>
              Jarvis Command
            </p>
            <p className="truncate text-sm font-semibold">System overview</p>
          </div>
        </div>

        <TelemetryReadouts telemetry={telemetry} variant={variant} />

        <div className={`px-2 pt-1 text-[9px] font-medium uppercase tracking-[0.14em] ${mutedClass}`}>
          Live application state · No synthetic metrics
        </div>
      </aside>

      <details className={`rounded-xl border lg:hidden ${mobileClass}`}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-3 [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 items-center gap-2.5">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${ACTIVITY_TONES[telemetry.activity.state]}`} aria-hidden="true" />
            <span className="truncate text-xs font-semibold uppercase tracking-wider">System telemetry</span>
          </span>
          <span className={`shrink-0 text-[10px] ${mutedClass}`}>{telemetry.activity.label}</span>
        </summary>
        <div className="grid grid-cols-1 gap-2 border-t border-inherit p-2 sm:grid-cols-2">
          <TelemetryReadouts telemetry={telemetry} variant={variant} />
        </div>
      </details>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        {children}
      </section>
    </div>
  );
}
