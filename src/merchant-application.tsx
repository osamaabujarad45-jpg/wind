import { useState, type Dispatch, type SetStateAction } from 'react';
import { CaptainDisclosure } from './captain-disclosure';
import type { Copy } from './copy';
import { PayoutFields, usePayoutTerms } from './merchant-payout-fields';
import type { PayoutTerms } from './merchant-payout-rules';
import { WeekFields } from './merchant-hours';
import { readWeek, toDays, type Day } from './merchant-hours-draft';
import { licenceExpiryError, licenceExpiryText } from './merchant-input';
import { city, isValidPhone, licenceExpiryFromText, servedCity, serviceCities, type CityId, type Merchant, type Point } from './model';
import PinSheet from './pin-sheet';
import { kindOf } from './shop-art';
import { shopKindByKey, shopKinds, type ShopKind } from './shop-kinds';
import { KindGrid } from './shop-pictures';
import { space } from './theme';
import { Button, Choices, ErrorText, Field, fill, Txt, useCopy } from './ui';
import { useOnce } from './use-once';

type Identity = { name: string; kind: ShopKind; town: CityId; point: Point | null; phone: string };
export type ShopSubmission = ReturnType<typeof shopDetails> & PayoutTerms & {
  licenceNo: string; licenceExpiresAt: number; ownerPhone?: string;
  hours: Merchant['hours']; expectedHours?: Merchant['hours'];
};

export function shopIdentity(shop?: Merchant, admin = false): Identity {
  if (!shop) {
    const kind = shopKindByKey(admin ? 'restaurant' : 'grocery')!;
    return { name: '', kind, town: 'tulkarm', point: null, phone: '' };
  }
  return { name: shop.name, kind: kindOf(shop), town: shop.city, point: shop.point, phone: shop.phone ?? '' };
}

export function shopDetails({ name, kind, town, point, phone }: Identity) {
  return { name: name.trim(), kind: kind.key, category: kind.category, city: town, point, phone: phone.trim() };
}

export function identityIssue(draft: Identity, c: Copy) {
  if (draft.name.trim().length < 2) return c.merchantNameNeeded;
  if (!draft.point || servedCity(draft.point) !== draft.town) return c.merchantPinSet;
  return phoneIssue(draft.phone, c.merchantPhoneNeeded, c);
}

function phoneIssue(value: string, label: string, c: Copy) {
  if (!value.trim()) return label;
  if (!isValidPhone(value)) return c.err_invalid_phone;
}

type IdentityProps = {
  draft: Identity; onChange: Dispatch<SetStateAction<Identity>>; admin: boolean; busy: boolean;
};

function ShopLocation({ draft, onChange, admin, busy }: IdentityProps) {
  const { c, language } = useCopy();
  const { town } = draft;
  const townLabel = admin ? c.adminShopCity : c.merchantTown;
  const chooseTown = (next: CityId) => {
    if (next !== town) onChange(current => ({ ...current, town: next, point: null }));
  };
  return <>
    <Txt variant="label" style={{ marginTop: space[2] }}>{townLabel}</Txt>
    <Choices label={townLabel} disabled={busy} value={town} onChange={chooseTown}
      items={serviceCities.map(x => ({ key: x.id, label: x[language] }))} />
    <ShopPin draft={draft} onChange={onChange} busy={busy} />
  </>;
}

function ShopPin({ draft: { town, point }, onChange, busy }: Omit<IdentityProps, 'admin'>) {
  const { c, language } = useCopy();
  const [picking, setPicking] = useState(false);
  const outsideTown = fill(c.err_shop_pin_outside_town, { town: city(town)[language] });
  const issue = (pin: Point) => servedCity(pin) === town ? undefined : outsideTown;
  const confirm = (pin: Point) => {
    if (issue(pin)) return;
    setPicking(false);
    onChange(current => ({ ...current, point: pin }));
  };
  return <>
    <Button title={point ? c.merchantPinChange : c.merchantPinSet} disabled={busy} variant={point ? 'outline' : 'soft'}
      icon="storefront-outline" onPress={() => setPicking(true)} />
    {point && <ErrorText>{issue(point)}</ErrorText>}
    {picking && <PinSheet title={c.merchantPinSet} start={point ?? city(town)} onClose={() => setPicking(false)}
      pointIssue={issue} onConfirm={confirm} />}
  </>;
}

