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

const REPORT_TARGET_LABEL_KEYS = [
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
] as const;

function getReportTargetName(alert: SentinelAlert): string {
  const host = alert.labels.host || alert.labels.hostKey || alert.labels.host_key || alert.labels.docker_host;
  const application = REPORT_TARGET_LABEL_KEYS
    .map((key) => alert.labels[key]?.trim())
    .find((value) => value && value.toLowerCase() !== host?.trim().toLowerCase());
  if (application) {
    return /[A-Z]/.test(application)
      ? application
      : application.replace(/[-_.]+/g, ' ').replace(/\b\w/g, (character) => character.toUpperCase());
  }
  return host || alert.labels.job || alert.labels.alertname || 'Alert';
}

function getAlertEvidenceSection(
  evidence: HomelabEvidence,
  name: string,
  alert: SentinelAlert,
): { name: string; content: string; alertFingerprint?: string } | undefined {
  return evidence.sections.find((section) =>
    section.name === name && section.alertFingerprint === alert.fingerprint
  );
}

function parseAlertEvidenceJson(
  evidence: HomelabEvidence,
  name: string,
  alert: SentinelAlert,
): JsonRecord | undefined {
  const section = getAlertEvidenceSection(evidence, name, alert);
  if (!section || section.content.startsWith('Tool failed:')) return undefined;
  try {
    return asRecord(JSON.parse(section.content));
  } catch {
    return undefined;
  }
}

