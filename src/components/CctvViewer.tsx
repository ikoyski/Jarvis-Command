import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Camera, Maximize2, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  getCctvCamerasForSite,
  normalizeCctvSelection,
  type CctvCamera,
  type CctvSite,
} from '../config/cctv.ts';

interface CctvInventoryResponse {
  cameras: CctvCamera[];
  configured: boolean;
  cameraCount: number;
  maxConcurrentStreams: number;
  maxStreamCapacity: number;
  error?: string;
}

interface CctvBackendStatus {
  configured: boolean;
  haStatus: 'not_configured' | 'connected' | 'unauthorized' | 'unavailable';
  inventoryAvailable: boolean;
  cameraCount: number;
  activeStreams: number;
  maxConcurrentStreams: number;
  maxStreamCapacity: number;
}

interface CctvViewerProps {
  title: string;
  subtitle: string;
  initialDisplayCount: number;
  initialSiteFilter: CctvSite;
  initialSelectedCameras: string[];
  initialFocusedCamera?: string;
  onClose: () => void;
}

function clampDisplayCount(count: number, max: number): number {
  const parsed = Number.isFinite(count) ? Math.floor(count) : 1;
  return Math.min(max, Math.max(1, parsed));
}

interface CctvHlsSessionResponse {
  streamId: string;
  url: string;
}

const MAX_RETRY_AFTER_MS = 5 * 60_000;

class CctvStreamStartError extends Error {
  constructor(message: string, readonly retryAfterMs?: number) {
    super(message);
    this.name = 'CctvStreamStartError';
  }
}

function parseRetryAfterMs(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(MAX_RETRY_AFTER_MS, seconds * 1_000);
  }
  const retryAt = Date.parse(value);
  if (!Number.isFinite(retryAt)) return undefined;
  return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, retryAt - Date.now()));
}

async function startCctvHlsSession(entityId: string, signal: AbortSignal): Promise<CctvHlsSessionResponse> {
  const response = await fetch('/api/cctv/cameras/' + encodeURIComponent(entityId) + '/hls', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null) as { error?: string } | null;
    throw new CctvStreamStartError(
      result?.error || 'Could not start the camera stream.',
      parseRetryAfterMs(response.headers.get('retry-after'))
    );
  }
  return await response.json() as CctvHlsSessionResponse;
}

const activeCctvHlsSessions = new Set<string>();

function closeCctvHlsSession(streamId: string | null): void {
  if (!streamId) return;
  activeCctvHlsSessions.delete(streamId);
  void fetch('/api/cctv/hls/' + encodeURIComponent(streamId), {
    method: 'DELETE',
    credentials: 'same-origin',
    keepalive: true,
  }).catch(() => undefined);
}

function releaseCctvHlsSessionsOnPageHide(event: PageTransitionEvent): void {
  // A page restored from the back-forward cache keeps its viewer mounted; leave its sessions alive.
  if (event.persisted) return;

  for (const streamId of activeCctvHlsSessions) {
    const closeUrl = '/api/cctv/hls/' + encodeURIComponent(streamId) + '/close';
    const beaconQueued = typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function'
      ? navigator.sendBeacon(closeUrl, new Blob([], { type: 'text/plain' }))
      : false;

    if (!beaconQueued) {
      void fetch('/api/cctv/hls/' + encodeURIComponent(streamId), {
        method: 'DELETE',
        credentials: 'same-origin',
        keepalive: true,
      }).catch(() => undefined);
    }
  }
  activeCctvHlsSessions.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', releaseCctvHlsSessionsOnPageHide);
}

interface CctvHlsPlayerProps {
  entityId: string;
  name: string;
  focused: boolean;
}

type CctvPlaybackState = 'connecting' | 'live' | 'reconnecting' | 'unsupported';

const CCTV_STALL_TIMEOUT_MS = 45_000;
const CCTV_BACKGROUND_RECONNECT_MS = 10_000;
const CCTV_RECONNECT_MAX_DELAY_MS = 30_000;
const CCTV_INVENTORY_REFRESH_MS = 30_000;

