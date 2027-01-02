// RG-06B drill: provision.sh, backup.sh, restore.sh and install-release.sh as they are, on a throwaway Ubuntu host with real systemd,
// Caddy and a 700 MB /data disk, and a stand-in for Azure's token and blob addresses on a private internal Docker network (with
// 169.254.169.254 redirected only inside the drill's own container). It backs up, restores, installs a newer build, goes back to
// the older one, and meets damage, a wrong digest, a full disk, a stopped installer and an abrupt restart (container kill).
// Because systemd + loop /data need a privileged container, run ONLY on a dedicated disposable Linux Docker host—never on a
// production or untrusted shared host. tests/israel-scripts.test.mjs covers more failure paths with stubs.
//
// Needs: dedicated disposable Linux host with root, Docker, `openssl`, `tar`, `ldd`, a standalone Node 24 binary (no non-base
// shared libraries), network access on the first build (to pull ubuntu:24.04 and apt packages; later runs reuse the cached image),
// and two different release packages from infra/vm-israel/build-release.sh. Not part of `npm test`.
//   sudo --preserve-env=WIND_DRILL_FIXTURE_HOST_ID,WIND_DRILL_DOCKER_ID,WIND_DRILL_UBUNTU_DIGEST node --disable-warning=ExperimentalWarning tests/host-release-drill.mjs --old=<old.tar.gz> --new=<new.tar.gz> [--keep]
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApiProcess } from './support/api-process.mjs';
import { assertDedicatedHost, createDrillOwner, pinFixtureDocker } from './support/drill-owner.mjs';
import { assertOneOutcomeEach, journey, onFile, seedPeople } from './support/durable-journey.mjs';
import { assertNoSensitiveLeaks, measureMs, redactSensitiveText } from '../scripts/drill-redaction.mjs';

const option = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const packages = { old: option('old'), new: option('new') };
const keep = process.argv.includes('--keep');
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');

assert.ok(packages.old && packages.new, 'Name both packages: --old=<tar.gz> --new=<tar.gz>');
for (const [label, file] of Object.entries(packages)) {
  assert.ok(existsSync(file) && statSync(file).isFile(), `--${label} is not a readable file: ${file}`);
}
const digests = { old: digest(packages.old), new: digest(packages.new) };
assert.notEqual(digests.old, digests.new, `--old and --new have the same SHA-256 (${digests.old}); pass two different release packages`);
assert.ok(process.platform === 'linux' && process.getuid() === 0, 'Run it as root on Linux');
const fixtureHostId = assertDedicatedHost();

const hasTool = name => spawnSync('sh', ['-c', 'command -v "$1" >/dev/null 2>&1', '_', name], { stdio: 'ignore', timeout: 5_000, killSignal: 'SIGKILL' }).status === 0;
const missingTools = ['docker', 'openssl', 'tar', 'ldd'].filter(name => !hasTool(name));
assert.equal(missingTools.length, 0, `Missing required tools on PATH: ${missingTools.join(', ')}`);

