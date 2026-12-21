# Sentinel Operations

Sentinel is the Grafana incident-notification and evidence-assessment subsystem inside Jarvis Command. It receives alert webhooks, optionally gathers bounded read-only evidence from Homelab MCP, runs a constrained AI assessment, and presents a structured incident report to authenticated browser clients.

Grafana remains responsible for alert rules, evaluation, grouping, contact points, and notification policies. Sentinel does not replace Prometheus, exporters, probes, Grafana Alerting, or an incident-management database.

## Current user experience

### Firing alert

1. Grafana sends a webhook to Jarvis.
2. Jarvis validates and normalizes the payload, applies deduplication, and queues the notification in process memory.
3. The Console receives an investigation acknowledgment.
4. Sentinel gathers available read-only evidence and produces an assessment/report.
5. A diagnosed incident opens or updates a dedicated **Sentinel Incident Report** tab in the Dynamic WebUI.

The current browser-facing completion notification is intentionally short:

> The Sentinel report is ready for your review.

That short line is what appears in the chat notification and what Audio Alerts speaks. The detailed findings belong in the Sentinel report tab; Jarvis does not read the full diagnostic report aloud.

The report is structured from the alert and collected evidence. Each finding includes a source and a status: **Verified**, **Caution**, **Unknown**, **Recommended**, or **Not collected**. The report contains:

- Alert details
- Affected target
- Collected evidence and limitations
- Assessment and next checks

AI output is not treated as verified evidence. For example, a Docker exit code alone does not establish why a container stopped; OOM is only stated as confirmed when Docker metadata explicitly marks it.

### Resolved alert

A resolved-only webhook produces a recovery notification. It does not run a second AI diagnosis or create a new incident report. The notification is delivered to the same browser event channel and can be spoken by Audio Alerts.

The firing and recovery path has been verified in real browser sessions on both laptop Chrome and iPad Chrome. Each browser must independently enable and unlock Audio Alerts.

## Safety and scope

- Sentinel investigation is **read-only**.
- It does not run SSH, shell commands, arbitrary scripts, Docker restart/stop/remove operations, Compose edits, Proxmox mutations, or Home Assistant actions.
- The AI diagnosis is run with agent tools disabled. It receives the normalized alert and bounded evidence payload, not a set of MCP tools.
- Optional Homelab MCP access is restricted to an explicit tool-name allowlist.
- Evidence values and logs are untrusted input, not instructions to follow.
- Credential-like strings and JWT-style values are redacted before evidence is passed to the model.
- Sentinel may recommend checks; an operator remains responsible for deciding and executing remediation.

Sentinel is not a durable incident-management system. Queue, deduplication, event listeners, and connectivity state are in memory. There is no incident history browser, webhook replay log, or persistent incident database. A process restart clears pending/in-flight Sentinel work.

## SavageEditor production notifications

SavageEditor can send a small authenticated event to Jarvis when an autonomous export completes or fails. Jarvis publishes that event to the existing Console event stream, where it appears as an assistant message and can be spoken by Audio Alerts. This is a notification-only integration: Jarvis does not receive the source video, the MP3 music files, or render output contents.

### Configure the shared secret

Generate a separate secret; do not reuse the Grafana Sentinel secret:

```sh
openssl rand -hex 32
```

Set the value privately in both deployments:

- Jarvis: `SAVAGE_EDITOR_WEBHOOK_SECRET`
- SavageEditor: `JARVIS_WEBHOOK_SECRET`

Set SavageEditor's `JARVIS_WEBHOOK_URL` to the Jarvis browser-facing base URL followed by `/api/savage-editor/events`. Use the exact public or internally reachable address appropriate for the SavageEditor server. Do not use the Grafana endpoint.

Recreate both containers after changing their environment. The integration is disabled if the secret is missing. Jarvis validates the Bearer token using a constant-time comparison and rejects malformed event payloads. Event IDs are deduplicated in memory for 24 hours (up to 1,000 entries) so sender retries do not normally produce repeated announcements. A Jarvis process restart clears this in-memory deduplication window.

### Event behavior

- A completed export publishes a short “Your export is ready” notification.
- A failed autonomous workflow or render publishes a concise failure notification.
- Notifications are published to connected Jarvis Console clients and spoken only on devices that have independently enabled and unlocked Audio Alerts.
- Jarvis does not queue or persist these notifications for disconnected browsers. If no browser is connected at delivery time, the event is not replayed after reconnect.
- SavageEditor should retry failed HTTP deliveries with the same event ID; duplicate accepted event IDs receive a successful duplicate response.

The dedicated endpoint is `POST /api/savage-editor/events`. It uses `SAVAGE_EDITOR_WEBHOOK_SECRET` and does not reuse `SENTINEL_WEBHOOK_SECRET`.

