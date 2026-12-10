import type { SentinelIncidentReport } from '../../src/types/sentinel.ts';
import type { GrafanaWebhookEvent, SentinelAlert, SentinelUiEvent } from './types.ts';
import { createSentinelEvent } from './eventBus.ts';

export interface SentinelInvestigationResult {
  text: string;
  engineUsed?: string;
  report?: SentinelIncidentReport;
}

type Investigator = (alerts: SentinelAlert[], webhook: GrafanaWebhookEvent) => Promise<SentinelInvestigationResult>;
type Publisher = (event: SentinelUiEvent) => void;

interface QueueItem {
  webhook: GrafanaWebhookEvent;
  alerts: SentinelAlert[];
}

const MAX_QUEUED_WEBHOOKS = 10;
const DEDUPE_TTL_MS = 5 * 60 * 1000;
const MAX_DEDUPE_ENTRIES = 1000;

export class SentinelService {
  private queue: QueueItem[] = [];
  private processing = false;
  private recentFingerprints = new Map<string, number>();

  constructor(
    private readonly investigate: Investigator,
    private readonly publish: Publisher,
  ) {}

  enqueue(webhook: GrafanaWebhookEvent): { accepted: boolean; queuedAlerts: number; duplicates: number } {
    if (this.queue.length >= MAX_QUEUED_WEBHOOKS) {
      return { accepted: false, queuedAlerts: 0, duplicates: 0 };
    }

    const now = Date.now();
    for (const [key, timestamp] of this.recentFingerprints) {
      if (now - timestamp > DEDUPE_TTL_MS) this.recentFingerprints.delete(key);
    }

    const unique: SentinelAlert[] = [];
    let duplicates = 0;
    for (const alert of webhook.alerts) {
      const key = `${alert.status}|${alert.fingerprint}`;
      const previous = this.recentFingerprints.get(key);
      if (previous && now - previous <= DEDUPE_TTL_MS) {
        duplicates += 1;
        continue;
      }
      unique.push(alert);
    }

    if (unique.length === 0) {
      return { accepted: true, queuedAlerts: 0, duplicates };
    }

    for (const alert of unique) {
      const key = `${alert.status}|${alert.fingerprint}`;
      this.recentFingerprints.set(key, now);
    }
    while (this.recentFingerprints.size > MAX_DEDUPE_ENTRIES) {
      const oldestKey = this.recentFingerprints.keys().next().value;
      if (!oldestKey) break;
      this.recentFingerprints.delete(oldestKey);
    }

    this.queue.push({ webhook, alerts: unique });
    void this.drain();
    return { accepted: true, queuedAlerts: unique.length, duplicates };
  }

  getQueueDepth(): number {
    return this.queue.length + (this.processing ? 1 : 0);
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.queue.length > 0) {
        const item = this.queue.shift();
        if (!item) continue;
        await this.process(item);
      }
    } finally {
      this.processing = false;
      if (this.queue.length > 0) void this.drain();
    }
  }

  private async process(item: QueueItem): Promise<void> {
    const resolved = item.alerts.filter((alert) => alert.status === 'resolved');
    const firing = item.alerts.filter((alert) => alert.status === 'firing');

    if (resolved.length > 0) {
      const names = resolved.map(getAlertLabel);
      const suffix = item.webhook.truncatedAlerts > 0
        ? ` Grafana omitted ${item.webhook.truncatedAlerts} additional alert(s) from this notification.`
        : '';
      this.publish(createSentinelEvent({
        type: 'incident',
        status: 'resolved',
        title: 'Grafana reports recovery',
        text: `Sir, Grafana reports that the following alert(s) have resolved: ${names.join('; ')}.${suffix}`,
      }));
    }

    if (firing.length === 0) return;
    const names = firing.map(getAlertLabel);
    this.publish(createSentinelEvent({
      type: 'incident',
      status: 'investigating',
      title: 'Investigating Grafana alert',
      text: `Sir, I've received ${firing.length} active Grafana alert(s): ${names.join('; ')}. I'm investigating the available evidence.`,
    }));

    try {
      const result = await this.investigate(firing, item.webhook);
      this.publish(createSentinelEvent({
        type: 'incident',
        status: 'diagnosed',
        title: 'Incident investigation complete',
        text: result.text,
        ...(result.engineUsed ? { engineUsed: result.engineUsed } : {}),
        ...(result.report ? { report: result.report } : {}),
      }));
    } catch (error) {
      const detail = error instanceof Error ? error.message.slice(0, 500) : 'Unknown investigation error.';
      this.publish(createSentinelEvent({
        type: 'incident',
        status: 'error',
        title: 'Incident investigation incomplete',
        text: `Sir, I received the Grafana alert for ${names.join('; ')}, but the investigation could not be completed. ${detail}`,
      }));
    }
  }
}

const APPLICATION_LABEL_KEYS = [
  'service_name',
  'service',
  'app_name',
  'application',
  'app',
  'container_name',
  'containerName',
  'docker_container',
  'container',
  'name',
  'job',
] as const;

const NON_APPLICATION_JOB_NAMES = new Set([
  'blackbox',
  'blackbox-exporter',
  'prometheus',
  'grafana',
  'probe',
]);

function humanizeApplicationName(value: string): string {
  if (/[A-Z]/.test(value)) return value;
  return value.replace(/[-_.]+/g, ' ').replace(/\\b\\w/g, (character) => character.toUpperCase());
}

function getAlertLabel(alert: SentinelAlert): string {
  const alertName = alert.labels.alertname || alert.labels.alert || 'Unnamed alert';
  const host = alert.labels.host || alert.labels.hostKey || alert.labels.host_key || alert.labels.docker_host;
  const application = APPLICATION_LABEL_KEYS
    .map((key) => alert.labels[key]?.trim())
    .find((value) => value
      && value.toLowerCase() !== host?.trim().toLowerCase()
      && !(value === alert.labels.job && NON_APPLICATION_JOB_NAMES.has(value.toLowerCase())));

  const endpoint = alert.labels.instance?.trim();
  if (application) {
    const displayName = humanizeApplicationName(application);
    return endpoint && /^https?:\\/\\//i.test(endpoint)
      ? `${alertName} — ${displayName} (${endpoint})`
      : `${alertName} — ${displayName}`;
  }

  const fallback = endpoint || host || alert.labels.container || alert.labels.job;
  return fallback ? `${alertName} (${fallback})` : alertName;
}
