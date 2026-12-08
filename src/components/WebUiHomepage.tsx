import {
  Activity,
  Camera,
  Code2,
  Compass,
  Globe,
  Home,
  Server,
  Tv,
  Youtube,
} from 'lucide-react';

interface WebUiHomepageProps {
  homeEntityCount: number;
  onSendPrompt: (prompt: string) => void;
}

const HOMEPAGE_ACTIONS = [
  {
    title: 'Open CCTV Surveillance',
    description: 'View live feeds from all cameras discovered in Home Assistant.',
    prompt: 'Open the CCTV Viewer and display all available cameras discovered by Home Assistant.',
    icon: Camera,
  },
  {
    title: 'Open Home Assistant Dashboard',
    description: 'Inspect live lights, switches, HVAC, locks, and power readings.',
    prompt: 'Use Home Assistant to list live entities and scenes, then display the Smart Home Dashboard.',
    icon: Home,
  },
  {
    title: 'Open Proxmox Dashboard',
    description: 'Inspect Proxmox nodes, guests, storage, and host health via Homelab MCP.',
    prompt: 'Use the Homelab MCP to inspect the Proxmox environment. Display a Proxmox Dashboard using the shared analytics dashboard template, with live node and guest status, CPU, memory, storage, and a guest inventory table. Use only values returned by the tools.',
    icon: Server,
  },
  {
    title: 'Open Docker Dashboard',
    description: 'Review Docker hosts, running containers, and container health.',
    prompt: 'Use the Homelab MCP to inspect Docker hosts and containers. Display a Docker Dashboard using the shared analytics dashboard template, with live host/container counts, running and stopped status, and a container inventory table. Use only values returned by the tools.',
    icon: Activity,
  },
  {
    title: 'Open Media Stack Dashboard',
    description: 'Review Jellyfin and the connected media automation services.',
    prompt: 'Use the Media Stack MCP to inspect the connected media services. Display a Media Stack Dashboard using the shared analytics dashboard template, including live service connectivity and any library or queue summaries available from the tools. Do not invent metrics.',
    icon: Tv,
  },
  {
    title: 'Launch Spatial Route Map',
    description: 'Plot locations, compute route distances, and view weather context.',
    prompt: 'Help me create an interactive route map. Ask for the origin and destination if they are not already provided.',
    icon: Compass,
  },
  {
    title: 'Inspect Host Telemetry',
    description: 'Chart host CPU, memory, and MCP execution metrics.',
    prompt: 'Run system runtime diagnostics and display an analytics dashboard.',
    icon: Activity,
  },
  {
    title: 'Inspect Project Codebase',
    description: 'Read repository files through Workspace MCP and preview them side by side.',
    prompt: 'List files in this project, inspect package.json, and open a code workspace view.',
    icon: Code2,
  },
  {
    title: 'Play YouTube Video',
    description: 'Search YouTube and embed a playable video in the WebUI.',
    prompt: 'Find and open a YouTube video about building smart home dashboards with Home Assistant.',
    icon: Youtube,
  },
  {
    title: 'Open Live Webpage',
    description: 'Inspect and load documentation, dashboards, or reference pages inline.',
    prompt: 'Open https://en.wikipedia.org/wiki/Model_Context_Protocol in the WebUI browser.',
    icon: Globe,
  },
] as const;

export function WebUiHomepage({ homeEntityCount, onSendPrompt }: WebUiHomepageProps) {
  return (
    <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-y-auto p-5 sm:p-6">
      <header className="pb-4 border-b ui-border">
        <h2 className="text-lg font-semibold ui-text-primary">WebUI Homepage</h2>
        <p className="text-sm ui-text-muted mt-0.5">
          Ask any Jarvis agent to open a shared dashboard, map, code view, video, or webpage here.
        </p>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 mt-5">
        {HOMEPAGE_ACTIONS.map(({ title, description, prompt, icon: Icon }) => (
          <button
            key={title}
            type="button"
            onClick={() => onSendPrompt(prompt)}
            className="text-left p-4 rounded-lg border ui-subsurface hover:ui-accent-border transition-colors focus-visible:outline-none focus-visible:ring-2"
          >
            <div className="flex items-center gap-2.5 ui-text-primary font-medium text-sm">
              <Icon className="w-4 h-4 ui-accent-text shrink-0" />
              <span>{title}</span>
            </div>
            <p className="text-xs ui-text-muted mt-1.5 leading-relaxed">{description}</p>
          </button>
        ))}
      </div>

      <footer className="mt-auto pt-5 border-t ui-border flex flex-wrap items-center justify-between gap-3 text-xs ui-text-muted">
        <span>Active Home Entities: <strong className="ui-text-primary tabular-nums">{homeEntityCount}</strong></span>
        <span>Views share one renderer and one consistent interaction model across agents.</span>
      </footer>
    </div>
  );
}
