import { useEffect, useRef, useState, type RefObject } from 'react';
import { ScrollView, View } from 'react-native';
import { AdminActions, AdminFields, AdminLine, AdminStatus } from '../../admin-layout';
import { AlertAccountSettings } from '../../alert-account';
import { api, errorCode, useApi } from '../../api';
import { fractionSettings, invalidSetting, settingVisible, tariffNumber, type Settings, defaultSettings } from '../../model';
import { PasswordCard, useFormat } from '../../parts';
import { useSession } from '../../session';
import { useOnce } from '../../use-once';
import { Button, Choices, confirm, ErrorText, Field, fill, haptic, Header, IconButton, ListGroup, Loading, Row, Screen, Txt, useCopy } from '../../ui';
import { router } from 'expo-router';
import { space } from '../../theme';
import { useTheme } from '../../theme-context';
import { Banner, SkeletonCard, SkeletonList } from '../../wind-kit';

const groups: { title: 'pricing' | 'discounts' | 'plans' | 'cashLimits' | 'shopTimers'; keys: (keyof Settings)[] }[] = [
  { title: 'pricing', keys: ['parcelPrice', 'parcelLarge', 'pickupPayPerKm', 'rideBase', 'ridePerKm', 'freightBase', 'freightPerKm', 'freightLarge', 'loadingHelp', 'perMinute', 'nightExtra'] },
  // sharedDiscount (RIDE-13): what a shared seat saves against the private fare; listed only while rides, and so shared seats, run.
  { title: 'discounts', keys: ['sharedDiscount', 'plusDiscount', 'commission', 'proCommission'] },
  { title: 'plans', keys: ['plusPrice', 'proPrice'] },
  { title: 'cashLimits', keys: ['driverCashCap', 'orderCashCeiling'] },
  // ADM-06: shown only while the shop line is on.
  { title: 'shopTimers', keys: ['shopAgreeLimit', 'shopAcceptMinutes', 'shopConsentMinutes', 'shopNoCaptainMinutes', 'shopDispatchLeadMinutes', 'shopHandoverMinutes'] },
];
const unitless = (key: keyof Settings) => key.endsWith('Minutes'); // the label names the unit

const toText = (settings: Settings) => Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, String(v)]));

type LegacySettings = Omit<Settings, 'pickupPayPerKm'>;
type SettingsResponse = { settings: LegacySettings; pickupPayPerKm?: number };
function readSettings(response: SettingsResponse | LegacySettings) {
  const wrapped = 'settings' in response;
  const pickupPayPerKm = wrapped ? response.pickupPayPerKm : undefined;
  return {
    values: { ...defaultSettings, ...(wrapped ? response.settings : response), pickupPayPerKm: pickupPayPerKm ?? defaultSettings.pickupPayPerKm },
    payrollAvailable: typeof pickupPayPerKm === 'number' && Number.isFinite(pickupPayPerKm),
  };
}

export default function AdminSettings() {
  const { c } = useCopy();
  const { me } = useSession();
  const { data, error, reload } = useApi<SettingsResponse>('/me?payroll=1');
  // The form opens at once from the session's settings. Payroll arrives as a separate field older builds never see;
  // it fills untouched inputs in place, so a slow response cannot wipe what the admin already typed (R3-12).
  if (!data && !me?.settings) return <Screen><Header title={c.settings} />{error ? <Loading failed onRetry={reload} error={error} /> : <><SkeletonCard /><SkeletonList rows={3} decorative /></>}</Screen>;
  return <AdminSettingsForm initial={{ ...defaultSettings, ...(me?.settings ?? {}) }} payroll={data ?? null} denied={error === 'forbidden'} />;
}

function SettingsRefusal({ denied, code }: { denied: boolean; code: string }) {
  const { err } = useCopy();
  const refusal = denied ? 'forbidden' : code;
  return refusal ? <Banner icon="alert-circle-outline" tone="problem" role="alert" text={err(refusal)} /> : null;
}

