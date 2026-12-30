// Operations for shops (MER-07, MER-08, MER-09, ADM-05): approve an application, set the shop's minimum, fees and commission,
// renew the licence, pause, read the statement and record a payout with its reference. Payouts never exceed what Wind has
// received in cash for that shop's orders (the server's payable amount).
import { useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';
import { AdminActions, AdminDisclosure, AdminFields, AdminLine, AdminStatus, useAdminColumns } from '../../admin-layout';
import { api, errorCode, useApi } from '../../api';
import { newRequestId } from '../../booking';
import { useOnce } from '../../use-once';
import { city, isolate, licenceExpiryFromText, listSep, ltr, minorFromText, orderCode, tariffNumber, type Merchant, type Order } from '../../model';
import { Button, confirm, Empty, ErrorText, Field, fill, Header, Loading, Press, Row, Screen, Section, Txt, useCopy } from '../../ui';
import { SkeletonList } from '../../wind-kit';

type AdminMerchant = Merchant & { balanceAgorot: number; payableAgorot: number; updatedAt?: number };

export default function AdminMerchants() {
  const { c, language } = useCopy();
  const { data, error, reload } = useApi<{ merchants: AdminMerchant[] }>('/admin/merchants', 30_000);
  // DLV-12, DLV-13, DLV-22: the server's attention list (no captain, handover problem, locked pickup code, fault missing after two days).
  const attention = useApi<{ orders: Order[] }>('/admin/shop/attention', 30_000);
  const why = (o: Order) => o.shop?.handoverException && o.status === 'at_pickup' ? c.adminAttn_handover
    : ['accepted', 'preparing'].includes(o.shop?.state ?? '') && o.status !== 'on_hold' && o.status !== 'returned' ? c.adminAttn_late : o.status === 'searching' ? c.adminAttn_no_captain
    : o.status === 'on_hold' || o.status === 'returned' ? c.adminAttn_fault : c.adminAttn_locked;
  if (!data) return <Screen><Header title={c.adminShops} />{error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />}</Screen>;
  return <Screen onRefresh={reload}>
    <Header title={c.adminShops} />
    {!!attention.data?.orders.length && <>
      <Section title={c.adminShopAttention} />
      {attention.data.orders.map(o => <Press key={o.id} onPress={() => router.push(`/order/${o.id}`)} accessibilityLabel={[orderCode(o.id), o.shop?.merchantName, why(o)].filter(Boolean).join(listSep(language))}>
        <AdminLine>
          <Row gap={8} style={{ flexWrap: 'wrap' }}>
            <Txt variant="label">{ltr(orderCode(o.id))}</Txt>
            <Txt variant="caption" style={{ flex: 1, minWidth: 100 }}>{o.shop?.merchantName && isolate(o.shop.merchantName)}</Txt>
          </Row>
          <AdminStatus tone="wait">{why(o)}</AdminStatus>
        </AdminLine>
      </Press>)}
    </>}
    {!data.merchants.length && <Empty icon="storefront-outline" title={c.adminNoShops} />}
    {[...data.merchants].sort((a, b) => Number(b.status === 'pending' && !b.declined) - Number(a.status === 'pending' && !a.declined))
      .map(m => <MerchantRow key={m.id} merchant={m} onChange={reload} />)}
  </Screen>;
}

function MerchantRow({ merchant: m, onChange }: { merchant: AdminMerchant; onChange: () => void }) {
  const columns = useAdminColumns();
  const { c, language, money, err, rtl } = useCopy();
  const once = useOnce();
  const qm = rtl ? '\u061F' : '?';
  const [open, setOpen] = useState(m.status === 'pending' && !m.declined);
  const [baseUpdatedAt, setBaseUpdatedAt] = useState(m.updatedAt);
  const [min, setMin] = useState(String(m.minOrderAgorot / 100));
  const [fee, setFee] = useState(String(m.deliveryFeeAgorot / 100));
  const [service, setService] = useState(String(m.serviceFeeAgorot / 100));
  const [commission, setCommission] = useState(String((m.commissionBps ?? 0) / 100));
  const [expiry, setExpiry] = useState(m.licenceExpiresAt ? new Date(m.licenceExpiresAt).toISOString().slice(0, 10) : '');
  const [payout, setPayout] = useState('');
  const [reference, setReference] = useState('');
  const [payoutId, setPayoutId] = useState(newRequestId);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [declining, setDeclining] = useState<string | null>(null);
  const [today] = useState(() => Date.now());
  const syncFrom = (next: AdminMerchant) => {
    setBaseUpdatedAt(next.updatedAt);
    setMin(String(next.minOrderAgorot / 100));
    setFee(String(next.deliveryFeeAgorot / 100));
    setService(String(next.serviceFeeAgorot / 100));
    setCommission(String((next.commissionBps ?? 0) / 100));
    setExpiry(next.licenceExpiresAt ? new Date(next.licenceExpiresAt).toISOString().slice(0, 10) : '');
  };
  const save = (key: string, body: object) => once(async () => {
    setBusy(key); setError('');
    try {
      const payload = key === 'payout' ? body : { ...body, ...(baseUpdatedAt !== undefined ? { expectedUpdatedAt: baseUpdatedAt } : {}) };
      const saved = await api<AdminMerchant>(key === 'payout' ? `/admin/merchants/${m.id}/payout` : `/admin/merchants/${m.id}`, payload);
      if (key === 'payout') { setPayout(''); setReference(''); setPayoutId(newRequestId()); }
      else if (saved && typeof saved.minOrderAgorot === 'number') syncFrom(saved);
      onChange();
    } catch (e) { setError(err(e)); if (errorCode(e) === 'settings_changed') setOpen(false); onChange(); }
    finally { setBusy(''); }
  });
  // The owner reads the reason in their support conversation and can apply again at once, as a captain does.
  const decline = (reason: string) => once(async () => {
    setBusy('decline'); setError('');
    try { await api(`/admin/merchants/${m.id}/decline`, { reason, expectedUpdatedAt: baseUpdatedAt }); setDeclining(null); setOpen(false); }
    catch (e) { setError(err(e)); if (errorCode(e) === 'settings_changed') setOpen(false); }
    finally { setBusy(''); onChange(); }
  });
  const terms = () => {
    const values = { minOrderAgorot: minorFromText(min), deliveryFeeAgorot: minorFromText(fee), serviceFeeAgorot: minorFromText(service), commissionBps: Math.round(tariffNumber(commission) * 100) };
    const expiresAt = licenceExpiryFromText(expiry);
    // An empty commission field must block, not read as Number('') === 0 and approve the shop at 0% commission unseen.
    return commission.trim() !== '' && Object.values(values).every(v => Number.isSafeInteger(v) && v >= 0) && expiresAt > today ? { ...values, licenceExpiresAt: expiresAt } : null;
  };
  const termsNeeded = terms() ? undefined : c.adminShopTermsNeeded;
  const payoutAgorot = minorFromText(payout);
  // What the payout still lacks; an amount over the payable one already says so under its field.
  const payoutNeeds = !payout.trim() ? c.amount : !(payoutAgorot >= 1) ? c.err_invalid_amount
    : payoutAgorot <= m.payableAgorot && reference.trim().length < 2 ? c.adminShopReference : undefined;
  const statusTone = m.status === 'active' ? 'good' : m.status === 'pending' && !m.declined ? 'wait' : 'quiet';
  return <AdminLine>
    <Row gap={12} style={{ flexWrap: 'wrap' }}>
      <View style={{ flex: 1, minWidth: 160 }}>
        <Txt variant="title">{isolate(m.name)}</Txt>
        <Txt variant="caption">{c[`shopCat_${m.category}`]} · {city(m.city)[language]}</Txt>
      </View>
      {!open && <Txt variant="caption" style={columns ? { flex: 1 } : { width: '100%' }}>
        {fill(c.adminShopMoney, { b: money(m.balanceAgorot / 100), p: money(m.payableAgorot / 100) })}
      </Txt>}
      <AdminStatus tone={statusTone}>{m.declined ? c.profileState_rejected : c[`merchantStatus_${m.status}`]}</AdminStatus>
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
        {m.status === 'pending' && !m.declined && declining === null && <Button title={c.reject} variant="danger" label={`${c.reject}: ${m.name}`} disabled={!!busy} onPress={() => setDeclining('')} />}
        {m.status !== 'pending' && <Button title={c.save} loading={busy === 'save'} disabled={!terms() || !!busy} reason={termsNeeded}
          onPress={() => { const agreed = terms(); if (agreed) confirm(`${c.save} · ${c.adminShopTerms}: ${isolate(m.name)}${qm}`, () => void save('save', agreed), c.save, c.cancel, false); }} />}
        {m.status === 'active' && <Button title={c.adminShopPause} variant="outline" loading={busy === 'pause'} disabled={!!busy} onPress={() => confirm(`${c.adminShopPause}: ${isolate(m.name)}${qm}`, () => void save('pause', { status: 'paused' }), c.adminShopPause, c.cancel)} />}
        {m.status === 'paused' && <Button title={c.adminShopActivate} variant="soft" loading={busy === 'activate'} disabled={!terms() || !!busy} hint={termsNeeded /* Save, beside it, shows the same line */}
          onPress={() => { const agreed = terms(); if (agreed) confirm(`${c.adminShopActivate}: ${isolate(m.name)}${qm}`, () => void save('activate', { status: 'active', ...agreed }), c.adminShopActivate, c.cancel, false); }} />}
      </AdminActions>
      {declining !== null && <AdminFields>
        <Field label={c.proofResetReason} hint={c.declineReasonNote} value={declining} maxLength={500} disabled={!!busy} onChangeText={setDeclining} />
        <AdminActions>
          <Button title={c.reject} variant="danger" label={`${c.reject}: ${m.name}`} loading={busy === 'decline'} disabled={!!busy || declining.trim().length < 5} hint={busy ? undefined : c.proofResetReason}
            onPress={() => confirm(`${c.reject}: ${isolate(m.name)}${qm}`, () => void decline(declining.trim()), c.reject, c.cancel)} />
          <Button title={c.cancel} variant="ghost" disabled={!!busy} onPress={() => setDeclining(null)} />
        </AdminActions>
      </AdminFields>}
      {m.status !== 'pending' && <AdminLine style={{ borderBottomWidth: 0, paddingBottom: 0 }}>
        <Txt variant="title" header>{c.adminShopPayout}</Txt>
        <Txt variant="caption">{fill(c.adminShopPayable, { r: money(m.payableAgorot / 100) })}</Txt>
        <AdminFields pairs>
          <Field disabled={!!busy} label={c.amount} value={payout} onChangeText={setPayout} keyboardType="decimal-pad"
            error={payoutAgorot > m.payableAgorot && payoutAgorot >= 1 ? c.err_insufficient_balance : undefined} />
          <Field disabled={!!busy} label={c.adminShopReference} value={reference} onChangeText={setReference} maxLength={80} />
        </AdminFields>
        <AdminActions><Button title={c.adminShopRecordPayout} loading={busy === 'payout'} disabled={!(payoutAgorot >= 1) || payoutAgorot > m.payableAgorot || reference.trim().length < 2 || !!busy} reason={busy ? undefined : payoutNeeds}
          onPress={() => confirm(`${c.adminShopRecordPayout}: ${money(payoutAgorot / 100)} · ${isolate(m.name)}${qm}`, () => void save('payout', { amountAgorot: payoutAgorot, reference: reference.trim(), requestId: payoutId }), c.adminShopRecordPayout, c.cancel, false)} /></AdminActions>
      </AdminLine>}
    </View>}
    <ErrorText>{error}</ErrorText>
  </AdminLine>;
}
