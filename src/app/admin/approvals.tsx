// Wind Control · Approvals: every decision waiting on staff in one place (owner brief 22 Nov: a desktop admin view to manage
// the app, support messages and user approvals). Captains and plan requests are decided here with the same calls and
// confirmations as the Users and Plans tabs; a shop needs its fees and commission set first, so its row opens the Shops tab.
import { useRef, useState } from 'react';
import { router } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { AdminActions, AdminFields, AdminLine, useAdminColumns } from '../../admin-layout';
import { CaptainFacts } from '../../captain-papers-card';
import { api, useApi } from '../../api';
import { city, isCity, isolate, ltr, type Merchant, type Subscription, type User } from '../../model';
import { useFormat } from '../../parts';
import { useSession } from '../../session';
import { useOnce } from '../../use-once';
import { Button, confirm, Empty, Field, fill, haptic, Header, Loading, Row, Screen, Txt, useCopy } from '../../ui';
import { Banner, SkeletonList } from '../../wind-kit';

export default function Approvals() {
  const { c, err, money, language, rtl } = useCopy();
  const { date } = useFormat();
  const { me } = useSession();
  const shop = !!me?.capabilities?.enabledServices?.includes('shop');
  const columns = useAdminColumns();
  const decisionRow = { flexWrap: 'wrap', alignItems: columns ? 'center' : 'flex-start' } as const;
  const drivers = useApi<User[]>('/admin/users?q=&role=driver&review=captains', 30_000);
  const plans = useApi<Subscription[]>('/admin/subscriptions', 30_000);
  const shops = useApi<{ merchants: Merchant[] }>(shop ? '/admin/merchants?status=pending' : null, 30_000);
  const placeSuggestions = useApi<{ suggestions: { id: number }[] }>('/admin/place-suggestions?status=pending', 30_000);
  const stats = useApi<{ pendingDrivers: number; pendingSubscriptions: number }>('/admin/stats', 30_000);
  const list = useRef<ScrollView>(null);
  const once = useOnce();
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [declining, setDeclining] = useState<{ id: number; reason: string; approval: NonNullable<User['captainApproval']> } | null>(null);

  // Oldest request first: whoever has waited longest is answered first.
  const waitingDrivers = (drivers.data ?? []).filter(u => u.status === 'pending').sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  const waitingPlans = (plans.data ?? []).filter(s => s.status === 'pending').sort((a, b) => a.createdAt - b.createdAt);
  const waitingShops = (shops.data?.merchants ?? []).filter(m => m.status === 'pending');
  const waitingPlaces = placeSuggestions.data?.suggestions ?? [];
  const anyLoaded = !!drivers.data || !!plans.data || !!shops.data || !!placeSuggestions.data;
  const ready = !!drivers.data && !!plans.data;
  // Shop tables not created yet (service_unavailable) means no shop applications, not an error.
  const shopMissing = shops.error === 'service_unavailable'; // useApi errors are the server's code
  const shopError = shop && !shops.data && !shopMissing ? shops.error : undefined;
  // "Nothing is waiting" only once the shop and places lists have answered too (or failed, which then shows their error).
  const shopSettled = !shop || !!shops.data || !!shops.error;
  const placesError = !placeSuggestions.data ? placeSuggestions.error : undefined;
  const placesSettled = !!placeSuggestions.data || !!placeSuggestions.error;
  const loadError = drivers.error ?? plans.error;
  // The lists are capped at 200 rows: say so when the count is larger, instead of hiding the rest.
  const moreDrivers = Math.max(0, (stats.data?.pendingDrivers ?? 0) - waitingDrivers.length);
  const morePlans = Math.max(0, (stats.data?.pendingSubscriptions ?? 0) - waitingPlans.length);
  const reload = async () => { await Promise.all([drivers.reload(), plans.reload(), stats.reload(), placeSuggestions.reload(), ...(shop ? [shops.reload()] : [])]); };
  const town = (place: string) => isCity(place) ? city(place)[language] : place;

  const decide = (key: string, path: string, body: object) => once(async () => {
    if (busy) return;
    setBusy(key); setFailure(null);
    try { await api(path, body); haptic.success(); setDeclining(null); }
    catch (e) {
      haptic.error();
      setFailure(e);
      setDeclining(null);
      list.current?.scrollTo({ y: 0 });
    }
    finally { await reload(); setBusy(null); }
  });
  const approveDriver = (u: User) => confirm(fill(c.approvalConfirm, { name: isolate(u.name) }),
    () => void decide(`driver${u.id}`, `/admin/users/${u.id}/approve`, u.captainApproval
      ? { expectedApplicationId: u.captainApproval.applicationId, expectedRevision: u.captainApproval.revision, expectedState: u.captainApproval.state } : { expectedStatus: u.status }), c.approve, c.cancel, false);
  // A refusal says why, and the applicant reads it in their support conversation; they can apply again at once.
  const declineDriver = (u: User) => {
    if (declining?.id !== u.id) return;
    const { approval } = declining, reason = declining.reason.trim();
    if (!reason) return;
    confirm(`${c.reject}: ${isolate(u.name)}${rtl ? '\u061F' : '?'}`, () => void decide(`decline${u.id}`, `/admin/users/${u.id}/decline`,
      { reason, expectedApplicationId: approval.applicationId, expectedRevision: approval.revision }), c.reject, c.cancel);
  };
  // A-03, as on the Plans tab: the decision names who, which plan and how much before it is sent.
  const decidePlan = (s: Subscription, action: 'activate' | 'reject') => confirm(
    fill(action === 'activate' ? c.subActivateReview : c.subRejectReview, { n: isolate(s.userName ?? ''), p: s.plan === 'plus' ? c.plusTitle : c.proTitle, a: money(s.price) }),
    () => void decide(`plan${s.id}${action}`, `/admin/subscriptions/${s.id}`, { action }), action === 'activate' ? c.activate : c.reject, c.cancel, action === 'reject');

  const total = waitingDrivers.length + waitingPlans.length + waitingShops.length + waitingPlaces.length;
  const problem = failure || loadError || shopError || placesError;
  return <Screen onRefresh={reload} scrollRef={list}>
    {/* Plans has no phone tab: its link stays here whatever is pending */}
    <Header title={c.approvalsTitle} />
    <AdminActions><Button title={c.approvalsAllPlans} variant="ghost" size="sm" onPress={() => router.navigate('/admin/subscriptions')} /></AdminActions>
    {!!problem && <Banner icon="alert-circle-outline" tone="problem" role="alert" text={err(problem)} />}
    {(!anyLoaded && !ready) || (total === 0 && (!ready || !shopSettled || !placesSettled || !!shopError || !!placesError)) ? ((loadError || shopError || placesError) ? <Loading failed onRetry={reload} /> : <SkeletonList rows={4} />) : total === 0 ? <Empty icon="checkmark-done-outline" title={c.approvalsNone} /> : <View style={{ gap: 8 }}>
      {waitingDrivers.length > 0 && <>
        <Row gap={8} style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
          <Txt variant="h2" header style={{ flexShrink: 1 }}>{c.pendingDrivers} · {waitingDrivers.length}</Txt>
          <Button title={c.approvalsAllUsers} variant="ghost" size="sm" onPress={() => router.navigate('/admin/users')} />
        </Row>
        {moreDrivers > 0 && <Txt variant="caption">{fill(c.approvalsMore, { n: moreDrivers })}</Txt>}
        {waitingDrivers.map(u => <AdminLine key={`d${u.id}`}>
          <Row gap={12} style={decisionRow}>
            <View style={{ flex: 1, minWidth: 130 }}>
              <Txt variant="title">{isolate(u.name)}</Txt>
              <Txt variant="caption">{[u.phone, u.plate].filter((value): value is string => !!value).map(ltr).join(' · ')}</Txt>
            </View>
            <View style={columns ? { flex: 1 } : { width: '100%' }}>
              {u.vehicle && <Txt variant="label">{c[u.vehicle]}</Txt>}
              <CaptainFacts user={u} />
              {u.createdAt != null && <Txt variant="caption">{fill(c.approvalsSince, { date: date(u.createdAt) })}</Txt>}
            </View>
            <AdminActions>
              <Button title={c.approve} size="sm" label={`${c.approve}: ${u.name}`} loading={busy === `driver${u.id}`} disabled={!!busy} onPress={() => approveDriver(u)} />
              {u.captainApproval?.state === 'under_review' && declining?.id !== u.id && <Button title={c.reject} size="sm" label={`${c.reject}: ${u.name}`} variant="danger" disabled={!!busy}
                onPress={() => setDeclining({ id: u.id, reason: '', approval: u.captainApproval! })} />}
            </AdminActions>
          </Row>
          {declining?.id === u.id && <AdminFields>
            <Field label={c.proofResetReason} hint={c.declineReasonNote} value={declining.reason} maxLength={500} disabled={!!busy} onChangeText={reason => setDeclining({ ...declining, reason })} />
            <AdminActions>
              <Button title={c.reject} size="sm" label={`${c.reject}: ${u.name}`} variant="danger" loading={busy === `decline${u.id}`} disabled={!!busy || declining.reason.trim().length < 5} hint={busy ? undefined : c.proofResetReason}
                onPress={() => declineDriver(u)} />
              <Button title={c.cancel} size="sm" label={`${c.cancel}: ${u.name}`} variant="ghost" disabled={!!busy} onPress={() => setDeclining(null)} />
            </AdminActions>
          </AdminFields>}
        </AdminLine>)}
      </>}
      {waitingPlans.length > 0 && <>
        <Txt variant="h2" header style={{ marginTop: 16 }}>{c.pendingSubs} · {waitingPlans.length}</Txt>
        {morePlans > 0 && <Txt variant="caption">{fill(c.approvalsMore, { n: morePlans })}</Txt>}
        {waitingPlans.map(s => <AdminLine key={`p${s.id}`}>
          <Row gap={12} style={decisionRow}>
            <View style={{ flex: 1, minWidth: 140 }}>
              <Txt variant="title">{isolate(s.userName ?? '')}</Txt>
              <Txt variant="caption">{s.userPhone && ltr(s.userPhone)}</Txt>
            </View>
            <View style={columns ? { flex: 1 } : { flexShrink: 1 }}>
              <Txt variant="label">{s.plan === 'plus' ? c.plusTitle : c.proTitle} · {money(s.price)}</Txt>
              <Txt variant="caption">{fill(c.approvalsSince, { date: date(s.createdAt) })}</Txt>
            </View>
            <View style={columns ? { flex: 1.3 } : { width: '100%' }}>
              <AdminActions>
                <Button title={c.activate} size="sm" label={`${c.activate}: ${s.userName ?? ''}`} loading={busy === `plan${s.id}activate`} disabled={!!busy} onPress={() => decidePlan(s, 'activate')} />
                <Button title={c.reject} size="sm" label={`${c.reject}: ${s.userName ?? ''}`} variant="danger" loading={busy === `plan${s.id}reject`} disabled={!!busy} onPress={() => decidePlan(s, 'reject')} />
              </AdminActions>
            </View>
          </Row>
        </AdminLine>)}
      </>}
      {waitingShops.length > 0 && <>
        <Txt variant="h2" header style={{ marginTop: 16 }}>{c.approvalsShops} · {waitingShops.length}</Txt>
        {waitingShops.map(m => <AdminLine key={`s${m.id}`}>
          <Row gap={12} style={decisionRow}>
            <View style={{ flex: 1, minWidth: 130 }}>
              <Txt variant="title">{isolate(m.name)}</Txt>
              <Txt variant="caption">{town(m.city)}</Txt>
            </View>
            <Button title={c.approvalsShopTerms} size="sm" label={`${c.approvalsShopTerms}: ${m.name}`} variant="outline" icon="storefront-outline" onPress={() => router.navigate('/admin/merchants')} />
          </Row>
        </AdminLine>)}
      </>}
      {waitingPlaces.length > 0 && <>
        <Txt variant="h2" header>{c.placeSuggestTitle} · {waitingPlaces.length}</Txt>
        <Button title={c.placeSuggestPending} variant="outline" icon="map-outline" onPress={() => router.navigate('/admin/places' as never)} />
      </>}
    </View>}
  </Screen>;
}
