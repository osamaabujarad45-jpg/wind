// Operations for shops (MER-07, MER-08, MER-09, ADM-05): approve an application, set the shop's minimum, fees and commission,
// renew the licence, pause, read the statement and record a payout with its reference. Payouts never exceed what Wind has
// received in cash for that shop's orders (the server's payable amount).
import { useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { Switch, View, type ScrollView } from 'react-native';
import { AdminActions, AdminDisclosure, AdminFields, AdminLine, AdminStatus, AdminTabs, useAdminColumns } from '../../admin-layout';
import { api, errorCode, useApi } from '../../api';
import type { Copy } from '../../copy';
import { ShopMoneyRecovery } from '../../shop-money-recovery';
import { moneyDetail, validMoneyDetail } from '../../shop-money-rules';
import { useShopMoney, type ShopMoneyBook } from '../../use-shop-money';
import { useOnce } from '../../use-once';
import { aloud, city, isolate, licenceExpiryFromText, listSep, ltr, minorFromText, orderCode, serviceCities, tariffNumber, type Merchant, type Order } from '../../model';
import { Button, Choices, confirm, Empty, ErrorText, Field, fill, Header, Loading, Press, Row, Screen, Section, Txt, useCopy } from '../../ui';
import { SkeletonList } from '../../wind-kit';
import { kindOf } from '../../shop-art';
import { shopKinds } from '../../shop-kinds';
import { useFormat } from '../../parts';
import { useTheme } from '../../theme-context';

type AdminMerchant = Merchant & { balanceAgorot: number; payableAgorot: number; updatedAt?: number };
type AdminStatement = { balanceAgorot: number; payableAgorot: number; heldAgorot: number; entries: { id: number; orderId: number | null; kind: string; amountAgorot: number; createdAt: number; reference: string | null }[]; nextBefore?: number | null };

function shopWarnings(order: Order, c: Copy) {
  const shop = order.shop;
  const labels = shop?.cancelRequestedAt != null ? [c.adminAttn_request] : [];
  for (const flag of shop?.attention ?? []) labels.push(c[`adminAttn_${flag}`]);
  return labels.length ? labels : [legacyShopWarning(order, c)];
}

// Older servers return the queue without individual warning flags.
function legacyShopWarning(order: Order, c: Copy) {
  const shop = order.shop;
  if (shop?.handoverException && order.status === 'at_pickup') return c.adminAttn_handover;
  if (['on_hold', 'returned'].includes(order.status)) return c.adminAttn_fault;
  if (['accepted', 'preparing'].includes(shop?.state ?? '')) return c.adminAttn_late;
  return order.status === 'searching' ? c.adminAttn_no_captain : c.adminAttn_locked;
}

export default function AdminMerchants() {
  const { c, language, err } = useCopy();
  const { palette } = useTheme();
  const payouts = useShopMoney('payout');
  const list = useRef<ScrollView>(null);
  const checkRecord = () => list.current?.scrollTo({ y: 0, animated: false });
  const [filter, setFilter] = useState<'all' | 'pending' | 'active' | 'paused' | 'rejected'>('all');
  const { data, error, reload } = useApi<{ merchants: AdminMerchant[] }>(`/admin/merchants${filter === 'all' ? '' : `?status=${filter}`}`, 30_000);
  // DLV-12, DLV-13, DLV-22: the server's attention list (no captain, handover problem, locked pickup code, fault missing after two days).
  const attention = useApi<{ orders: Order[] }>('/admin/shop/attention', 30_000);
  const towns = useApi<{ towns: { city: string; enabled: boolean }[] }>('/admin/shop/towns', 30_000);
  const [townsOpen, setTownsOpen] = useState(false);
  const [townBusy, setTownBusy] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [ownerPhone, setOwnerPhone] = useState('');
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<'restaurant' | 'bakery' | 'sweets' | 'grocery' | 'other'>('restaurant');
  const [newCity, setNewCity] = useState('tulkarm');
  const [newError, setNewError] = useState('');
  const [townError, setTownError] = useState('');
  const [licenceNo, setLicenceNo] = useState('');
  const saveTown = async (cityName: string, enabled: boolean) => { setTownBusy(cityName); try { await api('/admin/shop/towns', { city: cityName, enabled }); await towns.reload(); } catch (e) { setTownError(err(e)); } finally { setTownBusy(null); } };
  const createShop = async () => { setNewError(''); try { const center = city(newCity as never); await api('/admin/merchants', { ownerPhone, name: newName, licenceNo: licenceNo.trim(), kind: newKind, city: newCity, point: { latitude: center.latitude, longitude: center.longitude } }); setNewOpen(false); setOwnerPhone(''); setNewName(''); setLicenceNo(''); await reload(); } catch (e) { setNewError(err(e)); } };
  const kindChoices = shopKinds.map(k => ({ key: k.key, label: language === 'ar' ? k.nameAr : k.nameEn }));
  const cityChoices = serviceCities.map(item => ({ key: item.id, label: city(item.id)[language] }));
  const header = <><Header title={c.adminShops} /><ShopMoneyRecovery book={payouts} onRecorded={reload} /></>;
  if (!data) return <Screen>{header}{error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />}</Screen>;
  const refresh = async () => { await Promise.all([reload(), attention.reload()]); };
  return <Screen onRefresh={refresh} scrollRef={list}>
    {header}
    <AdminTabs label={c.adminShops} value={filter} onChange={setFilter} items={[{ key: 'all', label: c.all }, { key: 'pending', label: c.merchantStatus_pending }, { key: 'active', label: c.merchantStatus_active }, { key: 'paused', label: c.merchantStatus_paused }, { key: 'rejected', label: c.adminShopRejected }]} />
    <AdminLine><AdminDisclosure label={c.adminShopTowns} open={townsOpen} onPress={() => setTownsOpen(value => !value)} />
      {townsOpen && (towns.data?.towns ?? []).map(town => <Row key={town.city} style={{ justifyContent: 'space-between', minHeight: 48 }}><Txt variant="label">{city(town.city as never)[language]}</Txt><Switch value={town.enabled} disabled={townBusy === town.city} accessibilityLabel={aloud(city(town.city as never)[language])} onValueChange={next => { void saveTown(town.city, next); }} trackColor={{ true: palette.forest, false: palette.field }} thumbColor={palette.card} /></Row>)}
      {townsOpen && !!towns.error && <ErrorText>{err(towns.error)}</ErrorText>}
      {townsOpen && !!townError && <ErrorText>{townError}</ErrorText>}
    </AdminLine>
    <AdminLine><AdminDisclosure label={c.adminShopNew} open={newOpen} onPress={() => setNewOpen(value => !value)} />
      {newOpen && <View style={{ gap: 8 }}><Field label={c.adminShopOwnerPhone} value={ownerPhone} onChangeText={setOwnerPhone} keyboardType="phone-pad" /><Field label={c.merchantLicence} value={licenceNo} onChangeText={setLicenceNo} /><Field label={c.name} value={newName} onChangeText={setNewName} /><Choices label={c.adminShopKind} value={newKind} onChange={value => setNewKind(value as typeof newKind)} items={kindChoices} /><Choices label={c.adminShopCity} value={newCity} onChange={value => setNewCity(value as typeof newCity)} items={cityChoices} /><Button title={c.adminShopNew} disabled={!ownerPhone.trim() || !newName.trim() || !licenceNo.trim()} onPress={() => { void createShop(); }} /><ErrorText>{newError}</ErrorText></View>}
    </AdminLine>
    {!!attention.error && <Loading failed error={attention.error} onRetry={attention.reload} />}
    {!!attention.data?.orders.length && <>
      <Section title={c.adminShopAttention} />
      {attention.data.orders.map(o => {
        const labels = shopWarnings(o, c);
        const name = [orderCode(o.id), o.shop?.merchantName, ...labels].filter(Boolean).join(listSep(language));
        return <Press key={o.id} onPress={() => router.push(`/order/${o.id}`)} accessibilityLabel={name}>
          <AdminLine>
            <Row gap={8} style={{ flexWrap: 'wrap' }}>
              <Txt variant="label">{ltr(orderCode(o.id))}</Txt>
              <Txt variant="caption" style={{ flex: 1, minWidth: 100 }}>{o.shop?.merchantName && isolate(o.shop.merchantName)}</Txt>
            </Row>
            {labels.map(label => <AdminStatus key={label} tone="wait">{label}</AdminStatus>)}
          </AdminLine>
        </Press>;
      })}
    </>}
    {!data.merchants.length && <Empty icon="storefront-outline" title={c.adminNoShops} />}
    {[...data.merchants].sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending'))
      .map(m => <MerchantRow key={`${payouts.key}.${m.id}`} merchant={m} onChange={reload} payouts={payouts} checkRecord={checkRecord} />)}
  </Screen>;
}

type MerchantRowProps = { merchant: AdminMerchant; onChange: () => void; payouts: ShopMoneyBook; checkRecord: () => void };

function MerchantRow({ merchant: m, onChange, payouts, checkRecord }: MerchantRowProps) {
  const columns = useAdminColumns();
  const { c, language, money, err, rtl } = useCopy();
  const { date } = useFormat();
  const kindChoices = shopKinds.map(k => ({ key: k.key, label: language === 'ar' ? k.nameAr : k.nameEn }));
  const cityChoices = serviceCities.map(item => ({ key: item.id, label: city(item.id)[language] }));
  const once = useOnce();
  const qm = rtl ? '\u061F' : '?';
  const [open, setOpen] = useState(m.status === 'pending' && !m.rejectedAt);
  const [identityOpen, setIdentityOpen] = useState(false);
  const statement = useApi<AdminStatement>(open ? `/admin/merchants/${m.id}/statement?limit=20` : null, 30_000);
  const [baseUpdatedAt, setBaseUpdatedAt] = useState(m.updatedAt);
  const [min, setMin] = useState(String(m.minOrderAgorot / 100));
  const [fee, setFee] = useState(String(m.deliveryFeeAgorot / 100));
  const [service, setService] = useState(String(m.serviceFeeAgorot / 100));
  const [commission, setCommission] = useState(String((m.commissionBps ?? 0) / 100));
  const [expiry, setExpiry] = useState(m.licenceExpiresAt ? new Date(m.licenceExpiresAt).toISOString().slice(0, 10) : '');
  useStatementRefresh(payouts.result, m.id, open, statement.reload);
  const payoutDraft = usePayoutDraft(payouts.result, m.id);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [identityName, setIdentityName] = useState(m.name);
  const [identityKind, setIdentityKind] = useState(m.kind ?? 'other');
  const [identityCity, setIdentityCity] = useState(m.city);
  const [identityLat, setIdentityLat] = useState(String(m.point.latitude));
  const [identityLng, setIdentityLng] = useState(String(m.point.longitude));
  const [today] = useState(() => Date.now());
  const syncFrom = (next: AdminMerchant) => {
    setBaseUpdatedAt(next.updatedAt);
    setMin(String(next.minOrderAgorot / 100));
    setFee(String(next.deliveryFeeAgorot / 100));
    setService(String(next.serviceFeeAgorot / 100));
    setCommission(String((next.commissionBps ?? 0) / 100));
    setExpiry(next.licenceExpiresAt ? new Date(next.licenceExpiresAt).toISOString().slice(0, 10) : '');
    setIdentityName(next.name);
    setIdentityKind(next.kind ?? 'other');
    setIdentityCity(next.city);
    setIdentityLat(String(next.point.latitude));
    setIdentityLng(String(next.point.longitude));
  };
  const save = (key: string, body: object) => once(async () => {
    setBusy(key); setError('');
    try {
      const payload = { ...body, ...(baseUpdatedAt !== undefined ? { expectedUpdatedAt: baseUpdatedAt } : {}) };
      const saved = await api<AdminMerchant>(`/admin/merchants/${m.id}`, payload);
      if (saved && typeof saved.minOrderAgorot === 'number') syncFrom(saved);
      onChange();
    } catch (e) { setError(err(e)); if (errorCode(e) === 'settings_changed') setOpen(false); onChange(); }
    finally { setBusy(''); }
  });
  const terms = () => {
    const values = { minOrderAgorot: minorFromText(min), deliveryFeeAgorot: minorFromText(fee), serviceFeeAgorot: minorFromText(service), commissionBps: Math.round(tariffNumber(commission) * 100) };
    const expiresAt = licenceExpiryFromText(expiry);
    // An empty commission field must block, not read as Number('') === 0 and approve the shop at 0% commission unseen.
    return commission.trim() !== '' && Object.values(values).every(v => Number.isSafeInteger(v) && v >= 0) && expiresAt > today ? { ...values, licenceExpiresAt: expiresAt } : null;
  };
  const termsNeeded = terms() ? undefined : c.adminShopTermsNeeded;
  const recordPayout = (amountAgorot: number, detail: string) => once(async () => {
    setBusy('payout'); setError('');
    try {
      await payouts.submit({ kind: 'payout', targetId: m.id, shopName: m.name, amountAgorot, detail });
      checkRecord();
      onChange();
    } finally { setBusy(''); }
  });
  const statusTone = m.status === 'active' ? 'good' : m.status === 'pending' ? 'wait' : 'quiet';
  const reject = async () => { setBusy('reject'); setError(''); try { await api(`/admin/merchants/${m.id}/reject`, { reason: rejectReason.trim() }); onChange(); } catch (e) { setError(err(e)); } finally { setBusy(''); } };
  const saveIdentity = async () => { setBusy('identity'); setError(''); try { await api(`/admin/merchants/${m.id}/identity`, { name: identityName, kind: identityKind, city: identityCity, point: { latitude: Number(identityLat), longitude: Number(identityLng) } }); onChange(); } catch (e) { setError(err(e)); } finally { setBusy(''); } };
  return <AdminLine>
    <Row gap={12} style={{ flexWrap: 'wrap' }}>
      <View style={{ flex: 1, minWidth: 160 }}>
        <Txt variant="title">{isolate(m.name)}</Txt>
        <Txt variant="caption">{language === 'ar' ? kindOf(m).nameAr : kindOf(m).nameEn} · {city(m.city)[language]}</Txt>
      </View>
      {!open && <Txt variant="caption" style={columns ? { flex: 1 } : { width: '100%' }}>
        {fill(c.adminShopMoney, { b: money(m.balanceAgorot / 100), p: money(m.payableAgorot / 100) })}
      </Txt>}
      <AdminStatus tone={m.rejectedAt ? 'error' : statusTone}>{m.rejectedAt ? c.adminShopRejected : c[`merchantStatus_${m.status}`]}</AdminStatus>
      <AdminDisclosure label={open ? c.hide : c.manage} accessibilityLabel={`${open ? c.hide : c.manage} · ${m.name}`} open={open} onPress={() => { if (!open) syncFrom(m); setOpen(!open); }} />
    </Row>
    {open && <View style={{ gap: 8 }}>
      <Txt variant="caption" selectable>{[m.ownerPhone, m.licenceNo].filter((value): value is string => !!value).map(ltr).join(' · ')}</Txt>
      <Txt variant="caption">{m.status === 'pending'
        ? fill(c.adminShopMoney, { b: money(m.balanceAgorot / 100), p: money(m.payableAgorot / 100) })
        : `${c.merchantBalance} · ${money(m.balanceAgorot / 100)}`}</Txt>
      <Section title={c.adminShopTerms} />
      <AdminFields>
        <Field disabled={!!busy} label={c.adminShopMin} value={min} onChangeText={setMin} keyboardType="decimal-pad" />
        <Field disabled={!!busy} label={c.adminShopFee} value={fee} onChangeText={setFee} keyboardType="decimal-pad" />
        <Field disabled={!!busy} label={c.adminShopService} value={service} onChangeText={setService} keyboardType="decimal-pad" />
        <Field disabled={!!busy} label={c.adminShopCommission} value={commission} onChangeText={setCommission} keyboardType="decimal-pad" />
        <Field disabled={!!busy} label={c.merchantExpiry} value={expiry} onChangeText={setExpiry} placeholder="2027-12-31" maxLength={10} />
      </AdminFields>
      <AdminActions>
        {m.status === 'pending' && <Button title={c.adminShopApprove} loading={busy === 'approve'} disabled={!terms() || !!busy} reason={termsNeeded}
          onPress={() => { const agreed = terms(); if (agreed) confirm(`${c.adminShopApprove}: ${isolate(m.name)}${qm}`, () => void save('approve', { status: 'active', ...agreed }), c.adminShopApprove, c.cancel, false); }} />}
        {m.status !== 'pending' && <Button title={c.save} loading={busy === 'save'} disabled={!terms() || !!busy} reason={termsNeeded}
          onPress={() => { const agreed = terms(); if (agreed) confirm(`${c.save} · ${c.adminShopTerms}: ${isolate(m.name)}${qm}`, () => void save('save', agreed), c.save, c.cancel, false); }} />}
        {m.status === 'active' && <Button title={c.adminShopPause} variant="outline" loading={busy === 'pause'} disabled={!!busy} onPress={() => confirm(`${c.adminShopPause}: ${isolate(m.name)}${qm}`, () => void save('pause', { status: 'paused' }), c.adminShopPause, c.cancel)} />}
        {m.status === 'paused' && <Button title={c.adminShopActivate} variant="soft" loading={busy === 'activate'} disabled={!terms() || !!busy} hint={termsNeeded /* Save, beside it, shows the same line */}
          onPress={() => { const agreed = terms(); if (agreed) confirm(`${c.adminShopActivate}: ${isolate(m.name)}${qm}`, () => void save('activate', { status: 'active', ...agreed }), c.adminShopActivate, c.cancel, false); }} />}
      </AdminActions>
      {m.status === 'pending' && <AdminLine><AdminDisclosure label={c.shopDecline} open={rejectOpen} onPress={() => setRejectOpen(value => !value)} />
        {rejectOpen && <View style={{ gap: 8 }}><Field label={c.adminShopRejectWhy} value={rejectReason} onChangeText={setRejectReason} multiline maxLength={300} /><Button title={c.shopDecline} variant="danger" loading={busy === 'reject'} disabled={rejectReason.trim().length < 5 || !!busy} onPress={() => { void reject(); }} /></View>}
      </AdminLine>}
      <AdminDisclosure label={c.adminShopIdentity} open={identityOpen} onPress={() => setIdentityOpen(value => !value)} />
      {identityOpen && <>
        <AdminFields><Field label={c.name} value={identityName} onChangeText={setIdentityName} /><Choices label={c.adminShopKind} value={identityKind} onChange={value => setIdentityKind(value as typeof identityKind)} items={kindChoices} /><Choices label={c.adminShopCity} value={identityCity} onChange={value => { const next = value as typeof identityCity; const center = city(next as never); setIdentityCity(next); setIdentityLat(String(center.latitude)); setIdentityLng(String(center.longitude)); }} items={cityChoices} /></AdminFields>
        <Button title={c.save} variant="outline" loading={busy === 'identity'} disabled={!!busy} onPress={() => { void saveIdentity(); }} />
      </>}
      {statement.data && <AdminStatementView key={`${m.id}:${statement.data.entries[0]?.id ?? 'empty'}:${statement.data.balanceAgorot}`} merchantId={m.id} data={statement.data} c={c} money={money} date={date} onError={setError} err={err} />}
      {payouts.needsRecovery(m.id) ? <Button title={c.cashCheckRecord} onPress={checkRecord} variant="outline" />
        : m.status !== 'pending' && <PayoutForm merchant={m} payouts={payouts} draft={payoutDraft} busy={busy} record={recordPayout} />}
    </View>}
    <ErrorText>{error}</ErrorText>
  </AdminLine>;
}

function useStatementRefresh(result: ShopMoneyBook['result'], merchantId: number, open: boolean, reload: () => void) {
  useEffect(() => {
    if (!open || result?.state !== 'recorded') return;
    if (result.command.targetId === merchantId) void reload();
  }, [merchantId, open, reload, result]);
}

function payoutRecorded(result: ShopMoneyBook['result'], draft: { merchantId: number; payout: string; reference: string }) {
  if (result?.state !== 'recorded') return false;
  const { command } = result;
  if (command.targetId !== draft.merchantId) return false;
  if (command.amountAgorot !== minorFromText(draft.payout)) return false;
  return command.detail === moneyDetail(draft.reference);
}

// The merchant row is keyed by session and shop. Its disclosure may unmount
// the form while a draft, an interrupted submission or its receipt is open.
function usePayoutDraft(result: ShopMoneyBook['result'], merchantId: number) {
  const [payout, setPayout] = useState('');
  const [reference, setReference] = useState('');
  if (payoutRecorded(result, { merchantId, payout, reference })) {
    setPayout('');
    setReference('');
  }
  return { payout, setPayout, reference, setReference };
}

type PayoutProps = Pick<MerchantRowProps, 'merchant' | 'payouts'> & {
  draft: ReturnType<typeof usePayoutDraft>;
  busy: string;
  record: (amountAgorot: number, detail: string) => Promise<void>;
};

function payoutRequirement(c: Copy, payout: string, amount: number, detail: string) {
  if (!payout.trim()) return c.amount;
  if (!(amount >= 1)) return c.err_invalid_amount;
  if (!validMoneyDetail(detail, 'payout')) return c.adminShopReference;
}

function PayoutForm({ merchant: m, payouts, draft, busy, record }: PayoutProps) {
  const { c, money, rtl } = useCopy();
  const { payout, setPayout, reference, setReference } = draft;
  const amount = minorFromText(payout);
  const detail = moneyDetail(reference);
  const error = amount > Math.max(m.payableAgorot, 0) ? c.err_insufficient_balance : undefined;
  const needs = payoutRequirement(c, payout, amount, detail);
  const waiting = !payouts.ready || !!payouts.busy || !!busy;
  const save = async () => { await record(amount, detail); };
  const ask = () => confirm(`${c.adminShopRecordPayout}: ${money(amount / 100)} · ${isolate(m.name)} · ${isolate(detail)}${rtl ? '\u061F' : '?'}`,
    save, c.adminShopRecordPayout, c.cancel, false);
  return <AdminLine style={{ borderBottomWidth: 0, paddingBottom: 0 }}>
    <Txt variant="title" header>{c.adminShopPayout}</Txt>
    <Txt variant="caption">{fill(c.adminShopPayable, { r: money(m.payableAgorot / 100) })}</Txt>
    <AdminFields pairs>
      <Field disabled={!!busy} label={c.amount} value={payout} onChangeText={setPayout} keyboardType="decimal-pad" error={error} />
      <Field disabled={!!busy} label={c.adminShopReference} value={reference} onChangeText={setReference} maxLength={80} />
    </AdminFields>
    <AdminActions><Button title={c.adminShopRecordPayout} loading={busy === 'payout'} disabled={waiting || !!needs || !!error}
      reason={waiting ? c.loadingState : needs} onPress={ask} /></AdminActions>
  </AdminLine>;
}

function AdminStatementView({ merchantId, data, c, money, date, onError, err }: {
  merchantId: number; data: AdminStatement; c: Record<string, string>; money: (value: number) => string; date: (value: number) => string; onError: (message: string) => void; err: (error: unknown) => string;
}) {
  const [entries, setEntries] = useState(data.entries);
  const [nextBefore, setNextBefore] = useState(data.nextBefore);
  const [busy, setBusy] = useState(false);
  const loadMore = async () => {
    if (busy || nextBefore == null) return;
    setBusy(true);
    try {
      const page = await api<AdminStatement>(`/admin/merchants/${merchantId}/statement?before=${nextBefore}&limit=20`);
      setEntries(previous => [...previous, ...page.entries]);
      setNextBefore(page.nextBefore);
    } catch (error) {
      onError(err(error));
    } finally {
      setBusy(false);
    }
  };
  return <AdminLine>
    <Txt variant="title" header>{c.merchantStatement}</Txt>
    <Txt variant="caption">{fill(c.merchantPayable, { r: money(data.payableAgorot / 100) })}</Txt>
    {data.heldAgorot > 0 && <Txt variant="caption">{fill(c.merchantHeld, { r: money(data.heldAgorot / 100) })}</Txt>}
    {entries.map(entry => <Row key={entry.id} style={{ justifyContent: 'space-between', minHeight: 40 }}>
      <Txt variant="caption">{[date(entry.createdAt), c[`ledger_${entry.kind}`] ?? entry.kind, entry.orderId ? ltr(orderCode(entry.orderId)) : entry.reference ? isolate(entry.reference) : null].filter(Boolean).join(' · ')}</Txt>
      <Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>{money(entry.amountAgorot / 100)}</Txt>
    </Row>)}
    {nextBefore != null && <Button title={c.loadMore} variant="outline" loading={busy} onPress={() => { void loadMore(); }} />}
  </AdminLine>;
}
