// One shop order, for the shop (MER-01, MER-03, DLV-04..08, DLV-13): accept with preparation minutes or decline with a reason,
// start preparing, record each weighed line's actual weight, substitute or remove a missing item (the customer's choice decides
// whether they are asked), record the packing, then mark ready and show the pickup code to the captain, large and digit by digit.
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { api, useApi } from '../../../api';
import { serverNow } from '../../../api-clock';
import { prepNow } from '../../../merchant-schedule';
import { assessWeight } from '../../../merchant-input';
import { useOnce } from '../../../use-once';
import { isolate, lineAgorot, ltr, merchantRejects, type Merchant, type MerchantItem, type Order, type ShopLine } from '../../../model';
import { useFormat } from '../../../parts';
import { qtyLabel, shopAcceptDeadline, shopAcceptable, shopExtensionLabel, ShopLines, useCountdown } from '../../../shop-ui';
import { BoundedFooter, Button, Card, Check, Choices, confirm, ErrorText, Field, fill, Header, ListRow, Loading, Reason, Row, Screen, Section, Stepper, Txt, useCopy } from '../../../ui';
import { useTheme } from '../../../theme-context';
import { SkeletonCard, SkeletonList } from '../../../wind-kit';
import { MAX_BATCH_CHANGES, priceItemWithVariants, unitRange, type VariantSelection } from '../../../shop-variants';
import { ShopItemSheet } from '../../../shop-item-sheet';

export default function MerchantOrder() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // The route is reused when the shop opens a different order, so remounting by id resets every local editor cleanly
  // without render-phase setState or a stale frame from the previous order.
  return <MerchantOrderDetail key={`merchant-order-${id}`} id={id} />;
}

