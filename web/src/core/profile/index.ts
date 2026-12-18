import type { Profile } from './types';
import { sheetMetalTooling } from './sheetMetalTooling';
import { generalProducts, injectionMoulds } from './others';

export type { Profile, Category, Operation, Problem, AttrDef, Phase, ChecklistDef, MaterialDef, ToolType } from './types';

export const PROFILES: Profile[] = [sheetMetalTooling, injectionMoulds, generalProducts];

export function getProfile(id: string | undefined): Profile {
  return PROFILES.find(p => p.id === id) || sheetMetalTooling;
}
