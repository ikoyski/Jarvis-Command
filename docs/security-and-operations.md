# Security and Operations

Jarvis is intended to be deployed behind an appropriately protected network boundary. The application password and URL validation are defense-in-depth controls; they do not replace TLS, host security, network segmentation, or provider-side account security.

## Application authentication

Configure these values for production:

- `JARVIS_APP_PASSWORD_HASH`: 64-character hexadecimal SHA-256 hash of the shared application password.
- `JARVIS_SESSION_SECRET`: at least 32 characters; signs the session cookie.
- `JARVIS_PUBLIC_URL`: exact externally visible scheme, hostname, and port. This also determines the OAuth callback URL.
- `JARVIS_TOKEN_ENCRYPTION_KEY`: base64-encoded 32-byte key for the encrypted remote MCP/OAuth registry. It also encrypts the built-in Media Stack service configuration.
- `JARVIS_DATA_DIR`: persistent data directory (Compose sets this to `/data`).\n- `SENTINEL_WEBHOOK_SECRET`: optional shared Bearer secret for Grafana Alerting webhooks. Keep it private; the webhook receiver remains disabled when this is empty.

The server compares password hashes using a timing-safe comparison. Failed sign-in attempts are rate-limited. The `jarvis.sid` cookie is HttpOnly, signed, and valid for 12 hours. HTTPS deployments use Secure and Partitioned cookie attributes with SameSite=None; HTTP LAN deployments use SameSite=Lax. Keep `JARVIS_SESSION_SECRET` stable across restarts, but note that the in-memory authenticated-session registry is not a distributed session store.

State-changing API requests are checked against Origin when the header is present. A request with no Origin header is not rejected by this check, so this is not a substitute for an authenticated API boundary.

## Remote MCP and OAuth secrets and persistence

- Use Authorization Code with PKCE S256.
- Jarvis validates protected-resource and authorization-server metadata and validates the callback state and issuer.
- Manually configured remote MCP registrations (server name, URL, transport, bearer tokens, client credentials, and custom headers), plus OAuth connection metadata and access/refresh tokens, are stored in `mcp-registry.enc` using AES-256-GCM. Remote registrations are reconnected for each browser session; credentials are not included in server summaries or API responses.
- Media Stack service URLs and API credentials are stored in `media-stack.enc` using AES-256-GCM, with restrictive file permissions. The Media Stack config API returns only credential-presence flags, never secret values.
- DCR client metadata is stored separately in `oauth-clients.json`.
- Back up `JARVIS_TOKEN_ENCRYPTION_KEY` separately from the `jarvis_data` volume. A lost or changed key makes the encrypted registry unreadable.
- Jarvis intentionally fails initialization rather than overwriting an encrypted registry it cannot decrypt.
- The authorization session, pending state, and PKCE verifier are in memory and expire with the browser session lifecycle.

Never commit API keys, the real application password, password hashes, OAuth tokens, or private custom headers.

## Sentinel webhook and internal Homelab MCP

Set `SENTINEL_WEBHOOK_SECRET` to a long, randomly generated value and configure the same value as Grafana's `Authorization: Bearer` header. The Grafana endpoint is separate from browser-session authentication and is not protected by the Jarvis login cookie. It returns 503 when no secret is configured, rejects invalid credentials, limits accepted webhook payloads to 256 KB, and queues work in a bounded in-memory queue. No webhook secret or alert credentials should be placed in Grafana annotations or labels.

Sentinel uses only an explicit read-only Homelab MCP tool allowlist. It matches container names against discovered inventory before requesting logs and never executes commands or performs remediation. Alert fields and logs are untrusted data; the diagnosis prompt instructs the model not to follow instructions contained in them. Common credential patterns are redacted and evidence is bounded before model submission. The queue, deduplication window, connectivity state and notifications are in memory and are lost on restart.

The normal Docker Compose file does not require the Homelab MCP network. To enable same-host LAN access, configure the OAuth connection name (default `Homelab MCP`) and use the optional overlay:

```bash
docker compose -f docker-compose.yml -f docker-compose.sentinel.yml up -d --build jarvis-command jarvis-playwright
```

The overlay attaches Jarvis to the existing external `utility_default` network and sets the internal transport URL to `http://homelab-management-mcp:8083/mcp`. It does not publish Homelab MCP ports or alter the Homelab MCP deployment. The internal transport validator accepts only that Docker hostname, port, path and HTTP scheme. The original public Homelab MCP URL/issuer/resource identity remains the OAuth identity; the LAN URL changes transport routing only. Other remote MCP URLs continue to use the normal public URL validation rules.

A valid, unexpired OAuth access token is still required for LAN MCP calls. Token refresh depends on the configured authorization server, and the Homelab MCP resource server may need its signing keys available to validate JWTs. A LAN route therefore removes the Cloudflare Tunnel dependency for MCP transport, but does not by itself guarantee that OAuth refresh/JWKS retrieval remains available during a total internet outage.

## URL and SSRF protections

Jarvis validates remote MCP URLs, Tavily extraction URLs, webpage inspection targets, and direct Playwright navigation destinations. The validator blocks loopback, private IPv4/IPv6, carrier-grade NAT ranges, local/internal hostnames, and metadata endpoints. DNS validation is applied to relevant outbound destinations to reduce DNS-rebinding/SSRF exposure.

