# Security and Operations

This document describes the security boundaries present in the current source tree. Jarvis is intended for a trusted self-hosted environment, not direct exposure to the public internet without a separate security review.

## Application authentication

Production deployments should set:

- `JARVIS_APP_PASSWORD_HASH` — SHA-256 hex digest of the shared application password.
- `JARVIS_SESSION_SECRET` — stable secret used to sign browser sessions.
- `JARVIS_PUBLIC_URL` — exact public origin users open, including scheme, host, and port.

The login page and authenticated application routes use the application session. OAuth callback/metadata endpoints are protocol endpoints and have their own handling. The Grafana webhook is intentionally separate from browser sessions and uses its own Bearer secret.

Use HTTPS through a trusted reverse proxy outside a trusted LAN. Restrict the application listener to trusted clients. Do not treat the shared-password login as a multi-user identity and authorization system.

## Secrets and encrypted persistence

`JARVIS_TOKEN_ENCRYPTION_KEY` is a Base64-encoded 32-byte AES-256-GCM key. It protects server-persisted remote MCP/OAuth credentials and Media Stack credentials.

| Persistent file | Content |
| --- | --- |
| `mcp-registry.enc` | Encrypted remote MCP registration and OAuth access/refresh token data. |
| `media-stack.enc` | Encrypted Media Stack endpoint settings and credentials. |
| `oauth-clients.json` | OAuth client registration metadata. |
| `scheduler.json` | Timers, alarms, reminders, scheduled actions, and pending notifications. |

The data directory is created with mode `0700`; sensitive files are written with mode `0600`. Back up the data volume and the encryption key as separate protected assets. Losing the key makes encrypted values unreadable; rotating it requires a deliberate migration/re-encryption procedure, not simply replacing the environment variable.

Provider keys are read from the server environment and are not returned in provider status or MCP server summaries. Browser-local settings such as agent order, TTS priority, persona choice, and wake phrase preferences are not secrets.

## Docker build context and deployment

The Dockerfile copies the repository into the image build context. `.gitignore` does not control what Docker sends to the builder. The repository `.dockerignore` excludes local `.env` files, Git metadata, dependency/build directories, and persistent data from the image build context. Keep this file in place and review it whenever the Dockerfile or repository layout changes.

The Jarvis application Compose project contains:

- `jarvis-command` — Express/React application on container port 3000, bound to host loopback as `127.0.0.1:8088`; a trusted reverse proxy owns the browser-facing HTTPS listener.
- `jarvis_data` — persistent volume mounted at `/data`.
- An attachment to the Jarvis Compose project's default Docker bridge network, `jarvis-command_default`.

The separate `jarvis-playwright` Microsoft MCP worker is owned by the util-pve Compose project. It is attached to the existing `jarvis-command_default` network, exposes port 8931 only to Docker peers, and has no host-published port. On first deployment, create the network by updating Jarvis first, then start the worker from util-pve. It uses a 1 GB shared-memory allocation, dropped Linux capabilities, `no-new-privileges`, and a temporary `/tmp` filesystem. These reduce exposure but do not make browser automation a hard security sandbox.

Use:
```sh
docker compose ps
docker compose logs --since 15m jarvis-command
docker compose up -d --build --remove-orphans jarvis-command

cd /home/ikoyski/myhomelab/pve/util-pve
docker compose ps jarvis-playwright
docker compose logs --since 15m jarvis-playwright
```

The optional `docker-compose.sentinel.yml` overlay supplies the exact-URL allowlist and connection settings for Jarvis to use the canonical HTTPS Homelab MCP resource. It does not attach Jarvis to a shared Docker network, deploy that MCP service, publish a port or establish OAuth authorization. The resource is reached through its separately authorized OAuth connection.

## Remote MCP and OAuth

Remote MCP URLs are validated to block loopback, private IPv4/IPv6, carrier-grade NAT, local/internal hostnames, and metadata endpoints. Relevant DNS destinations are checked to reduce DNS-rebinding/SSRF exposure. Supported transports include Streamable HTTP, stateless HTTP, and SSE.

OAuth-capable servers use discovery and Authorization Code with PKCE; Dynamic Client Registration or configured client details depend on the remote server. OAuth callback correctness depends on `JARVIS_PUBLIC_URL`, the server's registration/redirect policy, and browser reachability.

