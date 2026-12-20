import type { GrafanaWebhookEvent, SentinelAlert } from './types.ts';
import { JarvisOAuthManager } from '../oauthManager.ts';
import { isTrustedInternalMcpUrl, McpHubManager } from '../mcpManager.ts';

const READ_ONLY_HOMELAB_TOOLS = new Set([
  'get_homelab_capabilities',
  'get_proxmox_inventory',
  'list_proxmox_nodes',
  'list_proxmox_guests',
  'list_proxmox_storage',
  'get_docker_inventory',
  'list_docker_hosts',
  'list_docker_containers',
  'list_docker_networks',
  'get_docker_container_stats',
  'get_docker_container_logs',
]);

const LOG_TAIL = 80;
const MAX_CONTAINER_LOG_INSPECTIONS = 3;

function toBoundedJson(value: unknown, limit = 7_000): string {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    serialized = String(value);
  }
  return redactSensitiveText(serialized).slice(0, limit);
}

function redactSensitiveText(value: string): string {
  return value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b(authorization|password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|[^,\s}]+)/gi, '$1$2[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[JWT REDACTED]');
}

export interface AlertLabelCandidate {
  key: string;
  value: string;
}

function alertLabelCandidates(alert: SentinelAlert, keys: string[]): AlertLabelCandidate[] {
  return keys.flatMap((key) => {
    const value = alert.labels[key]?.trim();
    return value ? [{ key, value }] : [];
  });
}

function normalizeContainerName(value: string): string {
  return value.replace(/^\/+/, '').trim().toLowerCase();
}

