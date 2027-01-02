// Wind Web Push (SPEC-web-push.md). The payload is { kind, order, url, lang }: no names, places or message text.
const words = {
  ar: { title: 'ويند', assigned: 'قبل كابتن طلبك', at_pickup: 'وصل الكابتن إلى نقطة الاستلام', in_transit: 'طلبك في الطريق',
    account_update: 'لديك تحديث في ويند.', profile_update: 'لديك تحديث. افتح ويند لاختيار ملفك.', captain_profile_update: 'لديك تحديث في ملف الكابتن.',
    shop_profile_update: 'لديك تحديث لمحلك.', captain_offline: 'توقّف استقبال الطلبات. لديك مشوار قريب.',
    captain_idle: 'توقّف استقبال الطلبات بعد 30 دقيقة خمول.', location_silent: 'افتح ويند لمشاركة موقعك',
    completed: 'تم التسليم', returned: 'اكتمل إرجاع الطلب', office: 'المرتجع في مكتب ويند. افتح الطلب للمهلة.', message: 'رسالة جديدة بخصوص الطلب', job: 'طلب جديد متاح لك',
    released: 'اعتذر الكابتن؛ نبحث عن كابتن آخر', unaccepted: 'لم يقبل كابتن طلبك بعد: افتح ويند', cancelled: 'أُلغي الطلب',
    offer: 'عرض كابتن سعراً لطلبك', offer_accepted: 'قُبل سعرك: توجّه إلى الاستلام',
    on_hold: 'تعذّر التسليم؛ سيتواصل الدعم', returning: 'يُعاد الطلب للمرسل؛ افتح لرمز الإرجاع', decided: 'حُسمت مشكلة التسليم. افتح الطلب.',
    approved: 'اعتُمد حسابك: يمكنك قبول الطلبات', support: 'حدّث الدعم طلبك', support_reply: 'رد دعم ويند على رسالتك', cash: 'تغيّر رصيد النقد: افتح الأرباح',
    attention: 'طلب يحتاج قرارك', safety: 'بلاغ أمان: افتح الطلب الآن', plan: 'تم الرد على طلب اشتراكك',
    destination_request: 'تغيير الوجهة؟ افتح الطلب للرد', destination_accepted: 'قُبل تغيير الوجهة', destination_declined: 'رُفض تغيير الوجهة',
    pickup_request: 'تغيير الاستلام؟ افتح الطلب للرد', pickup_accepted: 'قُبل تغيير الاستلام', pickup_declined: 'رُفض تغيير الاستلام',
    admin_assigned: 'أُسند إليك طلب: افتحه', admin_unassigned: 'نُقل أحد طلباتك لكابتن آخر: راجع طلباتك', dispatch_assigned: 'عُيّن كابتن لطلبك',
    merchant_order: 'طلب جديد لمحلك: افتحه واقبله', shop_consent: 'تغيير في طلب المحل: افتح للرد', shop_update: 'تحديث على طلب المحل' },
  en: { title: 'Wind', assigned: 'Captain accepted your order', at_pickup: 'Captain at pickup', in_transit: 'Order on the way',
    account_update: 'Wind update.', profile_update: 'Update. Open Wind to choose profile.', captain_profile_update: 'Captain profile update.',
    shop_profile_update: 'Shop update.', captain_offline: 'Offline: upcoming ride.',
    captain_idle: 'Offline after 30 min idle.', location_silent: 'Open Wind to share location',
    completed: 'Delivered', returned: 'Return complete', office: 'Return at Wind office. Open for deadline.', message: 'New message on order', job: 'New job available',
    released: 'Captain dropped out; finding another', unaccepted: 'No captain accepted yet; open Wind', cancelled: 'Order cancelled',
    offer: 'New captain offer', offer_accepted: 'Offer accepted: go to pickup',
    on_hold: 'Delivery issue: support will contact you', returning: 'Returning order: open for return code', decided: 'Support decided on delivery issue',
    approved: 'Approved: you can take jobs', support: 'Support updated your order', support_reply: 'Wind support replied', cash: 'Cash balance changed: open earnings',
    attention: 'Request needs your decision', safety: 'Safety report: open order now', plan: 'Plan request answered',
    destination_request: 'Change destination? Open to reply', destination_accepted: 'Destination change accepted', destination_declined: 'Destination change declined',
    pickup_request: 'Change pickup? Open to reply', pickup_accepted: 'Pickup change accepted', pickup_declined: 'Pickup change declined',
    admin_assigned: 'Dispatch assigned you a job', admin_unassigned: 'Job moved to another captain: check jobs', dispatch_assigned: 'Captain assigned to your order',
    merchant_order: 'New shop order: open to accept', shop_consent: 'Shop order change: open to reply', shop_update: 'Shop order updated' },
};
const code = id => `W-${String(id).padStart(5, '0')}`;
const PUSH_ROUTES = [
  /^\/$/,
  /^\/(?:support|account|orders)$/,
  /^\/profiles(?:\?notice=[A-Za-z0-9_-]{24})?$/,
  /^\/(?:order|receipt)\/[1-9]\d*$/,
  /^\/driver(?:\/(?:trips|earnings|account))?$/,
  /^\/merchant(?:\/order\/[1-9]\d*)?$/,
  /^\/admin(?:\/(?:orders|approvals|users|cash|subscriptions|merchants|support))?$/,
];
const NEUTRAL_KINDS = new Set(['job', 'account_update', 'profile_update', 'captain_profile_update', 'shop_profile_update']);
const isAllowedOriginInput = value => {
  if (typeof value !== 'string' || value !== value.trim()) return false;
  if (value.startsWith('/')) return !value.startsWith('//') && !value.includes('\\');
  return value === self.location.origin || value.startsWith(`${self.location.origin}/`);
};
const safePushPath = value => {
  if (!isAllowedOriginInput(value)) return '/';
  try {
    const parsed = new URL(value, self.location.origin);
    if (parsed.origin !== self.location.origin || parsed.hash) return '/';
    const raw = `${parsed.pathname}${parsed.search}`;
    const normalized = raw === '/admin/shop/attention' ? '/admin/orders' : raw;
    return PUSH_ROUTES.some(pattern => pattern.test(normalized)) ? normalized : '/';
  } catch { return '/'; }
};
const safePushUrl = value => new URL(safePushPath(value), self.location.origin).href;
const positiveOrderId = value => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0);
const hasWordKey = (dict, kind) => kind !== 'title' && Object.prototype.hasOwnProperty.call(dict, kind);
const resolvePushKind = data => {
  const rawKind = data.kind === 'return_complete' ? 'returned' : data.kind;
  return typeof rawKind === 'string' ? rawKind : '';
};
const resolvePushTag = (kind, known, orderId) => {
  if (kind === 'job') return 'jobs';
  if (orderId) return `order-${orderId}`;
  return known ? kind : 'account_update';
};
const notificationData = (data, kind, known) => {
  const recipient = positiveOrderId(data.recipient);
  const resolvedKind = known ? kind : 'account_update';
  return recipient ? { url: safePushUrl(data.url), kind: resolvedKind, recipient } : { url: safePushUrl(data.url), kind: resolvedKind };
};
function pushNotificationPayload(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const lang = data.lang === 'en' ? 'en' : 'ar';
  const t = words[lang];
  const kind = resolvePushKind(data);
  const known = hasWordKey(t, kind);
  const line = known ? t[kind] : t.account_update;
  const orderId = known && !NEUTRAL_KINDS.has(kind) ? positiveOrderId(data.order) : 0;
  return {
    title: t.title,
    options: {
      body: orderId ? `${line} · ${code(orderId)}` : line,
      lang, dir: lang === 'en' ? 'ltr' : 'rtl',
      icon: '/icons/icon-192.png?v=mark6', badge: '/icons/icon-192.png?v=mark6',
      tag: resolvePushTag(kind, known, orderId), renotify: true,
      data: notificationData(data, kind, known),
    },
  };
}
// Only the two public entry URLs get an offline document. Never persist a URL
// with query parameters (tokens, search terms), a data response or a redirect.
const STATIC_CACHE = 'wind-static-v4';
const SHELL_CACHE = 'wind-shell-v3';
const CACHE_ENABLED = !new URL(self.location.href).searchParams.has('off');
const immutable = /^\/(?:_expo\/static\/(?:js|css)\/[^?]+-[a-f0-9]{32}\.(?:js|css)|assets\/[^?]+\.[a-f0-9]{32}\.(?:woff2|png|jpg)|vendor\/(?:maplibre-[\d.]+|pmtiles-4\.5\.0)\/[\w.-]+\.(?:m?js|css)|tiles\/(?:style-(?:day|night)-[a-f0-9]+\.json|fonts\/[^?]+\.pbf|sprites\/ofm_f384(?:@2x)?\.(?:json|png)))$/;
const hasSetCookie = headers => {
  if (headers?.has?.('set-cookie')) return true;
  return headers?.get?.('set-cookie') != null;
};
const isPublic = response => {
  if (response.status !== 200) return false;
  if (response.type !== 'basic') return false;
  if (response.redirected) return false;
  if (hasSetCookie(response.headers)) return false;
  return !/\b(?:private|no-store)\b/i.test(response.headers?.get?.('cache-control') || '');
};
const isHtmlContentType = response => /^text\/html(?:\s*;|$)/i.test(response.headers?.get?.('content-type') || '');
const isPublicShellResponse = response => isPublic(response) && isHtmlContentType(response);
const TILE_CONTENT_TYPES = {
  '.json': ['application/json'],
  '.png': ['image/png'],
  '.webp': ['image/webp'],
  '.pbf': ['application/x-protobuf', 'application/octet-stream'],
  '.txt': ['text/plain'],
};
const mediaType = type => typeof type === 'string' ? type.split(';', 1)[0].trim().toLowerCase() : '';
const tileExtension = path => {
  const match = /(\.[a-z0-9]+)$/i.exec(path);
  return match ? match[1].toLowerCase() : '';
};
const isTileContentType = (type, path = '') => {
  const ext = tileExtension(path);
  return Object.prototype.hasOwnProperty.call(TILE_CONTENT_TYPES, ext)
    && TILE_CONTENT_TYPES[ext].includes(mediaType(type));
};
const isStaticContentType = type => /^(?:application\/javascript|text\/(?:javascript|css)|image\/|font\/)/i.test(type);
const isPublicAssetResponse = (response, path = '') => {
  if (!isPublic(response)) return false;
  const type = response.headers?.get?.('content-type') || '';
  return path.startsWith('/tiles/') ? isTileContentType(type, path) : isStaticContentType(type);
};
const isSafeAssetPath = path => {
  if (path.includes('..')) return false;
  if (/%2e/i.test(path)) return false;
  return immutable.test(path);
};
const resolveSafeAssetUrl = path => {
  try {
    const target = new URL(path, self.location.origin);
    if (target.origin !== self.location.origin) return null;
    if (target.search) return null;
    if (target.href.includes('?')) return null;
    return isSafeAssetPath(target.pathname) ? target : null;
  } catch { return null; }
};
async function readValidCached(cache, request, validate) {
  const cached = await cache?.match(request).catch(() => null);
  if (!cached) return null;
  if (validate(cached)) return cached;
  await cache?.delete?.(request).catch(() => {});
  return null;
}

