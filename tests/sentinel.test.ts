import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeGrafanaWebhook } from '../server/sentinel/grafanaWebhook.ts';
import { ConnectivityMonitor } from '../server/sentinel/connectivityMonitor.ts';
import { SentinelService } from '../server/sentinel/service.ts';
import { findExactDockerContainerMatches } from '../server/sentinel/homelabInvestigator.ts';
import { validateTrustedInternalHomelabMcpUrl } from '../server/mcpManager.ts';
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
  assert.deepEqual(result.matchedHostLabels, ['host=util-pve', 'job=util-pve']);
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
});

test('Sentinel accepts only its fixed internal Docker Homelab MCP address', () => {
  assert.equal(
    validateTrustedInternalHomelabMcpUrl('http://homelab-management-mcp:8083/mcp').toString(),
    'http://homelab-management-mcp:8083/mcp'
  );
  for (const url of [
    'http://192.168.0.22:8083/mcp',
    'http://localhost:8083/mcp',
    'https://homelab-management-mcp:8083/mcp',
    'http://homelab-management-mcp:8084/mcp',
    'http://homelab-management-mcp:8083/admin',
    'http://homelab-management-mcp:8083/mcp?debug=1',
  ]) {
    assert.throws(() => validateTrustedInternalHomelabMcpUrl(url));
  }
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

test('Auto AI routing prefers Ollama Local when Sentinel reports internet offline', () => {
  const readiness = {
    claudeCliAvailable: true,
    claudeCliVersion: 'installed',
    ollamaLocalConfigured: true,
    ollamaLocalModel: 'qwen3.5:0.8b',
    ollamaCloudConfigured: true,
    ollamaCloudModel: 'gemma4:31b',
    openRouterConfigured: true,
    openRouterModel: 'openrouter/free',
    anthropicApiConfigured: true,
    geminiConfigured: true,
  };
  assert.equal(
    resolveAutoProviderCandidate(readiness, ['openrouter-claude'], 'offline'),
    'Ollama Local Agent (qwen3.5:0.8b)'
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
