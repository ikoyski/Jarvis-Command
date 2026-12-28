import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeGrafanaWebhook } from '../server/sentinel/grafanaWebhook.ts';
import { normalizePlayframeWebhook } from '../server/sentinel/playframeWebhook.ts';
import { ConnectivityMonitor } from '../server/sentinel/connectivityMonitor.ts';
import { SentinelService } from '../server/sentinel/service.ts';
import { findExactDockerContainerMatches, normalizeDockerContainerInventory } from '../server/sentinel/homelabInvestigator.ts';
import { buildSentinelIncidentReport } from '../server/sentinel/report.ts';
import { formatSentinelReportTimestamp } from '../src/utils/sentinelReportFormatting.ts';
import { getConfiguredTrustedInternalMcpRoutes, getConfiguredTrustedInternalMcpUrls, isTrustedInternalMcpUrl, validateExternalUrl } from '../server/mcpManager.ts';
import { resolveAutoProviderCandidate } from '../server/agentOrchestrator.ts';

const firingWebhook = () => normalizeGrafanaWebhook({
  status: 'firing',
  receiver: 'Jarvis Sentinel',
  groupKey: '{}:{alertname="ContainerDown"}',
  commonLabels: { alertname: 'ContainerDown', severity: 'critical' },
  commonAnnotations: { summary: 'Jenkins container is unavailable' },
  alerts: [{
    status: 'firing',
    fingerprint: 'jenkins-container-down',
    labels: { alertname: 'ContainerDown', hostKey: 'util-pve', container: 'jenkins' },
    annotations: { summary: 'Container is not running' },
    startsAt: '2026-12-09T00:00:00Z',
    values: { A: 0 },
  }],
});

test('Grafana webhook normalization accepts firing alerts and bounds untrusted fields', () => {
  const webhook = firingWebhook();
  assert.equal(webhook.status, 'firing');
  assert.equal(webhook.alerts.length, 1);
  assert.equal(webhook.alerts[0].fingerprint, 'jenkins-container-down');
  assert.equal(webhook.alerts[0].labels.container, 'jenkins');
  assert.equal(webhook.alerts[0].startsAt, '2026-12-09T00:00:00.000Z');
  assert.throws(() => normalizeGrafanaWebhook({ status: 'pending', alerts: [] }), /status must be firing or resolved/i);
  assert.throws(() => normalizeGrafanaWebhook({ status: 'firing', alerts: [] }), /at least one alert/i);
});

test('Sentinel matches app labels to stopped containers with exact host scoping', () => {
  const webhook = normalizeGrafanaWebhook({
    status: 'firing',
    alerts: [{
      status: 'firing',
      fingerprint: 'zipkin-down',
      labels: { alertname: 'ServiceDown', app: 'zipkin', host: 'util-pve', job: 'util-pve' },
      annotations: { summary: 'Zipkin health probe failed' },
      startsAt: '2026-12-10T01:37:50Z',
    }],
  });
  const result = findExactDockerContainerMatches(webhook.alerts[0], {
    containers: [
      { hostKey: 'util-pve', name: 'zipkin', state: 'exited', status: 'Exited (0) 2 minutes ago' },
      { hostKey: 'media-pve', name: 'zipkin', state: 'running', status: 'Up 2 days' },
      { hostKey: 'util-pve', name: 'zipkin-sidecar', state: 'running', status: 'Up 2 days' },
    ],
  });

  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].name, 'zipkin');
  assert.equal(result.matches[0].hostKey, 'util-pve');
  assert.equal(result.matches[0].state, 'exited');
  assert.deepEqual(result.matchedTargetLabels, ['app=zipkin']);
  assert.deepEqual(result.matchedHostLabels, ['host=util-pve']);
});

