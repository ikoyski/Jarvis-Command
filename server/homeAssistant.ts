import type { HomeEntity } from '../src/types/assistant.ts';

export interface HomeAssistantState {
  entity_id: string;
  state: string;
  attributes?: Record<string, unknown>;
}

export interface HomeAssistantEntityRegistryEntry {
  entity_id: string;
  area_id?: string | null;
  device_id?: string | null;
}

export interface HomeAssistantDeviceRegistryEntry {
  id: string;
  area_id?: string | null;
  name?: string | null;
  name_by_user?: string | null;
  manufacturer?: string | null;
  model?: string | null;
}

export interface HomeAssistantAreaRegistryEntry {
  area_id?: string;
  id?: string;
  name: string;
}

export interface HomeAssistantRegistries {
  entities?: HomeAssistantEntityRegistryEntry[];
  devices?: HomeAssistantDeviceRegistryEntry[];
  areas?: HomeAssistantAreaRegistryEntry[];
}

export type HomeAssistantControlAction =
  | 'turn_on' | 'turn_off' | 'toggle' | 'set_temperature' | 'lock' | 'unlock';

export interface HomeAssistantControlExtras {
  brightness?: number;
  targetTemperature?: number;
}

export interface HomeAssistantServiceCall {
  domain: string;
  service: string;
  serviceData: Record<string, string | number>;
}

const DEFAULT_ROOM = 'Unassigned';
const SUPPORTED_ENTITY_DOMAINS = new Set([
  'light', 'switch', 'sensor', 'binary_sensor', 'climate', 'lock', 'media_player',
]);

function finiteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function textValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export interface HomeAssistantSmartPlugIdentity {
  entityId: string;
  name: string;
  deviceName?: string;
  deviceClass?: string;
}

export function isHomeAssistantSmartPlug(identity: HomeAssistantSmartPlugIdentity): boolean {
  const context = [identity.entityId, identity.name, identity.deviceName || '']
    .join(' ')
    .toLocaleLowerCase();
  return identity.deviceClass?.toLocaleLowerCase() === 'outlet'
    || /\b(smart[\s_-]*plug|plug|outlet|socket)\b/i.test(context);
}

export interface HomeAssistantScheduledTargetIdentity extends HomeAssistantSmartPlugIdentity {
  domain: string;
  safetyClass?: string;
  requiresPowerOffConfirmation?: boolean;
}

/**
 * Exact switch entity IDs for confirmed in-wall relays that Home Assistant
 * identifies as outlets. No wildcards or non-switch domains are accepted.
 */
export function parseHomeAssistantScheduledRelayAllowlist(
  raw = process.env.HOME_ASSISTANT_SCHEDULED_RELAY_ALLOWLIST || ''
): Set<string> {
  return new Set(
    raw.split(',')
      .map((entityId) => entityId.trim().toLocaleLowerCase())
      .filter((entityId) => /^switch\.[a-z0-9_]+$/.test(entityId))
  );
}

export function assertHomeAssistantScheduledTarget(
  identity: HomeAssistantScheduledTargetIdentity,
  approvedRelayEntityIds: ReadonlySet<string> = parseHomeAssistantScheduledRelayAllowlist()
): 'light' | 'switch' {
  const domain = identity.domain.toLocaleLowerCase();
  if (domain !== 'light' && domain !== 'switch') {
    throw new Error('Scheduled Home Assistant actions support only light and ordinary relay switch entities.');
  }

  // Protected power equipment is never eligible, even when its ID is allowlisted.
  if (identity.requiresPowerOffConfirmation === true) {
    throw new Error('Scheduled actions cannot target protected power devices.');
  }

  const explicitlyApprovedRelay = domain === 'switch'
    && approvedRelayEntityIds.has(identity.entityId.toLocaleLowerCase());
  if (
    !explicitlyApprovedRelay &&
    (identity.safetyClass === 'smart_plug' || isHomeAssistantSmartPlug(identity))
  ) {
    throw new Error('Scheduled actions cannot target smart plugs or outlets unless the exact switch entity is explicitly allowlisted as a confirmed in-wall relay. Protected power devices are always excluded.');
  }
  return domain;
}

