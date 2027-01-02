// NTF-01: the Android notification channels for native push, shared by the server (which names one in the payload)
// and the app (which creates them). The id carries a version, so a later importance change ships as a new id and
// an old phone keeps the channel it knows.

export type PushChannelImportance = 'high' | 'default';
export type PushChannel = { id: string; importance: PushChannelImportance; name: { ar: string; en: string }; kinds: readonly string[] };

/** Every channel, its importance, localized OS channel name, and the delivered kinds it carries. A kind belongs to exactly one channel. */
export const PUSH_CHANNELS: readonly PushChannel[] = [
  { id: 'jobs.v1', importance: 'high', name: { ar: 'الطلبات والعروض', en: 'Jobs and offers' }, kinds: ['job', 'offer', 'offer_accepted', 'decided', 'approved', 'admin_assigned',
    'admin_unassigned', 'destination_request', 'pickup_request', 'captain_offline', 'captain_idle', 'location_silent'] },
  { id: 'status.v1', importance: 'default', name: { ar: 'حالة الطلب', en: 'Order updates' }, kinds: ['assigned', 'at_pickup', 'in_transit', 'completed', 'released',
    'cancelled', 'on_hold', 'returning', 'returned', 'destination_accepted', 'destination_declined', 'pickup_accepted', 'pickup_declined', 'dispatch_assigned',
    'office', 'shop_consent', 'shop_update', 'unaccepted', 'account_update', 'profile_update', 'captain_profile_update',
    'shop_profile_update'] },
  { id: 'cash.v1', importance: 'default', name: { ar: 'النقد والخطة', en: 'Cash and plan' }, kinds: ['cash', 'plan'] },
  { id: 'attention.v1', importance: 'high', name: { ar: 'تنبيهات عاجلة', en: 'Urgent alerts' }, kinds: ['attention', 'safety'] },
  { id: 'chat.v1', importance: 'high', name: { ar: 'الرسائل والدعم', en: 'Messages and support' }, kinds: ['message', 'support', 'support_reply'] },
  { id: 'merchant_orders.v1', importance: 'high', name: { ar: 'طلبات المتجر', en: 'Store orders' }, kinds: ['merchant_order'] },
];

/** The one channel every build has (src/native-push.ts creates it); a token without a channel set gets only this. */
export const DEFAULT_PUSH_CHANNEL = 'default';

/** Currently supported per-event Android channel-set version; future versions register explicitly before routing. */
export const PUSH_CHANNEL_SET = 1;
export const isSupportedPushChannelSet = (value: unknown): value is number => value === PUSH_CHANNEL_SET;

const channelByKind = new Map(PUSH_CHANNELS.flatMap(channel => channel.kinds.map(kind => [kind, channel.id] as const)));

/** The channel a delivered kind belongs to, or the default when the phone cannot have the per-event one. */
export const pushChannelFor = (kind: string): string => channelByKind.get(kind) ?? DEFAULT_PUSH_CHANNEL;
