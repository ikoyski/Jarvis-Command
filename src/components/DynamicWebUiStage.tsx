import {
  Activity,
  Code2,
  Compass,
  ExternalLink,
  FileText,
  Globe,
  Home,
  Lock,
  Minus,
  Plus,
  Power,
  RefreshCw,
  Thermometer,
  Unlock,
  Youtube,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useState } from 'react';
import type { HomeEntity, MapMarker, WebUiPayload } from '../types/assistant.ts';

interface DynamicWebUiStageProps {
  webUi: WebUiPayload | null;
  homeEntities: HomeEntity[];
  onControlHomeEntity: (
    entityId: string,
    action: 'turn_on' | 'turn_off' | 'toggle' | 'set_temperature' | 'lock' | 'unlock',
    extras?: { brightness?: number; targetTemperature?: number }
  ) => Promise<void>;
  onActivateScene: (scene: string) => Promise<void>;
  onSendPrompt: (prompt: string) => void;
}

export function DynamicWebUiStage({
  webUi,
  homeEntities,
  onControlHomeEntity,
  onActivateScene,
  onSendPrompt,
}: DynamicWebUiStageProps) {
  const [mapZoom, setMapZoom] = useState(1);
  const [selectedMarker, setSelectedMarker] = useState<MapMarker | null>(null);
  const [selectedFileIndex, setSelectedFileIndex] = useState(0);
  const [embedNonce, setEmbedNonce] = useState(0);

  if (!webUi) {
    return (
      <div className="h-full flex flex-col justify-between p-6 bg-[#0F1521] border border-slate-800/80 rounded-xl">
        <div>
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
            <div>
              <h2 className="text-lg font-semibold text-slate-100">Dynamic WebUI Canvas</h2>
              <p className="text-sm text-slate-400 mt-0.5">
                When you ask for a dashboard, map, code review, or briefing, the assistant renders an interactive view here.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
            <button
              type="button"
              onClick={() =>
                onSendPrompt(
                  'Check Home Assistant devices and display the smart home dashboard.'
                )
              }
              className="text-left p-4 rounded-lg border border-slate-800 bg-slate-900/60 hover:border-sky-500/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <div className="flex items-center gap-2.5 text-slate-100 font-medium text-sm">
                <Home className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Open Home Assistant Dashboard</span>
              </div>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                Inspect live lights, HVAC climate, locks, and power draw via the Home Assistant MCP server.
              </p>
            </button>

            <button
              type="button"
              onClick={() =>
                onSendPrompt(
                  'Plot a tactical map from San Francisco to Tokyo and check weather conditions at both hubs.'
                )
              }
              className="text-left p-4 rounded-lg border border-slate-800 bg-slate-900/60 hover:border-sky-500/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <div className="flex items-center gap-2.5 text-slate-100 font-medium text-sm">
                <Compass className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Launch Spatial Route Map</span>
              </div>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                Compute waypoint distances and pull live Open-Meteo weather telemetry on an interactive map.
              </p>
            </button>

            <button
              type="button"
              onClick={() =>
                onSendPrompt(
                  'Run system runtime diagnostics and display an analytics dashboard.'
                )
              }
              className="text-left p-4 rounded-lg border border-slate-800 bg-slate-900/60 hover:border-sky-500/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <div className="flex items-center gap-2.5 text-slate-100 font-medium text-sm">
                <Activity className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Inspect Host Telemetry Dashboard</span>
              </div>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                Query real host CPU, memory, and MCP execution metrics and chart them with tabular precision.
              </p>
            </button>

            <button
              type="button"
              onClick={() =>
                onSendPrompt(
                  'List files in this project, inspect package.json, and open a code workspace view.'
                )
              }
              className="text-left p-4 rounded-lg border border-slate-800 bg-slate-900/60 hover:border-sky-500/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <div className="flex items-center gap-2.5 text-slate-100 font-medium text-sm">
                <Code2 className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Inspect Project Codebase</span>
              </div>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                Read repository files through the Workspace MCP server and preview them side-by-side.
              </p>
            </button>

            <button
              type="button"
              onClick={() =>
                onSendPrompt(
                  'Find and open a YouTube video about building smart home dashboards with Home Assistant.'
                )
              }
              className="text-left p-4 rounded-lg border border-slate-800 bg-slate-900/60 hover:border-sky-500/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <div className="flex items-center gap-2.5 text-slate-100 font-medium text-sm">
                <Youtube className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Play YouTube Video in WebUI</span>
              </div>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                Search YouTube via MCP and embed playable video or live webpages directly in the stage.
              </p>
            </button>

            <button
              type="button"
              onClick={() =>
                onSendPrompt(
                  'Open https://en.wikipedia.org/wiki/Model_Context_Protocol in the WebUI browser.'
                )
              }
              className="text-left p-4 rounded-lg border border-slate-800 bg-slate-900/60 hover:border-sky-500/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <div className="flex items-center gap-2.5 text-slate-100 font-medium text-sm">
                <Globe className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Open Live Webpage</span>
              </div>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                Inspect public URLs and load documentation, dashboards, or reference pages inline.
              </p>
            </button>
          </div>
        </div>

        <div className="mt-6 pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400">
          <span>
            Active Home Entities: <strong className="text-slate-200 tabular-nums">{homeEntities.length}</strong>
          </span>
          <span>Use voice or type commands on the left to summon any custom view.</span>
        </div>
      </div>
    );
  }

  if (webUi.kind === 'home_dashboard') {
    const liveEntities = homeEntities.length > 0 ? homeEntities : webUi.entities;
    const totalWatts = liveEntities.reduce((sum, e) => sum + (e.attributes.powerWatts || 0), 0);

    return (
      <div className="h-full flex flex-col bg-[#0F1521] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">{webUi.title}</h2>
            <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
              <span>{webUi.subtitle || 'Home Assistant MCP Control'}</span>
              <span aria-hidden="true">·</span>
              <span>{webUi.connectionMode === 'live-ha' ? 'Live HA Bridge' : 'Local MCP State'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-sky-300">{totalWatts} W total draw</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {webUi.scenes.map((scene) => (
              <button
                key={scene}
                type="button"
                onClick={() => onActivateScene(scene)}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-500/60 hover:text-sky-200 transition-colors whitespace-nowrap shrink-0"
              >
                {scene}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {liveEntities.map((entity) => {
              const isOn = entity.state === 'on' || entity.state === 'heat' || entity.state === 'playing';
              const isLocked = entity.state === 'locked';
              return (
                <div
                  key={entity.entityId}
                  className="p-4 rounded-lg border border-slate-800 bg-slate-900/50 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-100 truncate">{entity.name}</div>
                      <div className="text-xs text-slate-400 mt-0.5 flex items-center gap-1.5">
                        <span>{entity.room}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{entity.entityId}</span>
                      </div>
                    </div>

                    {entity.domain === 'lock' ? (
                      <button
                        type="button"
                        onClick={() =>
                          onControlHomeEntity(entity.entityId, isLocked ? 'unlock' : 'lock')
                        }
                        className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 ${
                          isLocked
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                            : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                        }`}
                      >
                        {isLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                        <span>{isLocked ? 'Locked' : 'Unlocked'}</span>
                      </button>
                    ) : entity.domain === 'climate' ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          aria-label="Decrease target temperature"
                          onClick={() =>
                            onControlHomeEntity(entity.entityId, 'set_temperature', {
                              targetTemperature: Number(
                                ((entity.attributes.targetTemperature ?? 21) - 0.5).toFixed(1)
                              ),
                            })
                          }
                          className="p-1.5 rounded-md border border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-500/60"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-mono tabular-nums text-sm font-medium text-sky-300 px-1.5">
                          {(entity.attributes.targetTemperature ?? 21).toFixed(1)}°C
                        </span>
                        <button
                          type="button"
                          aria-label="Increase target temperature"
                          onClick={() =>
                            onControlHomeEntity(entity.entityId, 'set_temperature', {
                              targetTemperature: Number(
                                ((entity.attributes.targetTemperature ?? 21) + 0.5).toFixed(1)
                              ),
                            })
                          }
                          className="p-1.5 rounded-md border border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-500/60"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onControlHomeEntity(entity.entityId, 'toggle')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 ${
                          isOn
                            ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                            : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>{isOn ? 'On' : 'Off'}</span>
                      </button>
                    )}
                  </div>

                  {entity.domain === 'light' && (
                    <div className="flex items-center gap-3 pt-1">
                      <span className="text-xs text-slate-400 w-20 shrink-0">Brightness</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={entity.attributes.brightness ?? 0}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          onControlHomeEntity(
                            entity.entityId,
                            val === 0 ? 'turn_off' : 'turn_on',
                            { brightness: val }
                          );
                        }}
                        className="w-full accent-sky-400 cursor-pointer"
                      />
                      <span className="text-xs font-mono tabular-nums text-slate-300 w-10 text-right">
                        {entity.attributes.brightness ?? 0}%
                      </span>
                    </div>
                  )}

                  {entity.domain === 'climate' && (
                    <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
                      <span className="flex items-center gap-1.5">
                        <Thermometer className="w-3.5 h-3.5 text-sky-400" />
                        <span>Ambient: {entity.attributes.temperature ?? 20.5}°C</span>
                      </span>
                      <span className="font-mono tabular-nums">Mode: {entity.state}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-xs text-slate-500 border-t border-slate-800/80 pt-2">
                    <span>State: {entity.state}</span>
                    <span className="font-mono tabular-nums">
                      {entity.attributes.powerWatts ?? 0} W
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  if (webUi.kind === 'tactical_map') {
    const projectPoint = (lat: number, lng: number) => {
      const x = ((lng + 180) / 360) * 800;
      const y = ((90 - lat) / 180) * 400;
      return { x, y };
    };

    const activeMarker = selectedMarker || webUi.markers[0] || null;

    return (
      <div className="h-full flex flex-col bg-[#0F1521] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">{webUi.title}</h2>
            <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
              <span>{webUi.subtitle}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {webUi.centerLat.toFixed(2)}, {webUi.centerLng.toFixed(2)}
              </span>
              {webUi.weatherSummary && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-sky-300">{webUi.weatherSummary}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Zoom out map"
              onClick={() => setMapZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
              className="p-2 rounded-md border border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-500/60"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="text-xs font-mono tabular-nums text-slate-300 px-2">
              {mapZoom.toFixed(2)}x
            </span>
            <button
              type="button"
              aria-label="Zoom in map"
              onClick={() => setMapZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
              className="p-2 rounded-md border border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-500/60"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 flex flex-col p-6 gap-4 overflow-y-auto">
          <div className="relative w-full h-[320px] rounded-lg border border-slate-800 bg-[#080C14] overflow-hidden">
            <svg
              viewBox="0 0 800 400"
              className="w-full h-full transition-transform duration-200"
              style={{ transform: `scale(${mapZoom})`, transformOrigin: 'center center' }}
            >
              {/* Graticule grid */}
              {Array.from({ length: 12 }).map((_, i) => {
                const x = ((i + 1) / 13) * 800;
                return (
                  <line
                    key={`lon-${i}`}
                    x1={x}
                    y1={0}
                    x2={x}
                    y2={400}
                    stroke="rgba(148, 163, 184, 0.1)"
                    strokeWidth={0.75}
                  />
                );
              })}
              {Array.from({ length: 5 }).map((_, i) => {
                const y = ((i + 1) / 6) * 400;
                return (
                  <line
                    key={`lat-${i}`}
                    x1={0}
                    y1={y}
                    x2={800}
                    y2={y}
                    stroke="rgba(148, 163, 184, 0.1)"
                    strokeWidth={0.75}
                  />
                );
              })}

              {/* Equator & Prime Meridian */}
              <line x1={0} y1={200} x2={800} y2={200} stroke="rgba(56, 189, 248, 0.18)" strokeWidth={1} />
              <line x1={400} y1={0} x2={400} y2={400} stroke="rgba(56, 189, 248, 0.18)" strokeWidth={1} />

              {/* Simplified continental landmass silhouettes */}
              <path
                d="M110,85 L220,75 L255,120 L215,175 L175,180 L145,145 Z M215,195 L275,215 L265,305 L225,340 L205,270 Z M375,70 L455,65 L475,115 L415,135 L370,120 Z M380,145 L465,150 L485,235 L445,305 L405,295 L385,215 Z M475,75 L645,70 L690,140 L635,205 L535,195 L485,145 Z M620,245 L695,250 L705,310 L635,315 Z"
                fill="rgba(30, 41, 59, 0.72)"
                stroke="rgba(100, 116, 139, 0.35)"
                strokeWidth={1}
              />

              {/* Routes */}
              {webUi.routes.map((route) => {
                const from = webUi.markers.find((m) => m.id === route.fromId);
                const to = webUi.markers.find((m) => m.id === route.toId);
                if (!from || !to) return null;
                const p1 = projectPoint(from.lat, from.lng);
                const p2 = projectPoint(to.lat, to.lng);
                const mx = (p1.x + p2.x) / 2;
                const my = Math.min(p1.y, p2.y) - 35;
                return (
                  <path
                    key={route.id}
                    d={`M ${p1.x} ${p1.y} Q ${mx} ${my} ${p2.x} ${p2.y}`}
                    fill="none"
                    stroke="#38BDF8"
                    strokeWidth={1.75}
                    strokeDasharray="5 4"
                  />
                );
              })}

              {/* Markers */}
              {webUi.markers.map((marker) => {
                const pt = projectPoint(marker.lat, marker.lng);
                const color =
                  marker.status === 'alert'
                    ? '#EF4444'
                    : marker.status === 'warning'
                      ? '#F59E0B'
                      : '#38BDF8';
                const isSelected = activeMarker?.id === marker.id;
                return (
                  <g
                    key={marker.id}
                    onClick={() => setSelectedMarker(marker)}
                    className="cursor-pointer"
                  >
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isSelected ? 12 : 8}
                      fill="none"
                      stroke={color}
                      strokeOpacity={0.45}
                      strokeWidth={1.2}
                    />
                    <circle cx={pt.x} cy={pt.y} r={4} fill={color} />
                    <text
                      x={pt.x + 8}
                      y={pt.y + 4}
                      fill="#E2E8F0"
                      fontSize="11"
                      fontFamily="Plus Jakarta Sans, sans-serif"
                    >
                      {marker.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeMarker && (
              <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/50">
                <div className="text-xs text-slate-400">
                  {activeMarker.category} · {activeMarker.status.toUpperCase()}
                </div>
                <div className="text-sm font-semibold text-slate-100 mt-1">
                  {activeMarker.label}
                </div>
                <div className="text-xs font-mono tabular-nums text-sky-300 mt-1">
                  {activeMarker.lat.toFixed(4)}°, {activeMarker.lng.toFixed(4)}°
                </div>
                <p className="text-xs text-slate-300 mt-2 leading-relaxed">
                  {activeMarker.details}
                </p>
              </div>
            )}

            <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/50">
              <div className="text-xs font-medium text-slate-300 mb-2">
                Route & Waypoint Vectors
              </div>
              {webUi.routes.length === 0 ? (
                <div className="text-xs text-slate-400">
                  {webUi.markers.length} waypoint(s) plotted on coordinate grid.
                </div>
              ) : (
                <div className="space-y-2">
                  {webUi.routes.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between text-xs border-b border-slate-800/80 pb-1.5 last:border-none"
                    >
                      <span className="text-slate-200">{r.label}</span>
                      <span className="font-mono tabular-nums text-sky-300">
                        {r.distanceKm.toLocaleString()} km · ~{r.etaMinutes} min
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (webUi.kind === 'analytics_dashboard') {
    const maxVal = Math.max(1, ...webUi.series.map((p) => p.value));

    return (
      <div className="h-full flex flex-col bg-[#0F1521] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800/80">
          <h2 className="text-lg font-semibold text-slate-100">{webUi.title}</h2>
          <p className="text-xs text-slate-400 mt-0.5">{webUi.subtitle}</p>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {webUi.kpis.map((kpi, idx) => (
              <div
                key={`${kpi.label}-${idx}`}
                className="p-4 rounded-lg border border-slate-800 bg-slate-900/50"
              >
                <div className="text-xs text-slate-400 truncate">{kpi.label}</div>
                <div className="text-xl font-semibold text-slate-100 font-mono tabular-nums mt-1">
                  {kpi.value}
                </div>
                {kpi.delta && (
                  <div
                    className={`text-xs font-mono tabular-nums mt-1 ${
                      kpi.tone === 'alert'
                        ? 'text-red-400'
                        : kpi.tone === 'warning'
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                    }`}
                  >
                    {kpi.delta}
                  </div>
                )}
              </div>
            ))}
          </div>

          {webUi.series.length > 0 && (
            <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/50">
              <div className="text-xs font-medium text-slate-300 mb-3">{webUi.seriesLabel}</div>
              <div className="h-44 flex items-end gap-2 pt-4">
                {webUi.series.map((point, idx) => {
                  const pct = Math.max(6, Math.round((point.value / maxVal) * 100));
                  return (
                    <div key={`${point.label}-${idx}`} className="flex-1 flex flex-col items-center gap-1.5">
                      <span className="text-[11px] font-mono tabular-nums text-slate-300">
                        {point.value}
                      </span>
                      <div className="w-full h-28 flex items-end bg-slate-950/60 rounded-sm overflow-hidden">
                        <div
                          className="w-full bg-sky-500/80 transition-all duration-200"
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <span className="text-[11px] text-slate-400 truncate max-w-full">
                        {point.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {webUi.tableHeaders.length > 0 && (
            <div className="rounded-lg border border-slate-800 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-900/90 text-slate-300 border-b border-slate-800">
                  <tr>
                    {webUi.tableHeaders.map((h, i) => (
                      <th key={`${h}-${i}`} className="px-4 py-2.5 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {webUi.tableRows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-slate-900/40">
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className="px-4 py-2.5 text-slate-200 font-mono tabular-nums"
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (webUi.kind === 'code_workspace') {
    const activeFile = webUi.files[selectedFileIndex] || webUi.files[0];

    return (
      <div className="h-full flex flex-col bg-[#0F1521] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">{webUi.title}</h2>
            <p className="text-xs text-slate-400 mt-0.5">{webUi.subtitle}</p>
          </div>
          {webUi.files.length > 0 && (
            <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-lg border border-slate-800">
              {webUi.files.map((f, idx) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelectedFileIndex(idx)}
                  className={`px-3 py-1 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    idx === selectedFileIndex
                      ? 'bg-slate-800 text-sky-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {f.path}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {activeFile && (
            <div className="rounded-lg border border-slate-800 bg-[#080C14] overflow-hidden">
              <div className="px-4 py-2 border-b border-slate-800 text-xs font-mono text-slate-400 flex justify-between">
                <span>{activeFile.path}</span>
                <span>{activeFile.language}</span>
              </div>
              <pre className="p-4 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed">
                <code>{activeFile.content}</code>
              </pre>
            </div>
          )}

          {webUi.terminalOutput && (
            <div className="rounded-lg border border-slate-800 bg-[#080C14] overflow-hidden">
              <div className="px-4 py-2 border-b border-slate-800 text-xs font-mono text-slate-400">
                {webUi.commandRan || 'Tool Output'}
              </div>
              <pre className="p-4 text-xs font-mono text-emerald-300 overflow-x-auto leading-relaxed">
                <code>{webUi.terminalOutput}</code>
              </pre>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (webUi.kind === 'web_embed') {
    const isSafeUrl = /^https?:\/\//i.test(webUi.url);
    const safeHref = isSafeUrl ? webUi.url : '#';
    const isYoutube =
      webUi.embedMode === 'youtube' &&
      Boolean(webUi.youtubeVideoId && /^[a-zA-Z0-9_-]{11}$/.test(webUi.youtubeVideoId));

    const embedSrc = isYoutube
      ? `https://www.youtube-nocookie.com/embed/${webUi.youtubeVideoId}?autoplay=${
          webUi.autoplay === false ? '0' : '1'
        }&rel=0`
      : safeHref;

    return (
      <div className="h-full flex flex-col bg-[#0F1521] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {isYoutube ? (
                <Youtube className="w-4 h-4 text-red-400 shrink-0" />
              ) : (
                <Globe className="w-4 h-4 text-sky-400 shrink-0" />
              )}
              <h2 className="text-lg font-semibold text-slate-100 truncate">{webUi.title}</h2>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5 truncate">
              <span>{webUi.subtitle || (isYoutube ? 'YouTube Player' : 'Embedded Web View')}</span>
              {webUi.channel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{webUi.channel}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              aria-label="Reload view"
              onClick={() => setEmbedNonce((n) => n + 1)}
              className="p-2 rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:border-sky-500/60"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            {isSafeUrl && (
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-500/60 flex items-center gap-1.5 whitespace-nowrap"
              >
                <span>{isYoutube ? 'Watch on YouTube' : 'Open in Tab'}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>

        <div className="px-6 py-2 bg-[#0B101A] border-b border-slate-800/80 text-xs font-mono text-slate-400 truncate">
          {safeHref}
        </div>

        <div className="flex-1 bg-[#080C14] flex flex-col">
          {!isSafeUrl ? (
            <div className="p-6 text-xs text-red-300">
              Blocked invalid or non-HTTP URL.
            </div>
          ) : isYoutube ? (
            <div className="flex-1 flex items-center justify-center p-4">
              <div className="w-full aspect-video max-h-full rounded-lg overflow-hidden border border-slate-800 bg-black">
                <iframe
                  key={`${embedSrc}-${embedNonce}`}
                  src={embedSrc}
                  title={webUi.title}
                  className="w-full h-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                />
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col">
              <iframe
                key={`${embedSrc}-${embedNonce}`}
                src={embedSrc}
                title={webUi.title}
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                className="w-full flex-1 min-h-[420px] bg-white"
              />
              <div className="px-4 py-2 border-t border-slate-800 text-[11px] text-slate-400 flex items-center justify-between gap-2">
                <span>
                  Note: Some websites restrict inline iframe embedding via X-Frame-Options. Use Open in Tab if blank.
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-[#0F1521] border border-slate-800/80 rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-800/80 flex items-center gap-3">
        <FileText className="w-5 h-5 text-sky-400 shrink-0" />
        <div>
          <h2 className="text-lg font-semibold text-slate-100">{webUi.title}</h2>
          <p className="text-xs text-slate-400 mt-0.5">{webUi.subtitle}</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        <p className="text-sm text-slate-200 leading-relaxed">{webUi.summary}</p>

        <div className="space-y-4">
          {webUi.sections.map((sec, idx) => (
            <div key={idx} className="p-4 rounded-lg border border-slate-800 bg-slate-900/50">
              <h3 className="text-sm font-semibold text-slate-100">{sec.heading}</h3>
              <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">{sec.body}</p>
              {sec.items && sec.items.length > 0 && (
                <ul className="mt-2.5 space-y-1 text-xs text-slate-300 list-disc list-inside">
                  {sec.items.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>

        {webUi.actions.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800/80">
            {webUi.actions.map((act, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onSendPrompt(act.prompt)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20 transition-colors"
              >
                {act.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