test('Sentinel refuses fuzzy or ambiguous container matches', () => {
  const webhook = normalizeGrafanaWebhook({
    status: 'firing',
    alerts: [{
      status: 'firing',
      fingerprint: 'ambiguous-container',
      labels: { alertname: 'ServiceDown', app: 'zipkin' },
      annotations: {},
      startsAt: '2026-12-10T01:37:50Z',
    }],
  });
  const fuzzyOnly = findExactDockerContainerMatches(webhook.alerts[0], {
    containers: [{ hostKey: 'util-pve', name: 'zipkin-sidecar', state: 'running' }],
  });
  assert.equal(fuzzyOnly.matches.length, 0);

  const ambiguous = findExactDockerContainerMatches(webhook.alerts[0], {
    containers: [
      { hostKey: 'util-pve', name: 'zipkin', state: 'exited' },
      { hostKey: 'media-pve', name: 'zipkin', state: 'running' },
    ],
  });
  assert.equal(ambiguous.matches.length, 2);

  const hostMismatch = findExactDockerContainerMatches(
    normalizeGrafanaWebhook({
      status: 'firing',
      alerts: [{
        status: 'firing',
        fingerprint: 'zipkin-host-mismatch',
        labels: { alertname: 'ServiceDown', app: 'zipkin', host: 'util-pve' },
        annotations: {},
        startsAt: '2026-12-10T01:37:50Z',
      }],
    }).alerts[0],
    { containers: [{ hostKey: 'util-pve.local', name: 'zipkin', state: 'exited' }] }
  );
  assert.equal(hostMismatch.nameMatches.length, 1);
  assert.equal(hostMismatch.matches.length, 0);
  assert.deepEqual(
    normalizeDockerContainerInventory({ status: 'ok', items: [{ hostKey: 'util-pve', name: 'zipkin' }] }),
    { status: 'ok', items: [{ hostKey: 'util-pve', name: 'zipkin' }], containers: [{ hostKey: 'util-pve', name: 'zipkin' }] }
  );
});

test('Sentinel report attributes an unmatched host to Grafana instead of Docker inventory', () => {
  const webhook = normalizeGrafanaWebhook({
    status: 'firing',
    alerts: [{
      status: 'firing',
      fingerprint: 'zipkin-host-label-only',
      labels: { alertname: 'ServiceDown', app: 'zipkin', host: 'util-pve' },
      annotations: {},
      startsAt: '2026-12-10T01:50:50Z',
    }],
  });
  const report = buildSentinelIncidentReport(webhook.alerts, webhook, {
    available: true,
    sections: [
      {
        name: 'docker-inventory-diagnostics',
        content: JSON.stringify({
          selectedSource: 'get_docker_inventory',
          inventoryStatus: 'ok',
          hostCount: 2,
          containerCount: 4,
          containerListFallbackStatus: 'not_needed',
        }),
      },
      {
        name: 'container-log-selection',
        content: 'The exact container name matched [app=zipkin], but none of those records matched the alert host labels [host=util-pve]. Inventory host key(s) for that container: [util-pve.local]. No host-fuzzy match or log request was made.',
      },
    ],
  });
  const rows = report.sections.flatMap((section) => section.rows);
  const host = rows.find((item) => item.label === 'Reported host');
  const target = rows.find((item) => item.label === 'Docker target match');

  assert.equal(host?.value, 'util-pve');
  assert.equal(host?.source, 'Grafana alert labels; not correlated to Docker inventory');
  assert.doesNotMatch(host?.source || '', /Exact Docker inventory match/);
  assert.match(target?.value || '', /util-pve\.local/);
  assert.equal(target?.status, 'unknown');
});

