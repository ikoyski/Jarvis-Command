# Google Workspace MCP Integration Architecture

## Status and decision

**Selected direction:** integrate Google's hosted Google Workspace Model Context Protocol (MCP) servers through Jarvis MCP Hub. Do not build a parallel set of native Gmail, Calendar, Drive, Docs, Sheets, Tasks, or People REST adapters as the initial implementation.

Google documents nine generally available service MCP servers: Gmail, Drive, Docs, Sheets, Slides, Calendar, Chat, Tasks, and People API. Each product has its own remote MCP endpoint. Google's Universal Search MCP server is a separate Developer Preview and is not part of the initial production scope.

The shared Google Workspace MCP, OAuth, and approval foundation is implemented in Jarvis. A shared service catalog and MCP Hub setup flow cover all nine generally available services. Google Calendar and Gmail are connected and have passed core live tests on the Jarvis deployment: Calendar list/event reads and event creation; Gmail thread search, plain-text thread retrieval, draft creation, and sending an existing draft. The Google interactive approval prompt has not yet been triggered in a live test, and the remaining Workspace services still require service-specific validation.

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

- `src/config/googleWorkspace.ts` is the shared catalog for canonical Workspace service IDs, endpoint URLs, display names, and service-specific scope presets.
- `server/googleWorkspaceMcp.ts` implements Google's stateless protocol, discovery, JSON/SSE parsing, elicitation parsing, and service-qualified tool names.
- `server/mcpManager.ts` manages remote MCP connections, tool discovery, execution, and host-controlled Workspace approval state.
- `server/oauthManager.ts` handles remote MCP OAuth discovery, PKCE, token refresh, and encrypted persistence, including the shared Google OAuth client profile.
- `server/agentOrchestrator.ts` remains the provider-neutral tool-routing and execution boundary.
- `src/webui/registry.ts`, `src/types/assistant.ts`, and `src/components/DynamicWebUiStage.tsx` remain the shared WebUI payload and rendering path.
- MCP Hub remains the operator surface for connecting services and inspecting connection state, discovered tools, and execution history.

Google Workspace is represented as a **grouped integration in Jarvis**, composed of multiple Google-hosted remote MCP service connections. The OAuth Client ID and Client Secret are configured once in the shared Workspace profile and stored in the encrypted MCP registry. Each service still performs its own OAuth authorization, receives its own resource-bound token set, and has its own scopes. Do not reuse an access token across service endpoints. Connected service entries are grouped in MCP Hub, and their tool names are namespaced to avoid cross-service name collisions.

## Theme-independent Calendar and Gmail WebUI

Calendar and Gmail have dedicated agent-powered WebUI payload kinds: `calendar_dashboard` and `gmail_dashboard`. Both are registered in the shared `WEBUI_VIEW_REGISTRY`, rendered by `DynamicWebUiStage`, and opened from the homepage through the canonical dashboard shortcut registry. The views use Jarvis's semantic theme classes (`ui-surface`, `ui-subsurface`, `ui-control`, `ui-accent-soft`, and text/status tokens) rather than fixed theme colors, so they follow the active Jarvis theme without a separate LCARS-only implementation.

- Calendar supports day, week, and month navigation, calendar selection, event details, safe Google Calendar links, and Jarvis Scheduler reminder prompts. Event reads are bounded to the requested date range and use Asia/Manila unless a returned event/calendar indicates otherwise. All-day dates remain date-only values.
- Gmail supports Inbox, Sent, Drafts, search, paginated thread summaries, plain-text thread reading, attachment metadata, and links back to Gmail. Opening a thread does not mark it as read. Compose and reply actions prepare drafts only; sending remains an explicit separate request.
- Dashboard interactions that need fresh data or a write action submit a new Jarvis agent prompt. They do not call Google APIs or carry OAuth tokens directly from the browser. Google approval challenges continue through Jarvis's trusted host-side approval flow.
- The server normalizes dashboard payloads, bounds event/thread/message counts and plain-text body lengths, and accepts only HTTPS links on the expected Google Calendar/Gmail hosts. Email HTML and attachment bytes are never rendered.

A unified Calendar/Gmail briefing can be added later on top of these views; it is not a separate MCP connection or token store.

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

### OAuth client configuration and per-service grants

Jarvis uses one shared, server-side Google Workspace OAuth client profile for all Workspace service connections:

