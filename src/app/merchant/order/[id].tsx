// One shop order, for the shop (MER-01, MER-03, DLV-04..08, DLV-13): accept with preparation minutes or decline with a reason,
// start preparing, record each weighed line's actual weight, substitute or remove a missing item (the customer's choice decides
// whether they are asked), record the packing, then mark ready and show the pickup code to the captain, large and digit by digit.
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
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
const PACK_STORAGE_PREFIX = 'wind.merchantPack.v1.';
const REQUEST_ACTIONS = ['accept', 'extend', 'reject'];
const LINE_ACTION_RE = /^[wsr]\d+$/;
const ACTIVE_CANCEL_STATES = ['accepted', 'preparing', 'ready'];

type CopyTable = ReturnType<typeof useCopy>['c'];
type PaletteTable = ReturnType<typeof useTheme>['palette'];
type PackingBag = { sealed: boolean; lineIds: number[] };
type BatchChoice = { itemId: number; qtyMilli: number; variants: VariantSelection[] };
type ReportedFailure = { action: string; message: string; standing: string } | null;
type ReadyDraft = { itemId: number; qtyMilli: number; variants: VariantSelection[]; toAgorot: number; label: string };
type DraftEntry = { line: ShopLine; ready: ReadyDraft | null };
type PickupSign = { label: string; digits: string };
type ActFn = (key: string, path: string, body?: object) => Promise<void>;
type MoneyFn = ReturnType<typeof useCopy>['money'];
type ErrFn = ReturnType<typeof useCopy>['err'];
type MerchantShop = NonNullable<Order['shop']>;

const prunePacking = (bags: PackingBag[], valid: Set<number>): PackingBag[] =>
  bags.map(p => ({ sealed: p.sealed, lineIds: p.sealed ? [] : p.lineIds.filter(lineId => valid.has(lineId)) }));

const lineLabel = (line: Pick<ShopLine, 'nameAr' | 'nameEn'>, language: string) =>
  language === 'ar' ? line.nameAr : line.nameEn;

const formatWeight = (g: number, c: CopyTable) =>
  g >= 100 ? `${qtyLabel(g, true, c)} (${g} ${c.merchantGramsUnit})` : `${g} ${c.merchantGramsUnit}`;

const quantityForReplacement = (line: ShopLine, item: MerchantItem) => item.byWeight
  ? Math.min(50_000, Math.max(50, line.qtyMilli))
  : Math.min(99_000, Math.max(1000, Math.round(line.qtyMilli / 1000) * 1000));

const savedPrepForShop = (shop: Merchant | null | undefined) =>
  shop ? prepNow(shop.prepMinutes, shop.busyExtraMinutes ?? 0, shop.busyUntil ?? 0, serverNow()) : undefined;

const merchantKindOf = (shop: Merchant | null | undefined) =>
  shop && typeof kindOf === 'function' ? kindOf(shop) : undefined;

const isPackingComplete = (packing: PackingBag[], live: ShopLine[]) =>
  packing.some(p => p.sealed) || live.every(l => packing.some(p => p.lineIds.includes(l.id)));

const acceptClockColor = (leftSeconds: number, palette: PaletteTable, fallback: string) => {
  const tone = acceptDeadlineTone(leftSeconds * 1000);
  if (tone === 'red') return palette.error;
  return tone === 'amber' ? palette.warn : fallback;
};

const isRequestFailure = (failure: ReportedFailure) =>
  failure !== null && REQUEST_ACTIONS.includes(failure.action);

const isLineFailure = (failure: ReportedFailure) =>
  failure !== null && LINE_ACTION_RE.test(failure.action);

function computeFailureView(reported: ReportedFailure, standing: string) {
  const failure = reported?.standing === standing ? reported : null;
  const requestFailure = isRequestFailure(failure) ? failure : null;
  const lineFailure = (action: string) => failure?.action === action ? failure.message : undefined;
  const hiddenActionError = Boolean(requestFailure) || isLineFailure(failure);
  const actionError = hiddenActionError ? undefined : failure?.message;
  return { failure, requestFailure, lineFailure, actionError };
}

function resolveReadyDraft(params: { item: MerchantItem | undefined; choice: BatchChoice; language: string; c: CopyTable }): ReadyDraft | null {
  const { item, choice, language, c } = params;
  if (!item?.available) return null;
  const priced = priceItemWithVariants(item.priceAgorot, item.variantGroups ?? [], choice.variants);
  if (!priced.ok) return null;
  const summary = language === 'ar' ? priced.summaryAr : priced.summaryEn;
  const label = [lineLabel(item, language), summary, qtyLabel(choice.qtyMilli, item.byWeight, c)].filter(Boolean).join(' · ');
  return { itemId: item.id, qtyMilli: choice.qtyMilli, variants: choice.variants, toAgorot: lineAgorot(priced.unitAgorot, choice.qtyMilli), label };
}

function buildDraftItems(params: { live: ShopLine[]; batchDraft: Record<number, BatchChoice>; items: MerchantItem[]; language: string; c: CopyTable }): DraftEntry[] {
  const { live, batchDraft, items, language, c } = params;
  return live.flatMap(line => {
    const choice = batchDraft[line.id];
    if (!choice) return [];
    const item = items.find(i => i.id === choice.itemId);
    return [{ line, ready: resolveReadyDraft({ item, choice, language, c }) }];
  });
}

const toBatchBody = (draftItems: DraftEntry[]) => draftItems.flatMap(({ line, ready }) => ready
  ? [{ lineId: line.id, substituteItemId: ready.itemId, qtyMilli: ready.qtyMilli, expectedAgorot: ready.toAgorot, ...(ready.variants.length ? { variants: ready.variants } : {}) }]
  : []);

