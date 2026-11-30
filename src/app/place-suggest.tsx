import { useLocalSearchParams } from 'expo-router';
import { isCity, servedCity, type CityId } from '../model';
import { PlaceSuggestionForm } from '../place-suggestion';

export default function PlaceSuggest() {
  const params = useLocalSearchParams<{ city?: string; latitude?: string; longitude?: string; name?: string }>();
  const name = (params.name ?? '').trim().slice(0, 90);
  const arabic = /[؀-ۿ]/.test(name);
  const placeCity = isCity(params.city) ? params.city as CityId : 'ramallah';
  const latitude = Number(params.latitude), longitude = Number(params.longitude);
  // Only a real served point is passed on; otherwise the form's map opens on the town and the customer places the pin.
  const point = Number.isFinite(latitude) && Number.isFinite(longitude) && servedCity({ latitude, longitude }) ? { latitude, longitude } : null;
  return <PlaceSuggestionForm draft={{ city: placeCity, point, ...(arabic ? { nameAr: name } : { nameEn: name }) }} />;
}