function save(event, cache, request, response) {
  const write = cache.put(request, response.clone()).catch(() => {});
  event.waitUntil(write);
}

async function documentResponse(event, request) {
  // A slow successful deployment must always win. Only a network failure can
  // fall back to a stored shell. Never substitute an old page for an HTTP error.
  const cache = await caches.open(SHELL_CACHE).catch(() => null);
  let response;
  try {
    response = await fetch(request, { cache: 'no-cache' });
  } catch (error) {
    const cached = await readValidCached(cache, request, isPublicShellResponse);
    if (cached) return cached;
    throw error;
  }
  if (cache && isPublicShellResponse(response)) {
    save(event, cache, request, response);
  }
  return response;
}

async function assetResponse(event, request) {
  const path = new URL(request.url).pathname;
  const validate = res => isPublicAssetResponse(res, path);
  const cache = await caches.open(STATIC_CACHE).catch(() => null);
  const cached = await readValidCached(cache, request, validate);
  if (cached) return cached;
  const response = await fetch(request);
  if (cache && validate(response)) {
    save(event, cache, request, response);
  }
  return response;
}

// Scripts stored while a worker installs are compiled once, ahead of the next visit. The files come from
// the browser's own cache, because the page has just loaded them.
async function keepScripts(page, link) {
  const named = [...page.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi), ...link.matchAll(/<([^>]+)>; rel=preload/g)].map(match => match[1]);
  const cache = await caches.open(STATIC_CACHE);
  const targets = [...new Set(named)].map(resolveSafeAssetUrl).filter(target => target && !target.pathname.startsWith('/tiles/'));
  await Promise.all(targets.map(async target => {
    const request = new Request(target, { credentials: 'omit' });
    const validate = res => isPublicAssetResponse(res, target.pathname) && /javascript/i.test(res.headers?.get?.('content-type') || '');
    if (await readValidCached(cache, request, validate)) return;
    const response = await fetch(request);
    if (validate(response)) await cache.put(request, response);
  }));
}