export function isHomeAssistantServerPowerPlug(identity: HomeAssistantSmartPlugIdentity): boolean {
  const entityName = identity.entityId.split('.').pop() || '';
  const normalize = (value: string) => value.toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
  return [identity.name, identity.deviceName || '', entityName]
    .some((value) => normalize(value) === 'smartplugserver');
}

export function getHomeAssistantPowerOffWarning(identity: HomeAssistantSmartPlugIdentity): string {
  if (isHomeAssistantServerPowerPlug(identity)) {
    return 'Turning off Smart Plug - Server will cut electrical power to the homelab Proxmox host. This is not a graceful shutdown: Proxmox and the VMs and containers running on that host may stop immediately, risking service interruption or data loss.';
  }
  return 'Turning off this smart plug will cut power to the connected equipment. Confirm that the equipment can safely be powered off.';
}

export function normalizeHomeAssistantStates(
  states: HomeAssistantState[],
  registries: HomeAssistantRegistries = {},
  approvedRelayEntityIds: ReadonlySet<string> = parseHomeAssistantScheduledRelayAllowlist()
): HomeEntity[] {
  const areaNames = new Map<string, string>();
  for (const area of registries.areas || []) {
    const id = area.area_id || area.id;
    if (id && area.name) areaNames.set(id, area.name);
  }

  const deviceAreas = new Map<string, string>();
  for (const device of registries.devices || []) {
    if (device.id && device.area_id) deviceAreas.set(device.id, device.area_id);
  }
  const entityRegistry = new Map((registries.entities || []).map((entry) => [entry.entity_id, entry]));

  return states
    .filter((item) => item && typeof item.entity_id === 'string' && /^[a-z0-9_]+\.[a-z0-9_]+$/i.test(item.entity_id) && SUPPORTED_ENTITY_DOMAINS.has(item.entity_id.split('.')[0]))
    .map((item) => {
      const attributes = item.attributes || {};
      const domain = item.entity_id.split('.')[0];
      const entry = entityRegistry.get(item.entity_id);
      const areaId = entry?.area_id || (entry?.device_id ? deviceAreas.get(entry.device_id) : undefined);
      const room = areaId ? areaNames.get(areaId) || DEFAULT_ROOM : DEFAULT_ROOM;
      const device = entry?.device_id
        ? registries.devices?.find((candidate) => candidate.id === entry.device_id)
        : undefined;
      const deviceName = textValue(device?.name_by_user) || textValue(device?.name);
      const deviceClass = textValue(attributes.device_class);
      const smartPlugIdentity = {
        entityId: item.entity_id,
        name: textValue(attributes.friendly_name) || item.entity_id,
        deviceName,
        deviceClass,
      };
      const isSmartPlug = isHomeAssistantSmartPlug(smartPlugIdentity);
      const requiresPowerOffConfirmation = isHomeAssistantServerPowerPlug(smartPlugIdentity);
      const explicitlyApprovedRelay = domain === 'switch'
        && approvedRelayEntityIds.has(item.entity_id.toLocaleLowerCase());
      const scheduledActionEligible = (domain === 'light' || domain === 'switch')
        && !requiresPowerOffConfirmation
        && (!isSmartPlug || explicitlyApprovedRelay);
      const rawValue = item.state;
      const numericValue = finiteNumber(rawValue);
      const unit = textValue(attributes.unit_of_measurement);
      const brightnessRaw = finiteNumber(attributes.brightness);
      const powerValue = domain === 'sensor' && deviceClass === 'power' ? numericValue : undefined;
      const powerWatts = powerValue === undefined
        ? undefined
        : unit?.toLowerCase() === 'kw' ? powerValue * 1000 : powerValue;
      const currentTemperature = finiteNumber(attributes.current_temperature);
      const targetTemperature = finiteNumber(attributes.temperature);
      const battery = finiteNumber(attributes.battery_level);
      const stateClass = textValue(attributes.state_class);

      return {
        entityId: item.entity_id,
        name: textValue(attributes.friendly_name) || item.entity_id,
        room,
        areaId: areaId || undefined,
        ...(deviceName ? { deviceName } : {}),
        ...(isSmartPlug ? { safetyClass: 'smart_plug' as const } : {}),
        ...(requiresPowerOffConfirmation ? { requiresPowerOffConfirmation: true } : {}),
        scheduledActionEligible,
        domain,
        state: String(rawValue ?? 'unknown'),
        attributes: {
          ...(brightnessRaw !== undefined ? { brightness: Math.round((brightnessRaw / 255) * 100) } : {}),
          ...(currentTemperature !== undefined ? { temperature: currentTemperature } : {}),
          ...(targetTemperature !== undefined ? { targetTemperature } : {}),
          ...(unit ? { unit } : {}),
          ...(deviceClass ? { deviceClass } : {}),
          ...(stateClass ? { stateClass } : {}),
          ...(numericValue !== undefined ? { value: numericValue } : { value: String(rawValue ?? 'unknown') }),
          ...(powerWatts !== undefined ? { powerWatts } : {}),
          ...(battery !== undefined ? { battery } : {}),
        },
      };
    })
    .sort((a, b) => a.room.localeCompare(b.room) || a.name.localeCompare(b.name));
}

