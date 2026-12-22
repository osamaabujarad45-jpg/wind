export function median(runs) {
  return Object.fromEntries(['js', 'mapJs', 'fonts', 'fcp', 'lcp', 'tappable', 'tbt', 'repeat'].map(key => {
    const samples = runs.map(run => run[key]);
    if (samples.length !== 3 || !samples.every(Number.isFinite)) throw new Error('Missing samples for ' + key);
    return [key, samples.sort((a, b) => a - b)[1]];
  }));
}

export function checkBudget(candidate, baseline) {
  const failures = [];
  for (const screen of ['welcome', 'home']) {
    const before = baseline[screen].median, after = candidate[screen].median;
    const limit = Math.floor(before.js * 0.55);
    if (!(after.js > 0 && after.js <= limit)) failures.push(screen + ' JS ' + after.js + ' exceeds ' + limit + ' bytes');
    if (!(after.repeat > 0 && after.repeat < 1000)) failures.push(screen + ' repeat ' + after.repeat + ' ms (target <1000)');
  }
  return failures;
}