function resolveReadyReason(params: { change: unknown; missingWeight: ShopLine[]; packingOk: boolean; language: string; c: CopyTable }) {
  const { change, missingWeight, packingOk, language, c } = params;
  if (change) return c.err_change_pending;
  if (missingWeight.length) {
    const sep = language === 'ar' ? '، ' : ', ';
    return fill(c.merchantWeighFirst, { items: missingWeight.map(l => lineLabel(l, language)).join(sep) });
  }
  return packingOk ? '' : c.err_packing_required;
}

function parsePackChecks(raw: string | null): Record<number, boolean> {
  if (!raw) return {};
  try { return JSON.parse(raw) as Record<number, boolean>; } catch { return {}; }
}

function loadPackChecks(id: string, apply: (value: Record<number, boolean>) => void) {
  if (!storage?.get) return () => {};
  let live = true;
  void storage.get(`${PACK_STORAGE_PREFIX}${id}`)
    .then(raw => { if (live) apply(parsePackChecks(raw)); })
    .catch(() => { if (live) apply({}); });
  return () => { live = false; };
}

function savePackChecks(id: string, packChecks: Record<number, boolean> | null) {
  if (packChecks && storage?.set) {
    void storage.set(`${PACK_STORAGE_PREFIX}${id}`, JSON.stringify(packChecks)).catch(() => {});
  }
}

function useMerchantPackChecks(id: string) {
  const [packChecks, setPackChecks] = useState<Record<number, boolean> | null>(null);
  useEffect(() => loadPackChecks(id, setPackChecks), [id]);
  useEffect(() => savePackChecks(id, packChecks), [id, packChecks]);
  return [packChecks, setPackChecks] as const;
}

function useMerchantEditorState() {
  const [editingLine, setEditing] = useState<number | null>(null);
  const [grams, setGrams] = useState('');
  const [substitute, setSubstitute] = useState<string>('');
  const [substituteVariants, setSubstituteVariants] = useState<VariantSelection[]>([]);
  const [substituteQty, setSubstituteQty] = useState(1000);
  const [substituteSheet, setSubstituteSheet] = useState<MerchantItem | null>(null);
  const [batchDraft, setBatchDraft] = useState<Record<number, BatchChoice>>({});
  const resetAfterAction = () => {
    setEditing(null); setGrams(''); setSubstitute(''); setSubstituteVariants([]); setSubstituteSheet(null);
  };
  return {
    editingLine, setEditing, grams, setGrams, substitute, setSubstitute,
    substituteVariants, setSubstituteVariants, substituteQty, setSubstituteQty,
    substituteSheet, setSubstituteSheet, batchDraft, setBatchDraft, resetAfterAction,
  };
}

type ActionRunnerConfig = {
  id: string; busy: string; standing: string;
  setBusy: (value: string) => void;
  setFailure: (value: ReportedFailure) => void;
  setData: (order: Order) => void;
  setPacking: Dispatch<SetStateAction<PackingBag[]>>;
  resetEditor: () => void;
  setBatchDraft: Dispatch<SetStateAction<Record<number, BatchChoice>>>;
  reloadOrder: () => void;
  reloadCatalogue: () => void;
  err: ErrFn;
};

function applyOrderUpdate(config: ActionRunnerConfig, key: string, updated: Order) {
  config.setData(updated);
  if (updated.shop) {
    const valid = new Set(updated.shop.lines.filter(l => !l.removed).map(l => l.id));
    config.setPacking(prev => prunePacking(prev, valid));
  }
  config.resetEditor();
  if (key === 'batch') config.setBatchDraft({});
}

function handleActionError(config: ActionRunnerConfig, key: string, error: unknown) {
  config.setFailure({ action: key, message: config.err(error), standing: config.standing });
  void config.reloadOrder();
  if (key === 'batch' || key.startsWith('s')) void config.reloadCatalogue();
}

function useMerchantOrderAction(config: ActionRunnerConfig) {
  const idRef = useRef(config.id);
  useEffect(() => { idRef.current = config.id; }, [config.id]);
  const inFlightFor = useRef<string | null>(null);
  return async function act(key: string, path: string, body: object = {}) {
    if (config.busy || inFlightFor.current === config.id) return;
    const sentId = config.id;
    inFlightFor.current = sentId;
    config.setBusy(key); config.setFailure(null);
    try {
      const updated = await api<Order>(path, body);
      if (idRef.current !== sentId) return;
      applyOrderUpdate(config, key, updated);
    }
    // The answer may be the part that was lost, or another device moved the order on: show what is saved now, not the old screen.
    catch (e) {
      if (idRef.current !== sentId) return;
      handleActionError(config, key, e);
    } finally {
      if (inFlightFor.current === sentId) inFlightFor.current = null;
      if (idRef.current === sentId) config.setBusy('');
    }
  };
}

function orderEndsBelowMin(shop: MerchantShop, minFallback: number, line: ShopLine, toAgorot: number) {
  const goods = shop.goodsAgorot - (line.finalAgorot ?? line.estimateAgorot) + toAgorot;
  return goods === 0 || goods < (shop.minimumAgorot ?? minFallback);
}

function computeOrderView(params: {
  order: Order; shop: Merchant | null | undefined; packing: PackingBag[];
  catalogueItems: MerchantItem[]; batchDraft: Record<number, BatchChoice>;
  language: string; c: CopyTable;
}) {
  const { order, shop, packing, catalogueItems, batchDraft, language, c } = params;
  const s = order.shop!;
  const live = s.lines.filter(l => !l.removed);
  const liveIds = new Set(live.map(l => l.id));
  const missingWeight = live.filter(l => l.byWeight && l.finalAgorot == null);
  const batchMode = live.filter(l => l.policy === 'ask_first').length > 1;
  const draftItems = buildDraftItems({ live, batchDraft, items: catalogueItems, language, c });
  const batchBody = toBatchBody(draftItems);
  const ends = (line: ShopLine, toAgorot: number) => orderEndsBelowMin(s, shop?.minOrderAgorot ?? 0, line, toAgorot);
  return { s, live, liveIds, missingWeight, batchMode, draftItems, batchBody, ends };
}