- The operator configures the Google AI-agent OAuth Client ID and Client Secret once in MCP Hub.
- The Client Secret is stored only inside the encrypted `mcp-registry.enc` registry. The browser receives the configured Client ID and a boolean configured state, never the saved secret.
- Authorization-code exchange receives the shared secret only from server-controlled pending authorization state. The secret is not copied into each service connection record.
- Token refresh retrieves the secret from the shared profile. Service access tokens and refresh tokens remain stored against their respective service connection and resource.
- Changing the Client Secret while retaining the same Client ID updates the shared profile. Changing the Client ID is rejected while Workspace service connections exist; disconnect those services before changing the OAuth client.
- Existing registry entries that stored the secret on individual Google connections are migrated into the shared profile when the encrypted registry is loaded. Conflicting client IDs/secrets are rejected rather than silently choosing one.

Each Workspace service still requires its own OAuth authorization and token lifecycle. A grouped Workspace section in MCP Hub is a presentation choice, not a shared MCP session or interchangeable credential. Jarvis must keep account identity consistent across service connections and must not combine tokens from different Google accounts.

For every Google Workspace authorization and reauthorization, request offline access (access_type=offline) and explicit consent (prompt=consent). Google may omit a new refresh_token on repeat authorization; when that happens, preserve the previously encrypted refresh token for the same service connection instead of overwriting it with an empty value. The callback must persist a newly returned refresh token when present.

**Google OAuth Testing-mode limitation:** an External OAuth consent screen left in **Testing** issues refresh tokens that expire after seven days for Workspace scopes. This is a Google platform restriction, not a Jarvis scheduler or token-refresh defect. For ongoing use, choose one of these paths: (a) publish the External app **In production** after completing its branding, audience, and policy setup; sensitive or restricted scopes may still require Google's verification and can show an unverified-app warning until approved, or (b) for a single-account personal deployment, create a separate Google Cloud project in **Personal** mode. Personal mode is limited to the account that created it, avoids the seven-day Testing expiry and verification requirement, and cannot be selected later for an existing External project.

The generic MCP manager stores the Workspace OAuth connection ID, not the Google bearer token. It resolves a current access token through the OAuth manager for each tool call and approval retry. This keeps the OAuth manager as the credential owner and allows refreshed tokens to be used without reconnecting the MCP transport.

The client secret, access token, refresh token, and approval continuation state must remain out of MCP summaries, browser payloads, model context, ordinary logs, and external Claude Code CLI MCP configuration. Preserve PKCE, OAuth state validation, issuer validation, redirect URI validation, token refresh, and disconnect behavior.


### Incremental permissions and tool scopes

Google evaluates required OAuth scopes when a tool is called. A successful `tools/list` response does not prove that the current token has permission to execute every listed tool. Each discovered tool's Google reference specifies its required scopes.

Request only the scopes needed for the enabled services and selected capabilities. The shared service catalog supplies Google's documented initial scope set for each service. Gmail's `gmail.settings.basic` scope is optional and should be added only when the `create_filter` tool is required. Chat write operations also require a separately configured Google Chat app.

The currently documented service scope presets are:

| Service | OAuth scopes |
| --- | --- |
| Gmail | `gmail.readonly`, `gmail.compose`, `gmail.modify`; optional `gmail.settings.basic` for `create_filter` |
| Drive | `drive.readonly`, `drive.file` |
| Docs | Drive scopes above plus `documents.readonly`, `documents` |
| Sheets | Drive scopes above plus `spreadsheets.readonly`, `spreadsheets` |
| Slides | Drive scopes above plus `presentations.readonly`, `presentations` |
| Calendar | `calendar.calendarlist.readonly`, `calendar.events.freebusy`, `calendar.events.readonly`, `calendar.events` |
| Chat | `chat.spaces.readonly`, `chat.memberships.readonly`, `chat.messages.readonly`, `chat.messages.create`, `chat.users.readstate`, `chat.users.spacesettings`, `chat.memberships`, `chat.messages.reactions.create`, `chat.spaces.create` |
| Tasks | `tasks.readonly`, `tasks` |
| People API | `directory.readonly`, `userinfo.profile`, `contacts.readonly` |

The scopes above are the suffixes of the full `https://www.googleapis.com/auth/` scope URLs stored by the service catalog. The MCP Hub pre-fills the selected service's endpoint and scopes. Optional Gmail settings access is opt-in and is not included in the default preset.

Do not hardcode assumed scope sets from memory. At implementation time, select scopes from Google's current per-tool references and the OAuth client's enabled services. Record granted scopes and report missing permissions clearly. OAuth scope consent and Google's server-side approval policy are separate controls.

If this project is later made available to users beyond the intended single-account deployment, review Google's OAuth verification, restricted/sensitive scope, User Data Policy, and any third-party security assessment requirements before release.

## MCP transport and protocol compatibility

Google Workspace MCP servers use stateless Streamable HTTP. The primary endpoint requires support for Google's current MCP form-elicitation flow. This is not equivalent to the existing generic remote MCP happy path.

