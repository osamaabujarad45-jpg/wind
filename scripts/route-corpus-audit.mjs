import fs from 'node:fs/promises';
import { auditRouteCorpus, routeDeviationRatio } from '../server/domain/eta-calibration.ts';

const args = process.argv.slice(2);
const json = args.includes('--json');

function readFlag(name) {
  const index = args.indexOf(name);
  if (index < 0) return { present: false, value: undefined };
  const value = args[index + 1];
  if (!value || value.startsWith('-')) return { present: true, value: undefined };
  return { present: true, value };
}

const osrmFlag = readFlag('--osrm');
let osrm;
if (osrmFlag.present) {
  if (!osrmFlag.value || !/^https?:\/\/\S+$/i.test(osrmFlag.value)) {
    console.error('Invalid --osrm flag: expected an http(s):// URL');
    process.exit(2);
  }
  osrm = osrmFlag.value.replace(/\/$/, '');
}

const timeoutFlag = readFlag('--timeout-ms');
let timeoutMs = 5000;
if (timeoutFlag.present) {
  const parsed = Number(timeoutFlag.value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    console.error('Invalid --timeout-ms flag: expected a positive number of milliseconds');
    process.exit(2);
  }
  timeoutMs = parsed;
}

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
  const targets = (corpus.cases ?? []).filter(item => !item.providerFixture && item.serviceExpected === 'inside');
  const rows = [];
  let timedOut = 0;
  for (const item of targets) {
    const url = `${osrm}/route/v1/driving/${item.from.longitude},${item.from.latitude};${item.to.longitude},${item.to.latitude}?overview=false`;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      const body = await response.json();
      const route = body?.routes?.[0];
      if (response.ok && Number.isFinite(route?.distance) && Number.isFinite(route?.duration)) {
        rows.push({ deviation: routeDeviationRatio(route.distance, haversine(item.from, item.to)), duration: route.duration });
      }
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') timedOut++;
    }
  }
  const deviations = rows.map(row => row.deviation).filter(Number.isFinite).sort((a, b) => a - b);
  const durations = rows.map(row => row.duration);
  const attempted = targets.length;
  const succeeded = rows.length;
  report.osrm = {
    ok: attempted > 0 && succeeded === attempted,
    attempted,
    succeeded,
    timedOut,
    successRate: attempted ? succeeded / attempted : 0,
    deviationRatio: {
      min: deviations[0] ?? null,
      median: deviations[Math.floor((deviations.length - 1) * 0.5)] ?? null,
      p90: deviations[Math.floor((deviations.length - 1) * 0.9)] ?? null,
      max: deviations.at(-1) ?? null,
    },
    durationSeconds: {
      min: durations.length ? Math.min(...durations) : null,
      mean: durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : null,
      max: durations.length ? Math.max(...durations) : null,
    },
  };
}

const passed = report.ok && (!report.osrm || report.osrm.ok);
if (json) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`Route corpus ${passed ? 'OK' : 'INVALID'} · ${report.total} cases · ${Object.keys(report.byGovernorate).length}/11 governorates`);
  console.log(`Kinds ${Object.entries(report.byKind).map(([kind, count]) => `${kind}=${count}`).join(', ')}`);
  if (report.mismatches.length) console.log(`Mismatches ${report.mismatches.join('; ')}`);
  if (report.osrm) console.log(`OSRM ${report.osrm.ok ? 'OK' : 'FAILED'} · ${report.osrm.succeeded}/${report.osrm.attempted} routes · success ${(report.osrm.successRate * 100).toFixed(1)}%${report.osrm.timedOut ? ` · timeouts ${report.osrm.timedOut}` : ''}`);
}
process.exitCode = passed ? 0 : 1;