export default function MerchantOrder() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // The route is reused when the shop opens a different order, so remounting by id resets every local editor cleanly
  // without render-phase setState or a stale frame from the previous order.
  return <MerchantOrderDetail key={`merchant-order-${id}`} id={id} />;
}

function acceptPayload(shop: Merchant | null | undefined, prepChoice: number | null, prep: number) {
  return shop || prepChoice !== null ? { prepMinutes: prep } : {};
}

function OrderLoadingView({ title, error, reload }: { title: string; error: unknown; reload: () => void }) {
  return <Screen>
    <Header title={title} back />
    {error ? <Loading failed onRetry={reload} error={error} /> : <><SkeletonCard /><SkeletonList rows={3} decorative /></>}
  </Screen>;
}

function OrderSubstituteModal({ preparing, editor, busy, actionLabel }: {
  preparing: boolean; editor: ReturnType<typeof useMerchantEditorState>; busy: boolean; actionLabel: string;
}) {
  if (!preparing || !editor.substituteSheet) return null;
  const onAdd = (variants: VariantSelection[], qty: number) => {
    editor.setSubstituteVariants(variants); editor.setSubstituteQty(qty); editor.setSubstituteSheet(null);
  };
  return <ShopItemSheet item={editor.substituteSheet} canAdd={!busy} action={actionLabel}
    initialQtyMilli={editor.substituteQty} onAdd={onAdd} onClose={() => editor.setSubstituteSheet(null)} />;
}

function OrderCancelSection({ order, shop, over, busy, onDone }: {
  order: Order; shop: MerchantShop; over: boolean; busy: boolean; onDone: (order: Order) => void;
}) {
  if (over || !ACTIVE_CANCEL_STATES.includes(String(shop.state))) return null;
  return <CancelRequest order={order} busy={busy} onDone={onDone} />;
}

function OrderRateSection({ order, shop, onDone }: {
  order: Order; shop: MerchantShop; onDone: (order: Order) => void;
}) {
  if (!['completed', 'returned'].includes(order.status) || shop.customerRatingByMerchant != null) return null;
  return <RateCustomer order={order} onDone={onDone} />;
}

function OrderActionError({ show, message }: { show: boolean; message: string | undefined }) {
  return show && message ? <ErrorText>{message}</ErrorText> : null;
}

function RequestExtendButton({ shop: s, busy, c, onPress }: {
  shop: MerchantShop; busy: string; c: CopyTable; onPress: () => void;
}) {
  if (s.acceptExtended) return null;
  return <Button title={shopExtensionLabel(c, s.acceptExtensionMinutes)} variant="soft" size="sm"
    loading={busy === 'extend'} disabled={!!busy} onPress={onPress} />;
}

