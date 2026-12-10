import type { GrafanaWebhookEvent, SentinelAlert } from './types.ts';
import type { HomelabEvidence } from './homelabInvestigator.ts';
import type {
  SentinelIncidentReport,
  SentinelReportFindingStatus,
  SentinelReportRow,
} from '../../src/types/sentinel.ts';

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : undefined;
}

function parseSectionJson(evidence: HomelabEvidence, name: string): JsonRecord | undefined {
  const section = evidence.sections.find((item) => item.name === name);
  if (!section || section.content.startsWith('Tool failed:')) return undefined;
  try {
    return asRecord(JSON.parse(section.content));
  } catch {
    return undefined;
  }
}

interface LocatedRecord {
  record: JsonRecord;
  path: string[];
}

interface KeyEntryContext {
  value: unknown;
  path: string[];
  record: JsonRecord;
  ancestors: LocatedRecord[];
}

function findKeyEntries(
  value: unknown,
  key: string,
  path: string[] = [],
  depth = 0,
  ancestors: LocatedRecord[] = []
): KeyEntryContext[] {
  if (depth > 8) return [];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      findKeyEntries(item, key, [...path, String(index)], depth + 1, ancestors)
    );
  }
  const record = asRecord(value);
  if (!record) return [];
  const found = Object.prototype.hasOwnProperty.call(record, key)
    ? [{ value: record[key], path, record, ancestors }]
    : [];
  return [
    ...found,
    ...Object.entries(record).flatMap(([childKey, child]) =>
      findKeyEntries(child, key, [...path, childKey], depth + 1, [...ancestors, { record, path }])
    ),
  ];
}

function firstRecordString(records: JsonRecord[], keys: string[]): string | undefined {
  for (const record of records) {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  }
  return undefined;
}

function firstRecordIdentifier(records: JsonRecord[], keys: string[]): string | undefined {
  for (const record of records) {
    for (const key of keys) {
      const value = record[key];
      if ((typeof value === 'string' || typeof value === 'number') && String(value).trim()) {
        return String(value).trim();
      }
    }
  }
  return undefined;
}

function describeMemorySubject(entry: KeyEntryContext, fallbackHost: string): string {
  const guestCollectionIndex = entry.path.findIndex((part) =>
    /^(guests|vms|virtualmachines|virtual-machines|virtual_machines)$/i.test(part)
  );
  const isGuest = guestCollectionIndex >= 0;
  const locatedRecords = [
    { record: entry.record, path: entry.path },
    ...entry.ancestors.slice().reverse(),
  ];
  const contextualRecords = isGuest
    ? locatedRecords.filter(({ path }) =>
        path.slice(guestCollectionIndex + 1).some((part) => /^\d+$/.test(part))
      )
    : locatedRecords;
  const nameKeys = isGuest
    ? ['name', 'guestName', 'vmName', 'hostname', 'hostName', 'displayName']
    : ['hostName', 'hostname', 'nodeName', 'name', 'displayName'];

  if (!isGuest) {
    return firstRecordString(contextualRecords.map(({ record }) => record), nameKeys) || fallbackHost || 'Host';
  }

  for (const { record } of contextualRecords) {
    const name = firstRecordString([record], nameKeys);
    const vmId = firstRecordIdentifier([record], ['vmid', 'vmId', 'guestId'])
      || (name ? firstRecordIdentifier([record], ['id']) : undefined);
    if (name) return name + (vmId ? ' (VMID ' + vmId + ')' : '');
    if (vmId) return 'VMID ' + vmId;
  }

  return 'Unidentified guest';
}

function makeRow(
  label: string,
  value: string,
  status: SentinelReportFindingStatus,
  source: string
): SentinelReportRow {
  return { label, value, status, source };
}

function getAlertSummary(alert: SentinelAlert): string | undefined {
  return alert.annotations.summary || alert.annotations.description || undefined;
}

function buildAlertRows(alert: SentinelAlert): SentinelReportRow[] {
  const rows = [
    makeRow('Alert', alert.labels.alertname || alert.labels.alert || 'Unnamed alert', 'verified', 'Grafana'),
    makeRow('Alert status', alert.status.toUpperCase(), 'verified', 'Grafana'),
  ];
  if (alert.startsAt) rows.push(makeRow('Started', alert.startsAt, 'verified', 'Grafana'));
  const target = alert.labels.instance || alert.generatorURL;
  if (target) rows.push(makeRow('Probe target', target, 'verified', 'Grafana'));
  for (const key of ['app', 'container', 'host', 'hostKey', 'job', 'service']) {
    const value = alert.labels[key];
    if (value) rows.push(makeRow(key, value, 'verified', 'Grafana alert labels'));
  }
  const values = Object.entries(alert.values);
  if (values.length > 0) {
    rows.push(makeRow(
      'Query values',
      values.map(([key, value]) => `${key}=${value}`).join(', '),
      'verified',
      'Grafana alert evaluation'
    ));
  }
  const summary = getAlertSummary(alert);
  if (summary) rows.push(makeRow('Alert annotation', summary, 'verified', 'Grafana'));
  return rows;
}

