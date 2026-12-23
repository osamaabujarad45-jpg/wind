// This module and its public-only data are imported on demand for qualified/unknown compact codes.
// No input goes to HTTP, logging or persisted storage. An unknown name returns no candidates; a shared one returns them all.
import { cities, crowKm, foldPlace, type Point } from './model.ts';
import refs from './short-code-localities.generated.ts';
import type { LocalityReference } from './short-code-locality-types.ts';
import { exactCityReference, exactQualifier, splitNamedReferences } from './short-code-reference-names.ts';

const byName = new Map<string, LocalityReference[]>();
for (const reference of refs) for (const label of new Set(reference.labels.map(foldPlace))) {
  if (!label) continue; const values=byName.get(label) ?? []; values.push(reference); byName.set(label,values);
}
const exact = (label: string) => byName.get(foldPlace(label)) ?? [];
const identityFamily = (rows: readonly LocalityReference[]) => {
  // A transliterated spelling might only occur on one of two records sharing an Arabic label.
  // Treat both as possible identities rather than accidentally selecting the English variant.
  const found = new Map(rows.map(row=>[row.id,row]));
  for(const row of found.values()) for(const label of row.labels) for(const other of exact(label)) found.set(other.id,other);
  return [...found.values()];
}
function resolve(rows: readonly LocalityReference[], qualifier?: {text: string; ids: ReturnType<typeof exactQualifier>}): readonly Point[] {
  const family=identityFamily(rows);
  if(family.length>1){
    // Do not use nearest service city to disambiguate namesakes. Only explicit source governorate
    // metadata on all competing identities could establish which qualifies.
    // Otherwise the caller gets every candidate and accepts only a code they all agree on.
    if(!qualifier) return family;
    // A region that none of the namesakes is in or near contradicts the name: refuse it, as for a unique name.
    if(family.some(r=>!r.governorate)) return family.some(r=>qualifier.ids?.some(id=>r.city===id
      || crowKm(r,cities.find(c=>c.id===id)!)<30)) ? family : [];
    const matches=family.filter(r=>[r.governorate!.ar,r.governorate!.en].some(label=>{
      const ids=exactQualifier(label);return ids?.some(id=>qualifier.ids?.includes(id));
    }));
    if(!matches.some(m=>rows.some(r=>r.id===m.id))) return [];
    return matches;
  }
  const row=family[0];
  if(qualifier){
    // Current catalogue stores a nearest service-city tag for ordinary rows. It may corroborate
    // a unique locality's context, but is neither an administrative polygon nor identity evidence.
    const context=row.governorate ? (exactQualifier(row.governorate.en) ?? exactQualifier(row.governorate.ar)) : [row.city];
    if(!context?.some(id=>qualifier.ids?.includes(id))) return [];
  }
  return family;
}
export function namedLocalityReference(input: string): readonly Point[] {
  const key=foldPlace(input);if(!key)return [];
  // Exact full locality label first. Never truncate an unfamiliar village to its region.
  const full=exact(key);
  if(full.length)return resolve(full);
  const matches=splitNamedReferences(key).filter(s=>exact(s.name).length&&!exactCityReference(s.name));
  // Choose longest exact locality, not most prominent city. Multiple contradictory parses are refused.
  if(matches.length!==1)return [];
  const selected=matches[0];
  return resolve(exact(selected.name),{text:selected.qualifier,ids:selected.ids});
}
