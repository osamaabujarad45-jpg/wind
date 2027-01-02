import { useLocalSearchParams } from 'expo-router';
import { isServiceCity, servedCity, type CityId } from '../model';
import { PLACE_LIMITS, visibleText, writtenInArabic } from '../place-rules';
import { PlaceSuggestionForm, type PlaceSuggestionDraft } from '../place-suggestion';

type PlaceSuggestParams = {
  city?: string | string[];
  latitude?: string | string[];
  longitude?: string | string[];
  name?: string | string[];
};

const firstParam = (value?: string | string[]) => (Array.isArray(value) ? value[0] : value) ?? '';
const decimalParam = (value?: string | string[]) => {
  const raw = firstParam(value).trim();
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) ? Number(raw) : Number.NaN;
};

/** Builds a safe, in-area draft for the place suggestion form from route query params. */
export function buildPlaceSuggestionDraft(params: PlaceSuggestParams): PlaceSuggestionDraft {
  const name = visibleText(firstParam(params.name)).slice(0, PLACE_LIMITS.name);
  const latitude = decimalParam(params.latitude);
  const longitude = decimalParam(params.longitude);
  // Only a real served point is passed on; otherwise the form's map opens on an active town and the customer places the pin.
  const pointCity = Number.isFinite(latitude) && Number.isFinite(longitude) ? servedCity({ latitude, longitude }) : null;
  const point = pointCity ? { latitude, longitude } : null;
  const cityParam = firstParam(params.city);
  const fallbackCity: CityId = isServiceCity(cityParam) ? cityParam : 'ramallah';
  return { city: pointCity ?? fallbackCity, point, ...(writtenInArabic(name) ? { nameAr: name } : { nameEn: name }) };
}

export default function PlaceSuggest() {
  const params = useLocalSearchParams<PlaceSuggestParams>();
  return <PlaceSuggestionForm draft={buildPlaceSuggestionDraft(params)} />;
}
