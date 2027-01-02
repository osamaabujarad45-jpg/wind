export function median(runs) {
  return Object.fromEntries(['js', 'mapJs', 'fonts', 'fcp', 'lcp', 'tappable', 'tbt', 'repeat'].map(key => {
    const samples = runs.map(run => run[key]);
    if (samples.length !== 3 || !samples.every(Number.isFinite)) throw new Error('Missing samples for ' + key);
    return [key, samples.sort((a, b) => a - b)[1]];
  }));
}

// Shares of the 22 December 2026 baseline, a little above the 23 December medians so that ordinary noise passes.
export const limits = { js: 0.8, fonts: 0.45, tappable: 0.92 };
export const repeatLimit = 900;
// The map iframe is a separate cold lane. Its Brotli transfer is measured independently from Expo's app bundle.
export const mapJsLimit = 55 * 1024;

// Enforced once the baseline is refreshed post-Phase-3 (docs/quality/web-speed-baseline.json still records pre-split 290,566 B).
function checkMapJsLimit(screen, before, after, failures) {
  if (!(before.mapJs > 0 && before.mapJs <= mapJsLimit)) return;
  if (after.mapJs > 0 && after.mapJs <= mapJsLimit) return;
  failures.push(`${screen} mapJs ${after.mapJs} exceeds ${mapJsLimit}`);
}

export function checkBudget(candidate, baseline) {
  const failures = [];
  for (const screen of ['welcome', 'home']) {
    const before = baseline[screen].median, after = candidate[screen].median;
    for (const [key, share] of Object.entries(limits)) {
      const limit = Math.floor(before[key] * share);
      if (!(after[key] > 0 && after[key] <= limit)) failures.push(`${screen} ${key} ${after[key]} exceeds ${limit}`);
    }
    if (!(after.repeat > 0 && after.repeat < repeatLimit)) failures.push(`${screen} repeat ${after.repeat} ms (target <${repeatLimit})`);
    checkMapJsLimit(screen, before, after, failures);
  }
  return failures;
}
