// Wind Control · Support (SPEC-support-inbox.md): every conversation people start in the app, with the person and their
// order beside it, a reply box, close/reopen, and tags that roll up into improvements. On a desktop (WideContext) the
// list and the open conversation sit side by side; on a phone the conversation replaces the list until Back.
import { useContext, useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { AdminActions, AdminDisclosure, AdminLine, AdminStatus, AdminTabs, useAdminColumns } from '../../admin-layout';
import { api, useApi } from '../../api';
import { newRequestId } from '../../command-id';
import { useOnce } from '../../use-once';
import { aloud, city, isCity, isolate, ltr, orderCode } from '../../model';
import { useFormat } from '../../parts';
import {
  Badge, Button, Empty, ErrorText, Field, FilterChips, fill, haptic, Header, Loading, Press, Row, Screen, Txt, useCopy, WideContext,
} from '../../ui';
import { radius, sizes, space } from '../../theme';
import { themedStyles, useTheme } from '../../theme-context';
import { PersonRow, SkeletonList } from '../../wind-kit';

const TAGS = ['checkpoints', 'eta', 'pricing', 'captain', 'app_bug', 'payment', 'safety', 'other', 'lost_item'] as const;
type Tag = typeof TAGS[number];
type Person = { id: number; name: string; role: string; phone: string; orders?: number };
type Message = { id: number; fromStaff: boolean; mine: boolean; body: string; orderId: number | null; createdAt: number;
  senderId?: number | null; senderName?: string | null };
type Row_ = { id: number; status: 'open' | 'closed'; orderId: number | null; tags: Tag[]; updatedAt: number; person: Person; waiting: boolean;
  closedAt?: number | null; closedBy?: number | null; closedByName?: string | null; waitingSince?: number | null; dueAt?: number | null; overdue?: boolean;
  order: { id: number; service: string; status: string; from: string; to: string } | null;
  last: { body: string; fromStaff: boolean; createdAt: number } | null };
type Detail = { id: number; status: 'open' | 'closed'; orderId: number | null; tags: Tag[]; person: Person; messages: Message[]; more: boolean;
  closedAt?: number | null; closedBy?: number | null; closedByName?: string | null; waitingSince?: number | null; dueAt?: number | null; overdue?: boolean;
  order: { id: number; service: string; status: string; from: string; to: string; captain: string | null } | null };
const code = (id: number) => ltr(orderCode(id));

export default function AdminSupport() {
  const styles = useStyles();
  const { c, err, row, rtl, language } = useCopy();
  const wide = useAdminColumns();
  const town = (place: string) => isCity(place) ? city(place)[language] : place;
  const [status, setStatus] = useState<'open' | 'closed'>('open');
  const [tag, setTag] = useState<Tag | null>(null);
  const [showThemes, setShowThemes] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const query = `status=${status}${tag ? `&tag=${tag}` : ''}`;
  // "More conversations" widens one window (100 more each time) that every poll re-reads whole; each filter keeps its own.
  const [limits, setLimits] = useState<Record<string, number>>({});
  const limit = limits[query] ?? 100;
  const list = useApi<Row_[]>(`/admin/support?${query}&limit=${limit}`, 20_000);
  // While a wider window loads, keep showing the rows already on screen for this filter instead of a spinner.
  const [kept, setKept] = useState<{ query: string; rows: Row_[]; limit: number } | null>(null);
  const held = kept?.query === query ? kept : null;
  const rows = list.data ?? held?.rows ?? null;
  // Judged on the window actually on screen: a failed wider load keeps the button, and a retry asks for the same page again.
  const shownLimit = list.data ? limit : held?.limit ?? limit;
  const full = !!rows && rows.length === shownLimit;
  const loadMore = () => {
    if (rows) setKept({ query, rows, limit: shownLimit });
    setLimits(current => ({ ...current, [query]: shownLimit + 100 }));
  };
  // Improvements: what people raised in conversations active over the last 30 days. A theme filters the list.
  const themes = useApi<{ tag: Tag; count: number }[]>(`/admin/support/tags?status=${status}`, 60_000);

  const inbox = <View>
    <AdminTabs label={c.supportInbox} value={status} onChange={value => { setStatus(value); setTag(null); setSelected(null); }}
      items={[{ key: 'open', label: c.supportOpen }, { key: 'closed', label: c.supportClosed }]} />
    {(tag != null || !!themes.data?.some(t => t.count > 0)) && <View style={{ gap: space[2], marginBottom: space[3] }}>
      <AdminDisclosure label={tag == null ? c.supportTopics : `${c.supportTopics} · ${c[`tag_${tag}`]}`} open={showThemes} onPress={() => setShowThemes(open => !open)} />
      {showThemes && <>
        {status === 'closed' && <Txt variant="caption">{c.supportLast30Days}</Txt>}
        <FilterChips<'all' | Tag> label={c.supportTopics} value={tag ?? 'all'}
          items={[{ key: 'all', label: c.all }, ...(themes.data ?? []).filter(t => t.count > 0 || t.tag === tag).map(t => ({ key: t.tag, label: `${c[`tag_${t.tag}`]} · ${t.count}` }))]}
          onChange={next => { const picked = next === 'all' ? null : next; setTag(picked === tag ? null : picked); setSelected(null); }} />
      </>}
    </View>}
    {rows && list.error && <ErrorText>{err(list.error)}</ErrorText>}
    {!rows ? (list.error ? <Loading failed={!!list.error} onRetry={list.reload} error={list.error} /> : <SkeletonList rows={4} />)
      : rows.length === 0 ? <Empty icon="chatbubbles-outline" title={c.supportNone} />
      : <View>{rows.map(t => <InboxRow key={t.id} item={t} selected={t.id === selected} town={town} onPress={() => setSelected(t.id)} />)}
      {full && (shownLimit < 1000 ? <Button title={c.supportMoreConversations} variant="ghost" size="sm" onPress={loadMore} />
        : <Txt variant="caption">{c.supportListCap}</Txt>)}</View>}
  </View>;

  const changed = async () => { await Promise.all([list.reload(), themes.reload()]); };
  // Reply drafts live here, keyed by conversation, so switching threads or going Back keeps a half-typed reply until it is sent.
  const drafts = useRef<Record<number, string>>({});
  const conversation = selected != null && <Conversation key={selected} id={selected} drafts={drafts} onBack={wide ? undefined : () => setSelected(null)} onChanged={changed} />;
  // On a phone the conversation replaces the list; hardware Back returns to the list instead of leaving the Support tab.
  useEffect(() => {
    if (wide || selected == null) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { setSelected(null); return true; });
    return () => subscription.remove();
  }, [wide, selected]);

  if (wide) return <Screen onRefresh={changed}>
    <Header title={c.supportInbox} />
    <View style={[styles.split, { flexDirection: row }]}>
      <View style={styles.listPane}>{inbox}</View>
      <View style={[styles.threadPane, rtl ? { borderRightWidth: StyleSheet.hairlineWidth, paddingRight: space[6] }
        : { borderLeftWidth: StyleSheet.hairlineWidth, paddingLeft: space[6] }]}>
        {conversation || (!!rows?.length && <Txt variant="caption">{c.supportPick}</Txt>)}
      </View>
    </View>
  </Screen>;
  return <Screen onRefresh={changed}>
    {conversation || <><Header title={c.supportInbox} />{inbox}</>}
  </Screen>;
}

