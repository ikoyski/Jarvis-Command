import { useEffect, useRef, useState } from 'react';
import { isAnimatedTheme, type ThemeId } from '../config/themes.ts';
import type { AssistantActivityState } from './AcousticCore.tsx';

interface ThemeBackdropProps {
  theme: ThemeId;
  activityState: AssistantActivityState;
}

const MATRIX_GLYPHS =
  'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789ABCDEF';

interface MatrixColumn {
  y: number;
  speed: number;
  headChar: string;
}

interface FloatingParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  hue: 'primary' | 'secondary';
}

interface LcarsPulse {
  x: number;
  y: number;
  len: number;
  speed: number;
  color: string;
  vertical: boolean;
}

interface ClusterLeaf {
  baseAngle: number;
  baseDist: number;
  angleAmp: number;
  distAmp: number;
  phase: number;
  speed: number;
  radius: number;
  ringed: boolean;
  crossHubOffset?: number;
}

interface ClusterHub {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  leaves: ClusterLeaf[];
}

const STARK_FIGURE_SRC = '/assets/aistudio/image_251475b6.png';
const TERRAN_FIGURE_SRC = '/assets/aistudio/image_722653ed.png';
const ZERG_FIGURE_SRC = '/assets/aistudio/image_5063e947.png';
const PROTOSS_FIGURE_SRC = '/assets/aistudio/image_2b4b0b44.png';

type FigurePalette = 'stark' | 'terran' | 'zerg' | 'protoss';
const cachedFigures: Partial<Record<FigurePalette, HTMLCanvasElement>> = {};
const figurePromises: Partial<Record<FigurePalette, Promise<HTMLCanvasElement | null>>> = {};

function getRightFigureRect(
  fig: HTMLCanvasElement,
  width: number,
  height: number,
  maxWidthRatioDesktop: number
) {
  const aspect = fig.width / fig.height;
  const maxDrawW = width < 640 ? width * 0.82 : width * maxWidthRatioDesktop;
  const targetH = Math.min(height - 56, maxDrawW / aspect, Math.max(380, height * 0.9));
  const drawH = Math.max(240, targetH);
  const drawW = drawH * aspect;
  const insetRight = width >= 1560 ? Math.min(28, (width - 1440) * 0.14) : 0;
  const drawX = Math.max(0, width - drawW - insetRight);
  const drawY = Math.max(56, height - drawH);
  return { drawX, drawY, drawW, drawH };
}

