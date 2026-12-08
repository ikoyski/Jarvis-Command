import type { HomeEntity } from '../types/assistant.ts';

export type HomeEntityTypeFilter = 'all' | 'lights' | 'switches';

/** Shared, deterministic filtering for Area- and domain-scoped Smart Home views. */
export function filterHomeEntitiesForView(
  entities: HomeEntity[],
  areaFilter?: string,
  entityTypeFilter: HomeEntityTypeFilter = 'all'
): HomeEntity[] {
  const normalizedArea = areaFilter?.trim().toLocaleLowerCase();

  return entities.filter((entity) => {
    if (normalizedArea && (entity.room || 'Unassigned').trim().toLocaleLowerCase() !== normalizedArea) {
      return false;
    }
    if (entityTypeFilter === 'lights' && entity.domain !== 'light') return false;
    if (entityTypeFilter === 'switches' && entity.domain !== 'switch') return false;
    return true;
  });
}
