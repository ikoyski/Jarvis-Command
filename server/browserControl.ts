import type { BrowserAction } from '../src/types/assistant.ts';

export type BrowserActionIntent = Omit<BrowserAction, 'id'>;

const WEB_APPS: Record<string, { url: string; label: string }> = {
  spotify: { url: 'https://open.spotify.com/', label: 'Spotify' },
  youtube: { url: 'https://www.youtube.com/', label: 'YouTube' },
  gmail: { url: 'https://mail.google.com/', label: 'Gmail' },
  netflix: { url: 'https://www.netflix.com/', label: 'Netflix' },
  google: { url: 'https://www.google.com/', label: 'Google' },
  'google maps': { url: 'https://www.google.com/maps/', label: 'Google Maps' },
  maps: { url: 'https://www.google.com/maps/', label: 'Google Maps' },
};

function openUrl(url: string, label: string): BrowserActionIntent {
  return { action: 'open_url', url, label };
}

export function resolveDirectBrowserCommand(prompt: string): BrowserActionIntent | undefined {
  const command = prompt.trim().replace(/^jarvis[\s,:-]+/i, '').replace(/[.!?]+$/, '').trim();
  if (!command) return undefined;

  if (/^(?:please\s+)?(?:hide|close|dismiss)\s+(?:(?:the|your)\s+)?(?:web\s*ui|web interface|interface|stage)$/i.test(command) ||
      /^(?:please\s+)?hide\s+yourself$/i.test(command)) return { action: 'hide_webui', label: 'WebUI' };
  if (/^(?:please\s+)?(?:show|open)\s+(?:(?:the|your)\s+)?(?:web\s*ui|web interface|interface|stage)$/i.test(command) ||
      /^(?:please\s+)?show\s+yourself$/i.test(command)) return { action: 'show_webui', label: 'WebUI' };
  if (/^(?:please\s+)?toggle\s+(?:(?:the|your)\s+)?(?:web\s*ui|interface|stage)$/i.test(command)) return { action: 'toggle_webui', label: 'WebUI' };

  // Match layout commands by their WebUI target. Keep camera-grid wording out
  // of this shortcut so CCTV requests continue through the camera-view workflow.
  const explicitlyTargetsWebUiLayout =
    /^(?:please\s+)?(?:(?:show|open|display|bring up)\s+(?:(?:the|your)\s+)?(?:jarvis\s+)?(?:web\s*ui|webui|web interface|interface|stage)\s+(?:in\s+)?(?:wide(?:\s*screen)?|full(?:[- ]width)?)(?:\s+(?:mode|layout|view|screen))?|(?:switch|change)\s+(?:(?:the|your)\s+)?(?:jarvis\s+)?(?:web\s*ui|webui|web interface|interface|stage)\s+(?:to\s+)?(?:wide(?:\s*screen)?|full(?:[- ]width)?)(?:\s+(?:mode|layout|view|screen))?|set\s+(?:(?:the|your)\s+)?(?:jarvis\s+)?(?:web\s*ui|webui|web interface|interface|stage)\s+(?:layout\s+)?to\s+(?:wide(?:\s*screen)?|full(?:[- ]width)?)(?:\s+(?:mode|layout|view|screen))?|make\s+(?:(?:the|your)\s+)?(?:jarvis\s+)?(?:web\s*ui|webui|web interface|interface|stage)\s+(?:wide(?:\s*screen)?|full(?:[- ]width)?)(?:\s+(?:mode|layout|view|screen))?|put\s+(?:(?:the|your)\s+)?(?:jarvis\s+)?(?:web\s*ui|webui|web interface|interface|stage)\s+in\s+(?:wide(?:\s*screen)?|full(?:[- ]width)?)(?:\s+(?:mode|layout|view|screen))?|(?:wide(?:\s*screen)?|full(?:[- ]width)?)(?:\s+(?:mode|layout|view|screen))?\s+(?:(?:the|your)\s+)?(?:jarvis\s+)?(?:web\s*ui|webui|web interface|interface|stage))$/i;
  const conciseWideCommand =
    /^(?:please\s+)?(?:go\s+wide(?:\s*screen)?|(?:switch|change)\s+to\s+wide(?:\s*screen)?(?:\s+mode)?|wide(?:\s*screen)?\s+mode)$/i;
  if (explicitlyTargetsWebUiLayout.test(command) || conciseWideCommand.test(command)) {
    return { action: 'set_webui_layout', layout: 'wide', label: 'WebUI wide layout' };
  }

  const mapSearch = command.match(/^(?:find|search for|show me)\s+(.+?)\s+(?:in|on)\s+(?:google\s+)?maps$/i);
  if (mapSearch && mapSearch[1]) {
    const query = mapSearch[1].trim();
    return openUrl('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query), 'Google Maps: ' + query);
  }
  const nearby = command.match(/^(?:find|search for|show me)\s+(.+?)\s+near me$/i);
  if (nearby && nearby[1]) {
    const query = nearby[1].trim() + ' near me';
    return openUrl('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query), 'Google Maps: ' + query);
  }
  const directions = command.match(/^(?:show me\s+)?(?:directions?|navigate)\s+to\s+(.+)$/i);
  if (directions && directions[1]) {
    const destination = directions[1].trim();
    return openUrl('https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(destination), 'Directions to ' + destination);
  }

  const openMatch = command.match(/^(?:please\s+)?(?:open|launch|bring up|go to)\s+(?:the\s+)?(.+)$/i);
  if (!openMatch || !openMatch[1]) return undefined;
  const target = openMatch[1].trim().replace(/[.!?]+$/, '').toLowerCase();
  const app = WEB_APPS[target];
  if (app) return openUrl(app.url, app.label);

  const rawUrl = /^(?:https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s]*)?$/i.test(target)
    ? (target.startsWith('http://') || target.startsWith('https://') ? target : 'https://' + target)
    : '';
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return openUrl(parsed.toString(), parsed.hostname);
    } catch {
      return undefined;
    }
  }
  return undefined;
}
