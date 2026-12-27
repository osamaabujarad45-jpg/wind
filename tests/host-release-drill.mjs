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
//   sudo node --disable-warning=ExperimentalWarning tests/host-release-drill.mjs --old=<old.tar.gz> --new=<new.tar.gz> [--keep]
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApiProcess } from './support/api-process.mjs';
import { createDrillOwner } from './support/drill-owner.mjs';
import { assertOneOutcomeEach, journey, onFile, seedPeople } from './support/durable-journey.mjs';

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

const hasTool = name => spawnSync('sh', ['-c', 'command -v "$1" >/dev/null 2>&1', '_', name], { stdio: 'ignore' }).status === 0;
const missingTools = ['docker', 'openssl', 'tar', 'ldd'].filter(name => !hasTool(name));
assert.equal(missingTools.length, 0, `Missing required tools on PATH: ${missingTools.join(', ')}`);

// Never mount a parent directory such as /usr when running with /usr/bin/node: copy only the node binary itself, and refuse a
// binary that depends on host shared libraries absent from the base Ubuntu 24.04 image.
const nodeBin = realpathSync(process.execPath);
const baseLibs = /^(?:linux-vdso|ld-linux[^.\s]*|libc|libm|libdl|libpthread|librt|libstdc\+\+|libgcc_s)\.so(?:\.|$)/;
function assertSelfContainedNode(binary) {
  const probe = spawnSync('ldd', [binary], { encoding: 'utf8' });
  const output = `${probe.stdout ?? ''}\n${probe.stderr ?? ''}`;
  if (/not a dynamic executable|statically linked/i.test(output)) return;
  assert.equal(probe.status, 0, `Could not inspect shared libraries of ${binary}: ${output.trim()}`);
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

const owner = createDrillOwner({ kind: 'host-release' });
const removeSignals = owner.installSignalHandlers({ discoverDocker: true });
const hostName = owner.runId, azureName = `${owner.runId}-azure`, networkName = `${owner.runId}-net`;
const dockerfile = `FROM ubuntu:24.04
RUN apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends systemd systemd-sysv dbus sudo curl ca-certificates iproute2 iptables psmisc gnupg xz-utils unattended-upgrades apt-transport-https debian-keyring debian-archive-keyring caddy openssl
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
`;
const image = `wind-host-drill:${createHash('sha256').update(dockerfile).digest('hex').slice(0, 12)}`;
const account = 'windhostdrill', infra = fileURLToPath(new URL('../infra/vm-israel/', import.meta.url));
const run = (command, args, options = {}) => execFileSync(command, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64e6, ...options });
const docker = (...args) => run('docker', args).trim();
const pass = text => console.log(`PASS ${text}`);
const isPrivateIpv4 = ip => {
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts.every(n => Number.isInteger(n) && n >= 0 && n <= 255)
    && (parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168));
};

