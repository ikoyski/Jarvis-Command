import assert from 'node:assert/strict';
import test from 'node:test';
import { DASHBOARD_SHORTCUT_REGISTRY } from '../src/webui/registry.ts';

test('direct dashboard shortcuts are deterministic and do not require an agent', () => {
  const directIds = DASHBOARD_SHORTCUT_REGISTRY
    .filter((dashboard) => dashboard.mode === 'direct')
    .map((dashboard) => dashboard.id);

  assert.deepEqual(directIds, ['cctv', 'home-assistant', 'host-telemetry']);
});

test('remote MCP dashboards remain agent-powered until direct adapters exist', () => {
  const agentIds = DASHBOARD_SHORTCUT_REGISTRY
    .filter((dashboard) => dashboard.mode === 'agent')
    .map((dashboard) => dashboard.id);

  assert.deepEqual(agentIds, ['calendar', 'gmail', 'drive', 'proxmox', 'docker', 'media-stack']);
});