// Seed public shells on the first visit, before this worker controls any page.
// Fetch without credentials so the cache can only contain the public entry.
self.addEventListener('install', event => {
  if (!CACHE_ENABLED) return;
  event.waitUntil(Promise.all(['/', '/welcome'].map(async path => {
    const request = new Request(new URL(path, self.location.origin), { credentials: 'omit', cache: 'no-cache' });
    const response = await fetch(request);
    if (isPublic(response) && isHtmlContentType(response)) {
      const cache = await caches.open(SHELL_CACHE);
      await cache.put(request, response.clone());
      await keepScripts(await response.text(), response.headers.get('link') || '');
    }
  })).catch(() => {}));
});

self.addEventListener('activate', event => {
  // Do not claim a page halfway through its first load. The next navigation
  // uses this worker and the browser's already populated immutable HTTP cache.
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key =>
    /^wind-(static|shell)-v\d+$/.test(key) && (!CACHE_ENABLED || (key !== STATIC_CACHE && key !== SHELL_CACHE))
  ).map(key => caches.delete(key)))).catch(() => {}));
});

const isCacheableMethod = request => {
  if (!CACHE_ENABLED || request.method !== 'GET') return false;
  return !request.headers?.has?.('authorization') && !request.headers?.has?.('range');
};
const isCacheableOrigin = url => {
  if (url.origin !== self.location.origin) return false;
  if (url.search || url.href.includes('?')) return false;
  return !/\.pmtiles$/i.test(url.pathname);
};
self.addEventListener('fetch', event => {
  const { request } = event;
  if (!isCacheableMethod(request)) return;
  const url = new URL(request.url);
  if (!isCacheableOrigin(url)) return;
  if (request.mode === 'navigate') {
    if (url.pathname === '/' || url.pathname === '/welcome') event.respondWith(documentResponse(event, request));
    return;
  }
  if (request.destination !== 'document' && isSafeAssetPath(url.pathname)) event.respondWith(assetResponse(event, request));
});

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* unreadable payload: show the generic line */ }
  const { title, options } = pushNotificationPayload(data);
  event.waitUntil(self.registration.showNotification(title, options));
});