function MerchantOrderDetail({ id }: { id: string }) {
  const { colors, palette } = useTheme();
  const { c, language, money, rtl, err, openLink } = useCopy();
  const { time } = useFormat();
  const { data: order, error, reload, setData } = useApi<Order>(`/orders/${Number(id)}`, 10_000);
  const catalogue = useApi<{ items: MerchantItem[] }>('/merchant/catalogue');
  const mine = useApi<{ merchant: Merchant | null }>('/merchant');
  const [prepChoice, setPrep] = useState<number | null>(null);
  const shop = mine.data?.merchant;
  const prep = prepChoice ?? savedPrepForShop(shop) ?? 20;
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reject, setReject] = useState<(typeof merchantRejects)[number] | null>(null);
  const [busy, setBusy] = useState('');
  const [reported, setFailure] = useState<ReportedFailure>(null);
  const standing = `${order?.status}:${order?.shop?.state}`;
  const { requestFailure, lineFailure, actionError } = computeFailureView(reported, standing);
  const editor = useMerchantEditorState();
  const [packing, setPacking] = useState<PackingBag[]>([{ sealed: true, lineIds: [] }]);
  const [packChecks, setPackChecks] = useMerchantPackChecks(id);
  const [goodsOpen, setGoodsOpen] = useState(false);
  const toggleGoods = () => setGoodsOpen(value => !value);
  const act = useMerchantOrderAction({
    id, busy, standing, setBusy, setFailure, setData, setPacking,
    resetEditor: editor.resetAfterAction, setBatchDraft: editor.setBatchDraft,
    reloadOrder: reload, reloadCatalogue: catalogue.reload, err,
  });
  const acceptDeadline = shopAcceptDeadline(order);
  const clock = useMerchantAcceptClock(acceptDeadline, order?.shop?.shopAcceptUntil);
  const prepClock = useCountdown(order?.shop?.prepDueAt ?? null, c.merchantPrepLeft, c.merchantPrepLate);
  if (!order?.shop) return <OrderLoadingView title={c.merchantMode} error={error} reload={reload} />;
  const { s, live, liveIds, missingWeight, batchMode, draftItems, batchBody, ends } = computeOrderView({
    order, shop, packing, catalogueItems: catalogue.data?.items ?? [], batchDraft: editor.batchDraft, language, c,
  });
  const cleanPacking = prunePacking(packing, liveIds);
  const readyReason = resolveReadyReason({ change: s.change, missingWeight, packingOk: isPackingComplete(cleanPacking, live), language, c });
  const over = merchantOrderOver(order), preparing = s.state === 'preparing' && !over;
  const code = `W-${String(order.id).padStart(5, '0')}`;
  const step = s.change && !over ? c.merchantWaitingCustomer : merchantStep(c, order);
  const requested = acceptDeadline !== null;
  const acceptable = shopAcceptable(order, clock.now);
  const requestOpen = requested && clock.left > 0;
  const canStart = !over && s.state === 'accepted';
  const canAccept = requestOpen && acceptable;
  const footer = (canAccept || canStart || preparing) ? <>
    <ErrorText>{actionError}</ErrorText>
    {canAccept && <Button title={c.merchantAccept} icon="checkmark" loading={busy === 'accept'} disabled={!!busy}
      onPress={() => act('accept', `/merchant/orders/${order.id}/accept`, acceptPayload(shop, prepChoice, prep))} />}
    {canStart && <>
      <Txt variant="label">{ltr(code)}</Txt>
      <Button title={c.merchantStartPreparing} icon="construct-outline" loading={busy === 'prep'} disabled={!!busy} onPress={() => act('prep', `/merchant/orders/${order.id}/preparing`)} />
    </>}
    {preparing && <Button title={c.merchantReady} icon="bag-check-outline" loading={busy === 'ready'} disabled={!!readyReason || !!busy} reason={readyReason || undefined}
      onPress={() => act('ready', `/merchant/orders/${order.id}/ready`, { packages: cleanPacking })} />}
  </> : undefined;
  /** The change the shop is about to save takes the goods below its minimum, which ends the order (DLV-06): said before, not after. */
  const code4 = !over && s.pickupCode && !s.handoverException && s.state === 'ready' && order.status !== 'returning' ? { label: c.merchantShowCode, digits: s.pickupCode }
    : s.returnCode && !order.driverTrackingEnded ? { label: c.merchantReturnCode, digits: s.returnCode } : null;
  const itemsLead = requestOpen && live.length <= 6;
  const items = <OrderItemsSection model={{
    order, shop: s, live, itemsLead, requestOpen, preparing, merchantKind: merchantKindOf(shop),
    draftItems, batchBody, batchMode, catalogue, editor, busy, ends, act, lineFailure, setFailure,
    c, language, money, rtl, err, palette,
  }} />;
  return <Screen onRefresh={reload} footer={footer && <BoundedFooter>{footer}</BoundedFooter>}>
    <Header title={ltr(code)} back />
    {!requestOpen && <OrderStatusRow preparing={preparing} step={step} status={order.status} color={palette.secondary} />}
    {code4 && <CodeSignPanel code={code4} colors={colors} c={c} />}
    <AssignedCaptainCard order={order} shop={s} c={c} />
    <OrderActionError show={!!error} message={error ? err(error) : undefined} />
    <OrderActionError show={!footer && !requested && !preparing} message={actionError} />
    {s.office && <OfficeStatusCard office={s.office} c={c} time={time} />}
    {(requested || requestFailure) && <View style={{ marginBottom: space[5], gap: space[3] }}>
      {requested && !requestOpen && <Txt>{c.shopAcceptExpired}</Txt>}
      {requestOpen && <SignPanel style={{ gap: space[1], paddingVertical: space[3] }}>
        <Txt variant="label" style={{ color: colors.onSignSoft }}>{`${step} · ${c.merchantAcceptLeft}`}</Txt>
        <Row gap={space[3]} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <Txt variant="display" style={{ color: acceptClockColor(clock.left, palette, colors.onSign), flexGrow: 1, flexShrink: 0, fontSize: 36, lineHeight: 62, fontVariant: ['tabular-nums'] }}>{ltr(clock.text)}</Txt>
          <RequestExtendButton shop={s} busy={busy} c={c} onPress={() => act('extend', `/merchant/orders/${order.id}/extend`)} />
        </Row>
        <Txt variant="caption" style={{ color: colors.onSignSoft }}>{clock.warning}</Txt>
      </SignPanel>}
      <OrderActionError show={requestFailure?.action === 'extend'} message={requestFailure?.message} />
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
      <RequestRejectSection model={{ orderId: order.id, requestOpen, requestFailure, rejectOpen, setRejectOpen, reject, setReject, busy, act, c }} />
    </View>}
    {preparing && <MerchantPrepStatus shop={s} clockLeft={prepClock.left} openLink={openLink} />}
    {s.handoverException && preparing && <Card tone="warn"><Txt>{fill(c.merchantFixHandover, { problem: c[`handover_${s.handoverException}`] })}</Txt></Card>}
    {!itemsLead && items}
    <OrderSubstituteModal preparing={preparing} editor={editor} busy={!!busy} actionLabel={c.merchantChoose} />
    {preparing && <OrderPackingSection model={{ live, cleanPacking, setPacking, packChecks, setPackChecks, busy, language, c, palette }} />}
    <OrderCancelSection order={order} shop={s} over={over} busy={!!busy} onDone={setData} />
    {!(requested || requestFailure) && <Plate><PlateRow style={plateBody}><CaptainDisclosure icon="basket-outline" label={c.shopGoods} value={money(s.goodsAgorot / 100)} expanded={goodsOpen} onPress={toggleGoods}/><View style={goodsOpen ? undefined : { display: 'none' }}><ShopLines order={order} totalsOnly /><MerchantShare order={order} /></View></PlateRow></Plate>}
    <OrderRateSection order={order} shop={s} onDone={setData} />
  </Screen>;
}

function OrderStatusRow({ preparing, step, status, color }: { preparing: boolean; step: string; status: Order['status']; color: string }) {
  return <Row style={{ marginBottom: space[4] }}>
    {preparing ? <Txt variant="label" style={{ color }}>{step}</Txt> : <Badge label={step} status={status} />}
  </Row>;
}

function CodeSignPanel({ code, colors, c }: { code: PickupSign; colors: ReturnType<typeof useTheme>['colors']; c: CopyTable }) {
  return <SignPanel style={{ marginBottom: space[4], gap: 0 }}>
    <Txt variant="label" style={{ color: colors.onSignSoft }}>{code.label}</Txt>
    <Txt variant="display" selectable center accessibilityLabel={fill(c.merchantCodeSpoken, { code: code.digits.split('').join(' ') })}
      style={{ color: colors.onSign, fontSize: 44, lineHeight: 75, writingDirection: 'ltr', letterSpacing: 12, fontVariant: ['tabular-nums'] }}>{code.digits}</Txt>
  </SignPanel>;
}