// Never mount a parent directory such as /usr when running with /usr/bin/node: copy only the node binary itself, and refuse a
// binary that depends on host shared libraries absent from the base Ubuntu 24.04 image.
const nodeBin = realpathSync(process.execPath);
const baseLibs = /^(?:linux-vdso|ld-linux[^.\s]*|libc|libm|libdl|libpthread|librt|libstdc\+\+|libgcc_s)\.so(?:\.|$)/;
function assertSelfContainedNode(binary) {
  const probe = spawnSync('ldd', [binary], { encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL' });
  if (probe.error || probe.signal) throw probe.error ?? new Error(`ldd stopped by ${probe.signal}`);
  const output = `${probe.stdout ?? ''}\n${probe.stderr ?? ''}`;
  if (/not a dynamic executable|statically linked/i.test(output)) return;
  assert.equal(probe.status, 0, redactSensitiveText(`Could not inspect shared libraries of ${binary}: ${output.trim()}`));
  const extra = [];
  for (const raw of (probe.stdout ?? '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.includes('not found')) { extra.push(line); continue; }
    const token = line.split(/\s+/)[0];
    const lib = token.startsWith('/') ? basename(token) : token;
    if (!baseLibs.test(lib)) extra.push(lib);
  }
  assert.equal(extra.length, 0,
    `${binary} requires shared libraries outside the base Ubuntu image (${extra.join(', ')}); run with a standalone Node 24 binary instead of copying its parent directory`);
}
assertSelfContainedNode(nodeBin);

const baseDigest = process.env.WIND_DRILL_UBUNTU_DIGEST;
assert.match(baseDigest ?? '', /^sha256:[0-9a-f]{64}$/, 'Supply the approved Ubuntu 24.04 digest in WIND_DRILL_UBUNTU_DIGEST');
const verifyDaemon = pinFixtureDocker();
const owner = createDrillOwner({ kind: 'host-release', verifyDaemon });
const removeSignals = owner.installSignalHandlers({ discoverDocker: true });
const hostName = owner.runId, azureName = `${owner.runId}-azure`, networkName = `${owner.runId}-net`;
const dockerfile = `FROM ubuntu:24.04@${baseDigest}
RUN apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends systemd systemd-sysv dbus sudo curl ca-certificates iproute2 iptables psmisc gnupg xz-utils aapt unattended-upgrades apt-transport-https debian-keyring debian-archive-keyring caddy openssl
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
`;
const account = 'windhostdrill', infra = fileURLToPath(new URL('../infra/vm-israel/', import.meta.url));
const run = (command, args, options = {}) => execFileSync(command, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64e6, timeout: 240_000, killSignal: 'SIGKILL', ...options });
const docker = (...args) => {
  verifyDaemon();
  return run('docker', args).trim();
};
const pass = text => console.log(`PASS ${text}`);
const isPrivateIpv4 = ip => {
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts.every(n => Number.isInteger(n) && n >= 0 && n <= 255)
    && (parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168));
};

let work, share, blobs, hostContainer, azureContainer, networkRecord;
/** Runs a script on the host as root; answers { code, out } and never throws. */
const attempt = script => {
  owner.assertRunning();
  owner.verifyContainer(hostContainer);
  const r = spawnSync('docker', ['exec', '-i', hostContainer.id, 'bash', '-c', script], { encoding: 'utf8', timeout: 240_000, killSignal: 'SIGKILL' });
  if (r.error || r.signal || r.status === null) throw r.error ?? new Error(`Docker exec terminated by ${r.signal}`);
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const on = script => { const { code, out } = attempt(script); assert.equal(code, 0, `${redactSensitiveText(script).slice(0, 200)}\n${redactSensitiveText(out).slice(-3000)}`); return out.trim(); };
const wait = async (what, check, seconds = 60) => { for (let i = 0; i < seconds * 4; i++) { if (check()) return; await new Promise(done => setTimeout(done, 250)); } throw new Error(redactSensitiveText(`timed out: ${what}\n${attempt('systemctl --no-pager status wind-api caddy wind-drill-imds; cat /etc/wind-ingress-hold; journalctl -u wind-api -n 30 --no-pager').out}`)); };

// Full 64-hex SHA-256 digests of every core SQLite business and money table present in both releases (common columns in order).
// PostgreSQL double-entry ledger_* tables do not exist in SQLite and are verified in tests/postgres-cut-drill.mjs.
const comparedTables = [
  'users', 'orders', 'order_commands', 'order_actions', 'order_disputes', 'safety_incidents',
  'cash_entries', 'quotes', 'merchants', 'merchant_media', 'shop_orders', 'shop_ledger', 'security_events',
];
const report = `
const { DatabaseSync } = require('node:sqlite'), { createHash } = require('node:crypto');
const db = new DatabaseSync(process.env.DB, { readOnly: true });
const existing = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(r => r.name));
const tables = ${JSON.stringify(comparedTables)};
const missing = tables.filter(name => !existing.has(name));
if (missing.length) throw new Error('required comparison tables missing: ' + missing.join(','));
const out = { integrity: db.prepare('PRAGMA integrity_check').get().integrity_check, foreignKeys: db.prepare('PRAGMA foreign_key_check').all().length, tables, rows: {}, digest: {} };
for (const table of tables) {
  const rows = db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all();
  out.rows[table] = rows.length;
  const known = JSON.parse(process.env.COLUMNS || '{}')[table];
  const present = db.prepare('PRAGMA table_info(' + table + ')').all().map(row => row.name).sort();
  if (known && known.some(name => !present.includes(name))) throw new Error('baseline columns missing in ' + table);
  (out.columns ??= {})[table] = known ?? present;
  out.digest[table] = createHash('sha256').update(JSON.stringify(rows.map(row => (known ?? out.columns[table]).map(key => row[key])))).digest('hex');
}
const sum = sql => Number(db.prepare(sql).get().n ?? 0);
out.money = { collected: sum('SELECT SUM(collected_cents) n FROM orders'), prices: sum('SELECT SUM(price) n FROM orders'), commission: sum('SELECT SUM(commission) n FROM orders'),
  handedOver: sum("SELECT SUM(amount_cents) n FROM cash_entries WHERE status = 'confirmed'"), entries: sum('SELECT SUM(amount_cents) n FROM cash_entries') };
db.close(); console.log(JSON.stringify(out));`;
let columns;
const read = (path = '/data/wind.db') => {
  const value = JSON.parse(on(`sudo -u wind env DB='${path}' COLUMNS='${JSON.stringify(columns ?? {})}' /opt/node/bin/node --disable-warning=ExperimentalWarning /share/report.cjs`));
  assert.equal(value.integrity, 'ok'); assert.equal(value.foreignKeys, 0);
  columns ??= value.columns;
  return { tables: value.tables, rows: value.rows, money: value.money, digest: value.digest };
};
const live = () => ({ release: on('readlink /opt/windapi'), pid: on('systemctl show -p MainPID --value wind-api'), inode: on('stat -c %i /data/wind.db'), data: read() });
const open = () => attempt('systemctl is-active -q caddy && [ ! -e /etc/wind-ingress-hold ] && curl -fsS -m 3 http://127.0.0.1:4000/api/ready').code === 0;
const install = (name, sum = digests[name]) => attempt(`bash /share/install-release.sh /share/${name}.tar.gz ${sum}`);
const uploaded = prefix => readdirSync(blobs).filter(name => name.startsWith(prefix)).sort();
const backup = () => attempt('systemctl start wind-backup.service');
const tableCount = (table, path = '/data/wind.db') => Number(on(`sudo -u wind env DB='${path}' TBL='${table}' /opt/node/bin/node --disable-warning=ExperimentalWarning -e "
  const db = new (require('node:sqlite').DatabaseSync)(process.env.DB, { readOnly: true });
  const exists = db.prepare(\\"SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?\\").get(process.env.TBL);
  console.log(exists ? db.prepare('SELECT COUNT(*) n FROM ' + process.env.TBL).get().n : -1); db.close();"`));
const assertClearedTables = tables => {
  for (const table of tables) {
    const count = tableCount(table);
    assert.ok(count === 0 || count === -1, `${table} was not cleared on restore (count=${count})`);
  }
};
const assertNoMarkers = label => {
  const present = attempt('[ -e /etc/wind-ingress-hold ] || [ -e /etc/wind-db-swap ]');
  assert.notEqual(present.code, 0, `${label} left /etc/wind-ingress-hold or /etc/wind-db-swap behind`);
};
const assertBackupOutboxCaptured = () => {
  const liveCount = tableCount('push_outbox');
  if (liveCount < 0) return;
  assert.equal(tableCount('push_outbox', '/srv/restore/good.db'), liveCount, 'backup push_outbox count differs from live');
};
const assertNoBackupTempFiles = () => {
  const leftovers = on("find /data/backups -maxdepth 1 \\( -name '.wind-*.db.tmp' -o -name '.media-*.tmp' -o -name '.deletions-*.tmp' \\)");
  assert.equal(leftovers, '', redactSensitiveText(`leftover backup temp files: ${leftovers}`));
};
const assertUnitLogsRedacted = unit => {
  const logs = on(`journalctl -u ${unit} -n 50 --no-pager`);
  assertNoSensitiveLeaks(logs, `journalctl -u ${unit}`);
};
const timings = {};

const merchantColumns = Object.entries({ owner_user_id: 'owner', name: 'Synthetic shop', category: 'grocery', city: 'tulkarm', lat: 32.3, lng: 35, status: 'active', min_order_agorot: 0, delivery_fee_agorot: 700,
  service_fee_agorot: 0, commission_bps: 1000, prep_minutes: 20, licence_no: 'DRILL', licence_expires_at: 4e12, created_at: 1, updated_at: 1 });
/** A lived-in database: two finished and paid parcels for each of seven captains, a third at a different step for each, and a shop with two photos. */
async function history() {
  const path = join(share, 'wind.db');
  const api = await owner.trackApiPromise(() => startApiProcess({ DB_PATH: path }));
  try {
    const { admin, pairs } = await onFile(path, database => seedPeople(database, 7));
    const journeys = pairs.map(pair => journey({ beforeSend: owner.assertRunning, base: () => api.base, admin, ...pair }));
    for (const [i, one] of journeys.entries()) for (let n = 0; n < 14 + i; n++) assert.equal((await one.send()).status, 200);
    await onFile(path, async database => {
      await assertOneOutcomeEach(database, journeys);
      const now = Date.now(), ownerUser = pairs[0].customer.id;
      mkdirSync(join(share, 'media'));
      const merchant = (await database.run(`INSERT INTO merchants (${merchantColumns.map(([name]) => name).join(',')}) VALUES (${merchantColumns.map(() => '?').join(',')})`, ...merchantColumns.map(([, value]) => value === 'owner' ? ownerUser : value))).lastInsertRowid;
      const parcel = journeys[0].acknowledged.find(write => write.step === 'deliver').orderId;
      await database.run(`INSERT INTO order_disputes (order_id, customer_id, reason, created_at)
        VALUES (?, ?, 'Synthetic dispute', ?)`, parcel, ownerUser, now);
      await database.run(`INSERT INTO safety_incidents (order_id, reporter_id, reporter_role, kind, note, status, created_at)
        VALUES (?, ?, 'customer', 'other', 'Synthetic safety drill', 'open', ?)`, parcel, ownerUser, now);
      await database.run(`INSERT INTO security_events (actor_id, order_id, action, created_at)
        VALUES (?, ?, 'DRILL_DISPUTE', ?)`, admin.id, parcel, now);
      const hasOutbox = await database.one("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'push_outbox'");
      if (hasOutbox) {
        await database.run(`INSERT INTO push_outbox (dedup_key, order_id, assignment_epoch, user_id, transport, destination, kind, occurred_at, expires_at, status)
          VALUES (?, ?, 0, ?, 'native', 'drill-outbox-destination', 'attention', ?, ?, 'pending')`,
          `drill-outbox-${parcel}`, parcel, ownerUser, now, now + 600_000);
      }
      await database.run(`INSERT INTO quotes (id, customer_id, service, pickup_city, dropoff_city, pickup_note, dropoff_note,
        contact, detail, option, loading_help, shared, price_minor, tariff_snapshot, tariff_basis_points, tariff_version,
        eta_min_seconds, eta_max_seconds, feasibility, reasons, disclosures, lines, itinerary_hash, expires_at, created_at,
        consumed_at, consumed_order_id)
        SELECT 'drill-parcel', customer_id, service, pickup_city, dropoff_city, pickup_note, dropoff_note, contact, detail,
          option, loading_help, shared, CAST(price * 100 AS INTEGER), '{}', '{}', 'drill', 60, 120, 'feasible',
          '[]', '[]', '[]', 'drill', created_at + 60000, created_at, created_at, id FROM orders WHERE id = ?`, parcel);
      const shop = (await database.run(`INSERT INTO orders (customer_id, driver_id, service, shared, pickup_city,
        dropoff_city, pickup_note, dropoff_note, contact, detail, option, loading_help, price, status, created_at, updated_at, completed_at)
        VALUES (?, ?, 'shop', 0, 'tulkarm', 'tulkarm', 'Synthetic shop', 'Synthetic end', ?, 'Synthetic order', 'shop', 0,
          7, 'completed', ?, ?, ?)`, pairs[1].customer.id, pairs[1].captain.id, pairs[1].customer.phone, now, now, now)).lastInsertRowid;
      await database.run(`INSERT INTO shop_orders (order_id, merchant_id, merchant_state, accept_deadline, handed_over_at,
        goods_estimate_agorot, goods_cap_agorot, goods_agorot, delivery_fee_agorot, service_fee_agorot, agree_limit, pickup_code)
        VALUES (?, ?, 'handed_over', ?, ?, 1200, 1200, 1200, 700, 0, 0, '1234')`, shop, merchant, now, now);
      await database.run(`INSERT INTO shop_ledger (book, merchant_id, order_id, kind, amount_agorot, note, actor_id, business_ref, created_at)
        VALUES ('merchant', ?, ?, 'goods', 1200, 'Synthetic goods', ?, ?, ?)`, merchant, shop, admin.id, `shop-goods-${shop}`, now);
      for (let i = 0; i < 2; i++) {
        const bytes = randomBytes(40_000), name = createHash('sha256').update(bytes).digest('hex');
        writeFileSync(join(share, 'media', `${name}.jpg`), bytes);
        await database.run('INSERT INTO merchant_media (merchant_id, sha256, extension, byte_length, created_at) VALUES (?, ?, ?, ?, ?)', merchant, name, 'jpg', bytes.length, now);
      }
    });
  } finally {
    await owner.stopApi(api);
  }
}

function buildDrillImage() {
  const imageProvenance = createHash('sha256').update(dockerfile).digest('hex');
  const idFile = join(work, 'build.iid');
  // Always resolve this exact Dockerfile through the local builder. Never trust an existing mutable tag.
  verifyDaemon();
  run('docker', ['build', '--builder', 'default', '--network', 'host', '--iidfile', idFile,
    '--label', `wind.drill.image=${imageProvenance}`, '-q', '-'], { input: dockerfile, timeout: 900_000 }); // a cold package install is slow
  const image = readFileSync(idFile, 'utf8').trim();
  assert.match(image, /^sha256:[0-9a-f]{64}$/);
  const imageIdentity = docker('image', 'inspect', '--format', '{{.Id}} {{index .Config.Labels "wind.drill.image"}}', image).split(/\s+/);
  assert.equal(imageIdentity[0], image, 'image ID differs from the build result');
  assert.equal(imageIdentity[1], imageProvenance, 'image does not match this exact Dockerfile');
  console.log(`fixture host ${fixtureHostId}; Docker daemon ${process.env.WIND_DRILL_DOCKER_ID}; base ${baseDigest}; image ${image}`);
  return image;
}

function stageDrillShare() {
  for (const name of ['old', 'new']) {
    const target = join(share, `${name}.tar.gz`);
    copyFileSync(packages[name], target);
    assert.equal(digest(target), digests[name], `${name} package changed while copying`);
  }
  for (const name of ['install-release.sh', 'provision.sh', 'Caddyfile']) copyFileSync(join(infra, name), join(share, name));
  writeFileSync(join(share, 'report.cjs'), report);
  // A private authority for the stand-in, so backup.sh's own https checks stay on.
  const ssl = (...args) => run('openssl', args, { cwd: work });
  ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Wind drill authority', '-keyout', 'ca.key', '-out', 'ca.pem');
  ssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${account}.blob.core.windows.net`, '-keyout', 'blob.key', '-out', 'blob.csr');
  writeFileSync(join(work, 'san'), `subjectAltName=DNS:${account}.blob.core.windows.net`);
  ssl('x509', '-req', '-in', 'blob.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'san', '-out', 'blob.pem');
  copyFileSync(join(work, 'ca.pem'), join(share, 'drill-ca.crt'));
  writeFileSync(join(work, 'azure.mjs'), `
    import http from 'node:http'; import https from 'node:https'; import { existsSync, readFileSync, writeFileSync } from 'node:fs';
    http.createServer((req, res) => { const ok = req.headers.metadata === 'true' && req.url.startsWith('/metadata/identity/oauth2/token'); res.writeHead(ok ? 200 : 400).end(JSON.stringify({ access_token: 'drill' })); }).listen(80);
    https.createServer({ key: readFileSync('/work/blob.key'), cert: readFileSync('/work/blob.pem') }, async (req, res) => {
      const parts = []; for await (const part of req) parts.push(part);
      const name = /^\\/wind-backups\\/(wind-[A-Za-z0-9-]+[.](?:db|tar))$/.exec(req.url)?.[1], bytes = Buffer.concat(parts);
      if (existsSync('/work/refuse') || req.method !== 'PUT' || !name || req.headers.authorization !== 'Bearer drill' || existsSync('/work/blobs/' + name) || bytes.length !== Number(req.headers['content-length'])) return res.writeHead(409).end();
      writeFileSync('/work/blobs/' + name, bytes); res.writeHead(201).end(); }).listen(443);`);
}

async function setupDrillContainers(imageId) {
  // Private internal Docker network (never 169.254.169.0/24 on the host bridge). Redirect 169.254.169.254 only inside `host`.
  networkRecord = owner.createNetwork(networkName, ['--internal']);
  azureContainer = owner.createContainer(azureName, ['--network', networkRecord.id, '-v', `${work}:/work`, '-v', `${nodeBin}:/usr/local/bin/node:ro`, imageId, 'node', '/work/azure.mjs']);
  const azureIp = docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', azureContainer.id);
  assert.ok(isPrivateIpv4(azureIp), `expected a private RFC1918 subnet for ${networkName}, got ${azureIp}`);
  assert.equal(docker('inspect', '-f', '{{.State.Running}}', azureContainer.id), 'true', 'azure stand-in failed to start');
  writeFileSync(join(share, 'wind-drill-imds.sh'), `#!/bin/bash
set -euo pipefail
target=${azureIp}
dev=$(ip -o route get "$target" | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}')
[ -n "$dev" ] || { echo "no route to $target" >&2; exit 1; }
ip route replace 169.254.169.254/32 dev "$dev"
ipt=iptables
iptables -t nat -L OUTPUT >/dev/null 2>&1 || ipt=iptables-legacy
"$ipt" -t nat -C OUTPUT -d 169.254.169.254/32 -p tcp --dport 80 -j DNAT --to-destination "$target:80" 2>/dev/null || \\
  "$ipt" -t nat -A OUTPUT -d 169.254.169.254/32 -p tcp --dport 80 -j DNAT --to-destination "$target:80"
`);
  writeFileSync(join(share, 'wind-drill-imds.service'), `[Unit]
Description=Wind drill IMDS redirect (container-only)
After=network.target
Before=wind-backup.service wind-backup.timer

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/wind-drill-imds.sh

[Install]
WantedBy=multi-user.target
`);
  hostContainer = owner.createContainer(hostName, [
    '--privileged', '--cgroupns=private', '--network', networkRecord.id,
    '--add-host', `${account}.blob.core.windows.net:${azureIp}`,
    '--tmpfs', '/run', '-v', `${share}:/share`, '-v', `${nodeBin}:/usr/local/lib/wind-drill-node:ro`, imageId,
  ]);
  await wait('systemd', () => ['running', 'degraded'].includes(attempt('systemctl is-system-running').out.trim()));
  on(`cp /share/drill-ca.crt /usr/local/share/ca-certificates/ && update-ca-certificates >/dev/null 2>&1
    install -m 755 -o root -g root /share/wind-drill-imds.sh /usr/local/sbin/wind-drill-imds.sh
    install -m 644 -o root -g root /share/wind-drill-imds.service /etc/systemd/system/wind-drill-imds.service
    systemctl daemon-reload && systemctl enable --now wind-drill-imds.service
    curl -fsS -m 5 -H 'Metadata: true' 'http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=https://storage.azure.com/' | grep -q '"access_token":"drill"'
    truncate -s 700M /disk.img && mkfs.ext4 -q -m 0 /disk.img && mkdir -p /data && printf '/disk.img /data ext4 loop 0 0\\n' >> /etc/fstab && mount /data && rmdir /data/lost+found
    install -D -m 755 -o root -g root /usr/local/lib/wind-drill-node /opt/node/bin/node && /opt/node/bin/node -v
    sed -E 's/^( *)(apt-get (update|install).*)$/\\1true/; s/^install_node$/true/' /share/provision.sh > /share/provision-offline.sh
    printf '#!/bin/sh\\nexit 1\\n' > /usr/local/bin/docker && chmod +x /usr/local/bin/docker
    bash /share/provision-offline.sh wind-drill.example.com ${account}`);
  await history();
  on(`install -o wind -g wind -m 600 /share/wind.db /data/wind.db && cp -r /share/media /data/media && chown -R wind:wind /data/media`);
}

async function verifyInitialInstall() {
  const first = install('old');
  assert.equal(first.code, 0, redactSensitiveText(first.out).slice(-3000));
  await wait('the older release', open);
  const start = live();
  assert.ok(start.data.money.handedOver > 0 && start.data.rows.orders >= 14, JSON.stringify(start.data));
  for (const table of comparedTables) {
    assert.ok(start.data.rows[table] > 0, `Empty comparison fixture for ${table}`);
    console.log(`${table}: ${start.data.rows[table]} rows, common baseline columns [${columns[table].join(', ')}]`);
  }
  pass(`installed the older release on ${start.data.rows.orders} orders, ${start.data.rows.cash_entries} cash entries and 2 photos (full SHA-256 digests over ${start.data.tables.length} SQLite tables: ${start.data.tables.join(', ')}): ${JSON.stringify(start.data.money)}`);
  return start;
}

function runBackupPhase(start) {
  const backupStart = process.hrtime.bigint();
  const saved = backup();
  assert.equal(saved.code, 0, redactSensitiveText(on('journalctl -u wind-backup -n 30 --no-pager')));
  timings.backupMs = measureMs(backupStart);
  assertNoBackupTempFiles();
  assertUnitLogsRedacted('wind-backup');
  const [database] = uploaded('wind-2'), [photos] = uploaded('wind-media-');
  assert.ok(database && photos, 'the backup did not reach the off-host store');
  assert.equal(digest(join(blobs, database)), on('sha256sum /data/backups/wind-$(date +%F).db').split(' ')[0], 'the uploaded database differs from the checked snapshot');
  copyFileSync(join(blobs, database), join(share, 'good.db'));
  on('install -d -m 755 /srv/restore && install -m 644 /share/good.db /srv/restore/good.db');
  assert.deepEqual(read('/srv/restore/good.db'), start.data);
  assertBackupOutboxCaptured();
  const names = run('tar', ['-tf', join(blobs, photos)]).trim().split('\n').sort();
  assert.deepEqual(names, readdirSync(join(share, 'media')).sort());
  for (const name of names) assert.equal(createHash('sha256').update(run('tar', ['-xOf', join(blobs, photos), name], { encoding: 'buffer' })).digest('hex'), name.slice(0, 64));
  pass('backup reached the off-host store with identical full SHA-256 table digests, rows and money; both photos match their names');
}

const assertUntouched = (what, before) => {
  assert.deepEqual(live(), before, `${what} changed the working copy`);
  assert.ok(open(), `${what} left the service closed`);
};

async function runRefusalChecks() {
  const before = live();
  let answer = install('new', '0'.repeat(64));
  assert.notEqual(answer.code, 0); assertUntouched('a wrong digest', before);
  on(`head -c 100000 /srv/restore/good.db > /srv/restore/short.db; printf 'not a database' > /srv/restore/text.db; chmod 644 /srv/restore/*.db`);
  for (const file of ['short.db', 'text.db', 'absent.db']) { answer = attempt(`bash /opt/windapi/restore.sh /srv/restore/${file} --open`); assert.notEqual(answer.code, 0, redactSensitiveText(`${file}: ${answer.out}`)); assertUntouched(file, before); }
  on(`/opt/node/bin/node --disable-warning=ExperimentalWarning -e "
    const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'); const db = new DatabaseSync('/srv/restore/good.db', { readOnly: true });
    const page = db.prepare(\\"SELECT rootpage FROM sqlite_schema WHERE name = 'cash_entries'\\").get().rootpage, size = db.prepare('PRAGMA page_size').get().page_size; db.close();
    fs.copyFileSync('/srv/restore/good.db', '/srv/restore/flipped.db'); const fd = fs.openSync('/srv/restore/flipped.db', 'r+'); fs.writeSync(fd, Buffer.alloc(64, 7), 0, 64, (page - 1) * size); fs.closeSync(fd);"`);
  answer = attempt('bash /opt/windapi/restore.sh /srv/restore/flipped.db --open');
  assert.notEqual(answer.code, 0, redactSensitiveText(answer.out)); assertUntouched('a damaged backup', before);
  pass('a wrong package digest and a truncated, foreign, missing or damaged backup are refused; release, process, database file and compared tables unchanged');

  writeFileSync(join(work, 'refuse'), '');
  const marker = on('stat -c %Y.%i /data/backups/last-ok');
  await new Promise(done => setTimeout(done, 1_100));
  assert.notEqual(backup().code, 0); assert.equal(on('stat -c %Y.%i /data/backups/last-ok'), marker, 'a failed upload counted as a backup');
  rmSync(join(work, 'refuse'));
  const good = on('sha256sum /data/backups/wind-$(date +%F).db');
  on('fallocate -l $(( $(df --output=avail -B1 /data | tail -1) - 8192 )) /data/ballast');
  assert.notEqual(backup().code, 0, 'a backup claimed to fit on a full disk');
  assert.equal(on('sha256sum /data/backups/wind-$(date +%F).db'), good, "the day's good copy was replaced");
  assert.equal(on('stat -c %Y.%i /data/backups/last-ok'), marker);
  assertUntouched('a backup on a full disk', before);
  answer = attempt('bash /opt/windapi/restore.sh /srv/restore/good.db --open'); assert.notEqual(answer.code, 0); assertUntouched('a restore on a full disk', before);
  answer = install('new'); assert.notEqual(answer.code, 0, redactSensitiveText(answer.out));
  await wait('the older release after a refused install', open);
  assert.equal(on('readlink /opt/windapi'), before.release); assert.equal(on('stat -c %i /data/wind.db'), before.inode); assert.deepEqual(read(), before.data);
  on('rm /data/ballast');
  assert.equal(backup().code, 0);
  pass('no room on the disk: backup, restore and install each stop, the last good backup and the working copy stay, and a backup succeeds once there is room');
}

async function runRestoreUpgradeRollbackPhase(start) {
  on(`systemctl stop wind-api && sudo -u wind /opt/node/bin/node --disable-warning=ExperimentalWarning -e "
    const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync('/data/wind.db');
    db.exec('PRAGMA foreign_keys = OFF; DELETE FROM order_actions; UPDATE orders SET price = price + 1');" && systemctl start wind-api`);
  await wait('the API on the spoiled data', open);
  assert.notDeepEqual(live().data.money, start.data.money);
  const restoreStart = process.hrtime.bigint();
  let answer = attempt(`printf '%s\\n' '{"schemaVersion":2,"userId":999999,"createdAt":1,"reason":"self","deletedAt":1}' | sudo -u wind tee /data/deletions.jsonl >/dev/null; bash /opt/windapi/restore.sh /srv/restore/good.db --open`);
  assert.equal(answer.code, 0, redactSensitiveText(answer.out));
  await wait('the restored service', open);
  timings.restoreMs = measureMs(restoreStart);
  assert.deepEqual(read(), start.data, 'the restored data differs from the backup');
  assertClearedTables(['sessions', 'push_subscriptions', 'native_push_tokens', 'push_outbox', 'email_codes']);
  assertNoMarkers('restore');
  assertUnitLogsRedacted('wind-api');
  pass('restore brought back every compared SQLite table and agora of the backup after the live data was spoiled, cleared sessions/push/outbox, kept safety_incidents and reopened');

  const older = on('readlink /opt/windapi');
  const upgradeStart = process.hrtime.bigint();
  answer = install('new'); assert.equal(answer.code, 0, redactSensitiveText(answer.out).slice(-3000)); await wait('the newer release', open);
  timings.upgradeMs = measureMs(upgradeStart);
  const newer = on('readlink /opt/windapi'); assert.notEqual(newer, older); assert.deepEqual(read(), start.data, 'the newer release changed the data');
  assert.equal(backup().code, 0, 'the newer release cannot back up');
  await new Promise(done => setTimeout(done, 1_100)); // releases are named by the second
  const rollbackStart = process.hrtime.bigint();
  answer = install('old'); assert.equal(answer.code, 0, redactSensitiveText(answer.out).slice(-3000)); await wait('the older release again', open);
  timings.rollbackMs = measureMs(rollbackStart);
  assert.deepEqual(read(), start.data, 'going back changed the data');
  assertNoMarkers('rollback');
  assert.equal(on(`cd ${older} && find . -type f | sort | xargs -d '\\n' sha256sum | sha256sum`), on("cd $(readlink /opt/windapi) && find . -type f | sort | xargs -d '\\n' sha256sum | sha256sum"), 'the older release is not the same build');
  pass('installed the newer build and went back to the older one: same full table digests and money each time, the older tree identical');
}

async function interruptInstall(stage, signal = 'TERM') {
  const unit = `drill-install-${owner.runId}-${stage}`, marker = `/share/${unit}.marker`;
  const hook = `${unit}.bash`;
  // A DEBUG trap in the unmodified installer pauses its own main PID at an exact command boundary.
  // It is not inherited by the candidate, subprocesses or the installer's recovery commands.
  writeFileSync(join(share, hook), `unset BASH_ENV
drill_stage() {
  case "\${PHASE:-}:$1" in
    'prepare:cd /') [[ '${stage}' == dry-run && -n "\${PID:-}" && -s "$DRY/wind.db" ]] && kill -0 "$PID" || return 0 ;;
    'frozen:drain_backup') [[ '${stage}' == freeze ]] && grep -q '^install [0-9]* freezing ' "$HOLD" || return 0 ;;
    'switched:sync') [[ '${stage}' == switch* && "$(readlink "$LIVE")" == "$REL" && -s "$CHECKPOINT" ]] || return 0 ;;
    *) return 0 ;;
  esac
  trap - DEBUG
  echo "${unit} $BASHPID"
  echo "${unit} $BASHPID" > '${marker}'
  kill -STOP "$BASHPID"
}
trap 'drill_stage "$BASH_COMMAND"' DEBUG
`);
  await new Promise(done => setTimeout(done, 1_100)); // distinct second-based release directory
  on(`rm -f ${marker} /share/int.log &&
    systemd-run -q --unit=${unit} bash -c 'exec env BASH_ENV=/share/${hook} bash /share/install-release.sh /share/new.tar.gz ${digests.new} > /share/int.log 2>&1'`);
  const pid = on(`for i in $(seq 1 6000); do
    if [ -s ${marker} ]; then
      pid=$(systemctl show -p MainPID --value ${unit})
      [[ "$pid" =~ ^[1-9][0-9]*$ ]] && grep -Fxq "${unit} $pid" ${marker} &&
        grep -Fxq "${unit} $pid" /share/int.log && grep -q '^State:.*T (stopped)' "/proc/$pid/status" || { sleep 0.01; continue; }
      kill -${signal} "$pid" || exit 1
      ${signal === 'TERM' ? 'kill -CONT "$pid" || exit 1' : ''}
      echo "$pid"; exit 0
    fi
    sleep 0.01
  done; cat /share/int.log; exit 1`);
  await wait('the interrupted installer to fail', () => attempt(`systemctl is-failed -q ${unit}`).code === 0, 120);
  const result = on(`systemctl show ${unit} -p ExecMainPID -p ExecMainCode -p ExecMainStatus -p Result`);
  const fields = Object.fromEntries(result.split('\n').map(line => line.split('=')));
  const safeResult = redactSensitiveText(result);
  assert.equal(fields.ExecMainPID, pid, safeResult);
  assert.equal(fields.ExecMainCode, signal === 'TERM' ? '1' : '2', safeResult);
  assert.equal(fields.ExecMainStatus, signal === 'TERM' ? '130' : '9', safeResult);
  assert.equal(fields.Result, signal === 'TERM' ? 'exit-code' : 'signal', safeResult);
  const log = on('cat /share/int.log');
  assertNoSensitiveLeaks(log, `${unit} installer log`);
  assert.ok(log.split('\n').includes(`${unit} ${pid}`) && !log.includes('committed release:'), redactSensitiveText(log));
  on(`cp /share/int.log /share/${unit}.log`);
  console.log(`${unit} installer ${pid} stopped at ${stage}, ${fields.Result} ${fields.ExecMainStatus}, log SHA-256 ${digest(join(share, unit + '.log'))}`);
}

async function runInterruptedInstallChecks(steady) {
  const intDryRunStart = process.hrtime.bigint();
  await interruptInstall('dry-run');
  assertUntouched('a stop during the dry run', steady);
  assertNoMarkers('interrupted dry-run');
  timings.interruptedDryRunMs = measureMs(intDryRunStart);
  const intFreezeStart = process.hrtime.bigint();
  await interruptInstall('freeze');
  await wait('the older release after a stop at the freeze', open);
  assert.equal(on('readlink /opt/windapi'), steady.release); assert.deepEqual(read(), steady.data);
  assertNoMarkers('interrupted freeze');
  timings.interruptedFreezeMs = measureMs(intFreezeStart);
  const intSwitchStart = process.hrtime.bigint();
  await interruptInstall('switch');
  await wait('the older release after a stop at the switch', open);
  assert.equal(on('readlink /opt/windapi'), steady.release); assert.deepEqual(read(), steady.data);
  assertNoMarkers('interrupted switch');
  timings.interruptedSwitchMs = measureMs(intSwitchStart);
  pass('an installer stopped in the dry run, at the freeze and at the switch puts the older release and its data back by itself');
}

async function runAbruptRestartCheck(steady) {
  await interruptInstall('switch-kill', 'KILL');
  const abruptStart = process.hrtime.bigint();
  owner.killContainer(hostContainer, { signal: 'KILL', expectSignalExit: true });
  owner.verifyContainer(hostContainer);
  docker('start', hostContainer.id);
  await wait('systemd after the abrupt restart', () => ['running', 'degraded'].includes(attempt('systemctl is-system-running').out.trim()));
  assert.notEqual(attempt('systemctl is-active -q caddy').code, 0, 'Caddy opened a half-finished install after the abrupt restart');
  const hold = on('cat /etc/wind-ingress-hold'), checkpoint = /checkpoint: (\S+)/.exec(hold)?.[1], previous = /previous release: (\S+)/.exec(hold)?.[1];
  assert.equal(previous, steady.release); assert.deepEqual(read(checkpoint), steady.data, 'the checkpoint named in the hold');
  // The runbook's recovery path (docs/operations/deploy.md, "Power loss during install"): previous release, its checkpoint, then
  // the hold. Killing the container rehearses an abrupt restart, not a physical power loss.
  on(`systemctl stop wind-api wind-backup.timer wind-backup.service; ln -sfn ${previous} /opt/windapi.next && mv -T /opt/windapi.next /opt/windapi; bash ${previous}/restore.sh ${checkpoint}`);
  assert.notEqual(attempt('systemctl is-active -q caddy').code, 0, 'restore without --open opened the service');
  assert.deepEqual(read(), steady.data);
  on('rm /etc/wind-ingress-hold && systemctl start wind-backup.timer caddy');
  await wait('the service after the runbook', open);
  timings.abruptRestartRecoveryMs = measureMs(abruptStart);
  assertNoMarkers('abrupt restart recovery');
  assertUnitLogsRedacted('wind-api');
  pass(`killed installer, then abrupt restart (SIGKILL verified): the host comes back closed, names the previous release and a good checkpoint, and the runbook restores both [run ${owner.runId}]`);
}

async function runHost() {
  work = owner.createWorkDir('wind-host-');
  share = join(work, 'share');
  blobs = join(work, 'blobs');
  mkdirSync(share); mkdirSync(blobs);
  const image = buildDrillImage();
  stageDrillShare();
  await setupDrillContainers(image);
  const start = await verifyInitialInstall();
  runBackupPhase(start);
  await runRefusalChecks();
  await runRestoreUpgradeRollbackPhase(start);
  const steady = live();
  await runInterruptedInstallChecks(steady);
  await runAbruptRestartCheck(steady);
  console.log(`DRILL_TIMING ${redactSensitiveText(JSON.stringify(timings))}`);
  console.log(`packages: old ${digests.old}, new ${digests.new}, image ${image}`);
}

let runError = null;
try {
  await owner.trackWork(runHost);
} catch (error) {
  runError = error;
  throw error;
} finally {
  try {
    const res = await owner.teardown({ keep, discoverDocker: true });
    if (res.kept) console.log(`kept: ${owner.containers.map(c => c.id).join(', ')} (network ${networkRecord?.id ?? 'none'}), ${work}`);
  } catch (teardownError) {
    if (!runError) throw teardownError;
    console.error(teardownError.message);
  } finally { removeSignals(); }
}
