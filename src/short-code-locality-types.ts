import type { CityId, Point } from './model.ts';
export type LocalityReference = Point & { id: string; labels: string[]; city: CityId; governorate: { ar: string; en: string } | null };
