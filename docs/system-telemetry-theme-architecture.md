# System Telemetry and Theme Identity Enhancement

## Purpose

Make Jarvis Command feel like an operational, context-aware command system rather than a chat interface with interchangeable color palettes.

This enhancement has two related goals:

1. Expose useful, truthful application state consistently across every theme.
2. Give each theme a distinctive visual presentation of that shared state, with a substantial redesign of Stark HUD.

Star Trek LCARS is the reference for information density and placement, not a visual template to copy into every theme.

## Current implementation

The root UI coordinator is `src/App.tsx`. It already owns or receives much of the state needed for a telemetry view:

- `activityState`: assistant activity (idle, listening, thinking, speaking).
- `activeTab`: current workspace.
- `engineStatus`: provider readiness, effective engine information, MCP counts and tool counts returned by `/api/status`.
- `lastRuntime`: last engine reported by a completed assistant request and persisted in local storage.
- `servers`: MCP server summaries.
- `recentLogs`: recent MCP/tool execution records.
- Voice settings: selected persona, custom persona selection, auto-speak and TTS router settings.
- `isWebUiOpen`: whether the Dynamic WebUI stage is open.

`src/components/LcarsChrome.tsx` renders the Star Trek LCARS reference rail with workspace, acoustic activity, AI routing, MCP network, voice profile, and last tool event. Its small-screen presentation is a compact horizontal summary. `src/components/StarkHudChrome.tsx` renders the Stark HUD telemetry rail, command header, expandable mobile summary, and translucent workspace shell. StandardTelemetryChrome.tsx renders the restrained shared readout rail for Dark and Light, with a desktop sidebar and expandable mobile summary. AnimatedTelemetryChrome.tsx renders distinct desktop and compact mobile presentations for Dark v2, Light v2, and Matrix. StarcraftFactionChrome.tsx renders dedicated Terran, Zerg, and Protoss command frames with faction-specific telemetry styling, responsive summaries, and framed workspaces. `src/components/AcousticCore.tsx` uses a Stark-specific Arc Reactor-inspired visual treatment that responds to the actual audio analyser level.

The existing theme catalog is in `src/config/themes.ts`; visual rendering and theme-specific CSS are in `src/components/ThemeBackdrop.tsx` and `src/index.css`.

## Product principles

1. **One telemetry model, multiple visual languages.** The same semantic fields and status meanings must be used by every theme. Theme components may arrange and decorate them differently.
2. **Truthful state only.** Every operational value must come from existing state or a clearly identified API field. Never invent CPU, memory, network throughput, uptime, connection health, tool activity or other metrics.
3. **Distinguish readiness from execution.** The Auto Router's first eligible candidate is not the same as the engine that handled the last request. Label these separately.
4. **Distinguish configured, connected, and healthy.** An MCP server count must not imply that every server is healthy. Use the actual connection state and tool count available from server summaries.
5. **No duplicate polling.** Reuse the existing `/api/status` refresh path and assistant response updates. Do not introduce a second polling loop just to feed presentation.
6. **Responsive and optional density.** Full telemetry belongs on wide desktop. Smaller screens should use a compact strip or collapsible panel so the main workspace and Dynamic WebUI retain usable width.
7. **Accessible and quiet.** Status must be conveyed with text/icons as well as color. Motion is decorative, respects reduced-motion preferences, and must not imply activity when the application is idle.

## Shared telemetry contract

Introduce a typed, presentation-oriented telemetry model derived from existing application state. Keep derivation pure and testable. Suggested semantic groups:

### System
- Current workspace.
- Assistant activity: Standby, Listening, Thinking/Executing, Speaking.
- Dynamic WebUI visibility where useful.

### AI engine
- Routing mode: Auto or the explicitly selected engine.
- Auto Router first eligible candidate, when available.
- Last executed runtime, when known.
- Provider readiness should be displayed only when the status API provides an authoritative value.

Do not label the Auto Router candidate as the active runtime. Do not replace the last executed runtime with the current candidate.

### MCP network
- Connected/active server count based on actual server summary state.
- Total available tools when the source data supports a reliable aggregate.
- Connection errors or disconnected states only when explicitly represented by the server summary.
- Do not infer server health from a non-zero server count.

### Voice
- Selected voice persona.
- TTS mode/provider selection (Auto or manual) where useful.
- Current microphone/conversation activity from `activityState` and the voice session state already exposed by the voice hook.
- Do not display a microphone as listening merely because a persona is selected.

### Recent activity
- Most recent real tool execution and its actual outcome, if present in `recentLogs`.
- Avoid showing stale activity as live activity; label it as the last event and use its timestamp if available.

The shared model should tolerate missing or not-yet-loaded data. Unknown must render as “—”, “Not reported”, or be omitted; it must never be converted into a fabricated healthy/ready state.

## Theme presentation direction

All ten themes consume the shared telemetry semantics, but each theme keeps its own visual identity:

| Theme | Presentation direction |
| --- | --- |
| Dark | Restrained neutral status rail with compact labeled rows. |
| Light | Bright, high-contrast status rail with clear separators. |
| Dark v2 | Modern glass/constellation-inspired telemetry panels; no fake charts. |
| Light v2 | Luminous, restrained information panels with strong daylight contrast. |
| Matrix Mode | Phosphor-green terminal-style status readouts and compact diagnostic text. |
| Star Trek LCARS | Retain the modular swept-elbow rail and improve labels, source accuracy, and meaningful information density. |
| Stark HUD | Major redesign: cinematic blue/cyan holographic panels, layered translucent surfaces, fine technical grids, subtle scan treatment, and an Arc Reactor-inspired acoustic/activity visualization. The visual treatment must remain legible and operational, not become a decorative movie-poster background. |
| Terran | Tactical military-console panels and operational readiness indicators. |
| Zerg | Organic/hive-inspired panels and neural-style activity cues, without suggesting nonexistent biological telemetry. |
| Protoss | Elegant crystalline/psionic-inspired panels with restrained gold/blue information hierarchy. |

