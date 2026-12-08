import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  normalizeHomeAssistantStates,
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
  ]);

  assert.equal(entities.length, 4);
  assert.equal(entities.find((entity) => entity.entityId === 'switch.nvr_plug')?.domain, 'switch');
  assert.equal(entities.find((entity) => entity.entityId === 'sensor.nvr_voltage')?.attributes.value, 230.1);
  assert.equal(entities.find((entity) => entity.entityId === 'sensor.nvr_voltage')?.attributes.unit, 'V');
  assert.equal(entities.find((entity) => entity.entityId === 'sensor.nvr_voltage')?.attributes.deviceClass, 'voltage');
  assert.equal(entities.find((entity) => entity.entityId === 'sensor.nvr_voltage')?.attributes.stateClass, 'measurement');
  assert.equal(entities.find((entity) => entity.entityId === 'sensor.nvr_energy')?.attributes.value, 12.4);
  assert.equal(entities.find((entity) => entity.entityId === 'binary_sensor.door')?.domain, 'binary_sensor');
  assert.equal(JSON.stringify(entities).includes('do-not-copy'), false);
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