function AdminSettingsForm({ initial, payroll, denied }: { initial: Settings; payroll: SettingsResponse | null; denied: boolean }) {
  const { me, refresh, signOut, language, setLanguage } = useSession();
  const { c, money, err, rtl, market } = useCopy();
  const scroll = useRef<ScrollView>(null);
  const [values, setValues] = useState(() => toText(initial));
  // Keys this admin has typed into since the server last confirmed the form. Only these are reviewed and sent:
  // comparing text against the mount value would miss a reversal (12 → 10 looks unedited when 10 was loaded).
  const [touched, setTouched] = useState<Partial<Record<keyof Settings, true>>>({});
  // What the server last confirmed. A failed save clears it: a lost reply may hide a committed write,
  // so the next comparison reads /me first instead of trusting an old copy.
  const [baseline, setBaseline] = useState<Settings | null>(initial);
  const [payrollAvailable, setPayrollAvailable] = useState(typeof payroll?.pickupPayPerKm === 'number');
  const [busy, setBusy] = useState(false);
  const payrollApplied = useRef(false);
  const touchedRef = useRef(touched);
  // Apply the first payload once, and only onto keys not yet typed.
  useEffect(() => {
    if (!payroll || payrollApplied.current) return;
    payrollApplied.current = true;
    const { values: next, payrollAvailable: supported } = readSettings(payroll);
    setPayrollAvailable(supported);
    const typed = touchedRef.current;
    setValues(current => {
      const merged = toText(next);
      for (const key of Object.keys(typed) as (keyof Settings)[]) merged[key] = current[key];
      return merged;
    });
    setBaseline(current => current ? next : current); // a failed save left this unknown: do not invent a baseline
  }, [payroll]);
  // Separate synchronous guards: web's window.confirm invokes commit() while save() is still on the stack.
  const saveOnce = useOnce();
  const commitOnce = useOnce();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saveRefusal, setSaveRefusal] = useState('');
  const [logoutError, setLogoutError] = useState('');
  const [bad, setBad] = useState(''); // the setting the server would refuse: its own field says so

  // The write carries exactly the keys the admin reviewed, so a concurrent edit to any other key survives.
  // `expected` is the value each of those keys had in the review: the server refuses the write if another admin
  // has changed one of them since, so a review never overwrites a change it did not show.
  const commit = (patch: Record<string, number>, expected: Record<string, number>) => commitOnce(async () => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      // The reply is the server's settings after this write: it becomes the comparison baseline.
      // Pre-payroll servers ignore the query and reply with a flat settings object.
      const { values: saved, payrollAvailable: supported } = readSettings(await api<SettingsResponse | LegacySettings>('/admin/settings?payroll=1', { ...patch, expected }, 'POST'));
      setPayrollAvailable(supported);
      payrollApplied.current = true; // The save response supersedes the initial payroll request.
      setBaseline(saved);
      setValues(toText(saved));
      setTouched({});
      touchedRef.current = {};
      await refresh();
      haptic.success();
      setBad('');
      setMessage(c.saved);
    } catch (e) {
      setBaseline(null); // A lost reply may hide a committed change; refresh before comparing again.
      haptic.error();
      showSaveError(e);
    } finally {
      setBusy(false);
    }
  });

  function showSaveError(error: unknown) {
    const code = errorCode(error);
    if (code === 'forbidden' || code === 'settings_changed') setSaveRefusal(code);
    else setError(err(error));
  }

  // After a failed save the last server state is unknown, so read /me directly. The session refresh
  // swallows network errors, which is why it cannot stand in for this read.
  async function currentSettings() {
    if (baseline) return { values: baseline, payrollAvailable };
    setBusy(true);
    try {
      const { values: settings, payrollAvailable: supported } = readSettings(await api<SettingsResponse>('/me?payroll=1'));
      setPayrollAvailable(supported);
      setBaseline(settings);
      return { values: settings, payrollAvailable: supported };
    } finally { setBusy(false); }
  }

  const save = () => saveOnce(async () => {
    if (busy) return;
    setError('');
    setSaveRefusal('');
    setMessage('');
    // Catch it on the screen that can name the field, instead of letting the server
    // store a 0 or a mistyped 2000 that only shows up on the next customer's quote.
    const numbers = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, tariffNumber(value)]));
    const invalid = invalidSetting(numbers);
    if (invalid) {
      haptic.error();
      setBad(String(invalid));
      setError(fill(c.set_invalid, { field: c[`set_${invalid}`] }));
      return;
    }
    const latest = await currentSettings().catch(e => { showSaveError(e); return null; });
    if (!latest) return;
    const before = latest.values;
    // Only fields this admin edited, and only where the server differs, are shown and sent. A field left
    // alone never goes out, so another admin's edit to it survives even after a lost reply.
    const keys = (Object.keys(numbers) as (keyof Settings)[]).filter(key => touched[key] && numbers[key] !== before[key]
      && (key !== 'pickupPayPerKm' || latest.payrollAvailable));
    if (!keys.length) { setMessage(c.saved); return; }
    // Shown the way the field shows it (percent for rates, ₪ for money), so the review reads like the form.
    const shown = (key: keyof Settings, value: number) => fractionSettings.includes(key) ? `${Math.round(value * 100)}%` : unitless(key) ? String(value) : money(value);
    const changes = keys.map(key => `${c[`set_${key}`]}: ${shown(key, before[key])} ${rtl ? '←' : '→'} ${shown(key, numbers[key])}`);
    const patch = Object.fromEntries(keys.map(key => [key, numbers[key]]));
    const expected = Object.fromEntries(keys.map(key => [key, before[key]]));
    confirm(fill(c.settingsReview, { changes: changes.join('\n') }), () => void commit(patch, expected), c.save, c.cancel, false);
  });

  const visibleKeys = (keys: (keyof Settings)[]) => keys.filter(key => settingVisible(key, me?.capabilities?.enabledServices, {
    payrollAvailable,
    pooling: !!me?.capabilities?.pooling,
    subscriptions: me?.capabilities?.subscriptions !== false,
  }));

  return <Screen scrollRef={scroll}>
    <Header title={c.settings} right={<IconButton icon="trail-sign-outline" label={c.roads} tone="muted" onPress={() => router.push('/roads')} />} />
    {groups.map(group => ({ ...group, visible: visibleKeys(group.keys) })).filter(group => group.visible.length > 0).map(group => <AdminLine key={group.title}>
      <Txt variant="h2" header>{c[group.title]}</Txt>
      {group.title === 'discounts' && <Txt variant="caption" style={{ marginBottom: space[3] }}>{c.percentNote}</Txt>}
      <AdminFields>{group.visible.map(key => <Field key={key} inline keyboardType="decimal-pad" disabled={busy}
        label={`${c[`set_${key}`]}${fractionSettings.includes(key) ? ` (${Math.round(tariffNumber(values[key]) * 100) || 0}%)` : unitless(key) ? '' : ` ${market.currency.symbol[language]}`}`}
        error={bad === key ? fill(c.set_invalid, { field: c[`set_${key}`] }) : undefined}
        value={values[key]} onChangeText={text => { setValues(v => ({ ...v, [key]: text })); touchedRef.current = { ...touchedRef.current, [key]: true }; setTouched(touchedRef.current); setMessage(''); if (bad === key) setBad(''); }} />)}</AdminFields>
    </AdminLine>)}
    <View style={{ gap: space[2], marginBottom: space[4] }}>
      <ErrorText>{error}</ErrorText>
      <SettingsRefusal denied={denied} code={saveRefusal} />
      {!!message && <View accessibilityLiveRegion="polite"><Txt variant="label">{message}</Txt></View>}
      <Button title={c.save} icon="save-outline" onPress={save} loading={busy} disabled={denied} />
    </View>
    <AlertAccountSettings />
    <Promos scroll={scroll} />
    <View style={{ gap: space[2], marginTop: space[4] }}>
      <Button title={c.language} icon="language-outline" variant="soft" onPress={() => setLanguage(language === 'ar' ? 'en' : 'ar')} />
      <ListGroup><PasswordCard /></ListGroup>
      <ErrorText>{logoutError}</ErrorText>
      <Button title={c.logout} icon="log-out-outline" variant="outline" onPress={() => confirm(c.logoutConfirm, () => {
        setLogoutError('');
        void signOut().catch(e => setLogoutError(err(e)));
      }, c.logout, c.no)} />
    </View>
  </Screen>;
}