function Conversation({ id, onBack, onChanged, drafts }: { id: number; onBack?: () => void; onChanged: () => unknown; drafts: { current: Record<number, string> } }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, err, openLink, language } = useCopy();
  const columns = useContext(WideContext) && !onBack;
  const { stamp } = useFormat();
  const { data, error, setData, reload } = useApi<Detail>(`/admin/support/${id}`, 15_000);
  // Restore this thread's saved draft; every edit mirrors into the parent ref so a switch away and back keeps it.
  const [draftState, setDraftState] = useState(() => drafts.current[id] ?? '');
  const setDraft = (value: string | ((current: string) => string)) => setDraftState(current => {
    const next = typeof value === 'function' ? value(current) : value;
    drafts.current[id] = next;
    return next;
  });
  const draft = draftState;
  const [showTags, setShowTags] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState('');
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [older, setOlder] = useState<{ messages: Message[]; more: boolean } | null>(null);
  const requestId = useRef<string | null>(null);
  const once = useOnce();
  const town = (place: string) => isCity(place) ? city(place)[language] : place;

  async function act(name: string, path: string, body: object = {}): Promise<boolean> {
    const result = await once(async () => {
      setBusy(name); setFailure('');
      try { setData(await api<Detail>(path, body)); haptic.success(); onChanged(); return true; }
      catch (e) {
        haptic.error(); setFailure(err(e));
        if ((e as { status?: number })?.status === 409) void reload(); // a new message or a newer conversation: show it now
        return false;
      }
      finally { setBusy(null); }
    });
    return result === true;
  }
  async function reply() {
    const sent = draft;
    const body = sent.trim();
    if (!body) return;
    requestId.current ??= newRequestId();
    if (await act('reply', `/admin/support/${id}/reply`, { body, requestId: requestId.current })) {
      requestId.current = null;
      setDraft(current => current === sent ? '' : current); // keep anything typed while it was sending
    }
  }
  // A quick reply fills the box (or follows what is typed) to check and adjust before sending; it never claims something on its own.
  const quick = (text: string) => {
    const next = draft.trim() ? `${draft.trimEnd()} ${text}` : text;
    if (next.length > 1000) return; // the box holds 1000: a quick reply that does not fit changes nothing, and neither does the retry id
    setDraft(next); requestId.current = null;
  };
  const toggleTag = (tag: Tag) => data && act('tags', `/admin/support/${id}/tags`,
    { tags: data.tags.includes(tag) ? data.tags.filter(t => t !== tag) : [...data.tags, tag], expectedTags: data.tags });

  if (!data) return <View>
    {onBack && <Button title={c.back} variant="ghost" size="sm" onPress={onBack} />}
    {error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={3} />}
  </View>;
  const latest = data.messages;
  const shown = older ? [...older.messages.filter(m => !latest.some(l => l.id === m.id)), ...latest] : latest;
  const more = older ? older.more : data.more;
  async function loadEarlier() {
    if (!shown.length || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const page = await api<Detail>(`/admin/support/${id}?before=${shown[0]!.id}`);
      setOlder({ messages: [...page.messages, ...(older?.messages ?? [])], more: page.more });
    } catch (e) { setFailure(err(e)); } finally { setLoadingEarlier(false); }
  }
  return <View style={{ gap: space[3] }}>
    {!columns && <Header title={c.supportInbox} right={onBack && <Button title={c.back} variant="ghost" size="sm" onPress={onBack} />} />}
    {error && <ErrorText>{err(error)}</ErrorText>}
    <PersonRow
      title={`${c[data.person.role as 'customer'] ?? data.person.role} · ${fill(c.supportOrders, { n: data.person.orders ?? 0 })}`}
      name={data.person.name}
      initial={data.person.name}
      detail={data.person.phone ? ltr(data.person.phone) : undefined}
      onCall={data.person.phone ? () => openLink(`tel:${data.person.phone}`) : undefined}
      callLabel={`${c.call} ${data.person.name}`}
    />
    <ThreadMeta data={data} stamp={stamp} />
    {data.order && <OrderEvidence order={data.order} town={town} />}
    <View>
      {more && <Button title={c.supportEarlier} variant="ghost" size="sm" loading={loadingEarlier} disabled={loadingEarlier} onPress={loadEarlier} />}
      <View style={{ gap: space[2] }}>{shown.map(m => <MessageBubble key={m.id} message={m} threadOrderId={data.orderId} stamp={stamp} />)}</View>
    </View>
    <AdminActions>
      <Button title={c.supportQuickDelay} variant="ghost" size="sm" disabled={!!busy} onPress={() => quick(c.supportQuickDelayText)} />
      <Button title={c.supportQuickCall} variant="ghost" size="sm" disabled={!!busy} onPress={() => quick(c.supportQuickCallText)} />
    </AdminActions>
    <Field label={c.supportReply} value={draft} onChangeText={value => { setDraft(value); requestId.current = null; }} placeholder={c.supportReplyPlaceholder} multiline maxLength={1000} />
    <AdminActions>
      <Button title={c.supportSend} icon="send" loading={busy === 'reply'} disabled={!draft.trim() || !!busy} onPress={reply} />
      {data.status === 'open'
        ? <Button title={c.supportClose} variant="outline" icon="checkmark" loading={busy === 'close'} disabled={!!busy}
          onPress={() => act('close', `/admin/support/${id}/close`, { seen: latest.at(-1)?.id ?? 0 })} />
        : <Button title={c.supportReopen} variant="outline" loading={busy === 'reopen'} disabled={!!busy} onPress={() => act('reopen', `/admin/support/${id}/reopen`)} />}
    </AdminActions>
    <ErrorText>{failure}</ErrorText>
    <AdminDisclosure label={c.supportTags} open={showTags} onPress={() => setShowTags(open => !open)} />
    {showTags && <Row gap={space[2]} style={{ flexWrap: 'wrap' }}>{TAGS.map(tag => <Press key={tag} accessibilityRole="checkbox" accessibilityState={{ checked: data.tags.includes(tag) }}
      onPress={() => toggleTag(tag)} disabled={!!busy} style={[styles.tag, data.tags.includes(tag) && styles.tagOn]}>
      <Txt variant="label" style={{ color: data.tags.includes(tag) ? palette.onFill : palette.ink }}>{c[`tag_${tag}`]}</Txt>
    </Press>)}</Row>}
  </View>;
}