test('Sentinel report does not claim unavailable Docker logs were retrieved', () => {
  const webhook = firingWebhook();
  const report = buildSentinelIncidentReport(webhook.alerts, webhook, {
    available: true,
    sections: [{
      name: 'get_docker_container_logs',
      content: JSON.stringify({
        status: 'unavailable',
        hostKey: 'util-pve',
        containerName: 'zipkin',
        errorCode: 'unsupported_logging_driver',
      }),
    }],
  });
  const logs = report.sections.flatMap((section) => section.rows)
    .find((item) => item.label === 'Container logs');
  assert.equal(logs?.status, 'unknown');
  assert.match(logs?.value || '', /unsupported_logging_driver/);
  assert.doesNotMatch(logs?.value || '', /were retrieved/i);
});

test('Sentinel incident report separates verified facts from unsupported causes', () => {
  const webhook = normalizeGrafanaWebhook({
    status: 'firing',
    alerts: [{
      status: 'firing',
      fingerprint: 'zipkin-down',
      labels: {
        alertname: 'Service(s) Down',
        app: 'zipkin',
        host: 'util-pve',
        job: 'util-pve',
        instance: 'http://192.168.0.22:9411/health',
      },
      annotations: { summary: 'Zipkin health probe failed' },
      startsAt: '2026-12-10T01:50:50Z',
      values: { A: 0, C: 1 },
    }],
  });
  const evidence = {
    available: true,
    sections: [
      {
        name: 'get_homelab_capabilities',
        content: JSON.stringify({
          integrations: {
            proxmox: { connectivityChecked: false },
            portainer: { connectivityChecked: false },
          },
        }),
      },
      {
        name: 'get_proxmox_inventory',
        content: JSON.stringify({ guests: [{ name: 'util-pve', memoryUsagePercent: 93 }] }),
      },
      {
        name: 'container-target-match',
        content: JSON.stringify({
          match: 'exact',
          matchedAlertLabels: ['app=zipkin'],
          matchedHostLabels: ['host=util-pve'],
          container: {
            hostKey: 'util-pve',
            name: 'zipkin',
            id: 'ef91fea16e5fc773f9832c32262b3a88a4e11c9f47bb399824bde113cca4db34',
            state: 'exited',
            status: 'Exited (143) 3 minutes ago',
            health: 'unhealthy',
            image: 'openzipkin/zipkin:latest',
            exitCode: 143,
            oomKilled: false,
          },
        }),
      },
      { name: 'get_docker_container_logs', content: JSON.stringify({ tail: 80, logs: 'deprecated sun.misc.Unsafe warning' }) },
      { name: 'container-stats', content: 'Live stats were skipped for "zipkin" because its Docker state is "exited".' },
    ],
  };

  const report = buildSentinelIncidentReport(webhook.alerts, webhook, evidence);
  const rows = report.sections.flatMap((section) => section.rows);
  const row = (label: string) => rows.find((item) => item.label === label);

  assert.equal(report.status, 'firing');
  assert.match(row('Docker state')?.value || '', /exited/i);
  assert.match(row('Container ID')?.value || '', /^ef91/);
  assert.match(row('Exit code interpretation')?.value || '', /does not identify who initiated it or why/i);
  assert.equal(row('Exit code interpretation')?.status, 'caution');
  assert.match(row('Underlying cause')?.value || '', /Undetermined/i);
  assert.equal(row('Underlying cause')?.status, 'unknown');
  assert.match(row('proxmox connectivity')?.value || '', /reachability is unknown/i);
  assert.doesNotMatch(row('proxmox connectivity')?.value || '', /unreachable/i);
  assert.match(row('Reported memory usage')?.value || '', /util-pve: 93%.*does not prove an OOM kill/i);
  assert.match(row('Container logs')?.value || '', /retrieved/i);
  assert.equal(row('Live container stats')?.status, 'not_collected');
});

