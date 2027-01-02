// Message Wind support in the app (SPEC-support-inbox.md, owner decision 22 Nov 2026). Open to every signed-in role.
// One conversation at a time: the server opens one on the first message and closes it when support is done.
// A draft keeps one request id until it is sent, so a resend after a lost reply is replayed, never posted twice.
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, View, StyleSheet } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { announce } from '../announcements';
import { api, apiSessionRevision, useApi } from '../api';
import { newRequestId } from '../command-id';
import { isolate, ltr, orderCode } from '../model';
import { useFormat } from '../parts';
import { useSession } from '../session';
import { radius, space } from '../theme';
import { Button, Card, Check, ErrorText, Field, fill, haptic, Header, Loading, Screen, Txt, useCopy } from '../ui';
import { useTheme } from '../theme-context';
import { SkeletonList } from '../wind-kit';

type Message = { id: number; fromStaff: boolean; mine: boolean; body: string; orderId: number | null; createdAt: number };
type Thread = { thread: { id: number; status: 'open' | 'closed'; orderId: number | null } | null; messages: Message[]; more: boolean };
type MessageWindow = Pick<Thread, 'messages' | 'more'>;
const code = (id: number) => ltr(orderCode(id));
const parseOrderParam = (raw?: string) => {
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
};

// The endpoint orders by id; the most recent copy of a message wins when pages overlap.
function mergeMessages(...pages: Message[][]): Message[] {
  const byId = new Map<number, Message>();
  for (const page of pages) for (const message of page) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

// IDs are global, not contiguous within a conversation. Windows are connected only by an
// observed overlap or by the server's immediate predecessor page for a requested cursor.
// Keep each unresolved window's earlier cursor, even after the oldest window is complete.
function mergeWindows(windows: MessageWindow[], page: MessageWindow, before?: number): MessageWindow[] {
  if (!page.messages.length) {
    return before === undefined ? windows : windows.map(w => w.messages[0]?.id === before ? { ...w, more: page.more } : w);
  }
  const ids = new Set(page.messages.map(m => m.id));
  const linked: MessageWindow[] = [], rest: MessageWindow[] = [];
  for (const w of windows) {
    (w.messages.some(m => m.id === before || ids.has(m.id)) ? linked : rest).push(w);
  }
  const parts = [page, ...linked];
  const first = Math.min(...parts.map(w => w.messages[0]!.id));
  const more = parts.filter(w => w.messages[0]!.id === first).every(w => w.more);
  // A new poll can refresh a known message. An earlier reply must not overwrite a newer copy.
  const ordered = before === undefined ? [...linked, page] : parts;
  const messages = mergeMessages(...ordered.map(w => w.messages));
  return [...rest, { messages, more }].sort((a, b) => a.messages[0]!.id - b.messages[0]!.id);
}

export default function SupportScreen() {
  const { me } = useSession();
  return <SupportThread key={me?.user.id ?? 'anon'} />;
}

function SupportThread() {
  const { colors, palette } = useTheme();
  const { c, err, rtl } = useCopy();
  const { stamp } = useFormat();
  const params = useLocalSearchParams<{ order?: string; draft?: string; topic?: string }>();
  const orderId = parseOrderParam(params.order);
  // TRK-11: a lost-item report always names its order (the server needs it to open the case and tell the captain).
  const lostItem = params.topic === 'lost_item' && orderId != null;
  const { data, error, reload, setData } = useApi<Thread>('/support/thread', 15_000);
  const [draft, setDraft] = useState(() => typeof params.draft === 'string' ? params.draft.slice(0, 500) : '');
  const [attach, setAttach] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [pagingFailure, setPagingFailure] = useState<{ thread: number; rev: number; message: string } | null>(null);
  // Once history is requested, retain the observed windows and their independent earlier cursors.
  const [older, setOlder] = useState<{ thread: number; windows: MessageWindow[] } | null>(null);
  // Keep the last attempted canonical body with its id, even if the draft is edited and restored.
  const requestId = useRef<{ body: string; id: string } | null>(null);
  const draftRef = useRef(draft);
  const sending = useRef(false);
  const sendSeq = useRef(0);
  const mounted = useRef(true);
  const seeded = useRef(false);
  const seenStaffId = useRef(0);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    if (!data) return;
    const staff = data.messages.filter(m => m.fromStaff);
    if (!seeded.current) {
      seeded.current = true;
      seenStaffId.current = staff.reduce((max, m) => Math.max(max, m.id), 0);
      return;
    }
    const fresh = staff.filter(m => m.id > seenStaffId.current).sort((a, b) => a.id - b.id);
    if (!fresh.length) return;
    seenStaffId.current = fresh[fresh.length - 1]!.id;
    for (const m of fresh) announce(`${c.supportFromWind}: ${m.body}`, { once: `support:${m.id}` });
  }, [data, c.supportFromWind]);

  const thread = data?.thread ?? null;
  const linked = thread?.status === 'open' ? thread.orderId : null;
  const captionOrder = lostItem ? orderId : linked;
  // Offer the order from the help entry unless the open conversation is already about it.
  const offerOrder = !lostItem && orderId != null && linked !== orderId;
  const earlier = older && older.thread === thread?.id ? older : null;
  const latest = data?.messages ?? [];
  const latestWindow = { messages: latest, more: !!data?.more };
  const windows = earlier ? mergeWindows(earlier.windows, latestWindow) : latest.length ? [latestWindow] : [];
  const shown = windows.flatMap(w => w.messages);
  // Fill the newest unverified gap first, one page per explicit Earlier request.
  const cursor = [...windows].reverse().find(w => w.more)?.messages[0]?.id;
  const more = cursor !== undefined;
  const loadingEarlier = useRef<{ thread: number; rev: number } | null>(null);
  const [pagingThread, setPagingThread] = useState<{ thread: number; rev: number } | null>(null);
  const activeThread = useRef(thread?.id);
  useEffect(() => { activeThread.current = thread?.id; }, [thread?.id]);
  // Each poll joins the retained windows as it arrives; a long reconnect may leave a gap before the latest one.
  const [mergedPoll, setMergedPoll] = useState(data);
  if (data !== mergedPoll) {
    setMergedPoll(data);
    setOlder(current => !current || !data?.thread || current.thread !== data.thread.id ? null
      : { ...current, windows: mergeWindows(current.windows, data) });
  }

  async function loadEarlier() {
    if (!thread || cursor === undefined || activeThread.current !== thread.id) return;
    const rev = apiSessionRevision();
    if (loadingEarlier.current?.thread === thread.id && loadingEarlier.current.rev === rev) return;
    const request = { thread: thread.id, rev };
    loadingEarlier.current = request;
    // Start retaining the visible window before the request, not after its potentially delayed reply.
    setOlder(current => current?.thread === thread.id
      ? { ...current, windows: mergeWindows(current.windows, latestWindow) }
      : { thread: thread.id, windows });
    setPagingThread(request);
    const current = () => mounted.current && loadingEarlier.current === request &&
      activeThread.current === thread.id && rev === apiSessionRevision();
    try {
      const page = await api<Thread>(`/support/thread?before=${cursor}`);
      if (!current() || page.thread?.id !== thread.id) return;
      setOlder(previous => ({
        thread: thread.id, windows: mergeWindows(previous?.thread === thread.id ? previous.windows : windows, page, cursor),
      }));
      setPagingFailure(null);
    } catch (e) {
      if (current()) setPagingFailure({ thread: thread.id, rev, message: err(e) });
    } finally {
      if (mounted.current && loadingEarlier.current === request) {
        loadingEarlier.current = null;
        setPagingThread(null);
      }
    }
  }

  async function send() {
    const sent = draftRef.current;
    const body = sent.trim();
    if (!body || sending.current) return;
    const rev = apiSessionRevision();
    const seq = ++sendSeq.current;
    // Fence before the next render: two presses may observe the same old busy prop.
    const attempt = requestId.current?.body === body ? requestId.current : { body, id: newRequestId() };
    requestId.current = attempt;
    sending.current = true;
    setBusy(true); setFailure('');
    const withOrder = offerOrder && attach;
    try {
      const reply = await api<Thread>('/support/messages', { body, requestId: attempt.id,
        ...(lostItem ? { orderId, topic: 'lost_item' } : withOrder ? { orderId } : {}) });
      if (rev !== apiSessionRevision()) return;
      setData(reply);
      if (draftRef.current === sent) draftRef.current = '';
      setDraft(current => current === sent ? '' : current); // keep anything typed while it was sending
      requestId.current = null;
      haptic.success();
    } catch (e) {
      if (rev !== apiSessionRevision()) return;
      haptic.error();
      // The order could not be linked (not one of theirs any more): untick it so Send goes through without it.
      // The request id stays: if the first send was saved after all, the resend replays it instead of posting twice.
      if (withOrder && (e as { status?: number })?.status === 404) { setAttach(false); setFailure(c.supportOrderDropped); }
      else setFailure(err(e)); // the draft and its request id stay: Send again replays safely
    } finally {
      sending.current = false;
      // Same-user profile switches bump apiSessionRevision() without remounting SupportThread: always clear busy for the latest send.
      if (mounted.current && sendSeq.current === seq) setBusy(false);
    }
  }

  const composer = <View style={{ gap: space[2] }}>
    {offerOrder && <Check checked={attach} onChange={setAttach} label={fill(c.supportAttachOrder, { order: code(orderId) })} />}
    <Field label={c.supportMessage} value={draft} onChangeText={value => { draftRef.current = value; setDraft(value); }} placeholder={c.supportPlaceholder} multiline maxLength={1000} />
    <Button title={c.supportSend} icon="send" onPress={send} loading={busy} disabled={!draft.trim()} />
    <ErrorText>{failure}</ErrorText>
  </View>;

  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <Screen onRefresh={reload} footer={composer}>
    <Header title={c.supportInbox} back />
    <Txt style={{ marginBottom: space[3] }}>{c.supportIntro}</Txt>
    {captionOrder != null && <Txt variant="caption" style={{ marginBottom: space[2] }}>{fill(c.supportAboutOrder, { order: code(captionOrder) })}</Txt>}
    {!data ? (error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={3} />) : <Card>
      {more && <Button title={c.supportEarlier} variant="ghost" size="sm" loading={!!pagingThread && pagingThread.thread === thread?.id && pagingThread.rev === apiSessionRevision()} onPress={loadEarlier} />}
      <ErrorText>{pagingFailure && pagingFailure.thread === thread?.id && pagingFailure.rev === apiSessionRevision() ? pagingFailure.message : undefined}</ErrorText>
      {shown.length === 0 ? <Txt variant="caption">{c.supportEmpty}</Txt> : <View style={{ gap: space[2] }}>
        {shown.map(m => <View key={m.id} accessible style={[styles.bubble, {
          alignSelf: m.mine === rtl ? 'flex-start' : 'flex-end', backgroundColor: m.mine ? colors.actionSoft : palette.muted }]}>
          {m.fromStaff && <Txt variant="micro" style={{ color: palette.forest }}>{c.supportFromWind}</Txt>}
          {m.orderId != null && m.orderId !== captionOrder && <Txt variant="micro">{fill(c.supportAboutOrder, { order: code(m.orderId) })}</Txt>}
          <Txt selectable style={{ color: palette.ink }}>{isolate(m.body)}</Txt>
          <Txt variant="micro">{stamp(m.createdAt)}</Txt>
        </View>)}
      </View>}
      {thread?.status === 'closed' && <Txt variant="caption" style={{ marginTop: space[3] }}>{c.supportClosedNote}</Txt>}
    </Card>}
    <Button title={c.supportOtherWays} variant="ghost" icon="call-outline" onPress={() => router.push('/help')} />
    </Screen>
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  bubble: { maxWidth: '85%', borderRadius: radius.lg, paddingHorizontal: space[3], paddingVertical: space[2], gap: 2 },
});
