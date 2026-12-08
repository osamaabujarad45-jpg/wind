import { servedCity, type Point } from '../../src/model.ts';

export const MIN_CALIBRATION_SAMPLES = 30;
export const WEST_BANK_GOVERNORATES = [
  'ramallah', 'nablus', 'hebron', 'bethlehem', 'jenin', 'tulkarm', 'qalqilya', 'jericho', 'salfit', 'tubas', 'jerusalem',
] as const;
export type WestBankGovernorate = typeof WEST_BANK_GOVERNORATES[number];

export type EtaSample = {
  predictedSeconds: number;
  actualSeconds: number;
  lowMin?: number | null;
  highMin?: number | null;
  estimated?: boolean;
  slowCheckpoints?: number;
  governorate?: string;
};
export type CalibrationSource = 'field' | 'synthetic' | string;
export type EtaCalibrationSummary = {
  count: number;
  invalidCount: number;
  maeSeconds: number;
  medianAbsErrorSeconds: number;
  p90AbsErrorSeconds: number;
  p95AbsErrorSeconds: number;
  meanBiasSeconds: number;
  within5MinRate: number;
  underestimateRate: number;
  estimatedShare: number;
  bandSamples: number;
  bandHitRate: number;
  byGovernorate: Record<string, Omit<EtaCalibrationSummary, 'byGovernorate' | 'calibrationStatus'>>;
  calibrationStatus: 'uncalibrated_insufficient_samples' | 'synthetic_benchmark_only' | 'calibrated_field_data';
};

const finiteNonNegative = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const rate = (numerator: number, denominator: number) => denominator ? numerator / denominator : 0;
const quantile = (values: readonly number[], p: number) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))]!;
};

function summarizeValid(samples: readonly EtaSample[]): Omit<EtaCalibrationSummary, 'byGovernorate' | 'calibrationStatus'> {
  const errors = samples.map(sample => sample.predictedSeconds - sample.actualSeconds);
  const absolute = errors.map(Math.abs);
  const bands = samples.filter(sample => typeof sample.lowMin === 'number' && Number.isFinite(sample.lowMin) && sample.lowMin >= 0
    && (sample.highMin == null || (typeof sample.highMin === 'number' && Number.isFinite(sample.highMin) && sample.highMin >= sample.lowMin)));
  const hits = bands.filter(sample => {
    const actualMin = sample.actualSeconds / 60;
    return sample.highMin == null ? actualMin >= sample.lowMin! : actualMin >= sample.lowMin! && actualMin <= sample.highMin;
  });
  return {
    count: samples.length,
    invalidCount: 0,
    maeSeconds: absolute.reduce((sum, value) => sum + value, 0) / (samples.length || 1),
    medianAbsErrorSeconds: quantile(absolute, 0.5),
    p90AbsErrorSeconds: quantile(absolute, 0.9),
    p95AbsErrorSeconds: quantile(absolute, 0.95),
    meanBiasSeconds: errors.reduce((sum, value) => sum + value, 0) / (samples.length || 1),
    within5MinRate: rate(absolute.filter(value => value <= 300).length, samples.length),
    underestimateRate: rate(errors.filter(value => value < 0).length, samples.length),
    estimatedShare: rate(samples.filter(sample => sample.estimated === true).length, samples.length),
    bandSamples: bands.length,
    bandHitRate: rate(hits.length, bands.length),
  };
}

/** Summarize deterministic ETA error metrics. Invalid rows are reported and excluded from all math. */
export function summarizeEtaCalibration(samples: readonly EtaSample[], sourceOrOptions: CalibrationSource | { source?: CalibrationSource } = 'synthetic'): EtaCalibrationSummary {
  const source = typeof sourceOrOptions === 'string' ? sourceOrOptions : sourceOrOptions.source ?? 'synthetic';
  const valid = samples.filter(sample => finiteNonNegative(sample.predictedSeconds) && finiteNonNegative(sample.actualSeconds));
  const invalidCount = samples.length - valid.length;
  const overall = summarizeValid(valid);
  const byGovernorate: Record<string, Omit<EtaCalibrationSummary, 'byGovernorate' | 'calibrationStatus'>> = {};
  for (const governorate of new Set(valid.map(sample => sample.governorate).filter((value): value is string => !!value))) {
    byGovernorate[governorate] = summarizeValid(valid.filter(sample => sample.governorate === governorate));
  }
  return { ...overall, invalidCount, byGovernorate,
    calibrationStatus: valid.length < MIN_CALIBRATION_SAMPLES ? 'uncalibrated_insufficient_samples'
      : source === 'field' ? 'calibrated_field_data' : 'synthetic_benchmark_only' };
}

export function routeDeviationRatio(roadMeters: number, straightMeters: number): number | null {
  if (!Number.isFinite(roadMeters) || !Number.isFinite(straightMeters) || roadMeters <= 0 || straightMeters <= 0) return null;
  return Math.round((roadMeters / straightMeters) * 1000) / 1000;
}