test('Sentinel multi-alert report keeps every alert correlated to its own Docker evidence', () => {
  const applications = ['bazarr', 'radarr', 'qbittorrent', 'lidarr', 'sonarr', 'prowlarr'];
  const webhook = normalizeGrafanaWebhook({
    status: 'firing',
    receiver: 'Jarvis Sentinel',
    groupKey: 'media-pve-service-down',
    alerts: applications.map((app, index) => ({
      status: 'firing',
      fingerprint: 'service-down-' + app,
      labels: {
        alertname: 'Service Down',
        app,
        host: 'media-pve',
        job: 'media-pve',
        instance: 'http://192.168.0.23:' + (6700 + index) + '/',
      },
      annotations: { summary: 'media-pve / ' + app + ' is down' },
      startsAt: '2026-12-20T00:00:00Z',
      values: { A: 0, C: 1 },
    })),
  });

  const evidence = {
    available: true,
    sections: [
      {
        name: 'docker-inventory-diagnostics',
        content: JSON.stringify({
          selectedSource: 'get_docker_inventory',
          inventoryStatus: 'ok',
          hostCount: 1,
          containerCount: applications.length,
          containerListFallbackStatus: 'not_needed',
        }),
      },
      ...applications.map((app) => ({
        name: 'container-target-match',
        alertFingerprint: 'service-down-' + app,
        content: JSON.stringify({
          match: 'exact',
          container: {
            hostKey: 'media-pve',
            name: app,
            state: 'exited',
            status: 'Exited (137) 10 minutes ago',
            exitCode: 137,
            restartCount: 0,
          },
        }),
      })),
      ...applications.slice(0, 3).map((app) => ({
        name: 'get_docker_container_logs',
        alertFingerprint: 'service-down-' + app,
        content: JSON.stringify({ status: 'ok', logs: app + ' test log' }),
      })),
      ...applications.slice(3).map((app) => ({
        name: 'container-log-selection',
        alertFingerprint: 'service-down-' + app,
        content: 'The exact container target was matched. Bounded logs were not collected because the per-investigation log limit of 3 targets was reached.',
      })),
      ...applications.map((app) => ({
        name: 'container-stats',
        alertFingerprint: 'service-down-' + app,
        content: 'Live stats were skipped for "' + app + '" on "media-pve" because its Docker state is "exited".',
      })),
    ],
  };

  const report = buildSentinelIncidentReport(webhook.alerts, webhook, evidence);
  const rows = report.sections.flatMap((section) => section.rows);
  const row = (label: string) => rows.find((item) => item.label === label);
  const targetNames = ['Bazarr', 'Radarr', 'Qbittorrent', 'Lidarr', 'Sonarr', 'Prowlarr'];

  assert.equal(webhook.alerts.length, 6);
  assert.match(report.subtitle, /^6 alerts/);
  for (const [index, app] of applications.entries()) {
    const targetName = targetNames[index];
    assert.ok(row(targetName + ' — Alert'), 'missing alert details for ' + app);
    assert.equal(row(targetName + ' — Container')?.value, app);
    assert.equal(row(targetName + ' — Docker state')?.value, 'exited');
    assert.equal(row(targetName + ' — Target correlation')?.status, 'verified');
  }
  for (const app of applications.slice(0, 3)) {
    const targetName = targetNames[applications.indexOf(app)];
    assert.equal(row(targetName + ' — Container logs')?.status, 'verified');
  }
  for (const app of applications.slice(3)) {
    const targetName = targetNames[applications.indexOf(app)];
    assert.equal(row(targetName + ' — Container logs')?.status, 'not_collected');
    assert.match(row(targetName + ' — Container logs')?.value || '', /log limit of 3 targets/i);
  }
  const serviceSection = report.sections[0];
  assert.equal(serviceSection.title, 'Affected services');
  assert.equal(serviceSection.presentation, 'service-summary');
  assert.deepEqual(serviceSection.rows.map((item) => item.label), targetNames);
  assert.match(serviceSection.rows[0].value, /Stopped/);
  assert.equal(serviceSection.rows[0].source, 'media-pve');
  assert.equal(serviceSection.rows[0].status, 'caution');
  assert.equal(report.sections.find((section) => section.title === 'Alert details')?.defaultCollapsed, true);
  assert.equal(report.sections.find((section) => section.title === 'Collected evidence and limitations')?.defaultCollapsed, true);
  assert.match(report.summary, /matched 6 of 6 targets/i);
  assert.match(report.summary, /6 exited/i);
});