export function upsertHomeAssistantEntityState(
  entities: HomeEntity[],
  state: HomeAssistantState,
  registries: HomeAssistantRegistries = {}
): HomeEntity[] {
  const [normalized] = normalizeHomeAssistantStates([state], registries);
  if (!normalized) return entities;

  const previous = entities.find((entity) => entity.entityId === normalized.entityId);
  const updated: HomeEntity = {
    ...normalized,
    ...(previous?.areaId ? { areaId: previous.areaId } : {}),
    ...(previous?.deviceName ? { deviceName: previous.deviceName } : {}),
    ...(previous?.safetyClass ? { safetyClass: previous.safetyClass } : {}),
    ...(previous?.requiresPowerOffConfirmation ? { requiresPowerOffConfirmation: true } : {}),
    room: previous?.room || normalized.room,
  };

  return [
    ...entities.filter((entity) => entity.entityId !== updated.entityId),
    updated,
  ].sort((a, b) => a.room.localeCompare(b.room) || a.name.localeCompare(b.name));
}

export function removeHomeAssistantEntityState(entities: HomeEntity[], entityId: string): HomeEntity[] {
  return entities.filter((entity) => entity.entityId !== entityId);
}

export function resolveHomeAssistantControl(
  entityId: string,
  action: HomeAssistantControlAction,
  extras: HomeAssistantControlExtras = {}
): HomeAssistantServiceCall {
  if (!/^[a-z0-9_]+\.[a-z0-9_]+$/i.test(entityId)) {
    throw new Error('A valid Home Assistant entity ID is required.');
  }

  const domain = entityId.split('.')[0];
  const serviceData: Record<string, string | number> = { entity_id: entityId };

  if (domain === 'light' || domain === 'switch') {
    if (!['turn_on', 'turn_off', 'toggle'].includes(action)) {
      throw new Error(`Action "${action}" is not supported for ${domain} entities.`);
    }
    if (extras.brightness !== undefined) {
      if (domain !== 'light') throw new Error('Brightness can only be set on light entities.');
      if (!Number.isFinite(extras.brightness) || extras.brightness < 0 || extras.brightness > 100) {
        throw new Error('Brightness must be between 0 and 100.');
      }
      serviceData.brightness_pct = extras.brightness;
    }
    return { domain, service: action, serviceData };
  }

  if (domain === 'climate' && action === 'set_temperature') {
    if (
      extras.targetTemperature === undefined ||
      !Number.isFinite(extras.targetTemperature) ||
      extras.targetTemperature < 10 ||
      extras.targetTemperature > 32
    ) {
      throw new Error('Target temperature must be between 10 and 32 °C.');
    }
    serviceData.temperature = extras.targetTemperature;
    return { domain, service: 'set_temperature', serviceData };
  }

  if (domain === 'lock' && (action === 'lock' || action === 'unlock')) {
    return { domain, service: action, serviceData };
  }

  throw new Error(`Jarvis does not expose "${action}" control for ${domain} entities.`);
}