A `stdio-config` record is export configuration for Claude Code, not a command that Jarvis executes. Jarvis does not launch arbitrary local Stdio processes.

Saved MCP connection metadata is not proof of current connectivity. MCP sessions/connections can be scoped to browser sessions; a reconnect or reauthorization may be needed when a saved remote endpoint is unavailable or tokens are revoked.

### Google Workspace MCP (planned; additional controls required)

Google Workspace is planned as a set of Google-hosted remote MCP service connections grouped in the Jarvis interface. It is not currently connected. Google's requirements expose gaps that must be resolved before enabling its full endpoints:

- **Confidential OAuth client:** Google's AI-agent OAuth setup provides a client ID and client secret. The current generic `OAuthMcpConnection` model and token exchange do not yet support confidential client-secret authentication. Implement server-side secret storage and token exchange/refresh without exposing the secret to the browser, model, logs, or Git.
- **Form elicitation:** Google's primary `/mcp/v1` endpoint can return approval challenges using MCP form elicitation. The current Jarvis MCP manager advertises empty client capabilities and the tool-call path does not handle the challenge/retry protocol. Add a trusted Jarvis approval UI and server-controlled pending state before enabling the full endpoint.
- **Protocol and transport:** Google currently documents MCP protocol version `2026-07-28` for the stateless elicitation flow. The current custom stateless MCP helper sends `2025-11-25`. Implement and test the required headers, JSON/SSE response parsing, and stateless retry semantics against Google's current documentation.
- **Least privilege:** `tools/list` can return tool definitions even when the OAuth token lacks the scopes required to execute them. Treat tool discovery and successful authorization as separate checks. Request only scopes needed by enabled services and capabilities.
- **Multiple resource servers:** Google exposes one endpoint per product. Do not assume an access token for one Google MCP resource is valid for another. Group connected services under one visible account only after verifying the authenticated Google identity for each service.
- **Approval layering:** Google evaluates user and administrator policies server-side. Jarvis must keep its own host-side allowlists and restrictions. A Google approval choice cannot override a Jarvis policy denial or a Google administrator block.
- **No model-controlled approvals:** The model must not receive or edit the opaque approval `requestState`, supply its own approval response, or modify the original arguments between challenge and retry. The retry must use the exact tool name and arguments from the original call and the user's response from a trusted UI interaction.
- **Fallback limitations:** Prefer `/mcp/v1` only when full form elicitation is implemented. `/mcp/v1self` is a reduced fallback for supported products; People API has no self-mode endpoint. Do not silently downgrade the service or imply full functionality on the fallback endpoint.

Google's server-side approval prompts are one layer, not a replacement for Jarvis governance. Google documents one-time and, when policy permits, persistent approval choices. Jarvis must render only the choices supplied for that request and retain its own restrictions on sensitive actions. For background tasks that cannot reach a trusted user, do not attempt operations that require interactive approval.