function loadHologramFigure(palette: FigurePalette): Promise<HTMLCanvasElement | null> {
  if (cachedFigures[palette]) return Promise.resolve(cachedFigures[palette]!);
  if (figurePromises[palette]) return figurePromises[palette]!;
  if (typeof window === 'undefined') return Promise.resolve(null);

  const srcMap: Record<FigurePalette, string> = {
    stark: STARK_FIGURE_SRC,
    terran: TERRAN_FIGURE_SRC,
    zerg: ZERG_FIGURE_SRC,
    protoss: PROTOSS_FIGURE_SRC,
  };
  const cropBottomMap: Record<FigurePalette, number> = {
    stark: 0.06,
    terran: 0.045,
    zerg: 0.065,
    protoss: 0.04,
  };
  const extraSeedsMap: Record<FigurePalette, Array<[number, number]>> = {
    stark: [],
    terran: [
      [0.5, 0.78],
      [0.5, 0.84],
      [0.27, 0.32],
    ],
    zerg: [
      [0.22, 0.3],
      [0.78, 0.3],
      [0.46, 0.8],
    ],
    protoss: [[0.48, 0.76]],
  };

  const src = srcMap[palette];
  const cropBottomRatio = cropBottomMap[palette];
  const extraSeeds = extraSeedsMap[palette];

  const promise = new Promise<HTMLCanvasElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const rawH = img.naturalHeight || img.height;
        const h = Math.max(1, rawH - Math.round(rawH * cropBottomRatio));
        const offscreen = document.createElement('canvas');
        offscreen.width = w;
        offscreen.height = h;
        const octx = offscreen.getContext('2d');
        if (!octx) {
          resolve(null);
          return;
        }
        octx.drawImage(img, 0, 0, w, h, 0, 0, w, h);
        const imgData = octx.getImageData(0, 0, w, h);
        const px = imgData.data;
        const total = w * h;
        const isBg = new Uint8Array(total);
        const queue = new Int32Array(total);
        let head = 0;
        let tail = 0;

        const metricsAt = (idx: number) => {
          const p = idx * 4;
          const r = px[p];
          const g = px[p + 1];
          const b = px[p + 2];
          const lum = (r + g + b) / 3;
          const sat = Math.max(r, g, b) - Math.min(r, g, b);
          return { lum, sat };
        };

        const tryEnqueue = (x: number, y: number, threshold: number, maxSat = 30) => {
          if (x < 0 || x >= w || y < 0 || y >= h) return;
          const idx = y * w + x;
          if (isBg[idx]) return;
          const { lum, sat } = metricsAt(idx);
          const groundShadowZone =
            (palette === 'zerg' && y > h * 0.7) || (palette === 'protoss' && y > h * 0.82);
          const effectiveThreshold = groundShadowZone && sat <= 16 ? Math.min(threshold, 185) : threshold;
          if (lum >= effectiveThreshold && sat <= maxSat) {
            isBg[idx] = 1;
            queue[tail++] = idx;
          }
        };

        const borderThreshold = palette === 'zerg' ? 222 : 232;
        const fillThreshold = palette === 'zerg' ? 216 : 224;
        const maxSat = palette === 'zerg' || palette === 'protoss' ? 20 : 28;

        for (let x = 0; x < w; x++) {
          tryEnqueue(x, 0, borderThreshold, maxSat);
          tryEnqueue(x, h - 1, borderThreshold, maxSat);
        }
        for (let y = 0; y < h; y++) {
          tryEnqueue(0, y, borderThreshold, maxSat);
          tryEnqueue(w - 1, y, borderThreshold, maxSat);
        }
        for (const [sx, sy] of extraSeeds) {
          tryEnqueue(Math.round(w * sx), Math.round(h * sy), 240, 18);
        }

        while (head < tail) {
          const idx = queue[head++];
          const x = idx % w;
          const y = (idx - x) / w;
          tryEnqueue(x - 1, y, fillThreshold, maxSat);
          tryEnqueue(x + 1, y, fillThreshold, maxSat);
          tryEnqueue(x, y - 1, fillThreshold, maxSat);
          tryEnqueue(x, y + 1, fillThreshold, maxSat);
        }

        const bottomFadeStart = palette === 'stark' ? 0.82 : 0.85;
        const bottomFadeSpan = 1 - bottomFadeStart;

        for (let y = 0; y < h; y++) {
          const bottomFade =
            y > h * bottomFadeStart
              ? Math.max(0, 1 - (y - h * bottomFadeStart) / (h * bottomFadeSpan))
              : 1;
          for (let x = 0; x < w; x++) {
            const idx = y * w + x;
            const p = idx * 4;
            if (isBg[idx]) {
              px[p + 3] = 0;
              continue;
            }

            const nearBg =
              (x > 0 && isBg[idx - 1]) ||
              (x < w - 1 && isBg[idx + 1]) ||
              (y > 0 && isBg[idx - w]) ||
              (y < h - 1 && isBg[idx + w]);

            const r = px[p];
            const g = px[p + 1];
            const b = px[p + 2];
            const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
            const sat = Math.max(r, g, b) - Math.min(r, g, b);
            if (nearBg && lum > 0.78 && sat < 24) {
              px[p + 3] = 0;
              continue;
            }

            const leftFade = x < w * 0.06 ? Math.max(0.25, x / (w * 0.06)) : 1;
            const edgeAlpha = nearBg ? 0.54 : 0.92;

            if (palette === 'stark') {
              const boosted = Math.pow(lum, 0.76);
              if (lum > 0.91) {
                px[p] = 224;
                px[p + 1] = 250;
                px[p + 2] = 255;
                px[p + 3] = Math.round(245 * bottomFade * leftFade);
              } else {
                px[p] = Math.round(12 + boosted * 98);
                px[p + 1] = Math.round(48 + boosted * 188);
                px[p + 2] = Math.round(80 + boosted * 175);
                px[p + 3] = Math.round(255 * edgeAlpha * bottomFade * leftFade);
              }
            } else if (palette === 'terran') {
              const boosted = Math.pow(lum, 0.82);
              px[p] = Math.round(14 + boosted * 106);
              px[p + 1] = Math.round(46 + boosted * 194);
              px[p + 2] = Math.round(28 + boosted * 134);
              px[p + 3] = Math.round(255 * edgeAlpha * bottomFade * leftFade);
            } else if (palette === 'zerg') {
              // Preserve natural purple chitin and vibrant lime-green bioluminescence
              px[p] = Math.min(255, Math.round(r * 1.06 + 8));
              px[p + 1] = Math.min(255, Math.round(g * 1.08 + 4));
              px[p + 2] = Math.min(255, Math.round(b * 1.1 + 12));
              px[p + 3] = Math.round(255 * (nearBg ? 0.58 : 0.94) * bottomFade * leftFade);
            } else {
              // Protoss: preserve glowing psionic blue gems/blades, tint armor warm Khalai gold-silver
              if (b - r > 18) {
                px[p] = Math.min(255, Math.round(r * 0.85 + 28));
                px[p + 1] = Math.min(255, Math.round(g * 1.05 + 32));
                px[p + 2] = Math.min(255, Math.round(b * 1.12 + 45));
                px[p + 3] = Math.round(255 * 0.96 * bottomFade * leftFade);
              } else {
                const boosted = Math.pow(lum, 0.82);
                px[p] = Math.round(22 + boosted * 208);
                px[p + 1] = Math.round(24 + boosted * 178);
                px[p + 2] = Math.round(20 + boosted * 116);
                px[p + 3] = Math.round(255 * edgeAlpha * bottomFade * leftFade);
              }
            }
          }
        }

        octx.putImageData(imgData, 0, 0);
        cachedFigures[palette] = offscreen;
        resolve(offscreen);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });

  figurePromises[palette] = promise;
  return promise;
}

