import { useEffect, useState, type ReactNode } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, API_URL, ApiError, privacyUrl, SUPPORT_URL, UPDATE_URL } from './api';
import { apiSessionRevision, recheckClientUpdate } from './api-client';
import { Button, Card, Empty, ErrorText, fill, IconButton, ListGroup, ListRow, Loading, Row, Txt, useCopy } from './ui';
import { useFormat } from './parts';
import { isolate, ltr, orderCode } from './model';
import { radius, sizes, space } from './theme';
import { useTheme } from './theme-context';

type UpdateSupportMessage = { id: number; fromStaff: boolean; mine: boolean; body: string; orderId: number | null; createdAt: number };
type UpdateSupportThread = { thread: { id: number; status: 'open' | 'closed'; orderId: number | null } | null; messages: UpdateSupportMessage[]; more: boolean };

const SUPPORT_URL_PATTERN = /^(https:\/\/|mailto:|tel:)/;
const SUPPORT_ICONS = { mail: 'mail-outline', tel: 'call-outline', chat: 'chatbubble-outline' } as const;

export function supportIconFor(url: string) {
  if (url.startsWith('mailto:')) return SUPPORT_ICONS.mail;
  if (url.startsWith('tel:')) return SUPPORT_ICONS.tel;
  return SUPPORT_ICONS.chat;
}

function validSupportUrl(url: unknown): string | null {
  return typeof url === 'string' && SUPPORT_URL_PATTERN.test(url) ? url : null;
}

function supportContactUrl(supportUrl: string | null, brand: string, activeOrderId: number | undefined) {
  if (!supportUrl || activeOrderId === undefined) return supportUrl;
  if (!supportUrl.startsWith('https://wa.me/')) return supportUrl;
  return `${supportUrl}?text=${encodeURIComponent(`${brand} · ${orderCode(activeOrderId)}`)}`;
}

function useSupportFallbackUrl() {
  const [servedSupport, setServedSupport] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const apply = (options: { supportUrl?: string }) => {
      if (active) setServedSupport(validSupportUrl(options.supportUrl));
    };
    void api<{ supportUrl?: string }>('/auth/options').then(apply).catch(() => {});
    return () => { active = false; };
  }, []);
  return SUPPORT_URL ?? servedSupport;
}

function isUnauthenticatedThreadError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.status === 403);
}

function useReadOnlySupportThread(enabled: boolean) {
  const { err } = useCopy();
  const [thread, setThread] = useState<UpdateSupportThread | null>(null);
  const [threadError, setThreadError] = useState('');
  const sessionRev = apiSessionRevision();
  useEffect(() => {
    setThread(null);
    setThreadError('');
    if (!enabled) return;
    let active = true;
    const isCurrent = () => active && sessionRev === apiSessionRevision();
    void api<UpdateSupportThread>('/support/thread')
      .then(data => { if (isCurrent()) { setThread(data); setThreadError(''); } })
      .catch(e => {
        if (!isCurrent()) return;
        if (isUnauthenticatedThreadError(e)) {
          setThread({ thread: null, messages: [], more: false });
          setThreadError('');
        } else {
          setThreadError(err(e));
        }
      });
    return () => { active = false; };
  }, [enabled, sessionRev, err]);
  return { thread, threadError };
}

function bubbleAlign(mine: boolean, rtl: boolean) {
  return mine === rtl ? 'flex-start' as const : 'flex-end' as const;
}

function MessageOrderRef({ orderId, threadOrderId }: { orderId: number | null; threadOrderId: number | null }) {
  const { c } = useCopy();
  if (orderId == null || orderId === threadOrderId) return null;
  return <Txt variant="micro">{fill(c.supportAboutOrder, { order: ltr(orderCode(orderId)) })}</Txt>;
}

function SupportMessageBubble({ message, threadOrderId }: { message: UpdateSupportMessage; threadOrderId: number | null }) {
  const { palette, colors } = useTheme();
  const { c, rtl } = useCopy();
  const { stamp } = useFormat();
  return <View accessible style={{
    maxWidth: '85%', borderRadius: radius.lg, paddingHorizontal: space[3], paddingVertical: space[2], gap: 2,
    alignSelf: bubbleAlign(message.mine, rtl),
    backgroundColor: message.mine ? colors.actionSoft : palette.muted,
  }}>
    {message.fromStaff && <Txt variant="micro" style={{ color: palette.forest }}>{c.supportFromWind}</Txt>}
    <MessageOrderRef orderId={message.orderId} threadOrderId={threadOrderId} />
    <Txt selectable style={{ color: palette.ink }}>{isolate(message.body)}</Txt>
    <Txt variant="micro">{stamp(message.createdAt)}</Txt>
  </View>;
}

function SupportMessageList({ messages, threadOrderId }: { messages: UpdateSupportMessage[]; threadOrderId: number | null }) {
  if (!messages.length) return null;
  return <Card>
    <View style={{ gap: space[2] }}>
      {messages.map(m => <SupportMessageBubble key={m.id} message={m} threadOrderId={threadOrderId} />)}
    </View>
  </Card>;
}

function ReadOnlySupportInbox({ thread, threadError }: { thread: UpdateSupportThread | null; threadError: string }) {
  const { c } = useCopy();
  if (!thread && !threadError) return <Loading />;
  const messages = thread?.messages ?? [];
  if (!messages.length && !threadError) return null;
  return <View style={{ gap: space[2] }}>
    <Txt variant="label" header>{c.supportInbox}</Txt>
    <SupportMessageList messages={messages} threadOrderId={thread?.thread?.orderId ?? null} />
    {!!threadError && <ErrorText>{threadError}</ErrorText>}
  </View>;
}