test('Sentinel labels Proxmox guest memory readings with guest names and VMIDs', () => {
  const webhook = firingWebhook();
  const report = buildSentinelIncidentReport(webhook.alerts, webhook, {
    available: true,
    sections: [{
      name: 'get_proxmox_inventory',
      content: JSON.stringify({
        nodes: [{
          id: 999,
          name: 'pve',
          memoryUsagePercent: 89.8,
          guests: [
            { vmid: 101, name: 'util-pve', memoryUsagePercent: 91.6 },
            { name: 'dev-pve', memoryUsagePercent: 5.4 },
          ],
        }],
      }),
    }],
  });

  const memoryRows = report.sections.flatMap((section) => section.rows)
    .filter((item) => item.label === 'Reported memory usage');
  assert.ok(memoryRows.some((item) => item.value.includes('util-pve (VMID 101): 91.6%')));
  assert.ok(memoryRows.some((item) => item.value.includes('dev-pve: 5.4%')));
  assert.ok(memoryRows.every((item) => !item.value.includes('VMID 999')));
  assert.ok(memoryRows.some((item) => /pve: 89.8%/.test(item.value)));
  assert.ok(memoryRows.every((item) => !/^guests:/.test(item.value)));
});

test('Sentinel report timestamps use an explicit shared timezone', () => {
  const formatted = formatSentinelReportTimestamp('2026-12-10T02:04:50.000Z', 'UTC', 'en-US');
  assert.match(formatted, /Dec 10, 2026/);
  assert.match(formatted, /2:04:50 AM/);
  assert.match(formatted, /UTC/);
  assert.equal(formatSentinelReportTimestamp('not-a-timestamp', 'UTC', 'en-US'), 'not-a-timestamp');
});

test('Sentinel report flags contradictory Docker state fields', () => {
  const webhook = firingWebhook();
  const report = buildSentinelIncidentReport(webhook.alerts, webhook, {
    available: true,
    sections: [{
      name: 'container-target-match',
      content: JSON.stringify({
        match: 'exact',
        container: {
          hostKey: 'util-pve',
          name: 'jenkins',
          state: 'exited',
          running: true,
          status: 'Up 2 minutes',
        },
      }),
    }],
  });
  const finding = report.sections.flatMap((section) => section.rows)
    .find((item) => item.label === 'Docker state consistency');
  assert.match(finding?.value || '', /fields disagree/i);
  assert.equal(finding?.status, 'caution');
});

