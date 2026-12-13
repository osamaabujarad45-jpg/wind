// Wind Web Push (SPEC-web-push.md). The payload is { kind, order, url, lang }: no names, places or message text.
const words = {
  ar: { title: 'ويند', assigned: 'قبل سائق طلبك', at_pickup: 'وصل السائق إلى نقطة الاستلام', in_transit: 'طلبك في الطريق',
    account_update: 'لديك تحديث في ويند.', profile_update: 'لديك تحديث. افتح ويند لاختيار ملفك.', captain_profile_update: 'لديك تحديث في ملف السائق.',
    shop_profile_update: 'لديك تحديث لمحلك.', captain_offline: 'توقّف استقبال الطلبات. لديك مشوار قريب.',
    captain_idle: 'توقّف استقبال الطلبات بعد 30 دقيقة من عدم النشاط.',
    completed: 'تم التسليم', returned: 'اكتمل إرجاع الطلب', office: 'المرتجع في مكتب ويند. افتح الطلب لمعرفة مدة الحفظ.', message: 'رسالة جديدة بخصوص الطلب', job: 'طلب جديد متاح لك',
    released: 'اعتذر السائق؛ نبحث لك عن سائق آخر', unaccepted: 'لم يقبل سائق مشوارك المجدول بعد: افتح ويند للمتابعة', cancelled: 'أُلغي الطلب',
    offer: 'عرض سائق سعراً لطلبك', offer_accepted: 'قُبل سعرك: توجّه إلى الاستلام',
    on_hold: 'تعذّر التسليم؛ سيتصل بك الدعم', returning: 'سيُعاد الطلب إلى المرسل؛ افتح التطبيق لرمز الإرجاع', decided: 'حُسمت مشكلة التسليم. افتح الطلب.',
    approved: 'تمت الموافقة على حسابك: يمكنك قبول الطلبات', support: 'حدّث الدعم طلبك', support_reply: 'رد دعم ويند على رسالتك', cash: 'تغيّر رصيد النقد لديك: افتح الأرباح للتأكيد',
    attention: 'طلب يحتاج قرارك', safety: 'بلاغ أمان جديد: افتح الطلب الآن', plan: 'تم الرد على طلب اشتراكك',
    destination_request: 'تغيير الوجهة؟ افتح الطلب للرد', destination_accepted: 'قُبل تغيير الوجهة', destination_declined: 'رُفض تغيير الوجهة',
    pickup_request: 'تغيير نقطة الاستلام؟ افتح الطلب للرد', pickup_accepted: 'قُبل تغيير نقطة الاستلام', pickup_declined: 'رُفض تغيير نقطة الاستلام',
    admin_assigned: 'أسندت إليك الإدارة طلباً: افتح الطلب', admin_unassigned: 'نُقل أحد طلباتك إلى سائق آخر: راجع قائمة طلباتك', dispatch_assigned: 'عيّنت الإدارة سائقاً لطلبك' },
  en: { title: 'Wind', assigned: 'A driver accepted your order', at_pickup: 'Driver at pickup', in_transit: 'Your order is on its way',
    account_update: 'You have a Wind update.', profile_update: 'You have an update. Open Wind to choose your profile.', captain_profile_update: 'You have a Captain update.',
    shop_profile_update: 'You have a shop update.', captain_offline: 'You went offline because you have a ride coming up.',
    captain_idle: 'You went offline after 30 minutes of inactivity.',
    completed: 'Delivered', returned: 'The return is complete', office: 'The return is at the Wind office. Open the order for the holding deadline.', message: 'New message about your order', job: 'A new job is available',
    released: 'Your driver dropped out; finding another', unaccepted: 'No driver accepted your scheduled ride yet: open Wind to keep track', cancelled: 'Order cancelled',
    offer: 'New driver offer', offer_accepted: 'Your price was accepted: go to pickup',
    on_hold: 'Delivery problem: support will contact you', returning: 'Your order is being returned: open the app for the return code', decided: 'Support decided on a delivery problem',
    approved: 'Driver account approved. You can take jobs now.', support: 'Support updated your order', support_reply: 'Wind support replied to your message', cash: 'Your cash balance changed: open earnings to confirm',
    attention: 'A request needs your decision', safety: 'New safety report: open the order now', plan: 'Your plan request was answered',
    destination_request: 'Change destination? Open Wind to reply', destination_accepted: 'Destination change accepted', destination_declined: 'Destination change declined',
    pickup_request: 'Change pickup? Open Wind to reply', pickup_accepted: 'Pickup change accepted', pickup_declined: 'Pickup change declined',
    admin_assigned: 'Dispatch assigned you a job: open the order', admin_unassigned: 'One of your jobs moved to another driver: check your job list', dispatch_assigned: 'Dispatch assigned a driver to your order' },
};
const code = id => `W-${String(id).padStart(5, '0')}`;
const sameOrigin = value => {
  try { const url = new URL(String(value), self.location.origin); return url.origin === self.location.origin ? url.href : '/'; } catch { return '/'; }
};
const STATIC_CACHE = 'wind-static-v1';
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

self.addEventListener('activate', event => {
  event.waitUntil(
    (typeof caches === 'undefined' ? Promise.resolve() : caches.keys().then(keys =>
      Promise.all(keys.filter(key => key !== STATIC_CACHE).map(key => caches.delete(key)))
    ).catch(() => {})).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (typeof caches === 'undefined' || !isImmutableAsset(event.request)) return;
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
