// Shiply Hermes bundle identifier extraction (docs/REA/COMPLETENESS.md evidence).
// Pure node:* — reads one ZIP member (assets/index.android.bundle) from an APK,
// scans printable string runs for product identifiers, writes a distilled JSON.
// Usage: node scripts/rea/bundle-identifiers.mjs <apk> <out.json>
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

// Minimal central-directory ZIP reader for a single stored/deflated member.
export function extractZipMember(buf, memberName) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP end-of-central-directory not found');
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const cdCount = buf.readUInt16LE(eocd + 10);
  let p = cdOffset;
  for (let n = 0; n < cdCount; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory entry');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    if (name === memberName) {
      const lhName = buf.readUInt16LE(localOffset + 26);
      const lhExtra = buf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + lhName + lhExtra;
      const comp = buf.subarray(dataStart, dataStart + compSize);
      if (method === 0) return Buffer.from(comp);
      if (method === 8) return inflateRawSync(comp);
      throw new Error(`unsupported ZIP compression method ${method} for ${memberName}`);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`member not found: ${memberName}`);
}

const KEYWORDS = /invoice|wallet|parcel|shipment|ticket|return|resend|postpone|print|voice|qr|code|search|preset|template|employee|salesman|statistics|store|product|option|merchant|driver|courier|tracking|notification|document|promotion|request|transaction|debt|warehouse|inventory/i;

export function scanIdentifiers(bundle) {
  const text = bundle.toString('latin1');
  const seen = new Set();
  // Hermes string tables pack many identifiers into long blobs: tokenise inside keyword-bearing runs.
  // Only identifier-shaped tokens are kept — never raw printable runs (which can be JS statements).
  for (const run of text.match(/[\x20-\x7e]{6,}/g) || []) {
    if (!KEYWORDS.test(run)) continue;
    for (const tok of run.match(/[A-Za-z][A-Za-z0-9_]{5,79}/g) || []) {
      if (KEYWORDS.test(tok)) seen.add(tok);
    }
  }
  return [...seen].sort();
}

function main(apkPath, outPath) {
  const apk = readFileSync(apkPath);
  const bundle = extractZipMember(apk, 'assets/index.android.bundle');
  const identifiers = scanIdentifiers(bundle);
  const doc = {
    source_apk_sha256: createHash('sha256').update(apk).digest('hex'),
    member: 'assets/index.android.bundle',
    member_bytes: bundle.length,
    method: 'printable Hermes string runs (6+ chars) matching product keywords; identifiers only, no code reproduced',
    identifiers,
  };
  writeFileSync(outPath, `${JSON.stringify(doc, null, 2)}\n`);
  console.log(`${outPath}: ${identifiers.length} identifiers from ${bundle.length} byte bundle`);
}

const invokedDirectly = process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);
if (invokedDirectly) {
  const [apkPath, outPath] = process.argv.slice(2);
  if (!apkPath || !outPath) { console.error('usage: node scripts/rea/bundle-identifiers.mjs <apk> <out.json>'); process.exit(2); }
  main(apkPath, outPath);
}
