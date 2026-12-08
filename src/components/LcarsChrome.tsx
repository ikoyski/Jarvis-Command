import type { ReactNode } from 'react';
import type { SystemTelemetry } from '../types/telemetry.ts';

interface LcarsFrameProps {
  telemetry: SystemTelemetry;
  children: ReactNode;
}

function formatTime(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? 'TIME UNKNOWN'
    : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function TelemetryBlock({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className: string;
}) {
  return (
    <section className={`px-3 py-2.5 rounded-r-sm min-w-0 ${className}`}>
      <h2 className="lcars-label text-[10px] font-bold opacity-80 tracking-wider">{label}</h2>
      <div className="lcars-label text-xs font-bold leading-snug mt-1 min-w-0">{children}</div>
    </section>
  );
}

export function LcarsFrame({ telemetry, children }: LcarsFrameProps) {
  const mcpConnected = telemetry.mcp.connectedServers === null
    ? '—'
    : `${telemetry.mcp.connectedServers}/${telemetry.mcp.totalServers}`;
  const toolCount = telemetry.mcp.connectedTools === null ? '—' : telemetry.mcp.connectedTools;
  const engineChoice = telemetry.engine.routingMode === 'AUTO ROUTER'
    ? telemetry.engine.firstChoice
    : telemetry.engine.selectedRuntime;
  const recent = telemetry.recentActivity;

  return (
    <div className="lcars-frame flex-1 min-h-0 flex flex-col lg:flex-row gap-3 w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-3">
      {/* Desktop LCARS elbow and live operational telemetry rail */}
      <aside
        aria-label="LCARS system telemetry"
        className="hidden lg:flex w-48 xl:w-56 shrink-0 flex-col gap-2 select-none"
      >
        <div className="h-24 rounded-tl-[2.5rem] bg-[#ff9900] text-black p-3 flex flex-col justify-end relative overflow-hidden">
          <div className="absolute right-0 bottom-0 w-10 h-10 bg-black rounded-tl-3xl" />
          <span className="lcars-label text-xs font-bold tracking-wider relative z-10">
            LCARS // SYSTEMS
          </span>
          <span className="lcars-label text-[10px] opacity-75 relative z-10">LIVE STATUS INTERFACE</span>
        </div>

        <TelemetryBlock label="VIEWPORT" className="bg-[#9999ff] text-black">
          <span className="block truncate" title={telemetry.workspace}>{telemetry.workspace.toUpperCase()}</span>
        </TelemetryBlock>

        <TelemetryBlock label="ACOUSTIC" className="bg-[#ffcc66] text-black">
          <span className="block">{telemetry.activity.label}</span>
          <span className="block text-[10px] font-medium opacity-75">VOICE / ASSISTANT STATE</span>
        </TelemetryBlock>

        <TelemetryBlock label="AI ENGINE" className="bg-[#55ccff] text-black">
          <span className="block">{telemetry.engine.routingMode}</span>
          <span className="block text-[10px] font-medium opacity-75 mt-1">
            {telemetry.engine.routingMode === 'AUTO ROUTER' ? 'FIRST CHOICE' : 'SELECTED RUNTIME'}
          </span>
          <span className="block break-words" title={engineChoice ?? 'Not reported'}>
            {engineChoice ?? 'NOT REPORTED'}
          </span>
          <span className="block text-[10px] font-medium opacity-75 mt-1">LAST EXECUTED</span>
          <span className="block break-words text-[10px]" title={telemetry.engine.lastRuntime}>
            {telemetry.engine.lastRuntime}
          </span>
        </TelemetryBlock>

        <TelemetryBlock label="MCP NETWORK" className="bg-[#cc99cc] text-black">
          <span className="block">{mcpConnected} CONNECTED</span>
          <span className="block text-[10px] font-medium opacity-75">{toolCount} TOOLS AVAILABLE</span>
          {telemetry.mcp.errorServers !== null && telemetry.mcp.errorServers > 0 && (
            <span className="block text-[10px] mt-1">ERRORS: {telemetry.mcp.errorServers}</span>
          )}
        </TelemetryBlock>

        <TelemetryBlock label="VOICE PROFILE" className="bg-[#ffcc66] text-black">
          <span className="block break-words">{telemetry.voice.persona}</span>
          <span className="block text-[10px] font-medium opacity-75 mt-1">TTS: {telemetry.voice.ttsMode}</span>
        </TelemetryBlock>

        <div className="flex-1 min-h-[74px] bg-[#ff9900] text-black px-3 py-3 flex flex-col justify-start rounded-bl-[2rem]">
          <h2 className="lcars-label text-[10px] font-bold opacity-80 tracking-wider">LAST TOOL EVENT</h2>
          {recent ? (
            <div className="lcars-label text-[10px] font-bold leading-snug mt-2 min-w-0">
              <span className="block break-words">{recent.toolName}</span>
              <span className="block opacity-75 mt-1">{recent.serverName} · {formatTime(recent.timestamp)}</span>
              <span className="block mt-1">{recent.status === 'ok' ? 'EXECUTION OK' : 'EXECUTION ERROR'}</span>
            </div>
          ) : (
            <span className="lcars-label text-[10px] font-bold mt-2">NO RECENT TOOL EVENTS</span>
          )}
        </div>
      </aside>

      {/* Compact status strip retains essential information without a permanent sidebar. */}
      <div className="flex lg:hidden gap-1.5 overflow-x-auto pb-1" aria-label="System telemetry summary">
        <div className="min-w-[112px] flex-1 bg-[#9999ff] text-black rounded-md px-2.5 py-2">
          <div className="lcars-label text-[9px] font-bold opacity-75">VIEWPORT</div>
          <div className="lcars-label text-[11px] font-bold truncate">{telemetry.workspace.toUpperCase()}</div>
        </div>
        <div className="min-w-[112px] flex-1 bg-[#ffcc66] text-black rounded-md px-2.5 py-2">
          <div className="lcars-label text-[9px] font-bold opacity-75">ACOUSTIC</div>
          <div className="lcars-label text-[11px] font-bold">{telemetry.activity.label}</div>
        </div>
        <div className="min-w-[112px] flex-1 bg-[#55ccff] text-black rounded-md px-2.5 py-2">
          <div className="lcars-label text-[9px] font-bold opacity-75">AI ENGINE</div>
          <div className="lcars-label text-[11px] font-bold truncate">{engineChoice ?? 'NOT REPORTED'}</div>
        </div>
        <div className="min-w-[112px] flex-1 bg-[#cc99cc] text-black rounded-md px-2.5 py-2">
          <div className="lcars-label text-[9px] font-bold opacity-75">MCP LINKS</div>
          <div className="lcars-label text-[11px] font-bold">{mcpConnected} CONNECTED</div>
        </div>
        <div className="min-w-[112px] flex-1 bg-[#ff9900] text-black rounded-md px-2.5 py-2">
          <div className="lcars-label text-[9px] font-bold opacity-75">VOICE</div>
          <div className="lcars-label text-[11px] font-bold truncate">{telemetry.voice.persona}</div>
        </div>
      </div>

      <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-2">
        <div className="hidden sm:flex items-center gap-1.5 h-3 shrink-0" aria-hidden="true">
          <div className="h-full w-24 rounded-full bg-[#ff9900]" />
          <div className="h-full flex-1 bg-[#9999ff] rounded-sm lcars-sweep-pill" />
          <div className="h-full w-28 bg-[#ffcc66] rounded-sm" />
          <div className="h-full w-16 rounded-full bg-[#55ccff]" />
        </div>

        <div className="flex-1 min-h-0 flex flex-col">{children}</div>

        <div className="hidden lg:flex items-center gap-1.5 h-3 shrink-0" aria-hidden="true">
          <div className="h-full w-20 rounded-full bg-[#55ccff]" />
          <div className="h-full w-32 bg-[#ffcc66] rounded-sm" />
          <div className="h-full flex-1 bg-[#ff9900] rounded-r-full" />
        </div>
      </div>
    </div>
  );
}
