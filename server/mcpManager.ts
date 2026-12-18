import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import dns from 'node:dns/promises';
import fs from 'fs/promises';
import net from 'net';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import { mediaStackConfigStore, registerMediaStackTools } from './mediaStack.ts';
import { registerSchedulerTools, schedulerService, type ScheduledHomeAssistantAction } from './scheduler.ts';
import {
  callGoogleWorkspaceMcpTool,
  createGoogleWorkspaceApprovalId,
  discoverGoogleWorkspaceMcp,
  getGoogleWorkspaceServiceTitle,
  isGoogleWorkspaceMcpUrl,
  type GoogleWorkspaceApprovalRequest,
  type GoogleWorkspaceApprovalResponse,
} from './googleWorkspaceMcp.ts';
import { assertHomeAssistantScheduledTarget, fetchHomeAssistantRegistries, getHomeAssistantPowerOffWarning, normalizeHomeAssistantStates, removeHomeAssistantEntityState, resolveHomeAssistantControl, upsertHomeAssistantEntityState, type HomeAssistantRegistries, type HomeAssistantState } from './homeAssistant.ts';
import type {
  HomeEntity,
  MapMarker,
  MapRoute,
  McpServerSummary,
  McpToolInfo,
  McpPendingApproval,
  ToolExecutionLog,
} from '../src/types/assistant.ts';

const WORKSPACE_ROOT = path.resolve(process.cwd());
const MAX_GOOGLE_WORKSPACE_ELICITATION_ROUNDS = 3;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

interface PendingHomeAssistantControl {
  entityId: string;
  entityName: string;
  confirmationCode: string;
  warning: string;
  expiresAt: number;
  confirming: boolean;
}

interface ManagedMcpServer {
  id: string;
  name: string;
  transport: McpServerSummary['transport'];
  status: McpServerSummary['status'];
  url?: string;
  command?: string;
  args?: string[];
  description: string;
  client: Client | null;
  tools: McpToolInfo[];
  error?: string;
  customHeaders?: Record<string, string>;
  upstreamToolNames?: Record<string, string>;
  googleWorkspace?: boolean;
}

interface PendingGoogleWorkspaceApproval {
  serverId: string;
  toolName: string;
  upstreamToolName: string;
  args: Record<string, unknown>;
  requestState: string;
  requestKey: string;
  responseFieldName: string;
  round: number;
  expiresAt: number;
  presentation: McpPendingApproval;
}

const initialHomeEntities: HomeEntity[] = [
  {
    entityId: 'light.living_room_main',
    name: 'Living Room Main',
    room: 'Living Room',
    domain: 'light',
    state: 'on',
    attributes: { brightness: 72, powerWatts: 18 },
  },
  {
    entityId: 'light.studio_desk',
    name: 'Workshop Desk Array',
    room: 'Workshop',
    domain: 'light',
    state: 'on',
    attributes: { brightness: 90, powerWatts: 24 },
  },
  {
    entityId: 'light.kitchen_pendant',
    name: 'Kitchen Pendants',
    room: 'Kitchen',
    domain: 'light',
    state: 'off',
    attributes: { brightness: 0, powerWatts: 0 },
  },
  {
    entityId: 'climate.main_thermostat',
    name: 'Main HVAC Climate',
    room: 'Hallway',
    domain: 'climate',
    state: 'heat',
    attributes: { temperature: 20.5, targetTemperature: 21.0, unit: '°C', powerWatts: 420 },
  },
  {
    entityId: 'lock.front_entry',
    name: 'Front Entry Deadbolt',
    room: 'Entryway',
    domain: 'lock',
    state: 'locked',
    attributes: { battery: 92, powerWatts: 1 },
  },
  {
    entityId: 'switch.server_rack_pdu',
    name: 'Rack Telemetry PDU',
    room: 'Workshop',
    domain: 'switch',
    state: 'on',
    attributes: { powerWatts: 185 },
  },
  {
    entityId: 'media_player.living_room_audio',
    name: 'Living Room Hi-Fi',
    room: 'Living Room',
    domain: 'media_player',
    state: 'idle',
    attributes: { powerWatts: 12 },
  },
];

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isBlockedPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '::' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }

  if (net.isIPv4(host)) {
    return isBlockedIpv4(host);
  }

  if (net.isIPv6(host)) {
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice('::ffff:'.length);
      if (net.isIPv4(mapped)) {
        return isBlockedIpv4(mapped);
      }
      const hexGroups = mapped.split(':');
      if (hexGroups.length === 2 && hexGroups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) {
        const hi = parseInt(hexGroups[0], 16);
        const lo = parseInt(hexGroups[1], 16);
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isBlockedIpv4(ipv4);
      }
      return true;
    }
    if (
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host === '::1' ||
      host === '::'
    ) {
      return true;
    }
  }

  return false;
}

export function validateExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http: and https: URLs are permitted.');
  }
  if (isBlockedPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error(
      'Loopback, private network, and link-local addresses are blocked for browser-submitted MCP URLs. For local Home Assistant servers, configure HOME_ASSISTANT_URL in environment secrets.'
    );
  }
  return parsed;
}

export async function validateExternalUrlWithDns(rawUrl: string): Promise<URL> {
  const parsed = validateExternalUrl(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!net.isIP(host)) {
    try {
      const records = await dns.lookup(host, { all: true });
      if (records.some((r) => isBlockedPrivateOrLoopbackHost(r.address))) {
        throw new Error('Hostname resolves to a private, loopback, or link-local IP address.');
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('private, loopback')) {
        throw err;
      }
      // Allow upstream fetch error handling if DNS lookup fails transiently
    }
  }
  return parsed;
}

// Exact URLs in the JSON route list bypass DNS-based SSRF checks.
// All other URLs continue through validateExternalUrlWithDns().
export interface TrustedInternalMcpRoute {
  url: string;
}

export function getConfiguredTrustedInternalMcpRoutes(
  configuredRoutes = process.env.TRUSTED_INTERNAL_MCP_ROUTES || ''
): TrustedInternalMcpRoute[] {
  if (!configuredRoutes.trim()) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(configuredRoutes);
  } catch {
    throw new Error('TRUSTED_INTERNAL_MCP_ROUTES must contain a valid JSON array.');
  }

  if (!Array.isArray(parsed)) {
    throw new Error('TRUSTED_INTERNAL_MCP_ROUTES must contain a JSON array.');
  }

  return parsed.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`TRUSTED_INTERNAL_MCP_ROUTES entry ${index + 1} must be an object.`);
    }

    const route = entry as Record<string, unknown>;
    const unsupportedKeys = Object.keys(route).filter((key) => key !== 'url');
    if (unsupportedKeys.length > 0) {
      throw new Error(`TRUSTED_INTERNAL_MCP_ROUTES entry ${index + 1} contains unsupported fields: ${unsupportedKeys.join(', ')}.`);
    }

    if (typeof route.url !== 'string' || !route.url.trim()) {
      throw new Error(`TRUSTED_INTERNAL_MCP_ROUTES entry ${index + 1} must include a non-empty URL.`);
    }

    return { url: route.url.trim() };
  });
}

export function getConfiguredTrustedInternalMcpUrls(
  configuredRoutes = process.env.TRUSTED_INTERNAL_MCP_ROUTES || ''
): string[] {
  return getConfiguredTrustedInternalMcpRoutes(configuredRoutes).map((route) => route.url);
}

