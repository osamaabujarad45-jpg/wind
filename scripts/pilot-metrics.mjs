#!/usr/bin/env node
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { collectPilotMetrics } from '../server/domain/pilot-metrics.ts';

const DAY_MS = 86_400_000;
const MAX_WINDOW_MS = 90 * DAY_MS;
const VALUE_FLAGS = new Set(['--db', '--from', '--to']);

function parseEpochMsOption({ flag, value }) {
  if (!/^\d+$/.test(value.trim())) throw new Error(`${flag} must be a non-empty epoch ms integer`);
  return Number(value);
}

function assertValidWindow({ from, to }) {
  const safeBounds = Number.isSafeInteger(from) && Number.isSafeInteger(to);
  const validRange = to > from && to - from <= MAX_WINDOW_MS;
  if (!safeBounds || !validRange) {
    throw new Error('--from and --to must be valid epoch ms with --to > --from and a maximum 90-day window');
  }
}

function consumeArgument({ out, argv, index }) {
  const arg = argv[index];
  if (arg === '--json') {
    out.json = true;
    return index + 1;
  }
  const next = argv[index + 1];
  if (!VALUE_FLAGS.has(arg) || next === undefined) {
    throw new Error(`Unknown or incomplete argument: ${arg}`);
  }
  out[arg.slice(2)] = arg === '--db' ? next : parseEpochMsOption({ flag: arg, value: next });
  return index + 2;
}

export function parseArgs(argv) {
  const out = { db: process.env.DB_PATH || 'wind.db', from: Date.now() - DAY_MS, to: Date.now(), json: false };
  for (let i = 0; i < argv.length;) {
    i = consumeArgument({ out, argv, index: i });
  }
  assertValidWindow(out);
  return out;
}

export async function runPilotMetrics(dbPath, from, to) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const adapter = { backend: 'sqlite', all: async (sql, ...params) => db.prepare(sql).all(...params), one: async (sql, ...params) => db.prepare(sql).get(...params) };
  try { return await collectPilotMetrics(adapter, { from, to, now: Date.now() }); }
  finally { db.close(); }
}

const modulePath = path.resolve(fileURLToPath(import.meta.url));
const argvPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (process.argv[1] && (process.platform === 'win32' ? modulePath.toLowerCase() === argvPath.toLowerCase() : modulePath === argvPath)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const metrics = await runPilotMetrics(args.db, args.from, args.to);
    if (args.json) console.log(JSON.stringify(metrics, null, 2));
    else {
      console.log(`Pilot metrics ${new Date(metrics.window.from).toISOString()} – ${new Date(metrics.window.to).toISOString()}`);
      console.log(`D11 dispatch placed=${Object.values(metrics.d11_dispatch.byService).reduce((sum, row) => sum + row.placed, 0)} accepted=${Object.values(metrics.d11_dispatch.byService).reduce((sum, row) => sum + row.accepted, 0)}`);
      console.log(`D12 routing arrivals=${metrics.d12_routing.arrivalDistanceMeters.samples}`);
      console.log(`D13 merchant available=${metrics.d13_merchant.available} placed=${metrics.d13_merchant.placed}`);
      console.log(`D14 cash pending=${metrics.d14_cash.remittancesPending} proofLocked=${metrics.d14_cash.proofLockedOrders}`);
      const pushRate = metrics.d15_network.pushDeliveryRatePct == null ? 'unobserved' : `${metrics.d15_network.pushDeliveryRatePct}%`;
      console.log(`D15 network push=${metrics.d15_network.pushOutboxAvailable} delivered=${pushRate}`);
      console.log(`D16 support unanswered=${metrics.d16_support.openUnansweredThreads}`);
    }
  } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