function AssignedCaptainCard({ order, shop, c }: { order: Order; shop: MerchantShop; c: CopyTable }) {
  if (!shop.captainName) return null;
  if (order.status !== 'assigned' && order.status !== 'at_pickup') return null;
  const detail = order.status === 'assigned' && shop.captainEtaMinutes != null
    ? fill(c.merchantBusyMinutes, { n: shop.captainEtaMinutes }) : undefined;
  return <Plate><PlateRow pad><PersonRow title={c[order.status]} name={shop.captainName} initial={shop.captainName} detail={detail} /></PlateRow></Plate>;
}

function OfficeStatusCard({ office, c, time }: { office: NonNullable<MerchantShop['office']>; c: CopyTable; time: ReturnType<typeof useFormat>['time'] }) {
  const closedKey = office.closed?.action === 'collected' ? c.officeShopCollectedAt : office.closed ? c[`officeClosed_${office.closed.action}`] : null;
  const text = office.closed && closedKey
    ? fill(closedKey, { t: time(office.closed.at) })
    : fill(c.officeUntil, { t: time(office.until) });
  return <Card><Section title={c.officeTitle} /><Txt>{text}</Txt></Card>;
}

type RequestRejectModel = {
  orderId: number; requestOpen: boolean; requestFailure: ReportedFailure;
  rejectOpen: boolean; setRejectOpen: (open: boolean) => void;
  reject: (typeof merchantRejects)[number] | null; setReject: (reason: (typeof merchantRejects)[number] | null) => void;
  busy: string; act: ActFn; c: CopyTable;
};

function rejectReasonItems(c: CopyTable) {
  return merchantRejects.map(k => ({ key: k, label: c[`merchantReject_${k}`] }));
}

function RejectReasonForm({ model }: { model: RequestRejectModel }) {
  const { orderId, reject, setReject, busy, act, c } = model;
  const runReject = () => {
    if (!reject) return;
    confirm(c.merchantRejectConfirm, () => act('reject', `/merchant/orders/${orderId}/reject`, { reason: reject }), c.merchantReject, c.cancel);
  };
  return <View style={{ gap: 8 }}>
    <Choices label={c.merchantRejectWhy} value={reject ?? ''} onChange={k => setReject(k || null)} disabled={!!busy} items={rejectReasonItems(c)} />
    <Button title={c.merchantReject} variant="danger" loading={busy === 'reject'} disabled={!reject || !!busy} reason={reject ? undefined : c.merchantRejectChoose} onPress={runReject} />
  </View>;
}

function RequestRejectSection({ model }: { model: RequestRejectModel }) {
  const { requestOpen, requestFailure, rejectOpen, setRejectOpen, busy, c } = model;
  if (!requestOpen && requestFailure?.action !== 'reject') return null;
  const label = rejectOpen ? c.merchantRejectWhy : c.merchantReject;
  return <View>
    {requestOpen && <>
      <ListRow icon="close-outline" label={label} expanded={rejectOpen} disabled={!!busy} onPress={() => setRejectOpen(!rejectOpen)} />
      {rejectOpen && <RejectReasonForm model={model} />}
    </>}
    {requestFailure?.action === 'reject' && <ErrorText>{requestFailure.message}</ErrorText>}
  </View>;
}

type ItemsSectionModel = {
  order: Order; shop: MerchantShop; live: ShopLine[]; itemsLead: boolean; requestOpen: boolean; preparing: boolean;
  merchantKind: ReturnType<typeof merchantKindOf>; draftItems: DraftEntry[]; batchBody: ReturnType<typeof toBatchBody>;
  batchMode: boolean; catalogue: ReturnType<typeof useApi<{ items: MerchantItem[] }>>;
  editor: ReturnType<typeof useMerchantEditorState>; busy: string;
  ends: (line: ShopLine, toAgorot: number) => boolean; act: ActFn;
  lineFailure: (action: string) => string | undefined; setFailure: (value: ReportedFailure) => void;
  c: CopyTable; language: string; money: MoneyFn; rtl: boolean; err: ErrFn; palette: PaletteTable;
};

function OrderNoteCard({ note, label }: { note: string | null | undefined; label: string }) {
  if (!note) return null;
  return <Card><Txt variant="label">{label}</Txt><Txt>{isolate(note)}</Txt></Card>;
}

function OrderItemsSection({ model }: { model: ItemsSectionModel }) {
  const { order, shop: s, live, itemsLead, requestOpen, preparing, draftItems, batchBody, editor, busy, act, lineFailure, c, language } = model;
  const editing = preparing ? editor.editingLine : null;
  const note = requestOpen ? (s.shopNote ?? order.detail) : null;
  const showBatch = preparing && !s.change && draftItems.length > 0;
  return <View style={{ marginBottom: itemsLead ? 0 : space[5] }}>
    <OrderNoteCard note={note} label={c.merchantNote} />
    {!itemsLead && live.length > 0 && <Section title={c.shopItems} />}
    {showBatch && <BatchQuestionCard
      orderId={order.id} draftItems={draftItems} batchBody={batchBody} busy={busy}
      error={lineFailure('batch')} language={language} c={c} act={act} setBatchDraft={editor.setBatchDraft}
    />}
    <Plate>{live.map(l => <OrderLineRow key={l.id} line={l} editing={editing === l.id} model={model} />)}</Plate>
  </View>;
}