function parseObject(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

export function normalizeDockerContainerInventory(value: unknown): Record<string, unknown> | undefined {
  const inventory = parseObject(value);
  if (!inventory) return undefined;
  if (Array.isArray(inventory.containers)) return inventory;
  if (Array.isArray(inventory.items)) {
    return { ...inventory, containers: inventory.items };
  }
  return undefined;
}

export interface ExactDockerContainerMatch {
  containerTargets: AlertLabelCandidate[];
  hostLabels: AlertLabelCandidate[];
  matchedTargetLabels: string[];
  matchedHostLabels: string[];
  nameMatches: Array<Record<string, unknown>>;
  matches: Array<Record<string, unknown>>;
}

/**
 * Match supported Grafana container labels against the full Docker inventory.
 * Matching is exact and remains host-scoped whenever host labels are present.
 */
export function findExactDockerContainerMatches(
  alert: SentinelAlert,
  dockerInventory: Record<string, unknown>,
): ExactDockerContainerMatch {
  const containerTargets = alertLabelCandidates(alert, [
    'container',
    'container_name',
    'containerName',
    'docker_container',
    'service',
    'app',
    'name',
  ]);
  // Use one highest-priority host identity. Some alert rules also carry
  // instance/job labels that describe a probe target rather than the Docker host.
  const preferredHost = alertLabelCandidates(alert, [
    'hostKey',
    'host_key',
    'docker_host',
    'node',
    'host',
    'instance',
    'job',
  ])[0];
  const hostLabels = preferredHost ? [preferredHost] : [];
  const rawContainers = Array.isArray(dockerInventory.containers)
    ? dockerInventory.containers
    : Array.isArray(dockerInventory.items)
      ? dockerInventory.items
      : [];
  const containers = rawContainers
    .map(parseObject)
    .filter((container): container is Record<string, unknown> => Boolean(container));

  const nameMatches = containers.filter((container) => {
    if (typeof container.name !== 'string') return false;
    return containerTargets.some(
      (target) => normalizeContainerName(container.name as string) === normalizeContainerName(target.value),
    );
  });
  const matches = nameMatches.filter((container) => {
    if (hostLabels.length === 0) return true;
    if (typeof container.hostKey !== 'string') return false;
    return hostLabels.some((label) => (container.hostKey as string).toLowerCase() === label.value.toLowerCase());
  });

  const matchedTargetLabels = containerTargets
    .filter((target) => matches.some(
      (container) => typeof container.name === 'string' &&
        normalizeContainerName(container.name) === normalizeContainerName(target.value),
    ))
    .map((target) => `${target.key}=${target.value}`);
  const matchedHostLabels = hostLabels
    .filter((label) => matches.some(
      (container) => typeof container.hostKey === 'string' &&
        container.hostKey.toLowerCase() === label.value.toLowerCase(),
    ))
    .map((label) => `${label.key}=${label.value}`);

  return { containerTargets, hostLabels, matchedTargetLabels, matchedHostLabels, nameMatches, matches };
}


export interface HomelabEvidence {
  available: boolean;
  detail?: string;
  sections: Array<{ name: string; content: string; alertFingerprint?: string }>;
}

export class SentinelHomelabInvestigator {
  private manager: McpHubManager | null = null;
  private accessToken = '';
  private connectionPromise: Promise<McpHubManager | null> | null = null;

  constructor(
    private readonly oauthManager: JarvisOAuthManager,
    private readonly connectionName = process.env.SENTINEL_HOMELAB_MCP_CONNECTION_NAME?.trim() || 'Homelab MCP',
    private readonly connectionUrl = process.env.SENTINEL_HOMELAB_MCP_URL?.trim() || '',
  ) {}

  async collectEvidence(alerts: SentinelAlert[]): Promise<HomelabEvidence> {
    let manager: McpHubManager | null;
    try {
      manager = await this.getConnectedManager();
    } catch (error) {
      return {
        available: false,
        detail: error instanceof Error ? error.message : 'Homelab MCP could not be reached.',
        sections: [],
      };
    }
    if (!manager) return { available: false, detail: 'Homelab MCP is not authorized or connected.', sections: [] };

    const availableTools = new Set(
      manager.listAllTools()
        .filter((tool) => tool.serverId === 'ext-sentinel-homelab' && READ_ONLY_HOMELAB_TOOLS.has(tool.name))
        .map((tool) => tool.name)
    );
    const sections: HomelabEvidence['sections'] = [];
    const call = async (
      toolName: string,
      args: Record<string, unknown> = {},
      alertFingerprint?: string,
    ) => {
      if (!availableTools.has(toolName)) return undefined;
      const result = await manager!.callTool(toolName, args);
      const sectionContext = alertFingerprint ? { alertFingerprint } : {};
      if (result.log.status !== 'ok') {
        sections.push({
          name: toolName,
          content: 'Tool failed: ' + toBoundedJson(result.parsedJson, 1200),
          ...sectionContext,
        });
        return undefined;
      }
      sections.push({
        name: toolName,
        content: toBoundedJson(result.parsedJson),
        ...sectionContext,
      });
      return parseObject(result.parsedJson);
    };

    await call('get_homelab_capabilities');
    const combinedInventoryResult = await call('get_docker_inventory');
    await call('get_proxmox_inventory');

    let dockerInventory = normalizeDockerContainerInventory(combinedInventoryResult);
    let selectedInventorySource = dockerInventory ? 'get_docker_inventory' : 'none';
    const combinedContainerCount = dockerInventory?.containers instanceof Array
      ? dockerInventory.containers.length
      : 0;
    const shouldUseContainerListFallback = !dockerInventory || combinedContainerCount === 0;
    let containerListFallbackAttempted = false;
    let containerListFallbackStatus = availableTools.has('list_docker_containers') ? 'not_needed' : 'not_available';

    let dockerHosts: Record<string, unknown> | undefined;
    if (Array.isArray(dockerInventory?.hosts)) {
      dockerHosts = dockerInventory;
    } else if (!dockerInventory && availableTools.has('list_docker_hosts')) {
      dockerHosts = await call('list_docker_hosts');
    }

    if (shouldUseContainerListFallback && availableTools.has('list_docker_containers')) {
      containerListFallbackAttempted = true;
      const containerListResult = await call('list_docker_containers');
      const normalizedContainerList = normalizeDockerContainerInventory(containerListResult);
      if (normalizedContainerList) {
        dockerInventory = normalizedContainerList;
        selectedInventorySource = 'list_docker_containers';
        containerListFallbackStatus = 'valid_response';
      } else {
        containerListFallbackStatus = containerListResult ? 'unsupported_response' : 'failed_or_empty';
      }
    }

    const selectedContainers = Array.isArray(dockerInventory?.containers)
      ? dockerInventory.containers
      : [];
    const selectedHosts = Array.isArray(dockerInventory?.hosts)
      ? dockerInventory.hosts
      : Array.isArray(dockerHosts?.hosts)
        ? dockerHosts.hosts
        : Array.isArray(dockerHosts?.items)
          ? dockerHosts.items
          : [];
    const selectedErrors = Array.isArray(dockerInventory?.errors)
      ? dockerInventory.errors.filter((item): item is string => typeof item === 'string').slice(0, 8)
      : [];
    sections.push({
      name: 'docker-inventory-diagnostics',
      content: toBoundedJson({
        selectedSource: selectedInventorySource,
        inventoryStatus: typeof dockerInventory?.status === 'string' ? dockerInventory.status : 'unknown',
        hostCount: selectedHosts.length,
        containerCount: selectedContainers.length,
        combinedInventoryStatus: typeof combinedInventoryResult?.status === 'string'
          ? combinedInventoryResult.status
          : combinedInventoryResult ? 'unknown' : 'unavailable',
        combinedInventoryContainerCount: Array.isArray(combinedInventoryResult?.containers)
          ? combinedInventoryResult.containers.length
          : null,
        containerListFallbackAvailable: availableTools.has('list_docker_containers'),
        containerListFallbackAttempted,
        containerListFallbackStatus,
        hosts: selectedHosts.slice(0, 12).map((value) => {
          const host = parseObject(value);
          return host ? {
            hostKey: typeof host.hostKey === 'string' ? host.hostKey : undefined,
            status: typeof host.status === 'string' ? host.status : undefined,
            errorCode: typeof host.errorCode === 'string' ? host.errorCode : undefined,
          } : undefined;
        }).filter(Boolean),
        inventoryErrors: selectedErrors,
        toolFailures: sections
          .filter((item) => item.content.startsWith('Tool failed:'))
          .slice(0, 5)
          .map((item) => ({ tool: item.name, detail: item.content.slice(0, 400) })),
      }),
    });
    if (availableTools.has('list_proxmox_nodes') && !availableTools.has('get_proxmox_inventory')) {
      await call('list_proxmox_nodes');
      await call('list_proxmox_guests');
      await call('list_proxmox_storage');
    }

    // Keep target correlation for every alert; the separate log limit must not truncate the alert group.
    let logInspections = 0;
    for (const alert of alerts) {
      const targetDescription = alertLabelCandidates(alert, [
        'container', 'container_name', 'containerName', 'docker_container', 'service', 'app', 'name',
      ]).map((target) => target.key + '=' + target.value).join(', ') || 'no supported container identity labels';

      if (!dockerInventory) {
        sections.push({
          name: 'container-log-selection',
          alertFingerprint: alert.fingerprint,
          content: 'Docker container inventory was unavailable for [' + targetDescription +
            ']. Combined inventory source: ' + selectedInventorySource +
            '; container-list fallback: ' + containerListFallbackStatus + '. No log request was made.',
        });
        continue;
      }

      const selection = findExactDockerContainerMatches(alert, dockerInventory);
      const { containerTargets, hostLabels, nameMatches, matches } = selection;
      if (matches.length !== 1) {
        const identityDescription = containerTargets.length > 0
          ? containerTargets.map((target) => target.key + '=' + target.value).join(', ')
          : 'no supported container identity labels';
        const hostDescription = hostLabels.length > 0
          ? ' using host labels [' + hostLabels.map((label) => label.key + '=' + label.value).join(', ') + ']'
          : '';
        const nameMatchHosts = [...new Set(nameMatches
          .map((item) => typeof item.hostKey === 'string' ? item.hostKey : '')
          .filter(Boolean))];
        const message = matches.length > 1
          ? 'Alert labels [' + identityDescription + ']' + hostDescription +
            ' match multiple Docker containers. No log request was made to avoid inspecting the wrong container.'
          : nameMatches.length > 0 && hostLabels.length > 0
            ? 'The exact container name matched [' + identityDescription + '], but none of those records matched the alert host labels [' +
              hostLabels.map((label) => label.key + '=' + label.value).join(', ') +
              ']. Inventory host key(s) for that container: [' + (nameMatchHosts.join(', ') || 'not provided') +
              ']. No host-fuzzy match or log request was made.'
            : 'No exact container name match was found for [' + identityDescription +
              '] in the selected Docker inventory (' + selectedInventorySource + '). No log request was made.';
        sections.push({
          name: 'container-log-selection',
          alertFingerprint: alert.fingerprint,
          content: message,
        });
        continue;
      }

      const container = matches[0];
      if (typeof container.hostKey !== 'string' || typeof container.name !== 'string') {
        sections.push({
          name: 'container-log-selection',
          alertFingerprint: alert.fingerprint,
          content: 'A unique container-name match was returned without the required hostKey or name fields. No log request was made.',
        });
        continue;
      }

      const state = typeof container.state === 'string' ? container.state.trim() : '';
      const status = typeof container.status === 'string' ? container.status : '';
      const image = typeof container.image === 'string' ? container.image : '';
      sections.push({
        name: 'container-target-match',
        alertFingerprint: alert.fingerprint,
        content: toBoundedJson({
          match: 'exact',
          matchedAlertLabels: selection.matchedTargetLabels,
          matchedHostLabels: selection.matchedHostLabels,
          container: {
            hostKey: container.hostKey,
            name: container.name,
            state: state || 'unknown',
            status: status || undefined,
            health: typeof container.health === 'string' ? container.health : undefined,
            image: image || undefined,
            restartCount: typeof container.restartCount === 'number' ? container.restartCount : undefined,
            id: typeof container.id === 'string'
              ? container.id
              : typeof container.containerId === 'string'
                ? container.containerId
                : undefined,
            exitCode: typeof container.exitCode === 'number' ? container.exitCode : undefined,
            oomKilled: typeof container.oomKilled === 'boolean' ? container.oomKilled : undefined,
            running: typeof container.running === 'boolean' ? container.running : undefined,
          },
        }, 2_000),
      });

      if (!availableTools.has('get_docker_container_logs')) {
        sections.push({
          name: 'container-log-selection',
          alertFingerprint: alert.fingerprint,
          content: 'The exact container target was matched, but Homelab MCP does not expose the bounded container-log tool.',
        });
      } else if (logInspections < MAX_CONTAINER_LOG_INSPECTIONS) {
        await call('get_docker_container_logs', {
          hostKey: container.hostKey,
          containerName: container.name,
          tail: LOG_TAIL,
        }, alert.fingerprint);
        logInspections += 1;
      } else {
        sections.push({
          name: 'container-log-selection',
          alertFingerprint: alert.fingerprint,
          content: 'The exact container target was matched. Bounded logs were not collected because the per-investigation log limit of ' +
            MAX_CONTAINER_LOG_INSPECTIONS + ' targets was reached.',
        });
      }

      if (state.toLowerCase() === 'running') {
        if (availableTools.has('get_docker_container_stats')) {
          await call('get_docker_container_stats', {
            hostKey: container.hostKey,
            containerName: container.name,
          }, alert.fingerprint);
        } else {
          sections.push({
            name: 'container-stats',
            alertFingerprint: alert.fingerprint,
            content: 'Live stats were not collected because Homelab MCP does not expose the Docker stats tool.',
          });
        }
      } else {
        sections.push({
          name: 'container-stats',
          alertFingerprint: alert.fingerprint,
          content: 'Live stats were skipped for "' + container.name + '" on "' + container.hostKey +
            '" because its Docker state is "' + (state || 'unknown') +
            '". Docker stats are only collected for running containers.',
        });
      }
    }

    const hasInventoryCapability = [
      'get_docker_inventory',
      'list_docker_hosts',
      'list_docker_containers',
      'get_proxmox_inventory',
      'list_proxmox_nodes',
      'list_proxmox_guests',
      'list_proxmox_storage',
    ].some((toolName) => availableTools.has(toolName));
    if (!hasInventoryCapability) {
      return {
        available: false,
        detail: 'Homelab MCP is connected but does not currently expose the required read-only inventory tools.',
        sections,
      };
    }

    return { available: true, sections };
  }

  async close(): Promise<void> {
    if (this.manager) await this.manager.close();
    this.manager = null;
    this.accessToken = '';
  }

  private async getConnectedManager(): Promise<McpHubManager | null> {
    if (this.connectionPromise) return this.connectionPromise;
    this.connectionPromise = this.connect().finally(() => {
      this.connectionPromise = null;
    });
    return this.connectionPromise;
  }

  private async connect(): Promise<McpHubManager | null> {
    const configuredUrl = this.connectionUrl.trim();
    if (!configuredUrl) {
      throw new Error('SENTINEL_HOMELAB_MCP_URL is not configured.');
    }
    if (!isTrustedInternalMcpUrl(configuredUrl)) {
      throw new Error('SENTINEL_HOMELAB_MCP_URL is not listed in TRUSTED_INTERNAL_MCP_ROUTES.');
    }

    const authorization = await this.oauthManager.getSystemAccessToken(this.connectionName);
    if (authorization.connection.url !== configuredUrl) {
      throw new Error('The authorized Homelab MCP URL does not match SENTINEL_HOMELAB_MCP_URL.');
    }
    if (this.manager && this.accessToken === authorization.accessToken) return this.manager;

    if (!this.manager) this.manager = new McpHubManager();
    const existing = this.manager.listServers().find((server) => server.id === 'ext-sentinel-homelab');
    if (existing) await this.manager.removeServer(existing.id);

    await this.manager.addTrustedInternalMcpServer({
      id: 'ext-sentinel-homelab',
      name: authorization.connection.name,
      url: configuredUrl,
      bearerToken: authorization.accessToken,
    });
    this.accessToken = authorization.accessToken;
    return this.manager;
  }
}
