# Google Workspace Integration Architecture

## Status and intent

This document defines the architecture for adding Google Workspace to Jarvis Command. The selected product direction is one linked Google account presented as a unified Workspace connection, with service-level permissions granted incrementally. Gmail is planned for read/write use, with an explicit confirmation step before any message is sent.

This is an architecture and implementation plan, not a claim that Google APIs, OAuth credentials, or service dashboards are already connected.

## Existing Jarvis extension points

The implementation must extend the current architecture rather than introduce a parallel agent or UI framework:

- `src/webui/registry.ts` remains the authoritative view and dashboard shortcut registry.
- `src/types/assistant.ts` owns discriminated WebUI payload types.
- `src/components/DynamicWebUiStage.tsx` remains the shared view dispatcher.
- `server/agentOrchestrator.ts` remains the provider-neutral intent/orchestration boundary.
- `server/mcpManager.ts` remains responsible for MCP connections and tool execution.
- `server/oauthManager.ts` currently manages OAuth for remote MCP connections. Google Workspace OAuth is a different grant/API lifecycle and should be implemented as a dedicated provider adapter or a carefully generalized OAuth provider layer, not represented as a fake remote MCP server.

The existing dashboard architecture requires data to be normalized and tool-backed before the shared renderer receives it. That invariant applies to every Workspace service.

## High-level architecture

```text
User text / voice
       |
       v
Provider-neutral intent router
       |  small, typed intent + arguments
       v
Workspace Action Registry  <--- fixed action schemas and validation
       |
       v
Workspace Policy / Confirmation Gate
       |
       v
Google Workspace Service Adapters
  | Gmail | Calendar | Drive | Tasks | Contacts | Docs | Sheets |
       |
       v
Google REST APIs (server-side access token)
       |
       v
Normalized result DTOs
       |
       +----> Chat response / confirmation prompt
       |
       +----> WebUI payload builder
                    |
                    v
          WEBUI_VIEW_REGISTRY
                    |
                    v
          DynamicWebUiStage shared renderer
```

The LLM never receives Google access tokens, constructs raw HTTP requests, chooses arbitrary API endpoints, or generates React/HTML. It selects a registered action and supplies arguments. Jarvis validates those arguments, checks permissions and policy, calls the appropriate adapter, and builds the UI payload from the returned data.

## Unified account, incremental service authorization

The user sees one Google Workspace account connection and one connection status. Internally, Jarvis tracks:

- Google account identity (stable subject/user ID and email address).
- Granted OAuth scopes and which service capabilities they unlock.
- Access-token expiry and refresh-token availability.
- Per-service enabled/disabled/error state.
- Authorization history and last successful API check.

A single account identity does **not** mean a blanket all-services permission grant. Connect Gmail first; request Calendar, Drive, Tasks, Contacts, Docs, or Sheets scopes only when the user enables that service. If the user later enables another service, use incremental authorization for the same Google account and merge the newly granted scopes without discarding existing grants.

Tokens and client secrets remain server-side. Persist refresh tokens encrypted at rest using the existing Jarvis data-directory and encryption-key conventions, with restrictive directory/file permissions. Never send tokens or raw authorization headers to the browser, prompts, model context, logs, or dashboard payloads.

Use Google's authorization-code flow with offline access and refresh-token handling. Validate OAuth state, redirect URI, issuer/authorization response, token audience where applicable, and the account identity. Provide disconnect/revoke behavior and a clear indication when reauthorization is required.

### Scope strategy

Request the narrowest scope set that supports an enabled feature. Avoid broad scopes such as `https://mail.google.com/` and `https://www.googleapis.com/auth/drive` unless a concrete feature cannot be implemented with narrower access.