interface WebSocketMessageEvent extends Event {
  data: unknown;
}

export async function fetchHomeAssistantRegistries(
  baseUrl: string,
  token: string,
  webSocketFactory: (url: string) => WebSocket = (url) => new WebSocket(url),
  timeoutMs = 12_000
): Promise<HomeAssistantRegistries> {
  const wsUrl = new URL('/api/websocket', baseUrl);
  wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';

  return new Promise((resolve, reject) => {
    let settled = false;
    let authenticated = false;
    let nextId = 1;
    let socket: WebSocket | undefined;
    const results = new Map<number, unknown>();
    const requestIds = new Map<number, string>();
    const timeout = setTimeout(() => finish(new Error('Home Assistant registry lookup timed out.')), timeoutMs);

    const finish = (error?: Error, value?: HomeAssistantRegistries) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try { socket?.close(); } catch { /* ignore close failures */ }
      if (error) reject(error);
      else resolve(value || {});
    };

    let activeSocket: WebSocket;
    try {
      activeSocket = webSocketFactory(wsUrl.toString());
      socket = activeSocket;
    } catch (error) {
      finish(error instanceof Error ? error : new Error('Unable to open Home Assistant WebSocket.'));
      return;
    }

    const sendRegistryRequests = () => {
      if (authenticated) return;
      authenticated = true;
      const requests = [
        { type: 'config/entity_registry/list', key: 'entities' },
        { type: 'config/device_registry/list', key: 'devices' },
        { type: 'config/area_registry/list', key: 'areas' },
      ];
      for (const request of requests) {
        const id = nextId++;
        requestIds.set(id, request.key);
        activeSocket.send(JSON.stringify({ id, type: request.type }));
      }
    };

    activeSocket.addEventListener('message', (event: WebSocketMessageEvent) => {
      if (settled || typeof event.data !== 'string') return;
      let message: Record<string, unknown>;
      try { message = JSON.parse(event.data) as Record<string, unknown>; }
      catch { finish(new Error('Home Assistant returned an invalid WebSocket message.')); return; }

      if (message.type === 'auth_required') {
        activeSocket.send(JSON.stringify({ type: 'auth', access_token: token }));
        return;
      }
      if (message.type === 'auth_invalid') {
        finish(new Error('Home Assistant rejected the WebSocket token.'));
        return;
      }
      if (message.type === 'auth_ok') {
        sendRegistryRequests();
        return;
      }
      if (message.type === 'result' && typeof message.id === 'number') {
        const key = requestIds.get(message.id);
        if (!key) return;
        if (message.success !== true) {
          finish(new Error(`Home Assistant registry request failed: ${key}.`));
          return;
        }
        results.set(message.id, message.result);
        if (results.size === requestIds.size) {
          finish(undefined, {
            entities: (results.get(1) as HomeAssistantRegistries['entities']) || [],
            devices: (results.get(2) as HomeAssistantRegistries['devices']) || [],
            areas: (results.get(3) as HomeAssistantRegistries['areas']) || [],
          });
        }
      }
    });
    activeSocket.addEventListener('error', () => finish(new Error('Home Assistant WebSocket connection failed.')));
    activeSocket.addEventListener('close', () => {
      if (!settled) finish(new Error('Home Assistant WebSocket closed before registry lookup completed.'));
    });
  });
}
