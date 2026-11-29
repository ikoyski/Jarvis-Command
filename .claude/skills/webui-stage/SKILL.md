---
name: webui-stage
description: Use or extend the Dynamic WebUI Stage (present_webui) to render smart home dashboards, tactical maps, analytics charts, code workspaces, briefings, YouTube videos, and webpages in Jarvis Command.
---

# Dynamic WebUI Stage Skill

Use this skill when modifying `present_webui` schemas, adding new WebUI view types, or guiding the orchestrator to display interactive pages in the console stage.

## Key Files
- `src/types/assistant.ts` — `WebUiPayload` discriminated union (`kind`).
- `server/agentOrchestrator.ts` — `PRESENT_WEBUI_JSON_SCHEMA` and `parsePresentWebUiArgs()` validation/normalization.
- `src/components/DynamicWebUiStage.tsx` — Interactive React renderers for each `WebUiPayload['kind']`.

## Supported `kind` Values
1. `home_dashboard`: Smart home device cards (`light`, `climate`, `lock`, `switch`, `media_player`) with live toggle/control callbacks wired to `/api/mcp/call`.
2. `tactical_map`: Spatial coordinates, markers, and weather/telemetry overlay.
3. `analytics_dashboard`: KPI summary cards and metric series.
4. `code_workspace`: Syntax-highlighted code/config viewer (`language`, `filename`, `code`, `summary`).
5. `briefing_page`: Structured multi-section operational briefing (`sections`, `highlights`).
6. `web_embed`: Embedded YouTube player (`embedMode: 'youtube'`, validated 11-char `videoId`) or external webpage viewer (`embedMode: 'webpage'`, validated `http:`/`https:` `url` with iframe fallback link).

## Orchestration Rules
- For YouTube requests, always instruct or invoke `web_search_youtube` first to retrieve a real `videoId` and `url`, then pass it to `present_webui` (`kind: "web_embed"`, `embedMode: "youtube"`).
- For external webpages, optionally inspect with `web_inspect_url` (`iframeFriendly` header check) before calling `present_webui` (`embedMode: "webpage"`).
- Only allow `http:` and `https:` URLs in `parsePresentWebUiArgs()`; reject `javascript:` or `data:` URLs.