function CctvHlsPlayer({ entityId, name, focused }: CctvHlsPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playbackState, setPlaybackState] = useState<CctvPlaybackState>('connecting');
  const [retryAttempt, setRetryAttempt] = useState(0);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let disposed = false;
    let unsupported = false;
    let streamId: string | null = null;
    let hls: Hls | null = null;
    let sessionController: AbortController | null = null;
    let reconnectTimer: number | null = null;
    let watchdogTimer: number | null = null;
    let stableTimer: number | null = null;
    let hiddenAt: number | null = null;
    let retryCount = 0;
    let hasPlaybackStarted = false;
    let lastProgressAt = Date.now();
    let lastVideoTime = video.currentTime;

    const stopCurrentAttempt = () => {
      const controller = sessionController;
      sessionController = null;
      controller?.abort();

      const player = hls;
      hls = null;
      player?.destroy();

      video.pause();
      video.removeAttribute('src');
      video.load();

      const activeStreamId = streamId;
      streamId = null;
      closeCctvHlsSession(activeStreamId);
    };

    const scheduleReconnect = (retryAfterMs = 0) => {
      if (disposed || unsupported || reconnectTimer !== null) return;

      setPlaybackState('reconnecting');
      if (stableTimer !== null) {
        window.clearTimeout(stableTimer);
        stableTimer = null;
      }
      stopCurrentAttempt();

      const backoffDelay = Math.min(
        1_000 * (2 ** Math.min(retryCount, 5)),
        CCTV_RECONNECT_MAX_DELAY_MS
      );
      const delay = Math.max(backoffDelay, retryAfterMs);
      retryCount += 1;
      setRetryAttempt(retryCount);

      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        void start();
      }, delay);
    };

    const markPlaybackLive = () => {
      if (disposed) return;
      hasPlaybackStarted = true;
      lastProgressAt = Date.now();
      lastVideoTime = video.currentTime;
      setPlaybackState('live');

      if (stableTimer !== null) window.clearTimeout(stableTimer);
      stableTimer = window.setTimeout(() => {
        retryCount = 0;
        setRetryAttempt(0);
      }, 15_000);
    };

    const handleTimeUpdate = () => {
      if (video.currentTime > lastVideoTime + 0.05) {
        lastVideoTime = video.currentTime;
        lastProgressAt = Date.now();
      }
    };

    const handleVideoError = () => scheduleReconnect();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }

      const hiddenDuration = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      if (hiddenDuration >= CCTV_BACKGROUND_RECONNECT_MS) {
        scheduleReconnect();
      } else if (!video.paused) {
        void video.play().catch(() => scheduleReconnect());
      }
    };

    const handleOnline = () => scheduleReconnect();
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) scheduleReconnect();
    };

    const start = async () => {
      if (disposed || unsupported) return;
      setPlaybackState(retryCount === 0 ? 'connecting' : 'reconnecting');
      hasPlaybackStarted = false;
      lastProgressAt = Date.now();
      lastVideoTime = video.currentTime;

      const controller = new AbortController();
      sessionController = controller;
      try {
        const session = await startCctvHlsSession(entityId, controller.signal);
        if (disposed || sessionController !== controller) {
          closeCctvHlsSession(session.streamId);
          return;
        }

        streamId = session.streamId;
        activeCctvHlsSessions.add(streamId);

        if (Hls.isSupported()) {
          const player = new Hls({
            enableWorker: true,
            lowLatencyMode: true,
            backBufferLength: 12,
            manifestLoadingTimeOut: 10_000,
            manifestLoadingMaxRetry: 3,
            levelLoadingTimeOut: 10_000,
            levelLoadingMaxRetry: 3,
            fragLoadingTimeOut: 20_000,
            fragLoadingMaxRetry: 3,
          });
          hls = player;
          player.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal && !disposed && hls === player) scheduleReconnect();
          });
          player.on(Hls.Events.MANIFEST_PARSED, () => {
            if (disposed || hls !== player) return;
            void video.play().catch(() => scheduleReconnect());
          });
          player.loadSource(session.url);
          player.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = session.url;
          video.load();
          void video.play().catch(() => scheduleReconnect());
        } else {
          unsupported = true;
          setPlaybackState('unsupported');
          stopCurrentAttempt();
        }
      } catch (error) {
        if (!disposed && !(error instanceof Error && error.name === 'AbortError')) {
          const retryAfterMs = error instanceof CctvStreamStartError ? error.retryAfterMs : undefined;
          scheduleReconnect(retryAfterMs);
        }
      }
    };

    video.addEventListener('playing', markPlaybackLive);
    video.addEventListener('timeupdate', handleTimeUpdate);
    video.addEventListener('error', handleVideoError);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    window.addEventListener('pageshow', handlePageShow);

    watchdogTimer = window.setInterval(() => {
      if (disposed || document.visibilityState !== 'visible') return;
      if (Date.now() - lastProgressAt < CCTV_STALL_TIMEOUT_MS) return;
      // Do not restart a feed the user deliberately paused in the focused player.
      if (hasPlaybackStarted && video.paused && !video.ended) return;
      scheduleReconnect();
    }, 10_000);

    void start();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (watchdogTimer !== null) window.clearInterval(watchdogTimer);
      if (stableTimer !== null) window.clearTimeout(stableTimer);
      video.removeEventListener('playing', markPlaybackLive);
      video.removeEventListener('timeupdate', handleTimeUpdate);
      video.removeEventListener('error', handleVideoError);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('pageshow', handlePageShow);
      stopCurrentAttempt();
    };
  }, [entityId]);

  return (
    <div className="relative h-full w-full bg-black">
      <video
        ref={videoRef}
        aria-label={name + ' live camera stream'}
        autoPlay
        muted
        playsInline
        controls={focused}
        preload="auto"
        className="h-full w-full bg-black object-contain"
      />
      {playbackState !== 'live' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/65 px-3 text-center text-xs text-white/80">
          {playbackState === 'unsupported' ? (
            <span>This browser does not support the camera stream format.</span>
          ) : (
            <>
              <RefreshCw className="h-4 w-4 animate-spin" />
              <span>{playbackState === 'connecting' ? 'Connecting to camera…' : 'Reconnecting to camera…'}</span>
              {retryAttempt > 0 && <span className="text-[10px] text-white/50">Retry {retryAttempt} · automatic retry enabled</span>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

interface CctvSnapshotProps {
  entityId: string;
  retryVersion: number;
  onRetry: () => void;
}

function CctvSnapshot({ entityId, retryVersion, onRetry }: CctvSnapshotProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const controller = new AbortController();
    let disposed = false;
    let captured = false;
    let streamId: string | null = null;
    let hls: Hls | null = null;
    const timeout = window.setTimeout(() => {
      if (!captured && !disposed) setFailed(true);
    }, 20_000);

    const captureFrame = () => {
      if (disposed || captured || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
          !video.videoWidth || !video.videoHeight) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas is unavailable.');
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        captured = true;
        setSnapshot(canvas.toDataURL('image/jpeg', 0.9));
        window.clearTimeout(timeout);
        hls?.destroy();
        hls = null;
        video.pause();
        closeCctvHlsSession(streamId);
        streamId = null;
      } catch {
        if (!disposed) setFailed(true);
      }
    };

    const handleVideoError = () => {
      if (!disposed && !captured) setFailed(true);
    };
    video.addEventListener('loadeddata', captureFrame);
    video.addEventListener('playing', captureFrame);
    video.addEventListener('error', handleVideoError);

    const start = async () => {
      try {
        const session = await startCctvHlsSession(entityId, controller.signal);
        streamId = session.streamId;
        activeCctvHlsSessions.add(streamId);
        if (disposed) {
          closeCctvHlsSession(streamId);
          return;
        }

        if (Hls.isSupported()) {
          hls = new Hls({
            enableWorker: true,
            lowLatencyMode: true,
            backBufferLength: 6,
            maxBufferLength: 8,
          });
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal && !captured && !disposed) setFailed(true);
          });
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            void video.play().catch(() => undefined);
          });
          hls.loadSource(session.url);
          hls.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = session.url;
          video.addEventListener('loadedmetadata', () => {
            void video.play().catch(() => undefined);
          }, { once: true });
        } else {
          setFailed(true);
        }
      } catch (error) {
        if (!disposed && !(error instanceof Error && error.name === 'AbortError')) setFailed(true);
      }
    };

    setSnapshot(null);
    setFailed(false);
    void start();

    return () => {
      disposed = true;
      controller.abort();
      window.clearTimeout(timeout);
      video.removeEventListener('loadeddata', captureFrame);
      video.removeEventListener('playing', captureFrame);
      video.removeEventListener('error', handleVideoError);
      hls?.destroy();
      video.pause();
      video.removeAttribute('src');
      video.load();
      closeCctvHlsSession(streamId);
    };
  }, [entityId, retryVersion]);

  if (snapshot) {
    return <img src={snapshot} alt="Captured camera frame" className="h-full w-full bg-black object-contain" />;
  }

  return (
    <div className="relative flex h-full w-full items-center justify-center bg-black">
      <video ref={videoRef} muted playsInline autoPlay preload="auto" className="absolute inset-0 h-full w-full object-contain opacity-0" />
      <div className="relative z-10 flex flex-col items-center gap-2 px-4 text-center text-xs text-white/70">
        {failed ? (
          <>
            <span>Could not capture a frame from this camera.</span>
            <button type="button" onClick={onRetry} className="rounded border border-white/20 px-2.5 py-1 text-white hover:bg-white/10">Retry snapshot</button>
          </>
        ) : (
          <span>Capturing frame from live stream…</span>
        )}
      </div>
    </div>
  );
}

