import type { MapHit } from './place-search';

export type EnrichedMapHit = MapHit & { phone?: string; website?: string; hours?: string; category?: string };

const CATEGORY = {
  ar: { supermarket: 'سوبرماركت', pharmacy: 'صيدلية', restaurant: 'مطعم', cafe: 'مقهى', clothes: 'ملابس', clinic: 'عيادة', school: 'مدرسة', furniture: 'أثاث', convenience: 'بقالة', hotel: 'فندق', car_repair: 'تصليح سيارات', hospital: 'مستشفى', bank: 'بنك', fuel: 'محطة وقود', shop: 'متجر' },
  en: { supermarket: 'Supermarket', pharmacy: 'Pharmacy', restaurant: 'Restaurant', cafe: 'Cafe', clothes: 'Clothes', clinic: 'Clinic', school: 'School', furniture: 'Furniture', convenience: 'Convenience store', hotel: 'Hotel', car_repair: 'Car repair', hospital: 'Hospital', bank: 'Bank', fuel: 'Fuel station', shop: 'Shop' },
} as const;

/** Keep the dense search row to one detail line while retaining OSM's mapped facts. */
export function placeDetail(hit: EnrichedMapHit, language: 'ar' | 'en') {
  const category = hit.category ? CATEGORY[language][hit.category as keyof typeof CATEGORY.ar] ?? hit.category : '';
  const parts = [hit.detail, category, hit.hours, hit.phone, hit.website].filter(Boolean);
  return parts.join(language === 'ar' ? ' · ' : ' · ');
}

export function placePhone(hit: EnrichedMapHit) {
  const value = hit.phone?.split(' · ')[0]?.replace(/[^+0-9]/g, '');
  return value || '';
}

export function placeWebsite(hit: EnrichedMapHit) {
  return hit.website && /^https?:\/\//i.test(hit.website) ? hit.website : '';
}
