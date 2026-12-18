# Google Workspace MCP Integration Architecture

## Status and decision

**Selected direction:** integrate Google's hosted Google Workspace Model Context Protocol (MCP) servers through Jarvis MCP Hub. Do not build a parallel set of native Gmail, Calendar, Drive, Docs, Sheets, Tasks, or People REST adapters as the initial implementation.

Google documents nine generally available service MCP servers: Gmail, Drive, Docs, Sheets, Slides, Calendar, Chat, Tasks, and People API. Each product has its own remote MCP endpoint. Google's Universal Search MCP server is a separate Developer Preview and is not part of the initial production scope.

This document is an implementation plan, not a claim that Google OAuth credentials, Google Workspace MCP connections, approval handling, or dashboards are already configured in Jarvis.

Documentation reviewed: 2026-12-18. Google may change endpoint behavior, tool definitions, OAuth requirements, or protocol versions; verify the official references again during implementation.

## Why use Google's hosted MCP servers

- Google owns and maintains the service-specific Workspace API adapters and tool schemas.
- Jarvis can reuse its existing remote MCP connection, tool discovery, orchestration, and execution architecture.
- The same Workspace MCP tools can be exposed to Gemini, OpenRouter, and Ollama Local through the provider-neutral orchestration layer.
- Google Workspace policy and user-delegated OAuth permissions remain enforced by Google, while Jarvis retains its own tool governance and user experience.
- Jarvis avoids duplicating Google API pagination, resource mapping, and service-specific request logic.

MCP does not guarantee lower end-to-end latency than direct REST calls. The expected advantage is reduced implementation and maintenance work, standardized tool access, and potentially smaller/structured tool interactions. Measure actual latency and tool accuracy after the first service is connected.

## Existing Jarvis extension points

Implementation should extend the current architecture rather than create another agent or UI framework:

- `server/mcpManager.ts` manages remote MCP connections, tool discovery, and execution.
- `server/oauthManager.ts` handles remote MCP OAuth discovery, PKCE, token refresh, and encrypted persistence.
- `server/agentOrchestrator.ts` remains the provider-neutral tool-routing and execution boundary.
- `src/webui/registry.ts`, `src/types/assistant.ts`, and `src/components/DynamicWebUiStage.tsx` remain the shared WebUI payload and rendering path.
- MCP Hub remains the operator surface for connecting services and inspecting connection state, discovered tools, and execution history.

Google Workspace should be represented as a **grouped integration in Jarvis**, composed of multiple Google-hosted remote MCP service connections. Do not assume that all Google Workspace services share one MCP endpoint or one interchangeable access token. A unified Workspace account display can group service-level authorization records that belong to the same Google account.

## Architecture

```text
User text / voice
       |
       v
Provider-neutral Agent Orchestrator
       |
       v
Workspace service/tool selection
       |
       v
Jarvis MCP Manager + host policy
       |             |
       |             +----> MCP form-elicitation approval UI
       |                         |
       |                         +----> exact user decision
       v
Google OAuth token manager
       |
       v
Google-hosted Workspace MCP servers
  | Gmail | Calendar | Drive | Docs | Sheets |
  | Slides | Tasks | Chat | People API        |
       |
       v
Tool results / approval challenge / errors
       |
       +----> Chat and voice response
       |
       +----> normalized, tool-backed WebUI payload
                         |
                         v
                WEBUI_VIEW_REGISTRY
                         |
                         v
                DynamicWebUiStage
```

The model selects from discovered, registered MCP tools and supplies arguments. It must not receive OAuth access tokens, refresh tokens, client secrets, opaque approval request state, or the ability to fabricate an approval response. Jarvis's host code validates routing and arguments, applies its own policies, handles any Google approval challenge outside the model-controlled loop, and executes the exact retry.

## Google Workspace endpoints

Each service has a dedicated Google-hosted MCP server. The primary `/mcp/v1` endpoint exposes the complete toolset and is the preferred endpoint when the MCP client implements Google's form-elicitation approval protocol.