export function buildSentinelIncidentReport(
  alerts: SentinelAlert[],
  webhook: GrafanaWebhookEvent,
  evidence: HomelabEvidence
): SentinelIncidentReport {
  const alert = alerts[0];
  const alertName = alert?.labels.alertname || alert?.labels.alert || 'Grafana alert';
  const targetUrl = alert?.labels.instance || alert?.generatorURL || '';
  const targetMatch = parseSectionJson(evidence, 'container-target-match');
  const container = asRecord(targetMatch?.container);
  const host = typeof container?.hostKey === 'string'
    ? container.hostKey
    : alert?.labels.host || alert?.labels.hostKey || '';
  const containerName = typeof container?.name === 'string' ? container.name : '';
  const state = typeof container?.state === 'string' ? container.state.toLowerCase() : '';
  const statusText = typeof container?.status === 'string' ? container.status : '';
  const health = typeof container?.health === 'string' ? container.health : '';
  const image = typeof container?.image === 'string' ? container.image : '';
  const exitCodeFromStatus = statusText.match(/exited\s*\((\d+)\)/i)?.[1];
  const exitCode = typeof container?.exitCode === 'number'
    ? container.exitCode
    : exitCodeFromStatus !== undefined
      ? Number(exitCodeFromStatus)
      : undefined;
  const oomKilled = typeof container?.oomKilled === 'boolean' ? container.oomKilled : undefined;
  const runningFlag = typeof container?.running === 'boolean' ? container.running : undefined;
  const statusSaysRunning = /^\s*up\b/i.test(statusText);
  const statusSaysExited = /^\s*exited\b/i.test(statusText);

  const targetRows: SentinelReportRow[] = [];
  if (host) targetRows.push(makeRow('Host', host, 'verified', 'Exact Docker inventory match'));
  if (containerName) targetRows.push(makeRow('Container', containerName, 'verified', 'Exact Docker inventory match'));
  if (typeof container?.id === 'string') targetRows.push(makeRow('Container ID', container.id, 'verified', 'Docker inventory'));
  if (image) targetRows.push(makeRow('Image', image, 'verified', 'Docker inventory'));
  if (state) targetRows.push(makeRow('Docker state', state, 'verified', 'Docker inventory'));
  if (statusText) targetRows.push(makeRow('Docker status', statusText, 'verified', 'Docker inventory'));
  if (health) targetRows.push(makeRow('Health status', health, 'caution', 'Docker inventory'));
  if (typeof container?.restartCount === 'number') {
    targetRows.push(makeRow('Restart count', String(container.restartCount), 'verified', 'Docker inventory'));
  }
  if (targetRows.length === 0) {
    targetRows.push(makeRow(
      'Container match',
      'No unique exact container match was recorded. Container-specific state and logs are unavailable.',
      'unknown',
      'Homelab MCP'
    ));
  }

  const evidenceRows: SentinelReportRow[] = [];
  evidenceRows.push(makeRow(
    'Homelab MCP',
    evidence.available
      ? 'Connected; read-only inventory evidence was collected.'
      : evidence.detail || 'Not available for this investigation.',
    evidence.available ? 'verified' : 'unknown',
    'Sentinel investigation'
  ));
  if (targetMatch?.match === 'exact') {
    evidenceRows.push(makeRow(
      'Target correlation',
      'Exact alert-label to Docker-inventory match.',
      'verified',
      'Sentinel container-target-match'
    ));
  }
  const logs = evidence.sections.find((item) => item.name === 'get_docker_container_logs');
  if (logs) {
    evidenceRows.push(makeRow(
      'Container logs',
      logs.content.startsWith('Tool failed:')
        ? 'The bounded log request failed; no usable container logs were collected.'
        : 'Bounded container logs were retrieved for this exact target.',
      logs.content.startsWith('Tool failed:') ? 'unknown' : 'verified',
      'Homelab MCP'
    ));
  }
  const stats = evidence.sections.find((item) => item.name === 'container-stats');
  if (stats) {
    const wasSkipped = stats.content.toLowerCase().includes('stats were skipped');
    evidenceRows.push(makeRow(
      'Live container stats',
      stats.content,
      wasSkipped ? 'not_collected' : 'unknown',
      'Sentinel collection policy'
    ));
  }

  const stateStatusConflict =
    (state === 'exited' && (runningFlag === true || statusSaysRunning)) ||
    (state === 'running' && (runningFlag === false || statusSaysExited));
  if (stateStatusConflict) {
    evidenceRows.push(makeRow(
      'Docker state consistency',
      `The inventory fields disagree (state="${state}", running=${runningFlag === undefined ? 'not provided' : String(runningFlag)}, status="${statusText || 'not provided'}"). Treat the container state as inconsistent and refresh the inventory before drawing conclusions.`,
      'caution',
      'Docker inventory'
    ));
  }

  if (exitCode !== undefined) {
    if (exitCode === 143) {
      evidenceRows.push(makeRow(
        'Exit code interpretation',
        'Exit code 143 is consistent with SIGTERM (128 + signal 15). It records a termination outcome but does not identify who initiated it or why.',
        'caution',
        'Docker exit status'
      ));
    } else {
      evidenceRows.push(makeRow(
        'Exit code',
        `Docker reported exit code ${exitCode}. The code alone does not establish the underlying cause.`,
        'caution',
        'Docker exit status'
      ));
    }
  }
  if (oomKilled === true) {
    evidenceRows.push(makeRow(
      'OOM termination',
      'Docker metadata explicitly marks this container as OOM-killed.',
      'verified',
      'Docker container metadata'
    ));
  } else if (oomKilled === false) {
    evidenceRows.push(makeRow(
      'OOM termination',
      'Docker metadata does not mark this container as OOM-killed.',
      'verified',
      'Docker container metadata'
    ));
  }

  const capabilities = parseSectionJson(evidence, 'get_homelab_capabilities');
  for (const entry of findKeyEntries(capabilities, 'connectivityChecked')) {
    if (entry.value !== false) continue;
    const integrationName = entry.path.filter((part) => part !== 'integrations').at(-1) || 'Integration';
    evidenceRows.push(makeRow(
      `${integrationName} connectivity`,
      'No successful connectivity result is recorded (connectivityChecked=false); reachability is unknown, not confirmed down.',
      'unknown',
      'Homelab MCP capability metadata'
    ));
  }

  const memoryEntries = findKeyEntries(parseSectionJson(evidence, 'get_proxmox_inventory'), 'memoryUsagePercent');
  for (const entry of memoryEntries) {
    if (typeof entry.value !== 'number') continue;
    const subject = describeMemorySubject(entry, host);
    evidenceRows.push(makeRow(
      'Reported memory usage',
      `${subject}: ${entry.value}% (contextual signal only; utilization by itself does not prove an OOM kill).`,
      'caution',
      'Proxmox inventory'
    ));
  }

  if (!evidenceRows.some((row) => row.label === 'Container logs')) {
    evidenceRows.push(makeRow('Container logs', 'No container log result was recorded for this alert.', 'unknown', 'Homelab MCP'));
  }

  const assessmentRows: SentinelReportRow[] = [];
  if (state === 'exited') {
    assessmentRows.push(makeRow(
      'Confirmed finding',
      `The exact target container ${containerName || 'identified by the alert'} is in Docker state "exited", which is consistent with the failed health probe.`,
      'verified',
      'Docker inventory and Grafana alert'
    ));
    assessmentRows.push(makeRow(
      'Underlying cause',
      oomKilled === true
        ? 'Docker confirms an OOM termination; the trigger and contributing resource conditions still need investigation.'
        : 'Undetermined from the collected evidence. The stopped state explains the failed probe, but does not explain why the container terminated.',
      oomKilled === true ? 'caution' : 'unknown',
      'Evidence assessment'
    ));
  } else if (state) {
    assessmentRows.push(makeRow(
      'Confirmed finding',
      `The exact target container is reported in Docker state "${state}". This snapshot alone does not establish the cause of the Grafana probe result.`,
      'verified',
      'Docker inventory'
    ));
    assessmentRows.push(makeRow(
      'Underlying cause',
      'Undetermined from the collected evidence.',
      'unknown',
      'Evidence assessment'
    ));
  } else {
    assessmentRows.push(makeRow(
      'Underlying cause',
      'Undetermined. The available evidence does not establish an exact container state or a causal explanation.',
      'unknown',
      'Evidence assessment'
    ));
  }

  assessmentRows.push(makeRow(
    'Next check',
    'Inspect Docker events and host system logs around the container exit time for the source of termination or an explicit OOM-kill record.',
    'recommended',
    'Recommended read-only verification'
  ));
  assessmentRows.push(makeRow(
    'Next check',
    'Review recent deployments, Compose changes, and the container restart policy before considering a controlled restart.',
    'recommended',
    'Recommended verification'
  ));

  const summary = state === 'exited'
    ? `Grafana reports ${alertName} for ${containerName || targetUrl || 'the monitored target'} on ${host || 'the affected host'}. Sentinel matched the Docker target in an exited state; the available evidence does not yet establish why it terminated.`
    : `Grafana reports ${alertName} for ${targetUrl || 'the monitored target'}. Sentinel collected the available read-only evidence, but the underlying cause remains unconfirmed.`;

  return {
    title: 'Sentinel Incident Report',
    subtitle: [alertName, host, alert?.status || webhook.status].filter(Boolean).join(' · '),
    status: alert?.status || webhook.status,
    summary,
    generatedAt: new Date().toISOString(),
    sections: [
      { title: 'Alert details', rows: alert ? buildAlertRows(alert) : [] },
      { title: 'Affected target', rows: targetRows },
      { title: 'Collected evidence and limitations', rows: evidenceRows },
      { title: 'Assessment and next checks', rows: assessmentRows },
    ].filter((section) => section.rows.length > 0),
  };
}
