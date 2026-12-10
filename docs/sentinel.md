# Sentinel — Grafana Incident Response

Sentinel is the incident-response subsystem inside Jarvis Command. It receives Grafana Alerting webhooks, gathers bounded read-only evidence when the optional Homelab MCP connection is available, asks the existing Jarvis AI provider router for a concise spoken diagnosis, and builds a structured incident report for the Console WebUI.

Sentinel is **not** a separate service or MCP server. It does not replace Grafana, Prometheus, or Blackbox Exporter, and it does not create alert rules. Grafana remains responsible for detecting conditions, grouping alerts, and deciding when notifications are sent.

## Design and safety boundaries

- **Stateless and lightweight:** the queue, deduplication map, connectivity state, and browser notifications are in memory. There is no incident database, durable queue, or historical incident browser.
- **Read-only investigation:** Sentinel may inspect allowlisted inventory, container logs, and running-container stats. It does not run shell commands, restart containers, edit Compose files, change Proxmox state, or perform remediation.
- **Optional Homelab MCP:** Grafana webhook processing and alert-payload diagnosis do not require Homelab MCP. When MCP is unavailable, Sentinel continues with the Grafana payload and reports the evidence limitation.
- **No Home Assistant dependency:** Home Assistant is not used by Sentinel.
- **Evidence before explanation:** the structured report is generated separately from AI prose. An AI-generated hypothesis cannot silently become a verified finding.
- **Human-controlled remediation:** reports may recommend further checks, but infrastructure changes remain the operator's responsibility.

## Event flow

```text
Grafana Alerting
    |
    | POST /api/sentinel/grafana
    | Authorization: Bearer <secret>
    v
Jarvis webhook receiver
    | validate + normalize
    | deduplicate (status + fingerprint)
    | bounded in-memory queue
    v
Sentinel incident service
    |-- resolved alert --> recovery notification
    |
    |-- firing alert ----> investigation acknowledgment
                              |
                              v
                     Read-only evidence collection
                     (optional Homelab MCP)
                              |
                              v
                     AI diagnosis (text only,
                     existing Auto AI provider router)
                              |
                 +------------+-------------+
                 |                          |
                 v                          v
          Spoken summary             Structured report
                 |                          |
                 +------------+-------------+
                              |
                              v
                    Authenticated browser SSE
                              |
                  Console message + optional TTS
                  Console WebUI incident report
```

The server processes webhook groups sequentially. A group may contain firing and resolved alerts; resolved alerts produce a recovery notification, while firing alerts are investigated. A resolved-only group does not invoke AI or create a new incident report.

## Configuration

### Required: Grafana webhook secret

Generate a high-entropy secret:

```bash
openssl rand -hex 32
```

Store it in the private Jarvis `.env` file:

```dotenv
SENTINEL_WEBHOOK_SECRET="<generated-secret>"
```

The base `docker-compose.yml` passes this value into the Jarvis container. The webhook receiver is disabled when the variable is empty. Do not commit the secret or place it in Grafana alert labels, annotations, dashboard variables, or notification text.

Restart/recreate Jarvis after changing the environment variable so the running process receives the new value.

### Optional: Homelab MCP investigation

Set the connection name to the exact name of the existing saved OAuth connection in Jarvis:

```dotenv
SENTINEL_HOMELAB_MCP_CONNECTION_NAME="Homelab MCP"
```

The code fallback is `Homelab MCP`; deployments using a differently named OAuth connection must override it. The name is not the public resource URL or OAuth issuer.

For a Homelab MCP container attached to the existing `utility_default` Docker network, use the optional Compose overlay:

```bash
docker compose \
  -f docker-compose.yml \
  -f docker-compose.sentinel.yml \
  up -d --build jarvis-command jarvis-playwright
```

The overlay attaches only `jarvis-command` to `utility_default` and defaults the internal transport address to:

```text
http://homelab-management-mcp:8083/mcp
```

The overlay does not publish Homelab MCP ports or change the Homelab MCP service. It does not change the OAuth resource identity. The existing OAuth connection must already be authorized and the saved connection name must match `SENTINEL_HOMELAB_MCP_CONNECTION_NAME`.

The internal transport URL can be set explicitly with `SENTINEL_HOMELAB_MCP_URL`. Leave it empty when the optional integration is not being used. Without a working connection, alert handling remains available, but container/Proxmox evidence is unavailable.

A LAN route removes the Cloudflare Tunnel from the MCP transport path; it does not guarantee that OAuth token refresh or JWT signing-key retrieval works during a total internet outage.