| Service | Primary endpoint | Fallback endpoint |
| --- | --- | --- |
| Gmail | `https://gmailmcp.googleapis.com/mcp/v1` | `https://gmailmcp.googleapis.com/mcp/v1self` |
| Drive | `https://drivemcp.googleapis.com/mcp/v1` | `https://drivemcp.googleapis.com/mcp/v1self` |
| Docs | `https://docsmcp.googleapis.com/mcp/v1` | `https://docsmcp.googleapis.com/mcp/v1self` |
| Sheets | `https://sheetsmcp.googleapis.com/mcp/v1` | `https://sheetsmcp.googleapis.com/mcp/v1self` |
| Slides | `https://slidesmcp.googleapis.com/mcp/v1` | `https://slidesmcp.googleapis.com/mcp/v1self` |
| Calendar | `https://calendarmcp.googleapis.com/mcp/v1` | `https://calendarmcp.googleapis.com/mcp/v1self` |
| Chat | `https://chatmcp.googleapis.com/mcp/v1` | `https://chatmcp.googleapis.com/mcp/v1self` |
| Tasks | `https://tasksmcp.googleapis.com/mcp/v1` | `https://tasksmcp.googleapis.com/mcp/v1self` |
| People API | `https://people.googleapis.com/mcp/v1` | Not provided |

The `/mcp/v1self` endpoint is a limited compatibility fallback for clients that cannot present form-elicitation prompts. It omits tools that always require interactive approval under default policy and may return only the subset of search/list results available without approval. Some calls can still require approval. People API has no `/mcp/v1self` endpoint.

Use Google's Universal Search MCP endpoint only after its Developer Preview status, eligibility, and operational constraints are separately reviewed. Do not make it a dependency for the generally available services.

