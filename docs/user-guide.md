# User Guide

Jarvis is organized into four main workspaces: Console, Voice Studio, MCP Hub, and Agent Engine. The Console also contains the Dynamic WebUI stage, which is where dashboards, maps, reports, and embedded content appear.

## Console

The Console combines chat, tool activity, voice controls, and the Dynamic WebUI.

### Console voice controls

The controls have separate responsibilities:

| Control | What it does |
| --- | --- |
| **Open Convo** | Starts or stops continuous microphone conversation. |
| **Voice On / Muted** | Enables or mutes automatic spoken assistant responses (Auto Speak). It does not enable the microphone. |
| **Audio Alerts / Alerts On / Resume** | Enables and unlocks separate spoken notifications such as Sentinel and Scheduler events for this browser. |

Audio Alerts is opt-in per browser/device. On iOS/iPadOS and other browsers with restrictive audio policies, use the on-screen control to unlock audio. A suspended browser may require **Resume**. See [Voice and Audio](voice-and-audio.md).

### Chat and tool activity

Type or dictate a request. Jarvis may call connected MCP tools, then report the outcome and show the execution details in the chat timeline. Tool logs are diagnostic activity, not a permanent compliance audit.

Do not equate a successful tool request with a verified external result. For example, media playback is rechecked against the destination client session before Jarvis should claim that playback is active.

### Dynamic WebUI stage

The WebUI stage can be shown, hidden, or resized independently of the chat. Its homepage provides direct dashboards, agent-powered dashboards, and task shortcuts.

- **Direct dashboards** currently include CCTV Surveillance, Smart Home, and Host Telemetry.
- **Agent-powered dashboards** currently include Proxmox, Docker, and Media Stack; these require the appropriate connected MCP service.
- **Task shortcuts** can request a spatial map, inspect repository files, search for a YouTube video, or inspect and present a webpage.

The stage opens when a new visual payload is presented or when the user opens it. Tabs remain available when the stage is hidden. The homepage is pinned; view tabs are deduplicated by stable identity.

## Agent Engine

Use **Agent Engine** to select the engine that handles chat requests.

- **Auto** tries the configured providers in the saved priority order and can continue to a later provider after a provider error.
- **Manual** uses only the selected engine. It does not silently switch to another provider.
- **Auto Router First Choice** shows the first currently eligible provider in the saved order.
- **Last Runtime** shows which engine handled the last completed request. It is not the same as the first Auto candidate.

Connected MCP tools are available to the API-based agent engines through Jarvis's provider adapters. Claude Code CLI is different: Jarvis gives the CLI a generated MCP configuration, and the CLI manages its own MCP interaction. For provider prerequisites and offline behavior, see [Provider Routing](provider-routing.md).

## Voice Studio

Voice Studio manages voice personas and the TTS provider router.

- Choose one of the 11 supplied voice personas or design a custom persona.
- Set TTS routing to Auto or manually select ElevenLabs or Gemini TTS.
- In Auto mode, reorder the provider priority. Providers without credentials are skipped; synthesis failures can fall through to the next provider.
- Test providers and audition personas before relying on them for notifications.
- Configure wake phrase preferences. Local Open Convo wake detection currently recognizes the Jarvis vocabulary only; custom names remain transcript-gated for Push-to-Talk.

Voice Studio does not select the AI agent engine or speech recognition provider. See [Voice and Audio](voice-and-audio.md).

## MCP Hub

MCP Hub is the integration console. It shows built-in and user-added MCP services, connection state, discovered tools, OAuth actions, and recent tool execution logs.

Common actions:

- Inspect a connected server's available tools.
- Add a remote MCP endpoint.
- Start OAuth authorization or reauthorize a saved OAuth connection.
- Retry a disconnected server.
- Run a tool directly for troubleshooting.

Direct Tool Runner is powerful: it can invoke connected tools without an agent interpreting the request. Review the tool and its arguments before running a state-changing operation.

### Home Assistant

The live Smart Home dashboard groups entities by Area. Lights and switches can expose controls; sensors are display-only. Climate, locks, and scenes can be controlled through the Home Assistant tool set when their exact live entities are discovered. One protected device, **Smart Plug - Server**, requires an explicit one-time six-digit power-off confirmation because it cuts power to the Proxmox host.

### Media Stack

Configure service URLs and credentials in the Media Stack section of MCP Hub. Jellyfin tools can search a library and control compatible playback clients. Radarr, Sonarr, and Lidarr additions require a prepared request and a separate confirmation code. See [Integrations](integrations.md).

## Scheduler

Use natural-language commands for countdown timers, alarms, reminders, and supported scheduled Home Assistant actions. Example:

- “Jarvis, give me 30 minutes.”
- “Jarvis, remind me to check the backups tomorrow at 9 AM.”
- “Jarvis, turn off the hallway light in one minute.”
- “Jarvis, turn on the garden path light every day at 6 PM.”
- “Jarvis, list my upcoming schedules.”

Scheduled device actions are narrower than immediate Home Assistant controls: only exact, currently eligible light or approved in-wall relay switch entities can be scheduled. Protected power devices and ordinary smart plugs are excluded. Read [Scheduler Guide](scheduler-guide.md) before enabling relay exceptions.

## CCTV

Open **CCTV Surveillance** from the WebUI homepage. Camera entities are discovered from Home Assistant. Filter by All, Lot 1, Lot 7, or Other; choose how many cameras to display; focus a camera or capture a still frame. Feeds reconnect after transient stream failures, but browser sleep, network loss, and Home Assistant availability can interrupt them.

See [CCTV Guide](cctv-guide.md) for configuration and troubleshooting.

## Sentinel reports

Sentinel receives Grafana alert notifications. A diagnosed firing incident opens a structured **Sentinel Incident Report** tab; the chat and spoken notification are intentionally short and say that the report is ready for review. A resolved alert produces a recovery notification without a second AI diagnosis.

Audio Alerts can announce Sentinel and Scheduler events independently of Open Convo and Auto Speak. Each browser must have Audio Alerts enabled and its audio output unlocked. Read [Sentinel Operations](sentinel.md).

## Themes and telemetry

Choose a theme from the application controls. Dark and Light are lightweight; the other eight themes use animated backgrounds or visual treatments. The telemetry display reflects reported application/provider/MCP state; it does not synthesize host measurements or guarantee that a configured provider is healthy.

See [System Telemetry and Themes](system-telemetry-theme-architecture.md).