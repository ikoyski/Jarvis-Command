import assert from 'node:assert/strict';
import test from 'node:test';
import { DASHBOARD_SHORTCUT_REGISTRY } from '../src/webui/registry.ts';

test('direct dashboard shortcuts are deterministic and do not require an agent', () => {
  const directIds = DASHBOARD_SHORTCUT_REGISTRY
    .filter((dashboard) => dashboard.mode === 'direct')
    .map((dashboard) => dashboard.id);

  assert.deepEqual(directIds, ['cctv', 'home-assistant', 'host-telemetry', 'calendar', 'gmail', 'drive']);
});

test('infrastructure MCP dashboards remain agent-powered', () => {
  const agentIds = DASHBOARD_SHORTCUT_REGISTRY
    .filter((dashboard) => dashboard.mode === 'agent')
    .map((dashboard) => dashboard.id);

  assert.deepEqual(agentIds, ['proxmox', 'docker', 'media-stack']);
});