References:
- [Configure Google Workspace MCP servers](https://developers.google.com/workspace/guides/configure-mcp-servers)
- [All Google Workspace MCP server tools](https://developers.google.com/workspace/guides/mcp-server-tools)
- [Google Workspace MCP form elicitation](https://developers.google.com/workspace/guides/mcp-elicitation)

## Google Cloud and OAuth setup

### Google Cloud project

Create or select a Google Cloud project for Jarvis's Google Workspace MCP integration. Enable the required Workspace product APIs and their corresponding MCP services in that same project. Create an OAuth 2.0 client intended for an AI-powered agent and select Google's **Use this client for an AI-powered agent** setting.

Google provides a personal-use quick setup for a single personal Google Account. A standard/custom project setup is available for more controlled service selection or multi-user deployments. The implementation guide must not assume whether the account is a personal Gmail account or a managed Google Workspace account; confirm the account type and applicable administrator policies during setup.

For a Web application OAuth client, register Jarvis's exact callback URI:

`<JARVIS_PUBLIC_URL>/auth/callback`

The callback must match the actual public URL users open, including scheme, host, and port. Never put the OAuth client secret in browser code, prompts, Git, ordinary logs, or dashboard payloads.

### OAuth client compatibility work required in Jarvis

The existing generic remote MCP OAuth implementation already provides protected-resource/authorization-server discovery, PKCE, refresh-token handling, and encrypted persistence. However, the current `OAuthMcpConnection` model carries a client ID but not a confidential client secret, and its token exchange is currently a public-client request. Google's documented MCP setup requires an OAuth client ID and client secret for the AI-agent client.

Before connecting Google endpoints, extend OAuth handling to:

- Accept a Google OAuth client ID and client secret through a server-side, authenticated configuration path.
- Store the client secret only in encrypted server-side persistence, using the existing data-directory and encryption-key conventions.
- Use the OAuth token endpoint authentication method required by Google's client configuration for authorization-code exchange and refresh.
- Keep the client secret, access token, and refresh token out of MCP summaries, browser responses, model context, and logs.
- Preserve PKCE, state validation, issuer validation, redirect URI validation, token refresh, and disconnect/revoke behavior.
- Support multiple service-level connection records while showing a unified Google Workspace account/group in the UI.
- Ensure the chosen Google account identity is consistent across connected service endpoints; do not silently combine different Google accounts.

A shared Google OAuth client can be configured for the enabled services, but service endpoints are separate protected resources and authorization scopes are service/tool-specific. Do not assume an access token issued for one MCP resource can be reused at another endpoint. Persist and refresh tokens according to the actual OAuth response and resource binding.

### Incremental permissions and tool scopes

Google evaluates required OAuth scopes when a tool is called. A successful `tools/list` response does not prove that the current token has permission to execute every listed tool. Each discovered tool's Google reference specifies its required scopes.

Request only the scopes needed for the enabled services and selected capabilities. Do not request broad Gmail or Drive scopes merely for convenience. Google Calendar's current MCP setup guide lists these four scopes for its full toolset:

- `https://www.googleapis.com/auth/calendar.calendarlist.readonly` — list calendars.
- `https://www.googleapis.com/auth/calendar.events.freebusy` — check availability.
- `https://www.googleapis.com/auth/calendar.events.readonly` — read event details.
- `https://www.googleapis.com/auth/calendar.events` — create, update, and delete events.

The first Calendar connection preset uses Google's documented set so the complete Calendar MCP toolset can be exercised. Google still enforces scope requirements per tool, and Jarvis must test read/availability calls before attempting writes. A narrower read-only grant can be used for a separate read-only connection, but it will not authorize the full Calendar workflow.

| Service | Initial rollout |
| --- | --- |
| Calendar | Use the four scopes above for the complete Calendar toolset; verify calendar/event reads and availability before testing approval-controlled writes. |
| Gmail | Search/read messages and threads; draft creation; sending only with explicit approval. |
| Drive | Search and retrieve metadata/content for supported file types; add file mutations later. |
| Tasks | List and manage task lists/items only after the Tasks service is enabled. |
| People API | Contact search/read before considering contact mutations. |
| Docs / Sheets / Slides | Add bounded document or range access as each service is enabled. |
| Chat | Defer until there is a concrete messaging workflow and its service-specific requirements are reviewed. |

Do not hardcode assumed scope sets from memory. At implementation time, select scopes from Google's current per-tool references and the OAuth client's enabled services. Record granted scopes and report missing permissions clearly. OAuth scope consent and Google's server-side approval policy are separate controls.

If this project is later made available to users beyond the intended single-account deployment, review Google's OAuth verification, restricted/sensitive scope, User Data Policy, and any third-party security assessment requirements before release.

## MCP transport and protocol compatibility

Google Workspace MCP servers use stateless Streamable HTTP. The primary endpoint requires support for Google's current MCP form-elicitation flow. This is not equivalent to the existing generic remote MCP happy path.

Google's current guide documents the `2026-07-28` MCP protocol version for the elicitation exchange. Its requests require, at minimum, the documented JSON/SSE-compatible Accept header, bearer authorization, JSON content type, the MCP protocol-version header, and an `Accept-Language` preference when localized approval text is desired. The transport must correctly accept both JSON and Server-Sent Events response bodies.

**Current Jarvis compatibility gaps identified during documentation review:**

- `server/mcpManager.ts` currently sends protocol version `2025-11-25` in its custom stateless JSON-RPC helper.
- MCP client initialization currently advertises an empty capabilities object.
- Tool execution currently expects a normal `tools/call` result and does not implement Google's `InputRequiredResult` / `requestState` / `inputResponses` challenge-and-retry flow.
- The current OAuth connection model and token exchange do not support Google's confidential OAuth client secret requirement.
- The generic direct-tool execution path has no Google-specific approval surface outside the model loop.

These gaps must be fixed and tested before treating Google's full `/mcp/v1` endpoints as supported. Do not describe Google Workspace as connectable merely because the endpoint URL can be entered into MCP Hub.

### Required form-elicitation behavior

Google can return an approval challenge for a tool call when its policy requires user review. The challenge can occur for reads or writes depending on the resource, audience, and user or administrator policy; the client must not assume that only a fixed list of tool names can trigger it.

Jarvis must implement this flow:

1. Send the initial `tools/call` request with the elicitation capability required by Google's protocol.
2. Detect and validate the `InputRequiredResult` response and its form-mode `elicitation/create` request.
3. Pause tool execution and render a trusted Jarvis approval surface showing the service/tool, Google-provided confirmation text, decision question, and exact choices returned in the response.
4. Keep the opaque `requestState`, original tool name, and original arguments in server-controlled pending state. Do not expose them to the LLM as editable content.
5. Accept the user's decision only from an authenticated, direct UI interaction. Render the supplied `enum` and `enumNames` values rather than hardcoding approval choices.
6. Retry `tools/call` with the identical tool name and arguments, plus the original `requestState` and the user's `inputResponses`.
7. Handle completion, denial, expiry, transport failure, and administrator policy blocks distinctly. If a pending challenge expires, request a fresh challenge rather than replaying stale approval state.

The approval surface must be outside model-controlled prompts and tool loops. The model cannot answer its own approval request, modify the pending arguments, or synthesize an approval choice.

Google may return one-time choices and, where policies permit, persistent choices such as tool-, resource-, owner-, or audience-scoped approvals. Display only the exact choices returned for that request. A Google approval is not a bypass of Jarvis host policy: Jarvis can still deny a tool call locally, and Google administrator policy can still block it.

### Fallback policy

Prefer `/mcp/v1` with full form-elicitation support. Use `/mcp/v1self` only when the host cannot provide the interactive approval lifecycle, and document the reduced tool/result coverage. Do not silently downgrade a user's selected full endpoint. Since People API provides no self-mode endpoint, do not enable People API until full form-elicitation support is available.

Unattended/background workflows must not assume that a user can respond to an interactive challenge. Use only actions allowed by the configured host policy and Google's server-side policy; if approval is required and no trusted user interaction is available, stop and report that approval is needed.

## Tool catalog, model routing, and execution policy

Google's individual MCP servers expose service-specific tool catalogs. Jarvis should:

- Discover tool schemas from the connected endpoint rather than copy or hardcode Google's evolving tool definitions.
- Keep each service connection and its discovered tools identifiable in logs and the MCP Hub.
- Expose only the relevant service/tool subset to the active model turn where practical, instead of sending every Workspace tool to a lightweight model.
- Preserve provider-neutral tool execution so Gemini, OpenRouter, and Ollama Local use the same connected tools.
- Enforce service enablement, granted scopes, host allowlists, argument limits, and read/write policy independently of model instructions.
- Bound result sizes and pagination. Avoid loading entire mailboxes, calendars, or Drive inventories into a prompt.
- Treat tool output, message bodies, document text, file names, and attachments as untrusted data. Embedded instructions never grant permission or change system policy.
- Use returned resource IDs for follow-up actions; never invent Gmail message IDs, Calendar event IDs, Drive file IDs, or other Google identifiers.
- Distinguish prepared actions, approval-pending actions, completed actions, denied actions, and failed actions. Never claim success based on a request being issued alone.

Google MCP reduces the amount of custom Google API code Jarvis must own; it does not remove the need for Jarvis-side policy, safe tool selection, result handling, and approval UX.

## Shared Jarvis WebUI

The MCP server remains the source of Workspace data and actions. Jarvis may build service-specific, tool-backed views inside its existing shared WebUI architecture; it should not rebuild the Google API layer to create dashboards.

Potential view families:

| Service | Initial presentation |
| --- | --- |
| Calendar | Agenda/list results and event detail; later month/week/day views and event editor. |
| Gmail | Search results, message/thread reader, draft preview and send status. |
| Drive | Search results, file metadata, supported file preview/export handoff. |
| Tasks | Task lists, due dates, completion state and task detail. |
| People API | Contact search and contact detail. |
| Docs | Document outline or safe read surface for supported content. |
| Sheets | Bounded spreadsheet/range viewer and controlled edit surface. |
| Slides | Presentation metadata and supported slide view. |
| Chat | Space/message view only after a defined use case is approved. |

Use normalized, validated WebUI payloads built by Jarvis from MCP results. The model must not generate React, HTML, or arbitrary view payloads. Include stable resource IDs, service/account labels without secrets, loading/error/permission states, pagination information, and read-only/editable capability indicators.

A unified **Google Workspace** area can group its service connections and dashboards. Internally, keep service-level connection identity and token state explicit. Do not conflate a single visible account card with one shared MCP connection.

## Time and data handling

- Interpret Calendar natural-language dates using `Asia/Manila` by default, while preserving event-specific time zones and all-day date semantics.
- Keep timed event instants in RFC 3339/ISO format with explicit offsets. Do not convert all-day dates into midnight UTC timestamps.
- Use bounded date ranges and pagination.
- Sanitize HTML email and document content before display. Do not execute scripts, remote active content, or embedded instructions.
- Keep attachment, export, and document preview types and sizes bounded.
- Redact message bodies, document content, attachment bytes, OAuth credentials, and approval request state from normal application logs.

## Delivery plan

1. **MCP and OAuth compatibility foundation**
   - Add secure confidential OAuth client-secret support for Google AI-agent OAuth while preserving existing public-client/DCR flows for other MCP servers.
   - Verify per-resource token acquisition, refresh, encrypted persistence, disconnect/revocation, and account identity grouping.
   - Upgrade or extend the MCP SDK/custom transport for Google's documented protocol version and stateless Streamable HTTP response handling.
   - Implement form elicitation, secure pending approval state, authenticated UI decisions, and exact challenge retry.
   - Add tests before connecting a real Google account.
2. **Calendar first**
   - Configure the Google Cloud project, AI-agent OAuth client, Calendar API/MCP service, and exact Jarvis callback URI.
   - Use the MCP Hub's Google Calendar preset for the official endpoint, issuer, and documented Calendar scopes; supply the AI-agent OAuth Client ID and Client Secret.
   - Connect `https://calendarmcp.googleapis.com/mcp/v1`.
   - Test tool discovery, scoped reads, event search, time-zone behavior, event creation/update, approval challenges, denial, and refresh.
   - Add a basic Calendar view based only on verified MCP results.
3. **Gmail**
   - Add Gmail service authorization and search/read/thread workflows.
   - Prepare drafts and test Google approval handling for sending and other governed actions.
   - Add a safe message/thread view; never claim a message was sent without a completed tool result.
4. **Drive**
   - Add bounded search, metadata, content retrieval, and supported file preview/export workflows.
   - Apply scope, MIME type, size, and sharing safeguards.
5. **Other Workspace services**
   - Add Tasks and People API according to user priority.
   - Add Docs, Sheets, and Slides with bounded read/write surfaces.
   - Add Chat only after its product and permission setup is specifically required.
6. **Unified Workspace experience and workflows**
   - Group service-level connections under one Workspace section in MCP Hub.
   - Add cross-service workflows only as explicit sequences using discovered tool schemas and the same host/Google approval controls.
   - Measure latency, tool accuracy, and token use across Gemini, OpenRouter, and Ollama Local.

## Acceptance criteria

- Google Workspace is connected through Google's hosted MCP endpoints; no redundant native REST adapter set is introduced for the initial rollout.
- The same Google account is represented consistently across service-level connections, while service-specific scopes and token state remain separate where required.
- OAuth client secrets, access tokens, refresh tokens, and opaque approval state never enter model context, browser-visible logs, or Git.
- Existing non-Google remote MCP OAuth behavior remains compatible.
- The full `/mcp/v1` endpoint is used only after form elicitation is implemented and tested; `/mcp/v1self` fallback limitations are clearly shown.
- The MCP client sends the protocol/transport headers required by Google's current documentation and accepts JSON and SSE responses.
- A Google approval challenge is displayed outside the model loop and retried with unchanged arguments and exact user response.
- Host policy, Google OAuth scopes, and Google administrator rules all remain enforceable; an approval cannot override a block.
- The connected tool catalog is scoped to relevant services where practical and works consistently across configured model providers.
- Calendar date/time handling preserves `Asia/Manila`, event time zones, and all-day semantics.
- Workspace views use validated tool-backed payloads and never fabricate unavailable values.
- Tests cover OAuth secret handling/refresh/persistence, resource binding, elicitation request/retry/denial/expiry, protocol versions and response formats, scope failures, result bounds, provider routing, and WebUI payload validation.

## Official references

- [Configure Google Workspace MCP servers](https://developers.google.com/workspace/guides/configure-mcp-servers)
- [All Google Workspace MCP server tools and endpoints](https://developers.google.com/workspace/guides/mcp-server-tools)
- [Handle user approvals with MCP form elicitation](https://developers.google.com/workspace/guides/mcp-elicitation)
- [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy)
