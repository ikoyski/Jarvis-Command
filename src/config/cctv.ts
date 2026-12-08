export type CctvSite = 'all' | 'lot-1' | 'lot-7' | 'other';

export interface CctvCamera {
  entityId: string;
  name: string;
  site: Exclude<CctvSite, 'all'>;
}

/** Metadata overrides for the original NVR feeds; not the live camera inventory. */
export const CCTV_CAMERA_OVERRIDES: readonly CctvCamera[] = [
  { entityId: 'camera.xmeye_192_168_0_75_lot_1_rinard_side', name: 'Lot 1 Rinard Side', site: 'lot-1' },
  { entityId: 'camera.xmeye_192_168_0_75_lot_1_main_gate_outside', name: 'Lot 1 Main Gate Outside', site: 'lot-1' },
  { entityId: 'camera.xmeye_192_168_0_75_lot_1_union_side', name: 'Lot 1 Union Side', site: 'lot-1' },
  { entityId: 'camera.xmeye_192_168_0_75_lot_7_outside', name: 'Lot 7 Outside', site: 'lot-7' },
  { entityId: 'camera.xmeye_192_168_0_75_lot_1_garage', name: 'Lot 1 Garage', site: 'lot-1' },
  { entityId: 'camera.xmeye_192_168_0_75_lot_1_main_gate', name: 'Lot 1 Main Gate', site: 'lot-1' },
  { entityId: 'camera.xmeye_192_168_0_75_lot_1_main_door', name: 'Lot 1 Main Door', site: 'lot-1' },
  { entityId: 'camera.xmeye_192_168_0_75_lot_1_kitchen', name: 'Lot 1 Kitchen', site: 'lot-1' },
  { entityId: 'camera.xmeye_192_168_0_75_lot_1_stairs', name: 'Lot 1 Balcony', site: 'lot-1' },
  { entityId: 'camera.xmeye_192_168_0_75_lot_1_balcony', name: 'Lot 1 Stairs', site: 'lot-1' },
];

const OVERRIDE_BY_ID = new Map(CCTV_CAMERA_OVERRIDES.map(camera => [camera.entityId, camera]));
const LEGACY_ORDER = new Map(CCTV_CAMERA_OVERRIDES.map((camera, index) => [camera.entityId, index]));

export function isValidCctvEntityId(entityId: string): boolean {
  return /^camera\.[a-z0-9_]+$/.test(entityId);
}

function normalizeCameraName(name: string): string {
  return name.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\b[a-z]/g, character => character.toUpperCase());
}

function inferSite(name: string): Exclude<CctvSite, 'all'> {
  // HA may expose a Generic Camera's friendly_name as a slug, e.g. "lot_1_garage_outside".
  const normalizedName = name.replace(/[_-]+/g, ' ').trim();
  if (/^lot\s*1(?:\s|$)/i.test(normalizedName)) return 'lot-1';
  if (/^lot\s*7(?:\s|$)/i.test(normalizedName)) return 'lot-7';
  return 'other';
}

function fallbackName(entityId: string): string {
  return normalizeCameraName(entityId.slice('camera.'.length));
}

export function buildCctvCameraInventory(states: unknown): CctvCamera[] {
  if (!Array.isArray(states)) return [];
  const discovered = new Map<string, CctvCamera>();
  for (const item of states) {
    if (!item || typeof item !== 'object') continue;
    const state = item as { entity_id?: unknown; attributes?: { friendly_name?: unknown } | null };
    const entityId = typeof state.entity_id === 'string' ? state.entity_id : '';
    if (!isValidCctvEntityId(entityId)) continue;
    const friendlyName = typeof state.attributes?.friendly_name === 'string' ? state.attributes.friendly_name.trim() : '';
    const override = OVERRIDE_BY_ID.get(entityId);
    const name = override?.name || (friendlyName ? normalizeCameraName(friendlyName) : fallbackName(entityId));
    discovered.set(entityId, { entityId, name, site: override?.site || inferSite(name) });
  }
  return [...discovered.values()].sort((left, right) => {
    const leftOrder = LEGACY_ORDER.get(left.entityId), rightOrder = LEGACY_ORDER.get(right.entityId);
    if (leftOrder !== undefined || rightOrder !== undefined) {
      return (leftOrder ?? Number.MAX_SAFE_INTEGER) - (rightOrder ?? Number.MAX_SAFE_INTEGER);
    }
    const siteOrder = { 'lot-1': 0, 'lot-7': 1, other: 2 };
    return siteOrder[left.site] - siteOrder[right.site] || left.name.localeCompare(right.name);
  });
}

export function getCctvCamerasForSite(cameras: readonly CctvCamera[], site: CctvSite): CctvCamera[] {
  return cameras.filter(camera => site === 'all' || camera.site === site);
}

export function normalizeCctvSelection(selected: unknown, site: CctvSite, cameras: readonly CctvCamera[]): string[] {
  const available = getCctvCamerasForSite(cameras, site);
  const allowed = new Set(available.map(camera => camera.entityId));
  const normalized: string[] = [];
  if (Array.isArray(selected)) {
    for (const value of selected) {
      if (typeof value === 'string' && allowed.has(value) && !normalized.includes(value)) normalized.push(value);
    }
  }
  for (const camera of available) if (!normalized.includes(camera.entityId)) normalized.push(camera.entityId);
  return normalized;
}
