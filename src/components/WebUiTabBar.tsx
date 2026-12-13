import { Home, X } from 'lucide-react';
import type { WebUiTab } from '../webui/tabs.ts';

interface WebUiTabBarProps {
  tabs: WebUiTab[];
  activeTabId: string;
  unreadTabIds: string[];
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
}

export function WebUiTabBar({ tabs, activeTabId, unreadTabIds, onSelect, onClose }: WebUiTabBarProps) {
  return (
    <nav aria-label="WebUI tabs" className="flex items-center gap-1.5 overflow-x-auto pb-0.5 min-w-0 shrink-0">
      {tabs.map((tab) => {
        const isActive = tab.id === activeTabId;
        const isUnread = unreadTabIds.includes(tab.id);
        return (
          <div
            key={tab.id}
            className={`inline-flex items-center gap-1 rounded-md border shrink-0 transition-colors ${
              isActive ? 'ui-accent-soft' : 'ui-surface ui-text-muted'
            }`}
          >
            <button
              type="button"
              aria-current={isActive ? 'page' : undefined}
              aria-label={isUnread ? `${tab.title}, unread update` : tab.title}
              onClick={() => onSelect(tab.id)}
              className="px-3 py-1.5 text-xs font-medium whitespace-nowrap inline-flex items-center gap-1.5"
            >
              {tab.kind === 'home' && <Home className="w-3.5 h-3.5 shrink-0" />}
              <span>{tab.title}</span>
              {isUnread && (
                <span
                  className="rounded px-1.5 py-0.5 text-[9px] font-bold tracking-wide ui-status-warn ui-subsurface border ui-border"
                  aria-label="Unread update"
                  title="Unread update"
                >
                  NEW
                </span>
              )}
            </button>
            {tab.closable && (
              <button
                type="button"
                aria-label={`Close ${tab.title} tab`}
                title={`Close ${tab.title}`}
                onClick={() => onClose(tab.id)}
                className="mr-1 p-1 rounded hover:ui-status-error-box transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        );
      })}
    </nav>
  );
}