function InboxRow({ item: t, selected, town, onPress }: { item: Row_; selected: boolean; town: (place: string) => string; onPress: () => void }) {
  const styles = useStyles();
  const { c } = useCopy();
  const waitLabel = t.waiting ? (t.overdue ? c.supportOverdue : c.supportWaiting) : null;
  const routeText = t.order ? `${code(t.order.id)} · ${fill(c.routeFromTo, { from: town(t.order.from), to: town(t.order.to) })}` : null;
  return <Press onPress={onPress} accessibilityRole="button"
    accessibilityLabel={[t.person.name, waitLabel, selected ? c.supportSelected : null, t.last?.body].filter(Boolean).join('. ')}
    style={[styles.row, selected && styles.rowOn]}>
    <Row gap={space[2]} style={{ justifyContent: 'space-between' }}>
      <Txt variant="label" numberOfLines={1} style={{ flex: 1 }}>{isolate(t.person.name)}</Txt>
      {waitLabel && <AdminStatus tone={t.overdue ? 'error' : 'wait'}>{waitLabel}</AdminStatus>}
    </Row>
    <Txt variant="micro">{[c[t.person.role as 'customer'] ?? t.person.role, routeText].filter(Boolean).join(' · ')}</Txt>
    {t.last && <Txt variant="caption" numberOfLines={2}>{isolate(t.last.body)}</Txt>}
  </Press>;
}

