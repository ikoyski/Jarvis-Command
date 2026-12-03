import { Mic, MicOff, Volume2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { ThemeId } from '../config/themes.ts';

export type AssistantActivityState = 'idle' | 'listening' | 'thinking' | 'speaking';

interface AcousticCoreProps {
  state: AssistantActivityState;
  audioLevel: number;
  voiceLabel: string;
  theme?: ThemeId;
  continuousMode?: boolean;
  continuousActive?: boolean;
  speechDetected?: boolean;
  onToggleListening: () => void;
  onStopSpeaking: () => void;
}

export function AcousticCore({
  state,
  audioLevel,
  voiceLabel,
  theme,
  continuousMode = false,
  continuousActive = false,
  speechDetected = false,
  onToggleListening,
  onStopSpeaking,
}: AcousticCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const levelRef = useRef(audioLevel);
  const stateRef = useRef(state);
  const themeRef = useRef<ThemeId | undefined>(theme);
  const reducedMotionRef = useRef(false);
  const wakeRenderRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    levelRef.current = audioLevel;
  }, [audioLevel]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;
    let smoothedLevel = 0;
    let reducedMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    reducedMotionRef.current = reducedMotion;

    const mq =
      typeof window !== 'undefined' && window.matchMedia
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    const render = () => {
      rafId = 0;
      if (document.hidden) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const size = 220;
      if (canvas.width !== Math.floor(size * dpr)) {
        canvas.width = Math.floor(size * dpr);
        canvas.height = Math.floor(size * dpr);
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);

      const styles = getComputedStyle(document.documentElement);
      const accentColor = styles.getPropertyValue('--accent').trim() || '#38bdf8';
      const solidAccent = styles.getPropertyValue('--accent-solid').trim() || accentColor;
      const okColor = styles.getPropertyValue('--status-ok').trim() || '#34d399';
      const warnColor = styles.getPropertyValue('--status-warn').trim() || '#fbbf24';
      const ringMuted =
        styles.getPropertyValue('--ring-muted').trim() || 'rgba(148, 163, 184, 0.16)';

      const activeTheme =
        themeRef.current ||
        ((document.documentElement.dataset.theme as ThemeId | undefined) ?? 'dark');

      const cx = size / 2;
      const cy = size / 2;
      const targetLevel = levelRef.current;
      smoothedLevel += (targetLevel - smoothedLevel) * 0.22;
      const currentState = stateRef.current;

      if (!reducedMotion) {
        phase += currentState === 'thinking' ? 0.065 : currentState === 'idle' ? 0.016 : 0.045;
      }

      const primaryColor =
        currentState === 'speaking'
          ? okColor
          : currentState === 'thinking'
            ? warnColor
            : accentColor;

      if (activeTheme === 'matrix') {
        // Phosphor digital oscilloscope + perimeter hex ticks
        ctx.beginPath();
        ctx.arc(cx, cy, 92, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.24)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.save();
        ctx.globalAlpha = currentState === 'idle' ? 0.55 : 0.95;
        ctx.strokeStyle = primaryColor;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.arc(cx, cy, 84, phase, phase + Math.PI * 1.9);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        const barCount = 60;
        const baseRadius = 50;
        for (let i = 0; i < barCount; i++) {
          const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
          const wave = Math.sin(angle * 6 + phase * 3) * 0.5 + 0.5;
          const amp =
            currentState === 'idle'
              ? 3 + wave * 5
              : currentState === 'thinking'
                ? 7 + wave * 12
                : 6 + smoothedLevel * 30 * (0.4 + wave * 0.8);

          const x1 = cx + Math.cos(angle) * baseRadius;
          const y1 = cy + Math.sin(angle) * baseRadius;
          const x2 = cx + Math.cos(angle) * (baseRadius + amp);
          const y2 = cy + Math.sin(angle) * (baseRadius + amp);

          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.strokeStyle = i % 5 === 0 ? '#dcfce7' : primaryColor;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      } else if (activeTheme === 'startrek') {
        // LCARS amber & periwinkle swept sensor arcs
        ctx.lineCap = 'butt';
        ctx.beginPath();
        ctx.arc(cx, cy, 89, phase * 0.8, phase * 0.8 + Math.PI * 0.85);
        ctx.strokeStyle = '#ff9900';
        ctx.lineWidth = 6;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, 89, phase * 0.8 + Math.PI, phase * 0.8 + Math.PI * 1.78);
        ctx.strokeStyle = '#9999ff';
        ctx.lineWidth = 6;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, 78, -phase * 0.6, -phase * 0.6 + Math.PI * 0.55);
        ctx.strokeStyle = '#55ccff';
        ctx.lineWidth = 3;
        ctx.stroke();

        const barCount = 44;
        const baseRadius = 48;
        for (let i = 0; i < barCount; i++) {
          const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
          const wave = Math.sin(angle * 3 + phase * 2.4) * 0.5 + 0.5;
          const amp =
            currentState === 'idle'
              ? 4 + wave * 4
              : currentState === 'thinking'
                ? 7 + wave * 11
                : 5 + smoothedLevel * 26 * (0.45 + wave * 0.75);

          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(angle) * baseRadius, cy + Math.sin(angle) * baseRadius);
          ctx.lineTo(
            cx + Math.cos(angle) * (baseRadius + amp),
            cy + Math.sin(angle) * (baseRadius + amp)
          );
          ctx.strokeStyle = i % 2 === 0 ? '#ff9900' : '#9999ff';
          ctx.lineWidth = 3;
          ctx.stroke();
        }
      } else if (activeTheme === 'stark') {
        // Arc Reactor-inspired acoustic instrument; expansion uses actual analyser level.
        const reactorRgb = currentState === 'thinking'
          ? '251, 191, 36'
          : currentState === 'speaking'
            ? '52, 211, 153'
            : '34, 211, 238';
        const energy = Math.min(1, smoothedLevel);

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';

        const coreGlow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 48);
        coreGlow.addColorStop(0, 'rgba(224, 250, 255, ' + (0.24 + energy * 0.3).toFixed(3) + ')');
        coreGlow.addColorStop(0.38, 'rgba(' + reactorRgb + ', ' + (0.12 + energy * 0.22).toFixed(3) + ')');
        coreGlow.addColorStop(1, 'rgba(34, 211, 238, 0)');
        ctx.fillStyle = coreGlow;
        ctx.beginPath();
        ctx.arc(cx, cy, 48, 0, Math.PI * 2);
        ctx.fill();

        // Precision-machined outer housing and radial index marks.
        ctx.strokeStyle = 'rgba(103, 232, 249, 0.28)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, 96, 0, Math.PI * 2);
        ctx.stroke();
        for (let t = 0; t < 72; t++) {
          const angle = (t / 72) * Math.PI * 2 - Math.PI / 2;
          const major = t % 6 === 0;
          const r1 = major ? 87 : t % 2 === 0 ? 91 : 93;
          const r2 = major ? 99 : 96;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
          ctx.lineTo(cx + Math.cos(angle) * r2, cy + Math.sin(angle) * r2);
          ctx.strokeStyle = major ? 'rgba(165, 243, 252, 0.8)' : 'rgba(103, 232, 249, 0.24)';
          ctx.lineWidth = major ? 1.5 : 0.8;
          ctx.stroke();
        }

        // Three concentric segmented rings with independent, restrained motion.
        const ringSegments = [
          { radius: 82, start: phase * 0.34, span: Math.PI * 0.58, width: 2.5, alpha: 0.78 },
          { radius: 72, start: -phase * 0.52 + 1.2, span: Math.PI * 0.82, width: 1.7, alpha: 0.58 },
          { radius: 61, start: phase * 0.72 + 2.4, span: Math.PI * 0.42, width: 2.2, alpha: 0.9 },
        ];
        for (const ring of ringSegments) {
          ctx.beginPath();
          ctx.arc(cx, cy, ring.radius, ring.start, ring.start + ring.span);
          ctx.strokeStyle = 'rgba(' + reactorRgb + ', ' + ring.alpha + ')';
          ctx.lineWidth = ring.width;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(cx, cy, 54, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(165, 243, 252, 0.2)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Radial energy conduits expand with real microphone/playback analyser level.
        const conduitCount = 48;
        const baseRadius = 48;
        for (let i = 0; i < conduitCount; i++) {
          const angle = (i / conduitCount) * Math.PI * 2 - Math.PI / 2;
          const wave = Math.sin(angle * 5 + phase * 2.1) * 0.5 + 0.5;
          const idlePulse = 1.8 + wave * 1.8;
          const activePulse = currentState === 'thinking'
            ? 5 + wave * 8
            : 3.5 + energy * 25 * (0.35 + wave * 0.75);
          const amp = currentState === 'idle' ? idlePulse : activePulse;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(angle) * baseRadius, cy + Math.sin(angle) * baseRadius);
          ctx.lineTo(cx + Math.cos(angle) * (baseRadius + amp), cy + Math.sin(angle) * (baseRadius + amp));
          ctx.strokeStyle = i % 4 === 0
            ? 'rgba(224, 250, 255, 0.92)'
            : 'rgba(' + reactorRgb + ', ' + (currentState === 'idle' ? 0.55 : 0.88) + ')';
          ctx.lineWidth = i % 4 === 0 ? 2.2 : 1.35;
          ctx.stroke();
        }

        // Inner reactor aperture sits just outside the central voice control.
        ctx.beginPath();
        ctx.arc(cx, cy, 43, -Math.PI * 0.8, Math.PI * 0.8);
        ctx.strokeStyle = 'rgba(' + reactorRgb + ', ' + (0.36 + energy * 0.34).toFixed(3) + ')';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, 43, Math.PI * 0.2, Math.PI * 0.8);
        ctx.strokeStyle = 'rgba(224, 250, 255, 0.55)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.restore();
      } else if (activeTheme === 'terran') {
        // Dominion tactical radar sweep + crosshair rings
        ctx.strokeStyle = 'rgba(74, 222, 128, 0.25)';
        ctx.lineWidth = 1;
        for (const r of [64, 88]) {
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(cx - 94, cy);
        ctx.lineTo(cx + 94, cy);
        ctx.moveTo(cx, cy - 94);
        ctx.lineTo(cx, cy + 94);
        ctx.stroke();

        // Radar sweep wedge
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(phase * 1.15);
        const wedge = ctx.createLinearGradient(0, 0, 88, 0);
        wedge.addColorStop(0, 'rgba(74, 222, 128, 0.34)');
        wedge.addColorStop(1, 'rgba(74, 222, 128, 0.04)');
        ctx.fillStyle = wedge;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, 88, -0.45, 0.03);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        const barCount = 48;
        const baseRadius = 48;
        for (let i = 0; i < barCount; i++) {
          const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
          const wave = Math.sin(angle * 4 + phase * 2.5) * 0.5 + 0.5;
          const amp =
            currentState === 'idle'
              ? 3 + wave * 3.5
              : currentState === 'thinking'
                ? 6 + wave * 11
                : 5 + smoothedLevel * 28 * (0.4 + wave * 0.8);

          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(angle) * baseRadius, cy + Math.sin(angle) * baseRadius);
          ctx.lineTo(
            cx + Math.cos(angle) * (baseRadius + amp),
            cy + Math.sin(angle) * (baseRadius + amp)
          );
          ctx.strokeStyle = i % 3 === 0 ? '#eab308' : '#4ade80';
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }
      } else if (activeTheme === 'zerg') {
        // Bioluminescent organic hive membrane + pulsing spore satellites
        for (let ring = 0; ring < 2; ring++) {
          ctx.beginPath();
          const steps = 64;
          const baseR = ring === 0 ? 64 : 80;
          for (let i = 0; i <= steps; i++) {
            const angle = (i / steps) * Math.PI * 2;
            const lobe =
              Math.sin(angle * 5 + phase * (ring === 0 ? 2 : -1.5)) *
              (ring === 0 ? 4 + smoothedLevel * 18 : 3 + smoothedLevel * 12);
            const r = baseR + lobe;
            const x = cx + Math.cos(angle) * r;
            const y = cy + Math.sin(angle) * r;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
          ctx.strokeStyle = ring === 0 ? '#a3e635' : 'rgba(192, 132, 252, 0.72)';
          ctx.lineWidth = ring === 0 ? 2.2 : 1.5;
          ctx.stroke();
        }

        // Orbiting bioluminescent hive nodes
        for (let n = 0; n < 6; n++) {
          const a = (n / 6) * Math.PI * 2 + phase * 0.75;
          const r = 88 + Math.sin(phase * 2 + n) * 4;
          ctx.fillStyle = n % 2 === 0 ? '#a3e635' : '#c084fc';
          ctx.beginPath();
          ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (activeTheme === 'protoss') {
        // Khalai golden octagonal filigree + psionic cyan diamond warp reticle
        const drawPoly = (sides: number, radius: number, rot: number, color: string, lw: number) => {
          ctx.beginPath();
          for (let i = 0; i <= sides; i++) {
            const a = (i / sides) * Math.PI * 2 + rot;
            const x = cx + Math.cos(a) * radius;
            const y = cy + Math.sin(a) * radius;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = color;
          ctx.lineWidth = lw;
          ctx.stroke();
        };

        drawPoly(8, 88, phase * 0.4, 'rgba(250, 204, 21, 0.72)', 1.8);
        drawPoly(4, 78, -phase * 0.65, 'rgba(56, 189, 248, 0.68)', 1.6);

        const barCount = 48;
        const baseRadius = 49;
        for (let i = 0; i < barCount; i++) {
          const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
          const wave = Math.sin(angle * 4 + phase * 2.2) * 0.5 + 0.5;
          const amp =
            currentState === 'idle'
              ? 3.5 + wave * 3.5
              : currentState === 'thinking'
                ? 6 + wave * 10
                : 5 + smoothedLevel * 28 * (0.45 + wave * 0.75);

          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(angle) * baseRadius, cy + Math.sin(angle) * baseRadius);
          ctx.lineTo(
            cx + Math.cos(angle) * (baseRadius + amp),
            cy + Math.sin(angle) * (baseRadius + amp)
          );
          ctx.strokeStyle = i % 6 === 0 ? '#facc15' : primaryColor;
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          ctx.stroke();
        }
      } else {
        // Lightweight Dark/Light + elevated Dark v2 / Light v2
        const isV2 = activeTheme === 'dark-v2' || activeTheme === 'light-v2';

        ctx.beginPath();
        ctx.arc(cx, cy, 88, 0, Math.PI * 2);
        ctx.strokeStyle = ringMuted;
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.globalAlpha = currentState === 'idle' ? (isV2 ? 0.58 : 0.42) : 0.9;
        ctx.beginPath();
        ctx.arc(cx, cy, 78, phase, phase + Math.PI * 1.15);
        ctx.strokeStyle = primaryColor;
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, 78, phase + Math.PI * 1.35, phase + Math.PI * 1.85);
        ctx.strokeStyle = primaryColor;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        if (isV2) {
          ctx.beginPath();
          ctx.arc(cx, cy, 94, -phase * 0.75, -phase * 0.75 + Math.PI * 0.65);
          ctx.strokeStyle = solidAccent;
          ctx.lineWidth = 1.25;
          ctx.stroke();
        }

        const barCount = isV2 ? 56 : 48;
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

          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(angle) * baseRadius, cy + Math.sin(angle) * baseRadius);
          ctx.lineTo(
            cx + Math.cos(angle) * (baseRadius + amp),
            cy + Math.sin(angle) * (baseRadius + amp)
          );
          ctx.strokeStyle = primaryColor;
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          ctx.stroke();
        }
      }

      ctx.globalAlpha = 1;
      ctx.restore();

      // Under reduced motion, keep audio-reactive updates only while listening or speaking.
      // Idle and thinking states render once instead of continuously consuming animation frames.
      if (
        !reducedMotion ||
        currentState === 'listening' ||
        currentState === 'speaking'
      ) {
        rafId = requestAnimationFrame(render);
      }
    };

    const scheduleRender = () => {
      if (rafId !== 0 || document.hidden) return;
      rafId = requestAnimationFrame(render);
    };

    const handleMotionChange = () => {
      if (mq) {
        reducedMotion = mq.matches;
        reducedMotionRef.current = reducedMotion;
      }
      scheduleRender();
    };
    mq?.addEventListener('change', handleMotionChange);

    const handleVisibilityChange = () => {
      if (!document.hidden) scheduleRender();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    wakeRenderRef.current = scheduleRender;
    scheduleRender();

    return () => {
      cancelAnimationFrame(rafId);
      mq?.removeEventListener('change', handleMotionChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (wakeRenderRef.current === scheduleRender) {
        wakeRenderRef.current = null;
      }
    };
  }, []);

  // Audio-level changes wake the renderer only when motion is allowed or audio is active.
  useEffect(() => {
    if (
      !reducedMotionRef.current ||
      state === 'listening' ||
      state === 'speaking' ||
      state === 'thinking'
    ) {
      wakeRenderRef.current?.();
    }
  }, [state, audioLevel]);

  // A theme switch must repaint the acoustic core even when the reduced-motion loop is idle.
  useEffect(() => {
    wakeRenderRef.current?.();
  }, [theme]);

  const statusText =
    state === 'listening'
      ? continuousActive
        ? speechDetected
          ? 'Open Convo · Capturing'
          : 'Open Convo · Listening'
        : 'Listening'
      : state === 'thinking'
        ? 'Executing Tools'
        : state === 'speaking'
          ? continuousActive
            ? 'Speaking · Tap ring to interrupt'
            : 'Speaking'
          : continuousMode
            ? 'Standby · Open Convo Ready'
            : 'Standby';

  return (
    <div className={`flex flex-col items-center justify-center py-4 ${theme === 'stark' ? 'stark-acoustic-chamber' : ''}`}>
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
              ? continuousActive
                ? 'End open conversation'
                : 'Stop listening'
              : state === 'speaking'
                ? continuousActive
                  ? 'Interrupt and speak'
                  : 'Stop voice playback'
                : continuousMode
                  ? 'Start open voice conversation'
                  : 'Start voice input'
          }
          className={`absolute w-20 h-20 rounded-full flex items-center justify-center border transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 ${theme === 'stark' ? 'stark-reactor-trigger' : ''} ${
            state === 'listening'
              ? 'ui-accent-soft scale-105'
              : state === 'speaking'
                ? 'ui-control ui-status-ok border-current'
                : state === 'thinking'
                  ? 'ui-control ui-status-warn border-current'
                  : 'ui-control ui-text-primary hover:ui-accent-border'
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

      <div className="mt-1 flex items-center gap-2 text-xs ui-text-muted">
        <span
          className={
            state === 'listening'
              ? 'ui-accent-text font-medium'
              : state === 'speaking'
                ? 'ui-status-ok font-medium'
                : state === 'thinking'
                  ? 'ui-status-warn font-medium'
                  : 'ui-text-secondary font-medium'
          }
        >
          {statusText}
        </span>
        <span aria-hidden="true">·</span>
        <span className="truncate max-w-[200px]">{voiceLabel}</span>
      </div>
    </div>
  );
}