export function isTrustedInternalMcpUrl(
  rawUrl: string,
  configuredRoutes = process.env.TRUSTED_INTERNAL_MCP_ROUTES || ''
): boolean {
  return getConfiguredTrustedInternalMcpRoutes(configuredRoutes)
    .some((route) => route.url === rawUrl.trim());
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    return (await res.text()).slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let out = '';
  try {
    while (received < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const slice = received + value.byteLength > maxBytes ? value.subarray(0, maxBytes - received) : value;
      out += decoder.decode(slice, { stream: true });
      received += slice.byteLength;
      if (received >= maxBytes) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
    out += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  return out;
}

function getIframeBlockReason(headers: Headers): string | undefined {
  const xFrameOptions = (headers.get('x-frame-options') || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);

  if (xFrameOptions.includes('deny')) {
    return 'The response sends X-Frame-Options: DENY.';
  }
  if (xFrameOptions.includes('sameorigin')) {
    return 'The response sends X-Frame-Options: SAMEORIGIN, which prevents embedding on a different origin.';
  }

  const csp = headers.get('content-security-policy') || '';
  const policies = csp.split(',');
  for (const policy of policies) {
    const directive = policy
      .split(';')
      .map((part) => part.trim())
      .find((part) => /^frame-ancestors(?:\s|$)/i.test(part));
    if (!directive) continue;

    const sources = directive
      .replace(/^frame-ancestors\s*/i, '')
      .split(/\s+/)
      .map((source) => source.toLowerCase())
      .filter(Boolean);

    if (sources.length === 0 || sources.includes("'none'")) {
      return "The response's Content-Security-Policy frame-ancestors directive blocks all embedding.";
    }

    // This inspector does not know the public origin hosting Jarvis. Only accept
    // ancestor policies that clearly allow arbitrary web origins or all origins
    // using the relevant scheme. Treat explicit host allowlists as unverified.
    const hasBroadSource = sources.includes('*') || sources.includes('https:') || sources.includes('http:');
    if (!hasBroadSource) {
      return 'The response restricts frame ancestors to an explicit allowlist; Jarvis cannot confirm that its origin is included.';
    }
  }

  return undefined;
}

function resolveConfinedWorkspacePath(relativePath: string): string {
  const cleaned = relativePath.replace(/^\/+/, '');
  const resolved = path.resolve(WORKSPACE_ROOT, cleaned || '.');
  if (resolved !== WORKSPACE_ROOT && !resolved.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error('Access denied: path must remain inside workspace root.');
  }
  const baseName = path.basename(resolved);
  if (baseName.startsWith('.env') || resolved.includes(`${path.sep}.git${path.sep}`)) {
    throw new Error('Access denied: environment secret and git internals are protected.');
  }
  return resolved;
}

export class McpHubManager {
  private servers = new Map<string, ManagedMcpServer>();
  private homeEntities: HomeEntity[] = initialHomeEntities.map((e) => ({
    ...e,
    attributes: { ...e.attributes },
  }));
  private homeEntitiesLoaded = false;
  private homeAssistantRegistries: HomeAssistantRegistries = {};
  private homeAssistantStateSocket: WebSocket | null = null;
  private homeAssistantReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private homeAssistantReconnectAttempts = 0;
  private homeAssistantSubscriptionStopped = false;
  private homeAssistantListeners = new Set<(entities: HomeEntity[]) => void>();
  private pendingHomeAssistantControls = new Map<string, PendingHomeAssistantControl>();
  private pendingGoogleWorkspaceApprovals = new Map<string, PendingGoogleWorkspaceApproval>();
  private recentLogs: ToolExecutionLog[] = [];
  private initialized = false;

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    await this.registerHomeAssistantMcp();
    await this.registerWorkspaceOpsMcp();
    await this.registerSpatialGeoMcp();
    await this.registerWebMediaMcp();
    await this.registerMediaStackMcp();
    await this.registerPlaywrightMcp();
    await this.registerSchedulerMcp();
  }

  isLiveHomeAssistantConfigured(): boolean {
    return Boolean(process.env.HOME_ASSISTANT_URL?.trim() && process.env.HOME_ASSISTANT_TOKEN?.trim());
  }

  getHomeEntitiesSnapshot(): HomeEntity[] {
    if (this.isLiveHomeAssistantConfigured() && !this.homeEntitiesLoaded) return [];
    return this.homeEntities.map((e) => ({ ...e, attributes: { ...e.attributes } }));
  }

  subscribeHomeEntityUpdates(listener: (entities: HomeEntity[]) => void): () => void {
    this.homeAssistantListeners.add(listener);
    if (this.isLiveHomeAssistantConfigured()) {
      if (this.homeEntitiesLoaded) {
        this.startHomeAssistantStateSubscription();
      } else {
        void this.discoverLiveHomeEntities().catch((error) => {
          console.warn('Unable to initialize Home Assistant state updates:', error);
        });
      }
    }
    return () => this.homeAssistantListeners.delete(listener);
  }

  private notifyHomeEntityUpdates(): void {
    const snapshot = this.getHomeEntitiesSnapshot();
    for (const listener of this.homeAssistantListeners) {
      try {
        listener(snapshot);
      } catch (error) {
        console.warn('Home Assistant state listener failed:', error);
      }
    }
  }

  getRecentToolLogs(): ToolExecutionLog[] {
    return this.recentLogs.slice(0, 40);
  }

  private recordLog(entry: ToolExecutionLog) {
    this.recentLogs.unshift(entry);
    if (this.recentLogs.length > 80) {
      this.recentLogs.length = 80;
    }
  }

  private async fetchLiveHa(apiPath: string, init?: RequestInit): Promise<unknown> {
    const baseUrl = process.env.HOME_ASSISTANT_URL?.trim();
    const token = process.env.HOME_ASSISTANT_TOKEN?.trim();
    if (!baseUrl || !token) {
      throw new Error('Live Home Assistant environment variables not configured.');
    }
    const parsedBase = new URL(baseUrl);
    if (parsedBase.protocol !== 'https:' && parsedBase.protocol !== 'http:') {
      throw new Error('Invalid HOME_ASSISTANT_URL protocol.');
    }
    const targetUrl = new URL(apiPath, parsedBase);
    const res = await fetch(targetUrl.toString(), {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init?.headers || {}),
      },
    });
    if (!res.ok) {
      throw new Error(`Home Assistant API error (${res.status}): ${await res.text()}`);
    }
    return res.json();
  }

  private waitForHomeAssistantState(
    entityId: string,
    matchesExpectedState: (state: HomeAssistantState) => boolean,
    timeoutMs = 3_000
  ): Promise<{ state?: HomeAssistantState; confirmed: boolean }> {
    const deadline = Date.now() + timeoutMs;

    return new Promise((resolve) => {
      const poll = async () => {
        let latest: HomeAssistantState | undefined;
        try {
          latest = (await this.fetchLiveHa(
            `/api/states/${encodeURIComponent(entityId)}`
          )) as HomeAssistantState;
          if (latest.entity_id === entityId && matchesExpectedState(latest)) {
            resolve({ state: latest, confirmed: true });
            return;
          }
        } catch {
          // A transient read failure should not turn a successful service call into a false failure.
        }

        if (Date.now() >= deadline) {
          resolve({ ...(latest ? { state: latest } : {}), confirmed: false });
          return;
        }
        setTimeout(() => void poll(), 150);
      };

      void poll();
    });
  }

  private scheduleHomeAssistantReconnect(): void {
    if (this.homeAssistantSubscriptionStopped || this.homeAssistantReconnectTimer) return;
    const delay = Math.min(5_000 * (2 ** Math.min(this.homeAssistantReconnectAttempts, 4)), 60_000);
    this.homeAssistantReconnectAttempts += 1;
    this.homeAssistantReconnectTimer = setTimeout(() => {
      this.homeAssistantReconnectTimer = null;
      this.startHomeAssistantStateSubscription();
    }, delay);
    this.homeAssistantReconnectTimer.unref?.();
  }

  private startHomeAssistantStateSubscription(): void {
    if (this.homeAssistantSubscriptionStopped || this.homeAssistantStateSocket || !this.isLiveHomeAssistantConfigured()) return;

    const baseUrl = process.env.HOME_ASSISTANT_URL!.trim();
    const token = process.env.HOME_ASSISTANT_TOKEN!.trim();
    const wsUrl = new URL('/api/websocket', baseUrl);
    wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';

    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl.toString());
      this.homeAssistantStateSocket = socket;
    } catch (error) {
      console.warn('Unable to open the Home Assistant state WebSocket:', error);
      this.scheduleHomeAssistantReconnect();
      return;
    }

    socket.addEventListener('message', (event) => {
      if (this.homeAssistantStateSocket !== socket) return;
      const raw = (event as MessageEvent).data;
      if (typeof raw !== 'string') return;

      let message: Record<string, unknown>;
      try {
        message = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return;
      }

      if (message.type === 'auth_required') {
        socket.send(JSON.stringify({ type: 'auth', access_token: token }));
        return;
      }
      if (message.type === 'auth_invalid') {
        console.error('Home Assistant rejected the state subscription token.');
        socket.close();
        return;
      }
      if (message.type === 'auth_ok') {
        socket.send(JSON.stringify({ id: 1, type: 'subscribe_events', event_type: 'state_changed' }));
        return;
      }
      if (message.type === 'result' && message.id === 1) {
        if (message.success === true) {
          this.homeAssistantReconnectAttempts = 0;
        } else {
          console.error('Home Assistant state-change subscription was rejected.');
          socket.close();
        }
        return;
      }
      if (message.type !== 'event') return;

      const eventPayload = message.event as {
        event_type?: unknown;
        data?: { entity_id?: unknown; new_state?: HomeAssistantState | null };
      } | undefined;
      if (eventPayload?.event_type !== 'state_changed' || !eventPayload.data) return;
      const entityId = eventPayload.data.entity_id;
      if (typeof entityId !== 'string') return;

      if (eventPayload.data.new_state === null) {
        const nextEntities = removeHomeAssistantEntityState(this.homeEntities, entityId);
        if (nextEntities.length !== this.homeEntities.length) {
          this.homeEntities = nextEntities;
          this.homeEntitiesLoaded = true;
          this.notifyHomeEntityUpdates();
        }
        return;
      }

      const state = eventPayload.data.new_state;
      if (!state || state.entity_id !== entityId) return;
      const nextEntities = upsertHomeAssistantEntityState(this.homeEntities, state, this.homeAssistantRegistries);
      if (nextEntities !== this.homeEntities) {
        this.homeEntities = nextEntities;
        this.homeEntitiesLoaded = true;
        this.notifyHomeEntityUpdates();
      }
    });

    socket.addEventListener('error', () => {
      try { socket.close(); } catch { /* ignore socket shutdown errors */ }
    });
    socket.addEventListener('close', () => {
      if (this.homeAssistantStateSocket === socket) this.homeAssistantStateSocket = null;
      this.scheduleHomeAssistantReconnect();
    });
  }

  private createPendingHomeAssistantControl(entity: HomeEntity): {
    confirmationRequired: true;
    confirmationId: string;
    confirmationCode: string;
    entityId: string;
    entityName: string;
    warning: string;
    expiresInSeconds: number;
    instruction: string;
  } {
    const now = Date.now();
    for (const [id, pending] of this.pendingHomeAssistantControls) {
      if (pending.expiresAt <= now) this.pendingHomeAssistantControls.delete(id);
    }
    if (this.pendingHomeAssistantControls.size >= 50) {
      const oldest = this.pendingHomeAssistantControls.keys().next().value as string | undefined;
      if (oldest) this.pendingHomeAssistantControls.delete(oldest);
    }
    const confirmationId = crypto.randomUUID();
    const confirmationCode = String(crypto.randomInt(100000, 1000000));
    const warning = getHomeAssistantPowerOffWarning({
      entityId: entity.entityId,
      name: entity.name,
      deviceName: entity.deviceName,
      deviceClass: 'outlet',
    });
    this.pendingHomeAssistantControls.set(confirmationId, {
      entityId: entity.entityId,
      entityName: entity.deviceName || entity.name,
      confirmationCode,
      warning,
      expiresAt: now + 10 * 60 * 1000,
      confirming: false,
    });
    return {
      confirmationRequired: true,
      confirmationId,
      confirmationCode,
      entityId: entity.entityId,
      entityName: entity.deviceName || entity.name,
      warning,
      expiresInSeconds: 600,
      instruction: 'No power has been cut. Ask the user to explicitly confirm this shutdown. For conversational approval, present the exact six-digit code and call ha_confirm_device_control only after a later user message explicitly repeats that exact code. Never treat the original request, a general yes, or silence as confirmation.',
    };
  }

  private async confirmHomeAssistantControl(
    confirmationId: string,
    confirmationCode: string
  ): Promise<unknown> {
    const id = confirmationId.trim();
    const code = confirmationCode.trim();
    const pending = this.pendingHomeAssistantControls.get(id);
    if (!pending) throw new Error('That Home Assistant power-off confirmation is missing, expired, or already used. Request the operation again.');
    if (pending.expiresAt <= Date.now()) {
      this.pendingHomeAssistantControls.delete(id);
      throw new Error('That Home Assistant power-off confirmation expired. Request the operation again.');
    }
    if (code !== pending.confirmationCode) {
      throw new Error('The confirmation code does not match. No power was cut.');
    }
    if (pending.confirming) throw new Error('That Home Assistant power-off request is already being processed.');
    if (!this.isLiveHomeAssistantConfigured()) {
      this.pendingHomeAssistantControls.delete(id);
      throw new Error('Live Home Assistant is no longer configured. No power was cut.');
    }

    pending.confirming = true;
    try {
      await this.discoverLiveHomeEntities();
      const entity = this.homeEntities.find((item) => item.entityId === pending.entityId);
      if (!entity || entity.requiresPowerOffConfirmation !== true) {
        throw new Error('The target is no longer identified as Smart Plug - Server. No power was cut.');
      }
      const currentState = (await this.fetchLiveHa(
        `/api/states/${encodeURIComponent(pending.entityId)}`
      )) as HomeAssistantState;
      if (currentState.entity_id !== pending.entityId) {
        throw new Error('Home Assistant returned a different entity than the confirmed target. No power was cut.');
      }
      if (currentState.state !== 'on') {
        this.homeEntities = upsertHomeAssistantEntityState(
          this.homeEntities,
          currentState,
          this.homeAssistantRegistries
        );
        this.notifyHomeEntityUpdates();
        this.pendingHomeAssistantControls.delete(id);
        const updated = this.homeEntities.find((item) => item.entityId === pending.entityId);
        return {
          confirmed: true,
          alreadyOff: true,
          message: `${pending.entityName} is already off; no power command was sent.`,
          ...(updated ? { updated } : {}),
        };
      }

      const serviceCall = resolveHomeAssistantControl(pending.entityId, 'turn_off');
      await this.fetchLiveHa(`/api/services/${serviceCall.domain}/${serviceCall.service}`, {
        method: 'POST',
        body: JSON.stringify(serviceCall.serviceData),
      });
      const { state: refreshedState, confirmed: stateConfirmed } = await this.waitForHomeAssistantState(
        pending.entityId,
        (state) => state.state === 'off'
      );
      if (stateConfirmed && refreshedState) {
        this.homeEntities = upsertHomeAssistantEntityState(
          this.homeEntities,
          refreshedState,
          this.homeAssistantRegistries
        );
        this.homeEntitiesLoaded = true;
        this.notifyHomeEntityUpdates();
      }
      const updated = this.homeEntities.find((item) => item.entityId === pending.entityId);
      this.pendingHomeAssistantControls.delete(id);
      return {
        confirmed: true,
        turnedOff: true,
        stateConfirmed,
        warning: pending.warning,
        updated,
        entityCount: this.homeEntities.length,
      };
    } catch (error) {
      pending.confirming = false;
      throw error;
    }
  }

  private async discoverLiveHomeEntities(): Promise<{
    entities: HomeEntity[];
    scenes: string[];
    registryWarning?: string;
  }> {
    const rawStates = (await this.fetchLiveHa('/api/states')) as HomeAssistantState[];
    const baseUrl = process.env.HOME_ASSISTANT_URL!.trim();
    const token = process.env.HOME_ASSISTANT_TOKEN!.trim();
    let registries: HomeAssistantRegistries = this.homeAssistantRegistries;
    let registryWarning: string | undefined;
    try {
      registries = await fetchHomeAssistantRegistries(baseUrl, token);
      this.homeAssistantRegistries = registries;
    } catch (error) {
      registryWarning = error instanceof Error
        ? `Area metadata could not be loaded: ${error.message}`
        : 'Area metadata could not be loaded.';
    }

    const entities = normalizeHomeAssistantStates(rawStates, registries);
    const scenes = rawStates
      .filter((state) => state.entity_id.startsWith('scene.'))
      .map((state) => String(state.attributes?.friendly_name || state.entity_id))
      .sort((a, b) => a.localeCompare(b));
    this.homeEntities = entities;
    this.homeEntitiesLoaded = true;
    this.notifyHomeEntityUpdates();
    this.startHomeAssistantStateSubscription();
    return { entities, scenes, ...(registryWarning ? { registryWarning } : {}) };
  }


  private async connectInMemoryMcp(
    id: string,
    name: string,
    description: string,
    mcpServer: McpServer
  ): Promise<void> {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'jarvis-command-host', version: '1.0.0' });

    await mcpServer.connect(serverTransport);
    await client.connect(clientTransport);

    const listed = await client.listTools();
    const tools: McpToolInfo[] = (listed.tools || []).map((t) => ({
      serverId: id,
      name: t.name,
      description: t.description || '',
      inputSchema: (t.inputSchema as Record<string, unknown>) || { type: 'object', properties: {} },
    }));

    this.servers.set(id, {
      id,
      name,
      transport: 'builtin',
      status: 'connected',
      description,
      client,
      tools,
    });
  }

  async validateScheduledHomeAssistantTarget(entityId: string): Promise<void> {
    if (!this.isLiveHomeAssistantConfigured()) {
      throw new Error('Scheduled Home Assistant actions require a live Home Assistant connection. Configure HOME_ASSISTANT_URL and HOME_ASSISTANT_TOKEN first.');
    }
    const inventory = await this.discoverLiveHomeEntities();
    const entity = inventory.entities.find((item) => item.entityId === entityId);
    if (!entity) {
      throw new Error('The exact Home Assistant entity was not found in the live inventory. Call ha_list_entities and use a current entity ID.');
    }
    assertHomeAssistantScheduledTarget({
      entityId: entity.entityId,
      name: entity.name,
      ...(entity.deviceName ? { deviceName: entity.deviceName } : {}),
      ...(typeof entity.attributes.deviceClass === 'string' ? { deviceClass: entity.attributes.deviceClass } : {}),
      domain: entity.domain,
      ...(entity.safetyClass ? { safetyClass: entity.safetyClass } : {}),
      ...(entity.requiresPowerOffConfirmation ? { requiresPowerOffConfirmation: true } : {}),
    });
  }

  async executeScheduledHomeAssistantAction(
    action: ScheduledHomeAssistantAction
  ): Promise<{ entityName: string; state: string }> {
    await this.validateScheduledHomeAssistantTarget(action.entityId);
    const inventory = await this.discoverLiveHomeEntities();
    const entity = inventory.entities.find((item) => item.entityId === action.entityId);
    if (!entity) {
      throw new Error('The scheduled Home Assistant target is no longer present in the live inventory.');
    }
    const targetDomain = assertHomeAssistantScheduledTarget({
      entityId: entity.entityId,
      name: entity.name,
      ...(entity.deviceName ? { deviceName: entity.deviceName } : {}),
      ...(typeof entity.attributes.deviceClass === 'string' ? { deviceClass: entity.attributes.deviceClass } : {}),
      domain: entity.domain,
      ...(entity.safetyClass ? { safetyClass: entity.safetyClass } : {}),
      ...(entity.requiresPowerOffConfirmation ? { requiresPowerOffConfirmation: true } : {}),
    });
    if (action.entityId.split('.')[0]?.toLocaleLowerCase() !== targetDomain) {
      throw new Error('The scheduled entity domain no longer matches the live Home Assistant target.');
    }

    const currentState = await this.fetchLiveHa(
      `/api/states/${encodeURIComponent(action.entityId)}`
    ) as HomeAssistantState;
    if (currentState.entity_id !== action.entityId) {
      throw new Error('Home Assistant returned a different entity than the scheduled target.');
    }

    const serviceCall = resolveHomeAssistantControl(action.entityId, action.action, {
      ...(action.brightness !== undefined ? { brightness: action.brightness } : {}),
    });
    if (serviceCall.domain !== targetDomain || !['turn_on', 'turn_off'].includes(serviceCall.service)) {
      throw new Error('The scheduled Home Assistant action failed server-side safety validation.');
    }

    await this.fetchLiveHa(`/api/services/${serviceCall.domain}/${serviceCall.service}`, {
      method: 'POST',
      body: JSON.stringify(serviceCall.serviceData),
    });

    const { state, confirmed } = await this.waitForHomeAssistantState(
      action.entityId,
      (latest) => {
        if (latest.state !== (action.action === 'turn_on' ? 'on' : 'off')) return false;
        if (targetDomain === 'light' && action.action === 'turn_on' && action.brightness !== undefined) {
          const rawBrightness = Number(latest.attributes?.brightness);
          return Number.isFinite(rawBrightness)
            && Math.abs(Math.round((rawBrightness / 255) * 100) - action.brightness) <= 1;
        }
        return true;
      }
    );
    if (!confirmed || !state) {
      throw new Error('Home Assistant accepted the scheduled request but did not confirm the expected device state. Check the device before retrying.');
    }

    this.homeEntities = upsertHomeAssistantEntityState(
      this.homeEntities,
      state,
      this.homeAssistantRegistries
    );
    this.homeEntitiesLoaded = true;
    this.notifyHomeEntityUpdates();
    return { entityName: entity.name, state: state.state };
  }

  private async registerSchedulerMcp(): Promise<void> {
    const server = new McpServer({ name: 'jarvis-scheduler-mcp', version: '1.0.0' });
    registerSchedulerTools(
      server,
      schedulerService,
      async (entityId) => this.validateScheduledHomeAssistantTarget(entityId)
    );
    await this.connectInMemoryMcp(
      'scheduler',
      'Jarvis Scheduler MCP',
      'Persistent server-side timers, alarms, reminders, and validated Home Assistant light or ordinary relay switch schedules.',
      server
    );
  }

  private async registerHomeAssistantMcp(): Promise<void> {
    const server = new McpServer({ name: 'home-assistant-mcp', version: '1.0.0' });

    server.registerTool(
      'ha_list_entities',
      {
        description:
          'Discover all current Home Assistant entities, including dynamically added Smart Life switches, lights, plugs, power sensors, and their assigned Areas. Returns safe state and sensor metadata plus scheduledActionEligible, a server-computed marker for unattended Scheduler actions. An exact switch entity ID in HOME_ASSISTANT_SCHEDULED_RELAY_ALLOWLIST is treated as a confirmed in-wall relay even when Home Assistant labels it as an outlet; protected power devices remain ineligible. Optionally filter by Area/room or exact entity domain.',
        inputSchema: {
          room: z.string().optional().describe('Optional Home Assistant Area name filter, e.g. First Floor or Office / Laundry'),
          domain: z.string().optional().describe('Optional exact entity domain filter, e.g. switch, light, sensor, binary_sensor'),
        },
      },
      async ({ room, domain }) => {
        let entities: HomeEntity[];
        let scenes: string[] = [];
        let registryWarning: string | undefined;

        if (this.isLiveHomeAssistantConfigured()) {
          const liveInventory = await this.discoverLiveHomeEntities();
          entities = liveInventory.entities;
          scenes = liveInventory.scenes;
          registryWarning = liveInventory.registryWarning;
        } else {
          entities = this.homeEntities;
          scenes = ['Movie Night', 'Morning Focus', 'Away Lockup', 'Workshop Bright'];
        }

        const filtered = entities.filter((entity) => {
          if (room && !entity.room.toLowerCase().includes(room.toLowerCase())) return false;
          if (domain && entity.domain !== domain) return false;
          return true;
        });
        const totalPowerWatts = filtered.reduce(
          (sum, entity) => sum + (entity.attributes.powerWatts || 0),
          0
        );

        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              connectionMode: this.isLiveHomeAssistantConfigured() ? 'live-ha' : 'local-mcp-bridge',
              count: filtered.length,
              totalPowerWatts,
              scenes,
              ...(registryWarning ? { registryWarning } : {}),
              entities: filtered,
            }),
          }],
        };
      }
    );

    server.registerTool(
      'ha_control_device',
      {
        description:
          'Control a live Home Assistant light or switch (including each Smart Life gang and smart plug), set a climate target temperature, or lock/unlock a lock. Sensor entities are read-only. Only turning off the device identified as Smart Plug - Server requires a one-time confirmation ID/code and safety warning; other smart plugs execute normally. Confirm the Server plug only through ha_confirm_device_control after the user repeats the exact code in a later turn.',
        inputSchema: {
          entityId: z.string().describe('Exact Home Assistant entity ID returned by ha_list_entities'),
          action: z.enum(['turn_on', 'turn_off', 'toggle', 'set_temperature', 'lock', 'unlock']),
          brightness: z.number().min(0).max(100).optional().describe('Brightness percentage 0-100; light entities only'),
          targetTemperature: z.number().min(10).max(32).optional().describe('Target temperature in Celsius; climate entities only'),
        },
      },
      async ({ entityId, action, brightness, targetTemperature }) => {
        if (this.isLiveHomeAssistantConfigured()) {
          resolveHomeAssistantControl(entityId, action, {
            ...(brightness !== undefined ? { brightness } : {}),
            ...(targetTemperature !== undefined ? { targetTemperature } : {}),
          });
          if (!this.homeEntitiesLoaded) await this.discoverLiveHomeEntities();

          const currentState = (await this.fetchLiveHa(
            `/api/states/${encodeURIComponent(entityId)}`
          )) as HomeAssistantState;
          if (currentState.entity_id !== entityId) {
            throw new Error('Home Assistant returned a different entity than the requested target.');
          }

          let previous = this.homeEntities.find((entity) => entity.entityId === entityId);
          if (!previous) {
            await this.discoverLiveHomeEntities();
            previous = this.homeEntities.find((entity) => entity.entityId === entityId);
          }
          if (!previous) {
            throw new Error('The target entity is not in the supported Home Assistant inventory. Call ha_list_entities and use an exact returned entity ID.');
          }

          const effectiveAction = action === 'toggle'
            ? currentState.state === 'on' ? 'turn_off' : 'turn_on'
            : action;
          if (effectiveAction === 'turn_off' && previous.requiresPowerOffConfirmation === true) {
            const pending = this.createPendingHomeAssistantControl(previous);
            return {
              content: [{
                type: 'text',
                text: JSON.stringify(pending),
              }],
            };
          }

          const serviceCall = resolveHomeAssistantControl(entityId, effectiveAction, {
            ...(brightness !== undefined ? { brightness } : {}),
            ...(targetTemperature !== undefined ? { targetTemperature } : {}),
          });
          await this.fetchLiveHa(`/api/services/${serviceCall.domain}/${serviceCall.service}`, {
            method: 'POST',
            body: JSON.stringify(serviceCall.serviceData),
          });

          const matchesExpectedState = (state: HomeAssistantState): boolean => {
            if (effectiveAction === 'turn_on' || effectiveAction === 'turn_off') {
              if (state.state !== (effectiveAction === 'turn_on' ? 'on' : 'off')) return false;
              if (previous.domain === 'light' && brightness !== undefined && brightness > 0) {
                const rawBrightness = Number(state.attributes?.brightness);
                return Number.isFinite(rawBrightness)
                  && Math.abs(Math.round((rawBrightness / 255) * 100) - brightness) <= 1;
              }
              return true;
            }
            if (effectiveAction === 'lock') return state.state === 'locked';
            if (effectiveAction === 'unlock') return state.state === 'unlocked';
            if (effectiveAction === 'set_temperature' && targetTemperature !== undefined) {
              const reportedTarget = Number(state.attributes?.temperature);
              return Number.isFinite(reportedTarget) && Math.abs(reportedTarget - targetTemperature) < 0.1;
            }
            return true;
          };
          const { state: refreshedState, confirmed } = await this.waitForHomeAssistantState(
            entityId,
            matchesExpectedState
          );

          if (confirmed && refreshedState) {
            this.homeEntities = upsertHomeAssistantEntityState(
              this.homeEntities,
              refreshedState,
              this.homeAssistantRegistries
            );
            this.homeEntitiesLoaded = true;
            this.notifyHomeEntityUpdates();
          }
          const updated = this.homeEntities.find((entity) => entity.entityId === entityId) || previous;

          return {
            content: [{
              type: 'text',
              text: JSON.stringify({ updated, allEntities: this.homeEntities, stateConfirmed: confirmed }),
            }],
          };
        }

        const entity = this.homeEntities.find((item) => item.entityId === entityId);
        if (!entity) {
          return {
            isError: true,
            content: [{ type: 'text', text: `Entity ${entityId} not found.` }],
          };
        }

        if (action === 'turn_on') {
          entity.state = 'on';
          if (entity.domain === 'light') {
            entity.attributes.brightness = brightness ?? (entity.attributes.brightness || 80);
            entity.attributes.powerWatts = Math.round((entity.attributes.brightness / 100) * 26);
          } else if (entity.domain === 'switch') {
            entity.attributes.powerWatts = 185;
          }
        } else if (action === 'turn_off') {
          entity.state = 'off';
          if (entity.domain === 'light') entity.attributes.brightness = 0;
          entity.attributes.powerWatts = 0;
        } else if (action === 'toggle') {
          const nextOn = entity.state !== 'on';
          entity.state = nextOn ? 'on' : 'off';
          if (entity.domain === 'light') {
            entity.attributes.brightness = nextOn ? brightness ?? 75 : 0;
            entity.attributes.powerWatts = nextOn
              ? Math.round(((entity.attributes.brightness || 75) / 100) * 26)
              : 0;
          } else {
            entity.attributes.powerWatts = nextOn ? 185 : 0;
          }
        } else if (action === 'set_temperature' && targetTemperature !== undefined) {
          entity.attributes.targetTemperature = targetTemperature;
          entity.state =
            targetTemperature > (entity.attributes.temperature ?? 20) ? 'heat' : 'cool';
        } else if (action === 'lock') {
          entity.state = 'locked';
        } else if (action === 'unlock') {
          entity.state = 'unlocked';
        }

        this.notifyHomeEntityUpdates();
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({ updated: entity, allEntities: this.homeEntities }),
          }],
        };
      }
    );

    server.registerTool(
      'ha_confirm_device_control',
      {
        description:
          'Confirm a previously prepared Smart Plug - Server power-off request. Call ONLY after the user has explicitly replied in a later turn with the exact six-digit confirmation code returned by ha_control_device. Never infer approval from the original request, a general yes, or silence. The code expires after ten minutes and can be used once.',
        inputSchema: {
          confirmationId: z.string().uuid().describe('One-time confirmation ID returned by the protected ha_control_device request'),
          confirmationCode: z.string().regex(/^\d{6}$/).describe('Exact six-digit code the user explicitly repeated in a subsequent message'),
        },
      },
      async ({ confirmationId, confirmationCode }) => {
        try {
          const result = await this.confirmHomeAssistantControl(confirmationId, confirmationCode);
          return { content: [{ type: 'text', text: JSON.stringify(result) }] };
        } catch (error) {
          return {
            isError: true,
            content: [{ type: 'text', text: error instanceof Error ? error.message : 'Home Assistant confirmation failed.' }],
          };
        }
      }
    );

    server.registerTool(
      'ha_activate_scene',
      {
        description:
          'Activate a real Home Assistant scene by its exact entity ID or friendly name. Live mode only activates scenes discovered from Home Assistant; local demo scenes remain available when no live HA connection is configured.',
        inputSchema: {
          scene: z.string().min(1).describe('Exact scene entity ID or unique friendly name returned by ha_list_entities'),
        },
      },
      async ({ scene }) => {
        if (this.isLiveHomeAssistantConfigured()) {
          const states = (await this.fetchLiveHa('/api/states')) as HomeAssistantState[];
          const requested = scene.trim().toLocaleLowerCase();
          const matches = states.filter((state) => {
            if (!state.entity_id.startsWith('scene.')) return false;
            const friendlyName = String(state.attributes?.friendly_name || '').trim().toLocaleLowerCase();
            return state.entity_id.toLocaleLowerCase() === requested || friendlyName === requested;
          });
          if (matches.length === 0) {
            throw new Error(`Home Assistant scene "${scene}" was not found. Call ha_list_entities to discover available scenes.`);
          }
          if (matches.length > 1) {
            throw new Error(`Scene name "${scene}" is ambiguous. Use an exact scene entity ID instead.`);
          }
          const target = matches[0]!;
          await this.fetchLiveHa('/api/services/scene/turn_on', {
            method: 'POST',
            body: JSON.stringify({ entity_id: target.entity_id }),
          });
          const refreshedInventory = await this.discoverLiveHomeEntities();
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                sceneActivated: String(target.attributes?.friendly_name || target.entity_id),
                entityId: target.entity_id,
                entityCount: refreshedInventory.entities.length,
                connectionMode: 'live-ha',
              }),
            }],
          };
        }

        const supportedScenes = ['Movie Night', 'Morning Focus', 'Away Lockup', 'Workshop Bright'];
        if (!supportedScenes.includes(scene)) {
          return {
            isError: true,
            content: [{ type: 'text', text: `Unknown local demo scene "${scene}".` }],
          };
        }
        for (const entity of this.homeEntities) {
          if (scene === 'Movie Night') {
            if (entity.entityId === 'light.living_room_main') {
              entity.state = 'on';
              entity.attributes.brightness = 20;
              entity.attributes.powerWatts = 6;
            } else if (entity.domain === 'light') {
              entity.state = 'off';
              entity.attributes.brightness = 0;
              entity.attributes.powerWatts = 0;
            } else if (entity.domain === 'media_player') {
              entity.state = 'playing';
              entity.attributes.powerWatts = 68;
            }
          } else if (scene === 'Morning Focus') {
            if (entity.domain === 'light') {
              entity.state = 'on';
              entity.attributes.brightness = 85;
              entity.attributes.powerWatts = 22;
            } else if (entity.domain === 'climate') {
              entity.attributes.targetTemperature = 21.5;
            }
          } else if (scene === 'Away Lockup') {
            if (entity.domain === 'light' || entity.domain === 'media_player') {
              entity.state = 'off';
              entity.attributes.brightness = 0;
              entity.attributes.powerWatts = 0;
            } else if (entity.domain === 'lock') {
              entity.state = 'locked';
            } else if (entity.domain === 'climate') {
              entity.attributes.targetTemperature = 17.5;
            }
          } else if (scene === 'Workshop Bright') {
            if (entity.entityId === 'light.studio_desk') {
              entity.state = 'on';
              entity.attributes.brightness = 100;
              entity.attributes.powerWatts = 26;
            }
          }
        }

        return {
          content: [{
            type: 'text',
            text: JSON.stringify({ sceneActivated: scene, entities: this.homeEntities }),
          }],
        };
      }
    );

    await this.connectInMemoryMcp(
      'home-assistant',
      'Home Assistant MCP',
      this.isLiveHomeAssistantConfigured()
        ? 'Connected to live Home Assistant API bridge'
        : 'Stateful Home Assistant MCP server (lights, HVAC climate, locks, scenes)',
      server
    );
  }

  private async registerWorkspaceOpsMcp(): Promise<void> {
    const server = new McpServer({ name: 'workspace-ops-mcp', version: '1.0.0' });

    server.registerTool(
      'workspace_list_files',
      {
        description: 'List files and directories inside the current project workspace.',
        inputSchema: {
          subpath: z.string().optional().describe('Relative directory path, defaults to project root'),
        },
      },
      async ({ subpath }) => {
        const dir = resolveConfinedWorkspacePath(subpath || '.');
        const entries = await fs.readdir(dir, { withFileTypes: true });
        const filtered = entries
          .filter((e) => !e.name.startsWith('.env') && e.name !== 'node_modules' && e.name !== '.git')
          .map((e) => ({
            name: e.name,
            type: e.isDirectory() ? 'directory' : 'file',
          }));
        return {
          content: [{ type: 'text', text: JSON.stringify({ path: subpath || '.', entries: filtered }) }],
        };
      }
    );

    server.registerTool(
      'workspace_read_file',
      {
        description: 'Read a source or configuration file inside the project workspace.',
        inputSchema: {
          filePath: z.string().describe('Relative path to the file, e.g. package.json or src/App.tsx'),
        },
      },
      async ({ filePath }) => {
        const target = resolveConfinedWorkspacePath(filePath);
        const content = await fs.readFile(target, 'utf8');
        const truncated = content.slice(0, 8000);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ filePath, length: content.length, content: truncated }),
            },
          ],
        };
      }
    );

    server.registerTool(
      'system_runtime_metrics',
      {
        description: 'Get live host CPU, memory utilization, platform, server uptime, and the authoritative current date/time from the Jarvis Scheduler clock.',
        inputSchema: {},
      },
      async () => {
        const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
        const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
        const usedMemMb = totalMemMb - freeMemMb;
        const cpus = os.cpus();
        const load = os.loadavg();
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                platform: os.platform(),
                arch: os.arch(),
                cpuModel: cpus[0]?.model || 'unknown',
                cpuCores: cpus.length,
                loadAvg1m: Number(load[0].toFixed(2)),
                totalMemMb,
                usedMemMb,
                memoryUsedPct: Number(((usedMemMb / totalMemMb) * 100).toFixed(1)),
                uptimeSeconds: Math.round(process.uptime()),
                dateTime: schedulerService.getCurrentDateTime(),
              }),
            },
          ],
        };
      }
    );

    await this.connectInMemoryMcp(
      'workspace-ops',
      'Claude Code Workspace MCP',
      'Project file explorer, code inspector, and live host runtime telemetry',
      server
    );
  }

  private async registerSpatialGeoMcp(): Promise<void> {
    const server = new McpServer({ name: 'spatial-geo-mcp', version: '1.0.0' });

    server.registerTool(
      'geo_open_meteo_weather',
      {
        description: 'Fetch real-time weather conditions for any latitude and longitude via Open-Meteo.',
        inputSchema: {
          latitude: z.number().min(-90).max(90),
          longitude: z.number().min(-180).max(180),
          locationName: z.string().optional(),
        },
      },
      async ({ latitude, longitude, locationName }) => {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(
          latitude
        )}&longitude=${encodeURIComponent(
          longitude
        )}&current=temperature_2m,wind_speed_10m,relative_humidity_2m,weather_code`;
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`Open-Meteo HTTP ${res.status}`);
        }
        const data = await res.json();
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                locationName: locationName || `${latitude.toFixed(2)}, ${longitude.toFixed(2)}`,
                latitude,
                longitude,
                current: data.current,
                units: data.current_units,
              }),
            },
          ],
        };
      }
    );

    server.registerTool(
      'geo_compute_route',
      {
        description: 'Compute great-circle distance and estimated travel time between map waypoints.',
        inputSchema: {
          markers: z.array(
            z.object({
              id: z.string(),
              label: z.string(),
              lat: z.number(),
              lng: z.number(),
            })
          ),
        },
      },
      async ({ markers }) => {
        const toRad = (deg: number) => (deg * Math.PI) / 180;
        const routes: MapRoute[] = [];
        for (let i = 0; i < markers.length - 1; i++) {
          const a = markers[i];
          const b = markers[i + 1];
          const R = 6371;
          const dLat = toRad(b.lat - a.lat);
          const dLng = toRad(b.lng - a.lng);
          const h =
            Math.sin(dLat / 2) ** 2 +
            Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
          const km = Number((2 * R * Math.asin(Math.sqrt(h))).toFixed(2));
          routes.push({
            id: `route-${i + 1}`,
            label: `${a.label} → ${b.label}`,
            fromId: a.id,
            toId: b.id,
            distanceKm: km,
            etaMinutes: Math.max(2, Math.round((km / 48) * 60)),
          });
        }
        return {
          content: [{ type: 'text', text: JSON.stringify({ routes }) }],
        };
      }
    );

    await this.connectInMemoryMcp(
      'spatial-geo',
      'Spatial & Weather MCP',
      'Real-time Open-Meteo telemetry, coordinate plotting, and waypoint routing',
      server
    );
  }

  private async registerWebMediaMcp(): Promise<void> {
    const server = new McpServer({ name: 'web-media-mcp', version: '1.0.0' });

    server.registerTool(
      'web_search_youtube',
      {
        description:
          'Search YouTube for real videos matching a topic or query, returning playable videoId, title, channel, and watch URL.',
        inputSchema: {
          query: z.string().describe('Search query, e.g. "Iron Man Jarvis UI" or "lofi beats"'),
          limit: z.number().min(1).max(8).optional().describe('Max results to return (default 4)'),
        },
      },
      async ({ query, limit }) => {
        const maxResults = limit ?? 4;
        const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
        const res = await fetch(searchUrl, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9',
          },
        });
        if (!res.ok) {
          throw new Error(`YouTube search HTTP ${res.status}`);
        }
        const html = await res.text();
        const videos: Array<{
          videoId: string;
          title: string;
          channel: string;
          url: string;
        }> = [];

        const dataMatch = html.match(/var ytInitialData = (\{.+?\});<\/script>/s);
        if (dataMatch?.[1]) {
          try {
            const parsed = JSON.parse(dataMatch[1]) as {
              contents?: {
                twoColumnSearchResultsRenderer?: {
                  primaryContents?: {
                    sectionListRenderer?: {
                      contents?: Array<{
                        itemSectionRenderer?: {
                          contents?: Array<{
                            videoRenderer?: {
                              videoId?: string;
                              title?: { runs?: Array<{ text?: string }> };
                              ownerText?: { runs?: Array<{ text?: string }> };
                            };
                          }>;
                        };
                      }>;
                    };
                  };
                };
              };
            };

            const sections =
              parsed.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
                ?.contents || [];

            for (const sec of sections) {
              const items = sec.itemSectionRenderer?.contents || [];
              for (const item of items) {
                const vr = item.videoRenderer;
                if (vr?.videoId && /^[a-zA-Z0-9_-]{11}$/.test(vr.videoId)) {
                  const title =
                    vr.title?.runs?.map((r) => r.text || '').join('').trim() || 'YouTube Video';
                  const channel =
                    vr.ownerText?.runs?.map((r) => r.text || '').join('').trim() || 'YouTube';
                  videos.push({
                    videoId: vr.videoId,
                    title,
                    channel,
                    url: `https://www.youtube.com/watch?v=${vr.videoId}`,
                  });
                  if (videos.length >= maxResults) break;
                }
              }
              if (videos.length >= maxResults) break;
            }
          } catch {
            // Fallback regex below
          }
        }

        if (videos.length === 0) {
          const idMatches = Array.from(html.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g));
          const seen = new Set<string>();
          for (const m of idMatches) {
            const vid = m[1];
            if (!seen.has(vid)) {
              seen.add(vid);
              videos.push({
                videoId: vid,
                title: `${query} (${vid})`,
                channel: 'YouTube',
                url: `https://www.youtube.com/watch?v=${vid}`,
              });
              if (videos.length >= maxResults) break;
            }
          }
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ query, count: videos.length, videos }),
            },
          ],
        };
      }
    );

    server.registerTool(
      'web_search_tavily',
      {
        description: 'Search the public web using Tavily for current information, sourced facts, recent news, and discovery of pages to extract. Returns ranked source titles, URLs, dates, snippets, and relevance scores.',
        inputSchema: {
          query: z.string().min(2).max(400).describe('A focused web search query.'),
          limit: z.number().int().min(1).max(10).optional().describe('Maximum results (default 5).'),
          searchDepth: z.enum(['basic', 'advanced']).optional().describe('Use basic for routine searches and advanced for difficult research.'),
          topic: z.enum(['general', 'news', 'finance']).optional().describe('Search vertical; use news for current events.'),
          timeRange: z.enum(['day', 'week', 'month', 'year']).optional().describe('Optional recency filter.'),
        },
      },
      async ({ query, limit, searchDepth, topic, timeRange }) => {
        const apiKey = process.env.TAVILY_API_KEY?.trim();
        if (!apiKey) throw new Error('TAVILY_API_KEY is not configured. Add it to the server .env to enable Web Search and Web Research.');
        const response = await fetch('https://api.tavily.com/search', {
          method: 'POST', signal: AbortSignal.timeout(25000),
          headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: query.trim(), search_depth: searchDepth || 'basic', topic: topic || 'general',
            max_results: limit ?? 5, include_answer: false, include_raw_content: false,
            ...(timeRange ? { time_range: timeRange } : {}),
          }),
        });
        if (!response.ok) throw new Error('Tavily Search API error (' + response.status + '): ' + (await response.text()).slice(0, 500));
        const data = (await response.json()) as {
          results?: Array<{title?:string;url?:string;content?:string;score?:number;published_date?:string}>;
          response_time?: number;
        };
        const results = (data.results || []).slice(0, limit ?? 5).map(item => ({
          title: String(item.title || 'Untitled source').slice(0, 300), url: String(item.url || ''),
          publishedDate: item.published_date || null, score: typeof item.score === 'number' ? item.score : null,
          content: String(item.content || '').slice(0, 1800),
        })).filter(item => item.url.startsWith('https://') || item.url.startsWith('http://'));
        return { content: [{ type: 'text', text: JSON.stringify({ query, count: results.length, results, responseTimeSeconds: data.response_time ?? null }) }] };
      }
    );

    server.registerTool(
      'web_extract_tavily',
      {
        description: 'Extract readable content from up to five public webpages using Tavily. Use after web_search_tavily to examine authoritative or directly relevant sources before synthesizing research.',
        inputSchema: {
          urls: z.array(z.string().url()).min(1).max(5).describe('One to five public HTTP or HTTPS source URLs from Tavily search results.'),
          extractDepth: z.enum(['basic', 'advanced']).optional().describe('Extraction depth.'),
        },
      },
      async ({ urls, extractDepth }) => {
        const apiKey = process.env.TAVILY_API_KEY?.trim();
        if (!apiKey) throw new Error('TAVILY_API_KEY is not configured. Add it to the server .env to enable Web Search and Web Research.');
        const safeUrls = await Promise.all(urls.map(async raw => (await validateExternalUrlWithDns(raw)).toString()));
        const response = await fetch('https://api.tavily.com/extract', {
          method: 'POST', signal: AbortSignal.timeout(35000),
          headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ urls: safeUrls, extract_depth: extractDepth || 'basic', format: 'markdown' }),
        });
        if (!response.ok) throw new Error('Tavily Extract API error (' + response.status + '): ' + (await response.text()).slice(0, 500));
        const data = (await response.json()) as { results?: Array<{url?:string;raw_content?:string;content?:string;title?:string;error?:string}> };
        const results = (data.results || []).slice(0, 5).map(item => ({
          title: String(item.title || '').slice(0, 300), url: String(item.url || ''),
          content: String(item.raw_content || item.content || '').slice(0, 9000),
          ...(item.error ? { error: String(item.error).slice(0, 300) } : {}),
        }));
        return { content: [{ type: 'text', text: JSON.stringify({ requested: safeUrls.length, extracted: results.filter(r => r.content.length > 0).length, results }) }] };
      }
    );

    server.registerTool(
      'web_inspect_url',
      {
        description:
          'Inspect a public HTTP/HTTPS webpage URL, safely validate up to five redirect targets, extract its page title and HTTP status, and preflight X-Frame-Options and Content-Security-Policy frame-ancestors headers. iframeFriendly only means these inspected response headers did not block embedding; it does not guarantee browser rendering.',
        inputSchema: {
          url: z.string().describe('Public https:// or http:// URL to inspect'),
        },
      },
      async ({ url }) => {
        const requestedUrl = await validateExternalUrlWithDns(url);
        let currentUrl = requestedUrl;
        let res: Response | undefined;

        // Validate every redirect target instead of allowing fetch() to follow
        // redirects that could point the server-side inspector at private hosts.
        for (let redirectCount = 0; redirectCount <= 5; redirectCount += 1) {
          res = await fetch(currentUrl.toString(), {
            method: 'GET',
            redirect: 'manual',
            signal: AbortSignal.timeout(15000),
            headers: {
              'User-Agent': 'JarvisCommand/1.0',
            },
          });

          const isRedirect = [301, 302, 303, 307, 308].includes(res.status);
          const location = res.headers.get('location');
          if (!isRedirect || !location) break;

          if (redirectCount === 5) {
            await res.body?.cancel();
            throw new Error('The webpage exceeded the maximum of five redirects.');
          }

          await res.body?.cancel();
          currentUrl = await validateExternalUrlWithDns(new URL(location, currentUrl).toString());
        }

        if (!res) {
          throw new Error('The webpage inspection did not receive an HTTP response.');
        }

        const body = await readBoundedText(res, 64 * 1024);
        const titleMatch = body.match(/<title[^>]*>([^<]+)<\/title>/i);
        const pageTitle = titleMatch?.[1]?.trim() || currentUrl.hostname;
        const blockReason = getIframeBlockReason(res.headers);
        const httpOk = res.status >= 200 && res.status < 300;
        const reason = !httpOk
          ? `The webpage returned HTTP ${res.status}.`
          : blockReason;

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                requestedUrl: requestedUrl.toString(),
                url: currentUrl.toString(),
                status: res.status,
                contentType: res.headers.get('content-type') || '',
                pageTitle,
                iframeFriendly: httpOk && !blockReason,
                ...(reason ? { reason } : {}),
              }),
            },
          ],
        };
      }
    );

    await this.connectInMemoryMcp(
      'web-media',
      'Web & YouTube MCP',
      'Search real YouTube videos and inspect public webpages for WebUI embedding',
      server
    );
  }

  private async registerMediaStackMcp(): Promise<void> {
    const server = new McpServer({ name: 'jarvis-media-stack-mcp', version: '1.0.0' });
    registerMediaStackTools(server, mediaStackConfigStore);
    await this.connectInMemoryMcp(
      'media-stack',
      'Media Stack MCP',
      'Jellyfin library search, browsing, client discovery and explicit remote playback control, plus read-only Sonarr, Radarr, Prowlarr, and qBittorrent tools.',
      server
    );
  }

  private async sendStatelessJsonRpc(
    url: string,
    headers: Record<string, string>,
    method: string,
    params?: Record<string, unknown>,
    isNotification = false
  ): Promise<unknown> {
    const payload: Record<string, unknown> = {
      jsonrpc: '2.0',
      method,
    };
    if (!isNotification) {
      payload.id = Date.now() + Math.floor(Math.random() * 1000);
    }
    if (params !== undefined) {
      payload.params = params;
    }

    const res = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(25000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-11-25',
        ...headers,
      },
      body: JSON.stringify(payload),
    });

    if (isNotification && (res.status === 202 || res.status === 204 || res.ok)) {
      return null;
    }

    const contentType = res.headers.get('content-type') || '';
    const rawText = await res.text();

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${rawText.slice(0, 300) || res.statusText}`);
    }

    if (!rawText.trim()) {
      return {};
    }

    let parsed: { result?: unknown; error?: { code?: number; message?: string } } | null = null;
    if (contentType.includes('text/event-stream') || rawText.includes('\ndata:') || rawText.startsWith('data:')) {
      const dataLines = rawText
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .filter(Boolean);
      for (let i = dataLines.length - 1; i >= 0; i--) {
        try {
          const candidate = JSON.parse(dataLines[i]) as {
            result?: unknown;
            error?: { code?: number; message?: string };
          };
          if (candidate && (candidate.result !== undefined || candidate.error !== undefined)) {
            parsed = candidate;
            break;
          }
        } catch {
          // continue scanning SSE data frames
        }
      }
    } else {
      parsed = JSON.parse(rawText) as {
        result?: unknown;
        error?: { code?: number; message?: string };
      };
    }

    if (!parsed) {
      throw new Error('Stateless MCP endpoint returned an unreadable response.');
    }
    if (parsed.error) {
      throw new Error(parsed.error.message || `MCP JSON-RPC error ${parsed.error.code ?? ''}`);
    }
    return parsed.result;
  }

  async addTrustedInternalMcpServer(input: {
    id?: string;
    name: string;
    url: string;
    bearerToken: string;
  }): Promise<McpServerSummary> {
    const exactUrl = input.url.trim();
    if (!isTrustedInternalMcpUrl(exactUrl)) {
      throw new Error('This MCP URL is not listed in TRUSTED_INTERNAL_MCP_ROUTES.');
    }
    let trustedUrl: URL;
    try {
      trustedUrl = new URL(exactUrl);
    } catch {
      throw new Error('The trusted internal MCP URL is invalid.');
    }
    const stableId = input.id?.trim() ||
      `ext-trusted-${crypto.createHash('sha256').update(exactUrl).digest('hex').slice(0, 16)}`;
    return this.connectRemoteMcpServer({
      id: stableId,
      name: input.name,
      transport: 'streamable-http',
      url: exactUrl,
      bearerToken: input.bearerToken,
    }, trustedUrl);
  }

  async addRemoteMcpServer(input: {
    id?: string;
    name: string;
    transport: 'streamable-http' | 'stateless-http' | 'sse';
    url: string;
    bearerToken?: string;
    clientId?: string;
    clientSecret?: string;
    headerMode?: 'auto' | 'cloudflare-access' | 'custom';
    customHeaders?: Record<string, string>;
  }): Promise<McpServerSummary> {
    const googleWorkspace = isGoogleWorkspaceMcpUrl(input.url);
    if (googleWorkspace && input.transport !== 'stateless-http') {
      throw new Error('Google Workspace MCP requires the stateless-http transport and the dedicated Google OAuth connection flow.');
    }
    if (googleWorkspace && !input.bearerToken?.trim()) {
      throw new Error('Google Workspace MCP must be connected through Jarvis OAuth; a bearer access token is required.');
    }
    const validatedUrl = await validateExternalUrlWithDns(input.url);
    return this.connectRemoteMcpServer(input, validatedUrl);
  }

  private async connectRemoteMcpServer(input: {
    id?: string;
    name: string;
    transport: 'streamable-http' | 'stateless-http' | 'sse';
    url: string;
    bearerToken?: string;
    clientId?: string;
    clientSecret?: string;
    headerMode?: 'auto' | 'cloudflare-access' | 'custom';
    customHeaders?: Record<string, string>;
  }, validatedUrl: URL): Promise<McpServerSummary> {
    const generatedId = `ext-${input.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')}-${Date.now().toString(36)}`;
    const id = input.id?.trim() || generatedId;
    if (!/^ext-[a-z0-9-]+$/.test(id) || this.servers.has(id)) {
      throw new Error('Invalid or duplicate remote MCP server registration ID.');
    }

    const headers: Record<string, string> = {};
    if (input.bearerToken && input.bearerToken.trim()) {
      headers.Authorization = `Bearer ${input.bearerToken.trim()}`;
    }
    const cleanClientId = input.clientId?.trim() || '';
    const cleanClientSecret = input.clientSecret?.trim() || '';

    if (cleanClientId) {
      if (input.headerMode === 'cloudflare-access') {
        headers['CF-Access-Client-Id'] = cleanClientId;
        if (cleanClientSecret) headers['CF-Access-Client-Secret'] = cleanClientSecret;
      } else {
        headers['X-Client-Id'] = cleanClientId;
        headers['CF-Access-Client-Id'] = cleanClientId;
        if (cleanClientSecret) {
          headers['X-Client-Secret'] = cleanClientSecret;
          headers['CF-Access-Client-Secret'] = cleanClientSecret;
        }
      }
    }

    if (input.customHeaders && typeof input.customHeaders === 'object') {
      for (const [k, v] of Object.entries(input.customHeaders)) {
        const cleanKey = k.trim();
        const cleanVal = String(v).trim();
        if (/^[a-zA-Z0-9-]+$/.test(cleanKey) && !/[\r\n]/.test(cleanVal) && cleanVal.length > 0) {
          headers[cleanKey] = cleanVal;
        }
      }
    }

    const clientName = cleanClientId || 'jarvis-command-host';

    const googleWorkspace = isGoogleWorkspaceMcpUrl(validatedUrl.toString());
    const tryGoogleWorkspaceConnect = async () => {
      const accessToken = input.bearerToken?.trim() || '';
      const discovered = await discoverGoogleWorkspaceMcp(validatedUrl.toString(), accessToken);
      return {
        client: null as Client | null,
        listed: { tools: discovered.tools },
        mode: 'stateless-http' as const,
      };
    };

    const tryStatelessConnect = async () => {
      await this.sendStatelessJsonRpc(validatedUrl.toString(), headers, 'initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: clientName, version: '1.0.0' },
      });
      await this.sendStatelessJsonRpc(
        validatedUrl.toString(),
        headers,
        'notifications/initialized',
        undefined,
        true
      ).catch(() => undefined);

      const toolsResult = (await this.sendStatelessJsonRpc(
        validatedUrl.toString(),
        headers,
        'tools/list',
        {}
      )) as {
        tools?: Array<{
          name: string;
          description?: string;
          inputSchema?: Record<string, unknown>;
        }>;
      };
      return {
        client: null as Client | null,
        listed: { tools: toolsResult?.tools || [] },
        mode: 'stateless-http' as const,
      };
    };

    const trySdkConnect = async (mode: 'streamable-http' | 'sse') => {
      const client = new Client({ name: clientName, version: '1.0.0' });
      const transport =
        mode === 'streamable-http'
          ? new StreamableHTTPClientTransport(validatedUrl, {
              requestInit: { headers },
            })
          : new SSEClientTransport(validatedUrl, {
              requestInit: { headers },
            });
      await client.connect(transport);
      const listed = await client.listTools();
      return { client, listed, mode };
    };

    try {
      let connected;
      if (googleWorkspace) {
        connected = await tryGoogleWorkspaceConnect();
      } else if (input.transport === 'stateless-http') {
        connected = await tryStatelessConnect();
      } else {
        try {
          connected = await trySdkConnect(input.transport);
        } catch (primaryErr) {
          const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
          const isAuthFailure =
            msg.includes('401') || msg.includes('403') || msg.includes('Unauthorized');
          if (input.transport === 'streamable-http' && !isAuthFailure) {
            try {
              connected = await tryStatelessConnect();
            } catch {
              connected = await trySdkConnect('sse');
            }
          } else {
            throw primaryErr;
          }
        }
      }

      const tools: McpToolInfo[] = (connected.listed.tools || []).map((t) => ({
        serverId: id,
        name: t.name,
        description: t.description || '',
        inputSchema: (t.inputSchema as Record<string, unknown>) || { type: 'object', properties: {} },
      }));

      const entry: ManagedMcpServer = {
        id,
        name: input.name.trim(),
        transport: connected.mode,
        status: 'connected',
        url: validatedUrl.toString(),
        description: googleWorkspace
          ? `${getGoogleWorkspaceServiceTitle(validatedUrl.toString())} (Google Workspace MCP)`
          : `Remote ${connected.mode.toUpperCase()} MCP server`,
        client: connected.client,
        tools,
        customHeaders: headers,
        ...(googleWorkspace ? { googleWorkspace: true } : {}),
      };
      this.servers.set(id, entry);
      return this.toSummary(entry);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to connect to MCP server.';
      throw new Error(message);
    }
  }

  addStdioConfigEntry(input: {
    name: string;
    command: string;
    args: string[];
    description?: string;
  }): McpServerSummary {
    const id = `stdio-${input.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')}-${Date.now().toString(36)}`;
    const entry: ManagedMcpServer = {
      id,
      name: input.name.trim(),
      transport: 'stdio-config',
      status: 'disconnected',
      command: input.command.trim(),
      args: input.args,
      description:
        input.description?.trim() ||
        'Local stdio MCP entry exported into Claude Code CLI .mcp.json configuration.',
      client: null,
      tools: [],
    };
    this.servers.set(id, entry);
    return this.toSummary(entry);
  }

  private async registerPlaywrightMcp(): Promise<void> {
    const id = 'playwright-browser';
    const name = 'Playwright Browser Automation';
    const description =
      'Built-in managed browser automation for navigating and interacting with public websites. Separate from desktop Browser Control, Web Search, and Web Research.';
    const endpoint = process.env.PLAYWRIGHT_MCP_URL?.trim();
    const allowedToolNames = new Set([
      'browser_navigate',
      'browser_navigate_back',
      'browser_snapshot',
      'browser_find',
      'browser_click',
      'browser_hover',
      'browser_drag',
      'browser_select_option',
      'browser_type',
      'browser_fill_form',
      'browser_press_key',
      'browser_wait_for',
      'browser_tabs',
      'browser_console_messages',
    ]);

    if (!endpoint) {
      this.servers.set(id, {
        id,
        name,
        transport: 'builtin',
        status: 'error',
        description,
        client: null,
        tools: [],
        error: 'Playwright browser worker is not configured. Set PLAYWRIGHT_MCP_URL and start the Jarvis Playwright service.',
      });
      return;
    }

    let lastError = 'The Playwright browser worker did not respond.';
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const client = new Client({ name: 'jarvis-command-host', version: '1.0.0' });
      try {
        const parsedEndpoint = new URL(endpoint);
        if (
          (parsedEndpoint.protocol !== 'http:' && parsedEndpoint.protocol !== 'https:') ||
          parsedEndpoint.username ||
          parsedEndpoint.password
        ) {
          throw new Error('PLAYWRIGHT_MCP_URL must be a credential-free HTTP or HTTPS URL.');
        }

        await client.connect(new StreamableHTTPClientTransport(parsedEndpoint));
        const listed = await client.listTools();
        const selectedTools = (listed.tools || []).filter((tool) => allowedToolNames.has(tool.name));
        if (!selectedTools.some((tool) => tool.name === 'browser_navigate')) {
          throw new Error('The Playwright MCP endpoint did not expose the required browser_navigate tool.');
        }

        const upstreamToolNames: Record<string, string> = {};
        const tools: McpToolInfo[] = selectedTools.map((tool) => {
          const exposedName = `playwright_${tool.name}`;
          upstreamToolNames[exposedName] = tool.name;
          return {
            serverId: id,
            name: exposedName,
            description: tool.description || `Playwright browser automation tool: ${tool.name}`,
            inputSchema:
              (tool.inputSchema as Record<string, unknown>) || {
                type: 'object',
                properties: {},
              },
          };
        });

        this.servers.set(id, {
          id,
          name,
          transport: 'builtin',
          status: 'connected',
          description,
          client,
          tools,
          upstreamToolNames,
        });
        return;
      } catch (error) {
        lastError = error instanceof Error ? error.message : 'Unknown Playwright connection error.';
        await client.close().catch(() => undefined);
        if (attempt < 3) {
          await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
        }
      }
    }

    this.servers.set(id, {
      id,
      name,
      transport: 'builtin',
      status: 'error',
      description,
      client: null,
      tools: [],
      error: `Unable to connect to the Playwright browser worker at ${endpoint}: ${lastError}`,
    });
  }

  async retryBuiltinServer(id: string): Promise<McpServerSummary> {
    if (id !== 'playwright-browser' && id !== 'media-stack') {
      throw new Error('This built-in MCP integration does not support manual retry.');
    }

    const existing = this.servers.get(id);
    if (existing?.client) await existing.client.close().catch(() => undefined);
    this.servers.delete(id);
    if (id === 'playwright-browser') await this.registerPlaywrightMcp();
    else await this.registerMediaStackMcp();
    const refreshed = this.servers.get(id);
    if (!refreshed) throw new Error('Built-in MCP registration did not return a server status.');
    return this.toSummary(refreshed);
  }

  async close(): Promise<void> {
    this.homeAssistantSubscriptionStopped = true;
    if (this.homeAssistantReconnectTimer) {
      clearTimeout(this.homeAssistantReconnectTimer);
      this.homeAssistantReconnectTimer = null;
    }
    const homeAssistantSocket = this.homeAssistantStateSocket;
    this.homeAssistantStateSocket = null;
    try { homeAssistantSocket?.close(); } catch { /* ignore WebSocket shutdown errors */ }
    this.homeAssistantListeners.clear();

    for (const entry of this.servers.values()) {
      if (entry.client) {
        try {
          await entry.client.close();
        } catch {
          // Ignore transport shutdown errors while releasing a session.
        }
      }
    }
    this.servers.clear();
    this.recentLogs.length = 0;
  }

  async removeServer(id: string): Promise<void> {
    const existing = this.servers.get(id);
    if (!existing) return;
    if (existing.transport === 'builtin') {
      throw new Error('Built-in core MCP servers cannot be deleted.');
    }
    if (existing.client) {
      try {
        await existing.client.close();
      } catch {
        // ignore close error
      }
    }
    this.servers.delete(id);
  }

  listServers(): McpServerSummary[] {
    return Array.from(this.servers.values()).map((s) => this.toSummary(s));
  }

  listAllTools(): McpToolInfo[] {
    const out: McpToolInfo[] = [];
    for (const srv of this.servers.values()) {
      if (srv.status === 'connected') {
        out.push(...srv.tools);
      }
    }
    return out;
  }

  buildClaudeCodeMcpConfig(includeAuthHeaders = false): Record<string, unknown> {
    const mcpServers: Record<string, unknown> = {};
    for (const srv of this.servers.values()) {
      // Google Workspace approval callbacks must stay inside Jarvis's trusted host UI.
      // Do not pass its OAuth bearer token to the external Claude Code CLI process.
      if (srv.googleWorkspace) continue;
      const headers =
        includeAuthHeaders && srv.customHeaders && Object.keys(srv.customHeaders).length > 0
          ? { headers: { ...srv.customHeaders } }
          : {};
      if ((srv.transport === 'streamable-http' || srv.transport === 'stateless-http') && srv.url) {
        mcpServers[srv.name] = { type: 'http', url: srv.url, ...headers };
      } else if (srv.transport === 'sse' && srv.url) {
        mcpServers[srv.name] = { type: 'sse', url: srv.url, ...headers };
      } else if (srv.transport === 'stdio-config' && srv.command) {
        mcpServers[srv.name] = {
          command: srv.command,
          args: srv.args || [],
        };
      }
    }
    return { mcpServers };
  }

  private createGoogleWorkspaceApproval(
    server: ManagedMcpServer,
    toolName: string,
    upstreamToolName: string,
    args: Record<string, unknown>,
    request: GoogleWorkspaceApprovalRequest,
    round = 1
  ): McpPendingApproval {
    const createdAt = Date.now();
    for (const [id, pending] of this.pendingGoogleWorkspaceApprovals) {
      if (pending.expiresAt <= createdAt) this.pendingGoogleWorkspaceApprovals.delete(id);
    }

    const id = createGoogleWorkspaceApprovalId();
    const serverHost = server.url ? new URL(server.url).hostname : 'Google Workspace';
    const presentation: McpPendingApproval = {
      id,
      serviceTitle: getGoogleWorkspaceServiceTitle(server.url || ''),
      serverName: server.name,
      serverHost,
      toolName,
      message: request.message,
      question: request.question,
      choices: request.choices,
      createdAt: new Date(createdAt).toISOString(),
      expiresAt: new Date(createdAt + 15 * 60 * 1000).toISOString(),
      status: 'pending',
    };

    this.pendingGoogleWorkspaceApprovals.set(id, {
      serverId: server.id,
      toolName,
      upstreamToolName,
      args: structuredClone(args),
      requestState: request.requestState,
      requestKey: request.requestKey,
      responseFieldName: request.responseFieldName,
      round,
      expiresAt: createdAt + 15 * 60 * 1000,
      presentation,
    });
    return presentation;
  }

  async respondToGoogleWorkspaceApproval(
    approvalId: string,
    response: GoogleWorkspaceApprovalResponse
  ): Promise<{
    status: 'completed' | 'denied' | 'cancelled' | 'pending' | 'error';
    result?: unknown;
    pendingApproval?: McpPendingApproval;
  }> {
    const pending = this.pendingGoogleWorkspaceApprovals.get(approvalId);
    if (!pending) throw new Error('This Google Workspace approval is no longer available. Refresh the chat and try again.');
    if (pending.expiresAt <= Date.now()) {
      this.pendingGoogleWorkspaceApprovals.delete(approvalId);
      throw new Error('This Google Workspace approval expired. Ask Jarvis to repeat the action.');
    }
    if (response.action === 'accept') {
      const selectedValue = response.value || '';
      if (!pending.presentation.choices.some((choice) => choice.value === selectedValue)) {
        throw new Error('The selected Google Workspace approval option is not valid for this request.');
      }
    }
    const server = this.servers.get(pending.serverId);
    if (!server || server.status !== 'connected' || !server.googleWorkspace || !server.url) {
      this.pendingGoogleWorkspaceApprovals.delete(approvalId);
      throw new Error('The Google Workspace MCP connection is no longer available.');
    }
    const bearerHeader = server.customHeaders?.Authorization || '';
    const accessToken = bearerHeader.replace(/^Bearer\s+/i, '').trim();
    if (!accessToken) {
      this.pendingGoogleWorkspaceApprovals.delete(approvalId);
      throw new Error('The Google Workspace OAuth session is unavailable. Reconnect the Workspace service.');
    }

    // Consume before making the remote request so a retry cannot replay an approval.
    this.pendingGoogleWorkspaceApprovals.delete(approvalId);
    const started = Date.now();
    let callResult;
    try {
      callResult = await callGoogleWorkspaceMcpTool(
        server.url,
        accessToken,
        pending.upstreamToolName,
        pending.args,
        {
          requestState: pending.requestState,
          requestKey: pending.requestKey,
          responseFieldName: pending.responseFieldName,
          response,
        }
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Google Workspace approval could not be completed.';
      const details = error instanceof Error && 'data' in error ? JSON.stringify((error as { data?: unknown }).data) : '';
      const deniedByGoogle = /User(?:Denied|Cancelled)Action/i.test(`${message} ${details}`);
      if (!deniedByGoogle) throw error;

      const status = response.action === 'cancel' ? 'cancelled' : 'denied';
      const result = {
        message: status === 'cancelled'
          ? 'The Google Workspace approval was cancelled. No action was performed.'
          : 'The Google Workspace action was declined. No action was performed.',
      };
      this.recordLog({
        id: `tool-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        serverId: server.id,
        toolName: pending.toolName,
        args: pending.args,
        result,
        durationMs: Date.now() - started,
        status: 'error',
        timestamp: new Date().toISOString(),
      });
      return { status, result };
    }

    if (callResult.approval) {
      if (pending.round >= MAX_GOOGLE_WORKSPACE_ELICITATION_ROUNDS) {
        const result = {
          message: `Google Workspace requested more than ${MAX_GOOGLE_WORKSPACE_ELICITATION_ROUNDS} approval rounds. Jarvis stopped without submitting another response.`,
        };
        this.recordLog({
          id: `tool-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          serverId: server.id,
          toolName: pending.toolName,
          args: pending.args,
          result,
          durationMs: Date.now() - started,
          status: 'error',
          timestamp: new Date().toISOString(),
          stopAgent: true,
        });
        return { status: 'error', result };
      }
      const nextApproval = this.createGoogleWorkspaceApproval(
        server,
        pending.toolName,
        pending.upstreamToolName,
        pending.args,
        callResult.approval,
        pending.round + 1
      );
      return { status: 'pending', pendingApproval: nextApproval };
    }

    const rawResult = callResult.result;
    const responseContent = Array.isArray(rawResult.content)
      ? rawResult.content as Array<{ type?: string; text?: string }>
      : [];
    const joined = responseContent
      .filter((item) => item.type === 'text' && typeof item.text === 'string')
      .map((item) => item.text as string)
      .join('\n');
    let parsed: unknown = asRecord(rawResult.structuredContent) || rawResult;
    if (joined) {
      parsed = joined;
      try {
        parsed = JSON.parse(joined);
      } catch {
        // Keep plain text when Google Workspace returns a textual result.
      }
    }
    const isError = rawResult.isError === true;
    const selectedValue = response.action === 'accept' ? response.value : undefined;
    const status = !isError
      ? 'completed'
      : response.action === 'cancel'
        ? 'cancelled'
        : selectedValue === 'DENY_ONCE'
          ? 'denied'
          : 'error';
    this.recordLog({
      id: `tool-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      serverId: server.id,
      toolName: pending.toolName,
      args: pending.args,
      result: parsed,
      durationMs: Date.now() - started,
      status: isError ? 'error' : 'ok',
      timestamp: new Date().toISOString(),
      ...(isError && status === 'error' ? { stopAgent: true } : {}),
    });
    return { status, result: parsed };
  }

  async callTool(
    toolName: string,
    args: Record<string, unknown>
  ): Promise<{ log: ToolExecutionLog; parsedJson: unknown }> {
    const started = Date.now();
    let targetServer: ManagedMcpServer | undefined;
    for (const srv of this.servers.values()) {
      if (srv.status === 'connected' && srv.tools.some((t) => t.name === toolName)) {
        targetServer = srv;
        break;
      }
    }

    if (
      !targetServer ||
      (targetServer.transport !== 'stateless-http' && !targetServer.client)
    ) {
      const errLog: ToolExecutionLog = {
        id: `tool-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        serverId: 'unknown',
        toolName,
        args,
        result: { error: `Tool "${toolName}" is not registered on any connected MCP server.` },
        durationMs: Date.now() - started,
        status: 'error',
        timestamp: new Date().toISOString(),
      };
      if (targetServer?.googleWorkspace) errLog.stopAgent = true;
      this.recordLog(errLog);
      return { log: errLog, parsedJson: errLog.result };
    }

    let browserTransportAttempted = false;
    try {
      const upstreamToolName = targetServer.upstreamToolNames?.[toolName] || toolName;
      let callArgs = args;

      if (targetServer.id === 'playwright-browser' && upstreamToolName === 'browser_navigate') {
        const requestedUrl = typeof args.url === 'string' ? args.url : '';
        const validatedUrl = await validateExternalUrlWithDns(requestedUrl);
        callArgs = { ...args, url: validatedUrl.toString() };
      }

      browserTransportAttempted = targetServer.id === 'playwright-browser';
      let response: unknown;
      if (targetServer.googleWorkspace && targetServer.url) {
        const bearerHeader = targetServer.customHeaders?.Authorization || '';
        const accessToken = bearerHeader.replace(/^Bearer\s+/i, '').trim();
        if (!accessToken) throw new Error('The Google Workspace OAuth access token is unavailable.');
        const workspaceCall = await callGoogleWorkspaceMcpTool(
          targetServer.url,
          accessToken,
          upstreamToolName,
          callArgs
        );
        if (workspaceCall.approval) {
          const pendingApproval = this.createGoogleWorkspaceApproval(
            targetServer,
            toolName,
            upstreamToolName,
            callArgs,
            workspaceCall.approval
          );
          const log: ToolExecutionLog = {
            id: `tool-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
            serverId: targetServer.id,
            toolName,
            args: callArgs,
            result: { approvalRequired: true, message: 'Waiting for user approval.' },
            durationMs: Date.now() - started,
            status: 'pending',
            timestamp: new Date().toISOString(),
            pendingApproval,
          };
          this.recordLog(log);
          return {
            log,
            parsedJson: {
              approvalRequired: true,
              message: 'Google Workspace requires an explicit user decision. Jarvis has displayed an approval card. Do not retry or approve this action on the user\'s behalf.',
            },
          };
        }
        response = workspaceCall.result as {
          content?: Array<{ type?: string; text?: string }>;
          isError?: boolean;
          structuredContent?: unknown;
        };
      } else if (targetServer.transport === 'stateless-http' && targetServer.url) {
        response = (await this.sendStatelessJsonRpc(
          targetServer.url,
          targetServer.customHeaders || {},
          'tools/call',
          { name: upstreamToolName, arguments: callArgs }
        )) as {
          content?: Array<{ type?: string; text?: string }>;
          isError?: boolean;
          structuredContent?: unknown;
        };
      } else {
        response = await targetServer.client!.callTool({
          name: upstreamToolName,
          arguments: callArgs,
        });
      }

      const responseRecord = asRecord(response) || {};
      const responseContent = Array.isArray(responseRecord.content) ? responseRecord.content : [];
      const textParts = responseContent.flatMap((item) => {
        const entry = asRecord(item);
        return entry?.type === 'text' && typeof entry.text === 'string' ? [entry.text] : [];
      });
      const joined = textParts.join('\n');
      let parsed: unknown = asRecord(responseRecord.structuredContent) || joined;
      if (joined) {
        try {
          parsed = JSON.parse(joined);
        } catch {
          // Keep the structured result or plain text when the content is not JSON.
        }
      }

      const log: ToolExecutionLog = {
        id: `tool-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        serverId: targetServer.id,
        toolName,
        args,
        result: parsed,
        durationMs: Date.now() - started,
        status: responseRecord.isError === true ? 'error' : 'ok',
        timestamp: new Date().toISOString(),
        ...(targetServer.googleWorkspace && responseRecord.isError === true ? { stopAgent: true } : {}),
      };
      this.recordLog(log);
      return { log, parsedJson: parsed };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Tool invocation failed';
      if (targetServer.id === 'playwright-browser' && browserTransportAttempted) {
        targetServer.status = 'error';
        targetServer.error = `Playwright worker connection failed: ${msg}`;
        targetServer.tools = [];
        await targetServer.client?.close().catch(() => undefined);
        targetServer.client = null;
      }
      const errLog: ToolExecutionLog = {
        id: `tool-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        serverId: targetServer.id,
        toolName,
        args,
        result: { error: msg },
        durationMs: Date.now() - started,
        status: 'error',
        timestamp: new Date().toISOString(),
      };
      this.recordLog(errLog);
      return { log: errLog, parsedJson: errLog.result };
    }
  }

  private toSummary(srv: ManagedMcpServer): McpServerSummary {
    return {
      id: srv.id,
      name: srv.name,
      transport: srv.transport,
      status: srv.status,
      url: srv.url,
      command: srv.command,
      args: srv.args,
      description: srv.description,
      tools: srv.tools,
      error: srv.error,
    };
  }
}

const mcpManagerContext = new AsyncLocalStorage<McpHubManager>();
const defaultMcpManager = new McpHubManager();

/**
 * All legacy imports continue to use mcpManager. A request can bind a per-session
 * manager with runWithMcpManager(), keeping remote OAuth tokens and MCP clients
 * isolated while sharing the existing orchestration implementation.
 */
export const mcpManager = new Proxy(defaultMcpManager, {
  get(target, property) {
    const active = mcpManagerContext.getStore() || target;
    const value = Reflect.get(active, property, active);
    return typeof value === 'function' ? value.bind(active) : value;
  },
}) as McpHubManager;

export function createMcpManager(): McpHubManager {
  return new McpHubManager();
}

export function runWithMcpManager<T>(manager: McpHubManager, operation: () => T): T {
  return mcpManagerContext.run(manager, operation);
}