const PUSH_CLICK_CACHE = 'wind-push-click-v1';
const PENDING_CLICK_KEY = '/__wind_pending_click__';
const PENDING_CLICK_TTL_MS = 60_000;
let pendingClick = null;
let clickQueue = Promise.resolve();
const runClickOp = fn => {
  const next = clickQueue.then(fn, fn);
  clickQueue = next.catch(() => {});
  return next;
};
const activeRecipients = new Map();
const consumedClicks = new Set();
const asObject = value => (value && typeof value === 'object' ? value : null);
const knownClientUser = open => (open.id && activeRecipients.has(open.id) ? activeRecipients.get(open.id) : null);
const canMessage = client => typeof client?.postMessage === 'function';
const clientStillMatches = (source, userId) => !source?.id || activeRecipients.get(source.id) === userId;
const clickKey = click => `${click.at}:${click.recipient}:${click.url}`;
function markConsumed(click) {
  const key = clickKey(click);
  if (consumedClicks.has(key)) return false;
  if (consumedClicks.size >= 32) consumedClicks.delete(consumedClicks.values().next().value);
  consumedClicks.add(key);
  return true;
}
const hasCacheStorage = () => typeof caches !== 'undefined' && typeof caches.open === 'function';
const pendingClickUrl = () => new URL(PENDING_CLICK_KEY, self.location.origin).href;
async function savePendingClick(entry) {
  pendingClick = entry;
  if (!hasCacheStorage() || typeof Response !== 'function') return;
  try {
    const cache = await caches.open(PUSH_CLICK_CACHE);
    await cache.put(pendingClickUrl(), new Response(JSON.stringify(entry), { headers: { 'content-type': 'application/json' } }));
  } catch { /* fallback to in-memory pendingClick */ }
}
async function clearPendingClick() {
  pendingClick = null;
  if (!hasCacheStorage()) return true;
  try {
    const cache = await caches.open(PUSH_CLICK_CACHE);
    await cache.delete(pendingClickUrl());
    return true;
  } catch { return false; }
}
async function loadPendingClick() {
  if (pendingClick) return pendingClick;
  if (!hasCacheStorage()) return null;
  try {
    const cache = await caches.open(PUSH_CLICK_CACHE);
    const res = await cache.match(pendingClickUrl());
    return res ? asObject(await res.json()) : null;
  } catch { return null; }
}
const canDeliverClick = (click, source, userId) => userId === click.recipient && clientStillMatches(source, userId) && canMessage(source);
async function deliverPendingClick(source, userId) {
  const click = await loadPendingClick();
  if (!click) return;
  if (Date.now() - click.at > PENDING_CLICK_TTL_MS) { await clearPendingClick(); return; }
  if (userId === null) return;
  const cleared = await clearPendingClick();
  if (!markConsumed(click) || !cleared) return;
  if (canDeliverClick(click, source, userId)) {
    source.postMessage({ type: 'wind:push-click', url: click.url, recipient: click.recipient, kind: click.kind });
  }
}
const isPublicShellKey = keyUrl => {
  try {
    const parsed = new URL(keyUrl);
    return parsed.origin === self.location.origin && !parsed.search && !parsed.href.includes('?')
      && (parsed.pathname === '/' || parsed.pathname === '/welcome');
  } catch { return false; }
};
async function pruneShellEntry(cache, req) {
  if (!isPublicShellKey(req.url)) {
    await cache.delete(req);
    return;
  }
  const matched = await cache.match(req).catch(() => null);
  if (matched && !isPublicShellResponse(matched)) await cache.delete(req);
}
async function clearPrivateNavigationCache(signedOutFromUser) {
  if (!hasCacheStorage()) return;
  try {
    if (signedOutFromUser && typeof caches.delete === 'function') {
      await caches.delete(SHELL_CACHE);
      return;
    }
    const cache = await caches.open(SHELL_CACHE);
    if (typeof cache.keys !== 'function' || typeof cache.delete !== 'function') return;
    const requests = await cache.keys();
    await Promise.all(requests.map(req => pruneShellEntry(cache, req)));
  } catch { /* cache cleanup is best-effort */ }
}
const updateActiveRecipient = (sourceId, userId) => {
  if (!sourceId) return false;
  const previousUser = activeRecipients.get(sourceId);
  activeRecipients.set(sourceId, userId ?? 0);
  return userId === null && typeof previousUser === 'number' && previousUser > 0;
};
const waitForSessionWork = (event, work) => {
  if (typeof event.waitUntil === 'function') event.waitUntil(work);
};
function recordSessionMessage(event) {
  const data = asObject(event.data);
  if (!data || data.type !== 'wind:session') return;
  const userId = positiveOrderId(data.userId) || null;
  const sourceId = event.source ? event.source.id : '';
  const signedOutFromUser = updateActiveRecipient(sourceId, userId);
  const cleanup = userId === null ? clearPrivateNavigationCache(signedOutFromUser) : Promise.resolve();
  waitForSessionWork(event, Promise.all([runClickOp(() => deliverPendingClick(event.source, userId)), cleanup]));
}
function focusAndDeliver(open, payload) {
  if (typeof open.postMessage === 'function') {
    return open.focus().then(client => { (client || open).postMessage({ type: 'wind:push-click', ...payload }); }).catch(() => undefined);
  }
  const rootUrl = new URL('/', self.location.origin).href;
  return open.focus().then(client => (client || open).navigate(rootUrl)).catch(() => undefined);
}
function routeBoundClient(open, payload) {
  const knownUser = knownClientUser(open);
  if (knownUser !== null && knownUser !== payload.recipient) return open.focus().catch(() => undefined);
  return focusAndDeliver(open, payload);
}
function routeClickedNotification(list, payload) {
  const open = list.find(c => new URL(c.url).origin === self.location.origin);
  if (!open) {
    if (!payload.recipient) return self.clients.openWindow(payload.url);
    return runClickOp(() => savePendingClick({ ...payload, at: Date.now() }))
      .then(() => self.clients.openWindow(new URL('/', self.location.origin).href));
  }
  if (payload.recipient) return routeBoundClient(open, payload);
  return open.focus().then(client => (client || open).navigate(payload.url)).catch(() => self.clients.openWindow(payload.url));
}
self.addEventListener('message', recordSessionMessage);

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const data = asObject(event.notification.data) || {};
  const payload = {
    url: safePushUrl(data.url),
    recipient: positiveOrderId(data.recipient),
    kind: typeof data.kind === 'string' ? data.kind : undefined,
  };
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => routeClickedNotification(list, payload)));
});