### AI provider requirements

Sentinel diagnosis uses the existing Auto AI Provider Router. It does not have a separate Sentinel model setting. The diagnosis request runs with agent tools disabled and Claude Code CLI disallowed; the model receives only the bounded alert/evidence payload and returns a short spoken-ready assessment.

When the connectivity monitor reports internet offline, Auto mode uses configured Ollama Local. Configure and test a local Ollama endpoint/model separately if offline diagnosis is required. If no usable provider is available, the investigation can fail after acknowledging the webhook.

## Configure Grafana Alerting

1. In Grafana, open **Alerting → Contact points**.
2. Add a **Webhook** integration to the contact point that should notify Jarvis. Keep the existing Email integration; do not replace working email delivery.
3. Set the webhook URL to the Jarvis address Grafana can reach:
   - LAN example: `http://192.168.0.22:8087/api/sentinel/grafana`
   - HTTPS reverse-proxy example: `https://<jarvis-host>/api/sentinel/grafana`
4. Configure the Authorization header as a Bearer token using the same `SENTINEL_WEBHOOK_SECRET`.
   - If Grafana presents separate **Authentication Header Scheme** and **Authentication Header Credentials** fields, use scheme `Bearer` and enter only the raw secret as credentials.
   - Do not include the word `Bearer` in the credentials field when Grafana adds the scheme.
   - If configuring a raw HTTP header directly, the complete header is `Authorization: Bearer <secret>`.
5. Save the contact point.
6. Open **Alerting → Notification policies** and ensure the relevant alert labels route to the contact point that contains both the existing Email integration and the Jarvis Webhook integration. Keep the current catch-all/default policy unless you intentionally need a different routing rule.

The Grafana test-notification action is useful for validating connectivity and authentication. A synthetic test notification does not necessarily exercise a real alert-rule state transition or produce a corresponding resolved event. Validate the full lifecycle with a real test alert that fires and then returns to normal.

## Alert labels and exact Docker matching

Sentinel uses Grafana labels to correlate an alert with Docker inventory and to identify the application in firing/resolved notifications. Application names are selected from `service_name`, `service`, `app_name`, `application`, `app`, container-name labels, `name`, then `job` (excluding common exporter/job names and values that merely repeat the host). Notification text intentionally omits probe/instance URLs; when no application label is available, Sentinel falls back to the host, container, or job label. Endpoint details remain available in the structured incident report.

For example, labels `job="jarvis-command"` and `instance="http://192.168.0.21:8087/actuator/health"` produce the notification target **Jarvis Command** without exposing the health endpoint. This is best-effort label interpretation; configure an explicit `app` or `service` label for the most reliable application name.

Sentinel uses the following labels to correlate an alert with Docker inventory. Useful container identity labels include:

- `container`
- `container_name`
- `containerName`
- `docker_container`
- `service`
- `app`
- `name`

The preferred host identity fields are considered in this order:

1. `hostKey`
2. `host_key`
3. `docker_host`
4. `node`
5. `host`
6. `instance`
7. `job`

Use an explicit host label such as `host=util-pve` or `hostKey=util-pve` whenever possible. Do not rely on `job` or `instance` when those labels identify the probe/exporter target rather than the Docker host.

Matching is exact: names are trimmed, compared case-insensitively, and may have Docker's leading slash removed. Sentinel does not use substring or fuzzy matching. When a host label is present, the match is host-scoped. If the alert can match zero or multiple inventory containers, Sentinel does not request container logs.

Example labels for a container-health alert:

```text
alertname="Service(s) Down"
app="zipkin"
host="util-pve"
job="util-pve"
instance="http://192.168.0.22:9411/health"
```

The `instance` value above is a probe URL. The explicit `host` label is what scopes the Docker lookup to `util-pve`.

## What Sentinel collects

When the optional Homelab MCP connection is available, Sentinel uses a fixed read-only allowlist:

| Tool | Purpose |
| --- | --- |
| `get_homelab_capabilities` | Discover available integration capabilities and connectivity metadata. |
| `get_docker_inventory` | Read Docker hosts and container inventory. |
| `list_docker_hosts` | Fallback host inventory. |
| `list_docker_containers` | Fallback container inventory. |
| `list_docker_networks` | Allowlisted Docker network inventory. |
| `get_docker_container_logs` | Read bounded logs after a unique exact container match. |
| `get_docker_container_stats` | Read live stats for a running matched container. |
| `get_proxmox_inventory` | Read Proxmox nodes/guests/storage inventory. |
| `list_proxmox_nodes` | Proxmox node inventory fallback. |
| `list_proxmox_guests` | Proxmox guest inventory fallback. |
| `list_proxmox_storage` | Proxmox storage inventory fallback. |