function UpdateHelpHeader({ onBack }: { onBack: () => void }) {
  const { c, rtl } = useCopy();
  return <Row gap={space[3]}>
    <IconButton icon={rtl ? 'arrow-forward' : 'arrow-back'} label={c.back} onPress={onBack} />
    <Txt variant="h1" header style={{ flex: 1 }} numberOfLines={2}>{c.help}</Txt>
  </Row>;
}

function UpdateActiveOrders({ orders }: { orders: ReactNode }) {
  const { c } = useCopy();
  if (!orders) return null;
  return <View>
    <Txt variant="label" header>{c.activeOrder}</Txt>
    {orders}
  </View>;
}

function SupportContactButton({ url }: { url: string | null }) {
  const { c, openLink } = useCopy();
  if (!url) return null;
  return <Button title={c.support} icon={supportIconFor(url)} onPress={() => openLink(url)} />;
}

// Read-only help kept reachable while a forced upgrade (426) blocks the normal Stack.
// Only exempt GET endpoints (/auth/options, /support/thread) are called here; mutations stay locked.
export function UpdateHelpPanel({ activeOrderId, orders, canReadThread, onBack }: {
  activeOrderId?: number; orders: ReactNode; canReadThread: boolean; onBack: () => void;
}) {
  const { c, language, openLink } = useCopy();
  const supportUrl = useSupportFallbackUrl();
  const { thread, threadError } = useReadOnlySupportThread(canReadThread);
  const contactUrl = supportContactUrl(supportUrl, c.brand, activeOrderId);
  return <View style={{ flexGrow: 1, gap: space[4], width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center' }}>
    <UpdateHelpHeader onBack={onBack} />
    <UpdateActiveOrders orders={orders} />
    <SupportContactButton url={contactUrl} />
    {canReadThread && <ReadOnlySupportInbox thread={thread} threadError={threadError} />}
    <ListGroup>
      <ListRow label={c.privacy} icon="shield-checkmark-outline" onPress={() => openLink(privacyUrl(language))} />
    </ListGroup>
  </View>;
}

function WebUpdateActions({ onOpenHelp }: { onOpenHelp: () => void }) {
  const { c } = useCopy();
  return <View style={{ gap: 10, alignSelf: 'stretch' }}>
    <Button title={c.updateRequiredWeb} onPress={() => window.location.reload()} />
    <Button title={c.help} icon="help-circle-outline" variant="ghost" onPress={onOpenHelp} />
  </View>;
}

function NativeUpdateActions({ onOpenHelp, checking, error, onRecheck }: {
  onOpenHelp: () => void; checking: boolean; error: string; onRecheck: () => void;
}) {
  const { c, openLink } = useCopy();
  return <View style={{ gap: 10, alignSelf: 'stretch' }}>
    {UPDATE_URL && <Button title={c.updateRequired} icon="cloud-download-outline" onPress={() => openLink(UPDATE_URL!)} />}
    {SUPPORT_URL && <Button title={c.support} icon={supportIconFor(SUPPORT_URL)} variant="outline" onPress={() => openLink(SUPPORT_URL!)} />}
    <Button title={c.help} icon="help-circle-outline" variant="ghost" onPress={onOpenHelp} />
    <ErrorText>{error}</ErrorText>
    <Button title={c.retry} variant="outline" loading={checking} onPress={onRecheck} />
  </View>;
}

function UpdateActions(props: { onOpenHelp: () => void; checking: boolean; error: string; onRecheck: () => void }) {
  if (Platform.OS === 'web') return <WebUpdateActions onOpenHelp={props.onOpenHelp} />;
  return <NativeUpdateActions {...props} />;
}

function useUpdateRecheck(onRecovered: () => void, onCloseHelp: () => void) {
  const { c, err } = useCopy();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const recheck = async () => {
    if (checking) return;
    setChecking(true); setError('');
    try {
      const ok = await recheckClientUpdate(`${API_URL}/api/health?clientCheck=1`);
      if (ok) { onCloseHelp(); onRecovered(); }
      else setError(c.err_client_update_required);
    } catch (e) { setError(err(e)); }
    finally { setChecking(false); }
  };
  return { checking, error, recheck };
}

export function UpdateRequiredScreen({ activeOrderId, orders, canReadThread, onRecovered }: {
  activeOrderId?: number; orders: ReactNode; canReadThread: boolean; onRecovered: () => void;
}) {
  const { palette } = useTheme();
  const { c } = useCopy();
  const [showHelp, setShowHelp] = useState(false);
  const { checking, error, recheck } = useUpdateRecheck(onRecovered, () => setShowHelp(false));
  const align = showHelp ? 'flex-start' : 'center';
  return <ScrollView style={{ flex: 1, backgroundColor: palette.paper }} contentContainerStyle={{ flexGrow: 1, justifyContent: align, padding: space[6] }}>
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={{ flexGrow: 1, justifyContent: align }}>
      {showHelp
        ? <UpdateHelpPanel activeOrderId={activeOrderId} orders={orders} canReadThread={canReadThread} onBack={() => setShowHelp(false)} />
        : <Empty icon="cloud-download-outline" title={c.updateRequired} body={c.updateRequiredDesc}
            action={<UpdateActions onOpenHelp={() => setShowHelp(true)} checking={checking} error={error} onRecheck={() => { void recheck(); }} />} />}
    </SafeAreaView>
  </ScrollView>;
}
