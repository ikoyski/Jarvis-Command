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

export interface ExactDockerContainerMatch {
  containerTargets: AlertLabelCandidate[];
  hostLabels: AlertLabelCandidate[];
  matchedTargetLabels: string[];
  matchedHostLabels: string[];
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

  const matches = containers.filter((container) => {
    if (typeof container.name !== 'string') return false;
    const exactNameMatch = containerTargets.some(
      (target) => normalizeContainerName(container.name as string) === normalizeContainerName(target.value),
    );
    if (!exactNameMatch) return false;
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

  return { containerTargets, hostLabels, matchedTargetLabels, matchedHostLabels, matches };
}


export interface HomelabEvidence {
  available: boolean;
  detail?: string;
  sections: Array<{ name: string; content: string }>;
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
    const sections: Array<{ name: string; content: string }> = [];
    const call = async (toolName: string, args: Record<string, unknown> = {}) => {
      if (!availableTools.has(toolName)) return undefined;
      const result = await manager!.callTool(toolName, args);
      if (result.log.status !== 'ok') {
        sections.push({ name: toolName, content: 'Tool failed: ' + toBoundedJson(result.parsedJson, 1200) });
        return undefined;
      }
      sections.push({ name: toolName, content: toBoundedJson(result.parsedJson) });
      return parseObject(result.parsedJson);
    };

    await call('get_homelab_capabilities');
    let dockerInventory = await call('get_docker_inventory');
    await call('get_proxmox_inventory');

    if (availableTools.has('list_docker_hosts') && !dockerInventory) {
      await call('list_docker_hosts');
    }
    if (!dockerInventory && availableTools.has('list_docker_containers')) {
      dockerInventory = await call('list_docker_containers');
    }
    if (dockerInventory && !Array.isArray(dockerInventory.containers) && Array.isArray(dockerInventory.items)) {
      dockerInventory = { ...dockerInventory, containers: dockerInventory.items };
    }
    if (availableTools.has('list_proxmox_nodes') && !availableTools.has('get_proxmox_inventory')) {
      await call('list_proxmox_nodes');
      await call('list_proxmox_guests');
      await call('list_proxmox_storage');
    }

    let logInspections = 0;
    for (const alert of alerts) {
      if (logInspections >= MAX_CONTAINER_LOG_INSPECTIONS) break;
      if (!dockerInventory) continue;

      const selection = findExactDockerContainerMatches(alert, dockerInventory);
      const { containerTargets, hostLabels, matches } = selection;
      if (matches.length !== 1) {
        const targetDescription = containerTargets.length > 0
          ? containerTargets.map((target) => `${target.key}=${target.value}`).join(', ')
          : 'no supported container identity labels';
        const hostDescription = hostLabels.length > 0
          ? ` using host labels [${hostLabels.map((label) => `${label.key}=${label.value}`).join(', ')}]`
          : '';
        sections.push({
          name: 'container-log-selection',
          content: matches.length === 0
            ? `No exact container/host inventory match was found for [${targetDescription}]${hostDescription}. No log request was made.`
            : `Alert labels [${targetDescription}]${hostDescription} match multiple Docker containers. No log request was made to avoid inspecting the wrong container.`,
        });
        continue;
      }

      const container = matches[0];
      if (typeof container.hostKey !== 'string' || typeof container.name !== 'string') continue;
      const state = typeof container.state === 'string' ? container.state.trim() : '';
      const status = typeof container.status === 'string' ? container.status : '';
      const image = typeof container.image === 'string' ? container.image : '';
      sections.push({
        name: 'container-target-match',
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

      // Docker returns logs for exited containers too, but live stats are only
      // meaningful for running containers.
      await call('get_docker_container_logs', {
        hostKey: container.hostKey,
        containerName: container.name,
        tail: LOG_TAIL,
      });
      if (state.toLowerCase() === 'running') {
        await call('get_docker_container_stats', {
          hostKey: container.hostKey,
          containerName: container.name,
        });
      } else {
        sections.push({
          name: 'container-stats',
          content: `Live stats were skipped for "${container.name}" on "${container.hostKey}" because its Docker state is "${state || 'unknown'}". Docker stats are only collected for running containers.`,
        });
      }
      logInspections += 1;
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