Google's current guide documents the `2026-07-28` MCP protocol version for the elicitation exchange. Every POST request includes bearer authorization, JSON content type, the JSON/SSE-compatible Accept header, `Mcp-Protocol-Version`, and `Mcp-Method` matching the JSON-RPC body method. Requests that identify a named tool also include `Mcp-Name` matching `params.name`. Include `Accept-Language` when localized approval text is desired. These routing headers must mirror the JSON-RPC body or Google rejects the request with a header-mismatch error. The transport must correctly accept both JSON and Server-Sent Events response bodies.

**Implemented compatibility foundation:**

- `server/googleWorkspaceMcp.ts` uses the documented `2026-07-28` protocol version and HTTP routing headers, paginates `tools/list`, and sends protocol version, client identity, and elicitation capability metadata with `server/discover`, `tools/list`, and `tools/call`. Although Google's guide shows empty `server/discover` params, the live Calendar endpoint returned a missing/invalid metadata error when Jarvis sent that shape; Jarvis therefore includes the same `_meta` block during discovery as a compatibility measure. `Mcp-Method` mirrors each JSON-RPC method, and `Mcp-Name` mirrors a named tool call.
- The stateless transport accepts JSON and SSE responses and correlates each JSON-RPC response with its request ID.
- The client detects and validates form-mode `InputRequiredResult` challenges, keeps opaque `requestState` server-side, and retries with the same tool name and exact arguments plus the user's exact selected `inputResponses`.
- Jarvis renders approval cards through its trusted chat UI; approval IDs are short-lived and one-use. The model cannot approve or change a pending request. Denial, cancellation, expiry, tool errors, and repeated approval rounds stop the model's action loop.
- Google service tools are namespaced by service in the model-facing tool catalog and mapped back to Google's upstream tool names for invocation.
- The OAuth manager owns the shared encrypted client profile and each service's separate token set. The generic MCP manager stores only the OAuth connection ID and resolves the current access token when a tool is invoked.
- Workspace credentials are excluded from the external Claude Code CLI MCP configuration.

This is the protocol and OAuth foundation, not a claim that all nine services have been connected to a real Google account or validated end to end. Calendar is the first live service pilot.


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

1. **Shared Workspace foundation — implemented**
   - Shared service catalog for all nine generally available Google-hosted MCP endpoints and their documented scopes.
   - One encrypted Google OAuth client profile reused across per-service authorization grants.
   - Per-service token refresh and server-side token resolution; no Google bearer token in generic MCP headers.
   - Google stateless protocol, JSON/SSE parsing, service-qualified tool names, and trusted host-controlled form elicitation.
   - Tests cover protocol discovery, pagination, JSON/SSE responses, request-ID correlation, approval parsing/retry, and encrypted OAuth profile/secret persistence.
2. **Calendar — live pilot verified**
   - Google Calendar MCP is connected; calendar enumeration, event reads, and event creation have been exercised on the personal calendar.
   - Both the personal calendar and Philippines holidays calendar were read successfully.
   - The theme-independent Calendar WebUI is implemented in this milestone with day/week/month navigation, calendar switching, event links, and Jarvis reminder prompts.
   - Google approval challenges, denial, token refresh, and event update/cancellation still need explicit live acceptance tests.

3. **Gmail — live pilot verified**
   - Gmail MCP is connected and all 30 service tools were discovered.
   - Search threads, plain-text thread reading, draft creation, and sending an existing draft have been exercised successfully.
   - The theme-independent Gmail WebUI is implemented in this milestone with Inbox/Sent/Drafts, search, pagination, plain-text thread reading, and draft-only compose/reply actions.
   - The Google interactive approval prompt remains untested; do not treat a normal successful send as proof that an approval challenge was exercised.
4. **Drive**
   - Add bounded search, metadata, content retrieval, and supported file preview/export workflows.
   - Apply scope, MIME type, size, and sharing safeguards.
5. **Other Workspace services**
   - Add Tasks, People API, Docs, Sheets, Slides, and Chat through the same service catalog and OAuth profile.
   - Configure the Google Chat app before enabling Chat write operations.
   - Add service-specific views and workflows only after the corresponding tools and permissions are validated.
6. **Unified Workspace experience and workflows**
   - Group service-level connections under one Workspace section in MCP Hub.
   - Add cross-service workflows only as explicit sequences using discovered tool schemas and the same host/Google approval controls.
   - Measure latency, tool accuracy, and token use across Gemini, OpenRouter, and Ollama Local.

## Acceptance criteria

- Google Workspace is connected through Google's hosted MCP endpoints; no redundant native REST adapter set is introduced for the initial rollout.
- One encrypted Google OAuth client profile is reused across service-level authorization flows; service-specific scopes and token state remain separate.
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