The controls are not identical for every browser network request:

- Direct Playwright navigation validates the URL passed to `browser_navigate`.
- It does not inspect every page-initiated link, browser redirect, iframe, or subresource.
- The Playwright worker is not a security boundary.
- Webpage preflight inspection validates each HTTP redirect target it follows, but browser navigation is a separate request path.

Use deployment-level egress restrictions and do not make private LAN or infrastructure endpoints reachable from the Playwright worker unless an explicit access policy is designed and reviewed.

## Built-in Media Stack network access

The Media Stack MCP is a deliberate, authenticated integration for user-configured Jellyfin, Sonarr, Radarr, Prowlarr, and qBittorrent endpoints. Unlike arbitrary remote MCP connections, its service URLs may point to private LAN addresses so that the Jarvis container can reach homelab services. This is not a general private-network bypass for remote MCP URLs.

Configured service URLs accept HTTPS for public hosts and HTTP for private LAN addresses/local homelab hostnames. Loopback, link-local, carrier-grade NAT, metadata, multicast, and reserved IP targets are blocked. DNS names must resolve from the Jarvis container before requests are sent; unresolved hostnames fail closed, and public HTTPS names resolving to private addresses are rejected. Requests do not follow redirects, have a 12-second timeout, and limit response bodies to 1 MB. The service configuration itself is privileged: only configure endpoints that the Jarvis application is intended to contact.

Media Stack API keys and qBittorrent credentials are encrypted in `JARVIS_DATA_DIR/media-stack.enc` using `JARVIS_TOKEN_ENCRYPTION_KEY`. qBittorrent supports Web UI username/password authentication with its SID cookie flow, including the required matching `Referer` header and both legacy HTTP 200 `Ok.` and newer HTTP 204 successful login responses. qBittorrent 5.2.0 and newer can instead use its stateless `qbt_` API key with Bearer authentication. Back up that key separately from the data volume. There are no additional Media Stack `.env` variables. The current MCP tools are read-only; they do not add or delete media, alter download jobs, or control playback. Users with access to the authenticated Jarvis application can invoke the exposed read-only tools through either an agent or Direct Tool Runner.
## Playwright safety limits

The current Jarvis allowlist excludes arbitrary JavaScript evaluation, unsafe code execution, upload/drop operations, network-request tools, screenshots, and browser-wide close. Screenshot content is not yet supported by the current text-oriented MCP tool-result pipeline.

The agent system instruction treats website content as untrusted and asks for confirmation before consequential actions such as submitting sensitive forms, sending messages, purchases, payments, deleting data, or changing sensitive account settings. This is prompt-level guidance, not a deterministic server-side approval gate. The authenticated Direct Tool Runner can invoke connected tools without that agent instruction being involved. Only connect automation to accounts and sites whose access is appropriate for this trust model.

## Docker Compose operations

The Compose deployment contains:\n\n- Optional `docker-compose.sentinel.yml`: attaches only the Jarvis application to an existing `utility_default` Docker network for internal Homelab MCP access. It is opt-in and not part of the default Compose stack.

- `jarvis-command`: Express/React application, published as host port 8087 to container port 3000.
- `jarvis-playwright`: separate Microsoft Playwright MCP worker. Port 8931 is exposed only on the Compose network and is not published to the host.
- `jarvis_data`: persistent volume mounted at `/data` for encrypted remote MCP/OAuth registries, OAuth client registrations, and other application configuration.

Start or update both services:

```bash
docker compose up -d --build jarvis-command jarvis-playwright
```

Inspect status and logs:

```bash
docker compose ps
docker compose logs --since 15m jarvis-command
docker compose logs --since 15m jarvis-playwright
```

The Compose dependency uses `service_started`, which does not guarantee that the Playwright MCP endpoint is ready. Jarvis retries the initial handshake and exposes a Retry action in MCP Hub if the connection remains unavailable. The worker has a separate HTTP Host-header allowlist: Compose permits only `jarvis-playwright:8931` for the internal Jarvis-to-worker request. This is distinct from binding to `0.0.0.0` and from publishing a port. Do not replace this with `--allowed-hosts *`; keep the permitted host limited to the internal service address.

The current Compose file uses `mcr.microsoft.com/playwright/mcp:latest`. For controlled production rollouts, evaluate pinning the worker image to a tested version rather than automatically following `latest`.

## Resource considerations

Playwright runs headless Chromium in a separate container and can add material CPU and memory load. The worker is configured with a 1 GB shared-memory allocation, dropped Linux capabilities, no-new-privileges, and a temporary filesystem. These settings reduce exposure but do not impose a documented per-user concurrency or total resource budget. Monitor the host when running browser tasks, especially on CPU-only or memory-constrained systems.

## CI and local verification

The GitHub Actions workflow uses Bun and the committed lockfile to run:

```bash
bun install --frozen-lockfile
bun run lint
bun run test
bun run build
```

For local development, equivalent npm scripts are available:

```bash
npm install
npm run lint
npm test
npm run build
```

The tests currently cover provider-order normalization, Playwright tool-context selection, direct Browser Control parsing, URL blocking, Ollama opt-in behavior, WebUI preflight, application authentication, OAuth registry safety, and theme catalog behavior. The test suite does not currently constitute end-to-end validation of a real Playwright browser session or every remote MCP/OAuth provider.
