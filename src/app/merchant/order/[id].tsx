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
import { merchantCommission, merchantOrderOver, merchantStep } from '../../../merchant-order-state';
import { MerchantPrepStatus } from '../../../merchant-prep-status';
import { useOnce } from '../../../use-once';
import { isolate, lineAgorot, ltr, merchantRejects, type Merchant, type MerchantItem, type Order, type ShopLine } from '../../../model';
import { useFormat } from '../../../parts';
import { qtyLabel, shopAcceptDeadline, shopAcceptable, shopExtensionLabel, ShopLines, ShopSwap, useCountdown, useMerchantAcceptClock } from '../../../shop-ui';
import { acceptDeadlineTone } from '../../../merchant-orders';
import { Badge, BoundedFooter, Button, Card, Check, Choices, confirm, ErrorText, Field, fill, Header, ListRow, Loading, Reason, Row, Screen, Section, Stepper, Txt, useCopy } from '../../../ui';
import { useTheme } from '../../../theme-context';
import { space } from '../../../theme';
import { Plate, PlateRow } from '../../../order-plates';
import { MoneyLine, PersonRow, SignPanel, SkeletonCard, SkeletonList } from '../../../wind-kit';
import { MAX_BATCH_CHANGES, priceItemWithVariants, unitRange, type VariantSelection } from '../../../shop-variants';
import { ShopItemSheet } from '../../../shop-item-sheet';
import { CaptainDisclosure } from '../../../captain-disclosure';
import { storage } from '../../../storage';
import { ItemPicture } from '../../../shop-pictures';
import { kindOf } from '../../../shop-art';

const plateBody = { paddingHorizontal: space[4], paddingBottom: space[3] };

export default function MerchantOrder() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // The route is reused when the shop opens a different order, so remounting by id resets every local editor cleanly
  // without render-phase setState or a stale frame from the previous order.
  return <MerchantOrderDetail key={`merchant-order-${id}`} id={id} />;
}