function ShopKindPicker({ draft, onChange, admin, busy }: IdentityProps) {
  const { c, language } = useCopy();
  const choose = (kind: ShopKind) => {
    if (!busy) onChange(current => ({ ...current, kind }));
  };
  if (!admin) return <KindGrid value={draft.kind.key} onChange={choose} label={c.merchantCategory} />;
  return <Choices label={c.adminShopKind} disabled={busy} value={draft.kind.key}
    items={shopKinds.map(k => ({ key: k.key, label: language === 'ar' ? k.nameAr : k.nameEn }))}
    onChange={key => choose(shopKindByKey(key)!)} />;
}

function ShopPhone({ label, value, change, busy }: {
  label: string; value: string; change: (phone: string) => void; busy: boolean;
}) {
  const { c } = useCopy();
  const [touched, setTouched] = useState(false);
  const error = touched ? phoneIssue(value, c.fieldRequired, c) : undefined;
  return <Field label={label} value={value} disabled={busy} onChangeText={change}
    error={error} onBlur={() => setTouched(true)} keyboardType="phone-pad" />;
}

function shortEntry(value: string, message: string) {
  return value.trim().length === 1 ? message : undefined;
}

export function ShopIdentityFields(props: IdentityProps) {
  const { c } = useCopy();
  const { draft, onChange, busy } = props;
  return <>
    <Field label={c.merchantName} value={draft.name} disabled={busy} maxLength={80}
      error={shortEntry(draft.name, c.merchantNameNeeded)} onChangeText={name => onChange(current => ({ ...current, name }))} />
    <Txt variant="label">{c.merchantCategory}</Txt>
    <ShopKindPicker {...props} />
    <ShopLocation {...props} />
    <ShopPhone label={c.merchantPhone} value={draft.phone} busy={busy} change={phone => onChange(current => ({ ...current, phone }))} />
  </>;
}

type ApplicationProps = {
  shop?: Merchant; admin?: boolean; visible?: boolean; loadChanges?: () => void; submit: (input: ShopSubmission) => Promise<void>;
};

export function initialExpiry(shop?: Merchant) {
  if (!shop?.licenceExpiresAt) return '';
  const day = new Date(shop.licenceExpiresAt);
  return day.toJSON()?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? '';
}

function ApplicationHours({ days, update, busy }: { days: Day[]; update: (days: Day[]) => void; busy: boolean }) {
  const { c } = useCopy();
  const [open, setOpen] = useState(false);
  const count = days.filter(day => day.length > 0).length;
  return <>
    <CaptainDisclosure icon="time-outline" label={c.merchantHours} expanded={open}
      value={count ? fill(c.merchantOpenDays, { n: count }) : undefined} onPress={() => setOpen(value => !value)} />
    {open && <WeekFields days={days} update={update} busy={busy} />}
  </>;
}

function useApplicationWeek(shop?: Merchant) {
  const [days, setDays] = useState(() => toDays(shop?.hours ?? []));
  const week = readWeek(days);
  return { days, setDays, week, expectedHours: shop?.hours };
}

function weekIssue(week: ReturnType<typeof readWeek>, c: Copy) {
  if (!week.hours.length) return c.merchantHoursNeeded;
  if (week.issue) return c[week.issue];
}