function buildMultiAlertIncidentReport(
  alerts: SentinelAlert[],
  webhook: GrafanaWebhookEvent,
  evidence: HomelabEvidence,
): SentinelIncidentReport {
  const alertDetailsRows = alerts.flatMap((alert) => {
    const targetName = getReportTargetName(alert);
    return buildAlertRows(alert).map((row) => ({
      ...row,
      label: targetName + ' — ' + row.label,
    }));
  });

  const serviceRows: SentinelReportRow[] = [];
  const targetRows: SentinelReportRow[] = [];
  const evidenceRows: SentinelReportRow[] = [];
  const assessmentRows: SentinelReportRow[] = [];
  const nextStepsRows: SentinelReportRow[] = [];
  const stoppedServices: string[] = [];
  const runningServices: string[] = [];
  const uncorrelatedServices: string[] = [];
  const stateCounts = new Map<string, number>();
  let exactMatchCount = 0;
  const firstAlert = alerts[0];
  const fallbackHost = firstAlert?.labels.host || firstAlert?.labels.hostKey || '';

  for (const alert of alerts) {
    const targetName = getReportTargetName(alert);
    const targetMatch = parseAlertEvidenceJson(evidence, 'container-target-match', alert);
    const container = asRecord(targetMatch?.container);
    const hasExactMatch = targetMatch?.match === 'exact' && Boolean(container);
    if (hasExactMatch) exactMatchCount += 1;

    const reportedHost = alert.labels.host || alert.labels.hostKey || alert.labels.host_key || '';
    const host = typeof container?.hostKey === 'string' ? container.hostKey : reportedHost;
    const containerName = typeof container?.name === 'string' ? container.name : '';
    const state = typeof container?.state === 'string' ? container.state.toLowerCase() : '';
    const statusText = typeof container?.status === 'string' ? container.status : '';
    const health = typeof container?.health === 'string' ? container.health : '';
    const image = typeof container?.image === 'string' ? container.image : '';
    const stateKey = state || 'unknown';
    stateCounts.set(stateKey, (stateCounts.get(stateKey) || 0) + 1);

    const serviceObservation = !hasExactMatch
      ? 'No exact Docker match; the current container state is unknown.'
      : state === 'running'
        ? 'Running; Grafana still reports a failing probe. The cause is not established.'
        : state === 'exited'
          ? 'Stopped; this is consistent with the failed probe, but the reason for stopping is unknown.'
          : state
            ? 'Docker reports state "' + state + '"; the cause of the failing probe is not established.'
            : 'Matched in Docker inventory, but the current state is unavailable.';
    serviceRows.push(makeRow(
      targetName,
      serviceObservation,
      hasExactMatch && state && state !== 'running' ? 'caution' : 'unknown',
      host || 'Unknown'
    ));
    if (state === 'exited') stoppedServices.push(targetName);
    if (state === 'running') runningServices.push(targetName);
    if (!hasExactMatch) uncorrelatedServices.push(targetName);

    if (host) targetRows.push(makeRow(
      targetName + ' — ' + (hasExactMatch ? 'Host' : 'Reported host'),
      host,
      'verified',
      hasExactMatch
        ? 'Exact Docker inventory match'
        : 'Grafana alert labels; not correlated to Docker inventory'
    ));
    if (containerName) targetRows.push(makeRow(
      targetName + ' — Container',
      containerName,
      'verified',
      'Exact Docker inventory match'
    ));
    if (typeof container?.id === 'string') {
      targetRows.push(makeRow(targetName + ' — Container ID', container.id, 'verified', 'Docker inventory'));
    }
    if (image) targetRows.push(makeRow(targetName + ' — Image', image, 'verified', 'Docker inventory'));
    if (state) targetRows.push(makeRow(targetName + ' — Docker state', state, 'verified', 'Docker inventory'));
    if (statusText) targetRows.push(makeRow(targetName + ' — Docker status', statusText, 'verified', 'Docker inventory'));
    if (health) targetRows.push(makeRow(targetName + ' — Health status', health, 'caution', 'Docker inventory'));
    if (typeof container?.restartCount === 'number') {
      targetRows.push(makeRow(targetName + ' — Restart count', String(container.restartCount), 'verified', 'Docker inventory'));
    }
    if (typeof container?.exitCode === 'number') {
      targetRows.push(makeRow(targetName + ' — Exit code', String(container.exitCode), 'caution', 'Docker inventory'));
    }

    const selection = getAlertEvidenceSection(evidence, 'container-log-selection', alert);
    if (!hasExactMatch) {
      targetRows.push(makeRow(
        targetName + ' — Container match',
        selection?.content || 'No unique exact container match was recorded. Container-specific state and logs are unavailable.',
        'unknown',
        'Sentinel Docker inventory correlation'
      ));
      evidenceRows.push(makeRow(
        targetName + ' — Docker target match',
        selection?.content || 'No exact Docker inventory match was recorded for this alert.',
        'unknown',
        'Sentinel exact-match policy'
      ));
    } else {
      evidenceRows.push(makeRow(
        targetName + ' — Target correlation',
        'Exact alert-label to Docker-inventory match.',
        'verified',
        'Sentinel container-target-match'
      ));
    }

    const logs = getAlertEvidenceSection(evidence, 'get_docker_container_logs', alert);
    if (logs) {
      let logResult: JsonRecord | undefined;
      if (!logs.content.startsWith('Tool failed:')) {
        try {
          logResult = asRecord(JSON.parse(logs.content));
        } catch {
          logResult = undefined;
        }
      }
      const logStatus = typeof logResult?.status === 'string' ? logResult.status.toLowerCase() : '';
      const errorCode = typeof logResult?.errorCode === 'string' ? logResult.errorCode : '';
      const logsAvailable = !logs.content.startsWith('Tool failed:') &&
        (logStatus === 'ok' || (!logStatus && typeof logResult?.logs === 'string'));
      const observation = logsAvailable
        ? 'Bounded container logs were retrieved for this exact target.'
        : logStatus === 'unavailable'
          ? 'The bounded log tool responded, but logs were unavailable (' + (errorCode || 'no error code supplied') + ').'
          : 'The bounded log request failed or returned no usable log payload.';
      evidenceRows.push(makeRow(
        targetName + ' — Container logs',
        observation,
        logsAvailable ? 'verified' : 'unknown',
        'Homelab MCP'
      ));
    } else {
      evidenceRows.push(makeRow(
        targetName + ' — Container logs',
        'Not collected. ' + (selection?.content || 'No bounded log request was recorded for this target.'),
        'not_collected',
        'Sentinel collection policy'
      ));
    }

    const stats = getAlertEvidenceSection(evidence, 'container-stats', alert);
    if (stats) {
      const wasSkipped = stats.content.toLowerCase().includes('stats were skipped') ||
        stats.content.toLowerCase().includes('stats were not collected');
      evidenceRows.push(makeRow(
        targetName + ' — Live container stats',
        stats.content,
        wasSkipped ? 'not_collected' : 'unknown',
        'Sentinel collection policy'
      ));
    }

    const status = typeof container?.status === 'string' ? container.status : '';
    const exitCodeFromStatus = status.match(/exited\s*\((\d+)\)/i)?.[1];
    const exitCode = typeof container?.exitCode === 'number'
      ? container.exitCode
      : exitCodeFromStatus !== undefined
        ? Number(exitCodeFromStatus)
        : undefined;
    const oomKilled = typeof container?.oomKilled === 'boolean' ? container.oomKilled : undefined;
    if (exitCode !== undefined) {
      evidenceRows.push(makeRow(
        targetName + ' — Exit code interpretation',
        exitCode === 143
          ? 'Exit code 143 is consistent with SIGTERM (128 + signal 15); it does not identify who initiated the termination or why.'
          : 'Docker reported exit code ' + exitCode + '. The code alone does not establish the underlying cause.',
        'caution',
        'Docker exit status'
      ));
    }
    if (oomKilled === true) {
      evidenceRows.push(makeRow(
        targetName + ' — OOM termination',
        'Docker metadata explicitly marks this container as OOM-killed.',
        'verified',
        'Docker container metadata'
      ));
    } else if (oomKilled === false) {
      evidenceRows.push(makeRow(
        targetName + ' — OOM termination',
        'Docker metadata does not mark this container as OOM-killed.',
        'verified',
        'Docker container metadata'
      ));
    }

    if (state === 'exited') {
      assessmentRows.push(makeRow(
        targetName + ' — Confirmed finding',
        'The exact target container ' + (containerName || 'identified by the alert') +
          ' is in Docker state "exited", which is consistent with the failed health probe.',
        'verified',
        'Docker inventory and Grafana alert'
      ));
      assessmentRows.push(makeRow(
        targetName + ' — Underlying cause',
        oomKilled === true
          ? 'Docker confirms an OOM termination; the trigger and contributing resource conditions still need investigation.'
          : 'Undetermined from the collected evidence. The stopped state explains the failed probe, but does not explain why the container terminated.',
        oomKilled === true ? 'caution' : 'unknown',
        'Evidence assessment'
      ));
    } else if (state) {
      assessmentRows.push(makeRow(
        targetName + ' — Confirmed finding',
        'The exact target container is reported in Docker state "' + state +
          '". This snapshot alone does not establish the cause of the Grafana probe result.',
        'verified',
        'Docker inventory'
      ));
      assessmentRows.push(makeRow(
        targetName + ' — Underlying cause',
        'Undetermined from the collected evidence.',
        'unknown',
        'Evidence assessment'
      ));
    } else {
      assessmentRows.push(makeRow(
        targetName + ' — Underlying cause',
        'Undetermined. The available evidence does not establish an exact container state or a causal explanation.',
        'unknown',
        'Evidence assessment'
      ));
    }
  }

  evidenceRows.unshift(makeRow(
    'Homelab MCP',
    evidence.available
      ? 'Connected; read-only inventory evidence was collected.'
      : evidence.detail || 'Not available for this investigation.',
    evidence.available ? 'verified' : 'unknown',
    'Sentinel investigation'
  ));

  const inventoryDiagnostics = parseSectionJson(evidence, 'docker-inventory-diagnostics');
  if (inventoryDiagnostics) {
    const inventorySource = typeof inventoryDiagnostics.selectedSource === 'string'
      ? inventoryDiagnostics.selectedSource
      : 'unknown source';
    const containerCount = typeof inventoryDiagnostics.containerCount === 'number'
      ? inventoryDiagnostics.containerCount
      : undefined;
    const hostCount = typeof inventoryDiagnostics.hostCount === 'number'
      ? inventoryDiagnostics.hostCount
      : undefined;
    const inventoryStatus = typeof inventoryDiagnostics.inventoryStatus === 'string'
      ? inventoryDiagnostics.inventoryStatus
      : 'unknown';
    const fallbackStatus = typeof inventoryDiagnostics.containerListFallbackStatus === 'string'
      ? inventoryDiagnostics.containerListFallbackStatus
      : 'unknown';
    const hostStatuses = Array.isArray(inventoryDiagnostics.hosts)
      ? inventoryDiagnostics.hosts
          .map((value) => asRecord(value))
          .filter((value): value is JsonRecord => Boolean(value))
          .slice(0, 8)
          .map((value) => {
            const key = typeof value.hostKey === 'string' ? value.hostKey : 'unknown host';
            const status = typeof value.status === 'string' ? value.status : 'unknown status';
            const error = typeof value.errorCode === 'string' ? ' (' + value.errorCode + ')' : '';
            return key + ': ' + status + error;
          })
      : [];
    const details = hostStatuses.length > 0 ? ' Hosts: ' + hostStatuses.join('; ') + '.' : '';
    const inventorySummary = containerCount !== undefined
      ? 'Selected ' + inventorySource + ': ' + containerCount + ' container record(s) across ' +
        (hostCount ?? 'an unknown number of') + ' host record(s); inventory status ' +
        inventoryStatus + '. Container-list fallback: ' + fallbackStatus + '.' + details
      : 'No usable Docker container inventory was selected. Container-list fallback: ' + fallbackStatus + '.' + details;
    evidenceRows.push(makeRow(
      'Docker inventory collection',
      inventorySummary,
      containerCount && containerCount > 0 ? 'verified' : 'unknown',
      'Homelab MCP tool results'
    ));
  }

  const capabilities = parseSectionJson(evidence, 'get_homelab_capabilities');
  for (const entry of findKeyEntries(capabilities, 'connectivityChecked')) {
    if (entry.value !== false) continue;
    const integrationName = entry.path.filter((part) => part !== 'integrations').at(-1) || 'Integration';
    evidenceRows.push(makeRow(
      integrationName + ' connectivity',
      'No successful connectivity result is recorded (connectivityChecked=false); reachability is unknown, not confirmed down.',
      'unknown',
      'Homelab MCP capability metadata'
    ));
  }

  const memoryEntries = findKeyEntries(parseSectionJson(evidence, 'get_proxmox_inventory'), 'memoryUsagePercent');
  for (const entry of memoryEntries) {
    if (typeof entry.value !== 'number') continue;
    const subject = describeMemorySubject(entry, fallbackHost);
    evidenceRows.push(makeRow(
      'Reported memory usage',
      subject + ': ' + entry.value + '% (contextual signal only; utilization by itself does not prove an OOM kill).',
      'caution',
      'Proxmox inventory'
    ));
  }

  if (stoppedServices.length > 0) {
    nextStepsRows.push(makeRow(
      'Investigate stopped services',
      'Review Docker events and host system logs for ' + stoppedServices.join(', ') + ' around their reported exit times to determine why they stopped.',
      'recommended',
      'Read-only verification'
    ));
    nextStepsRows.push(makeRow(
      'Review recent changes',
      'Check recent deployments, Compose changes, and restart policies for ' + stoppedServices.join(', ') + ' before attempting a restart.',
      'recommended',
      'Operational follow-up'
    ));
  }
  if (runningServices.length > 0) {
    nextStepsRows.push(makeRow(
      'Verify failing probes',
      runningServices.join(', ') + ' are reported as running while their Grafana probes fail. Check the configured health endpoints and the network path from Grafana.',
      'recommended',
      'Probe verification'
    ));
  }
  if (uncorrelatedServices.length > 0) {
    nextStepsRows.push(makeRow(
      'Confirm service matches',
      'No exact Docker match was recorded for ' + uncorrelatedServices.join(', ') + '. Verify the alert app/container and host labels before interpreting container state.',
      'recommended',
      'Docker inventory correlation'
    ));
  }

  const primaryAlert = firstAlert;
  const alertName = primaryAlert?.labels.alertname || primaryAlert?.labels.alert || 'Grafana alert';
  const status = primaryAlert?.status || webhook.status;
  const stateSummary = [...stateCounts.entries()]
    .map(([state, count]) => count + ' ' + (state === 'unknown' ? 'state unknown' : state))
    .join(', ');
  const summaryNotes: string[] = [];
  if (stoppedServices.length > 0) {
    summaryNotes.push(stoppedServices.length + ' stopped container(s) are consistent with the failed probes, but the reason for stopping is unknown.');
  }
  if (runningServices.length > 0) {
    summaryNotes.push(runningServices.length + ' running container(s) still have failing probes; Docker state alone does not explain them.');
  }
  if (uncorrelatedServices.length > 0) {
    summaryNotes.push(uncorrelatedServices.length + ' target(s) have no exact Docker inventory match.');
  }
  const summary = alerts.length + ' affected services. Docker inventory matched ' + exactMatchCount +
    ' of ' + alerts.length + ' targets' + (stateSummary ? '; current states: ' + stateSummary : '') + '.' +
    (summaryNotes.length > 0 ? ' ' + summaryNotes.join(' ') : '');

  return {
    title: 'Sentinel Incident Report',
    subtitle: alerts.length + ' alerts · ' + alertName + ' · ' + status,
    status,
    summary,
    generatedAt: new Date().toISOString(),
    sections: [
      { title: 'Affected services', rows: serviceRows, presentation: 'service-summary' as const },
      { title: 'Recommended next steps', rows: nextStepsRows },
      { title: 'Alert details', rows: alertDetailsRows, defaultCollapsed: true },
      { title: 'Affected targets', rows: targetRows, defaultCollapsed: true },
      { title: 'Collected evidence and limitations', rows: evidenceRows, defaultCollapsed: true },
      { title: 'Assessment and next checks', rows: assessmentRows, defaultCollapsed: true },
    ].filter((section) => section.rows.length > 0),
  };
}