export function CctvViewer({
  title,
  subtitle,
  initialDisplayCount,
  initialSiteFilter,
  initialSelectedCameras,
  initialFocusedCamera,
  onClose,
}: CctvViewerProps) {
  const [siteFilter, setSiteFilter] = useState<CctvSite>(initialSiteFilter);
  const [cameras, setCameras] = useState<CctvCamera[]>([]);
  const [inventoryLoading, setInventoryLoading] = useState(true);
  const [inventoryError, setInventoryError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>(() => initialSelectedCameras);
  const [displayCount, setDisplayCount] = useState(() => Math.max(1, initialDisplayCount));
  const [focusedCamera, setFocusedCamera] = useState<string | null>(null);
  const [status, setStatus] = useState<CctvBackendStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const statusRequestInFlight = useRef(false);
  const camerasRef = useRef<CctvCamera[]>([]);
  const inventoryInitializedRef = useRef(false);
  const siteFilterRef = useRef(siteFilter);
  const displayCountRef = useRef(displayCount);
  siteFilterRef.current = siteFilter;
  displayCountRef.current = displayCount;
  const [retryVersions, setRetryVersions] = useState<Record<string, number>>({});
  const [snapshotCamera, setSnapshotCamera] = useState<string | null>(null);

  const filteredCameras = useMemo(
    () => getCctvCamerasForSite(cameras, siteFilter),
    [cameras, siteFilter]
  );
  const visibleCameras = useMemo(() => {
    const filteredIds = new Set(filteredCameras.map(camera => camera.entityId));
    const result: string[] = [];
    for (const entityId of selected) {
      if (filteredIds.has(entityId) && !result.includes(entityId)) result.push(entityId);
    }
    for (const camera of filteredCameras) {
      if (!result.includes(camera.entityId)) result.push(camera.entityId);
    }
    return result.slice(0, displayCount);
  }, [selected, filteredCameras, displayCount]);

  const refreshStatus = useCallback(async () => {
    if (statusRequestInFlight.current) return;
    statusRequestInFlight.current = true;
    setStatusLoading(true);
    setStatusError(null);
    try {
      const response = await fetch('/api/cctv/status', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) {
        throw new Error(response.status === 401 ? 'Jarvis session authentication is required.' : 'CCTV status request failed.');
      }
      const data = await response.json() as CctvBackendStatus;
      setStatus(data);
    } catch (error) {
      // Keep the last known status during transient polling failures so a brief
      // health-check timeout does not tear down otherwise healthy camera feeds.
      setStatusError(error instanceof Error ? error.message : 'CCTV status is unavailable.');
    } finally {
      statusRequestInFlight.current = false;
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();

    const refreshWhenAvailable = () => {
      if (document.visibilityState === 'visible') void refreshStatus();
    };
    const interval = window.setInterval(refreshWhenAvailable, 30_000);
    document.addEventListener('visibilitychange', refreshWhenAvailable);
    window.addEventListener('online', refreshWhenAvailable);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshWhenAvailable);
      window.removeEventListener('online', refreshWhenAvailable);
    };
  }, [refreshStatus]);

  useEffect(() => {
    let disposed = false;
    let requestInFlight = false;
    let activeController: AbortController | null = null;
    inventoryInitializedRef.current = false;

    const loadInventory = async () => {
      if (disposed || requestInFlight) return;
      requestInFlight = true;
      const controller = new AbortController();
      activeController = controller;
      if (!inventoryInitializedRef.current) setInventoryLoading(true);
      setInventoryError(null);

      try {
        const response = await fetch('/api/cctv/cameras', {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await response.json().catch(() => null) as CctvInventoryResponse | null;
        if (!response.ok || !Array.isArray(data?.cameras)) {
          throw new Error(data?.error || 'Could not load the Home Assistant camera inventory.');
        }

        const discovered = data.cameras.filter(camera =>
          camera && typeof camera.entityId === 'string' && typeof camera.name === 'string' &&
          ['lot-1', 'lot-7', 'other'].includes(camera.site)
        );
        const currentSite = siteFilterRef.current;
        const available = getCctvCamerasForSite(discovered, currentSite);

        if (!inventoryInitializedRef.current) {
          setSelected(normalizeCctvSelection(initialSelectedCameras, currentSite, discovered));
          setDisplayCount(clampDisplayCount(
            initialDisplayCount === 0 ? available.length : initialDisplayCount,
            available.length
          ));
          const requestedFocus = initialFocusedCamera
            ? discovered.find(camera => camera.entityId === initialFocusedCamera)
            : undefined;
          setFocusedCamera(requestedFocus?.entityId || null);
          inventoryInitializedRef.current = true;
        } else {
          const previousCount = getCctvCamerasForSite(camerasRef.current, currentSite).length;
          const wasShowingAll = displayCountRef.current === previousCount;
          setSelected(current => normalizeCctvSelection(current, currentSite, discovered));
          setDisplayCount(current => wasShowingAll
            ? available.length
            : clampDisplayCount(current, available.length));
          setFocusedCamera(current => current && discovered.some(camera => camera.entityId === current) ? current : null);
          setSnapshotCamera(current => current && discovered.some(camera => camera.entityId === current) ? current : null);
        }

        camerasRef.current = discovered;
        setCameras(discovered);
      } catch (error) {
        if (!disposed && !controller.signal.aborted) {
          setInventoryError(error instanceof Error ? error.message : 'Camera inventory is unavailable.');
          if (!inventoryInitializedRef.current) {
            camerasRef.current = [];
            setCameras([]);
            setSelected([]);
            setFocusedCamera(null);
            setDisplayCount(0);
          }
        }
      } finally {
        if (!disposed && !controller.signal.aborted) setInventoryLoading(false);
        if (activeController === controller) activeController = null;
        requestInFlight = false;
      }
    };

    const refreshWhenAvailable = () => {
      if (document.visibilityState === 'visible') void loadInventory();
    };

    void loadInventory();
    const interval = window.setInterval(refreshWhenAvailable, CCTV_INVENTORY_REFRESH_MS);
    document.addEventListener('visibilitychange', refreshWhenAvailable);
    window.addEventListener('online', refreshWhenAvailable);

    return () => {
      disposed = true;
      activeController?.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshWhenAvailable);
      window.removeEventListener('online', refreshWhenAvailable);
    };
  }, [initialDisplayCount, initialFocusedCamera, initialSelectedCameras, initialSiteFilter]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (focusedCamera) {
        setFocusedCamera(null);
        setSnapshotCamera(null);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusedCamera, onClose]);

  const changeSite = (nextSite: CctvSite) => {
    const nextCameras = getCctvCamerasForSite(cameras, nextSite);
    siteFilterRef.current = nextSite;
    setSiteFilter(nextSite);
    setSelected(nextCameras.map(camera => camera.entityId));
    setDisplayCount(nextCameras.length);
    setFocusedCamera(null);
    setSnapshotCamera(null);
  };

  const changeCamera = (slot: number, nextEntityId: string) => {
    const next = [...visibleCameras];
    const previous = next[slot];
    if (!previous || previous === nextEntityId) return;
    const existingSlot = next.indexOf(nextEntityId);
    if (existingSlot >= 0) next[existingSlot] = previous;
    next[slot] = nextEntityId;
    setSelected(next);
  };

  const retrySnapshot = (entityId: string) => {
    setRetryVersions(current => ({ ...current, [entityId]: (current[entityId] || 0) + 1 }));
  };

  const focused = focusedCamera
    ? cameras.find(camera => camera.entityId === focusedCamera) || null
    : null;
  const canStream = status?.haStatus === 'connected';
  const columns = displayCount <= 1 ? 1 : displayCount <= 4 ? 2 : displayCount <= 6 ? 3 : 4;
  const rows = Math.ceil(displayCount / columns);

  const renderFeed = (entityId: string, name: string, focusedView: boolean) => {
    if (!canStream) {
      const message = status?.haStatus === 'unauthorized'
        ? 'Home Assistant rejected the Bearer token'
        : status?.haStatus === 'not_configured'
          ? 'Home Assistant URL or token is not configured'
          : statusLoading
            ? 'Checking Home Assistant…'
            : 'Home Assistant is unavailable';
      return (
        <div className="flex h-full w-full items-center justify-center gap-2 bg-black/80 p-4 text-center text-xs text-amber-300">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{message}</span>
        </div>
      );
    }
    return (
      <CctvHlsPlayer
        entityId={entityId}
        name={name}
        focused={focusedView}
      />
    );
  };

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border ui-surface">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b ui-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Camera className="h-4 w-4 shrink-0 ui-accent-text" />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold ui-text-primary">{title || 'CCTV Viewer'}</h2>
            <p className="truncate text-[11px] ui-text-muted">{subtitle || 'Home Assistant camera inventory'}</p>
          </div>
          <span className={'shrink-0 rounded border px-2 py-0.5 text-[10px] ' + (canStream ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-amber-500/30 bg-amber-500/10 text-amber-300')}>
            {canStream ? 'LIVE' : statusLoading ? 'CHECKING' : 'OFFLINE'}
          </span>
          <span className="shrink-0 text-[10px] ui-text-muted">
            {inventoryLoading ? 'DISCOVERING CAMERAS…' : cameras.length + ' CAMERAS'}
          </span>
          {status && (
            <span className="shrink-0 text-[10px] ui-text-muted">
              STREAMS {status.activeStreams}/{status.maxConcurrentStreams}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" onClick={() => changeSite('all')} aria-pressed={siteFilter === 'all'} className={'rounded border px-2.5 py-1 text-xs ' + (siteFilter === 'all' ? 'ui-accent-soft' : 'ui-control')}>All</button>
          <button type="button" onClick={() => changeSite('lot-1')} aria-pressed={siteFilter === 'lot-1'} className={'rounded border px-2.5 py-1 text-xs ' + (siteFilter === 'lot-1' ? 'ui-accent-soft' : 'ui-control')}>Lot 1</button>
          <button type="button" onClick={() => changeSite('lot-7')} aria-pressed={siteFilter === 'lot-7'} className={'rounded border px-2.5 py-1 text-xs ' + (siteFilter === 'lot-7' ? 'ui-accent-soft' : 'ui-control')}>Lot 7</button>
          {cameras.some(camera => camera.site === 'other') && (
            <button type="button" onClick={() => changeSite('other')} aria-pressed={siteFilter === 'other'} className={'rounded border px-2.5 py-1 text-xs ' + (siteFilter === 'other' ? 'ui-accent-soft' : 'ui-control')}>Other</button>
          )}
          <label className="flex items-center gap-1.5 text-xs ui-text-muted">
            Cameras
            <select
              value={displayCount}
              onChange={event => setDisplayCount(clampDisplayCount(Number(event.target.value), filteredCameras.length))}
              className="rounded border ui-control px-2 py-1 text-xs ui-text-primary"
            >
              {Array.from({ length: filteredCameras.length }, (_, index) => index + 1).map(count => (
                <option key={count} value={count}>{count}</option>
              ))}
            </select>
          </label>
        </div>
      </header>

      {(statusError || inventoryError) && (
        <div role="status" className="shrink-0 border-b border-amber-500/20 bg-amber-500/5 px-4 py-2 text-xs text-amber-200">
          {inventoryError || statusError}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto bg-black/20 p-2 sm:p-3">
        {inventoryLoading ? (
          <div className="flex h-full min-h-[240px] items-center justify-center text-sm ui-text-muted">Discovering Home Assistant cameras…</div>
        ) : cameras.length === 0 ? (
          <div className="flex h-full min-h-[240px] items-center justify-center text-sm ui-text-muted">No Home Assistant camera entities were found.</div>
        ) : focused ? (
          <div className="flex h-full min-h-[240px] flex-col overflow-hidden rounded-lg border border-white/15 bg-black">
            <div className="flex shrink-0 items-center justify-between gap-2 bg-black/70 px-3 py-2 text-xs text-white">
              <span className="truncate">{focused.name}</span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setSnapshotCamera(snapshotCamera === focused.entityId ? null : focused.entityId)} className="rounded border border-white/20 px-2 py-1 hover:bg-white/10">
                  {snapshotCamera === focused.entityId ? 'Live' : 'Snapshot'}
                </button>
                <button type="button" onClick={() => { setFocusedCamera(null); setSnapshotCamera(null); }} className="rounded border border-white/20 px-2 py-1 hover:bg-white/10">
                  Return to grid
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1">
              {snapshotCamera === focused.entityId
                ? <CctvSnapshot
                    entityId={focused.entityId}
                    retryVersion={retryVersions[focused.entityId] || 0}
                    onRetry={() => retrySnapshot(focused.entityId)}
                  />
                : renderFeed(focused.entityId, focused.name, true)}
            </div>
          </div>
        ) : (
          <div
            className="grid h-full min-h-[240px] gap-2"
            style={{
              gridTemplateColumns: 'repeat(' + columns + ', minmax(0, 1fr))',
              gridTemplateRows: 'repeat(' + rows + ', minmax(0, 1fr))',
            }}
          >
            {visibleCameras.map((entityId, index) => {
              const camera = cameras.find(item => item.entityId === entityId);
              if (!camera) return null;
              return (
                <article key={entityId} className="relative flex min-h-[110px] min-w-0 flex-col overflow-hidden rounded-lg border border-white/15 bg-black">
                  <div className="absolute left-1.5 right-1.5 top-1.5 z-10 flex items-center justify-between gap-2">
                    <span className="max-w-[65%] truncate rounded bg-black/70 px-2 py-1 text-[10px] font-medium text-white backdrop-blur">{camera.name}</span>
                    <button type="button" onClick={() => setFocusedCamera(entityId)} className="rounded bg-black/70 p-1.5 text-white hover:bg-white/20" title="Focus camera">
                      <Maximize2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="min-h-0 flex-1">
                    {renderFeed(entityId, camera.name, false)}
                  </div>
                  <div className="flex shrink-0 items-center gap-2 border-t border-white/10 bg-black/80 px-2 py-1.5">
                    <span className="text-[10px] text-white/50">#{index + 1}</span>
                    <select
                      aria-label={'Camera in tile ' + (index + 1)}
                      value={entityId}
                      onChange={event => changeCamera(index, event.target.value)}
                      className="min-w-0 flex-1 rounded border border-white/15 bg-black px-1.5 py-1 text-[10px] text-white"
                    >
                      {filteredCameras.map(option => <option key={option.entityId} value={option.entityId}>{option.name}</option>)}
                    </select>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