export function ShopApplication({ shop, admin = false, visible = true, loadChanges, submit }: ApplicationProps) {
  const { c } = useCopy();
  const [draft, setDraft] = useState(() => shopIdentity(shop, admin));
  const payout = usePayoutTerms(shop);
  const [ownerPhone, setOwnerPhone] = useState(admin ? '' : undefined);
  const [licence, setLicence] = useState(shop?.licenceNo ?? '');
  const [expiry, setExpiry] = useState(() => initialExpiry(shop));
  const { days, setDays, week, expectedHours } = useApplicationWeek(shop);
  const [expiryTouched, setExpiryTouched] = useState(false);
  const [today] = useState(() => Date.now());
  const { busy, error, send } = useSubmission(submit);
  if (!visible) return null;
  const expiresAt = licenceExpiryFromText(expiry);
  const expiryError = licenceExpiryError(expiry, today, expiryTouched) ? c.merchantExpiryNeeded : undefined;
  const reason = applicationIssue({ draft, licence, expiresAt, today, ownerPhone, week }, c) ?? payout.issue;
  async function apply() {
    if (reason || !payout.terms) return;
    await send({ ...shopDetails(draft), ...payout.terms, hours: week.hours, expectedHours,
      licenceNo: licence.trim(), licenceExpiresAt: expiresAt, ownerPhone: ownerPhone?.trim() });
  }
  return <>
    {ownerPhone !== undefined && <ShopPhone label={c.adminShopOwnerPhone} value={ownerPhone} change={setOwnerPhone} busy={busy} />}
    <ShopIdentityFields draft={draft} onChange={setDraft} admin={admin} busy={busy} />
    <Field label={c.merchantLicence} value={licence} onChangeText={setLicence} disabled={busy} maxLength={60}
      error={shortEntry(licence, c.merchantLicenceNeeded)} />
    <Field label={c.merchantExpiry} value={expiry} onChangeText={v => setExpiry(licenceExpiryText(v))} disabled={busy}
      onBlur={() => setExpiryTouched(true)} placeholder="2027-12-31" keyboardType="number-pad" maxLength={10} error={expiryError} />
    <PayoutFields form={payout} busy={busy} />
    <ApplicationHours days={days} update={setDays} busy={busy} />
    <ErrorText>{error}</ErrorText>
    <ApplicationAction admin={admin} busy={busy} blocked={reason} expiryError={expiryError} apply={apply} loadChanges={loadChanges} />
  </>;
}

function ApplicationAction({ admin, busy, blocked, expiryError, apply, loadChanges }: {
  admin: boolean; busy: boolean; blocked?: string; expiryError?: string; apply: () => void; loadChanges?: () => void;
}) {
  const { c } = useCopy();
  if (loadChanges) return <Button title={c.merchantLoadChanges} loading={busy} onPress={loadChanges} />;
  return <Button title={admin ? c.adminShopNew : c.merchantApply} loading={busy} disabled={!!blocked}
    reason={expiryError === blocked ? undefined : blocked} hint={expiryError} onPress={apply} />;
}

function useSubmission(submit: ApplicationProps['submit']) {
  const { err } = useCopy();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const once = useOnce();
  async function send(input: ShopSubmission) {
    await once(async () => {
      setBusy(true);
      setError('');
      try { await submit(input); }
      catch (error) { setError(err(error)); }
      finally { setBusy(false); }
    });
  }
  return { busy, error, send };
}

function applicationIssue(input: {
  draft: Identity; ownerPhone?: string; licence: string; expiresAt: number; today: number; week: ReturnType<typeof readWeek>;
}, c: Copy) {
  const ownerIssue = input.ownerPhone === undefined ? undefined : phoneIssue(input.ownerPhone, c.merchantOwnerNeeded, c);
  const issue = ownerIssue ?? identityIssue(input.draft, c);
  if (issue) return issue;
  if (input.licence.trim().length < 2) return c.merchantLicenceNeeded;
  if (!(input.expiresAt > input.today)) return c.merchantExpiryNeeded;
  return weekIssue(input.week, c);
}
