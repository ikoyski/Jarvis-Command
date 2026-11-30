---
name: webui-stage
description: Use or extend the Dynamic WebUI Stage (present_webui) to render collapsible smart home dashboards, tactical maps, analytics charts, code workspaces, briefings, YouTube videos, and verified webpages in Jarvis Command.
---

# Dynamic WebUI Stage Skill

Use this skill when modifying `present_webui` schemas, adding new WebUI view types, or guiding the orchestrator to display interactive pages in the console stage.

## Key Files
- `src/types/assistant.ts` — `WebUiPayload` discriminated union (`kind`).
- `server/agentOrchestrator.ts` — `PRESENT_WEBUI_JSON_SCHEMA`, `parsePresentWebUiArgs()`, `recordWebInspection()`, and `prepareWebUiPresentation()`.
- `src/components/ConsoleWorkspace.tsx` — Collapsible right column (`isWebUiOpen`, collapsed by default; auto-opens on new `webUi` payload or manual toggle) with history chips and bounded viewport scrolling.
- `src/components/DynamicWebUiStage.tsx` — Interactive React renderers for each `WebUiPayload['kind']` (automatically resets marker/file/zoom state when the displayed payload changes).

## Supported `kind` Values
1. `home_dashboard`: Smart home device cards (`light`, `climate`, `lock`, `switch`, `media_player`) with live toggle/control callbacks wired to `/api/mcp/call` (`ha_control_device`, `ha_activate_scene`).
2. `tactical_map`: Spatial coordinates, interactive markers, great-circle route vectors, zoom controls, and weather overlay (`centerLat`, `centerLng`, `markers`, `routes`, `weatherSummary`).
3. `analytics_dashboard`: KPI summary cards, metric bar series, and structured data table (`kpis`, `series`, `seriesLabel`, `tableHeaders`, `tableRows`).
4. `code_workspace`: Multi-file code viewer with tab switching and terminal output (`files: [{ path, language, content }]`, `terminalOutput`, `commandRan`).
5. `briefing_page`: Structured multi-section operational briefing (`summary`, `sections: [{ heading, body, items }]`, `actions: [{ label, prompt }]`).
6. `web_embed`: Embedded YouTube player (`embedMode: 'youtube'`, validated 11-char `youtubeVideoId`) or external webpage viewer (`embedMode: 'webpage'`, validated `http:`/`https:` `url` with mandatory HTTP header preflight and external launch fallback).

## Orchestration & Security Rules
- For YouTube requests, always call `web_search_youtube` first to retrieve a real `videoId` and `url`, then pass it to `present_webui` (`kind: "web_embed"`, `embedMode: "youtube"`).
- For every external webpage (`embedMode: "webpage"`), you **must** call `web_inspect_url` on the exact URL in the same request before calling `present_webui`. `prepareWebUiPresentation()` blocks embedding if inspection is missing, non-2xx, or blocked by `X-Frame-Options` / `CSP frame-ancestors`.
- Only allow `http:` and `https:` URLs in `parsePresentWebUiArgs()`; reject `javascript:` or `data:` URLs.