export type RouteCorpusCase = {
  id: string;
  kind: string;
  name?: string;
  from: Point;
  to: Point;
  serviceExpected: 'inside' | 'outside';
  governorate?: string;
  evidenceTier?: string;
  [key: string]: unknown;
};
export type RouteCorpus = { evidenceTier?: string; cases?: readonly RouteCorpusCase[]; [key: string]: unknown } | readonly RouteCorpusCase[];
export type RouteCorpusAudit = {
  ok: boolean;
  total: number;
  duplicateIds: string[];
  invalidCoordinates: string[];
  invalidGovernorates: string[];
  invalidEvidenceTier: boolean;
  missingGovernorates: WestBankGovernorate[];
  serviceMismatches: { id: string; expected: string; actual: string | null }[];
  mismatches: string[];
  byKind: Record<string, number>;
  byGovernorate: Record<string, number>;
};

const VALID_GOVERNORATES = new Set<string>(WEST_BANK_GOVERNORATES);

const cityGovernorate: Record<string, WestBankGovernorate> = {
  ramallah: 'ramallah', bireh: 'ramallah', nablus: 'nablus', hebron: 'hebron', bethlehem: 'bethlehem', jenin: 'jenin',
  tulkarm: 'tulkarm', qalqilya: 'qalqilya', jericho: 'jericho', salfit: 'salfit', tubas: 'tubas', jerusalem: 'jerusalem',
};
const governorateForPoint = (point: Point) => {
  const city = servedCity(point);
  return city ? cityGovernorate[city] : undefined;
};
const validPoint = (point: unknown): point is Point => {
  const candidate = point as Point | null;
  return !!candidate && Number.isFinite(candidate.latitude) && candidate.latitude >= -90 && candidate.latitude <= 90
    && Number.isFinite(candidate.longitude) && candidate.longitude >= -180 && candidate.longitude <= 180;
};

/** Validate route corpus structure, service-area decisions, and governorate coverage. */
export function auditRouteCorpus(input: RouteCorpus): RouteCorpusAudit {
  const record = Array.isArray(input) ? undefined : input as Exclude<RouteCorpus, readonly RouteCorpusCase[]>;
  const cases = Array.isArray(input) ? input : record?.cases ?? [];
  const duplicateIds: string[] = [], seen = new Set<string>(), invalidCoordinates: string[] = [], invalidGovernorates: string[] = [];
  const serviceMismatches: RouteCorpusAudit['serviceMismatches'] = [], byKind: Record<string, number> = {}, byGovernorate: Record<string, number> = {};
  for (const item of cases) {
    if (seen.has(item.id)) duplicateIds.push(item.id);
    seen.add(item.id);
    if (item.governorate !== undefined && !VALID_GOVERNORATES.has(item.governorate)) invalidGovernorates.push(item.id);
    const validPoints = validPoint(item.from) && validPoint(item.to);
    if (!validPoints) invalidCoordinates.push(item.id);
    else {
      const actual: 'inside' | 'outside' = servedCity(item.from) && servedCity(item.to) ? 'inside' : 'outside';
      if (actual !== item.serviceExpected) serviceMismatches.push({ id: item.id, expected: item.serviceExpected, actual });
    }
    byKind[item.kind] = (byKind[item.kind] ?? 0) + 1;
    // Derive governorate coverage strictly from valid coordinates so spoofed metadata cannot satisfy coverage.
    if (validPoints) {
      const fromGov = governorateForPoint(item.from);
      const toGov = governorateForPoint(item.to);
      if (fromGov) byGovernorate[fromGov] = (byGovernorate[fromGov] ?? 0) + 1;
      if (toGov && toGov !== fromGov) byGovernorate[toGov] = (byGovernorate[toGov] ?? 0) + 1;
    }
  }
  const evidence = record?.evidenceTier;
  const caseEvidenceInvalid = cases.some(item => typeof item.evidenceTier === 'string'
    && (/adjudicat|surveyed|validated/i.test(item.evidenceTier) || (/field\s+validation/i.test(item.evidenceTier) && !/not\s+field\s+validation/i.test(item.evidenceTier))));
  const invalidEvidenceTier = typeof evidence !== 'string' || !evidence.trim() || caseEvidenceInvalid || /adjudicat|surveyed|validated/i.test(evidence)
    || (/field\s+validation/i.test(evidence) && !/not\s+field\s+validation/i.test(evidence));
  const missingGovernorates = WEST_BANK_GOVERNORATES.filter(governorate => !byGovernorate[governorate]);
  const mismatches = [
    ...duplicateIds.map(id => `duplicate id ${id}`),
    ...invalidCoordinates.map(id => `invalid coordinates ${id}`),
    ...invalidGovernorates.map(id => `invalid governorate ${id}`),
    ...(invalidEvidenceTier ? ['evidenceTier must honestly identify non-field data'] : []),
    ...missingGovernorates.map(governorate => `missing governorate ${governorate}`),
    ...serviceMismatches.map(item => `service mismatch ${item.id}: expected ${item.expected}, got ${item.actual ?? 'outside'}`),
  ];
  return { ok: mismatches.length === 0, total: cases.length, duplicateIds, invalidCoordinates, invalidGovernorates, invalidEvidenceTier,
    missingGovernorates, serviceMismatches, mismatches, byKind, byGovernorate };
}

