// A weak mobile network between a phone and the server, and the app's own client modules running as separate phones.
import { createServer, request } from 'node:http';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const page = '<!doctype html><html><body><h1>Bad gateway</h1></body></html>';

/**
 * Forwards to `target`. `net.fault` names what happens to each request; it answers undefined for a healthy one:
 *  drop-request   the connection dies before the server sees anything
 *  drop-reply     the server did the work, the answer never arrives
 *  cut-body       the headers and half of the answer arrive
 *  page-before    { status } an edge page instead of the server (a restart, a dead upstream)
 *  page-after     { status } the server did the work, the edge answers with a page
 *  slow           { up, down } milliseconds added in each direction
 */
export async function badNetwork(target) {
  const net = { fault: () => undefined, seen: [], reached: [], port: 0, origin: '', close: () => {} };
  const upstream = new URL(target);
  const server = createServer(async (req, res) => {
    const chunks = [];
    try { for await (const chunk of req) chunks.push(chunk); } catch { return; }
    const body = Buffer.concat(chunks);
    const line = `${req.method} ${req.url.replace(/[?].*/, '')}`;
    net.seen.push(line);
    const fault = net.fault(req, line);
    const kind = typeof fault === 'string' ? fault : fault?.kind;
    if (kind === 'drop-request') { req.socket.destroy(); return; }
    if (kind === 'page-before') { res.writeHead(fault.status, { 'Content-Type': 'text/html' }).end(fault.body ?? page); return; }
    if (kind === 'slow') await wait(fault.up ?? 0);
    net.reached.push(line);
    const forward = request({ host: upstream.hostname, port: upstream.port, path: req.url, method: req.method, agent: false,
      headers: { ...req.headers, host: upstream.host, connection: 'close', 'content-length': body.length } }, async reply => {
      const parts = [];
      try { for await (const part of reply) parts.push(part); } catch { req.socket.destroy(); return; }
      const answer = Buffer.concat(parts);
      if (kind === 'slow') await wait(fault.down ?? 0);
      if (kind === 'drop-reply') { req.socket.destroy(); return; }
      if (kind === 'page-after') { res.writeHead(fault.status, { 'Content-Type': 'text/html' }).end(page); return; }
      const headers = { ...reply.headers }; delete headers['transfer-encoding']; delete headers.connection;
      res.writeHead(reply.statusCode, { ...headers, 'content-length': answer.length });
      if (kind === 'cut-body') { res.write(answer.subarray(0, Math.floor(answer.length / 2)), () => setTimeout(() => req.socket.destroy(), 20)); return; }
      res.end(answer);
    });
    forward.on('error', () => req.socket.destroy());
    res.on('close', () => forward.destroy());
    forward.end(body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  net.port = server.address().port;
  net.origin = `http://127.0.0.1:${net.port}`;
  /** The next `times` requests that match get this fault; the rest are healthy. */
  net.next = (fault, match = () => true, times = 1) => {
    let left = times;
    net.fault = (req, line) => left > 0 && (typeof match === 'string' ? line.includes(match) : match(line)) ? (left--, fault) : undefined;
  };
  net.heal = () => { net.fault = () => undefined; };
  net.close = () => { server.closeAllConnections(); server.close(); };
  return net;
}

// The Android AES module in memory: enough for the real recovery-storage.ts to seal and open its records.
class SealedData {
  constructor(bytes) { this.bytes = bytes; }
  static fromCombined(bytes) { return new SealedData(Buffer.from(bytes)); }
  async combined() { return this.bytes.toString('base64'); }
}
const crypto = {
  randomUUID, CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, AESSealedData: SealedData,
  digestStringAsync: async (_algorithm, text) => createHash('sha256').update(text).digest('hex'),
  AESEncryptionKey: { import: async hex => Buffer.from(hex, 'hex') },
  aesEncryptAsync: async (plain, key) => {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([cipher.update(Buffer.from(plain, 'base64')), cipher.final()]);
    return new SealedData(Buffer.concat([iv, body, cipher.getAuthTag()]));
  },
  aesDecryptAsync: async (sealed, key) => {
    const decipher = createDecipheriv('aes-256-gcm', key, sealed.bytes.subarray(0, 12)); decipher.setAuthTag(sealed.bytes.subarray(-16));
    return Buffer.concat([decipher.update(sealed.bytes.subarray(12, -16)), decipher.final()]).toString('base64');
  },
};
const phones = globalThis.__phones = new Map();
const stubs = {
  react: `const app=globalThis.__phones.get(PHONE);
    export const useRef=value=>app.react.slots[app.react.cursor++]??=({current:value});
    export const useState=value=>{const s=app.react;const at=s.cursor++;const slot=s.slots[at]??=({value:typeof value==='function'?value():value});
      return [slot.value,next=>{slot.value=typeof next==='function'?next(slot.value):next;}];};
    export const useCallback=fn=>fn; export const useMemo=fn=>fn(); export const useEffect=fn=>{fn();};`,
  'react-native': `const s=globalThis.__phones.get(PHONE);export const Platform={OS:'android'};
    export const Linking={getInitialURL:async()=>null,addEventListener:()=>({remove(){}})};
    export const AppState={get currentState(){return s.appState;},addEventListener:(_e,fn)=>{s.listeners.add(fn);return {remove:()=>s.listeners.delete(fn)};}};`,
  'expo-constants': `export default {expoConfig:{}};`,
  'expo-router': `export const useFocusEffect=fn=>{globalThis.__phones.get(PHONE).react.focus=fn;};`,
  'expo-crypto': `const c=globalThis.__phones.crypto; export const {${Object.keys(crypto).join(',')}}=c;`,
};
phones.crypto = crypto;
const own = {
  '/src/storage.ts': `const s=globalThis.__phones.get(PHONE);let tail=Promise.resolve();
    export const storage={get:async key=>s.disk.get(key)??null,set:async(key,value)=>{value===null?s.disk.delete(key):s.disk.set(key,value);},
      exclusive:run=>{const next=tail.then(run);tail=next.catch(()=>{});return next;}};`,
  '/src/deadline-wake.ts': `export const deadlineWake={update:async()=>{},clear:async()=>{},pending:async()=>null,acknowledge:async()=>{},subscribe:()=>null};`,
};
registerHooks({
  resolve(specifier, context, next) {
    const phone = /[?]phone=(\w+)/.exec(context.parentURL ?? '')?.[1];
    if (!phone) return next(specifier, context);
    if (specifier in stubs) return { url: `phone-stub:${specifier}?phone=${phone}`, shortCircuit: true };
    if (!specifier.startsWith('.')) return next(specifier, context);
    const found = next(/[.]\w+$/.test(specifier) ? specifier : `${specifier}.ts`, context);
    return { ...found, url: `${found.url.replace(/[?].*/, '')}?phone=${phone}` };
  },
  load(url, context, next) {
    const phone = /[?]phone=(\w+)/.exec(url)?.[1], bare = url.replace(/[?].*/, '');
    if (!phone) return next(url, context);
    const source = bare.startsWith('phone-stub:') ? stubs[bare.slice(11)] : Object.entries(own).find(([path]) => bare.endsWith(path))?.[1];
    if (source) return { format: 'module', source: `const PHONE=${JSON.stringify(phone)};${source}`, shortCircuit: true };
    const file = next(url, context); // every module of this phone reads this phone's clock
    return { ...file, source: `const Date=globalThis.__phones.get(${JSON.stringify(phone)}).Date;${file.source}` };
  },
});

let count = 0;
/** One installed app: its own copy of the real client modules, its own disk and clock, signed in as `person` (from the production
 *  kit). Starting a second one on the same disk is the same phone after the app was killed. */
export async function phone(origin, person, { disk = new Map(), clockMs = 0 } = {}) {
  const name = `p${++count}`;
  class Clock extends Date { constructor(...at) { super(...(at.length ? at : [Clock.now()])); } static now() { return Date.now() + clockMs; } }
  const state = { disk, Date: Clock, appState: 'active', listeners: new Set(), react: { slots: [], cursor: 0, focus: null } };
  phones.set(name, state);
  process.env.EXPO_PUBLIC_API_URL = origin;
  const use = file => import(`${new URL(`../../src/${file}`, import.meta.url).href}?phone=${name}`);
  const client = await use('api-client.ts'), api = await use('api.ts');
  let signedOut = 0;
  if (person) {
    disk.set('token', person.token);
    client.configureApi(person.token, () => { signedOut++; });
    client.configureApiModeRevision(person.revision);
  }
  return { ...client, ...api, use, disk, state, person, get signedOut() { return signedOut; },
    foreground(active) { state.appState = active ? 'active' : 'background'; for (const listener of [...state.listeners]) listener(state.appState); },
    /** What the person is told about a write: the reply, or the error code the screen would translate. */
    say: async work => { try { return { reply: await work() }; } catch (error) { return { error: client.errorCode(error), status: error.status }; } } };
}
