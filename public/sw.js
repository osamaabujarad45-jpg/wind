// Wind Web Push (SPEC-web-push.md). The payload is { kind, order, url, lang }: no names, places or message text.
const words = {
  ar: { title: 'ويند', assigned: 'قبل كابتن طلبك', at_pickup: 'وصل الكابتن إلى نقطة الاستلام', in_transit: 'طلبك في الطريق',
    account_update: 'لديك تحديث في ويند.', profile_update: 'لديك تحديث. افتح ويند لاختيار ملفك.', captain_profile_update: 'لديك تحديث في ملف الكابتن.',
    shop_profile_update: 'لديك تحديث لمحلك.', captain_offline: 'توقّف استقبال الطلبات. لديك مشوار قريب.',
    captain_idle: 'توقّف استقبال الطلبات بعد 30 دقيقة خمول.',
    completed: 'تم التسليم', returned: 'اكتمل إرجاع الطلب', office: 'المرتجع في مكتب ويند. افتح الطلب للمهلة.', message: 'رسالة جديدة بخصوص الطلب', job: 'طلب جديد متاح لك',
    released: 'اعتذر الكابتن؛ نبحث عن كابتن آخر', unaccepted: 'لم يقبل كابتن مشوارك المجدول بعد: افتح ويند', cancelled: 'أُلغي الطلب',
    offer: 'عرض كابتن سعراً لطلبك', offer_accepted: 'قُبل سعرك: توجّه إلى الاستلام',
    on_hold: 'تعذّر التسليم؛ سيتواصل الدعم', returning: 'يُعاد الطلب للمرسل؛ افتح لرمز الإرجاع', decided: 'حُسمت مشكلة التسليم. افتح الطلب.',
    approved: 'اعتُمد حسابك: يمكنك قبول الطلبات', support: 'حدّث الدعم طلبك', support_reply: 'رد دعم ويند على رسالتك', cash: 'تغيّر رصيد النقد: افتح الأرباح للتأكيد',
    attention: 'طلب يحتاج قرارك', safety: 'بلاغ أمان: افتح الطلب الآن', plan: 'تم الرد على طلب اشتراكك',
    destination_request: 'تغيير الوجهة؟ افتح الطلب للرد', destination_accepted: 'قُبل تغيير الوجهة', destination_declined: 'رُفض تغيير الوجهة',
    pickup_request: 'تغيير الاستلام؟ افتح الطلب للرد', pickup_accepted: 'قُبل تغيير الاستلام', pickup_declined: 'رُفض تغيير الاستلام',
    admin_assigned: 'أُسند إليك طلب: افتحه', admin_unassigned: 'نُقل أحد طلباتك لكابتن آخر: راجع طلباتك قبل الاستلام', dispatch_assigned: 'عُيّن كابتن لطلبك',
    merchant_order: 'طلب جديد لمحلك: افتحه واقبله', shop_consent: 'تغيير في طلب المحل: افتح للرد', shop_update: 'تحديث على طلب المحل: افتحه للمتابعة' },
  en: { title: 'Wind', assigned: 'Captain accepted your order', at_pickup: 'Captain at pickup', in_transit: 'Order on the way',
    account_update: 'Wind update.', profile_update: 'Update. Open Wind to choose profile.', captain_profile_update: 'Captain profile update.',
    shop_profile_update: 'Shop update.', captain_offline: 'Offline: upcoming ride.',
    captain_idle: 'Offline after 30 min idle.',
    completed: 'Delivered', returned: 'Return complete', office: 'Return at Wind office. Open for deadline.', message: 'New message on order', job: 'New job available',
    released: 'Captain dropped out; finding another', unaccepted: 'Scheduled ride still unaccepted; open Wind', cancelled: 'Order cancelled',
    offer: 'New captain offer', offer_accepted: 'Offer accepted: go to pickup',
    on_hold: 'Delivery issue: support will contact you', returning: 'Returning order: open for return code', decided: 'Support decided on delivery issue',
    approved: 'Approved: you can take jobs', support: 'Support updated your order', support_reply: 'Wind support replied', cash: 'Cash balance changed: open earnings',
    attention: 'Request needs your decision', safety: 'Safety report: open order now', plan: 'Plan request answered',
    destination_request: 'Change destination? Open to reply', destination_accepted: 'Destination change accepted', destination_declined: 'Destination change declined',
    pickup_request: 'Change pickup? Open to reply', pickup_accepted: 'Pickup change accepted', pickup_declined: 'Pickup change declined',
    admin_assigned: 'Dispatch assigned you a job', admin_unassigned: 'Job moved to another captain: check jobs before pickup', dispatch_assigned: 'Captain assigned to your order',
    merchant_order: 'New shop order: open to accept', shop_consent: 'Shop order change: open to reply', shop_update: 'Shop order updated: open to check' },
};
const code = id => `W-${String(id).padStart(5, '0')}`;
const sameOrigin = value => {
  try { const url = new URL(String(value), self.location.origin); return url.origin === self.location.origin ? url.href : '/'; } catch { return '/'; }
};
// Bump this when the shell contract changes. Old caches are removed on activate, while immutable chunks remain
// available in the current cache for a page that was already open during a release.
const STATIC_CACHE = 'wind-static-v2';
const SHELL_CACHE = 'wind-shell-v2';
const CACHE_ENABLED = !new URL(self.location.href).searchParams.has('off');
const isImmutableAsset = request => {
  if (!request || request.method !== 'GET') return false;
  if (request.mode === 'navigate' || request.destination === 'document') return false;
  let url;
  try { url = new URL(request.url); } catch { return false; }
  if (url.origin !== self.location.origin) return false;
  const path = url.pathname;
  if (path === '/' || path === '/sw.js' || path === '/manifest.webmanifest' || path === '/api' || path.startsWith('/api/') || path.endsWith('.html') || path.endsWith('.htm')) return false;
  return path.startsWith('/vendor/maplibre-') || path === '/vendor/mapbox-gl-rtl-text.js' || path.startsWith('/_expo/static/');
};