export function buildSentinelIncidentReport(
  alerts: SentinelAlert[],
  webhook: GrafanaWebhookEvent,
  evidence: HomelabEvidence
): SentinelIncidentReport {
  if (alerts.length > 1) {
    return buildMultiAlertIncidentReport(alerts, webhook, evidence);
  }
  const alert = alerts[0];
  const alertName = alert?.labels.alertname || alert?.labels.alert || 'Grafana alert';
  const targetUrl = alert?.labels.instance || alert?.generatorURL || '';
  const targetMatch = parseSectionJson(evidence, 'container-target-match');
  const container = asRecord(targetMatch?.container);
  const hasExactContainerMatch = targetMatch?.match === 'exact' && Boolean(container);
  const reportedHost = alert?.labels.host || alert?.labels.hostKey || '';
  const host = typeof container?.hostKey === 'string'
    ? container.hostKey
    : reportedHost;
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
  if (host) targetRows.push(makeRow(
    hasExactContainerMatch ? 'Host' : 'Reported host',
    host,
    'verified',
    hasExactContainerMatch
      ? 'Exact Docker inventory match'
      : 'Grafana alert labels; not correlated to Docker inventory'
  ));
  if (containerName) targetRows.push(makeRow('Container', containerName, 'verified', 'Exact Docker inventory match'));
  if (typeof container?.id === 'string') targetRows.push(makeRow('Container ID', container.id, 'verified', 'Docker inventory'));
  if (image) targetRows.push(makeRow('Image', image, 'verified', 'Docker inventory'));
  if (state) targetRows.push(makeRow('Docker state', state, 'verified', 'Docker inventory'));
  if (statusText) targetRows.push(makeRow('Docker status', statusText, 'verified', 'Docker inventory'));
  if (health) targetRows.push(makeRow('Health status', health, 'caution', 'Docker inventory'));
  if (typeof container?.restartCount === 'number') {
    targetRows.push(makeRow('Restart count', String(container.restartCount), 'verified', 'Docker inventory'));
  }
  if (!hasExactContainerMatch) {
    const selection = evidence.sections.find((item) => item.name === 'container-log-selection');
    targetRows.push(makeRow(
      'Container match',
      selection?.content || 'No unique exact container match was recorded. Container-specific state and logs are unavailable.',
      'unknown',
      'Sentinel Docker inventory correlation'
    ));
  } else if (targetRows.length === 0) {
    targetRows.push(makeRow(
      'Container match',
      'No unique exact container match was recorded. Container-specific state and logs are unavailable.',
      'unknown',
      'Sentinel Docker inventory correlation'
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
  const inventoryDiagnostics = parseSectionJson(evidence, 'docker-inventory-diagnostics');
  if (inventoryDiagnostics) {
    const inventorySource = typeof inventoryDiagnostics.selectedSource === 'string'
      ? inventoryDiagnostics.selectedSource
      : 'unknown source';
    const containerCount = typeof inventoryDiagnostics.containerCount === 'number'
      ? inventoryDiagnostics.containerCount
      : undefined;
    const hostCount = typeof inventoryDiagnostics.hostCount === 'number'
      ? inventoryDiagnostics.hostCount
      : undefined;
    const inventoryStatus = typeof inventoryDiagnostics.inventoryStatus === 'string'
      ? inventoryDiagnostics.inventoryStatus
      : 'unknown';
    const fallbackStatus = typeof inventoryDiagnostics.containerListFallbackStatus === 'string'
      ? inventoryDiagnostics.containerListFallbackStatus
      : 'unknown';
    const hostStatuses = Array.isArray(inventoryDiagnostics.hosts)
      ? inventoryDiagnostics.hosts
          .map((value) => asRecord(value))
          .filter((value): value is JsonRecord => Boolean(value))
          .slice(0, 8)
          .map((value) => {
            const key = typeof value.hostKey === 'string' ? value.hostKey : 'unknown host';
            const status = typeof value.status === 'string' ? value.status : 'unknown status';
            const error = typeof value.errorCode === 'string' ? ` (${value.errorCode})` : '';
            return `${key}: ${status}${error}`;
          })
      : [];
    const inventoryErrors = Array.isArray(inventoryDiagnostics.inventoryErrors)
      ? inventoryDiagnostics.inventoryErrors.filter((value): value is string => typeof value === 'string').slice(0, 5)
      : [];
    const toolFailures = Array.isArray(inventoryDiagnostics.toolFailures)
      ? inventoryDiagnostics.toolFailures
          .map((value) => asRecord(value))
          .filter((value): value is JsonRecord => Boolean(value))
          .slice(0, 3)
          .map((value) => `${typeof value.tool === 'string' ? value.tool : 'tool'}: ${typeof value.detail === 'string' ? value.detail : 'failed'}`)
      : [];
    const details = [
      hostStatuses.length > 0 ? `Hosts: ${hostStatuses.join('; ')}.` : '',
      inventoryErrors.length > 0 ? `Inventory errors: ${inventoryErrors.join('; ')}.` : '',
      toolFailures.length > 0 ? `Tool failures: ${toolFailures.join('; ')}.` : '',
    ].filter(Boolean).join(' ');
    const summary = containerCount !== undefined
      ? `Selected ${inventorySource}: ${containerCount} container record(s) across ${hostCount ?? 'an unknown number of'} host record(s); inventory status ${inventoryStatus}. Container-list fallback: ${fallbackStatus}. ${details}`.trim()
      : `No usable Docker container inventory was selected. Container-list fallback: ${fallbackStatus}. ${details}`.trim();
    evidenceRows.push(makeRow(
      'Docker inventory collection',
      summary,
      containerCount && containerCount > 0 ? 'verified' : 'unknown',
      'Homelab MCP tool results'
    ));
  }
  const selection = evidence.sections.find((item) => item.name === 'container-log-selection');
  if (selection) {
    evidenceRows.push(makeRow(
      'Docker target match',
      selection.content,
      'unknown',
      'Sentinel exact-match policy'
    ));
  }
  const logs = evidence.sections.find((item) => item.name === 'get_docker_container_logs');
  if (logs) {
    let logResult: JsonRecord | undefined;
    if (!logs.content.startsWith('Tool failed:')) {
      try {
        logResult = asRecord(JSON.parse(logs.content));
      } catch {
        logResult = undefined;
      }
    }
    const logStatus = typeof logResult?.status === 'string' ? logResult.status.toLowerCase() : '';
    const errorCode = typeof logResult?.errorCode === 'string' ? logResult.errorCode : '';
    const logsAvailable = !logs.content.startsWith('Tool failed:') &&
      (logStatus === 'ok' || (!logStatus && typeof logResult?.logs === 'string'));
    const observation = logsAvailable
      ? 'Bounded container logs were retrieved for this exact target.'
      : logStatus === 'unavailable'
        ? `The bounded log tool responded, but logs were unavailable (${errorCode || 'no error code supplied'}).`
        : 'The bounded log request failed or returned no usable log payload.';
    evidenceRows.push(makeRow(
      'Container logs',
      observation,
      logsAvailable ? 'verified' : 'unknown',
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
    const reason = selection?.content || 'No container log request was recorded.';
    evidenceRows.push(makeRow(
      'Container logs',
      `Not collected. ${reason}`,
      'not_collected',
      'Sentinel collection policy'
    ));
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
