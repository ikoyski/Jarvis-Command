import type { GrafanaWebhookEvent, SentinelAlert } from './types.ts';
import { JarvisOAuthManager } from '../oauthManager.ts';
import { McpHubManager } from '../mcpManager.ts';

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

function alertTarget(alert: SentinelAlert, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = alert.labels[key]?.trim();
    if (value) return value;
  }
  return undefined;
}

function normalizeContainerName(value: string): string {
  return value.replace(/^\/+/, '').trim().toLowerCase();
}

function parseObject(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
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
    private readonly internalUrl = process.env.SENTINEL_HOMELAB_MCP_URL?.trim() || '',
  ) {}

  async collectEvidence(alerts: SentinelAlert[]): Promise<HomelabEvidence> {
    if (!this.internalUrl) {
      return { available: false, detail: 'The internal Homelab MCP endpoint is not configured.', sections: [] };
    }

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
      const containerTarget = alertTarget(alert, ['container', 'container_name', 'containerName', 'docker_container', 'service', 'name']);
      if (!containerTarget || !dockerInventory) continue;
      const containers = Array.isArray(dockerInventory.containers) ? dockerInventory.containers : [];
      const matches = containers
        .map(parseObject)
        .filter((container): container is Record<string, unknown> => Boolean(container))
        .filter((container) => typeof container.name === 'string' &&
          normalizeContainerName(container.name) === normalizeContainerName(containerTarget));

      const hostTarget = alertTarget(alert, ['hostKey', 'host_key', 'docker_host', 'node']);
      const hosts = Array.isArray(dockerInventory.hosts) ? dockerInventory.hosts : [];
      const knownHost = hostTarget
        ? hosts.map(parseObject).find((host) => typeof host?.hostKey === 'string' &&
            host.hostKey.toLowerCase() === hostTarget.toLowerCase())
        : undefined;
      const scopedMatches = knownHost
        ? matches.filter((container) => typeof container.hostKey === 'string' &&
            container.hostKey.toLowerCase() === String(knownHost.hostKey).toLowerCase())
        : matches;

      if (scopedMatches.length !== 1) {
        sections.push({
          name: 'container-log-selection',
          content: scopedMatches.length === 0
            ? `No exact container inventory match was found for "${containerTarget}". No log request was made.`
            : `The name "${containerTarget}" matches multiple hosts. No log request was made to avoid inspecting the wrong container.`,
        });
        continue;
      }

      const container = scopedMatches[0];
      if (typeof container.hostKey !== 'string' || typeof container.name !== 'string') continue;
      await call('get_docker_container_logs', {
        hostKey: container.hostKey,
        containerName: container.name,
        tail: LOG_TAIL,
      });
      await call('get_docker_container_stats', {
        hostKey: container.hostKey,
        containerName: container.name,
      });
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
    const authorization = await this.oauthManager.getSystemAccessToken(this.connectionName);
    if (this.manager && this.accessToken === authorization.accessToken) return this.manager;

    if (!this.manager) this.manager = new McpHubManager();
    const existing = this.manager.listServers().find((server) => server.id === 'ext-sentinel-homelab');
    if (existing) await this.manager.removeServer(existing.id);

    await this.manager.addTrustedInternalHomelabMcpServer({
      name: authorization.connection.name,
      url: this.internalUrl,
      bearerToken: authorization.accessToken,
    });
    this.accessToken = authorization.accessToken;
    return this.manager;
  }
}
