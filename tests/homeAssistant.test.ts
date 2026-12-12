import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  normalizeHomeAssistantStates,
  upsertHomeAssistantEntityState,
  removeHomeAssistantEntityState,
  fetchHomeAssistantRegistries,
  getHomeAssistantPowerOffWarning,
  assertHomeAssistantScheduledTarget,
  isHomeAssistantServerPowerPlug,
  isHomeAssistantSmartPlug,
  parseHomeAssistantScheduledRelayAllowlist,
  resolveHomeAssistantControl,
  type HomeAssistantRegistries,
} from '../server/homeAssistant.ts';

test('Home Assistant entities inherit their Area from entity or device registry entries', () => {
  const registries: HomeAssistantRegistries = {
    entities: [
      { entity_id: 'switch.garage_1', area_id: 'garage-area', device_id: 'garage-device' },
      { entity_id: 'sensor.server_power', device_id: 'server-device' },
    ],
    devices: [
      { id: 'garage-device', area_id: 'first-floor' },
      { id: 'server-device', area_id: 'office-laundry' },
    ],
    areas: [
      { area_id: 'garage-area', name: 'Garage' },
      { area_id: 'first-floor', name: 'First Floor' },
      { area_id: 'office-laundry', name: 'Office / Laundry' },
    ],
  };
  const entities = normalizeHomeAssistantStates([
    { entity_id: 'switch.garage_1', state: 'on', attributes: { friendly_name: 'Garage Relay 1' } },
    { entity_id: 'sensor.server_power', state: '0.185', attributes: { friendly_name: 'Server Power', device_class: 'power', unit_of_measurement: 'kW' } },
    { entity_id: 'light.unassigned', state: 'off', attributes: { friendly_name: 'Unassigned Light' } },
  ], registries);

  assert.equal(entities.find((entity) => entity.entityId === 'switch.garage_1')?.room, 'Garage');
  assert.equal(entities.find((entity) => entity.entityId === 'sensor.server_power')?.room, 'Office / Laundry');
  assert.equal(entities.find((entity) => entity.entityId === 'sensor.server_power')?.attributes.powerWatts, 185);
  assert.equal(entities.find((entity) => entity.entityId === 'sensor.server_power')?.attributes.value, 0.185);
  assert.equal(entities.find((entity) => entity.entityId === 'light.unassigned')?.room, 'Unassigned');
});

test('Home Assistant state normalization retains switch, binary sensor and power-monitoring metadata only', () => {
  const entities = normalizeHomeAssistantStates([
    { entity_id: 'switch.nvr_plug', state: 'on', attributes: { friendly_name: 'Smart Plug - NVR', secret: 'do-not-copy' } },
    { entity_id: 'sensor.nvr_voltage', state: '230.1', attributes: { friendly_name: 'NVR Voltage', device_class: 'voltage', unit_of_measurement: 'V', state_class: 'measurement' } },
    { entity_id: 'sensor.nvr_energy', state: '12.4', attributes: { friendly_name: 'NVR Energy', device_class: 'energy', unit_of_measurement: 'kWh' } },
    { entity_id: 'binary_sensor.door', state: 'off', attributes: { friendly_name: 'Door' } },
    { entity_id: 'camera.driveway', state: 'idle', attributes: { friendly_name: 'Driveway Camera' } },
  ]);

  assert.equal(entities.length, 4, 'unsupported domains such as cameras are excluded from the smart-home entity inventory');
  assert.equal(entities.find((entity) => entity.entityId === 'switch.nvr_plug')?.domain, 'switch');
  assert.equal(entities.find((entity) => entity.entityId === 'sensor.nvr_voltage')?.attributes.value, 230.1);
  assert.equal(entities.find((entity) => entity.entityId === 'sensor.nvr_voltage')?.attributes.unit, 'V');
  assert.equal(entities.find((entity) => entity.entityId === 'sensor.nvr_voltage')?.attributes.deviceClass, 'voltage');
  assert.equal(entities.find((entity) => entity.entityId === 'sensor.nvr_voltage')?.attributes.stateClass, 'measurement');
  assert.equal(entities.find((entity) => entity.entityId === 'sensor.nvr_energy')?.attributes.value, 12.4);
  assert.equal(entities.find((entity) => entity.entityId === 'binary_sensor.door')?.domain, 'binary_sensor');
  assert.equal(JSON.stringify(entities).includes('do-not-copy'), false);
});

