import type { GrafanaWebhookEvent, SentinelAlert } from './types.ts';

const MAX_ALERTS = 50;
const MAX_MAP_ENTRIES = 40;

function safeString(value: unknown, maxLength = 2000): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return cleaned ? cleaned.slice(0, maxLength) : undefined;
}

function safeStringMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(value).slice(0, MAX_MAP_ENTRIES)) {
    const key = safeString(rawKey, 100);
    const text = safeString(rawValue, 2000);
    if (key && text) result[key] = text;
  }
  return result;
}

function safeNumberMap(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, number> = {};
  for (const [rawKey, rawValue] of Object.entries(value).slice(0, MAX_MAP_ENTRIES)) {
    const key = safeString(rawKey, 100);
    if (key && typeof rawValue === 'number' && Number.isFinite(rawValue)) result[key] = rawValue;
  }
  return result;
}

function safeTimestamp(value: unknown): string | undefined {
  const timestamp = safeString(value, 64);
  if (!timestamp || !Number.isFinite(Date.parse(timestamp))) return undefined;
  return new Date(timestamp).toISOString();
}

function normalizeAlert(value: unknown, defaultStatus: 'firing' | 'resolved'): SentinelAlert | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const rawStatus = safeString(source.status, 20);
  const status = rawStatus === 'resolved' || rawStatus === 'firing' ? rawStatus : defaultStatus;
  const labels = safeStringMap(source.labels);
  const annotations = safeStringMap(source.annotations);
  const suppliedFingerprint = safeString(source.fingerprint, 200);
  const fingerprint = suppliedFingerprint || JSON.stringify(labels).slice(0, 200) || 'unknown-alert';
  return {
    status,
    fingerprint,
    labels,
    annotations,
    startsAt: safeTimestamp(source.startsAt),
    endsAt: safeTimestamp(source.endsAt),
    generatorURL: safeString(source.generatorURL, 2048),
    dashboardURL: safeString(source.dashboardURL, 2048),
    panelURL: safeString(source.panelURL, 2048),
    values: safeNumberMap(source.values),
    valueString: safeString(source.valueString, 4000),
  };
}

export function normalizeGrafanaWebhook(payload: unknown): GrafanaWebhookEvent {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Grafana webhook payload must be a JSON object.');
  }
  const source = payload as Record<string, unknown>;
  const rawStatus = safeString(source.status, 20);
  if (rawStatus !== 'firing' && rawStatus !== 'resolved') {
    throw new Error('Grafana webhook status must be firing or resolved.');
  }
  if (!Array.isArray(source.alerts) || source.alerts.length === 0) {
    throw new Error('Grafana webhook must include at least one alert.');
  }

  const alerts = source.alerts.slice(0, MAX_ALERTS)
    .map((alert) => normalizeAlert(alert, rawStatus))
    .filter((alert): alert is SentinelAlert => Boolean(alert));
  if (alerts.length === 0) throw new Error('Grafana webhook did not contain any valid alerts.');

  const truncated = typeof source.truncatedAlerts === 'number' && Number.isFinite(source.truncatedAlerts)
    ? Math.max(0, Math.floor(source.truncatedAlerts))
    : Math.max(0, source.alerts.length - MAX_ALERTS);

  return {
    status: rawStatus,
    receiver: safeString(source.receiver, 200),
    groupKey: safeString(source.groupKey, 300),
    externalURL: safeString(source.externalURL, 2048),
    groupLabels: safeStringMap(source.groupLabels),
    commonLabels: safeStringMap(source.commonLabels),
    commonAnnotations: safeStringMap(source.commonAnnotations),
    alerts,
    truncatedAlerts: truncated,
  };
}