export function ThemeBackdrop({ theme, activityState }: ThemeBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<AssistantActivityState>(activityState);
  const [reducedMotion, setReducedMotion] = useState(false);

  const animated = isAnimatedTheme(theme);

  useEffect(() => {
    stateRef.current = activityState;
  }, [activityState]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!animated) return;
    const isHeroTheme =
      theme === 'stark' || theme === 'terran' || theme === 'zerg' || theme === 'protoss';
    if (reducedMotion && !isHeroTheme) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let disposed = false;
    let starkFigure: HTMLCanvasElement | null = cachedFigures.stark ?? null;
    let terranFigure: HTMLCanvasElement | null = cachedFigures.terran ?? null;
    let zergFigure: HTMLCanvasElement | null = cachedFigures.zerg ?? null;
    let protossFigure: HTMLCanvasElement | null = cachedFigures.protoss ?? null;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let rafId = 0;
    let lastFrameTime = 0;
    let phase = 0;

    // Theme-specific state initialized once per theme activation
    let matrixFontSize = 15;
    let matrixColumns: MatrixColumn[] = [];
    let particles: FloatingParticle[] = [];
    let lcarsPulses: LcarsPulse[] = [];
    let hubs: ClusterHub[] = [];

    const initScene = () => {
      width = Math.max(320, window.innerWidth);
      height = Math.max(320, window.innerHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      if (theme === 'matrix') {
        matrixFontSize = width < 640 ? 14 : 15;
        const colCount = Math.max(12, Math.floor(width / matrixFontSize));
        matrixColumns = Array.from({ length: colCount }, () => ({
          y: Math.random() * (height / matrixFontSize),
          speed: 0.45 + Math.random() * 0.75,
          headChar: MATRIX_GLYPHS[Math.floor(Math.random() * MATRIX_GLYPHS.length)],
        }));
      } else if (theme === 'startrek') {
        const colors = ['#ff9900', '#9999ff', '#ffcc66', '#55ccff'];
        lcarsPulses = Array.from({ length: 14 }, (_, idx) => {
          const vertical = idx % 3 === 0;
          return {
            x: Math.random() * width,
            y: Math.random() * height,
            len: 48 + Math.random() * 110,
            speed: (vertical ? 0.9 : 1.35) + Math.random() * 1.1,
            color: colors[idx % colors.length],
            vertical,
          };
        });
      } else if (theme === 'dark-v2' || theme === 'light-v2') {
        const hubCount = width < 768 ? 6 : 11;
        const cols = width < 768 ? 3 : 4;
        const rows = Math.ceil(hubCount / cols);
        hubs = Array.from({ length: hubCount }, (_, idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const cellW = width / cols;
          const cellH = height / rows;
          const x = (col + 0.2 + Math.random() * 0.6) * cellW;
          const y = (row + 0.2 + Math.random() * 0.6) * cellH;
          const leafCount = 7 + Math.floor(Math.random() * 8);

          const leaves: ClusterLeaf[] = Array.from({ length: leafCount }, (__, li) => ({
            baseAngle: (li / leafCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.45,
            baseDist: 28 + Math.random() * (width < 768 ? 78 : 115),
            angleAmp: 0.05 + Math.random() * 0.09,
            distAmp: 4 + Math.random() * 10,
            phase: Math.random() * Math.PI * 2,
            speed: 0.012 + Math.random() * 0.016,
            radius: 1.9 + Math.random() * 2.1,
            ringed: li % 4 === 0,
            crossHubOffset: li === 0 ? 1 : li === 2 ? 2 : undefined,
          }));

          return {
            x,
            y,
            vx: (Math.random() - 0.5) * 0.34,
            vy: (Math.random() - 0.5) * 0.32,
            radius: 4.5 + Math.random() * 2.2,
            leaves,
          };
        });
      } else {
        const count = theme === 'zerg' ? 36 : theme === 'protoss' ? 34 : 28;
        particles = Array.from({ length: count }, (_, i) => ({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * (theme === 'protoss' || theme === 'zerg' ? 0.28 : 0.38),
          vy:
            theme === 'zerg' || theme === 'protoss'
              ? -(0.22 + Math.random() * 0.48)
              : (Math.random() - 0.5) * 0.35,
          size: theme === 'zerg' ? 2 + Math.random() * 4.5 : 1.6 + Math.random() * 2.4,
          phase: (i * 0.7) % (Math.PI * 2),
          hue: i % 3 === 0 ? 'secondary' : 'primary',
        }));
      }
    };

    initScene();

    const frameIntervalMs = theme === 'matrix' ? 30 : 33; // ~33fps cap to protect laptop battery

    const drawMatrix = (energyBoost: number) => {
      // Soft trail fade creates classic illuminated Matrix columns
      ctx.fillStyle = 'rgba(2, 8, 4, 0.085)';
      ctx.fillRect(0, 0, width, height);

      ctx.font = `600 ${matrixFontSize}px "JetBrains Mono", monospace`;
      ctx.textBaseline = 'top';

      for (let i = 0; i < matrixColumns.length; i++) {
        const col = matrixColumns[i];
        const x = i * matrixFontSize;
        const yPx = Math.floor(col.y) * matrixFontSize;

        // Draw previous step in bright phosphor emerald so heads pop cleanly
        ctx.fillStyle = energyBoost > 1.1 ? '#4ade80' : '#22c55e';
        ctx.fillText(col.headChar, x, yPx - matrixFontSize);

        // New bright white-emerald leading glyph
        const nextGlyph = MATRIX_GLYPHS[Math.floor(Math.random() * MATRIX_GLYPHS.length)];
        col.headChar = nextGlyph;
        ctx.fillStyle = '#dcfce7';
        ctx.fillText(nextGlyph, x, yPx);

        col.y += col.speed * energyBoost;
        if (yPx > height && Math.random() > 0.965) {
          col.y = -Math.random() * 8;
          col.speed = 0.45 + Math.random() * 0.78;
        }
      }
    };

    const drawClusterNetwork = (isLight: boolean, energyBoost: number) => {
      ctx.clearRect(0, 0, width, height);

      // Subtle atmospheric wash behind the hub-and-spoke network
      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.28,
        20,
        width * 0.5,
        height * 0.42,
        Math.max(width, height) * 0.7
      );
      if (isLight) {
        grad.addColorStop(0, `rgba(14, 165, 233, ${0.055 * energyBoost})`);
        grad.addColorStop(1, 'rgba(238, 244, 251, 0)');
      } else {
        grad.addColorStop(0, `rgba(56, 189, 248, ${0.075 * energyBoost})`);
        grad.addColorStop(1, 'rgba(6, 10, 18, 0)');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      const pad = 42;
      for (const hub of hubs) {
        hub.x += hub.vx * energyBoost;
        hub.y += hub.vy * energyBoost;
        if (hub.x < pad || hub.x > width - pad) {
          hub.vx *= -1;
          hub.x = Math.max(pad, Math.min(width - pad, hub.x));
        }
        if (hub.y < pad || hub.y > height - pad) {
          hub.vy *= -1;
          hub.y = Math.max(pad, Math.min(height - pad, hub.y));
        }
      }

      const spokeColor = isLight ? 'rgba(71, 85, 105, 0.20)' : 'rgba(56, 189, 248, 0.22)';
      const bridgeColor = isLight ? 'rgba(51, 65, 85, 0.22)' : 'rgba(125, 211, 252, 0.24)';
      const leafFill = isLight ? 'rgba(71, 85, 105, 0.48)' : 'rgba(125, 211, 252, 0.56)';
      const leafRing = isLight ? 'rgba(51, 65, 85, 0.34)' : 'rgba(56, 189, 248, 0.42)';
      const hubFill = isLight ? 'rgba(100, 116, 139, 0.42)' : 'rgba(186, 230, 253, 0.48)';
      const hubRing = isLight ? 'rgba(30, 41, 59, 0.46)' : 'rgba(56, 189, 248, 0.65)';
      const hubOuterRing = isLight ? 'rgba(100, 116, 139, 0.30)' : 'rgba(125, 211, 252, 0.34)';

      // 1. Draw inter-hub straight structural bridges between nearby hubs
      const maxBridgeDistSq = (width < 768 ? 290 : 410) ** 2;
      ctx.lineWidth = 1;
      for (let i = 0; i < hubs.length; i++) {
        for (let j = i + 1; j < hubs.length; j++) {
          const a = hubs[i];
          const b = hubs[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < maxBridgeDistSq) {
            ctx.strokeStyle = bridgeColor;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }

      // 2. Draw moving satellite leaf nodes and straight spoke lines attached to each moving hub
      for (let hIdx = 0; hIdx < hubs.length; hIdx++) {
        const hub = hubs[hIdx];
        for (const leaf of hub.leaves) {
          leaf.phase += leaf.speed * energyBoost;
          const angle = leaf.baseAngle + Math.sin(leaf.phase) * leaf.angleAmp;
          const dist = leaf.baseDist + Math.cos(leaf.phase * 1.25) * leaf.distAmp;
          const lx = hub.x + Math.cos(angle) * dist;
          const ly = hub.y + Math.sin(angle) * dist;

          // Straight spoke from moving hub center to moving satellite dot
          ctx.strokeStyle = spokeColor;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(hub.x, hub.y);
          ctx.lineTo(lx, ly);
          ctx.stroke();

          // Optional delicate cross-filament to an adjacent hub
          if (leaf.crossHubOffset !== undefined && hubs.length > 2) {
            const otherHub = hubs[(hIdx + leaf.crossHubOffset) % hubs.length];
            const odx = otherHub.x - lx;
            const ody = otherHub.y - ly;
            if (odx * odx + ody * ody < maxBridgeDistSq * 0.9) {
              ctx.strokeStyle = spokeColor;
              ctx.beginPath();
              ctx.moveTo(lx, ly);
              ctx.lineTo(otherHub.x, otherHub.y);
              ctx.stroke();
            }
          }

          // Satellite sphere
          ctx.fillStyle = leafFill;
          ctx.beginPath();
          ctx.arc(lx, ly, leaf.radius, 0, Math.PI * 2);
          ctx.fill();

          if (leaf.ringed) {
            ctx.strokeStyle = leafRing;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(lx, ly, leaf.radius + 2.1, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }

      // 3. Draw major double-ringed hub spheres on top
      for (const hub of hubs) {
        ctx.fillStyle = hubFill;
        ctx.beginPath();
        ctx.arc(hub.x, hub.y, hub.radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = hubRing;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(hub.x, hub.y, hub.radius + 2.2, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = hubOuterRing;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.arc(hub.x, hub.y, hub.radius + 4.4, 0, Math.PI * 2);
        ctx.stroke();
      }
    };

    const drawDarkV2 = (energyBoost: number) => drawClusterNetwork(false, energyBoost);

    const drawLightV2 = (energyBoost: number) => drawClusterNetwork(true, energyBoost);

    const drawStarTrek = (energyBoost: number) => {
      ctx.clearRect(0, 0, width, height);

      // Clean pitch-black LCARS coordinate hairlines
      ctx.strokeStyle = 'rgba(153, 153, 255, 0.08)';
      ctx.lineWidth = 1;
      const step = 96;
      for (let x = step; x < width; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      for (let y = step; y < height; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      // Sweeping flat geometric telemetry pulses
      for (const pulse of lcarsPulses) {
        ctx.save();
        ctx.globalAlpha = 0.24;
        ctx.fillStyle = pulse.color;
        if (pulse.vertical) {
          pulse.y += pulse.speed * energyBoost;
          if (pulse.y > height + pulse.len) pulse.y = -pulse.len;
          ctx.fillRect(pulse.x, pulse.y, 3, pulse.len);
        } else {
          pulse.x += pulse.speed * energyBoost;
          if (pulse.x > width + pulse.len) pulse.x = -pulse.len;
          ctx.fillRect(pulse.x, pulse.y, pulse.len, 3);
        }
        ctx.restore();
      }
    };

    const drawStarkHud = (energyBoost: number) => {
      ctx.clearRect(0, 0, width, height);
      const cx = width * 0.5;
      const cy = height * 0.5;
      const maxR = Math.min(width, height) * 0.46;

      // Iron Man holographic silhouette anchored persistently on the right side of the screen
      if (starkFigure) {
        const { drawX, drawY, drawW, drawH } = getRightFigureRect(starkFigure, width, height, 0.42);

        const pulse = reducedMotion ? 1 : 0.88 + Math.sin(phase * 1.8) * 0.12;
        const isThinking = stateRef.current === 'thinking';
        const auraRgb = isThinking ? '245, 158, 11' : '34, 211, 238';

        const arcX = drawX + drawW * 0.59;
        const arcY = drawY + drawH * 0.565;
        const arcGlow = ctx.createRadialGradient(arcX, arcY, 2, arcX, arcY, drawW * 0.24);
        arcGlow.addColorStop(0, `rgba(224, 250, 255, ${(0.34 * pulse).toFixed(3)})`);
        arcGlow.addColorStop(0.45, `rgba(${auraRgb}, ${(0.16 * pulse).toFixed(3)})`);
        arcGlow.addColorStop(1, 'rgba(3, 7, 13, 0)');
        ctx.fillStyle = arcGlow;
        ctx.fillRect(drawX, drawY, drawW, drawH);

        const palmX = drawX + drawW * 0.125;
        const palmY = drawY + drawH * 0.38;
        const palmGlow = ctx.createRadialGradient(palmX, palmY, 2, palmX, palmY, drawW * 0.18);
        palmGlow.addColorStop(0, `rgba(224, 250, 255, ${(0.28 * pulse).toFixed(3)})`);
        palmGlow.addColorStop(0.5, `rgba(${auraRgb}, ${(0.12 * pulse).toFixed(3)})`);
        palmGlow.addColorStop(1, 'rgba(3, 7, 13, 0)');
        ctx.fillStyle = palmGlow;
        ctx.fillRect(drawX, drawY, drawW, drawH);

        ctx.save();
        ctx.globalAlpha = energyBoost > 1.1 ? 0.58 : 0.48;
        ctx.drawImage(starkFigure, drawX, drawY, drawW, drawH);
        ctx.restore();
      }

      // Calm single-hue cyan radial coordinate rings & axes
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.075)';
      ctx.lineWidth = 1;
      for (const ratio of [0.42, 0.68, 0.96]) {
        ctx.beginPath();
        ctx.arc(cx, cy, maxR * ratio, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(cx - maxR, cy);
      ctx.lineTo(cx + maxR, cy);
      ctx.moveTo(cx, cy - maxR);
      ctx.lineTo(cx, cy + maxR);
      ctx.stroke();

      // Slow counter-rotating cyan targeting arcs (amber appears strictly when active/thinking)
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.2)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR * 0.82, phase * 0.7, phase * 0.7 + Math.PI * 0.45);
      ctx.stroke();

      ctx.strokeStyle =
        stateRef.current === 'thinking'
          ? 'rgba(245, 158, 11, 0.28)'
          : 'rgba(34, 211, 238, 0.14)';
      ctx.beginPath();
      ctx.arc(cx, cy, maxR * 0.56, -phase * 0.9, -phase * 0.9 + Math.PI * 0.35);
      ctx.stroke();

      // Quiet cyan telemetry dust
      ctx.fillStyle = 'rgba(34, 211, 238, 0.34)';
      for (const p of particles) {
        p.x = (p.x + p.vx * energyBoost + width) % width;
        p.y = (p.y + p.vy * energyBoost + height) % height;
        ctx.fillRect(p.x, p.y, 1.5, 1.5);
      }
    };

    const drawTerran = (energyBoost: number) => {
      ctx.clearRect(0, 0, width, height);

      // Dominion tactical grid
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.065)';
      ctx.lineWidth = 1;
      const cell = 72;
      for (let x = 0; x < width; x += cell) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      for (let y = 0; y < height; y += cell) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      // Rotating radar sweep anchored at lower-left command quadrant
      const cx = width * 0.25;
      const cy = height * 0.54;
      const r = Math.max(width, height) * 0.55;
      const sweepAngle = phase * 0.9 * energyBoost;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(sweepAngle);
      const beam = ctx.createLinearGradient(0, 0, r, 0);
      beam.addColorStop(0, 'rgba(74, 222, 128, 0.14)');
      beam.addColorStop(1, 'rgba(74, 222, 128, 0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r, -0.22, 0.02);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Terran Marine tactical hologram anchored persistently on the right side of the screen
      if (terranFigure) {
        const { drawX, drawY, drawW, drawH } = getRightFigureRect(terranFigure, width, height, 0.38);

        const pulse = reducedMotion ? 1 : 0.88 + Math.sin(phase * 1.6) * 0.12;
        const auraRgb = stateRef.current === 'thinking' ? '234, 179, 8' : '74, 222, 128';
        const chestX = drawX + drawW * 0.52;
        const chestY = drawY + drawH * 0.34;
        const chestGlow = ctx.createRadialGradient(chestX, chestY, 4, chestX, chestY, drawW * 0.42);
        chestGlow.addColorStop(0, `rgba(${auraRgb}, ${(0.2 * pulse).toFixed(3)})`);
        chestGlow.addColorStop(0.55, `rgba(74, 222, 128, ${(0.08 * pulse).toFixed(3)})`);
        chestGlow.addColorStop(1, 'rgba(8, 13, 16, 0)');
        ctx.fillStyle = chestGlow;
        ctx.fillRect(drawX, drawY, drawW, drawH);

        ctx.save();
        ctx.globalAlpha = energyBoost > 1.1 ? 0.58 : 0.48;
        ctx.drawImage(terranFigure, drawX, drawY, drawW, drawH);
        ctx.restore();
      }

      // Subtle tactical blips
      for (const p of particles) {
        p.phase += 0.04 * energyBoost;
        const pulse = Math.max(0.1, Math.sin(p.phase) * 0.55);
        ctx.fillStyle =
          p.hue === 'secondary'
            ? `rgba(234, 179, 8, ${pulse.toFixed(2)})`
            : `rgba(74, 222, 128, ${pulse.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const drawZerg = (energyBoost: number) => {
      ctx.clearRect(0, 0, width, height);

      // Subtle organic hive glow biased toward the right-side Zerg Queen
      const glow = ctx.createRadialGradient(
        width * 0.78,
        height * 0.5,
        20,
        width * 0.78,
        height * 0.5,
        Math.max(width, height) * 0.65
      );
      glow.addColorStop(0, 'rgba(192, 132, 252, 0.09)');
      glow.addColorStop(1, 'rgba(11, 5, 16, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);

      if (zergFigure) {
        const { drawX, drawY, drawW, drawH } = getRightFigureRect(zergFigure, width, height, 0.46);

        const pulse = reducedMotion ? 1 : 0.88 + Math.sin(phase * 1.5) * 0.12;
        const bioX = drawX + drawW * 0.62;
        const bioY = drawY + drawH * 0.5;
        const bioGlow = ctx.createRadialGradient(bioX, bioY, 4, bioX, bioY, drawW * 0.34);
        bioGlow.addColorStop(
          0,
          stateRef.current === 'thinking'
            ? `rgba(163, 230, 53, ${(0.24 * pulse).toFixed(3)})`
            : `rgba(163, 230, 53, ${(0.15 * pulse).toFixed(3)})`
        );
        bioGlow.addColorStop(0.55, `rgba(192, 132, 252, ${(0.1 * pulse).toFixed(3)})`);
        bioGlow.addColorStop(1, 'rgba(11, 5, 16, 0)');
        ctx.fillStyle = bioGlow;
        ctx.fillRect(drawX, drawY, drawW, drawH);

        ctx.save();
        ctx.globalAlpha = energyBoost > 1.1 ? 0.58 : 0.48;
        ctx.drawImage(zergFigure, drawX, drawY, drawW, drawH);
        ctx.restore();
      }

      // Rising bioluminescent spores
      for (const p of particles) {
        p.phase += 0.03 * energyBoost;
        p.x = (p.x + Math.sin(p.phase) * 0.32 + width) % width;
        p.y += p.vy * energyBoost;
        if (p.y < -12) p.y = height + 12;

        const alpha = 0.22 + (Math.sin(p.phase * 1.5) * 0.5 + 0.5) * 0.42;
        ctx.fillStyle =
          p.hue === 'secondary'
            ? `rgba(163, 230, 53, ${alpha.toFixed(2)})`
            : `rgba(192, 132, 252, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const drawProtoss = (energyBoost: number) => {
      ctx.clearRect(0, 0, width, height);

      // Faint Khalai golden diagonal lattice
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.055)';
      ctx.lineWidth = 1;
      const step = 120;
      for (let x = -height; x < width + height; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + height * 0.5, height);
        ctx.stroke();
      }

      if (protossFigure) {
        const { drawX, drawY, drawW, drawH } = getRightFigureRect(protossFigure, width, height, 0.42);

        const pulse = reducedMotion ? 1 : 0.88 + Math.sin(phase * 1.7) * 0.12;
        const coreX = drawX + drawW * 0.49;
        const coreY = drawY + drawH * 0.35;
        const coreGlow = ctx.createRadialGradient(coreX, coreY, 4, coreX, coreY, drawW * 0.38);
        coreGlow.addColorStop(0, `rgba(186, 230, 253, ${(0.24 * pulse).toFixed(3)})`);
        coreGlow.addColorStop(
          0.5,
          stateRef.current === 'thinking'
            ? `rgba(250, 204, 21, ${(0.14 * pulse).toFixed(3)})`
            : `rgba(56, 189, 248, ${(0.12 * pulse).toFixed(3)})`
        );
        coreGlow.addColorStop(1, 'rgba(6, 10, 22, 0)');
        ctx.fillStyle = coreGlow;
        ctx.fillRect(drawX, drawY, drawW, drawH);

        ctx.save();
        ctx.globalAlpha = energyBoost > 1.1 ? 0.58 : 0.48;
        ctx.drawImage(protossFigure, drawX, drawY, drawW, drawH);
        ctx.restore();
      }

      // Rising psionic diamond motes
      for (const p of particles) {
        p.phase += 0.035 * energyBoost;
        p.y += p.vy * energyBoost;
        p.x = (p.x + Math.cos(p.phase) * 0.18 + width) % width;
        if (p.y < -10) p.y = height + 10;

        const alpha = 0.25 + (Math.sin(p.phase) * 0.5 + 0.5) * 0.45;
        ctx.fillStyle =
          p.hue === 'secondary'
            ? `rgba(250, 204, 21, ${alpha.toFixed(2)})`
            : `rgba(56, 189, 248, ${alpha.toFixed(2)})`;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(Math.PI / 4);
        const s = p.size * 1.5;
        ctx.fillRect(-s / 2, -s / 2, s, s);
        ctx.restore();
      }
    };

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (document.hidden) return;
      if (now - lastFrameTime < frameIntervalMs) return;
      lastFrameTime = now;

      const s = stateRef.current;
      const energyBoost = s === 'listening' || s === 'speaking' ? 1.35 : s === 'thinking' ? 1.2 : 1;
      phase += 0.015 * energyBoost;

      if (theme === 'matrix') drawMatrix(energyBoost);
      else if (theme === 'dark-v2') drawDarkV2(energyBoost);
      else if (theme === 'light-v2') drawLightV2(energyBoost);
      else if (theme === 'startrek') drawStarTrek(energyBoost);
      else if (theme === 'stark') drawStarkHud(energyBoost);
      else if (theme === 'terran') drawTerran(energyBoost);
      else if (theme === 'zerg') drawZerg(energyBoost);
      else if (theme === 'protoss') drawProtoss(energyBoost);
    };

    const drawStaticHeroFrame = () => {
      if (theme === 'stark') drawStarkHud(1);
      else if (theme === 'terran') drawTerran(1);
      else if (theme === 'zerg') drawZerg(1);
      else if (theme === 'protoss') drawProtoss(1);
    };

    if (theme === 'stark' && !starkFigure) {
      void loadHologramFigure('stark').then((fig) => {
        if (!disposed && fig) {
          starkFigure = fig;
          if (reducedMotion) drawStaticHeroFrame();
        }
      });
    } else if (theme === 'terran' && !terranFigure) {
      void loadHologramFigure('terran').then((fig) => {
        if (!disposed && fig) {
          terranFigure = fig;
          if (reducedMotion) drawStaticHeroFrame();
        }
      });
    } else if (theme === 'zerg' && !zergFigure) {
      void loadHologramFigure('zerg').then((fig) => {
        if (!disposed && fig) {
          zergFigure = fig;
          if (reducedMotion) drawStaticHeroFrame();
        }
      });
    } else if (theme === 'protoss' && !protossFigure) {
      void loadHologramFigure('protoss').then((fig) => {
        if (!disposed && fig) {
          protossFigure = fig;
          if (reducedMotion) drawStaticHeroFrame();
        }
      });
    }

    const handleVisibility = () => {
      if (!document.hidden) {
        lastFrameTime = 0;
      }
    };

    const handleResize = () => {
      initScene();
      if (reducedMotion) drawStaticHeroFrame();
    };

    window.addEventListener('resize', handleResize);
    if (reducedMotion) {
      drawStaticHeroFrame();
      return () => {
        disposed = true;
        window.removeEventListener('resize', handleResize);
      };
    }

    document.addEventListener('visibilitychange', handleVisibility);
    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [animated, reducedMotion, theme]);

  if (!animated) {
    return null;
  }

  const showCanvas =
    !reducedMotion ||
    theme === 'stark' ||
    theme === 'terran' ||
    theme === 'zerg' ||
    theme === 'protoss';

  return (
    <div
      className="fixed inset-0 pointer-events-none z-0 overflow-hidden"
      aria-hidden="true"
    >
      {showCanvas && <canvas ref={canvasRef} className="w-full h-full block" />}
      {theme === 'matrix' && !reducedMotion && (
        <div className="matrix-scanlines absolute inset-0 pointer-events-none" />
      )}
    </div>
  );
}