type Promo = { id: number; code: string; amount: number; maxUses: number; uses: number; expiresAt: number; firstOrderOnly: boolean; active: boolean; live: boolean };
const blank = { code: '', amount: '10', maxUses: '100', days: '30', firstOrderOnly: false };

// Promo codes (SPEC-promo-codes.md): fixed shekel discounts Wind funds through the driver cash ledger.
function Promos({ scroll }: { scroll: RefObject<ScrollView | null> }) {
  const { palette } = useTheme();
  const { c, money, err } = useCopy();
  const { date } = useFormat();
  const { data, error: loadError, reload } = useApi<Promo[]>('/admin/promos');
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [stopError, setStopError] = useState<{ id: number; message: string } | null>(null);
  const [stoppingIdsState, setStoppingIdsState] = useState<Set<number>>(() => new Set());
  const stoppingIds = useRef<Set<number>>(new Set());
  const sectionY = useRef(0);
  const rowY = useRef<Record<number, number>>({});
  const createOnce = useOnce();
  const set = (key: keyof typeof blank) => (v: string) => { setForm(f => ({ ...f, [key]: v })); setError(''); setStopError(null); setMessage(''); };
  const create = () => createOnce(async () => {
    setBusy(true); setError(''); setStopError(null); setMessage('');
    try {
      await api('/admin/promos', { code: form.code.trim(), amount: tariffNumber(form.amount), maxUses: tariffNumber(form.maxUses), days: tariffNumber(form.days), firstOrderOnly: form.firstOrderOnly });
      haptic.success(); setForm(blank); setMessage(c.promoCreated); reload();
    } catch (e) { haptic.error(); setError(err(e)); } finally { setBusy(false); }
  });
  const revealStopError = (id: number) => {
    requestAnimationFrame(() => scroll.current?.scrollTo({ y: Math.max(0, sectionY.current + (rowY.current[id] ?? 0) - space[4]), animated: true }));
  };
  const stop = (p: Promo) => confirm(c.promoDeactivateConfirm, () => {
    if (stoppingIds.current.has(p.id)) return;
    stoppingIds.current.add(p.id);
    setStoppingIdsState(prev => { const next = new Set(prev); next.add(p.id); return next; });
    void (async () => {
      setError(''); setStopError(null);
      try { await api(`/admin/promos/${p.id}/deactivate`, {}); haptic.success(); await reload(); }
      catch (e) { setStopError({ id: p.id, message: err(e) }); revealStopError(p.id); }
      finally {
        stoppingIds.current.delete(p.id);
        setStoppingIdsState(prev => { if (!prev.has(p.id)) return prev; const next = new Set(prev); next.delete(p.id); return next; });
      }
    })();
  }, c.promoDeactivate, c.no);
  return <AdminLine onLayout={e => { sectionY.current = e.nativeEvent.layout.y; }}>
    <Txt variant="h2" header>{c.promos}</Txt>
    <Txt variant="caption" style={{ marginBottom: space[3] }}>{c.promosHint}</Txt>
    {!!loadError && <ErrorText>{err(loadError)}</ErrorText>}
    {data?.length === 0 && <Txt variant="caption" style={{ marginBottom: space[3] }}>{c.noPromos}</Txt>}
    {data?.map(p => <View key={p.id} onLayout={e => { rowY.current[p.id] = e.nativeEvent.layout.y; }}>
      <Row gap={space[2]} style={{ paddingVertical: space[2], borderBottomWidth: 1, borderBottomColor: palette.hair }}>
      <View style={{ flex: 1 }}>
        <Row gap={space[2]}><Txt variant="title">{`${p.code} · ${money(p.amount)}`}</Txt>
          <AdminStatus tone={p.live ? 'good' : 'quiet'}>{p.live ? c.promoActive : p.active ? c.promoExpired : c.promoEnded}</AdminStatus></Row>
        <Txt variant="micro">{fill(c.promoUses, { n: p.uses, max: p.maxUses, t: date(p.expiresAt) })}{p.firstOrderOnly ? ` · ${c.promoFirstOnly}` : ''}</Txt>
        {stopError?.id === p.id && <ErrorText>{stopError.message}</ErrorText>}
      </View>
      {p.live && <IconButton icon="pause-circle-outline" tone="muted" disabled={stoppingIdsState.has(p.id)} label={`${c.promoDeactivate} ${p.code}`} onPress={() => stop(p)} />}
      </Row>
    </View>)}
    <View style={{ marginTop: space[3] }}>
      <AdminFields>
        <Field label={c.promoCode} icon="pricetag-outline" value={form.code} onChangeText={set('code')} placeholder="WELCOME10" maxLength={16} />
        <Field label={c.promoAmount} keyboardType="number-pad" value={form.amount} onChangeText={set('amount')} maxLength={3} />
        <Field label={c.promoMaxUses} keyboardType="number-pad" value={form.maxUses} onChangeText={set('maxUses')} maxLength={5} />
        <Field label={c.promoDays} keyboardType="number-pad" value={form.days} onChangeText={set('days')} maxLength={2} />
      </AdminFields>
      <Txt variant="label" style={{ marginBottom: space[2] }}>{c.promoFirstOnly}</Txt>
      <Choices label={c.promoFirstOnly} items={[{ key: 'no', label: c.no }, { key: 'yes', label: c.yes }]} value={form.firstOrderOnly ? 'yes' : 'no'} onChange={k => setForm(f => ({ ...f, firstOrderOnly: k === 'yes' }))} />
      <ErrorText>{error}</ErrorText>
      {!!message && <View accessibilityLiveRegion="polite"><Txt variant="caption" style={{ marginBottom: space[2] }}>{message}</Txt></View>}
      <AdminActions><Button title={c.promoCreate} icon="add-circle-outline" variant="outline" loading={busy} disabled={!form.code.trim()} reason={c.promo_need_code} onPress={create} /></AdminActions>
    </View>
  </AdminLine>;
}
