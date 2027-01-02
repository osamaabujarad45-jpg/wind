import { useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { AdminActions, AdminLine, AdminStatus, useAdminColumns } from '../../admin-layout';
import { api, useApi } from '../../api';
import { isolate, ltr, type Subscription } from '../../model';
import { useFormat } from '../../parts';
import { useOnce } from '../../use-once';
import { Button, confirm, Empty, ErrorText, fill, haptic, Header, Loading, Row, Screen, Txt, useCopy } from '../../ui';

export default function Subscriptions() {
  const columns = useAdminColumns();
  const { c, money, err } = useCopy();
  const { date } = useFormat();
  const { data, error, reload } = useApi<Subscription[]>('/admin/subscriptions', 30_000);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const list = useRef<ScrollView>(null);
  const once = useOnce();
  const fail = (message: string) => { setActionError(message); list.current?.scrollTo({ y: 0 }); };

  const decide = (sub: Subscription, action: 'activate' | 'reject') => once(async () => {
    setBusy(`${sub.id}${action}`);
    setActionError('');
    try {
      await api(`/admin/subscriptions/${sub.id}`, { action });
      haptic.success();
      await reload();
    } catch (e) {
      fail(err(e));
      await reload(); // another admin may have decided it while the confirmation was open
    } finally {
      setBusy(null);
    }
  });

  // A-03: a decision names who, which plan and how much before it is sent; activation is the admin confirming payment arrived.
  // A stacked second confirmation (two quick taps) can only send a decision the server's CAS already refuses.
  const review = (sub: Subscription, action: 'activate' | 'reject') => confirm(
    fill(action === 'activate' ? c.subActivateReview : c.subRejectReview, { n: sub.userName ?? '', p: sub.plan === 'plus' ? c.plusTitle : c.proTitle, a: money(sub.price) }),
    () => void decide(sub, action), action === 'activate' ? c.activate : c.reject, c.cancel, action === 'reject');

  return <Screen onRefresh={reload} scrollRef={list}>
    <Header title={c.subscriptions} />
    <ErrorText>{actionError || (data && error && err(error))}</ErrorText>
    {data?.some(sub => sub.status === 'pending') && <Txt variant="h2" header>{c.pendingSubs}</Txt>}
    {!data ? <Loading failed={!!error} onRetry={reload} error={error} /> : data.length === 0 ? <Empty icon="sparkles-outline" title={c.noSubscriptions} />
      : [...data].sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending')).map(sub => <AdminLine key={sub.id}>
        <Row gap={12} style={{ alignItems: columns ? 'center' : 'flex-start', flexWrap: 'wrap' }}>
          <View style={{ flex: 1, minWidth: 130 }}>
            <Txt variant="title">{isolate(sub.userName ?? '')}</Txt>
            <Txt variant="caption">{sub.userPhone && ltr(sub.userPhone)}</Txt>
          </View>
          <View style={{ flex: columns ? 1 : undefined, flexShrink: 1 }}>
            <Txt variant="label">{sub.plan === 'plus' ? c.plusTitle : c.proTitle} · {money(sub.price)}</Txt>
            <Txt variant="caption">{date(sub.createdAt)}</Txt>
          </View>
          <View style={columns ? { flex: 1.7 } : { width: '100%' }}>
            {sub.status === 'pending' ? <AdminActions>
              <Button title={c.activate} size="sm" label={`${c.activate}: ${sub.userName ?? ''}`} loading={busy === `${sub.id}activate`} disabled={busy !== null} onPress={() => review(sub, 'activate')} />
              <Button title={c.reject} size="sm" label={`${c.reject}: ${sub.userName ?? ''}`} variant="danger" loading={busy === `${sub.id}reject`} disabled={busy !== null} onPress={() => review(sub, 'reject')} />
            </AdminActions> : <AdminStatus tone={sub.status === 'active' ? 'good' : 'quiet'}>
              {sub.status === 'active' && sub.endsAt ? fill(c.subActive, { date: date(sub.endsAt) }) : c[sub.status]}
            </AdminStatus>}
          </View>
        </Row>
      </AdminLine>)}
  </Screen>;
}