References:
- [Configure Google Workspace MCP servers](https://developers.google.com/workspace/guides/configure-mcp-servers)
- [Google Workspace MCP tools and endpoints](https://developers.google.com/workspace/guides/mcp-server-tools)
- [Google Workspace MCP form elicitation](https://developers.google.com/workspace/guides/mcp-elicitation)

## Home Assistant action boundaries

Home Assistant is an explicit privileged integration. Jarvis discovers current live entities and validates exact entity IDs before controlling them.

Immediate controls currently include supported light/switch operations, climate target temperature, lock/unlock, and scene activation. Sensors remain read-only. Turning off the protected **Smart Plug - Server** requires an exact one-time six-digit confirmation in a later user turn. This action removes electrical power from the Proxmox host; it is not a graceful shutdown. Do not bypass or weaken this challenge.

Scheduler actions are deliberately more restrictive than immediate controls:

- Only live `light.*` entities and eligible `switch.*` entities may be scheduled.
- An outlet-classified switch must be explicitly allowlisted as a confirmed in-wall relay using `HOME_ASSISTANT_SCHEDULED_RELAY_ALLOWLIST`.
- Plug-in smart plugs and protected power devices remain ineligible, even if someone attempts to add them to the allowlist.
- Locks, climate entities, scenes, and sensor domains are not schedule targets.
- Target eligibility is checked before schedule creation and again when the action executes.
- An action more than five minutes overdue is skipped.
- A claimed/running action interrupted by a Jarvis restart is not automatically retried to avoid duplicate physical actions.

Never use the allowlist for a plug-in smart plug. Confirm the exact entity and wiring before permitting a relay.

## Media Stack write actions and confirmation

Media Stack is not entirely read-only. Jellyfin playback and playback controls can change a selected media session. Radarr, Sonarr, and Lidarr item additions are two-step: the prepare tool resolves a real catalog item and returns a one-time confirmation challenge; the confirm tool requires the exact code before sending the add request. Preparing is not adding.

Prowlarr and qBittorrent integrations are status/queue inspection only in the current tool set. Do not infer that an integration is read-only solely because it is exposed through MCP.

## Web and browser boundaries

### Tavily and URL inspection

Remote MCP URLs, Tavily extraction targets, webpage inspection targets, and direct Playwright navigation destinations have URL validation. Private and internal destinations are intentionally blocked for remote browsing flows.

### Browser Control

Browser Control opens URLs in the user's normal desktop browser and controls Jarvis WebUI visibility/layout. It does not read or interact with arbitrary web page elements.

### Playwright

Playwright operates in a separate managed headless Chromium instance, not the user's desktop browser. Its current exposed tool allowlist excludes arbitrary JavaScript evaluation, file upload/drop, network interception, screenshots, and browser-wide close.

The agent's system instruction treats website content as untrusted and asks before consequential actions such as submitting sensitive forms, sending messages, payments, purchases, deleting data, or changing sensitive account settings. This is prompt-level guidance, not a deterministic server-side approval gate. Direct Tool Runner can invoke connected tools without the agent instruction. Only connect accounts and websites appropriate to this trust model. Do not treat the worker as a security boundary.

## Sentinel is read-only

Sentinel is intentionally narrower than the rest of Jarvis. It:

- accepts Grafana webhooks only with `Authorization: Bearer <SENTINEL_WEBHOOK_SECRET>`;
- gathers bounded evidence using an explicit Homelab MCP read-only tool allowlist;
- matches Docker targets exactly and does not request logs when the match is missing or ambiguous;
- sends bounded, redacted evidence to the existing AI router for a text-only diagnosis;
- does not expose tools to the diagnosis model or allow remediation.

Sentinel does not run shell commands, restart containers, edit Compose files, mutate Proxmox state, control Home Assistant, or change media services. Its queue, deduplication map, connectivity state, and event bus are in memory; it is not a durable incident database.

## Sentinel webhook protection

Keep `SENTINEL_WEBHOOK_SECRET` unique and separate from other credentials. The webhook route is not protected by the browser login; the Bearer secret is its authentication mechanism. Do not put the secret in alert labels, annotations, dashboard variables, or notification text.

The dedicated webhook parser accepts a bounded request body and limits the number of alert records and fields it retains. A missing secret disables the endpoint.

## Network trust model

The built-in Media Stack is an intentional exception to the arbitrary remote MCP/browser private-address restrictions: its configured service URLs can point to private homelab addresses, subject to URL validation and DNS resolution rules. This is a privileged integration. Only configure services that the Jarvis container is meant to contact.

The Playwright worker is on a dedicated private Docker bridge network shared only with Jarvis Command. A compromised browser process should not be assumed unable to affect the worker host or network. Apply host firewall and egress controls appropriate to the deployment.

## Operational checklist

- Set application password hash, session secret, and stable encryption key before production use.
- Set an exact public HTTPS URL when using a reverse proxy and OAuth.
- Back up `/data` and the encryption key securely.
- Keep `.env`, access tokens, and API keys out of Git and Docker build context.
- Restrict the Jarvis listener and reverse proxy to trusted clients.
- Review every remote MCP tool's side effects before connecting it.
- Keep the Home Assistant scheduled-relay allowlist empty unless a specific in-wall relay has been verified.
- Test Grafana firing and recovery transitions using a real test alert.
- Monitor host resources when the Playwright worker is enabled.

## CI and verification

GitHub Actions currently installs with the committed Bun lockfile, then runs:
```sh
bun install --frozen-lockfile
bun run lint
bun run test
bun run build
```

These checks provide type, unit, and build validation. They do not prove that real provider accounts, OAuth servers, Home Assistant, Grafana, camera streams, or Jellyfin playback clients are available and functioning.