function MerchantOrderDetail({ id }: { id: string }) {
  const { colors, palette } = useTheme();
  const { c, language, money, rtl, err, openLink } = useCopy();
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
  const [reported, setFailure] = useState<{ action: string; message: string; standing: string } | null>(null);
  // A failure belongs to the step it was tried at. Once the order is seen past that step (the lost reply had gone through, or the
  // customer cancelled), the step itself is the answer.
  const standing = `${order?.status}:${order?.shop?.state}`;
  const failure = reported?.standing === standing ? reported : null;
  const requestFailure = failure && ['accept', 'extend', 'reject'].includes(failure.action) ? failure : null;
  // A weight, substitute or remove failure belongs to the line editor that sent it (w12, s12, r12), not to the Ready area.
  const lineFailure = (action: string) => failure?.action === action ? failure.message : undefined;
  const actionError = requestFailure || /^[wsr]\d+$/.test(failure?.action ?? '') ? undefined : failure?.message;
  const [editingLine, setEditing] = useState<number | null>(null);
  const [grams, setGrams] = useState('');
  const [substitute, setSubstitute] = useState<string>('');
  const [substituteVariants, setSubstituteVariants] = useState<VariantSelection[]>([]);
  const [substituteQty, setSubstituteQty] = useState(1000);
  const [substituteSheet, setSubstituteSheet] = useState<MerchantItem | null>(null);
  // Only the choice is kept: names and prices are read from the catalogue each time, so the shop never reviews an old price.
  const [batchDraft, setBatchDraft] = useState<Record<number, { itemId: number; qtyMilli: number; variants: VariantSelection[] }>>({});
  const [packing, setPacking] = useState<{ sealed: boolean; lineIds: number[] }[]>([{ sealed: true, lineIds: [] }]);
  const [packChecks, setPackChecks] = useState<Record<number, boolean> | null>(null);
  const [goodsOpen, setGoodsOpen] = useState(false);
  const toggleGoods = () => setGoodsOpen(value => !value);
  const idRef = useRef(id);
  useEffect(() => { idRef.current = id; }, [id]);
  useEffect(() => {
    let live = true;
    if (!storage?.get) return;
    void storage.get(`wind.merchantPack.v1.${id}`).then(raw => {
      if (!live) return;
      try { setPackChecks(raw ? JSON.parse(raw) as Record<number, boolean> : {}); } catch { setPackChecks({}); }
    }).catch(() => { if (live) setPackChecks({}); });
    return () => { live = false; };
  }, [id]);
  useEffect(() => { if (packChecks && storage?.set) void storage.set(`wind.merchantPack.v1.${id}`, JSON.stringify(packChecks)).catch(() => {}); }, [id, packChecks]);
  const inFlightFor = useRef<string | null>(null);
  const acceptDeadline = shopAcceptDeadline(order);
  const clock = useMerchantAcceptClock(acceptDeadline, order?.shop?.shopAcceptUntil);
  const prepClock = useCountdown(order?.shop?.prepDueAt ?? null, c.merchantPrepLeft, c.merchantPrepLate);
  if (!order?.shop) return <Screen><Header title={c.merchantMode} back />{error ? <Loading failed onRetry={reload} error={error} /> : <><SkeletonCard /><SkeletonList rows={3} decorative /></>}</Screen>;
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
    // The answer may be the part that was lost, or another device moved the order on: show what is saved now, not the old screen.
    catch (e) { if (idRef.current === sentId) { setFailure({ action: key, message: err(e), standing }); void reload(); if (key === 'batch' || key.startsWith('s')) void catalogue.reload(); } }
    finally {
      if (inFlightFor.current === sentId) inFlightFor.current = null;
      if (idRef.current === sentId) setBusy('');
    }
  }
  const code = `W-${String(order.id).padStart(5, '0')}`;
  const name = (l: Pick<ShopLine, 'nameAr' | 'nameEn'>) => language === 'ar' ? l.nameAr : l.nameEn;
  const merchantKind = shop && typeof kindOf === 'function' ? kindOf(shop) : undefined;
  const missingWeight = live.filter(l => l.byWeight && l.finalAgorot == null);
  const askFirstLive = live.filter(l => l.policy === 'ask_first');
  const batchMode = askFirstLive.length > 1;
  // A line removed meanwhile leaves the question; a replacement that sold out stays, marked, and stops the send.
  const draftItems = live.flatMap(line => {
    const choice = batchDraft[line.id];
    if (!choice) return [];
    const item = (catalogue.data?.items ?? []).find(i => i.id === choice.itemId);
    const priced = item?.available ? priceItemWithVariants(item.priceAgorot, item.variantGroups ?? [], choice.variants) : null;
    const ready = item && priced?.ok ? { itemId: item.id, qtyMilli: choice.qtyMilli, variants: choice.variants, toAgorot: lineAgorot(priced.unitAgorot, choice.qtyMilli),
      label: [name(item), language === 'ar' ? priced.summaryAr : priced.summaryEn, qtyLabel(choice.qtyMilli, item.byWeight, c)].filter(Boolean).join(' · ') } : null;
    return [{ line, ready }];
  });
  const selectedReplacement = (catalogue.data?.items ?? []).find(i => i.id === Number(substitute));
  const selectedPriced = selectedReplacement?.available
    ? priceItemWithVariants(selectedReplacement.priceAgorot, selectedReplacement.variantGroups ?? [], substituteVariants)
    : null;
  const quantityFor = (line: ShopLine, item: MerchantItem) => item.byWeight
    ? Math.min(50_000, Math.max(50, line.qtyMilli))
    : Math.min(99_000, Math.max(1000, Math.round(line.qtyMilli / 1000) * 1000));
  const batchBody = draftItems.flatMap(({ line, ready }) => ready
    ? [{ lineId: line.id, substituteItemId: ready.itemId, qtyMilli: ready.qtyMilli, expectedAgorot: ready.toAgorot, ...(ready.variants.length ? { variants: ready.variants } : {}) }] : []);
  const packingOk = cleanPacking.some(p => p.sealed) || live.every(l => cleanPacking.some(p => p.lineIds.includes(l.id)));
  const readyReason = s.change ? c.err_change_pending : missingWeight.length ? fill(c.merchantWeighFirst, { items: missingWeight.map(name).join(language === 'ar' ? '، ' : ', ') }) : !packingOk ? c.err_packing_required : '';
  const over = merchantOrderOver(order), preparing = s.state === 'preparing' && !over;
  const editing = preparing ? editingLine : null;
  const step = s.change && !over ? c.merchantWaitingCustomer : merchantStep(c, order);
  const requested = acceptDeadline !== null;
  const acceptable = shopAcceptable(order, clock.now);
  const requestOpen = requested && clock.left > 0;
  const canStart = !over && s.state === 'accepted';
  const canAccept = requestOpen && acceptable;
  const footer = (canAccept || canStart || preparing) ? <>
    <ErrorText>{actionError}</ErrorText>
    {canAccept && <Button title={c.merchantAccept} icon="checkmark" loading={busy === 'accept'} disabled={!!busy}
      onPress={() => act('accept', `/merchant/orders/${order.id}/accept`, shop || prepChoice !== null ? { prepMinutes: prep } : {})} />}
    {canStart && <>
      <Txt variant="label">{ltr(code)}</Txt>
      <Button title={c.merchantStartPreparing} icon="construct-outline" loading={busy === 'prep'} disabled={!!busy} onPress={() => act('prep', `/merchant/orders/${order.id}/preparing`)} />
    </>}
    {preparing && <Button title={c.merchantReady} icon="bag-check-outline" loading={busy === 'ready'} disabled={!!readyReason || !!busy} reason={readyReason || undefined}
      onPress={() => act('ready', `/merchant/orders/${order.id}/ready`, { packages: cleanPacking })} />}
  </> : undefined;
  /** The change the shop is about to save takes the goods below its minimum, which ends the order (DLV-06): said before, not after. */
  const ends = (line: ShopLine, toAgorot: number) => {
    const goods = s.goodsAgorot - (line.finalAgorot ?? line.estimateAgorot) + toAgorot;
    return goods === 0 || goods < (s.minimumAgorot ?? shop?.minOrderAgorot ?? 0);
  };
  const weightDisplay = (g: number) => g >= 100
    ? `${qtyLabel(g, true, c)} (${g} ${c.merchantGramsUnit})`
    : `${g} ${c.merchantGramsUnit}`;
  // While the captain's report stands open the server refuses the code, so the counter isn't asked to read it out.
  const code4 = !over && s.pickupCode && !s.handoverException && s.state === 'ready' && order.status !== 'returning' ? { label: c.merchantShowCode, digits: s.pickupCode }
    : s.returnCode && !order.driverTrackingEnded ? { label: c.merchantReturnCode, digits: s.returnCode } : null;
  // The code is what the counter needs now, so it is the sign: read across the counter, digit by digit.
  const codeSign = code4 && <SignPanel style={{ marginBottom: space[4], gap: 0 }}>
    <Txt variant="label" style={{ color: colors.onSignSoft }}>{code4.label}</Txt>
    <Txt variant="display" selectable center accessibilityLabel={fill(c.merchantCodeSpoken, { code: code4.digits.split('').join(' ') })}
      style={{ color: colors.onSign, fontSize: 44, lineHeight: 75, writingDirection: 'ltr', letterSpacing: 12, fontVariant: ['tabular-nums'] }}>{code4.digits}</Txt>
  </SignPanel>;
  // Before the shop answers, what was asked for stands right under the clock; a long list goes under the answer, so Accept stays near the clock.
  const itemsLead = requestOpen && live.length <= 6;
  const items = <View style={{ marginBottom: itemsLead ? 0 : space[5] }}>
    {requestOpen && !!(s.shopNote || order.detail) && <Card><Txt variant="label">{c.merchantNote}</Txt><Txt>{isolate(s.shopNote ?? order.detail)}</Txt></Card>}
    {!itemsLead && live.length > 0 && <Section title={c.shopItems} />}
    {preparing && !s.change && draftItems.length > 0 && <Card tone="warn" style={{ marginBottom: 8, gap: 8 }}>
      <Txt variant="label">{c.merchantQuestion}</Txt>
      {draftItems.map(({ line, ready }) => <Row key={line.id} style={{ flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 180 }}>
          <ShopSwap from={name(line)} to={ready?.label ?? c.shopNowUnavailable} fromAgorot={line.finalAgorot ?? line.estimateAgorot} toAgorot={ready?.toAgorot} />
        </View>
        <Button title={c.merchantRemoveQuestion} label={`${c.merchantRemoveQuestion}: ${name(line)}`} size="sm" variant="ghost" disabled={!!busy}
          onPress={() => setBatchDraft(prev => { const next = { ...prev }; delete next[line.id]; return next; })} />
      </Row>)}
      <Button title={c.merchantSendQuestion} size="sm" icon="send-outline" loading={busy === 'batch'} disabled={!!busy || batchBody.length !== draftItems.length}
        onPress={() => act('batch', `/merchant/orders/${order.id}/changes/batch`, { changes: batchBody })} />
      <ErrorText>{lineFailure('batch')}</ErrorText>
    </Card>}
    <Plate>{live.map(l => {
      const weight = editing === l.id && l.byWeight ? assessWeight(grams, l.qtyMilli, l.unitAgorot) : null;
      const orderedHint = weight ? fill(c.merchantWeightOrdered, { qty: weightDisplay(l.qtyMilli), p: money(l.estimateAgorot / 100) }) : '';
      const actualText = weight?.state === 'valid'
        ? fill(weight.outlier ? c.merchantWeightOutlier : c.merchantWeightActual, { qty: weightDisplay(weight.grams), p: money(weight.priceAgorot / 100) })
        : '';
      return <PlateRow key={l.id} pad>
      <Row gap={space[3]} style={{ justifyContent: 'space-between' }}>
        {merchantKind && <ItemPicture item={l} kind={merchantKind} size={44} />}
        <Txt variant="title" style={{ flex: 1 }}>{`${rtl ? '\u200f' : '\u200e'}${isolate(name(l))} ${qtyLabel(l.qtyMilli, l.byWeight, c)}`}</Txt>
        <Txt variant="label" style={{ writingDirection: 'ltr', fontVariant: ['tabular-nums'] }}>{money((l.finalAgorot ?? l.estimateAgorot) / 100)}</Txt>
      </Row>
      {preparing && !s.change && editing !== l.id && <View style={{ alignItems: rtl ? 'flex-end' : 'flex-start', marginTop: space[1] }}>
        <Button title={l.byWeight ? c.merchantEditLine : c.merchantLineMissing} size="sm" variant="soft" icon="create-outline" label={fill(l.byWeight ? c.merchantEditLineOf : c.merchantLineMissingOf, { item: name(l) })} disabled={!!busy} onPress={() => { setEditing(l.id); setGrams(''); setSubstitute(''); setSubstituteVariants([]); setSubstituteQty(1000); setFailure(null); }} />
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
              const ending = ends(l, weight.priceAgorot);
              if (weight.outlier || ending) confirm(ending ? `${actualText}\n${c.shopConsentCancels}` : actualText, run, c.merchantSaveWeight, c.cancel, ending);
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
              if (chosen.variantGroups?.length) setSubstituteSheet(chosen);
            }
          }} disabled={!!busy}
            items={(catalogue.data?.items ?? []).filter(i => i.available && i.id !== l.itemId && unitRange(i.priceAgorot, i.variantGroups ?? []) !== null).map(i => ({ key: String(i.id), label: `${isolate(name(i))} ${money(i.priceAgorot / 100)}` }))} />
          {!!selectedReplacement?.variantGroups?.length && selectedPriced?.ok && <Txt variant="caption">{fill(c.merchantChosenPrice, { p: money(lineAgorot(selectedPriced.unitAgorot, substituteQty) / 100) })}</Txt>}
          {!!catalogue.error && <><ErrorText>{err(catalogue.error)}</ErrorText><Button title={c.retry} variant="ghost" disabled={!!busy} onPress={catalogue.reload} /></>}
          <Button title={l.policy === 'ask_first' && batchMode ? c.merchantAddQuestion : l.policy === 'ask_first' ? c.merchantAskCustomer : c.merchantSubstituteSave} size="sm" variant="outline"
            disabled={!substitute || !selectedPriced?.ok || !!busy || (batchMode && l.policy === 'ask_first' && draftItems.length >= MAX_BATCH_CHANGES && !batchDraft[l.id])} loading={busy === `s${l.id}`}
            onPress={() => {
              const chosen = (catalogue.data?.items ?? []).find(i => i.id === Number(substitute));
              if (!chosen?.available || !selectedPriced?.ok) return;
              const qtyMilli = substituteQty;
              if (l.policy === 'ask_first' && batchMode) {
                setBatchDraft(prev => ({ ...prev, [l.id]: { itemId: chosen.id, qtyMilli, variants: substituteVariants } }));
                setEditing(null); setSubstitute(''); setSubstituteVariants([]); setFailure(null);
                return;
              }
              const expectedAgorot = lineAgorot(selectedPriced.unitAgorot, qtyMilli);
              const run = () => act(`s${l.id}`, `/merchant/orders/${order.id}/lines/${l.id}`, { substituteItemId: Number(substitute), qtyMilli, expectedAgorot, ...(substituteVariants.length ? { variants: substituteVariants } : {}) });
              if (l.policy !== 'ask_first' && ends(l, expectedAgorot)) confirm(c.shopConsentCancels, run, c.merchantSubstituteSave, c.cancel);
              else void run();
            }} />
          <ErrorText>{lineFailure(`s${l.id}`)}</ErrorText>
        </>}
        <Button title={c.merchantRemoveLine} size="sm" variant="danger" disabled={!!busy} loading={busy === `r${l.id}`}
          onPress={() => confirm([fill(c.merchantRemoveConfirm, { item: name(l) }), ...(ends(l, 0) ? [c.shopConsentCancels] : [])].join('\n'), () => act(`r${l.id}`, `/merchant/orders/${order.id}/lines/${l.id}`, { remove: true }), c.merchantRemoveLine, c.cancel)} />
        <ErrorText>{lineFailure(`r${l.id}`)}</ErrorText>
        <Button title={c.cancel} size="sm" variant="ghost" disabled={!!busy} onPress={() => { setEditing(null); setGrams(''); setSubstitute(''); setSubstituteVariants([]); setSubstituteSheet(null); setFailure(null); }} />
      </View>}
    </PlateRow>; })}</Plate>
  </View>;
  return <Screen onRefresh={reload} footer={footer && <BoundedFooter>{footer}</BoundedFooter>}>
    <Header title={ltr(code)} back />
    {!requestOpen && <Row style={{ marginBottom: space[4] }}>{preparing ? <Txt variant="label" style={{ color: palette.secondary }}>{step}</Txt> : <Badge label={step} status={order.status} />}</Row>}
    {codeSign}
    {s.captainName && (order.status === 'assigned' || order.status === 'at_pickup') && <Plate><PlateRow pad>
      <PersonRow title={c[order.status]} name={s.captainName} initial={s.captainName}
        detail={order.status === 'assigned' && s.captainEtaMinutes != null ? fill(c.merchantBusyMinutes, { n: s.captainEtaMinutes }) : undefined} />
    </PlateRow></Plate>}
    {!!error && <ErrorText>{err(error)}</ErrorText>}
    {!footer && !requested && !preparing && <ErrorText>{actionError}</ErrorText>}
    {s.office && <Card>
      <Section title={c.officeTitle} />
      <Txt>{s.office.closed
        ? fill(s.office.closed.action === 'collected' ? c.officeShopCollectedAt : c[`officeClosed_${s.office.closed.action}`], { t: time(s.office.closed.at) })
        : fill(c.officeUntil, { t: time(s.office.until) })}</Txt>
    </Card>}
    {(requested || requestFailure) && <View style={{ marginBottom: space[5], gap: space[3] }}>
      {requested && !requestOpen && <Txt>{c.shopAcceptExpired}</Txt>}
      {requestOpen && <SignPanel style={{ gap: space[1], paddingVertical: space[3] }}>
        <Txt variant="label" style={{ color: colors.onSignSoft }}>{`${step} · ${c.merchantAcceptLeft}`}</Txt>
        <Row gap={space[3]} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <Txt variant="display" style={{ color: acceptDeadlineTone(clock.left * 1000) === 'red' ? palette.error : acceptDeadlineTone(clock.left * 1000) === 'amber' ? palette.warn : colors.onSign, flexGrow: 1, flexShrink: 0, fontSize: 36, lineHeight: 62, fontVariant: ['tabular-nums'] }}>{ltr(clock.text)}</Txt>
          {!s.acceptExtended && <Button title={shopExtensionLabel(c, s.acceptExtensionMinutes)} variant="soft" size="sm" loading={busy === 'extend'} disabled={!!busy}
            onPress={() => act('extend', `/merchant/orders/${order.id}/extend`)} />}
        </Row>
        <Txt variant="caption" style={{ color: colors.onSignSoft }}>{clock.warning}</Txt>
      </SignPanel>}
      {requestFailure?.action === 'extend' && <ErrorText>{requestFailure.message}</ErrorText>}
      {itemsLead && items}
      {requestOpen && !acceptable && <Reason>{c.err_shop_paused}</Reason>}
      <Plate style={{ marginBottom: 0 }}>
      {requestOpen && <PlateRow pad>
        <Row gap={space[3]} style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
          <Txt variant="title" style={{ flexShrink: 1 }}>{c.merchantPrepMinutes}</Txt>
          <Stepper value={prep} min={1} max={180} step={5} label={c.merchantPrepMinutes} onChange={setPrep} disabled={!!busy} />
        </Row>
      </PlateRow>}
      {/* Accept stays in reach of the countdown (A11Y-08) and still follows the amount it confirms: while a request is shown the
          basket totals sit here, above it, instead of after the items. */}
      <PlateRow style={plateBody}><CaptainDisclosure icon="basket-outline" label={c.shopGoods} value={money(s.goodsAgorot / 100)} expanded={goodsOpen} onPress={toggleGoods}/>
         <View style={goodsOpen ? undefined : { display: 'none' }}><ShopLines order={order} totalsOnly /></View></PlateRow>
      </Plate>
      {/* Outside the open request: a refusal that lands as the clock runs out stays readable. */}
      {requestFailure?.action === 'accept' && <ErrorText>{requestFailure.message}</ErrorText>}
      {(requestOpen || requestFailure?.action === 'reject') && <View>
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
    {preparing && <MerchantPrepStatus shop={s} clockLeft={prepClock.left} openLink={openLink} />}
    {s.handoverException && preparing && <Card tone="warn"><Txt>{fill(c.merchantFixHandover, { problem: c[`handover_${s.handoverException}`] })}</Txt></Card>}
    {!itemsLead && items}
    {preparing && substituteSheet && <ShopItemSheet item={substituteSheet} canAdd={!busy} action={c.merchantChoose} initialQtyMilli={substituteQty}
      onAdd={(variants, qty) => { setSubstituteVariants(variants); setSubstituteQty(qty); setSubstituteSheet(null); }} onClose={() => setSubstituteSheet(null)} />}
    {preparing && <View style={{ marginBottom: space[5] }}>
      <Section title={c.merchantPacking} />
      <Txt variant="caption" style={{ color: live.length > 0 && live.every(l => packChecks?.[l.id]) ? palette.olive : palette.secondary }}>{fill(c.merchantPacked, { n: live.filter(l => packChecks?.[l.id]).length, total: live.length })}</Txt>
      {live.map(l => <Check key={`pack-${l.id}`} label={isolate(name(l))} checked={!!packChecks?.[l.id]} disabled={!!busy}
        onChange={checked => setPackChecks(current => ({ ...(current ?? {}), [l.id]: checked }))} />)}
      {cleanPacking.map((p, i) => <View key={i} style={{ marginTop: 8 }}>
        <Choices outlined label={fill(c.merchantPackageN, { n: i + 1 })} value={p.sealed ? 'sealed' : 'open'} disabled={!!busy}
          onChange={k => setPacking(cleanPacking.map((x, j) => j === i ? { sealed: k === 'sealed', lineIds: k === 'sealed' ? [] : x.lineIds } : x))}
          items={[{ key: 'sealed', label: fill(c.merchantSealed, { n: i + 1 }) }, { key: 'open', label: fill(c.merchantOpenBag, { n: i + 1 }) }]} />
        {!p.sealed && live.map(l => <Check key={l.id} label={isolate(name(l))} checked={p.lineIds.includes(l.id)} disabled={!!busy}
          onChange={checked => setPacking(cleanPacking.map((x, j) => j === i ? { ...x, lineIds: checked ? [...x.lineIds, l.id] : x.lineIds.filter(y => y !== l.id) } : x))} />)}
      </View>)}
      <Row style={{ marginTop: 8, flexWrap: 'wrap' }}>
        <Button title={c.merchantAddPackage} size="sm" variant="outline" disabled={!!busy} onPress={() => setPacking([...cleanPacking, { sealed: true, lineIds: [] }])} />
        {cleanPacking.length > 1 && <Button title={c.merchantRemovePackage} size="sm" variant="ghost" disabled={!!busy} onPress={() => setPacking(cleanPacking.slice(0, -1))} />}
        {/* Packing controls precede the sticky action title={c.merchantReady}. */}
      </Row>
    </View>}
    {!over && ['accepted', 'preparing', 'ready'].includes(String(s.state)) && <CancelRequest order={order} busy={!!busy} onDone={setData} />}
    {!(requested || requestFailure) && <Plate><PlateRow style={plateBody}><CaptainDisclosure icon="basket-outline" label={c.shopGoods} value={money(s.goodsAgorot / 100)} expanded={goodsOpen} onPress={toggleGoods}/><View style={goodsOpen ? undefined : { display: 'none' }}><ShopLines order={order} totalsOnly /><MerchantShare order={order} /></View></PlateRow></Plate>}
    {['completed', 'returned'].includes(order.status) && s.customerRatingByMerchant == null && <RateCustomer order={order} onDone={setData} />}
  </Screen>;
}

function MerchantShare({ order }: { order: Order }) {
  const { c, money } = useCopy();
  const shop = order.shop;
  if (!shop || ['cancelled', 'returning', 'returned'].includes(order.status)) return null;
  const { commissionBps, shareAgorot, goodsAgorot } = shop;
  if (commissionBps === undefined && shareAgorot === undefined) return null;
  const commission = merchantCommission(goodsAgorot, commissionBps ?? 0);
  const estimate = goodsAgorot - commission;
  const share = shareAgorot ?? estimate;
  const adjustment = share - estimate;
  return <View style={{ gap: space[1] }}>
    {!!commission && <MoneyLine label={c.ledger_commission + ' ' + ltr((commissionBps ?? 0) / 100 + '%')} value={ltr('−' + money(commission / 100))} />}
    {commissionBps !== undefined && adjustment !== 0 && <MoneyLine label={c.ledger_refund} value={money(adjustment / 100)} />}
    <MoneyLine label={c.earnLabel} value={money(share / 100)} strong />
  </View>;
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

function CancelRequest({ order, busy, onDone }: { order: Order; busy: boolean; onDone: (order: Order) => void }) {
  const { c, err } = useCopy();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [requestId] = useState(() => `merchant-cancel-${order.id}-${Date.now()}`);
  if (!order.shop || !['accepted', 'preparing', 'ready'].includes(String(order.shop.state))) return null;
  if (order.shop.cancelRequestedAt != null) return <Card><Txt>{c.merchantCancelAsked}</Txt></Card>;
  return <Card>
    <Button title={c.merchantAskCancel} variant="ghost" disabled={busy} onPress={() => setOpen(value => !value)} />
    {open && <View style={{ gap: space[2] }}>
      <Field label={c.merchantAskCancel} value={reason} onChangeText={setReason} maxLength={300} multiline />
      <Button title={c.merchantAskCancel} variant="outline" disabled={busy || reason.trim().length < 5} onPress={async () => {
        setError('');
        try { onDone(await api<Order>(`/merchant/orders/${order.id}/cancel-request`, { reason: reason.trim(), requestId })); }
        catch (e) { setError(err(e)); }
      }} />
      <ErrorText>{error}</ErrorText>
    </View>}
  </Card>;
}
