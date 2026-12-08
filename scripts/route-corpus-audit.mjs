import fs from 'node:fs/promises';
import { auditRouteCorpus, routeDeviationRatio } from '../server/domain/eta-calibration.ts';

const args = process.argv.slice(2);
const json = args.includes('--json');
const osrmIndex = args.indexOf('--osrm');
const osrm = osrmIndex >= 0 ? args[osrmIndex + 1]?.replace(/\/$/, '') : undefined;
const corpus = JSON.parse(await fs.readFile(new URL('../tasks/maps-corpus.json', import.meta.url), 'utf8'));
const audit = auditRouteCorpus(corpus);
const report = { ...audit };

const haversine = (a, b) => {
  const rad = value => value * Math.PI / 180;
  const p = rad(b.latitude - a.latitude), q = rad(b.longitude - a.longitude);
  const h = Math.sin(p / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(q / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
};
if (osrm) {
  const rows = [];
  for (const item of corpus.cases ?? []) {
    if (item.providerFixture || item.serviceExpected !== 'inside') continue;
    const url = `${osrm}/route/v1/driving/${item.from.longitude},${item.from.latitude};${item.to.longitude},${item.to.latitude}?overview=false`;
    try {
      const response = await fetch(url);
      const body = await response.json();
      const route = body?.routes?.[0];
      if (response.ok && Number.isFinite(route?.distance) && Number.isFinite(route?.duration)) rows.push({ deviation: routeDeviationRatio(route.distance, haversine(item.from, item.to)), duration: route.duration });
    } catch { /* provider failures are reported by the success rate */ }
  }
  const deviations = rows.map(row => row.deviation).filter(Number.isFinite).sort((a, b) => a - b);
  const durations = rows.map(row => row.duration);
  report.osrm = {
    attempted: corpus.cases?.filter(item => !item.providerFixture && item.serviceExpected === 'inside').length ?? 0,
    succeeded: rows.length,
    successRate: rows.length / (corpus.cases?.filter(item => !item.providerFixture && item.serviceExpected === 'inside').length || 1),
    deviationRatio: { min: deviations[0] ?? null, median: deviations[Math.floor((deviations.length - 1) * 0.5)] ?? null, p90: deviations[Math.floor((deviations.length - 1) * 0.9)] ?? null, max: deviations.at(-1) ?? null },
    durationSeconds: { min: durations.length ? Math.min(...durations) : null, mean: durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : null, max: durations.length ? Math.max(...durations) : null },
  };
}

if (json) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`Route corpus ${report.ok ? 'OK' : 'INVALID'} · ${report.total} cases · ${Object.keys(report.byGovernorate).length}/11 governorates`);
  console.log(`Kinds ${Object.entries(report.byKind).map(([kind, count]) => `${kind}=${count}`).join(', ')}`);
  if (report.mismatches.length) console.log(`Mismatches ${report.mismatches.join('; ')}`);
  if (report.osrm) console.log(`OSRM ${report.osrm.succeeded}/${report.osrm.attempted} routes · success ${(report.osrm.successRate * 100).toFixed(1)}%`);
}
process.exitCode = report.ok ? 0 : 1;
