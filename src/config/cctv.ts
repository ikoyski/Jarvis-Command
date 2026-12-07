export type CctvSite = 'all' | 'lot-1' | 'lot-7';

export interface CctvCamera {
  entityId: string;
  name: string;
  site: Exclude<CctvSite, 'all'>;
}

export const CCTV_CAMERAS: readonly CctvCamera[] = [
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

const CAMERA_BY_ID = new Map(CCTV_CAMERAS.map(camera => [camera.entityId, camera]));

export function getCctvCamera(entityId: string): CctvCamera | undefined {
  return CAMERA_BY_ID.get(entityId);
}

export function isAllowedCctvEntity(entityId: string): boolean {
  return CAMERA_BY_ID.has(entityId);
}

export function getCctvCamerasForSite(site: CctvSite): CctvCamera[] {
  return CCTV_CAMERAS.filter(camera => site === 'all' || camera.site === site);
}

export function normalizeCctvSelection(selected: unknown, site: CctvSite): string[] {
  const available = getCctvCamerasForSite(site);
  const allowed = new Set(available.map(camera => camera.entityId));
  const normalized: string[] = [];
  if (Array.isArray(selected)) {
    for (const value of selected) {
      if (typeof value === 'string' && allowed.has(value) && !normalized.includes(value)) {
        normalized.push(value);
      }
    }
  }
  for (const camera of available) {
    if (!normalized.includes(camera.entityId)) normalized.push(camera.entityId);
  }
  return normalized;
}