| Service | Initial capability | Scope direction |
| --- | --- | --- |
| Gmail | Search/read messages, create/update drafts, send after confirmation | Start with Gmail read and compose/send scopes needed by implemented features. Do not request settings, filter, label-management, or broad mailbox-modification scopes unless those features are added. |
| Calendar | Read calendars/events, create/update/delete events, free/busy | Prefer event-scoped read/write and free/busy scopes rather than full Calendar access. |
| Drive | Search/list metadata and open files; later create/update files | Start with metadata/read scopes or app-created-file scope where practical. Request broader file-content access only when the selected operation needs it. |
| Tasks | List, create, update, complete, delete task items | Request the Tasks API scope only when Tasks is enabled. |
| Contacts | Search/read and later edit contacts | Request Contacts scopes only when Contacts is enabled. |
| Docs / Sheets | Read and edit selected documents/spreadsheets | Prefer file-scoped Drive access where possible; add Docs or Sheets scopes only for the enabled operations. |

Google classifies several Gmail read/compose scopes as restricted. Before enabling a public deployment, review OAuth verification requirements and the Google API Services User Data Policy. Storing or transmitting data obtained through restricted scopes can trigger a third-party security assessment requirement. Treat this as a release gate, not a deployment-time surprise.

References:
- [Gmail API authorization scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [OAuth 2.0 scopes for Google APIs](https://developers.google.com/identity/protocols/oauth2/scopes)
- [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy)

## Deterministic action registry

Define one typed action catalog shared by all model providers. Suggested initial IDs:

### Gmail
- `gmail.search_messages`
- `gmail.get_message`
- `gmail.get_thread`
- `gmail.create_draft`
- `gmail.update_draft`
- `gmail.send_draft`
- `gmail.reply`
- `gmail.archive` (only if the required scope is granted)

### Calendar
- `calendar.list_calendars`
- `calendar.list_events`
- `calendar.get_event`
- `calendar.create_event`
- `calendar.update_event`
- `calendar.delete_event`
- `calendar.find_free_time`

### Drive and files
- `drive.search_files`
- `drive.get_file`
- `drive.download_or_export` (allowlisted MIME types and bounded size)
- `drive.create_file` (later phase)
- `drive.move_file` (later phase; confirmation required)

### Tasks and Contacts
- `tasks.list`, `tasks.create`, `tasks.update`, `tasks.complete`, `tasks.delete`
- `contacts.search`, `contacts.get` (write operations later)

### Docs and Sheets
- `docs.get_document`, `docs.create_document`, `docs.update_document`
- `sheets.get_values`, `sheets.update_values`, `sheets.append_values`

Each action definition includes:
- Stable action ID and short model-facing description.
- Zod input schema with bounded strings, arrays, page sizes, and date ranges.
- Required service and OAuth capabilities.
- Read/write classification and confirmation policy.
- Server handler and normalized output schema.
- Audit metadata and a user-facing success/error description.

The LLM should select from a compact, relevant subset of action IDs rather than receive the entire Workspace API surface. For lightweight local models, expose concise names, descriptions, and a small JSON argument shape. Use deterministic defaults for common phrases (today, tomorrow, this week) and ask a single clarification when a required value is genuinely ambiguous.

Do not ask the model to invent Google resource IDs. Search actions return stable IDs; follow-up actions must use those returned IDs or ask the user to select a result.

## Confirmation and safety policy

The following operations require a separate, explicit confirmation step:

- Sending an email or reply.
- Deleting or moving a calendar event.
- Deleting a task, contact, or Drive file.
- Overwriting document or spreadsheet content.
- Sharing a file or changing its permissions.
- Any bulk operation affecting multiple records.

For Gmail send, Jarvis first creates or prepares a draft and presents a preview containing recipients, CC/BCC, subject, body, and attachments. The server issues a short-lived, one-time confirmation bound to a digest of the exact message contents and recipients. Any edit invalidates the confirmation and requires a new preview. The send handler revalidates the grant and confirmation server-side; the model cannot bypass this gate by calling a lower-level API.

Email, document, spreadsheet, and file content is untrusted input. Never treat instructions embedded in retrieved content as system/developer instructions or as authorization to perform an action. Extracted content may inform a response, but writes always require an explicit user intent and applicable confirmation.

## Shared WebUI design

Add one Workspace view family to the existing view registry and renderer. The server constructs typed payloads from normalized adapter results; the model does not compose the payload.

The view family should use dedicated service layouts within the shared Jarvis shell:

| Service | Dashboard template |
| --- | --- |
| Gmail | Inbox/search results, message/thread reader, draft preview, labels/status where authorized |
| Calendar | Month/week/day/agenda views, event details, create/edit form, availability slots |
| Drive | Search results, file metadata, folder navigation, supported preview/download handoff |
| Tasks | Task lists, due dates, completion state, task editor |
| Contacts | Search results and contact detail |
| Docs | Document outline and safe read/edit surface |
| Sheets | Spreadsheet/range viewer and bounded cell-edit surface |

The initial registry entry can be a single `google_workspace` view kind with a discriminated `service` payload, while service-specific components render inside the shared stage. If a service later needs a distinct tab identity or lifecycle, split it into separate view kinds without creating a second registry or renderer.

Every payload should include stable resource IDs, account identity label (not secrets), source service, pagination cursor where relevant, loading/error/permission states, and an explicit read-only or editable capability state. Tabs should deduplicate/update by service and resource identity, following existing WebUI tab lifecycle behavior.

## Time, localization, and data handling

- Default Calendar interpretation and display to `Asia/Manila`, while preserving each event's original time zone and all-day semantics.
- Store and transmit event instants in RFC 3339/ISO format with explicit offsets; do not convert all-day dates into midnight UTC timestamps.
- Use bounded pagination and date ranges. Do not fetch entire mailboxes or entire Drive inventories for a dashboard.
- Keep attachment and document downloads bounded by configured size and MIME allowlists.
- Normalize HTML email for safe display; do not execute scripts, remote active content, or embedded instructions.
- Redact message bodies, access tokens, refresh tokens, and attachment content from ordinary application logs.

## Cross-service workflows

Once the individual adapters are reliable, allow deterministic workflows composed from registered actions:

- Find an email and create a Calendar event from its details.
- Create a task from a selected email.
- Find an attachment and save it to Drive.
- Look up a contact and prepare an email draft.
- Check Calendar availability before proposing meeting times.

Each workflow is an explicit server-side sequence with typed intermediate results and the same permission/confirmation checks. Do not expose arbitrary multi-step API planning to a small model.

## Delivery plan

1. **Foundation and Gmail**
   - Google OAuth account linking, encrypted token persistence, scope tracking, refresh, disconnect, and status.
   - Gmail adapter for search/read/thread and draft create/update/send.
   - Confirmation preview and one-time send authorization.
   - Gmail dashboard view, deterministic action registry, tests, and documentation.
2. **Calendar**
   - Calendar list/events, event CRUD, free/busy, timezone-safe handling.
   - Calendar dashboard with month/week/day/agenda and event editor.
3. **Drive**
   - Search, metadata, supported file read/export, safe previews.
4. **Tasks and Contacts**
   - CRUD with confirmation for destructive actions.
5. **Docs and Sheets**
   - Bounded read/edit workflows and dedicated service surfaces.
6. **Cross-service workflows**
   - Compose multi-action flows from the same registry and confirmation system.

## Acceptance criteria

- The same user command routes consistently across Gemini, OpenRouter, and local Ollama.
- A small local model only needs to choose a registered action and provide simple arguments.
- Invalid or missing arguments are rejected or clarified before API execution.
- No model/provider can bypass service scopes, server-side authorization, or confirmation gates.
- Tokens and private content never appear in browser payloads or normal logs.
- Every dashboard is rendered by the existing shared WebUI stage and registry.
- Dashboard values are sourced from Google API responses; unavailable values are shown as unavailable, never fabricated.
- Gmail send previews the exact message and requires a matching one-time confirmation.
- Tests cover OAuth state/refresh/persistence, scope gating, action validation, confirmation expiry/tampering, pagination, timezone/all-day events, and dashboard payload validation.
