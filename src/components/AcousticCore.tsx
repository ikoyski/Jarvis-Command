import { Mic, MicOff, Volume2 } from 'lucide-react';
import { useEffect, useRef } from 'react';

export type AssistantActivityState = 'idle' | 'listening' | 'thinking' | 'speaking';

interface AcousticCoreProps {
  state: AssistantActivityState;
  audioLevel: number;
  voiceLabel: string;
  onToggleListening: () => void;
  onStopSpeaking: () => void;
}

export function AcousticCore({
  state,
  audioLevel,
  voiceLabel,
  onToggleListening,
  onStopSpeaking,
}: AcousticCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const levelRef = useRef(audioLevel);
  const stateRef = useRef(state);

  useEffect(() => {
    levelRef.current = audioLevel;
  }, [audioLevel]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;
    let smoothedLevel = 0;

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const size = 220;
      if (canvas.width !== size * dpr) {
        canvas.width = size * dpr;
        canvas.height = size * dpr;
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const targetLevel = levelRef.current;
      smoothedLevel += (targetLevel - smoothedLevel) * 0.22;
      const currentState = stateRef.current;

      phase += currentState === 'thinking' ? 0.07 : currentState === 'idle' ? 0.015 : 0.045;

      // Subtle outer telemetry ring
      ctx.beginPath();
      ctx.arc(cx, cy, 88, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Segmented orbital arc
      const arcColor =
        currentState === 'listening'
          ? 'rgba(56, 189, 248, 0.85)'
          : currentState === 'speaking'
            ? 'rgba(16, 185, 129, 0.85)'
            : currentState === 'thinking'
              ? 'rgba(245, 158, 11, 0.85)'
              : 'rgba(56, 189, 248, 0.35)';

      ctx.beginPath();
      ctx.arc(cx, cy, 78, phase, phase + Math.PI * 1.15);
      ctx.strokeStyle = arcColor;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, 78, phase + Math.PI * 1.35, phase + Math.PI * 1.85);
      ctx.strokeStyle = arcColor;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Harmonic radial bars reacting to real mic/TTS amplitude
      const barCount = 48;
      const baseRadius = 50;
      for (let i = 0; i < barCount; i++) {
        const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
        const wave = Math.sin(angle * 4 + phase * 2.2) * 0.5 + 0.5;
        const amp =
          currentState === 'idle'
            ? 3 + wave * 3
            : currentState === 'thinking'
              ? 6 + wave * 10
              : 5 + smoothedLevel * 28 * (0.45 + wave * 0.75);

        const x1 = cx + Math.cos(angle) * baseRadius;
        const y1 = cy + Math.sin(angle) * baseRadius;
        const x2 = cx + Math.cos(angle) * (baseRadius + amp);
        const y2 = cy + Math.sin(angle) * (baseRadius + amp);

        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = arcColor;
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const statusText =
    state === 'listening'
      ? 'Listening'
      : state === 'thinking'
        ? 'Executing Tools'
        : state === 'speaking'
          ? 'Speaking'
          : 'Standby';

  return (
    <div className="flex flex-col items-center justify-center py-4">
      <div className="relative flex items-center justify-center w-[220px] h-[220px]">
        <canvas
          ref={canvasRef}
          className="w-[220px] h-[220px] pointer-events-none"
          aria-hidden="true"
        />
        <button
          type="button"
          onClick={state === 'speaking' ? onStopSpeaking : onToggleListening}
          aria-label={
            state === 'listening'
              ? 'Stop listening'
              : state === 'speaking'
                ? 'Stop voice playback'
                : 'Start voice input'
          }
          className={`absolute w-20 h-20 rounded-full flex items-center justify-center border transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
            state === 'listening'
              ? 'bg-sky-500/20 border-sky-400 text-sky-200 scale-105'
              : state === 'speaking'
                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                : state === 'thinking'
                  ? 'bg-amber-500/15 border-amber-400/70 text-amber-200'
                  : 'bg-slate-900/90 border-slate-700 text-slate-200 hover:border-sky-400/70 hover:text-sky-200'
          }`}
        >
          {state === 'listening' ? (
            <MicOff className="w-7 h-7" />
          ) : state === 'speaking' ? (
            <Volume2 className="w-7 h-7" />
          ) : (
            <Mic className="w-7 h-7" />
          )}
        </button>
      </div>

      <div className="mt-1 flex items-center gap-2 text-xs text-slate-400">
        <span
          className={
            state === 'listening'
              ? 'text-sky-300 font-medium'
              : state === 'speaking'
                ? 'text-emerald-300 font-medium'
                : state === 'thinking'
                  ? 'text-amber-300 font-medium'
                  : 'text-slate-300 font-medium'
          }
        >
          {statusText}
        </span>
        <span aria-hidden="true">·</span>
        <span className="truncate max-w-[180px]">{voiceLabel}</span>
      </div>
    </div>
  );
}