test('Home Assistant state changes replace stale dashboard values without losing entity metadata', () => {
  const initial = normalizeHomeAssistantStates([
    { entity_id: 'switch.garage_relay', state: 'on', attributes: { friendly_name: 'Garage Relay' } },
  ], {
    entities: [{ entity_id: 'switch.garage_relay', area_id: 'garage' }],
    areas: [{ area_id: 'garage', name: 'Garage' }],
  });
  const updated = upsertHomeAssistantEntityState(initial, {
    entity_id: 'switch.garage_relay',
    state: 'off',
    attributes: { friendly_name: 'Garage Relay', device_class: 'outlet' },
  }, {
    entities: [{ entity_id: 'switch.garage_relay', area_id: 'garage' }],
    areas: [{ area_id: 'garage', name: 'Garage' }],
  });

  assert.equal(updated.length, 1, 'state updates must not duplicate dashboard cards');
  assert.equal(updated[0]?.state, 'off');
  assert.equal(updated[0]?.room, 'Garage');
  assert.equal(updated[0]?.areaId, 'garage');

  const removed = removeHomeAssistantEntityState(updated, 'switch.garage_relay');
  assert.equal(removed.length, 0, 'removed entities should disappear from the dashboard snapshot');
});

test('Home Assistant controls validate supported entity-domain and action combinations', () => {
  assert.deepEqual(resolveHomeAssistantControl('switch.server_plug', 'toggle'), {
    domain: 'switch', service: 'toggle', serviceData: { entity_id: 'switch.server_plug' },
  });
  assert.deepEqual(resolveHomeAssistantControl('light.garage', 'turn_on', { brightness: 65 }), {
    domain: 'light', service: 'turn_on', serviceData: { entity_id: 'light.garage', brightness_pct: 65 },
  });
  assert.deepEqual(resolveHomeAssistantControl('climate.main', 'set_temperature', { targetTemperature: 22 }), {
    domain: 'climate', service: 'set_temperature', serviceData: { entity_id: 'climate.main', temperature: 22 },
  });
  assert.deepEqual(resolveHomeAssistantControl('lock.front_door', 'unlock'), {
    domain: 'lock', service: 'unlock', serviceData: { entity_id: 'lock.front_door' },
  });
  assert.throws(() => resolveHomeAssistantControl('sensor.server_power', 'toggle'), /does not expose/i);
  assert.throws(() => resolveHomeAssistantControl('switch.server_plug', 'lock'), /not supported/i);
  assert.throws(() => resolveHomeAssistantControl('light.garage', 'turn_on', { brightness: 101 }), /Brightness must/i);
  assert.throws(() => resolveHomeAssistantControl('climate.main', 'set_temperature'), /Target temperature must/i);
  assert.throws(() => resolveHomeAssistantControl('sensor.power;switch.other', 'toggle'), /valid Home Assistant entity ID/i);
});