let work, share, blobs, hostContainer, azureContainer, networkRecord;
/** Runs a script on the host as root; answers { code, out } and never throws. */
const attempt = script => {
  owner.verifyContainer(hostContainer);
  const r = spawnSync('docker', ['exec', '-i', hostContainer.id, 'bash', '-c', script], { encoding: 'utf8', timeout: 240_000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const on = script => { const { code, out } = attempt(script); assert.equal(code, 0, `${script.slice(0, 200)}\n${out.slice(-3000)}`); return out.trim(); };
const wait = async (what, check, seconds = 60) => { for (let i = 0; i < seconds * 4; i++) { if (check()) return; await new Promise(done => setTimeout(done, 250)); } throw new Error(`timed out: ${what}\n${attempt('systemctl --no-pager status wind-api caddy wind-drill-imds; cat /etc/wind-ingress-hold; journalctl -u wind-api -n 30 --no-pager').out}`); };

// Full 64-hex SHA-256 digests of every core SQLite business and money table present in both releases (common columns in order).
// PostgreSQL double-entry ledger_* tables do not exist in SQLite and are verified in tests/postgres-cut-drill.mjs.
const comparedTables = [
  'users', 'orders', 'order_commands', 'order_actions', 'order_disputes',
  'cash_entries', 'quotes', 'merchants', 'merchant_media', 'shop_orders', 'shop_ledger', 'security_events',
];
const report = `
const { DatabaseSync } = require('node:sqlite'), { createHash } = require('node:crypto');
const db = new DatabaseSync(process.env.DB, { readOnly: true });
const existing = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(r => r.name));
const tables = ${JSON.stringify(comparedTables)}.filter(name => existing.has(name));
const out = { integrity: db.prepare('PRAGMA integrity_check').get().integrity_check, foreignKeys: db.prepare('PRAGMA foreign_key_check').all().length, tables, rows: {}, digest: {} };
for (const table of tables) {
  const rows = db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all();
  out.rows[table] = rows.length;
  const known = JSON.parse(process.env.COLUMNS || '{}')[table];
  (out.columns ??= {})[table] = rows.length ? Object.keys(rows[0]).sort() : [];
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

const merchantColumns = Object.entries({ owner_user_id: 'owner', name: 'Synthetic shop', category: 'grocery', city: 'tulkarm', lat: 32.3, lng: 35, status: 'active', min_order_agorot: 0, delivery_fee_agorot: 700,
  service_fee_agorot: 0, commission_bps: 1000, prep_minutes: 20, licence_no: 'DRILL', licence_expires_at: 4e12, created_at: 1, updated_at: 1 });
/** A lived-in database: two finished and paid parcels for each of seven captains, a third at a different step for each, and a shop with two photos. */
async function history() {
  const path = join(share, 'wind.db');
  const api = owner.trackApi(await startApiProcess({ DB_PATH: path }));
  try {
    const { admin, pairs } = await onFile(path, database => seedPeople(database, 7));
    const journeys = pairs.map(pair => journey({ base: () => api.base, admin, ...pair }));
    for (const [i, one] of journeys.entries()) for (let n = 0; n < 14 + i; n++) assert.equal((await one.send()).status, 200);
    await onFile(path, async database => {
      await assertOneOutcomeEach(database, journeys);
      const now = Date.now(), ownerUser = pairs[0].customer.id;
      mkdirSync(join(share, 'media'));
      const merchant = (await database.run(`INSERT INTO merchants (${merchantColumns.map(([name]) => name).join(',')}) VALUES (${merchantColumns.map(() => '?').join(',')})`, ...merchantColumns.map(([, value]) => value === 'owner' ? ownerUser : value))).lastInsertRowid;
      for (let i = 0; i < 2; i++) {
        const bytes = randomBytes(40_000), name = createHash('sha256').update(bytes).digest('hex');
        writeFileSync(join(share, 'media', `${name}.jpg`), bytes);
        await database.run('INSERT INTO merchant_media (merchant_id, sha256, extension, byte_length, created_at) VALUES (?, ?, ?, ?, ?)', merchant, name, 'jpg', bytes.length, now);
      }
    });
  } finally {
    try { await api.stop(); } finally { owner.untrackApi(api); }
  }
}

let runError = null;
try {
  work = owner.createWorkDir('wind-host-');
  share = join(work, 'share');
  blobs = join(work, 'blobs');
  mkdirSync(share); mkdirSync(blobs);
  // --- the host ---
  writeFileSync(join(work, 'Dockerfile'), dockerfile);
  if (!docker('images', '-q', image)) run('docker', ['build', '--network', 'host', ...['HTTP_PROXY', 'HTTPS_PROXY'].flatMap(name => process.env[name] ? ['--build-arg', `${name}=${process.env[name]}`] : []), '-q', '-t', image, work]);
  for (const name of ['old', 'new']) copyFileSync(packages[name], join(share, `${name}.tar.gz`));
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
  // Private internal Docker network (never 169.254.169.0/24 on the host bridge). Redirect 169.254.169.254 only inside `host`.
  networkRecord = owner.createNetwork(networkName, ['--internal']);
  azureContainer = owner.createContainer(azureName, ['--network', networkRecord.id, '-v', `${work}:/work`, '-v', `${nodeBin}:/usr/local/bin/node:ro`, image, 'node', '/work/azure.mjs']);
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
    '--tmpfs', '/run', '-v', `${share}:/share`, '-v', `${nodeBin}:/usr/local/lib/wind-drill-node:ro`, image,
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

  const first = install('old');
  assert.equal(first.code, 0, first.out.slice(-3000));
  await wait('the older release', open);
  const start = live();
  assert.ok(start.data.money.handedOver > 0 && start.data.rows.orders >= 14, JSON.stringify(start.data));
  pass(`installed the older release on ${start.data.rows.orders} orders, ${start.data.rows.cash_entries} cash entries and 2 photos (full SHA-256 digests over ${start.data.tables.length} SQLite tables: ${start.data.tables.join(', ')}): ${JSON.stringify(start.data.money)}`);

  // --- backup ---
  const saved = backup();
  assert.equal(saved.code, 0, on('journalctl -u wind-backup -n 30 --no-pager'));
  const [database] = uploaded('wind-2'), [photos] = uploaded('wind-media-');
  assert.ok(database && photos, 'the backup did not reach the off-host store');
  assert.equal(digest(join(blobs, database)), on('sha256sum /data/backups/wind-$(date +%F).db').split(' ')[0], 'the uploaded database differs from the checked snapshot');
  copyFileSync(join(blobs, database), join(share, 'good.db'));
  on('install -d -m 755 /srv/restore && install -m 644 /share/good.db /srv/restore/good.db');
  assert.deepEqual(read('/srv/restore/good.db'), start.data);
  const names = run('tar', ['-tf', join(blobs, photos)]).trim().split('\n').sort();
  assert.deepEqual(names, readdirSync(join(share, 'media')).sort());
  for (const name of names) assert.equal(createHash('sha256').update(run('tar', ['-xOf', join(blobs, photos), name], { encoding: 'buffer' })).digest('hex'), name.slice(0, 64));
  pass('backup reached the off-host store with identical full SHA-256 table digests, rows and money; both photos match their names');

  // --- refusals that must leave the working copy alone ---
  const untouched = (what, before) => { assert.deepEqual(live(), before, `${what} changed the working copy`); assert.ok(open(), `${what} left the service closed`); };
  const before = live();
  let answer = install('new', '0'.repeat(64));
  assert.notEqual(answer.code, 0); untouched('a wrong digest', before);
  on(`head -c 100000 /srv/restore/good.db > /srv/restore/short.db; printf 'not a database' > /srv/restore/text.db; chmod 644 /srv/restore/*.db`);
  for (const file of ['short.db', 'text.db', 'absent.db']) { answer = attempt(`bash /opt/windapi/restore.sh /srv/restore/${file} --open`); assert.notEqual(answer.code, 0, `${file}: ${answer.out}`); untouched(file, before); }
  on(`/opt/node/bin/node --disable-warning=ExperimentalWarning -e "
    const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'); const db = new DatabaseSync('/srv/restore/good.db', { readOnly: true });
    const page = db.prepare(\\"SELECT rootpage FROM sqlite_schema WHERE name = 'cash_entries'\\").get().rootpage, size = db.prepare('PRAGMA page_size').get().page_size; db.close();
    fs.copyFileSync('/srv/restore/good.db', '/srv/restore/flipped.db'); const fd = fs.openSync('/srv/restore/flipped.db', 'r+'); fs.writeSync(fd, Buffer.alloc(64, 7), 0, 64, (page - 1) * size); fs.closeSync(fd);"`);
  answer = attempt('bash /opt/windapi/restore.sh /srv/restore/flipped.db --open');
  assert.notEqual(answer.code, 0, answer.out); untouched('a damaged backup', before);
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
  untouched('a backup on a full disk', before);
  answer = attempt('bash /opt/windapi/restore.sh /srv/restore/good.db --open'); assert.notEqual(answer.code, 0); untouched('a restore on a full disk', before);
  answer = install('new'); assert.notEqual(answer.code, 0, answer.out);
  await wait('the older release after a refused install', open);
  assert.equal(on('readlink /opt/windapi'), before.release); assert.equal(on('stat -c %i /data/wind.db'), before.inode); assert.deepEqual(read(), before.data);
  on('rm /data/ballast');
  assert.equal(backup().code, 0);
  pass('no room on the disk: backup, restore and install each stop, the last good backup and the working copy stay, and a backup succeeds once there is room');

  // --- restore ---
  on(`systemctl stop wind-api && sudo -u wind /opt/node/bin/node --disable-warning=ExperimentalWarning -e "
    const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync('/data/wind.db');
    db.exec('PRAGMA foreign_keys = OFF; DELETE FROM order_actions; UPDATE orders SET price = price + 1');" && systemctl start wind-api`);
  await wait('the API on the spoiled data', open);
  assert.notDeepEqual(live().data.money, start.data.money);
  answer = attempt(`printf '%s\\n' '{"schemaVersion":2,"userId":999999,"createdAt":1,"reason":"self","deletedAt":1}' | sudo -u wind tee /data/deletions.jsonl >/dev/null; bash /opt/windapi/restore.sh /srv/restore/good.db --open`);
  assert.equal(answer.code, 0, answer.out);
  await wait('the restored service', open);
  assert.deepEqual(read(), start.data, 'the restored data differs from the backup');
  assert.equal(Number(on(`sudo -u wind /opt/node/bin/node --disable-warning=ExperimentalWarning -e "console.log(new (require('node:sqlite').DatabaseSync)('/data/wind.db', { readOnly: true }).prepare('SELECT COUNT(*) n FROM sessions').get().n)"`)), 0, 'sessions came back with the backup');
  pass('restore brought back every compared SQLite table and agora of the backup after the live data was spoiled, signed everyone out and reopened');

  // --- newer build and back ---
  const older = on('readlink /opt/windapi');
  answer = install('new'); assert.equal(answer.code, 0, answer.out.slice(-3000)); await wait('the newer release', open);
  const newer = on('readlink /opt/windapi'); assert.notEqual(newer, older); assert.deepEqual(read(), start.data, 'the newer release changed the data');
  assert.equal(backup().code, 0, 'the newer release cannot back up');
  await new Promise(done => setTimeout(done, 1_100)); // releases are named by the second
  answer = install('old'); assert.equal(answer.code, 0, answer.out.slice(-3000)); await wait('the older release again', open);
  assert.deepEqual(read(), start.data, 'going back changed the data');
  assert.equal(on(`cd ${older} && find . -type f | sort | xargs -d '\\n' sha256sum | sha256sum`), on("cd $(readlink /opt/windapi) && find . -type f | sort | xargs -d '\\n' sha256sum | sha256sum"), 'the older release is not the same build');
  pass('installed the newer build and went back to the older one: same full table digests and money each time, the older tree identical');

  // --- interrupted installs ---
  const steady = live();
  const interrupt = async (when, signal) => {
    on(`rm -f /share/int.log; systemd-run -q --unit=drill-install --collect bash -c 'exec bash /share/install-release.sh /share/new.tar.gz ${digests.new} > /share/int.log 2>&1'`);
    on(`for i in $(seq 1 6000); do if ${when}; then systemctl kill --kill-whom=main -s ${signal} drill-install; exit; fi; sleep 0.01; done; cat /share/int.log; exit 1`);
    await wait('the interrupted installer to end', () => attempt('systemctl is-active -q drill-install').code !== 0, 120);
  };
  await interrupt('[ -n "$(find /tmp -maxdepth 1 -type d -user wind)" ]', 'TERM');
  untouched('a stop during the dry run', steady);
  await interrupt('[ -e /etc/wind-ingress-hold ]', 'TERM');
  await wait('the older release after a stop at the freeze', open);
  assert.equal(on('readlink /opt/windapi'), steady.release); assert.deepEqual(read(), steady.data);
  await interrupt(`[ "$(readlink /opt/windapi)" != "${steady.release}" ]`, 'TERM');
  await wait('the older release after a stop at the switch', open);
  assert.equal(on('readlink /opt/windapi'), steady.release); assert.deepEqual(read(), steady.data);
  pass('an installer stopped in the dry run, at the freeze and at the switch puts the older release and its data back by itself');

  await interrupt(`[ "$(readlink /opt/windapi)" != "${steady.release}" ]`, 'KILL');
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
  pass(`killed installer, then abrupt restart (SIGKILL verified): the host comes back closed, names the previous release and a good checkpoint, and the runbook restores both [run ${owner.runId}]`);
  console.log(`packages: old ${digests.old}, new ${digests.new}, image ${image}`);
} catch (error) {
  runError = error;
  throw error;
} finally {
  removeSignals();
  try {
    const res = await owner.teardown({ keep, discoverDocker: true });
    if (res.kept) console.log(`kept: ${owner.containers.map(c => c.id).join(', ')} (network ${networkRecord?.id ?? 'none'}), ${work}`);
  } catch (teardownError) {
    if (!runError) throw teardownError;
    console.error(teardownError.message);
  }
}
