import {
  Activity,
  AlertTriangle,
  Camera,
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
import { useEffect, useState } from 'react';
import type { HomeEntity, MapMarker, WebUiPayload } from '../types/assistant.ts';
import { CctvViewer } from './CctvViewer.tsx';

interface SmartPlugPowerOffConfirmation {
  confirmationId: string;
  confirmationCode: string;
  entityId: string;
  entityName: string;
  warning: string;
}

interface DynamicWebUiStageProps {
  webUi: WebUiPayload | null;
  homeEntities: HomeEntity[];
  onControlHomeEntity: (
    entityId: string,
    action: 'turn_on' | 'turn_off' | 'toggle' | 'set_temperature' | 'lock' | 'unlock',
    extras?: { brightness?: number; targetTemperature?: number }
  ) => Promise<unknown>;
  onConfirmHomeEntityControl: (confirmationId: string, confirmationCode: string) => Promise<unknown>;
  onActivateScene: (scene: string) => Promise<void>;
  onSendPrompt: (prompt: string) => void;
  isVisible: boolean;
  onCloseCctvViewer: () => void;
}

export function DynamicWebUiStage({
  webUi,
  homeEntities,
  onControlHomeEntity,
  onConfirmHomeEntityControl,
  onActivateScene,
  onSendPrompt,
  isVisible,
  onCloseCctvViewer,
}: DynamicWebUiStageProps) {
  const [mapZoom, setMapZoom] = useState(1);
  const [selectedMarker, setSelectedMarker] = useState<MapMarker | null>(null);
  const [selectedFileIndex, setSelectedFileIndex] = useState(0);
  const [embedNonce, setEmbedNonce] = useState(0);
  const [pendingSmartPlugConfirmation, setPendingSmartPlugConfirmation] = useState<SmartPlugPowerOffConfirmation | null>(null);
  const [isConfirmingSmartPlug, setIsConfirmingSmartPlug] = useState(false);
  const [smartPlugConfirmationError, setSmartPlugConfirmationError] = useState<string | null>(null);

  useEffect(() => {
    setMapZoom(1);
    setSelectedMarker(null);
    setSelectedFileIndex(0);
    setEmbedNonce(0);
  }, [webUi]);

  const requestHomeEntityControl = async (
    entity: HomeEntity,
    action: 'turn_on' | 'turn_off' | 'toggle' | 'set_temperature' | 'lock' | 'unlock',
    extras?: { brightness?: number; targetTemperature?: number }
  ) => {
    setSmartPlugConfirmationError(null);
    try {
      const result = await onControlHomeEntity(entity.entityId, action, extras);
      if (result && typeof result === 'object' && 'confirmationRequired' in result
        && (result as { confirmationRequired?: unknown }).confirmationRequired === true) {
        const challenge = result as {
          confirmationId?: unknown;
          confirmationCode?: unknown;
          entityId?: unknown;
          entityName?: unknown;
          warning?: unknown;
        };
        if (typeof challenge.confirmationId === 'string'
          && typeof challenge.confirmationCode === 'string'
          && typeof challenge.entityId === 'string'
          && typeof challenge.entityName === 'string'
          && typeof challenge.warning === 'string') {
          setPendingSmartPlugConfirmation({
            confirmationId: challenge.confirmationId,
            confirmationCode: challenge.confirmationCode,
            entityId: challenge.entityId,
            entityName: challenge.entityName,
            warning: challenge.warning,
          });
        } else {
          setSmartPlugConfirmationError('Home Assistant returned an incomplete power-off confirmation request.');
        }
      }
    } catch (error) {
      setSmartPlugConfirmationError(error instanceof Error ? error.message : 'Home Assistant control failed.');
    }
  };

  const confirmSmartPlugPowerOff = async () => {
    if (!pendingSmartPlugConfirmation || isConfirmingSmartPlug) return;
    setIsConfirmingSmartPlug(true);
    setSmartPlugConfirmationError(null);
    try {
      await onConfirmHomeEntityControl(
        pendingSmartPlugConfirmation.confirmationId,
        pendingSmartPlugConfirmation.confirmationCode
      );
      setPendingSmartPlugConfirmation(null);
    } catch (error) {
      setSmartPlugConfirmationError(error instanceof Error ? error.message : 'Smart plug confirmation failed.');
    } finally {
      setIsConfirmingSmartPlug(false);
    }
  };


  if (!webUi) {
    return (
      <div className="h-full min-h-0 flex flex-col justify-between p-6 ui-surface border rounded-xl overflow-y-auto">
        <div>
          <div className="flex items-center justify-between gap-4 pb-4 border-b ui-border">
            <div>
              <h2 className="text-lg font-semibold ui-text-primary">Dynamic WebUI Canvas</h2>
              <p className="text-sm ui-text-muted mt-0.5">
                When you ask for a dashboard, map, code review, YouTube video, or webpage, the assistant renders an interactive view here.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
            <button
              type="button"
              onClick={() =>
                onSendPrompt(
                  'Open the Jarvis CCTV Viewer and display all available cameras discovered by Home Assistant.'
                )
              }
              className="text-left p-4 rounded-lg border ui-subsurface hover:ui-accent-border transition-colors focus-visible:outline-none focus-visible:ring-2"
            >
              <div className="flex items-center gap-2.5 ui-text-primary font-medium text-sm">
                <Camera className="w-4 h-4 ui-accent-text shrink-0" />
                <span>Open CCTV Surveillance</span>
              </div>
              <p className="text-xs ui-text-muted mt-1.5 leading-relaxed">
                View live feeds from every camera discovered in Home Assistant in the CCTV Viewer.
              </p>
            </button>

            <button
              type="button"
              onClick={() =>
                onSendPrompt(
                  'Check Home Assistant devices and display the smart home dashboard.'
                )
              }
              className="text-left p-4 rounded-lg border ui-subsurface hover:ui-accent-border transition-colors focus-visible:outline-none focus-visible:ring-2"
            >
              <div className="flex items-center gap-2.5 ui-text-primary font-medium text-sm">
                <Home className="w-4 h-4 ui-accent-text shrink-0" />
                <span>Open Home Assistant Dashboard</span>
              </div>
              <p className="text-xs ui-text-muted mt-1.5 leading-relaxed">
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
              className="text-left p-4 rounded-lg border ui-subsurface hover:ui-accent-border transition-colors focus-visible:outline-none focus-visible:ring-2"
            >
              <div className="flex items-center gap-2.5 ui-text-primary font-medium text-sm">
                <Compass className="w-4 h-4 ui-accent-text shrink-0" />
                <span>Launch Spatial Route Map</span>
              </div>
              <p className="text-xs ui-text-muted mt-1.5 leading-relaxed">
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
              className="text-left p-4 rounded-lg border ui-subsurface hover:ui-accent-border transition-colors focus-visible:outline-none focus-visible:ring-2"
            >
              <div className="flex items-center gap-2.5 ui-text-primary font-medium text-sm">
                <Activity className="w-4 h-4 ui-accent-text shrink-0" />
                <span>Inspect Host Telemetry Dashboard</span>
              </div>
              <p className="text-xs ui-text-muted mt-1.5 leading-relaxed">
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
              className="text-left p-4 rounded-lg border ui-subsurface hover:ui-accent-border transition-colors focus-visible:outline-none focus-visible:ring-2"
            >
              <div className="flex items-center gap-2.5 ui-text-primary font-medium text-sm">
                <Code2 className="w-4 h-4 ui-accent-text shrink-0" />
                <span>Inspect Project Codebase</span>
              </div>
              <p className="text-xs ui-text-muted mt-1.5 leading-relaxed">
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
              className="text-left p-4 rounded-lg border ui-subsurface hover:ui-accent-border transition-colors focus-visible:outline-none focus-visible:ring-2"
            >
              <div className="flex items-center gap-2.5 ui-text-primary font-medium text-sm">
                <Youtube className="w-4 h-4 ui-accent-text shrink-0" />
                <span>Play YouTube Video in WebUI</span>
              </div>
              <p className="text-xs ui-text-muted mt-1.5 leading-relaxed">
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
              className="text-left p-4 rounded-lg border ui-subsurface hover:ui-accent-border transition-colors focus-visible:outline-none focus-visible:ring-2"
            >
              <div className="flex items-center gap-2.5 ui-text-primary font-medium text-sm">
                <Globe className="w-4 h-4 ui-accent-text shrink-0" />
                <span>Open Live Webpage</span>
              </div>
              <p className="text-xs ui-text-muted mt-1.5 leading-relaxed">
                Inspect public URLs and load documentation, dashboards, or reference pages inline.
              </p>
            </button>
          </div>
        </div>

        <div className="mt-6 pt-4 border-t ui-border flex flex-wrap items-center justify-between gap-4 text-xs ui-text-muted">
          <span>
            Active Home Entities:{' '}
            <strong className="ui-text-primary tabular-nums">{homeEntities.length}</strong>
          </span>
          <span>Use voice or type commands on the left to summon any custom view.</span>
        </div>
      </div>
    );
  }

  if (webUi.kind === 'home_dashboard') {
    const liveEntities = homeEntities.length > 0 ? homeEntities : webUi.entities;
    const totalWatts = liveEntities.reduce((sum, entity) => sum + (entity.attributes.powerWatts || 0), 0);
    const controllableCount = liveEntities.filter((entity) => entity.domain === 'light' || entity.domain === 'switch').length;
    const activeCount = liveEntities.filter(
      (entity) => (entity.domain === 'light' || entity.domain === 'switch') && entity.state === 'on'
    ).length;
    const roomGroups = liveEntities.reduce<Record<string, HomeEntity[]>>((groups, entity) => {
      const room = entity.room || 'Unassigned';
      (groups[room] ||= []).push(entity);
      return groups;
    }, {});
    const sortedRooms = Object.entries(roomGroups).sort(([a], [b]) => a.localeCompare(b));

    return (
      <div className="relative h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b ui-border flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-lg font-semibold ui-text-primary">{webUi.title}</h2>
            <div className="flex flex-wrap items-center gap-2 text-xs ui-text-muted mt-0.5">
              <span>{webUi.subtitle || 'Home Assistant Smart Home Control'}</span>
              <span aria-hidden="true">·</span>
              <span>{webUi.connectionMode === 'live-ha' ? 'Live Home Assistant' : 'Local MCP Demo'}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {webUi.scenes.map((scene) => (
              <button
                key={scene}
                type="button"
                onClick={() => onActivateScene(scene)}
                className="px-3 py-1.5 text-xs font-medium rounded-md border ui-control transition-colors whitespace-nowrap"
              >
                {scene}
              </button>
            ))}
            <button
              type="button"
              onClick={() => onSendPrompt('Refresh Home Assistant entities and their current states, then update the Smart Home Dashboard.')}
              className="px-3 py-1.5 text-xs font-medium rounded-md border ui-control transition-colors inline-flex items-center gap-1.5"
              title="Refresh Home Assistant entities and states"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>

        <div className="px-5 sm:px-6 py-3 border-b ui-border grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
          <div className="rounded-lg ui-subsurface px-3 py-2">
            <div className="text-[11px] ui-text-muted">Entities</div>
            <div className="text-lg font-semibold ui-text-primary tabular-nums">{liveEntities.length}</div>
          </div>
          <div className="rounded-lg ui-subsurface px-3 py-2">
            <div className="text-[11px] ui-text-muted">Lights & switches on</div>
            <div className="text-lg font-semibold ui-text-primary tabular-nums">{activeCount}<span className="text-xs ui-text-muted font-normal"> / {controllableCount}</span></div>
          </div>
          <div className="rounded-lg ui-subsurface px-3 py-2">
            <div className="text-[11px] ui-text-muted">Power sensors</div>
            <div className="text-lg font-semibold ui-text-primary tabular-nums">
              {liveEntities.filter((entity) => entity.attributes.deviceClass === 'power').length}
            </div>
          </div>
          <div className="rounded-lg ui-subsurface px-3 py-2">
            <div className="text-[11px] ui-text-muted">Measured power</div>
            <div className="text-lg font-semibold ui-accent-text tabular-nums">{totalWatts.toLocaleString(undefined, { maximumFractionDigits: 1 })} W</div>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-6">
          {liveEntities.length === 0 ? (
            <div className="h-full min-h-40 flex flex-col items-center justify-center text-center gap-2">
              <Home className="w-8 h-8 ui-text-muted" />
              <div className="text-sm font-medium ui-text-primary">No Home Assistant entities loaded</div>
              <div className="text-xs ui-text-muted max-w-sm">Check the Home Assistant connection, then refresh the dashboard to discover your devices.</div>
            </div>
          ) : sortedRooms.map(([room, entities]) => (
            <section key={room} className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold ui-text-primary">{room}</h3>
                <span className="text-xs ui-text-muted tabular-nums">{entities.length} entities</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {entities.map((entity) => {
                  const isOn = entity.state === 'on';
                  const isLocked = entity.state === 'locked';
                  const isSensor = entity.domain === 'sensor' || entity.domain === 'binary_sensor';
                  const canToggle = entity.domain === 'light' || entity.domain === 'switch';
                  const value = entity.attributes.value;
                  const valueText = typeof value === 'number'
                    ? value.toLocaleString(undefined, { maximumFractionDigits: 2 })
                    : value;

                  return (
                    <article
                      key={entity.entityId}
                      className="p-3.5 sm:p-4 rounded-lg border ui-subsurface flex flex-col justify-between gap-3 min-w-0"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium ui-text-primary break-words">{entity.name}</div>
                          {entity.safetyClass === 'smart_plug' && (
                            <span className="inline-flex items-center gap-1 mt-1 text-[10px] font-semibold uppercase tracking-wide ui-status-warn">
                              <AlertTriangle className="w-3 h-3" /> Power-off confirmation required
                            </span>
                          )}
                          <div className="text-[11px] ui-text-muted mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <span className="capitalize">{entity.domain.replaceAll('_', ' ')}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono break-all">{entity.entityId}</span>
                          </div>
                        </div>

                        {canToggle ? (
                          <button
                            type="button"
                            aria-label={`${isOn ? 'Turn off' : 'Turn on'} ${entity.name}`}
                            aria-pressed={isOn}
                            onClick={() => void requestHomeEntityControl(
                              entity,
                              entity.safetyClass === 'smart_plug'
                                ? (isOn ? 'turn_off' : 'turn_on')
                                : 'toggle'
                            )}
                            className={`px-3 py-2 rounded-md text-xs font-semibold flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 ${isOn ? 'ui-accent-soft' : 'ui-control ui-text-muted'}`}
                          >
                            <Power className="w-3.5 h-3.5" />
                            <span>{isOn ? 'On' : 'Off'}</span>
                          </button>
                        ) : entity.domain === 'lock' ? (
                          <button
                            type="button"
                            onClick={() => void requestHomeEntityControl(entity, isLocked ? 'unlock' : 'lock')}
                            className={`px-3 py-2 rounded-md text-xs font-medium flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 ui-control ${isLocked ? 'ui-status-ok' : 'ui-status-warn'}`}
                          >
                            {isLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                            <span>{isLocked ? 'Locked' : 'Unlocked'}</span>
                          </button>
                        ) : entity.domain === 'climate' ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              aria-label={`Decrease ${entity.name} target temperature`}
                              onClick={() => void requestHomeEntityControl(entity, 'set_temperature', {
                                targetTemperature: Number(((entity.attributes.targetTemperature ?? 21) - 0.5).toFixed(1)),
                              })}
                              className="p-1.5 rounded-md border ui-control"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="font-mono tabular-nums text-sm font-medium ui-accent-text px-1">
                              {(entity.attributes.targetTemperature ?? 21).toFixed(1)}°C
                            </span>
                            <button
                              type="button"
                              aria-label={`Increase ${entity.name} target temperature`}
                              onClick={() => void requestHomeEntityControl(entity, 'set_temperature', {
                                targetTemperature: Number(((entity.attributes.targetTemperature ?? 21) + 0.5).toFixed(1)),
                              })}
                              className="p-1.5 rounded-md border ui-control"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[10px] font-medium uppercase tracking-wide ui-text-muted border ui-border rounded px-2 py-1.5 shrink-0">
                            Read only
                          </span>
                        )}
                      </div>

                      {entity.domain === 'light' && entity.attributes.brightness !== undefined && (
                        <div className="flex items-center gap-3 pt-1">
                          <span className="text-xs ui-text-muted w-20 shrink-0">Brightness</span>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={entity.attributes.brightness}
                            aria-label={`${entity.name} brightness`}
                            onChange={(event) => {
                              const next = Number(event.target.value);
                              requestHomeEntityControl(entity, next === 0 ? 'turn_off' : 'turn_on', { brightness: next });
                            }}
                            className="w-full cursor-pointer"
                          />
                          <span className="text-xs font-mono tabular-nums ui-text-secondary w-10 text-right">
                            {entity.attributes.brightness}%
                          </span>
                        </div>
                      )}

                      {isSensor && valueText !== undefined && (
                        <div className="flex items-center justify-between gap-3 rounded-md ui-surface px-3 py-2">
                          <span className="inline-flex items-center gap-1.5 text-xs ui-text-muted min-w-0">
                            <Activity className="w-3.5 h-3.5 shrink-0 ui-accent-text" />
                            <span className="truncate">{entity.attributes.deviceClass || 'Reading'}</span>
                          </span>
                          <span className="text-sm font-semibold font-mono tabular-nums ui-text-primary whitespace-nowrap">
                            {valueText}{entity.attributes.unit ? ` ${entity.attributes.unit}` : ''}
                          </span>
                        </div>
                      )}

                      {entity.domain === 'climate' && (
                        <div className="flex items-center justify-between text-xs ui-text-muted pt-1">
                          <span className="flex items-center gap-1.5">
                            <Thermometer className="w-3.5 h-3.5 ui-accent-text" />
                            <span>Ambient: {entity.attributes.temperature ?? '—'}{entity.attributes.unit || '°C'}</span>
                          </span>
                          <span className="font-mono tabular-nums">Mode: {entity.state}</span>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-3 text-xs ui-text-muted border-t ui-border pt-2">
                        <span className="truncate">State: {entity.state}</span>
                        {entity.attributes.powerWatts !== undefined && (
                          <span className="font-mono tabular-nums whitespace-nowrap">
                            {entity.attributes.powerWatts.toLocaleString(undefined, { maximumFractionDigits: 1 })} W
                          </span>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
        {pendingSmartPlugConfirmation && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 p-4" role="presentation">
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="smart-plug-confirmation-title"
              aria-describedby="smart-plug-confirmation-warning"
              className="w-full max-w-lg rounded-xl border ui-border ui-surface shadow-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="rounded-lg p-2 ui-status-warn shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 id="smart-plug-confirmation-title" className="text-base font-semibold ui-text-primary">
                    Confirm power off
                  </h3>
                  <p className="text-sm ui-text-secondary mt-1">
                    Are you sure you want to turn off <strong className="ui-text-primary">"{pendingSmartPlugConfirmation.entityName}"</strong>?
                  </p>
                </div>
              </div>

              <div id="smart-plug-confirmation-warning" className="rounded-lg border ui-border ui-subsurface p-3 text-sm ui-text-secondary leading-relaxed">
                {pendingSmartPlugConfirmation.warning}
              </div>

              {smartPlugConfirmationError && (
                <div role="alert" className="text-xs text-red-500">
                  {smartPlugConfirmationError}
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={isConfirmingSmartPlug}
                  onClick={() => {
                    setPendingSmartPlugConfirmation(null);
                    setSmartPlugConfirmationError(null);
                  }}
                  className="px-4 py-2 rounded-md border ui-control text-sm"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isConfirmingSmartPlug}
                  onClick={() => void confirmSmartPlugPowerOff()}
                  className="px-4 py-2 rounded-md border border-red-500/50 bg-red-600 text-white text-sm font-semibold disabled:opacity-50"
                >
                  {isConfirmingSmartPlug ? 'Turning off…' : 'Confirm power off'}
                </button>
              </div>
            </div>
          </div>
        )}
        {smartPlugConfirmationError && !pendingSmartPlugConfirmation && (
          <div role="alert" className="absolute bottom-4 left-4 right-4 z-20 rounded-lg border border-red-500/40 bg-red-950/80 text-red-100 px-3 py-2 text-xs">
            {smartPlugConfirmationError}
          </div>
        )}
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
      <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b ui-border flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-lg font-semibold ui-text-primary">{webUi.title}</h2>
            <div className="flex items-center gap-2 text-xs ui-text-muted mt-0.5">
              <span>{webUi.subtitle}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {webUi.centerLat.toFixed(2)}, {webUi.centerLng.toFixed(2)}
              </span>
              {webUi.weatherSummary && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="ui-accent-text">{webUi.weatherSummary}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Zoom out map"
              onClick={() => setMapZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
              className="p-2 rounded-md border ui-control"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="text-xs font-mono tabular-nums ui-text-secondary px-2">
              {mapZoom.toFixed(2)}x
            </span>
            <button
              type="button"
              aria-label="Zoom in map"
              onClick={() => setMapZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
              className="p-2 rounded-md border ui-control"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col p-6 gap-4 overflow-y-auto">
          <div className="relative w-full h-[280px] sm:h-[320px] shrink-0 rounded-lg border ui-code overflow-hidden">
            <svg
              viewBox="0 0 800 400"
              className="w-full h-full transition-transform duration-200"
              style={{ transform: `scale(${mapZoom})`, transformOrigin: 'center center' }}
            >
              {Array.from({ length: 12 }).map((_, i) => {
                const x = ((i + 1) / 13) * 800;
                return (
                  <line
                    key={`lon-${i}`}
                    x1={x}
                    y1={0}
                    x2={x}
                    y2={400}
                    stroke="rgba(148, 163, 184, 0.14)"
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
                    stroke="rgba(148, 163, 184, 0.14)"
                    strokeWidth={0.75}
                  />
                );
              })}

              <line x1={0} y1={200} x2={800} y2={200} stroke="rgba(56, 189, 248, 0.22)" strokeWidth={1} />
              <line x1={400} y1={0} x2={400} y2={400} stroke="rgba(56, 189, 248, 0.22)" strokeWidth={1} />

              <path
                d="M110,85 L220,75 L255,120 L215,175 L175,180 L145,145 Z M215,195 L275,215 L265,305 L225,340 L205,270 Z M375,70 L455,65 L475,115 L415,135 L370,120 Z M380,145 L465,150 L485,235 L445,305 L405,295 L385,215 Z M475,75 L645,70 L690,140 L635,205 L535,195 L485,145 Z M620,245 L695,250 L705,310 L635,315 Z"
                fill="rgba(30, 41, 59, 0.72)"
                stroke="rgba(100, 116, 139, 0.35)"
                strokeWidth={1}
              />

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
                    stroke="var(--accent)"
                    strokeWidth={1.75}
                    strokeDasharray="5 4"
                  />
                );
              })}

              {webUi.markers.map((marker) => {
                const pt = projectPoint(marker.lat, marker.lng);
                const color =
                  marker.status === 'alert'
                    ? '#EF4444'
                    : marker.status === 'warning'
                      ? '#F59E0B'
                      : 'var(--accent)';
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
                      strokeOpacity={0.5}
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
              <div className="p-4 rounded-lg border ui-subsurface">
                <div className="text-xs ui-text-muted">
                  {activeMarker.category} · {activeMarker.status.toUpperCase()}
                </div>
                <div className="text-sm font-semibold ui-text-primary mt-1">
                  {activeMarker.label}
                </div>
                <div className="text-xs font-mono tabular-nums ui-accent-text mt-1">
                  {activeMarker.lat.toFixed(4)}°, {activeMarker.lng.toFixed(4)}°
                </div>
                <p className="text-xs ui-text-secondary mt-2 leading-relaxed">
                  {activeMarker.details}
                </p>
              </div>
            )}

            <div className="p-4 rounded-lg border ui-subsurface">
              <div className="text-xs font-medium ui-text-secondary mb-2">
                Route & Waypoint Vectors
              </div>
              {webUi.routes.length === 0 ? (
                <div className="text-xs ui-text-muted">
                  {webUi.markers.length} waypoint(s) plotted on coordinate grid.
                </div>
              ) : (
                <div className="space-y-2">
                  {webUi.routes.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between text-xs border-b ui-border pb-1.5 last:border-none"
                    >
                      <span className="ui-text-primary">{r.label}</span>
                      <span className="font-mono tabular-nums ui-accent-text">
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
      <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b ui-border shrink-0">
          <h2 className="text-lg font-semibold ui-text-primary">{webUi.title}</h2>
          <p className="text-xs ui-text-muted mt-0.5">{webUi.subtitle}</p>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {webUi.kpis.map((kpi, idx) => (
              <div key={`${kpi.label}-${idx}`} className="p-4 rounded-lg border ui-subsurface">
                <div className="text-xs ui-text-muted truncate">{kpi.label}</div>
                <div className="text-xl font-semibold ui-text-primary font-mono tabular-nums mt-1">
                  {kpi.value}
                </div>
                {kpi.delta && (
                  <div
                    className={`text-xs font-mono tabular-nums mt-1 ${
                      kpi.tone === 'alert'
                        ? 'ui-status-error'
                        : kpi.tone === 'warning'
                          ? 'ui-status-warn'
                          : 'ui-status-ok'
                    }`}
                  >
                    {kpi.delta}
                  </div>
                )}
              </div>
            ))}
          </div>

          {webUi.series.length > 0 && (
            <div className="p-4 rounded-lg border ui-subsurface">
              <div className="text-xs font-medium ui-text-secondary mb-3">{webUi.seriesLabel}</div>
              <div className="h-44 flex items-end gap-2 pt-4">
                {webUi.series.map((point, idx) => {
                  const pct = Math.max(6, Math.round((point.value / maxVal) * 100));
                  return (
                    <div
                      key={`${point.label}-${idx}`}
                      className="flex-1 flex flex-col items-center gap-1.5"
                    >
                      <span className="text-[11px] font-mono tabular-nums ui-text-secondary">
                        {point.value}
                      </span>
                      <div className="w-full h-28 flex items-end ui-control border rounded-sm overflow-hidden">
                        <div
                          className="w-full ui-accent-btn transition-all duration-200"
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <span className="text-[11px] ui-text-muted truncate max-w-full">
                        {point.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {webUi.tableHeaders.length > 0 && (
            <div className="rounded-lg border ui-border overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="ui-subsurface ui-text-secondary border-b ui-border">
                  <tr>
                    {webUi.tableHeaders.map((h, i) => (
                      <th key={`${h}-${i}`} className="px-4 py-2.5 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y ui-border">
                  {webUi.tableRows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:opacity-90">
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className="px-4 py-2.5 ui-text-primary font-mono tabular-nums"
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
      <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b ui-border flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div>
            <h2 className="text-lg font-semibold ui-text-primary">{webUi.title}</h2>
            <p className="text-xs ui-text-muted mt-0.5">{webUi.subtitle}</p>
          </div>
          {webUi.files.length > 0 && (
            <div className="flex items-center gap-1 ui-subsurface p-1 rounded-lg border ui-border overflow-x-auto max-w-full">
              {webUi.files.map((f, idx) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelectedFileIndex(idx)}
                  className={`px-3 py-1 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    idx === selectedFileIndex ? 'ui-accent-soft' : 'ui-text-muted hover:ui-text-primary'
                  }`}
                >
                  {f.path}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-4">
          {activeFile && (
            <div className="rounded-lg border ui-code overflow-hidden">
              <div className="px-4 py-2 border-b ui-border text-xs font-mono text-slate-400 flex justify-between">
                <span>{activeFile.path}</span>
                <span>{activeFile.language}</span>
              </div>
              <pre className="p-4 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed">
                <code>{activeFile.content}</code>
              </pre>
            </div>
          )}

          {webUi.terminalOutput && (
            <div className="rounded-lg border ui-code overflow-hidden">
              <div className="px-4 py-2 border-b ui-border text-xs font-mono text-slate-400">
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

  if (webUi.kind === 'cctv_viewer') {
    // Unmount image elements while hidden so their upstream streams are cancelled.
    if (!isVisible) return null;
    return (
      <CctvViewer
        key={webUi.title + ':' + webUi.subtitle + ':' + webUi.displayCount + ':' + webUi.siteFilter + ':' + (webUi.focusedCamera || '') + ':' + webUi.selectedCameras.join(',')}
        title={webUi.title}
        subtitle={webUi.subtitle}
        initialDisplayCount={webUi.displayCount}
        initialSiteFilter={webUi.siteFilter}
        initialSelectedCameras={webUi.selectedCameras}
        initialFocusedCamera={webUi.focusedCamera}
        onClose={onCloseCctvViewer}
      />
    );
  }

  if (webUi.kind === 'web_embed') {
    const isSafeUrl = /^https?:\/\//i.test(webUi.url);
    const safeHref = isSafeUrl ? webUi.url : '#';
    const isYoutube =
      webUi.embedMode === 'youtube' &&
      Boolean(webUi.youtubeVideoId && /^[a-zA-Z0-9_-]{11}$/.test(webUi.youtubeVideoId));

    const webpagePreflightPassed =
      isYoutube ||
      Boolean(
        webUi.inspection?.iframeFriendly &&
        webUi.inspection.httpStatus >= 200 &&
        webUi.inspection.httpStatus < 300
      );
    const embedSrc = isYoutube
      ? `https://www.youtube-nocookie.com/embed/${webUi.youtubeVideoId}?autoplay=${
          webUi.autoplay === false ? '0' : '1'
        }&rel=0`
      : webpagePreflightPassed
        ? safeHref
        : '';

    return (
      <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b ui-border flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {isYoutube ? (
                <Youtube className="w-4 h-4 text-red-400 shrink-0" />
              ) : (
                <Globe className="w-4 h-4 ui-accent-text shrink-0" />
              )}
              <h2 className="text-lg font-semibold ui-text-primary truncate">{webUi.title}</h2>
            </div>
            <div className="flex items-center gap-2 text-xs ui-text-muted mt-0.5 truncate">
              <span>{webUi.subtitle || (isYoutube ? 'YouTube Player' : 'Embedded Web View')}</span>
              {!isYoutube && webpagePreflightPassed && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="ui-status-ok">
                    Header preflight passed · HTTP {webUi.inspection?.httpStatus}
                  </span>
                </>
              )}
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
              className="p-2 rounded-lg border ui-control"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            {isSafeUrl && (
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 text-xs font-medium rounded-lg border ui-control flex items-center gap-1.5 whitespace-nowrap"
              >
                <span>{isYoutube ? 'Watch on YouTube' : 'Open in Tab'}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>

        <div className="px-6 py-2 ui-subsurface border-b ui-border text-xs font-mono ui-text-muted truncate shrink-0">
          {safeHref}
        </div>

        <div className="flex-1 min-h-0 ui-code flex flex-col overflow-hidden">
          {!isSafeUrl ? (
            <div className="p-6 text-xs ui-status-error">Blocked invalid or non-HTTP URL.</div>
          ) : !webpagePreflightPassed ? (
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
              <div className="text-sm font-semibold ui-text-primary">Webpage not embedded</div>
              <p className="max-w-xl text-xs ui-text-muted">
                {webUi.inspection?.reason ||
                  'This URL has no successful embedding preflight for the current request.'}
              </p>
              <p className="max-w-xl text-xs ui-text-muted">
                Use Open in Tab to visit the page directly. Jarvis will not claim that an unchecked or blocked webpage is displayed here.
              </p>
            </div>
          ) : isYoutube ? (
            <div className="flex-1 min-h-0 flex items-center justify-center p-4 overflow-hidden">
              <div className="w-full h-full flex items-center justify-center">
                <div className="w-full max-w-full max-h-full aspect-video rounded-lg overflow-hidden border ui-border bg-black">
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
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <iframe
                key={`${embedSrc}-${embedNonce}`}
                src={embedSrc}
                title={webUi.title}
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                className="w-full flex-1 min-h-0 bg-white"
              />
              <div className="px-4 py-2 border-t ui-border text-[11px] ui-text-muted flex items-center justify-between gap-2 shrink-0">
                <span>
                  The HTTP header preflight passed, but Jarvis cannot verify the contents of a cross-origin page. Use Open in Tab if the page remains blank or displays a refusal message.
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b ui-border flex items-center gap-3 shrink-0">
        <FileText className="w-5 h-5 ui-accent-text shrink-0" />
        <div>
          <h2 className="text-lg font-semibold ui-text-primary">{webUi.title}</h2>
          <p className="text-xs ui-text-muted mt-0.5">{webUi.subtitle}</p>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-6">
        <p className="text-sm ui-text-secondary leading-relaxed">{webUi.summary}</p>

        <div className="space-y-4">
          {webUi.sections.map((sec, idx) => (
            <div key={idx} className="p-4 rounded-lg border ui-subsurface">
              <h3 className="text-sm font-semibold ui-text-primary">{sec.heading}</h3>
              <p className="text-xs ui-text-secondary mt-1.5 leading-relaxed">{sec.body}</p>
              {sec.items && sec.items.length > 0 && (
                <ul className="mt-2.5 space-y-1 text-xs ui-text-secondary list-disc list-inside">
                  {sec.items.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>

        {webUi.actions.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-2 border-t ui-border">
            {webUi.actions.map((act, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onSendPrompt(act.prompt)}
                className="px-4 py-2 text-xs font-medium rounded-lg border ui-accent-soft transition-colors"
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