test('trusted internal MCP routes are loaded from URL-only JSON objects and trust exact URLs only', () => {
  const configured = `[
    {
      "url": "https://homelab-mcp.ikoyski.top/mcp"
    },
    {
      "url": "https://api.ikoyski.top/kanban-mcp/mcp"
    },
    {
      "url": "http://192.168.0.50:8080/mcp"
    }
  ]`;
  assert.deepEqual(
    getConfiguredTrustedInternalMcpRoutes(configured),
    [
      { url: 'https://homelab-mcp.ikoyski.top/mcp' },
      { url: 'https://api.ikoyski.top/kanban-mcp/mcp' },
      { url: 'http://192.168.0.50:8080/mcp' },
    ]
  );
  assert.deepEqual(
    getConfiguredTrustedInternalMcpUrls(configured),
    [
      'https://homelab-mcp.ikoyski.top/mcp',
      'https://api.ikoyski.top/kanban-mcp/mcp',
      'http://192.168.0.50:8080/mcp',
    ]
  );

  assert.equal(isTrustedInternalMcpUrl('https://homelab-mcp.ikoyski.top/mcp', configured), true);
  assert.equal(isTrustedInternalMcpUrl('http://192.168.0.50:8080/mcp', configured), true);
  assert.equal(isTrustedInternalMcpUrl('https://api.ikoyski.top/kanban-mcp/other', configured), false);
  assert.equal(isTrustedInternalMcpUrl('https://api.ikoyski.top/kanban-mcp/mcp?debug=1', configured), false);
  assert.equal(isTrustedInternalMcpUrl('https://unlisted.example/mcp', configured), false);
  assert.deepEqual(getConfiguredTrustedInternalMcpRoutes('').map((route) => route.url), []);
  assert.throws(() => getConfiguredTrustedInternalMcpRoutes('not-json'), /valid JSON array/i);
  assert.throws(() => getConfiguredTrustedInternalMcpRoutes('{"url":"https://example.com/mcp"}'), /JSON array/i);
  assert.throws(() => getConfiguredTrustedInternalMcpRoutes('[{}]'), /non-empty URL/i);
  assert.throws(() => getConfiguredTrustedInternalMcpRoutes('[{"url":"https://example.com/mcp","foo":"bar"}]'), /unsupported fields/i);

  // The normal remote-MCP validator remains restrictive for unlisted URLs.
  assert.throws(() => validateExternalUrl('http://192.168.0.50:8080/mcp'));
});

test('connectivity monitor requires consecutive failures and successes before switching state', async () => {
  let online = false;
  const monitor = new ConnectivityMonitor(async () => online, 1000, 100, 2, 2);

  assert.equal(await monitor.checkNow(), 'offline');
  assert.equal(await monitor.checkNow(), 'offline');

  online = true;
  assert.equal(await monitor.checkNow(), 'offline');
  assert.equal(await monitor.checkNow(), 'online');

  const snapshot = monitor.getSnapshot();
  assert.equal(snapshot.consecutiveFailures, 0);
  assert.equal(snapshot.consecutiveSuccesses, 2);
  monitor.stop();
});

test('Auto AI routing honors the saved local provider priority when Sentinel reports internet offline', () => {
  const readiness = {
    claudeCliAvailable: true,
    claudeCliVersion: 'installed',
    ollamaConfigured: true,
    ollamaWorkers: [
      {
        id: 'ai-pve-cpu',
        name: 'ai-pve CPU',
        kind: 'local' as const,
        baseUrl: 'http://192.168.0.29:11434',
        model: 'qwen3:0.6b',
        configured: true,
      },
    ],
    openRouterConfigured: true,
    openRouterModel: 'openrouter/free',
    anthropicApiConfigured: true,
    geminiConfigured: true,
  };
  assert.equal(
    resolveAutoProviderCandidate(readiness, ['ollama-worker:ai-pve-cpu', 'claude-code-cli'], 'offline'),
    'Ollama Agent (ai-pve CPU · qwen3:0.6b)'
  );
});

test('Sentinel suppresses duplicate firing alerts while an investigation is running', async () => {
  let investigationCount = 0;
  const events: Array<{ status: string }> = [];
  let releaseInvestigation: (() => void) | undefined;
  const blocked = new Promise<void>((resolve) => { releaseInvestigation = resolve; });
  const service = new SentinelService(
    async () => {
      investigationCount += 1;
      await blocked;
      return { text: 'Jenkins is stopped.', engineUsed: 'Ollama Local Agent' };
    },
    (event) => events.push({ status: event.status })
  );

  const first = service.enqueue(firingWebhook());
  const duplicate = service.enqueue(firingWebhook());
  assert.equal(first.accepted, true);
  assert.equal(first.queuedAlerts, 1);
  assert.equal(duplicate.accepted, true);
  assert.equal(duplicate.duplicates, 1);

  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(investigationCount, 1);
  assert.ok(events.some((event) => event.status === 'investigating'));
  releaseInvestigation?.();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.ok(events.some((event) => event.status === 'diagnosed'));
});