function BatchQuestionCard({ orderId, draftItems, batchBody, busy, error, language, c, act, setBatchDraft }: {
  orderId: number; draftItems: DraftEntry[]; batchBody: ReturnType<typeof toBatchBody>;
  busy: string; error: string | undefined; language: string; c: CopyTable; act: ActFn;
  setBatchDraft: Dispatch<SetStateAction<Record<number, BatchChoice>>>;
}) {
  const remove = (lineId: number) => setBatchDraft(prev => { const next = { ...prev }; delete next[lineId]; return next; });
  return <Card tone="warn" style={{ marginBottom: 8, gap: 8 }}>
    <Txt variant="label">{c.merchantQuestion}</Txt>
    {draftItems.map(({ line, ready }) => <Row key={line.id} style={{ flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
      <View style={{ flex: 1, minWidth: 180 }}>
        <ShopSwap from={lineLabel(line, language)} to={ready?.label ?? c.shopNowUnavailable} fromAgorot={line.finalAgorot ?? line.estimateAgorot} toAgorot={ready?.toAgorot} />
      </View>
      <Button title={c.merchantRemoveQuestion} label={`${c.merchantRemoveQuestion}: ${lineLabel(line, language)}`} size="sm" variant="ghost" disabled={!!busy} onPress={() => remove(line.id)} />
    </Row>)}
    <Button title={c.merchantSendQuestion} size="sm" icon="send-outline" loading={busy === 'batch'} disabled={!!busy || batchBody.length !== draftItems.length}
      onPress={() => act('batch', `/merchant/orders/${orderId}/changes/batch`, { changes: batchBody })} />
    <ErrorText>{error}</ErrorText>
  </Card>;
}

function LineEditButton({ line: l, lineName, disabled, c, rtl, onPress }: {
  line: ShopLine; lineName: string; disabled: boolean; c: CopyTable; rtl: boolean; onPress: () => void;
}) {
  const title = l.byWeight ? c.merchantEditLine : c.merchantLineMissing;
  const spoken = fill(l.byWeight ? c.merchantEditLineOf : c.merchantLineMissingOf, { item: lineName });
  return <View style={{ alignItems: rtl ? 'flex-end' : 'flex-start', marginTop: space[1] }}>
    <Button title={title} size="sm" variant="soft" icon="create-outline" label={spoken} disabled={disabled} onPress={onPress} />
  </View>;
}

function OrderLineRow({ line: l, editing, model }: { line: ShopLine; editing: boolean; model: ItemsSectionModel }) {
  const { shop: s, preparing, merchantKind, editor, busy, setFailure, c, language, money, rtl } = model;
  const name = (line: Pick<ShopLine, 'nameAr' | 'nameEn'>) => lineLabel(line, language);
  const mark = rtl ? '\u200f' : '\u200e';
  const showEdit = preparing && !s.change && !editing;
  const startEdit = () => {
    editor.setEditing(l.id); editor.setGrams(''); editor.setSubstitute('');
    editor.setSubstituteVariants([]); editor.setSubstituteQty(1000); setFailure(null);
  };
  return <PlateRow pad>
    <Row gap={space[3]} style={{ justifyContent: 'space-between' }}>
      {merchantKind && <ItemPicture item={l} kind={merchantKind} size={44} />}
      <Txt variant="title" style={{ flex: 1 }}>{`${mark}${isolate(name(l))} ${qtyLabel(l.qtyMilli, l.byWeight, c)}`}</Txt>
      <Txt variant="label" style={{ writingDirection: 'ltr', fontVariant: ['tabular-nums'] }}>{money((l.finalAgorot ?? l.estimateAgorot) / 100)}</Txt>
    </Row>
    {showEdit && <LineEditButton line={l} lineName={name(l)} disabled={!!busy} c={c} rtl={rtl} onPress={startEdit} />}
    {editing && <OrderLineEditor line={l} model={model} />}
  </PlateRow>;
}

function OrderLineEditor({ line: l, model }: { line: ShopLine; model: ItemsSectionModel }) {
  const { order, editor, busy, ends, act, lineFailure, setFailure, c, language } = model;
  const lineName = lineLabel(l, language);
  const removeLine = () => {
    const prompt = [fill(c.merchantRemoveConfirm, { item: lineName }), ...(ends(l, 0) ? [c.shopConsentCancels] : [])].join('\n');
    confirm(prompt, () => act(`r${l.id}`, `/merchant/orders/${order.id}/lines/${l.id}`, { remove: true }), c.merchantRemoveLine, c.cancel);
  };
  const cancelEdit = () => { editor.resetAfterAction(); setFailure(null); };
  return <View style={{ marginTop: 8, gap: 8 }}>
    {/* The customer's own rule for a missing item. Beside the item it read as an order to the shop. */}
    <Txt variant="label">{`${c.shopIfMissing}: ${c[`shopPolicy_${l.policy}`]}`}</Txt>
    {l.byWeight && <LineWeightEditor line={l} model={model} />}
    {l.policy !== 'remove' && <LineSubstituteEditor line={l} model={model} />}
    <Button title={c.merchantRemoveLine} size="sm" variant="danger" disabled={!!busy} loading={busy === `r${l.id}`} onPress={removeLine} />
    <ErrorText>{lineFailure(`r${l.id}`)}</ErrorText>
    <Button title={c.cancel} size="sm" variant="ghost" disabled={!!busy} onPress={cancelEdit} />
  </View>;
}

function formatActualWeightText(weight: ReturnType<typeof assessWeight>, c: CopyTable, money: MoneyFn) {
  if (weight.state !== 'valid') return '';
  const template = weight.outlier ? c.merchantWeightOutlier : c.merchantWeightActual;
  return fill(template, { qty: formatWeight(weight.grams, c), p: money(weight.priceAgorot / 100) });
}

function WeightFeedback({ weight, text, warnColor }: { weight: ReturnType<typeof assessWeight>; text: string; warnColor: string }) {
  if (weight.state !== 'valid') return null;
  return <View accessibilityLiveRegion="polite">
    <Txt variant="caption" style={weight.outlier ? { color: warnColor } : undefined}>{text}</Txt>
  </View>;
}

function LineWeightEditor({ line: l, model }: { line: ShopLine; model: ItemsSectionModel }) {
  const { order, editor, busy, ends, act, lineFailure, c, language, money, palette } = model;
  const { grams, setGrams } = editor;
  const weight = assessWeight(grams, l.qtyMilli, l.unitAgorot);
  const orderedHint = fill(c.merchantWeightOrdered, { qty: formatWeight(l.qtyMilli, c), p: money(l.estimateAgorot / 100) });
  const actualText = formatActualWeightText(weight, c, money);
  const saveWeight = () => {
    if (weight.state !== 'valid') return;
    const run = () => act(`w${l.id}`, `/merchant/orders/${order.id}/lines/${l.id}`, { weightGrams: weight.grams });
    const ending = ends(l, weight.priceAgorot);
    const prompt = ending ? `${actualText}\n${c.shopConsentCancels}` : actualText;
    if (weight.outlier || ending) confirm(prompt, run, c.merchantSaveWeight, c.cancel, ending);
    else void run();
  };
  return <>
    <Field label={fill(c.merchantActualWeight, { item: lineLabel(l, language) })} value={grams}
      onChangeText={setGrams} placeholder={String(l.qtyMilli)} hint={orderedHint}
      error={weight.state === 'invalid' ? c.merchantWeightRange : undefined} keyboardType="number-pad" disabled={!!busy} />
    <WeightFeedback weight={weight} text={actualText} warnColor={palette.warn} />
    <Button title={c.merchantSaveWeight} size="sm" variant="outline" disabled={weight.state !== 'valid' || !!busy} loading={busy === `w${l.id}`} onPress={saveWeight} />
    <ErrorText>{lineFailure(`w${l.id}`)}</ErrorText>
  </>;
}

function substituteOptions(params: { allItems: MerchantItem[]; currentItemId: number | null; language: string; money: MoneyFn }) {
  const { allItems, currentItemId, language, money } = params;
  return allItems
    .filter(i => i.available && i.id !== currentItemId && unitRange(i.priceAgorot, i.variantGroups ?? []) !== null)
    .map(i => ({ key: String(i.id), label: `${isolate(lineLabel(i, language))} ${money(i.priceAgorot / 100)}` }));
}

function substituteButtonTitle(isAskFirst: boolean, batchMode: boolean, c: CopyTable) {
  if (!isAskFirst) return c.merchantSubstituteSave;
  return batchMode ? c.merchantAddQuestion : c.merchantAskCustomer;
}

function isBatchDraftFull(params: { batchMode: boolean; isAskFirst: boolean; draftCount: number; hasLine: boolean }) {
  return params.batchMode && params.isAskFirst && params.draftCount >= MAX_BATCH_CHANGES && !params.hasLine;
}

function priceSubstitute(item: MerchantItem | undefined, variants: VariantSelection[]) {
  if (!item?.available) return null;
  const priced = priceItemWithVariants(item.priceAgorot, item.variantGroups ?? [], variants);
  return priced.ok ? priced : null;
}

function SubstitutePriceHint({ selected, priced, qtyMilli, c, money }: {
  selected: MerchantItem | undefined; priced: ReturnType<typeof priceSubstitute>; qtyMilli: number; c: CopyTable; money: MoneyFn;
}) {
  if (!selected?.variantGroups?.length || !priced) return null;
  return <Txt variant="caption">{fill(c.merchantChosenPrice, { p: money(lineAgorot(priced.unitAgorot, qtyMilli) / 100) })}</Txt>;
}

function CatalogueErrorNotice({ error, busy, err, retryLabel, onRetry }: {
  error: unknown; busy: boolean; err: ErrFn; retryLabel: string; onRetry: () => void;
}) {
  if (!error) return null;
  return <><ErrorText>{err(error)}</ErrorText><Button title={retryLabel} variant="ghost" disabled={busy} onPress={onRetry} /></>;
}

function applySubstitutePick(params: { key: string; allItems: MerchantItem[]; line: ShopLine; editor: ItemsSectionModel['editor'] }) {
  const { key, allItems, line, editor } = params;
  const chosen = allItems.find(i => i.id === Number(key));
  editor.setSubstitute(key); editor.setSubstituteVariants([]);
  if (!chosen) return;
  editor.setSubstituteQty(quantityForReplacement(line, chosen));
  if (chosen.variantGroups?.length) editor.setSubstituteSheet(chosen);
}

type SubmitSubstituteParams = {
  orderId: number; line: ShopLine; selected: MerchantItem | undefined;
  priced: ReturnType<typeof priceSubstitute>; isAskFirst: boolean; batchMode: boolean;
  editor: ItemsSectionModel['editor']; ends: ItemsSectionModel['ends'];
  act: ActFn; setFailure: ItemsSectionModel['setFailure']; c: CopyTable;
};

function submitSubstituteChoice(params: SubmitSubstituteParams) {
  const { orderId, line: l, selected, priced, isAskFirst, batchMode, editor, ends, act, setFailure, c } = params;
  if (!selected?.available || !priced) return;
  const { substitute, substituteQty: qtyMilli, substituteVariants, setBatchDraft } = editor;
  if (isAskFirst && batchMode) {
    setBatchDraft(prev => ({ ...prev, [l.id]: { itemId: selected.id, qtyMilli, variants: substituteVariants } }));
    editor.setEditing(null); editor.setSubstitute(''); editor.setSubstituteVariants([]); setFailure(null);
    return;
  }
  const expectedAgorot = lineAgorot(priced.unitAgorot, qtyMilli);
  const body = { substituteItemId: Number(substitute), qtyMilli, expectedAgorot, ...(substituteVariants.length ? { variants: substituteVariants } : {}) };
  const run = () => act(`s${l.id}`, `/merchant/orders/${orderId}/lines/${l.id}`, body);
  if (!isAskFirst && ends(l, expectedAgorot)) confirm(c.shopConsentCancels, run, c.merchantSubstituteSave, c.cancel);
  else void run();
}

function LineSubstituteEditor({ line: l, model }: { line: ShopLine; model: ItemsSectionModel }) {
  const { order, catalogue, batchMode, draftItems, editor, busy, ends, act, lineFailure, setFailure, c, language, money, err } = model;
  const { substitute, substituteVariants, substituteQty, batchDraft } = editor;
  const allItems = catalogue.data?.items ?? [];
  const selected = allItems.find(i => i.id === Number(substitute));
  const priced = priceSubstitute(selected, substituteVariants);
  const isAskFirst = l.policy === 'ask_first';
  const batchFull = isBatchDraftFull({ batchMode, isAskFirst, draftCount: draftItems.length, hasLine: Boolean(batchDraft[l.id]) });
  const options = substituteOptions({ allItems, currentItemId: l.itemId, language, money });
  const submitDisabled = !substitute || !priced || !!busy || batchFull;
  const onSubmit = () => submitSubstituteChoice({
    orderId: order.id, line: l, selected, priced, isAskFirst, batchMode, editor, ends, act, setFailure, c,
  });
  return <>
    <Txt variant="label" style={{ marginTop: 6 }}>{c.merchantSubstitute}</Txt>
    <Choices label={c.merchantSubstitute} value={substitute} onChange={key => applySubstitutePick({ key, allItems, line: l, editor })} disabled={!!busy} items={options} />
    <SubstitutePriceHint selected={selected} priced={priced} qtyMilli={substituteQty} c={c} money={money} />
    <CatalogueErrorNotice error={catalogue.error} busy={!!busy} err={err} retryLabel={c.retry} onRetry={catalogue.reload} />
    <Button title={substituteButtonTitle(isAskFirst, batchMode, c)} size="sm" variant="outline" disabled={submitDisabled} loading={busy === `s${l.id}`} onPress={onSubmit} />
    <ErrorText>{lineFailure(`s${l.id}`)}</ErrorText>
  </>;
}

type PackingSectionModel = {
  live: ShopLine[]; cleanPacking: PackingBag[];
  setPacking: Dispatch<SetStateAction<PackingBag[]>>;
  packChecks: Record<number, boolean> | null;
  setPackChecks: Dispatch<SetStateAction<Record<number, boolean> | null>>;
  busy: string; language: string; c: CopyTable; palette: PaletteTable;
};

function replaceBagType(bags: PackingBag[], index: number, sealed: boolean): PackingBag[] {
  return bags.map((bag, j) => j === index ? { sealed, lineIds: sealed ? [] : bag.lineIds } : bag);
}

function toggleBagLine(bags: PackingBag[], index: number, lineId: number, checked: boolean): PackingBag[] {
  return bags.map((bag, j) => {
    if (j !== index) return bag;
    const lineIds = checked ? [...bag.lineIds, lineId] : bag.lineIds.filter(y => y !== lineId);
    return { ...bag, lineIds };
  });
}

function PackingBagRow({ bag, index, live, busy, language, c, onType, onToggle }: {
  bag: PackingBag; index: number; live: ShopLine[]; busy: boolean; language: string; c: CopyTable;
  onType: (sealed: boolean) => void; onToggle: (lineId: number, checked: boolean) => void;
}) {
  const n = index + 1;
  const items = [{ key: 'sealed', label: fill(c.merchantSealed, { n }) }, { key: 'open', label: fill(c.merchantOpenBag, { n }) }];
  return <View style={{ marginTop: 8 }}>
    <Choices outlined label={fill(c.merchantPackageN, { n })} value={bag.sealed ? 'sealed' : 'open'} disabled={busy} onChange={k => onType(k === 'sealed')} items={items} />
    {!bag.sealed && live.map(l => <Check key={l.id} label={isolate(lineLabel(l, language))} checked={bag.lineIds.includes(l.id)} disabled={busy} onChange={checked => onToggle(l.id, checked)} />)}
  </View>;
}

function OrderPackingSection({ model }: { model: PackingSectionModel }) {
  const { live, cleanPacking, setPacking, packChecks, setPackChecks, busy, language, c, palette } = model;
  const packedCount = live.filter(l => packChecks?.[l.id]).length;
  const color = live.length > 0 && packedCount === live.length ? palette.olive : palette.secondary;
  return <View style={{ marginBottom: space[5] }}>
    <Section title={c.merchantPacking} />
    <Txt variant="caption" style={{ color }}>{fill(c.merchantPacked, { n: packedCount, total: live.length })}</Txt>
    {live.map(l => <Check key={`pack-${l.id}`} label={isolate(lineLabel(l, language))} checked={!!packChecks?.[l.id]} disabled={!!busy}
      onChange={checked => setPackChecks(current => ({ ...(current ?? {}), [l.id]: checked }))} />)}
    {cleanPacking.map((bag, i) => <PackingBagRow key={i} bag={bag} index={i} live={live} busy={!!busy} language={language} c={c}
      onType={sealed => setPacking(replaceBagType(cleanPacking, i, sealed))}
      onToggle={(lineId, checked) => setPacking(toggleBagLine(cleanPacking, i, lineId, checked))} />)}
    <Row style={{ marginTop: 8, flexWrap: 'wrap' }}>
      <Button title={c.merchantAddPackage} size="sm" variant="outline" disabled={!!busy} onPress={() => setPacking([...cleanPacking, { sealed: true, lineIds: [] }])} />
      {cleanPacking.length > 1 && <Button title={c.merchantRemovePackage} size="sm" variant="ghost" disabled={!!busy} onPress={() => setPacking(cleanPacking.slice(0, -1))} />}
      {/* Packing controls precede the sticky action title={c.merchantReady}. */}
    </Row>
  </View>;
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
