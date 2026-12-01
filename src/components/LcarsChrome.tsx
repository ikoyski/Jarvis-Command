import type { ReactNode } from 'react';
import type { AssistantActivityState } from './AcousticCore.tsx';

interface LcarsFrameProps {
  activeTabLabel: string;
  activityState: AssistantActivityState;
  mcpServerCount?: number;
  effectiveEngine?: string;
  children: ReactNode;
}

export function LcarsFrame({
  activeTabLabel,
  activityState,
  mcpServerCount = 0,
  effectiveEngine,
  children,
}: LcarsFrameProps) {
  const statusLabel =
    activityState === 'listening'
      ? 'VOICE CAPTURE'
      : activityState === 'thinking'
        ? 'TOOL EXEC'
        : activityState === 'speaking'
          ? 'COMMS OUT'
          : 'STANDBY';

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3 w-full max-w-[1440px] mx-auto px-3 sm:px-5 py-3">
      {/* Desktop authentic LCARS left swept elbow + modular telemetry rail */}
      <aside
        aria-label="LCARS telemetry frame"
        className="hidden lg:flex w-36 xl:w-44 shrink-0 flex-col gap-2 select-none"
      >
        {/* Top curved LCARS elbow */}
        <div className="h-24 rounded-tl-[2.5rem] bg-[#ff9900] text-black p-3 flex flex-col justify-end relative overflow-hidden">
          <div className="absolute right-0 bottom-0 w-10 h-10 bg-black rounded-tl-3xl" />
          <span className="lcars-label text-xs font-bold tracking-wider relative z-10">
            LCARS 48231
          </span>
        </div>

        <div className="bg-[#9999ff] text-black px-3 py-2.5 rounded-r-sm lcars-sweep-pill">
          <div className="lcars-label text-[10px] font-bold opacity-80">VIEWPORT</div>
          <div className="lcars-label text-sm font-bold truncate">{activeTabLabel}</div>
        </div>

        <div className="bg-[#ffcc66] text-black px-3 py-2.5 rounded-r-sm">
          <div className="lcars-label text-[10px] font-bold opacity-80">ACOUSTIC</div>
          <div className="lcars-label text-sm font-bold truncate">{statusLabel}</div>
        </div>

        <div className="bg-[#55ccff] text-black px-3 py-2.5 rounded-r-sm">
          <div className="lcars-label text-[10px] font-bold opacity-80">MCP LINKS</div>
          <div className="lcars-label text-sm font-bold tabular-nums">
            {mcpServerCount} ACTIVE
          </div>
        </div>

        <div className="flex-1 min-h-[24px] bg-[#ff9900] text-black px-3 py-3 flex flex-col justify-between rounded-bl-[2rem]">
          <div className="space-y-1">
            <div className="h-1.5 w-3/4 bg-black/35 rounded-full" />
            <div className="h-1.5 w-1/2 bg-black/35 rounded-full" />
          </div>
          <div className="lcars-label text-[11px] font-bold leading-tight truncate">
            {effectiveEngine ? effectiveEngine.split(' ')[0] : 'CORE READY'}
          </div>
        </div>
      </aside>

      {/* Main LCARS framed viewport */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-2">
        {/* Top segmented LCARS accent bar */}
        <div className="hidden sm:flex items-center gap-1.5 h-3 shrink-0" aria-hidden="true">
          <div className="h-full w-24 rounded-full bg-[#ff9900]" />
          <div className="h-full flex-1 bg-[#9999ff] rounded-sm lcars-sweep-pill" />
          <div className="h-full w-28 bg-[#ffcc66] rounded-sm" />
          <div className="h-full w-16 rounded-full bg-[#55ccff]" />
        </div>

        <div className="flex-1 min-h-0 flex flex-col">{children}</div>

        {/* Bottom segmented LCARS rail */}
        <div className="hidden lg:flex items-center gap-1.5 h-3 shrink-0" aria-hidden="true">
          <div className="h-full w-20 rounded-full bg-[#55ccff]" />
          <div className="h-full w-32 bg-[#ffcc66] rounded-sm" />
          <div className="h-full flex-1 bg-[#ff9900] rounded-r-full" />
        </div>
      </div>
    </div>
  );
}
