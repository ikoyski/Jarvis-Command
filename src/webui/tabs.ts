import type { WebUiPayload } from '../types/assistant.ts';
import { WEBUI_VIEW_REGISTRY, type WebUiViewKind } from './registry.ts';

export const HOME_WEBUI_TAB_ID = 'webui-home';
export const MAX_WEBUI_TABS = 8;

export interface WebUiTab {
  id: string;
  kind: 'home' | WebUiViewKind;
  title: string;
  payload: WebUiPayload | null;
  closable: boolean;
}

export const HOME_WEBUI_TAB: WebUiTab = {
  id: HOME_WEBUI_TAB_ID,
  kind: 'home',
  title: 'WebUI Homepage',
  payload: null,
  closable: false,
};

function getViewIdentity(payload: WebUiPayload): string {
  switch (payload.kind) {
    case 'home_dashboard':
      return [payload.areaFilter?.trim().toLocaleLowerCase() || 'all-areas', payload.entityTypeFilter || 'all-types'].join(':');
    case 'cctv_viewer': {
      const selectedCameras = [...payload.selectedCameras].sort();
      return [payload.siteFilter, payload.focusedCamera || '', ...selectedCameras].join(':');
    }
    case 'web_embed':
      return payload.url;
    default:
      return payload.title.trim().toLocaleLowerCase();
  }
}

/** Stable identity lets repeated requests refresh/focus a view instead of duplicating tabs. */
export function getWebUiTabId(payload: WebUiPayload): string {
  return `webui:${payload.kind}:${getViewIdentity(payload)}`;
}

export function createWebUiTab(payload: WebUiPayload): WebUiTab {
  const definition = WEBUI_VIEW_REGISTRY[payload.kind];
  return {
    id: getWebUiTabId(payload),
    kind: payload.kind,
    title: payload.title.trim() || definition.label,
    payload,
    closable: true,
  };
}

/** Keep the pinned home tab first and cap tab growth without ever evicting it. */
export function addOrUpdateWebUiTab(tabs: WebUiTab[], payload: WebUiPayload): WebUiTab[] {
  const homeTab = tabs.find((tab) => tab.id === HOME_WEBUI_TAB_ID) || HOME_WEBUI_TAB;
  const otherTabs = tabs.filter((tab) => tab.id !== HOME_WEBUI_TAB_ID);
  const viewTab = createWebUiTab(payload);
  const existingIndex = otherTabs.findIndex((tab) => tab.id === viewTab.id);

  if (existingIndex >= 0) {
    otherTabs[existingIndex] = viewTab;
  } else {
    otherTabs.push(viewTab);
  }

  return [homeTab, ...otherTabs.slice(-(MAX_WEBUI_TABS - 1))];
}

export function closeWebUiTab(
  tabs: WebUiTab[],
  activeTabId: string,
  closingTabId: string
): { tabs: WebUiTab[]; activeTabId: string } {
  const homeTab = tabs.find((tab) => tab.id === HOME_WEBUI_TAB_ID) || HOME_WEBUI_TAB;
  if (closingTabId === HOME_WEBUI_TAB_ID) {
    return { tabs: [homeTab, ...tabs.filter((tab) => tab.id !== HOME_WEBUI_TAB_ID)], activeTabId };
  }

  const closingIndex = tabs.findIndex((tab) => tab.id === closingTabId);
  if (closingIndex < 0) {
    return { tabs: [homeTab, ...tabs.filter((tab) => tab.id !== HOME_WEBUI_TAB_ID)], activeTabId };
  }

  const nextTabs = [homeTab, ...tabs.filter((tab) => tab.id !== HOME_WEBUI_TAB_ID && tab.id !== closingTabId)];
  const activeStillExists = nextTabs.some((tab) => tab.id === activeTabId);
  const fallbackIndex = Math.max(0, Math.min(closingIndex - 1, nextTabs.length - 1));
  return {
    tabs: nextTabs,
    activeTabId: activeStillExists ? activeTabId : nextTabs[fallbackIndex]?.id || HOME_WEBUI_TAB_ID,
  };
}
