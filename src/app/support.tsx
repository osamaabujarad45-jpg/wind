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
const code = (id: number) => ltr(orderCode(id));

export default function SupportScreen() {
  const { me } = useSession();
  return <SupportThread key={me?.user.id ?? 'anon'} />;
}

function SupportThread() {
  const { colors, palette } = useTheme();
  const { c, err, rtl } = useCopy();
  const { stamp } = useFormat();
  const params = useLocalSearchParams<{ order?: string; draft?: string; topic?: string }>();
  const orderId = params.order && /^\d+$/.test(params.order) ? Number(params.order) : undefined;
  // TRK-11: a lost-item report always names its order (the server needs it to open the case and tell the captain).
  const lostItem = params.topic === 'lost_item' && orderId != null;
  const { data, error, reload, setData } = useApi<Thread>('/support/thread', 15_000);
  const [draft, setDraft] = useState(() => typeof params.draft === 'string' ? params.draft.slice(0, 500) : '');
  const [attach, setAttach] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  // Earlier pages, kept apart from the polled latest page; they belong to one conversation.
  const [older, setOlder] = useState<{ thread: number; messages: Message[]; more: boolean } | null>(null);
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
  const shown = earlier ? [...earlier.messages.filter(m => !latest.some(l => l.id === m.id)), ...latest] : latest;
  const more = earlier ? earlier.more : !!data?.more;
  const loadingEarlier = useRef<{ thread: number; rev: number } | null>(null);
  const [pagingThread, setPagingThread] = useState<number | null>(null);
  const activeThread = useRef(thread?.id);
  useEffect(() => { activeThread.current = thread?.id; }, [thread?.id]);

  async function loadEarlier() {
    if (!thread || !shown.length || !more || activeThread.current !== thread.id) return;
    const rev = apiSessionRevision();
    if (loadingEarlier.current?.thread === thread.id && loadingEarlier.current.rev === rev) return;
    const request = { thread: thread.id, rev };
    loadingEarlier.current = request;
    setPagingThread(thread.id);
    const current = () => mounted.current && loadingEarlier.current === request &&
      activeThread.current === thread.id && rev === apiSessionRevision();
    try {
      const page = await api<Thread>(`/support/thread?before=${shown[0]!.id}`);
      if (!current() || page.thread?.id !== thread.id) return;
      setOlder({ thread: thread.id, messages: [...page.messages, ...(earlier?.messages ?? [])], more: page.more });
    } catch (e) {
      if (current()) setFailure(err(e));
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
      {more && <Button title={c.supportEarlier} variant="ghost" size="sm" loading={pagingThread === thread?.id} onPress={loadEarlier} />}
      {shown.length === 0 ? <Txt variant="caption">{c.supportEmpty}</Txt> : <View style={{ gap: space[2] }}>
        {shown.map(m => <View key={m.id} accessible style={[styles.bubble, {
          alignSelf: m.mine === rtl ? 'flex-start' : 'flex-end', backgroundColor: m.mine ? colors.actionSoft : palette.muted }]}>
          {m.fromStaff && <Txt variant="micro" style={{ color: palette.forest }}>{c.supportFromWind}</Txt>}
          {m.orderId != null && m.orderId !== thread?.orderId && <Txt variant="micro">{fill(c.supportAboutOrder, { order: code(m.orderId) })}</Txt>}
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
