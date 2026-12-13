# System Telemetry and Theme Architecture

This document describes the telemetry and theme systems that exist in the current application. It is not a roadmap or a promise that every external host, provider, or device can be monitored.

## Telemetry: what the UI can show

The UI combines status supplied by the Jarvis server, connected MCP services, browser voice state, and tool-backed dashboard payloads.

| Domain | Current data source | Boundary |
| --- | --- | --- |
| Application | `/api/status`, Express runtime, provider readiness | Readiness/configuration is not a guarantee that the next upstream request will succeed. |
| Agent Engine | Server-reported configuration/readiness plus last completed request's runtime label | Auto's first eligible candidate is not necessarily the engine that ultimately completes a request. |
| MCP | Session/server connection state, discovered tools, recent execution logs | Recent logs are bounded diagnostic history, not an immutable audit log. |
| Voice | Browser mic/recording/speaking state and TTS provider catalog | Browser permissions, suspension, and provider quotas affect playback. |
| Home Assistant | Live entity snapshot and Home Assistant event stream | Requires a reachable configured Home Assistant instance. |
| CCTV | Dynamic camera inventory and stream session state | Requires Home Assistant camera entities and browser support for the HLS playback path. |
| Host infrastructure | Runtime metrics and connected Homelab MCP payloads | Proxmox/Docker inventories are not fabricated by the browser; the associated MCP must be connected. |
| Sentinel | Connectivity monitor transitions and Grafana incident events | Queue, deduplication, connectivity state, and event delivery are in memory. |

### Status is not the same as health

A provider can be configured but rate-limited, unavailable, unsupported for a specific tool call, or out of quota. Likewise, a remote MCP server can be registered while its endpoint is unreachable. User-facing status should distinguish:

- configured credentials;
- successful connection/health check;
- provider chosen for Auto routing;
- provider used for the last completed request;
- tool call result and any verification of the external state.

Do not turn a missing measurement into zero, an unavailable service into healthy, or a connection error into proof of remote host failure.

## Sentinel connectivity telemetry

The connectivity monitor checks two public HTTPS endpoints every 15 seconds with a four-second per-request timeout. If either succeeds, that probe cycle is online. Initial state becomes offline only when both initial probes fail. After a known online state, two consecutive failed cycles are required to transition offline; after an offline state, two successful cycles are required to transition online.

The state is process-local and begins as unknown on restart until the first check completes. In Auto AI mode, Sentinel's offline transition restricts routing to configured Ollama Local; recovery restores the saved Auto provider priority. Manual engine selection remains an explicit override. Sentinel does not test cloud models solely to declare internet recovery.

## Theme catalog

Theme IDs and descriptions are declared in `src/config/themes.ts`.

| Theme | Tier | Visual character |
| --- | --- | --- |
| Dark | Lightweight | Deep slate console, no ambient animation. |
| Light | Lightweight | High-contrast daylight surfaces, no ambient animation. |
| Dark v2 | Animated | Drifting telemetry constellation and dual-halo acoustic core. |
| Light v2 | Animated | Luminous daylight surfaces and orbital core. |
| Matrix Mode | Animated | Phosphor code rain, CRT treatment, oscilloscope styling. |
| Star Trek LCARS | Animated | LCARS swept elbows, telemetry blocks, waveform core. |
| Stark HUD | Animated | Holographic command panels and Arc Reactor-inspired core. |
| StarCraft Terran | Animated | Armored command-deck styling and tactical readouts. |
| StarCraft Zerg | Animated | Organic, bioluminescent and neural-hive visual language. |
| StarCraft Protoss | Animated | Crystalline, geometric, psionic visual language. |

Dark is the default theme. The lightweight themes are intended for lower visual overhead; the animated themes are visual presentation choices and are not additional monitoring or control systems.

## Responsive and operational behavior

The Console and controls adapt to viewport width. A theme does not change the server API, MCP tool permissions, browser security policy, or actual infrastructure state. Animated themes may use more browser rendering resources than the lightweight themes.

When changing the theme catalog, update `src/config/themes.ts`, theme-specific styles and assets, tests for theme identity, and this reference. Preserve a usable reduced-motion experience and avoid encoding status meaning solely through color or animation.