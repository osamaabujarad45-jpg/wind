// Explicit city context only: a qualifier never proves an unresolved locality.
// Normalization uses the ordinary map's bilingual fold, not fuzzy or substring search.
import { cities, foldPlace, type CityId } from './model.ts';
const aliases: Partial<Record<CityId, readonly string[]>> = {
  ramallah: ['Ram Allah','Ramalla'], bireh: ['Bireh','Albireh','Elbireh'],
  nablus: ['Nablos','Nablous'], hebron: ['Al Khalil','El Khalil','Khalil'],
  bethlehem: ['Beit Lahm','Bayt Lahm'], jenin: ['Janin'],
  tulkarm: ['Tulkarem','Toulkarm'], qalqilya: ['Qalqilia','Qalqiliya','Kalkilya'],
  jericho: ['Ariha','Areeha'], jerusalem: ['Al Quds','Quds','Qods'],
};
const cityKeys = new Map<string, CityId>();
for (const c of cities) for (const label of [c.ar,c.en,...(aliases[c.id] ?? [])]) {
  const key=foldPlace(label); const before=cityKeys.get(key);
  if (before && before !== c.id) throw new Error('Conflicting explicit city label');
  cityKeys.set(key,c.id);
}
export function exactCityReference(label: string) {
  const id=cityKeys.get(foldPlace(label));
  return id ? cities.find(c=>c.id===id) ?? null : null;
}
// Map apps add the country or region after the town ("CWC8+R9, Ramallah, Palestine"); it says nothing about which town.
const COUNTRY = / (?:(?:state of )?palestine|west bank|israel|(?:دوله )?فلسطين|الضفه الغربيه|اسرائيل)$/;
export function withoutCountry(label: string) {
  let key = foldPlace(label);
  while (COUNTRY.test(key)) key = key.replace(COUNTRY, '');
  return key;
}
// Only a full city/governorate label is recognized; all leftover words matter.
const qkeys = new Map<string, readonly CityId[]>();
for (const [label,id] of cityKeys) {
  qkeys.set(label,[id]);qkeys.set(label+' governorate',[id]);qkeys.set('محافظه '+label,[id]);
}
const sharedGovernorate: readonly CityId[] = ['ramallah', 'bireh'];
for (const n of ['Ramallah and Al Bireh','Ramallah and Al Bireh Governorate','رام الله والبيرة','محافظة رام الله والبيرة'])
  qkeys.set(foldPlace(n),sharedGovernorate);
export const exactQualifier = (name: string): readonly CityId[] | undefined => qkeys.get(foldPlace(name));
/** A served city alone, or with its own governorate ("Nablus, Nablus Governorate", "Al Bireh, Ramallah"). Another city's region names none. */
export function citySeat(label: string) {
  const alone = exactCityReference(label);
  if (alone) return alone;
  for (const { name, ids } of splitNamedReferences(label)) {
    const seat = exactCityReference(name);
    if (seat && (ids.includes(seat.id) || (sharedGovernorate.includes(seat.id) && ids.some(id => sharedGovernorate.includes(id))))) return seat;
  }
  return null;
}
export function splitNamedReferences(text: string) {
  const key=foldPlace(text);const words=key.split(' '),out: {name: string; qualifier: string; ids: readonly CityId[]}[]=[];
  for(let i=1;i<words.length;i++){
    const qualifier=words.slice(i).join(' '),ids=exactQualifier(qualifier);
    if(ids) out.push({name:words.slice(0,i).join(' '),qualifier,ids});
  }
  return out;
}