const isShellDocument = request => request?.method === 'GET' && request.mode === 'navigate';
const timeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('shell timeout')), ms))]);

self.addEventListener('activate', event => {
  event.waitUntil(
    (typeof caches === 'undefined' ? Promise.resolve() : caches.keys().then(keys =>
      Promise.all(keys.filter(key => key !== STATIC_CACHE && key !== SHELL_CACHE).map(key => caches.delete(key)))
    ).catch(() => {})).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (!CACHE_ENABLED || typeof caches === 'undefined') return;
  if (isShellDocument(event.request)) {
    event.respondWith(caches.open(SHELL_CACHE).then(async cache => {
      try {
        const response = await timeout(fetch(event.request), 2_500);
        if (response.ok) event.waitUntil(cache.put('/', response.clone()));
        return response;
      } catch {
        return (await cache.match('/')) || (await caches.match('/')) || new Response('Offline', { status: 503 });
      }
    }));
    return;
  }
  if (!isImmutableAsset(event.request)) return;
  event.respondWith(
    caches.open(STATIC_CACHE).then(cache =>
      cache.match(event.request).then(cached => {
        if (cached) return cached;
        return fetch(event.request).then(response => {
          if (response && response.ok && response.status === 200 && response.type === 'basic') {
            const contentType = (response.headers?.get('content-type') || '').toLowerCase();
            if (!contentType.includes('text/html')) {
              const write = cache.put(event.request, response.clone()).catch(() => {});
              if (typeof event.waitUntil === 'function') event.waitUntil(write);
            }
          }
          return response;
        });
      })
    ).catch(() => fetch(event.request))
  );
});

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* unreadable payload: show the generic line */ }
  const t = words[data.lang === 'en' ? 'en' : 'ar'];
  const kind = data.kind === 'return_complete' ? 'returned' : data.kind;
  const body = `${t[kind] ?? t.message}${data.order && kind !== 'job' ? ` · ${code(data.order)}` : ''}`;
  event.waitUntil(self.registration.showNotification(t.title, {
    body, lang: data.lang === 'en' ? 'en' : 'ar', dir: data.lang === 'en' ? 'ltr' : 'rtl',
    icon: '/icons/icon-192.png?v=mark4b', badge: '/icons/icon-192.png?v=mark4b',
    tag: data.kind === 'job' ? 'jobs' : data.order ? `order-${data.order}` : data.kind, renotify: true,
    data: { url: sameOrigin(data.url) },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = sameOrigin(event.notification.data?.url ?? '/');
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => new URL(c.url).origin === self.location.origin);
    return open ? open.focus().then(c => c.navigate(url)).catch(() => self.clients.openWindow(url)) : self.clients.openWindow(url);
  }));
});