test('Sentinel notifications prefer application labels and omit probe endpoints', async () => {
  const events: Array<{ status: string; text: string }> = [];
  const webhook = normalizeGrafanaWebhook({
    status: 'resolved',
    alerts: [{
      status: 'resolved',
      fingerprint: 'jarvis-health-resolved',
      labels: {
        alertname: 'Service(s) Down',
        job: 'jarvis-command',
        host: 'dev-pve',
        instance: 'http://192.168.0.21:8087/actuator/health',
      },
    }],
  });
  const service = new SentinelService(
    async () => ({ text: 'No investigation expected for resolved alerts.' }),
    (event) => events.push({ status: event.status, text: event.text })
  );

  service.enqueue(webhook);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(events.length, 1);
  assert.equal(events[0].status, 'resolved');
  assert.match(events[0].text, /Service\(s\) Down — Jarvis Command/);
  assert.doesNotMatch(events[0].text, /https?:\/\//i);
  assert.doesNotMatch(events[0].text, /dev-pve/);
});

test('Sentinel notifications use app/service labels without instance URLs', async () => {
  const events: Array<{ text: string }> = [];
  const webhook = normalizeGrafanaWebhook({
    status: 'resolved',
    alerts: [{
      status: 'resolved',
      fingerprint: 'zipkin-health-resolved',
      labels: {
        alertname: 'Service(s) Down',
        app: 'zipkin',
        instance: 'http://192.168.0.22:9411/health',
      },
    }],
  });
  const service = new SentinelService(
    async () => ({ text: 'No investigation expected for resolved alerts.' }),
    (event) => events.push({ text: event.text })
  );

  service.enqueue(webhook);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.match(events[0].text, /Service\(s\) Down — Zipkin/);
  assert.doesNotMatch(events[0].text, /https?:\/\//i);
});



test('Playframe webhook accepts completed and failed production events with bounded fields', () => {
  const completed = normalizePlayframeWebhook({
    event_id: 'playframe:job-123:render-456:completed',
    status: 'completed',
    title: 'Playframe export ready',
    text: 'Your MLBB export is ready.',
    job_id: 'a'.repeat(24),
    render_id: 'b'.repeat(32),
    output_file: 'job/render/export.mp4',
  });
  assert.equal(completed.status, 'completed');
  assert.equal(completed.text, 'Your MLBB export is ready.');
  assert.equal(completed.job_id, 'a'.repeat(24));
  assert.equal(completed.render_id, 'b'.repeat(32));

  const failed = normalizePlayframeWebhook({
    event_id: 'playframe:job-123:autonomous-failed:1',
    status: 'failed',
    title: 'Playframe needs attention',
    text: 'Your recording could not be processed.',
  });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.output_file, undefined);
});

test('Playframe webhook rejects malformed events and strips control characters', () => {
  assert.throws(() => normalizePlayframeWebhook(null), /JSON object/i);
  assert.throws(() => normalizePlayframeWebhook({
    event_id: '../outside',
    status: 'completed',
    title: 'Export',
    text: 'Ready',
  }), /event_id is missing or invalid/i);
  assert.throws(() => normalizePlayframeWebhook({
    event_id: 'job-123',
    status: 'queued',
    title: 'Export',
    text: 'Ready',
  }), /status must be completed or failed/i);
  assert.throws(() => normalizePlayframeWebhook({
    event_id: 'job-123',
    status: 'completed',
    title: 'Export',
    text: '   ',
  }), /requires a title and notification text/i);

  const result = normalizePlayframeWebhook({
    event_id: 'job-456',
    status: 'completed',
    title: 'Export\u0000 ready',
    text: 'Your export\u0007 is ready.',
    output_file: 'folder/'.repeat(100),
  });
  assert.equal(result.title, 'Export ready');
  assert.equal(result.text, 'Your export is ready.');
  assert.equal(result.output_file?.length, 512);
});
