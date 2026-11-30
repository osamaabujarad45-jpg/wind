import { useLocalSearchParams } from 'expo-router';
import { isCity, servedCity, type CityId } from '../model';
import { PlaceSuggestionForm } from '../place-suggestion';

export default function PlaceSuggest() {
  const params = useLocalSearchParams<{ city?: string; latitude?: string; longitude?: string }>();
  const placeCity = isCity(params.city) ? params.city as CityId : 'ramallah';
  const latitude = Number(params.latitude), longitude = Number(params.longitude);
  // Never a guessed spot (a town centre would publish the place in the wrong street): without a real point the form asks for one.
  const point = Number.isFinite(latitude) && Number.isFinite(longitude) && servedCity({ latitude, longitude }) ? { latitude, longitude } : null;
  return <PlaceSuggestionForm draft={{ city: placeCity, point }} />;
}