Collection limits and behavior:

- At most three uniquely matched containers are inspected per webhook.
- Container log requests ask for a bounded tail of 80 lines.
- A log request is made only after there is exactly one Docker inventory match and both its host key and container name are present.
- Live stats are collected only when Docker reports the matched container state as `running`. For an exited or other non-running state, stats are intentionally skipped.
- Evidence is serialized with a prompt-size limit. Common credential/token patterns and JWT-like values are redacted before model submission.
- MCP tool failures are retained as bounded evidence/limitations; they are not interpreted as proof that the relevant infrastructure is offline.

The model does not receive Homelab MCP tools. Evidence collection happens in the server-side investigator before diagnosis. The model cannot issue a second round of tool calls, access the browser, execute commands, or perform remediation.

## Diagnosis and Incident Report

A firing alert produces an initial acknowledgment, followed after investigation by a concise spoken-ready diagnosis. The spoken response is intended to be two to four sentences. A separate deterministic report is created from the alert and collected evidence; the report is not generated by asking the model to invent a table.

When the browser is connected to Jarvis, the diagnosed event is streamed to the Console. Jarvis adds the spoken summary to the chat, optionally plays it through the current Voice Studio TTS configuration when auto-speak is enabled, and opens/updates a **Sentinel Incident Report** WebUI tab. If the WebUI stage was hidden, it is opened in split mode.

The report contains four sections:

1. **Alert details** — Grafana alert name/status, start time, probe target, selected labels, query values, and annotation.
2. **Affected target** — exact matched host/container, ID, image, Docker state/status, health, and restart count when present.
3. **Collected evidence and limitations** — MCP availability, exact-match result, logs, stats collection result, exit-code interpretation, connectivity metadata, OOM metadata, and Proxmox memory readings.
4. **Assessment and next checks** — confirmed findings, unknown root cause when unsupported, and suggested verification steps.

### Finding statuses

| Status | Meaning |
| --- | --- |
| **Verified** | Directly reported by Grafana or the relevant collected inventory/metadata. |
| **Caution** | An interpretation or contextual signal that must not be treated as a proven cause. |
| **Unknown** | The available evidence does not establish the fact or conclusion. |
| **Recommended** | A suggested next verification step; not an action Sentinel has executed. |
| **Not collected** | The check was intentionally skipped by collection policy, such as live stats for an exited container. |

Important interpretation rules:

- Docker state `exited` can explain a failed health probe, but does not explain why the container stopped.
- Exit code 143 is consistent with SIGTERM (128 + signal 15). It does not identify who sent the signal or why.
- Memory utilization by itself is not proof of an OOM kill. Only explicit Docker/kernel OOM evidence supports that conclusion.
- A `connectivityChecked=false` capability field means no successful connectivity result was recorded. Reachability is unknown, not proven down.
- Deprecation warnings in logs are not causal unless linked to a fatal exception or termination.
- A mismatch between Docker `state`, `running`, or status text is reported as inconsistent rather than silently choosing one value.
- Proxmox guest memory findings include guest name and VMID when present in inventory. Missing guest identifiers are not borrowed from the parent node record.

Grafana timestamps are normalized to ISO UTC in the event/report data. The WebUI displays the report-generation timestamp and Grafana alert start time in the browser's local timezone and includes a timezone abbreviation.

## Offline connectivity and Auto AI routing

The connectivity monitor is part of Sentinel's lightweight runtime behavior and informs the existing Auto AI Provider Router. It is separate from Grafana's alert rules and does not represent service/host health.

- The monitor runs every 15 seconds.
- It probes two independent public endpoints in parallel. A successful response from either endpoint is sufficient to consider internet connectivity available.
- Each endpoint request has a four-second timeout.
- On initial startup, if both probes fail, the initial status becomes offline.
- After the monitor has reached online, two consecutive failed checks are required before switching to offline.
- After it has reached offline, two consecutive successful checks are required before restoring online state.
- In Auto Agent mode while offline, Jarvis selects configured Ollama Local and skips cloud providers. When connectivity recovers, the normal configured Auto priority resumes.
- Manual engine selection remains a user override.

The monitor reports internet reachability, not whether a specific provider, OAuth server, DNS name, or homelab endpoint is healthy. Homelab MCP may still depend on OAuth token refresh/JWKS access outside the internal transport route.

## Runtime limits and lifecycle