Do not make every theme look like LCARS. Reuse semantic components and data derivation, while allowing theme-specific layout and CSS.

## Responsive behavior

- **Wide desktop:** full theme-specific left telemetry rail.
- **Compact desktop/tablet:** narrow or collapsible rail; preserve workspace width.
- **Mobile:** compact expandable status summary rather than a permanently visible sidebar.
- Dynamic WebUI open state must be considered so the telemetry rail does not crowd the active visual stage.
- In Stark HUD and the three StarCraft faction frames, non-console workspace content (Voice Studio, MCP Hub, and Agent Engine) receives an inset page gutter inside the framed workspace; Console remains edge-to-edge to preserve its dedicated layout.

The breakpoint and collapse behavior should be consistent across themes even when the visual styling differs.

## Implementation phases

### Phase 1 — Shared telemetry foundation and LCARS reference
- Define typed telemetry view-model and pure derivation helpers.
- Derive values from existing App state/status responses.
- Add unit tests for loading, missing, disconnected, idle, active, and error states.
- Refine LCARS to display meaningful, correctly labeled data: workspace, assistant activity, MCP connections/tools, AI routing candidate vs last runtime, voice persona, and most recent tool event where space permits.
- Remove decorative bars that resemble quantitative telemetry unless they are replaced by real values.
- Add responsive compact behavior.

### Phase 2 — Stark HUD redesign

Implementation is included in the Stark HUD feature PR:
- Add a Stark-specific chrome frame with a wide-desktop telemetry rail and a collapsible mobile telemetry summary.
- Present system activity, AI routing candidate/selected runtime, last executed engine, connected MCP links/tools, voice persona/TTS mode, and the latest tool event from the shared telemetry model.
- Replace the generic radial instrument styling with a concentric Arc Reactor-inspired acoustic core. Its audio-reactive conduits use the actual analyser level; activity states use distinct, labeled status cues.
- Add layered blue/cyan holographic panels, technical grid treatment, restrained status motion, and reduced-motion handling.
- Preserve the Iron Man-inspired figure as atmospheric background art while keeping operational content readable.

### Phase 3 — Group 1: Dark and Light (implemented)
- Add a shared neutral telemetry frame for Dark and Light, backed by the existing SystemTelemetry model.
- Show assistant activity, current workspace, AI routing choice/selected runtime, last executed runtime, MCP connected servers/tools/errors, voice persona/TTS mode, and the latest real tool event.
- Use a full sidebar on wide screens and an expandable telemetry summary on smaller screens.
- Keep Dark and Light visually distinct through the existing theme surface/text tokens rather than introducing a new visual language or synthetic metrics.

### Phase 3 — Group 2: Dark v2, Light v2, and Matrix (implemented)
- Add theme-specific telemetry chrome for all three themes, reusing the existing SystemTelemetry model.
- Dark v2 uses deep glass readouts with restrained constellation-blue edges.
- Light v2 uses airy translucent panels and daylight-blue accents.
- Matrix uses compact phosphor-green diagnostic panels and terminal typography.
- Keep the full sidebar on wide screens and use an expandable summary on smaller screens.
- Leave each theme's existing animated backdrop intact and avoid fabricated metrics or duplicate polling.

### Phase 3 — Group 3: Terran, Zerg, and Protoss (implemented)
- Add a dedicated StarCraft faction command frame for each theme, using the shared SystemTelemetry model.
- **Terran:** armored Dominion command deck, gunmetal panels, hazard-marked readouts, tactical radar acoustic core, and angular workspace framing.
- **Zerg:** organic hive command chamber, irregular membrane panels, bioluminescent synaptic details, neural acoustic core, and organic workspace framing.
- **Protoss:** Khalai command sanctum, crystalline gold/blue geometry, psionic acoustic array, and faceted workspace framing.
- Give each faction a full desktop telemetry rail and an expandable small-screen summary.
- Rebuild the faction acoustic instruments so actual analyser level controls their energy response; respect reduced-motion behavior.
- Preserve existing faction backdrop artwork and background motion while making the command interface itself cohesive and operational.
- Reuse existing status and log data only; do not add duplicate polling, endpoints, or synthetic metrics.

## Acceptance criteria

- All ten themes expose the same core operational facts and status semantics.
- Telemetry is derived from existing application state/API responses; no duplicate polling or fabricated metrics.
- Auto Router candidate and last executed runtime are visibly distinct.
- MCP counts and status labels reflect actual server summary fields and do not overstate health.
- Voice status reflects actual activity, not merely configured voice settings.
- Recent activity is sourced from real tool logs and clearly labeled as historical/last event.
- Responsive layouts preserve usable workspace and Dynamic WebUI space.
- Theme identity remains distinct; Stark HUD receives a clearly recognizable redesign rather than a palette-only change.
- Color is never the only status signal; reduced-motion preferences are respected.
- Unit tests cover telemetry derivation and important status edge cases; typecheck, test suite and production build pass.
- Architecture and theme documentation describe the shared model and presentation boundaries.

## Out of scope unless separately approved

- New server-side hardware/system metrics (CPU, memory, network throughput, host uptime).
- New backend polling endpoints or high-frequency telemetry streams.
- Displaying host infrastructure health that Jarvis does not currently collect.
- Replacing existing workspace navigation or changing agent/provider routing behavior.