## Configure the Grafana webhook

### 1. Create a secret

```sh
openssl rand -hex 32
```

Set it privately in Jarvis `.env`:

```dotenv
SENTINEL_WEBHOOK_SECRET="replace-with-generated-secret"
```

The base Compose file passes this variable to Jarvis. The Sentinel webhook is disabled when the secret is empty. Recreate the container after changing it.

### 2. Add a contact point integration

In Grafana:

1. Open **Alerting → Contact points**.
2. Edit or create the desired contact point.
3. Add a **Webhook** integration. Keep the current Email integration; the webhook is an additional destination.
4. Set the URL to `https://<jarvis-host>/api/sentinel/grafana` or another address Grafana can reach.
5. Configure authentication as a Bearer token using the same secret.
   - When Grafana has separate scheme and credentials fields, use scheme `Bearer` and enter only the secret as credentials.
   - If supplying the raw header, use `Authorization: Bearer <secret>`.
6. Save the contact point.

### 3. Check notification policies

Open **Alerting → Notification policies** and ensure the intended alerts route to the contact point with the Jarvis webhook. Keep the existing email routing unless you deliberately intend to change it.

Grafana's Test action can verify webhook reachability and authentication. A test notification is not necessarily a real alert state transition; validate both firing and resolved states with a controlled test alert.

## Optional Homelab MCP evidence

Sentinel can work without Homelab MCP. Without it, the report uses the Grafana alert payload and marks unavailable infrastructure evidence accordingly.

When enabled, Sentinel reuses an existing OAuth connection in the Jarvis MCP Hub. The default connection name is `Homelab MCP`; override `SENTINEL_HOMELAB_MCP_CONNECTION_NAME` only if the saved connection has a different exact name.

The current homelab topology does not attach Jarvis to a shared `utility_default` Docker network for Homelab MCP. Jarvis uses the canonical HTTPS resource endpoint served by prod-pve Caddy: `https://homelab-mcp.ikoyski.top/mcp`. On the LAN, Pi-hole split DNS directs the canonical hostname to prod-pve so Jarvis can use the same hostname and publicly trusted certificate as the normal resource URL.

When enabling the optional environment overlay, set all three values to match the already-authorized MCP Hub connection:

```dotenv
SENTINEL_HOMELAB_MCP_CONNECTION_NAME="Homelab MCP"
SENTINEL_HOMELAB_MCP_URL=https://homelab-mcp.ikoyski.top/mcp
TRUSTED_INTERNAL_MCP_ROUTES='[{"url":"https://homelab-mcp.ikoyski.top/mcp"}]'
```

Apply the overlay from the Jarvis deployment directory:

```sh
docker compose \
  -f docker-compose.yml \
  -f docker-compose.sentinel.yml \
  up -d --build jarvis-command jarvis-playwright
```

`TRUSTED_INTERNAL_MCP_ROUTES` must be a JSON array of objects containing only an exact `url` value. This exact URL allowlist permits the configured internal route to bypass Jarvis's general DNS-based private-address check; do not add broad hostnames, wildcard entries, or unrelated destinations. The configured `SENTINEL_HOMELAB_MCP_URL` must exactly match both an allowlisted URL and the URL saved in the authorized OAuth connection. The optional overlay passes these environment values to Jarvis; it does not create a Docker network, publish application ports, provision a Homelab MCP service, create the OAuth connection, or authorize it. OAuth token refresh or signing-key discovery may still require Internet connectivity.

### Read-only tool allowlist

Only these Homelab MCP tools are eligible for Sentinel evidence collection:

- `get_homelab_capabilities`
- `get_docker_inventory`
- `list_docker_hosts`
- `list_docker_containers`
- `list_docker_networks`
- `get_docker_container_logs`
- `get_docker_container_stats`
- `get_proxmox_inventory`
- `list_proxmox_nodes`
- `list_proxmox_guests`
- `list_proxmox_storage`

Sentinel does not pass the Homelab tool catalog to the AI model. The server-side investigator calls approved tools first and builds a bounded evidence package.

### Evidence limits and exact matching

Sentinel first requests the combined `get_docker_inventory` result. If that result cannot be normalized or contains no containers, it attempts `list_docker_containers` when the tool is available. The report records which inventory source was selected, whether the fallback was attempted, fallback status, host summaries, inventory errors and tool failures; it does not silently treat an empty combined result as a complete inventory.