test('Home Assistant registry lookup authenticates and requests entity, device, and Area registries', async () => {
  class MockSocket extends EventTarget {
    sent: Array<Record<string, unknown>> = [];
    constructor() {
      super();
      queueMicrotask(() => this.emit({ type: 'auth_required' }));
    }
    send(raw: string) {
      const message = JSON.parse(raw) as Record<string, unknown>;
      this.sent.push(message);
      if (message.type === 'auth') {
        queueMicrotask(() => this.emit({ type: 'auth_ok' }));
        return;
      }
      if (typeof message.id === 'number') {
        const results: Record<string, unknown> = {
          'config/entity_registry/list': [{ entity_id: 'switch.office_plug', area_id: 'office' }],
          'config/device_registry/list': [{ id: 'device-1', area_id: 'office' }],
          'config/area_registry/list': [{ area_id: 'office', name: 'Office / Laundry' }],
        };
        queueMicrotask(() => this.emit({
          id: message.id,
          type: 'result',
          success: true,
          result: results[String(message.type)],
        }));
      }
    }
    close() {
      this.dispatchEvent(new Event('close'));
    }
    private emit(message: Record<string, unknown>) {
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
    }
  }

  const socket = new MockSocket();
  let connectedUrl = '';
  const registries = await fetchHomeAssistantRegistries(
    'https://ha.example.test:8123',
    'test-token',
    (url) => {
      connectedUrl = url;
      return socket as unknown as WebSocket;
    },
  );

  assert.equal(connectedUrl, 'wss://ha.example.test:8123/api/websocket');
  assert.equal(socket.sent[0]?.type, 'auth');
  assert.equal(socket.sent[0]?.access_token, 'test-token');
  assert.deepEqual(socket.sent.slice(1).map((message) => message.type), [
    'config/entity_registry/list',
    'config/device_registry/list',
    'config/area_registry/list',
  ]);
  assert.equal(registries.areas?.[0]?.name, 'Office / Laundry');
});


test('only Smart Plug - Server requires power-off confirmation', () => {
  const entities = normalizeHomeAssistantStates([
    { entity_id: 'switch.server_socket', state: 'on', attributes: { friendly_name: 'Socket' } },
    { entity_id: 'switch.nvr_socket', state: 'on', attributes: { friendly_name: 'NVR Outlet', device_class: 'outlet' } },
    { entity_id: 'switch.office_socket', state: 'on', attributes: { friendly_name: 'Office Smart Plug', device_class: 'outlet' } },
    { entity_id: 'switch.garage_main', state: 'on', attributes: { friendly_name: 'Garage Main Light' } },
  ], {
    entities: [
      { entity_id: 'switch.server_socket', device_id: 'server-device' },
      { entity_id: 'switch.nvr_socket', device_id: 'nvr-device' },
      { entity_id: 'switch.office_socket', device_id: 'office-device' },
    ],
    devices: [
      { id: 'server-device', name_by_user: 'Smart Plug - Server' },
      { id: 'nvr-device', name: 'Smart Plug - NVR' },
      { id: 'office-device', name_by_user: 'Office Smart Plug' },
    ],
  });

  const serverPlug = entities.find((entity) => entity.entityId === 'switch.server_socket');
  const nvrPlug = entities.find((entity) => entity.entityId === 'switch.nvr_socket');
  const officePlug = entities.find((entity) => entity.entityId === 'switch.office_socket');
  const garageLight = entities.find((entity) => entity.entityId === 'switch.garage_main');

  assert.equal(serverPlug?.deviceName, 'Smart Plug - Server');
  assert.equal(serverPlug?.safetyClass, 'smart_plug');
  assert.equal(serverPlug?.requiresPowerOffConfirmation, true);
  assert.equal(isHomeAssistantServerPowerPlug({
    entityId: serverPlug!.entityId,
    name: serverPlug!.name,
    deviceName: serverPlug!.deviceName,
  }), true);
  assert.match(getHomeAssistantPowerOffWarning({
    entityId: serverPlug!.entityId,
    name: serverPlug!.name,
    deviceName: serverPlug!.deviceName,
  }), /Proxmox host/i);

  assert.equal(nvrPlug?.safetyClass, 'smart_plug');
  assert.equal(nvrPlug?.requiresPowerOffConfirmation, undefined);
  assert.equal(isHomeAssistantServerPowerPlug({
    entityId: nvrPlug!.entityId,
    name: nvrPlug!.name,
    deviceName: nvrPlug!.deviceName,
    deviceClass: 'outlet',
  }), false);
  assert.match(getHomeAssistantPowerOffWarning({
    entityId: nvrPlug!.entityId,
    name: nvrPlug!.name,
    deviceName: nvrPlug!.deviceName,
    deviceClass: 'outlet',
  }), /connected equipment/i);

  assert.equal(officePlug?.safetyClass, 'smart_plug');
  assert.equal(officePlug?.requiresPowerOffConfirmation, undefined);
  assert.equal(garageLight?.safetyClass, undefined);
  assert.equal(isHomeAssistantSmartPlug({
    entityId: 'switch.office_outlet',
    name: 'Office Outlet',
    deviceClass: 'outlet',
  }), true);
  assert.equal(isHomeAssistantServerPowerPlug({
    entityId: 'switch.server_outlet',
    name: 'Server Room Outlet',
    deviceClass: 'outlet',
  }), false);
});

