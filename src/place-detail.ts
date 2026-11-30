import type { MapHit } from './place-search';

export type EnrichedMapHit = MapHit & { phone?: string; website?: string; hours?: string; category?: string };

const CATEGORY = {
  ar: { public_building: 'مبنى عام', government: 'دائرة حكومية', company: 'شركة', hairdresser: 'حلاق', electronics: 'إلكترونيات', butcher: 'ملحمة', place_of_worship: 'دار عبادة', mosque: 'مسجد', church: 'كنيسة', community_centre: 'مركز مجتمعي', townhall: 'بلدية', university: 'جامعة', college: 'كلية', kindergarten: 'روضة', dentist: 'طبيب أسنان', doctors: 'عيادة', bakery: 'مخبز', fast_food: 'وجبات سريعة', police: 'شرطة', post_office: 'بريد', marketplace: 'سوق', bus_station: 'محطة حافلات', atm: 'صراف آلي', mall: 'مركز تسوق', supermarket: 'سوبرماركت', pharmacy: 'صيدلية', restaurant: 'مطعم', cafe: 'مقهى', clothes: 'ملابس', clinic: 'عيادة', school: 'مدرسة', furniture: 'أثاث', convenience: 'بقالة', hotel: 'فندق', car_repair: 'تصليح سيارات', hospital: 'مستشفى', bank: 'بنك', fuel: 'محطة وقود', shop: 'متجر' },
  en: { public_building: 'Public building', government: 'Government office', company: 'Company', hairdresser: 'Hairdresser', electronics: 'Electronics', butcher: 'Butcher', place_of_worship: 'Place of worship', mosque: 'Mosque', church: 'Church', community_centre: 'Community centre', townhall: 'Town hall', university: 'University', college: 'College', kindergarten: 'Kindergarten', dentist: 'Dentist', doctors: 'Clinic', bakery: 'Bakery', fast_food: 'Fast food', police: 'Police', post_office: 'Post office', marketplace: 'Market', bus_station: 'Bus station', atm: 'ATM', mall: 'Mall', supermarket: 'Supermarket', pharmacy: 'Pharmacy', restaurant: 'Restaurant', cafe: 'Cafe', clothes: 'Clothes', clinic: 'Clinic', school: 'School', furniture: 'Furniture', convenience: 'Convenience store', hotel: 'Hotel', car_repair: 'Car repair', hospital: 'Hospital', bank: 'Bank', fuel: 'Fuel station', shop: 'Shop' },
} as const;

/** Keep the dense search row to one detail line while retaining OSM's mapped facts. */
export function placeDetail(hit: EnrichedMapHit, language: 'ar' | 'en') {
  // Only a translated category is shown: raw OSM tokens (public_building, apartment) would read as code in either language.
  const category = hit.category ? CATEGORY[language][hit.category as keyof typeof CATEGORY.ar] ?? '' : '';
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