function MerchantOrderDetail({ id }: { id: string }) {
  const { palette } = useTheme();
  const { c, language, money, rtl, err } = useCopy();
  const { time } = useFormat();
  const { data: order, error, reload, setData } = useApi<Order>(`/orders/${Number(id)}`, 10_000);
  const catalogue = useApi<{ items: MerchantItem[] }>('/merchant/catalogue');
  const mine = useApi<{ merchant: Merchant | null }>('/merchant');
  const [prepChoice, setPrep] = useState<number | null>(null);
  // The usual time plus a running rush: what the server would use too.
  const shop = mine.data?.merchant;
  const savedPrep = shop ? prepNow(shop.prepMinutes, shop.busyExtraMinutes ?? 0, shop.busyUntil ?? 0, serverNow()) : undefined;
  const prep = prepChoice ?? savedPrep ?? 20;
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reject, setReject] = useState<(typeof merchantRejects)[number] | null>(null); // never pre-selected: the reason decides DLV-23 money
  const [busy, setBusy] = useState('');
  const [failure, setFailure] = useState<{ action: string; message: string } | null>(null);
  const requestFailure = failure && ['accept', 'extend', 'reject'].includes(failure.action) ? failure : null;
  // A weight, substitute or remove failure belongs to the line editor that sent it (w12, s12, r12), not to the Ready area.
  const lineFailure = (action: string) => failure?.action === action ? failure.message : undefined;
  const actionError = requestFailure || /^[wsr]\d+$/.test(failure?.action ?? '') ? undefined : failure?.message;
  const [editing, setEditing] = useState<number | null>(null);
  const [grams, setGrams] = useState('');
  const [substitute, setSubstitute] = useState<string>('');
  const [substituteVariants, setSubstituteVariants] = useState<VariantSelection[]>([]);
  const [substituteQty, setSubstituteQty] = useState(1000);
  const [substituteSheet, setSubstituteSheet] = useState<{ item: MerchantItem; lineId: number } | null>(null);
  type BatchDraft = { lineId: number; itemId: number; qtyMilli: number; variants: VariantSelection[]; nameAr: string; nameEn: string; toAgorot: number };
  const [batchDraft, setBatchDraft] = useState<Record<number, BatchDraft>>({});
  const [packing, setPacking] = useState<{ sealed: boolean; lineIds: number[] }[]>([{ sealed: true, lineIds: [] }]);
  const idRef = useRef(id);
  useEffect(() => { idRef.current = id; }, [id]);
  const inFlightFor = useRef<string | null>(null);
  useEffect(() => {
    const valid = new Set((order?.shop?.lines ?? []).filter(l => !l.removed).map(l => l.id));
    setBatchDraft(prev => {
      const next = Object.fromEntries(Object.entries(prev).filter(([lineId]) => valid.has(Number(lineId))));
      return Object.keys(next).length === Object.keys(prev).length ? prev : next;
    });
  }, [order?.shop?.lines]);
  const acceptDeadline = shopAcceptDeadline(order);
  const clock = useCountdown(acceptDeadline, c.merchantAcceptLeft, c.shopAcceptExpired, c.merchantAcceptTimeout, order?.shop?.shopAcceptUntil);
  if (!order?.shop) return <Screen><Header title={c.merchantMode} back />{error ? <Loading failed onRetry={reload} /> : <><SkeletonCard /><SkeletonList rows={3} decorative /></>}</Screen>;
  const s = order.shop;
  const live = s.lines.filter(l => !l.removed);
  const liveIds = new Set(live.map(l => l.id));
  const prunePacking = (bags: { sealed: boolean; lineIds: number[] }[], valid: Set<number>) =>
    bags.map(p => ({ sealed: p.sealed, lineIds: p.sealed ? [] : p.lineIds.filter(lineId => valid.has(lineId)) }));
  const cleanPacking = prunePacking(packing, liveIds);
  async function act(key: string, path: string, body: object = {}) {
    if (busy || inFlightFor.current === id) return;
    const sentId = id;
    inFlightFor.current = sentId;
    setBusy(key); setFailure(null);
    try {
      const updated = await api<Order>(path, body);
      if (idRef.current !== sentId) return;
      setData(updated);
      if (updated.shop) {
        const valid = new Set(updated.shop.lines.filter(l => !l.removed).map(l => l.id));
        setPacking(prev => prunePacking(prev, valid));
      }
      setEditing(null); setGrams(''); setSubstitute(''); setSubstituteVariants([]); setSubstituteSheet(null);
      if (key === 'batch') setBatchDraft({});
    }
    catch (e) { if (idRef.current === sentId) setFailure({ action: key, message: err(e) }); }
    finally {
      if (inFlightFor.current === sentId) inFlightFor.current = null;
      if (idRef.current === sentId) setBusy('');
    }
  }
  const code = `W-${String(order.id).padStart(5, '0')}`;
  const name = (l: Pick<ShopLine, 'nameAr' | 'nameEn'>) => language === 'ar' ? l.nameAr : l.nameEn;
  const missingWeight = live.filter(l => l.byWeight && l.finalAgorot == null);
  const askFirstLive = live.filter(l => l.policy === 'ask_first');
  const batchMode = askFirstLive.length > 1;
  const draftItems = Object.values(batchDraft);
  const selectedReplacement = (catalogue.data?.items ?? []).find(i => i.id === Number(substitute));
  const selectedPriced = selectedReplacement
    ? priceItemWithVariants(selectedReplacement.priceAgorot, selectedReplacement.variantGroups ?? [], substituteVariants)
    : null;
  const quantityFor = (line: ShopLine, item: MerchantItem) => item.byWeight
    ? Math.min(50_000, Math.max(250, line.qtyMilli))
    : Math.min(99_000, Math.max(1000, Math.round(line.qtyMilli / 1000) * 1000));
  const draftFor = (line: ShopLine, item: MerchantItem, variants: VariantSelection[], qtyMilli: number): BatchDraft | null => {
    const priced = priceItemWithVariants(item.priceAgorot, item.variantGroups ?? [], variants);
    if (!priced.ok) return null;
    return { lineId: line.id, itemId: item.id, qtyMilli, variants, nameAr: item.nameAr, nameEn: item.nameEn, toAgorot: lineAgorot(priced.unitAgorot, qtyMilli) };
  };
  const batchBody = draftItems.slice(0, MAX_BATCH_CHANGES).map(d => ({ lineId: d.lineId, substituteItemId: d.itemId, qtyMilli: d.qtyMilli, ...(d.variants.length ? { variants: d.variants } : {}) }));
  const packingOk = cleanPacking.length > 0 && (cleanPacking.some(p => p.sealed) || live.every(l => cleanPacking.some(p => !p.sealed && p.lineIds.includes(l.id))));
  const readyReason = s.change ? c.err_change_pending : missingWeight.length ? fill(c.merchantWeighFirst, { items: missingWeight.map(name).join(language === 'ar' ? '، ' : ', ') }) : !packingOk ? c.err_packing_required : '';
  const step = order.status === 'cancelled' ? (s.cancelReason ? c[`shopCancel_${s.cancelReason}`] : c.cancelled)
    : order.status === 'returning' ? c.merchantReturning : order.status === 'returned' ? c.returned
    : s.change ? c.merchantWaitingCustomer : s.state ? c[`merchantState_${s.state}`] : c.merchantStateNew;
  const requested = acceptDeadline !== null;
  const acceptable = shopAcceptable(order, clock.now);
  const requestOpen = requested && clock.left > 0;
  const footer = s.state === 'accepted' && <>
    <Txt variant="label">{ltr(code)}</Txt>
    <Button title={c.merchantStartPreparing} icon="construct-outline" loading={busy === 'prep'} disabled={!!busy} onPress={() => act('prep', `/merchant/orders/${order.id}/preparing`)} />
  </>;
  const weightDisplay = (g: number) => g >= 100
    ? `${qtyLabel(g, true, c)} (${g} ${c.merchantGramsUnit})`
    : `${g} ${c.merchantGramsUnit}`;
  return <Screen onRefresh={reload} footer={footer && <BoundedFooter><ErrorText>{actionError}</ErrorText>{footer}</BoundedFooter>}>
    <Header title={ltr(code)} back />
    <Txt variant="label" style={{ marginBottom: 12 }}>{step}</Txt>
    {!!error && <ErrorText>{err(error)}</ErrorText>}
    {!footer && !requested && s.state !== 'preparing' && <ErrorText>{actionError}</ErrorText>}
    {s.office && <Card>
      <Section title={c.officeTitle} />
      <Txt>{s.office.closed
        ? fill(s.office.closed.action === 'collected' ? c.officeShopCollectedAt : c[`officeClosed_${s.office.closed.action}`], { t: time(s.office.closed.at) })
        : fill(c.officeUntil, { t: time(s.office.until) })}</Txt>
    </Card>}
    {(requested || requestFailure) && <View style={{ marginBottom: 20, gap: 8 }}>
      {requested && !requestOpen && <Txt>{c.shopAcceptExpired}</Txt>}
      {requestOpen &&
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <View style={{ flexGrow: 1, flexBasis: 136 }}>
            <Txt variant="caption">{c.merchantAcceptLeft}</Txt>
            <Txt variant="display">{ltr(clock.text)}</Txt>
          </View>
          {!s.acceptExtended && <Button title={shopExtensionLabel(c, s.acceptExtensionMinutes)} variant="outline" loading={busy === 'extend'} disabled={!!busy}
            onPress={() => act('extend', `/merchant/orders/${order.id}/extend`)} />}
        </Row>}
      {requestFailure?.action === 'extend' && <ErrorText>{requestFailure.message}</ErrorText>}
      {requestOpen && <>
        <Txt variant="caption">{c.merchantAcceptTimeout}</Txt>
        {!acceptable && <Reason>{c.err_shop_paused}</Reason>}
        <Row style={{ marginTop: 8, flexWrap: 'wrap', justifyContent: 'space-between' }}>
          <Txt variant="label" style={{ flexShrink: 1 }}>{c.merchantPrepMinutes}</Txt>
          <Stepper value={prep} min={1} max={180} step={5} label={c.merchantPrepMinutes} onChange={setPrep} disabled={!!busy} />
        </Row>
      </>}
      {/* Accept stays in reach of the countdown (A11Y-08) and still follows the amount it confirms: while a request is shown the
          basket totals sit here, above it, instead of after the items. */}
      <ShopLines order={order} totalsOnly />
      {requestOpen && acceptable && <Button title={c.merchantAccept} icon="checkmark" loading={busy === 'accept'} disabled={!!busy}
        onPress={() => act('accept', `/merchant/orders/${order.id}/accept`, shop || prepChoice !== null ? { prepMinutes: prep } : {})} />}
      {/* Outside the open request: a refusal that lands as the clock runs out stays readable. */}
      {requestFailure?.action === 'accept' && <ErrorText>{requestFailure.message}</ErrorText>}
      {(requestOpen || requestFailure?.action === 'reject') && <View style={{ borderTopWidth: 1, borderTopColor: palette.line }}>
        {requestOpen && <>
          <ListRow icon="close-outline" label={rejectOpen ? c.merchantRejectWhy : c.merchantReject} expanded={rejectOpen} disabled={!!busy} onPress={() => setRejectOpen(!rejectOpen)} />
          {rejectOpen && <View style={{ gap: 8 }}>
            <Choices label={c.merchantRejectWhy} value={reject ?? ''} onChange={k => setReject(k || null)} disabled={!!busy}
              items={merchantRejects.map(k => ({ key: k, label: c[`merchantReject_${k}`] }))} />
            <Button title={c.merchantReject} variant="danger" loading={busy === 'reject'} disabled={!reject || !!busy} reason={reject ? undefined : c.merchantRejectChoose}
              onPress={() => reject && confirm(c.merchantRejectConfirm, () => act('reject', `/merchant/orders/${order.id}/reject`, { reason: reject }), c.merchantReject, c.cancel)} />
          </View>}
        </>}
        {requestFailure?.action === 'reject' && <ErrorText>{requestFailure.message}</ErrorText>}
      </View>}
    </View>}
    {s.handoverException && s.state === 'preparing' && <Card tone="warn"><Txt>{fill(c.merchantFixHandover, { problem: c[`handover_${s.handoverException}`] })}</Txt></Card>}
    <View style={{ marginBottom: 20 }}>
      <Section title={c.shopItems} />
      {batchMode && !s.change && <Card tone="warn" style={{ marginBottom: 8, gap: 8 }}>
        <Txt variant="label">{c.merchantQuestion}</Txt>
        {draftItems.map(d => {
          const source = live.find(l => l.id === d.lineId);
          const replacement = language === 'ar' ? d.nameAr : d.nameEn;
          const sourceName = source ? name(source) : '';
          const from = source?.finalAgorot ?? source?.estimateAgorot ?? 0;
          const difference = d.toAgorot - from;
          return <Row key={d.lineId} style={{ alignItems: 'center', gap: 8 }}>
            <Txt style={{ flex: 1 }}>{`${isolate(sourceName)} → ${isolate(replacement)} · ${ltr(`${difference >= 0 ? '+' : ''}${money(difference / 100)}`)}`}</Txt>
            <Button title={c.merchantRemoveQuestion} size="sm" variant="ghost" disabled={!!busy} onPress={() => setBatchDraft(prev => { const next = { ...prev }; delete next[d.lineId]; return next; })} />
          </Row>;
        })}
        <Button title={c.merchantSendQuestion} size="sm" icon="send-outline" loading={busy === 'batch'} disabled={!draftItems.length || draftItems.length > MAX_BATCH_CHANGES || !!busy}
          onPress={() => act('batch', `/merchant/orders/${order.id}/changes/batch`, { changes: batchBody })} />
        <ErrorText>{lineFailure('batch')}</ErrorText>
      </Card>}
      {live.map(l => {
        const weight = editing === l.id && l.byWeight ? assessWeight(grams, l.qtyMilli, l.unitAgorot) : null;
        const orderedHint = weight ? fill(c.merchantWeightOrdered, { qty: weightDisplay(l.qtyMilli), p: money(l.estimateAgorot / 100) }) : '';
        const actualText = weight?.state === 'valid'
          ? fill(weight.outlier ? c.merchantWeightOutlier : c.merchantWeightActual, { qty: weightDisplay(weight.grams), p: money(weight.priceAgorot / 100) })
          : '';
        return <View key={l.id} style={{ borderTopWidth: 1, borderTopColor: palette.line, paddingVertical: 8 }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Txt style={{ flex: 1 }}>{`${rtl ? '\u200f' : '\u200e'}${isolate(name(l))} ${qtyLabel(l.qtyMilli, l.byWeight, c)}`}</Txt>
          <Txt style={{ writingDirection: 'ltr' }}>{money((l.finalAgorot ?? l.estimateAgorot) / 100)}</Txt>
        </Row>
        {s.state === 'preparing' && !s.change && editing !== l.id && <View style={{ alignItems: 'flex-start' }}>
          <Button title={c.merchantEditLine} variant="ghost" icon="create-outline" label={fill(c.merchantEditLineOf, { item: name(l) })} disabled={!!busy} onPress={() => { setEditing(l.id); setGrams(''); setSubstitute(''); setSubstituteVariants([]); setSubstituteQty(1000); setFailure(null); }} />
        </View>}
        {editing === l.id && <View style={{ marginTop: 8, gap: 8 }}>
          {/* The customer's own rule for a missing item. Beside the item it read as an order to the shop. */}
          <Txt variant="label">{`${c.shopIfMissing}: ${c[`shopPolicy_${l.policy}`]}`}</Txt>
          {weight && <>
            <Field label={fill(c.merchantActualWeight, { item: name(l) })} value={grams}
              onChangeText={setGrams}
              placeholder={String(l.qtyMilli)} hint={orderedHint}
              error={weight.state === 'invalid' ? c.merchantWeightRange : undefined} keyboardType="number-pad" disabled={!!busy} />
            {weight.state === 'valid' && <View accessibilityLiveRegion="polite">
              <Txt variant="caption" style={weight.outlier ? { color: palette.warn } : undefined}>{actualText}</Txt>
            </View>}
            <Button title={c.merchantSaveWeight} size="sm" variant="outline" disabled={weight.state !== 'valid' || !!busy} loading={busy === `w${l.id}`}
              onPress={() => {
                if (weight.state !== 'valid') return;
                const run = () => act(`w${l.id}`, `/merchant/orders/${order.id}/lines/${l.id}`, { weightGrams: weight.grams });
                if (weight.outlier) confirm(actualText, run, c.merchantSaveWeight, c.cancel, false);
                else void run();
              }} />
            <ErrorText>{lineFailure(`w${l.id}`)}</ErrorText>
          </>}
          {l.policy !== 'remove' && <>
            <Txt variant="label" style={{ marginTop: 6 }}>{c.merchantSubstitute}</Txt>
            <Choices label={c.merchantSubstitute} value={substitute} onChange={key => {
              const chosen = (catalogue.data?.items ?? []).find(i => i.id === Number(key));
              setSubstitute(key); setSubstituteVariants([]);
              if (chosen) {
                const qty = quantityFor(l, chosen);
                setSubstituteQty(qty);
                if (chosen.variantGroups?.length) setSubstituteSheet({ item: chosen, lineId: l.id });
              }
            }} disabled={!!busy}
              items={(catalogue.data?.items ?? []).filter(i => i.available && i.id !== l.itemId && unitRange(i.priceAgorot, i.variantGroups ?? []) !== null).map(i => ({ key: String(i.id), label: `${isolate(name(i))} ${money(i.priceAgorot / 100)}` }))} />
            {!!selectedReplacement && selectedReplacement.variantGroups?.length && selectedPriced?.ok && <Txt variant="caption">{fill(c.merchantChosenPrice, { p: money(lineAgorot(selectedPriced.unitAgorot, substituteQty) / 100) })}</Txt>}
            {!!catalogue.error && <><ErrorText>{err(catalogue.error)}</ErrorText><Button title={c.retry} variant="ghost" disabled={!!busy} onPress={catalogue.reload} /></>}
            <Button title={l.policy === 'ask_first' && batchMode ? c.merchantAddQuestion : l.policy === 'ask_first' ? c.merchantAskCustomer : c.merchantSubstituteSave} size="sm" variant="outline"
              disabled={!substitute || (selectedReplacement?.variantGroups?.length ? !selectedPriced?.ok : false) || !!busy} loading={busy === `s${l.id}`}
              onPress={() => {
                const chosen = (catalogue.data?.items ?? []).find(i => i.id === Number(substitute));
                if (!chosen) return;
                const qtyMilli = substituteQty || quantityFor(l, chosen);
                if (l.policy === 'ask_first' && batchMode) {
                  const draft = draftFor(l, chosen, substituteVariants, qtyMilli);
                  if (!draft || (draftItems.length >= MAX_BATCH_CHANGES && !batchDraft[l.id])) return;
                  setBatchDraft(prev => ({ ...prev, [l.id]: draft }));
                  setEditing(null); setSubstitute(''); setSubstituteVariants([]); setFailure(null);
                  return;
                }
                act(`s${l.id}`, `/merchant/orders/${order.id}/lines/${l.id}`, { substituteItemId: Number(substitute), qtyMilli, ...(substituteVariants.length ? { variants: substituteVariants } : {}) });
              }} />
            <ErrorText>{lineFailure(`s${l.id}`)}</ErrorText>
          </>}
          <Button title={c.merchantRemoveLine} size="sm" variant="danger" disabled={!!busy} loading={busy === `r${l.id}`}
            onPress={() => confirm(fill(c.merchantRemoveConfirm, { item: name(l) }), () => act(`r${l.id}`, `/merchant/orders/${order.id}/lines/${l.id}`, { remove: true }), c.merchantRemoveLine, c.cancel)} />
          <ErrorText>{lineFailure(`r${l.id}`)}</ErrorText>
          <Button title={c.cancel} size="sm" variant="ghost" disabled={!!busy} onPress={() => { setEditing(null); setGrams(''); setSubstitute(''); setSubstituteVariants([]); setSubstituteSheet(null); setFailure(null); }} />
        </View>}
      </View>; })}
    </View>
    {substituteSheet && <ShopItemSheet item={substituteSheet.item} canAdd={!busy} initialQtyMilli={substituteQty}
      onAdd={(variants, qty) => { setSubstituteVariants(variants); setSubstituteQty(qty); setSubstituteSheet(null); }} onClose={() => setSubstituteSheet(null)} />}
    {s.state === 'preparing' && <View style={{ marginBottom: 20 }}>
      <Section title={c.merchantPacking} />
      <Txt variant="caption">{c.merchantPackingHint}</Txt>
      {cleanPacking.map((p, i) => <View key={i} style={{ marginTop: 8 }}>
        <Choices label={fill(c.merchantPackageN, { n: i + 1 })} value={p.sealed ? 'sealed' : 'open'} disabled={!!busy}
          onChange={k => setPacking(cleanPacking.map((x, j) => j === i ? { sealed: k === 'sealed', lineIds: k === 'sealed' ? [] : x.lineIds } : x))}
          items={[{ key: 'sealed', label: fill(c.merchantSealed, { n: i + 1 }) }, { key: 'open', label: fill(c.merchantOpenBag, { n: i + 1 }) }]} />
        {!p.sealed && live.map(l => <Check key={l.id} label={isolate(name(l))} checked={p.lineIds.includes(l.id)} disabled={!!busy}
          onChange={checked => setPacking(cleanPacking.map((x, j) => j === i ? { ...x, lineIds: checked ? [...x.lineIds, l.id] : x.lineIds.filter(y => y !== l.id) } : x))} />)}
      </View>)}
      <Row style={{ marginTop: 8, flexWrap: 'wrap' }}>
        <Button title={c.merchantAddPackage} size="sm" variant="outline" disabled={!!busy} onPress={() => setPacking([...cleanPacking, { sealed: true, lineIds: [] }])} />
        {cleanPacking.length > 1 && <Button title={c.merchantRemovePackage} size="sm" variant="ghost" disabled={!!busy} onPress={() => setPacking(cleanPacking.slice(0, -1))} />}
      </Row>
      <View style={{ marginTop: 12 }}>
        <ErrorText>{actionError}</ErrorText>
        <Button title={c.merchantReady} icon="bag-check-outline" loading={busy === 'ready'} disabled={!!readyReason || !!busy} reason={readyReason || undefined}
          onPress={() => act('ready', `/merchant/orders/${order.id}/ready`, { packages: cleanPacking })} />
      </View>
    </View>}
    {!(requested || requestFailure) && <View style={{ marginBottom: 16 }}><ShopLines order={order} totalsOnly /></View>}
    {s.pickupCode && (s.state === 'ready' || order.status === 'at_pickup') && <Card tone="olive">
      <Txt variant="label">{c.merchantShowCode}</Txt>
      <Txt variant="h1" selectable accessibilityLabel={fill(c.merchantCodeSpoken, { code: s.pickupCode.split('').join(' ') })} style={{ writingDirection: 'ltr', letterSpacing: 8, textAlign: 'center' }}>{s.pickupCode}</Txt>
    </Card>}
    {s.returnCode && !order.driverTrackingEnded && <Card tone="muted">
      <Txt variant="label">{c.merchantReturnCode}</Txt>
      <Txt variant="h1" selectable accessibilityLabel={fill(c.merchantCodeSpoken, { code: s.returnCode.split('').join(' ') })} style={{ writingDirection: 'ltr', letterSpacing: 8, textAlign: 'center' }}>{s.returnCode}</Txt>
    </Card>}
    {['completed', 'returned'].includes(order.status) && s.customerRatingByMerchant == null && <RateCustomer order={order} onDone={setData} />}
  </Screen>;
}

function RateCustomer({ order, onDone }: { order: Order; onDone: (o: Order) => void }) {
  const { c, err } = useCopy();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  const once = useOnce(); // a second quick tap must not send a second rating
  const rate = (n: number) => once(async () => {
    setBusy(n); setError('');
    try { onDone(await api<Order>(`/orders/${order.id}/shop/rate`, { rating: n })); }
    catch (e) { setError(err(e)); }
    finally { setBusy(null); }
  });
  return <Card>
    <Txt variant="label">{c.merchantRateCustomer}</Txt>
    <Row style={{ marginTop: 4, flexWrap: 'wrap' }}>{[1, 2, 3, 4, 5].map(n => <Button key={n} size="sm" variant="ghost" title={String(n)} label={fill(c.shopStars, { n })}
      loading={busy === n} disabled={busy !== null} onPress={() => { void rate(n); }} />)}</Row>
    <ErrorText>{error}</ErrorText>
  </Card>;
}