test('explicit allowlist permits a confirmed in-wall relay even when Home Assistant reports an outlet', () => {
  const allowlist = parseHomeAssistantScheduledRelayAllowlist(
    ' switch.1st_floor_altar_light_switch_1, light.not_a_switch, fan.office, invalid id '
  );
  assert.deepEqual([...allowlist], ['switch.1st_floor_altar_light_switch_1']);

  const altarIdentity = {
    entityId: 'switch.1st_floor_altar_light_switch_1',
    name: '1st Floor Altar Light Switch 1',
    deviceName: 'Wi-Fi In-Wall Relay',
    deviceClass: 'outlet',
    domain: 'switch',
    safetyClass: 'smart_plug',
  };
  assert.equal(assertHomeAssistantScheduledTarget(altarIdentity, allowlist), 'switch');
  assert.throws(
    () => assertHomeAssistantScheduledTarget(altarIdentity, new Set()),
    /cannot target smart plugs or outlets/i
  );

  const entities = normalizeHomeAssistantStates([
    {
      entity_id: 'switch.1st_floor_altar_light_switch_1',
      state: 'on',
      attributes: { friendly_name: '1st Floor Altar Light Switch 1', device_class: 'outlet' },
    },
    {
      entity_id: 'switch.office_smart_plug',
      state: 'on',
      attributes: { friendly_name: 'Office Smart Plug', device_class: 'outlet' },
    },
    {
      entity_id: 'switch.server_power',
      state: 'on',
      attributes: { friendly_name: 'Smart Plug - Server', device_class: 'outlet' },
    },
  ], {}, allowlist);

  const altar = entities.find((entity) => entity.entityId === altarIdentity.entityId);
  const officePlug = entities.find((entity) => entity.entityId === 'switch.office_smart_plug');
  const serverPlug = entities.find((entity) => entity.entityId === 'switch.server_power');

  assert.equal(altar?.scheduledActionEligible, true);
  assert.equal(altar?.safetyClass, 'smart_plug');
  assert.equal(officePlug?.scheduledActionEligible, false);
  assert.equal(serverPlug?.scheduledActionEligible, false);

  assert.throws(
    () => assertHomeAssistantScheduledTarget({
      ...altarIdentity,
      entityId: 'switch.server_power',
      name: 'Smart Plug - Server',
      deviceName: 'Smart Plug - Server',
      requiresPowerOffConfirmation: true,
    }, allowlist),
    /protected power devices/i
  );
});

test('scheduled Home Assistant targets allow ordinary relays but reject smart plugs and protected power devices', () => {
  assert.equal(assertHomeAssistantScheduledTarget({
    entityId: 'switch.1st_floor_altar_light_switch_1',
    name: '1st Floor Altar Light Switch 1',
    domain: 'switch',
  }), 'switch');

  assert.equal(assertHomeAssistantScheduledTarget({
    entityId: 'light.hallway',
    name: 'Hallway Light',
    domain: 'light',
  }), 'light');

  assert.throws(() => assertHomeAssistantScheduledTarget({
    entityId: 'switch.nvr_socket',
    name: 'Smart Plug - NVR',
    domain: 'switch',
    deviceClass: 'outlet',
    safetyClass: 'smart_plug',
  }), /cannot target smart plugs/i);

  assert.throws(() => assertHomeAssistantScheduledTarget({
    entityId: 'switch.server_socket',
    name: 'Server Power',
    deviceName: 'Smart Plug - Server',
    domain: 'switch',
    safetyClass: 'smart_plug',
    requiresPowerOffConfirmation: true,
  }), /protected power devices/i);

  assert.throws(() => assertHomeAssistantScheduledTarget({
    entityId: 'fan.office',
    name: 'Office Fan',
    domain: 'fan',
  }), /only light and ordinary relay switch/i);
});
