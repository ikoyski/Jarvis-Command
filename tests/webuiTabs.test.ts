import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HomeEntity, WebUiPayload } from '../src/types/assistant.ts';
import { filterHomeEntitiesForView } from '../src/webui/homeFilters.ts';
import {
  HOME_WEBUI_TAB,
  MAX_WEBUI_TABS,
  addOrUpdateWebUiTab,
  closeWebUiTab,
  getWebUiTabId,
  type WebUiTab,
} from '../src/webui/tabs.ts';

function analyticsView(title: string, value: string): WebUiPayload {
  return {
    kind: 'analytics_dashboard',
    title,
    subtitle: 'Test dashboard',
    kpis: [{ label: 'Status', value }],
    series: [],
    seriesLabel: 'Test series',
    tableHeaders: [],
    tableRows: [],
  };
}

function homeEntity(entityId: string, room: string, domain: string): HomeEntity {
  return { entityId, name: entityId, room, domain, state: 'off', attributes: {} };
}

test('WebUI tab state always pins a non-closable homepage first', () => {
  const afterOpen = addOrUpdateWebUiTab([HOME_WEBUI_TAB], analyticsView('Proxmox Dashboard', 'Healthy'));
  assert.equal(afterOpen[0].id, HOME_WEBUI_TAB.id);
  assert.equal(afterOpen[0].closable, false);
  assert.equal(afterOpen.length, 2);

  const afterAttemptedClose = closeWebUiTab(afterOpen, afterOpen[1].id, HOME_WEBUI_TAB.id);
  assert.equal(afterAttemptedClose.tabs[0].id, HOME_WEBUI_TAB.id);
  assert.ok(afterAttemptedClose.tabs.some((tab) => tab.id === afterOpen[1].id));
});

test('opening an existing view updates its existing tab identity', () => {
  const firstTabs = addOrUpdateWebUiTab([HOME_WEBUI_TAB], analyticsView('Docker Dashboard', '3 running'));
  const updatedTabs = addOrUpdateWebUiTab(firstTabs, analyticsView('Docker Dashboard', '4 running'));
  assert.equal(updatedTabs.length, 2);
  assert.equal(updatedTabs[1].payload?.kind, 'analytics_dashboard');
  assert.equal(updatedTabs[1].payload?.kind === 'analytics_dashboard' ? updatedTabs[1].payload.kpis[0].value : '', '4 running');
});

test('Home Assistant Area/domain filters are case-insensitive and do not mutate source entities', () => {
  const entities = [
    homeEntity('switch.first_floor_lights', 'First Floor', 'switch'),
    homeEntity('light.first_floor_altar', 'First Floor', 'light'),
    homeEntity('switch.third_floor_lights', 'Third Floor', 'switch'),
  ];
  const filtered = filterHomeEntitiesForView(entities, ' first floor ', 'switches');
  assert.deepEqual(filtered.map((entity) => entity.entityId), ['switch.first_floor_lights']);
  assert.equal(entities.length, 3);
  assert.equal(filterHomeEntitiesForView(entities, undefined, 'lights').length, 1);
  assert.equal(filterHomeEntitiesForView(entities).length, 3);
});

test('closing an active tab selects its nearest previous neighbor and retains homepage', () => {
  const first = analyticsView('PVE Dashboard', 'Healthy');
  const second = analyticsView('Docker Dashboard', 'Running');
  const firstTabId = getWebUiTabId(first);
  const secondTabId = getWebUiTabId(second);
  const tabs = addOrUpdateWebUiTab(addOrUpdateWebUiTab([HOME_WEBUI_TAB], first), second);

  const closed = closeWebUiTab(tabs, secondTabId, secondTabId);
  assert.equal(closed.activeTabId, firstTabId);
  assert.deepEqual(closed.tabs.map((tab) => tab.id), [HOME_WEBUI_TAB.id, firstTabId]);

  const closedLast = closeWebUiTab(closed.tabs, firstTabId, firstTabId);
  assert.equal(closedLast.activeTabId, HOME_WEBUI_TAB.id);
  assert.deepEqual(closedLast.tabs.map((tab) => tab.id), [HOME_WEBUI_TAB.id]);
});

test('view tabs are bounded without evicting the pinned homepage', () => {
  let tabs: WebUiTab[] = [HOME_WEBUI_TAB];
  for (let index = 1; index <= MAX_WEBUI_TABS + 3; index += 1) {
    tabs = addOrUpdateWebUiTab(tabs, analyticsView('Dashboard ' + index, String(index)));
  }
  assert.equal(tabs.length, MAX_WEBUI_TABS);
  assert.equal(tabs[0].id, HOME_WEBUI_TAB.id);
});
