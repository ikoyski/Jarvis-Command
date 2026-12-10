import type { SentinelConnectivityStatus } from './types.ts';

export interface ConnectivitySnapshot {
  status: SentinelConnectivityStatus;
  checkedAt?: string;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
}

type StatusListener = (status: SentinelConnectivityStatus, previous: SentinelConnectivityStatus) => void;
type Probe = () => Promise<boolean>;

const DEFAULT_ENDPOINTS = [
  'https://connectivitycheck.gstatic.com/generate_204',
  'https://www.cloudflare.com/cdn-cgi/trace',
];

async function probeEndpoint(url: string, timeoutMs: number): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': 'JarvisCommand-Sentinel/1.0' },
    });
    await response.body?.cancel().catch(() => undefined);
    return response.ok;
  } catch {
    return false;
  }
}

async function defaultProbe(timeoutMs: number): Promise<boolean> {
  const results = await Promise.all(DEFAULT_ENDPOINTS.map((url) => probeEndpoint(url, timeoutMs)));
  return results.some(Boolean);
}

export class ConnectivityMonitor {
  private snapshot: ConnectivitySnapshot = {
    status: 'unknown',
    consecutiveFailures: 0,
    consecutiveSuccesses: 0,
  };
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<StatusListener>();
  private checking: Promise<SentinelConnectivityStatus> | null = null;

  constructor(
    private readonly probe: Probe = () => defaultProbe(this.timeoutMs),
    private readonly intervalMs = 15_000,
    private readonly timeoutMs = 4_000,
    private readonly failureThreshold = 2,
    private readonly recoveryThreshold = 2,
  ) {}

  getSnapshot(): ConnectivitySnapshot {
    return { ...this.snapshot };
  }

  subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    if (this.timer) return;
    void this.checkNow();
    this.timer = setInterval(() => void this.checkNow(), this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async checkNow(): Promise<SentinelConnectivityStatus> {
    if (this.checking) return this.checking;
    this.checking = this.performCheck().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  private async performCheck(): Promise<SentinelConnectivityStatus> {
    let online = false;
    try {
      online = await this.probe();
    } catch {
      online = false;
    }

    const previous = this.snapshot.status;
    const failures = online ? 0 : this.snapshot.consecutiveFailures + 1;
    const successes = online ? this.snapshot.consecutiveSuccesses + 1 : 0;
    let next = previous;

    if (previous === 'unknown') {
      // The initial probe already checks multiple independent endpoints in
      // parallel, so two failed endpoints are sufficient for initial offline state.
      next = online ? 'online' : 'offline';
    } else if (previous === 'online' && failures >= this.failureThreshold) {
      next = 'offline';
    } else if (previous === 'offline' && successes >= this.recoveryThreshold) {
      next = 'online';
    }

    this.snapshot = {
      status: next,
      checkedAt: new Date().toISOString(),
      consecutiveFailures: failures,
      consecutiveSuccesses: successes,
    };

    if (next !== previous) {
      for (const listener of this.listeners) {
        try {
          listener(next, previous);
        } catch (error) {
          console.warn('Sentinel connectivity listener failed:', error);
        }
      }
    }
    return next;
  }
}

export const connectivityMonitor = new ConnectivityMonitor();

export function getInternetConnectivityStatus(): SentinelConnectivityStatus {
  return connectivityMonitor.getSnapshot().status;
}
