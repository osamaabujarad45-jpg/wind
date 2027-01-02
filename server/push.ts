// Web Push without a provider account (SPEC-web-push.md): VAPID (RFC 8292) + aes128gcm payload encryption (RFC 8291).
import { createECDH, createHmac, createCipheriv, randomBytes, sign, type KeyObject } from 'node:crypto';
import { DEFAULT_PUSH_CHANNEL, isSupportedPushChannelSet, pushChannelFor } from '../src/push-channels.ts';

export const b64url = (b: Buffer) => b.toString('base64url');
// An older active service worker uses its generic fallback for this kind instead of claiming sender handback.
export const webPushKind = (kind: string) => kind === 'returned' ? 'return_complete' : kind;
const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();

/** Encrypt one push message for a subscription (single record, RFC 8291 §3–4). Salt and sender key are injectable for the RFC test vector. */
export function encrypt(plaintext: Buffer, uaPublic: Buffer, authSecret: Buffer, test?: { asPrivate: Buffer; salt: Buffer }) {
  const ecdh = createECDH('prime256v1');
  if (test) ecdh.setPrivateKey(test.asPrivate); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const salt = test?.salt ?? randomBytes(16);
  const prkKey = hmac(authSecret, ecdh.computeSecret(uaPublic));
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

export const isDeviceNotRegistered = (error: unknown) => {
  const value = error as { code?: unknown; expoError?: unknown; message?: unknown };
  return value?.code === 'DeviceNotRegistered' || value?.expoError === 'DeviceNotRegistered'
    || (typeof value?.message === 'string' && value.message.includes('DeviceNotRegistered'));
};

/** What the lock screen says: the event only, never a name, address or price. Details stay in the app, which re-checks authority when opened. */
const pushWords: Record<string, { ar: string; en: string }> = {
  job: { ar: 'طلب جديد متاح. افتح ويند لقبوله.', en: 'New delivery job available. Open Wind to take it.' },
  offer: { ar: 'عرض سعر جديد. افتح ويند للرد.', en: 'A new price offer. Open Wind to respond.' },
  offer_accepted: { ar: 'قُبل عرضك. افتح ويند للتفاصيل.', en: 'Your offer was accepted. Open Wind for details.' },
  assigned: { ar: 'قبل كابتن طلبك وهو في الطريق.', en: 'A captain took your order and is on the way.' },
  at_pickup: { ar: 'وصل الكابتن إلى نقطة الاستلام.', en: 'Your captain has reached the pickup.' },
  in_transit: { ar: 'طلبك في الطريق. جهّز رمز التسليم.', en: 'Your order is on its way. Have the handover code ready.' },
  completed: { ar: 'تم التوصيل.', en: 'Delivered.' },
  released: { ar: 'نبحث عن كابتن آخر لطلبك.', en: 'Finding another captain.' },
  unaccepted: { ar: 'لم يقبل كابتن طلبك بعد. افتح ويند للمتابعة.', en: 'No captain has accepted your order yet. Open Wind to continue.' },
  cancelled: { ar: 'أُلغي الطلب. افتح ويند للتفاصيل.', en: 'The order was cancelled. Open Wind for details.' },
  message: { ar: 'رسالة جديدة بخصوص طلبك.', en: 'New message about your order.' },
  on_hold: { ar: 'طلبك متوقف مؤقتاً. افتح ويند للتفاصيل.', en: 'Your order is on hold. Open Wind for details.' },
  returning: { ar: 'يعود طلبك إلى المرسل. جهّز رمز الإرجاع.', en: 'Your order is coming back. Have the return code ready.' },
  returned: { ar: 'اكتمل إرجاع الطلب.', en: 'The return is complete.' },
  decided: { ar: 'قرّر الدعم بشأن طلبك. افتح ويند.', en: 'A decision was made on your job. Open Wind.' },
  approved: { ar: 'تمت الموافقة على حسابك. يمكنك قبول الطلبات الآن.', en: 'Your account is approved. You can take jobs now.' },
  attention: { ar: 'أمر يحتاج إلى مراجعتك. افتح ويند.', en: 'Something needs your review. Open Wind.' },
  plan: { ar: 'تحديث على اشتراكك. افتح ويند للتفاصيل.', en: 'An update to your plan. Open Wind for details.' },
  support: { ar: 'تحديث من الدعم بخصوص طلبك.', en: 'An update from support about your order.' },
  support_reply: { ar: 'رد دعم ويند على رسالتك. افتح ويند.', en: 'Wind support replied to your message. Open Wind.' },
  cash: { ar: 'تحديث في حساب النقد. افتح ويند للتفاصيل.', en: 'An update to your cash balance. Open Wind for details.' },
  safety: { ar: 'بلاغ أمان يحتاج إلى مراجعة فورية.', en: 'A safety report needs review now.' },
  destination_request: { ar: 'تغيير الوجهة؟ افتح ويند للرد.', en: 'Change destination? Open Wind to reply.' },
  destination_accepted: { ar: 'قُبل تغيير الوجهة.', en: 'Destination change accepted.' },
  destination_declined: { ar: 'رُفض تغيير الوجهة.', en: 'Destination change declined.' },
  pickup_request: { ar: 'تغيير نقطة الاستلام؟ افتح ويند للرد.', en: 'Change pickup? Open Wind to reply.' },
  pickup_accepted: { ar: 'قُبل تغيير نقطة الاستلام.', en: 'Pickup change accepted.' },
  pickup_declined: { ar: 'رُفض تغيير نقطة الاستلام.', en: 'Pickup change declined.' },
  admin_assigned: { ar: 'أسندت إليك الإدارة طلباً. افتح ويند للتفاصيل.', en: 'Dispatch assigned you a job. Open Wind for details.' },
  admin_unassigned: { ar: 'نُقل أحد طلباتك إلى كابتن آخر. راجع قائمة طلباتك قبل التوجه للاستلام.', en: 'One of your jobs moved to another captain. Check your job list before heading to pickup.' },
  dispatch_assigned: { ar: 'عيّنت الإدارة كابتن لطلبك. افتح ويند للتفاصيل.', en: 'Dispatch assigned a captain to your order. Open Wind for details.' },
  // Shop delivery (CON-09: the service and the next step are in the sentence).
  merchant_order: { ar: 'طلب جديد لمحلك. افتح ويند واقبله قبل انتهاء المهلة.', en: 'A new order for your shop. Accept it before time runs out.' },
  shop_consent: { ar: 'المحل يسأل عن تغيير في طلب التسوق. افتح ويند للرد.', en: 'The shop is asking about a change to your shop order. Open Wind to answer.' },
  shop_update: { ar: 'تحديث على طلب التسوق. افتح ويند للتفاصيل.', en: 'An update on a shop order. Open Wind for details.' },
  profile_update: { ar: 'لديك تحديث. افتح ويند لاختيار ملفك.', en: 'You have an update. Open Wind to choose your profile.' },
  captain_profile_update: { ar: 'لديك تحديث في ملف الكابتن. افتح ويند للتفاصيل.', en: 'You have a Captain update. Open Wind to see it.' },
  shop_profile_update: { ar: 'لديك تحديث لمحلك. افتح ويند للتفاصيل.', en: 'You have a shop update. Open Wind to see it.' },
  captain_offline: { ar: 'توقّف استقبال الطلبات. لديك مشوار قريب.', en: 'You went offline: a ride is coming up.' },
  captain_idle: { ar: 'توقّف استقبال الطلبات بعد 30 دقيقة خمول.', en: 'You went offline after 30 idle minutes.' },
  location_silent: { ar: 'افتح ويند لمشاركة موقعك.', en: 'Open Wind to share your location.' },
  // SHIP-19: returned goods wait at the Wind office (said daily until collected).
  office: { ar: 'غرضك المُرجَع في مكتب ويند. افتح ويند لمعرفة موعد الاستلام قبل انتهاء المهلة.', en: 'Your returned item is at the Wind office. Open Wind to see how long it is kept.' },
};
const pushBody = (kind: unknown, lang: unknown) => { const words = pushWords[String(kind)]; return lang === 'en' ? words?.en ?? 'You have a new update. Open Wind to view it.' : words?.ar ?? 'لديك تحديث جديد. افتح ويند لعرضه.'; };

/** Whether native push delivery is switched on for this server. Phones mute their local alerts only while it is; it is
 * configuration, not proof that a push arrives: docs/operations/deploy.md turns it on for the host (step 5) while only a
 * test phone has the Firebase build, and announces push only once a test push lands there (step 6). */
export const expoPushDelivering = () => process.env.WIND_EXPO_PUSH_ENABLED === '1';

/** NTF-01: the Android channel the payload names. The per-event channel exists only on a phone that registered its
 * channel set (native_push_tokens.channel_set); every older token keeps 'default', and an unknown kind never names a
 * channel the phone may not have. */
export const expoChannelId = (token: { channel_set?: unknown }, kind: unknown): string =>
  isSupportedPushChannelSet(token.channel_set)
    ? pushChannelFor(String(kind))
    : DEFAULT_PUSH_CHANNEL;

/** One Expo push.
 * Real delivery waits for the owner's FCM/APNs credentials and WIND_EXPO_PUSH_ENABLED=1; until then this throws. */
export async function sendExpoPush(token: { expo_push_token?: unknown; user_id?: unknown; channel_set?: unknown }, message: string, ttl: number, urgent: boolean) {
  if (!expoPushDelivering()) throw Object.assign(new Error('expo_not_configured'), { providerStatus: 503 });
  const data = JSON.parse(message) as { kind: unknown; order: unknown; url: unknown; lang: unknown; eventId?: unknown };
  const response = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}) },
    // channelId names the per-event channel only for a phone that registered its channel set, so Android shows the
    // right importance; an older build has only src/native-push.ts's 'default'. priority wakes a dozing phone.
    body: JSON.stringify([{ to: String(token.expo_push_token), title: data.lang === 'en' ? 'Wind' : 'ويند', body: pushBody(data.kind, data.lang),
      sound: 'default', ttl, priority: urgent ? 'high' : 'normal', channelId: expoChannelId(token, data.kind),
      data: { kind: data.kind, order: data.order, url: data.url, eventId: data.eventId, recipient: token.user_id } }]) });
  const tickets = await response.json().catch(() => null) as { data?: { status?: string; details?: { error?: string } }[] } | null;
  await response.body?.cancel().catch(() => {});
  if (!response.ok) throw Object.assign(new Error('provider_failed'), { providerStatus: response.status });
  const ticket = Array.isArray(tickets?.data) ? tickets!.data[0] : undefined;
  if (ticket?.status === 'error') {
    if (ticket.details?.error === 'DeviceNotRegistered') throw Object.assign(new Error('DeviceNotRegistered'), { code: 'DeviceNotRegistered' });
    throw Object.assign(new Error('provider_failed'), { providerStatus: 400 });
  }
  if (ticket?.status !== 'ok') throw Object.assign(new Error('provider_failed'), { providerStatus: 502 });
}

/** VAPID Authorization header for one push service origin, valid 12 hours. */
/** T37: the VAPID subject identifies the operator to push services. The obsolete Railway host default is
 * gone — set WIND_PUSH_SUBJECT (a mailto: address or https: origin you control) before web push can send. */
export function pushSubject(env: NodeJS.ProcessEnv = process.env): string {
  const subject = env.WIND_PUSH_SUBJECT?.trim();
  if (!subject) throw new Error('missing_push_subject');
  return subject;
}

export function vapid(endpoint: string, publicRaw: Buffer, privateKey: KeyObject, subject: string) {
  const part = (o: object) => b64url(Buffer.from(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64url(signature)}, k=${b64url(publicRaw)}`;
}

// Only the browsers' own push services: the endpoint comes from the client, so anything else would be SSRF.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/];
export function pushEndpoint(value: unknown) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && url.href.length <= 1000 && PUSH_HOSTS.some(h => h.test(url.hostname)) ? url.href : null;
  } catch { return null; }
}