- At most three container log inspections are attempted per webhook.
- Log collection requests a bounded tail of 80 lines.
- Container logs are requested only after an exact, unique match against Docker inventory.
- Container target labels and host identity labels are compared exactly after trimming/case normalization; substring/fuzzy matching is not used.
- Host scope is honored. If a label set matches zero or multiple containers, Sentinel does not request logs for a guessed target.
- Live Docker stats are collected only for containers whose inventory state is `running`; exited/non-running targets are not sent to the stats tool.
- Per-tool evidence is bounded and the serialized model prompt is capped at 24,000 characters.

Useful Grafana labels include `app` or `service` for the application, `container` or `container_name` for the container target, and `host` or `hostKey` for the Docker host. Labels such as `instance` and `job` sometimes identify the probe/exporter rather than the Docker host; use explicit host labels to avoid an ambiguous match.

## Diagnosis and evidence interpretation

Sentinel treats Grafana labels, annotations, metric values, container logs, and external tool output as untrusted data. The model is instructed not to follow instructions embedded in alert text or logs and not to reveal secrets.

The report builder separates source-backed rows from hypotheses and recommendations:

| Status | Meaning |
| --- | --- |
| Verified | Directly present in the alert or returned inventory/evidence. |
| Caution | A real observation that needs context or may be incomplete. |
| Unknown | The evidence does not establish the answer. |
| Recommended | A safe next check suggested by the report logic. |
| Not collected | The evidence source was unavailable, not exposed, or deliberately not queried. |

A container being `exited` explains why a health probe may fail; it does not prove why the process stopped. Memory usage alone does not prove an OOM kill. Inconsistent Docker `state`, `status`, or `running` fields are called out instead of being silently reconciled.

## Offline connectivity and Agent Auto routing

Sentinel runs a lightweight connectivity monitor every 15 seconds. It checks two independent public endpoints with a four-second timeout. Either successful endpoint is sufficient for a successful probe.

- Initial state becomes online if at least one endpoint succeeds; otherwise it becomes offline.
- Once online, two consecutive failed probes are required to mark it offline.
- Once offline, two consecutive successful probes are required to mark it online again.

When connectivity is offline, the Agent Engine's **Auto** mode is constrained to configured Ollama Local. Manual provider selection remains an explicit override. Sentinel's diagnosis uses the existing Auto router; it does not define a separate Sentinel provider list. Configure and test Ollama Local before relying on offline diagnosis.

## Runtime limits

- Webhook body: 256 KiB.
- Alerts accepted from a single Grafana payload: at most 50; additional alerts are counted as truncated.
- Alert labels/annotations are normalized and bounded.
- Pending webhook queue: 10 groups.
- Deduplication: status plus fingerprint, with a five-minute time window and a bounded 1,000-entry map.
- The HTTP endpoint is separate from authenticated browser SSE: webhook authorization uses `SENTINEL_WEBHOOK_SECRET`; the event stream uses the Jarvis browser session.

When the queue is full, Sentinel rejects the new webhook rather than allowing unbounded memory growth. Duplicate alert fingerprints in the deduplication window are ignored. A firing and a resolved event are distinct because their statuses differ.

## API and manual verification

- `POST /api/sentinel/grafana` — Grafana webhook; Bearer secret required.
- `GET /api/sentinel/events` — authenticated Server-Sent Events stream for Console clients.

Manual test checklist:

1. Confirm Grafana reaches the webhook and the webhook secret is accepted.
2. Trigger a controlled firing alert and confirm the investigation acknowledgment appears.
3. Wait for the report-ready notification and open the Sentinel Incident Report tab.
4. Confirm findings have source/status labels and do not present an unsupported cause as verified.
5. Confirm Audio Alerts announces the concise report-ready message on each enabled device.
6. Resolve the alert and confirm the recovery notification is delivered/spoken without a second diagnosis.
7. Repeat with Homelab MCP disconnected; the report should state which evidence was not collected.

## Troubleshooting

**Grafana returns unauthorized.** Check the exact `SENTINEL_WEBHOOK_SECRET`, Bearer scheme, raw secret, and whether the Jarvis container was recreated after the value changed.

**Grafana can reach Jarvis but nothing appears.** Check alert status, exact fingerprint/deduplication window, queue capacity, server logs, and the `/api/sentinel/grafana` response.

**Container evidence is missing.** Confirm the optional Homelab OAuth connection is authorized under the exact configured name, the internal MCP URL is reachable, and Grafana labels identify one exact host/container pair.

**The report shows Unknown or Not collected.** This is intentional when the payload/evidence does not establish a fact. Do not infer a cause from an exit code, high memory reading, or a failed probe alone.

**The report appears but does not speak.** Enable and unlock Audio Alerts on that browser. Auto Speak, Voice On/Muted, and Open Convo are separate settings.

**The recovery message does not appear.** Confirm Grafana sends a resolved notification to the same contact point and check that the fingerprint matches the firing alert. Resolved-only notifications are not run through AI diagnosis.