| Limit/behavior | Current implementation |
| --- | --- |
| Webhook body | JSON parser limit: 256 KB. |
| Alerts per webhook group | At most 50 normalized alert entries. |
| Label/annotation entries | At most 40 entries per map; values are bounded. |
| Waiting queue | At most 10 queued webhook groups, processed sequentially. |
| Duplicate suppression | Same alert status + fingerprint suppressed for five minutes. |
| Dedupe map | Capped at 1,000 entries. |
| Browser events | Realtime only; no durable storage or replay. |

An HTTP 202 means the payload was accepted by the in-memory service, not that diagnosis completed. If the process restarts, pending queue items and dedupe state are lost. A queue-full response is HTTP 503 with `Retry-After: 5`, allowing Grafana to retry according to its delivery policy.

## API and manual verification

The HTTP API details are also listed in the [API Reference](api-reference.md).

A manual webhook test can use a small JSON payload such as:

```json
{
  "receiver": "Jarvis Sentinel",
  "status": "firing",
  "alerts": [
    {
      "status": "firing",
      "fingerprint": "sentinel-manual-test",
      "labels": {
        "alertname": "Sentinel Manual Test",
        "app": "zipkin",
        "host": "util-pve"
      },
      "annotations": {
        "summary": "Manual Sentinel webhook verification"
      }
    }
  ]
}
```

Save it as `payload.json` and submit it from a trusted machine that can reach Jarvis:

```bash
curl -i \
  -H "Authorization: Bearer ${SENTINEL_WEBHOOK_SECRET}" \
  -H "Content-Type: application/json" \
  --data @payload.json \
  http://192.168.0.22:8087/api/sentinel/grafana
```

Use a real, configured alert target for a meaningful investigation test. A synthetic payload with `app=zipkin` and `host=util-pve` will request exact Docker correlation for that target when Homelab MCP is enabled.

### HTTP responses

| Status | Meaning |
| --- | --- |
| `202 Accepted` | Valid webhook accepted; response includes `accepted`, `queuedAlerts`, and `duplicates`. |
| `400 Bad Request` | Invalid JSON shape, unsupported webhook status, or no valid alerts. |
| `401 Unauthorized` | Missing or incorrect Bearer secret. |
| `413 Payload Too Large` | Request exceeds the webhook body limit. |
| `503 Service Unavailable` | Secret not configured or queue full. Queue-full responses include `Retry-After: 5`. |

Example success response:

```json
{
  "accepted": true,
  "queuedAlerts": 1,
  "duplicates": 0
}
```

### Troubleshooting

| Symptom | Checks |
| --- | --- |
| Grafana test returns 401 | Confirm the exact secret matches. When Grafana has separate Bearer scheme and credentials fields, enter only the raw secret in credentials. |
| Grafana receives 503 | Confirm `SENTINEL_WEBHOOK_SECRET` is set in the running container. If the queue is full, honor `Retry-After` and inspect whether investigations are stalled. |
| Grafana cannot connect | Confirm Grafana can resolve/reach the Jarvis URL and published port. Prefer HTTPS through the trusted reverse proxy when crossing an untrusted network. |
| Acknowledgment appears but no useful container evidence | Confirm Homelab MCP OAuth connection name, authorization, internal URL/network, tool availability, and exact `app/container` plus `host/hostKey` labels. |
| Logs are missing | Check that inventory returned one exact container match and that host identity matched. Ambiguous or fuzzy matches deliberately do not trigger logs. |
| Live stats say Not collected | Expected for an exited/non-running container; do not treat this as a collection failure. |
| Root cause remains Unknown | This is intentional when logs/inventory do not establish causality. Inspect Docker events and host logs around the exit time before considering remediation. |
| No voice is heard | Keep the Jarvis browser open and authenticated, enable auto-speak, and check the selected TTS provider or browser speech-synthesis fallback. |
| Offline diagnosis cannot complete | Confirm the connectivity state and that Ollama Local is configured, reachable, and has a usable model. |

Inspect server logs without exposing secrets:

```bash
docker compose logs --since 15m jarvis-command
```

## Verification in development

Run the same checks used by CI:

```bash
bun install --frozen-lockfile
bun run lint
bun run test
bun run build
```

Sentinel unit tests cover webhook normalization, exact/host-scoped Docker matching, refusal of fuzzy or ambiguous matches, evidence/report interpretation, state contradictions, offline connectivity transitions, and duplicate suppression. These tests do not replace a live Grafana delivery test or a real Homelab MCP OAuth/inventory integration test.