function OrderEvidence({ order, town }: { order: NonNullable<Detail['order']>; town: (place: string) => string }) {
  const { c } = useCopy();
  const routeLabel = fill(c.routeFromTo, { from: town(order.from), to: town(order.to) });
  return <AdminLine>
    <Press accessibilityRole="link" accessibilityLabel={aloud(`${orderCode(order.id)} · ${routeLabel}`)}
      onPress={() => router.push(`/order/${order.id}`)}>
      <Row gap={space[2]} style={{ justifyContent: 'space-between' }}>
        <Txt variant="label" style={{ flex: 1 }}>{`${code(order.id)} · ${routeLabel}`}</Txt>
        <Badge label={c[order.status as 'completed'] ?? order.status} status={order.status as never} />
      </Row>
      {order.captain && <Txt variant="caption">{isolate(order.captain)}</Txt>}
    </Press>
  </AdminLine>;
}

function MessageBubble({ message: m, threadOrderId, stamp }: { message: Message; threadOrderId: number | null; stamp: (at: number) => string }) {
  const { colors, palette } = useTheme();
  const styles = useStyles();
  const { c, rtl } = useCopy();
  const author = m.senderName ? `${c.supportFromWind} · ${isolate(m.senderName)}` : c.supportFromWind;
  return <View accessible style={[styles.bubble, {
    alignSelf: m.fromStaff === rtl ? 'flex-start' : 'flex-end', backgroundColor: m.fromStaff ? colors.actionSoft : palette.muted }]}>
    {m.fromStaff && <Txt variant="micro" style={{ color: palette.forest }}>{author}</Txt>}
    {m.orderId != null && m.orderId !== threadOrderId && <Txt variant="micro">{fill(c.supportAboutOrder, { order: code(m.orderId) })}</Txt>}
    <Txt selectable style={{ color: palette.ink }}>{isolate(m.body)}</Txt>
    <Txt variant="micro">{stamp(m.createdAt)}</Txt>
  </View>;
}

function ThreadMeta({ data, stamp }: { data: Detail; stamp: (at: number) => string }) {
  const { c } = useCopy();
  if (data.status === 'closed') {
    const label = [c.supportClosed, data.closedByName && isolate(data.closedByName), data.closedAt != null && stamp(data.closedAt)].filter(Boolean).join(' · ');
    return <AdminStatus>{label}</AdminStatus>;
  }
  if (data.dueAt != null) {
    return <AdminStatus tone={data.overdue ? 'error' : 'wait'}>{`${data.overdue ? c.supportOverdue : c.supportWaiting} · ${stamp(data.dueAt)}`}</AdminStatus>;
  }
  return null;
}

const useStyles = themedStyles((palette, { colors }) => StyleSheet.create({
  split: { gap: space[6], alignItems: 'flex-start' },
  listPane: { width: '36%', maxWidth: 340 },
  threadPane: { flex: 1, minWidth: 0, alignSelf: 'stretch', borderColor: palette.line },
  row: { backgroundColor: palette.card, borderRadius: radius.sm, marginBottom: 2, paddingVertical: space[3], paddingHorizontal: space[4], gap: 2, minHeight: sizes.touchMin },
  rowOn: { backgroundColor: colors.actionSoft },
  bubble: { maxWidth: '85%', borderRadius: radius.lg, paddingHorizontal: space[3], paddingVertical: space[2], gap: 2 },
  tag: { minHeight: sizes.touchMin, paddingHorizontal: space[3], borderRadius: radius.md, borderWidth: 1, borderColor: palette.field, backgroundColor: palette.card, justifyContent: 'center' },
  tagOn: { backgroundColor: palette.forest, borderColor: palette.forest },
}));
