import { useRef, useState } from 'react';
import { View } from 'react-native';
import { AdminActions, AdminDisclosure, AdminFields, AdminStatus } from './admin-layout';
import { api, useApi } from './api';
import { applicationFacts, paperDay, paperEnd, paperReason, paperRefOk, paperStates, PAPER_KINDS, type CaptainPapers, type PaperKind, type PaperState, unexplainedRefusal } from './captain-papers';
import { licenceExpiryError, licenceExpiryText } from './merchant-input';
import { isolate, licenceExpiryFromText, ltr, type User } from './model';
import { Button, Card, confirm, ErrorText, Field, fill, haptic, Loading, Row, Txt, useCopy } from './ui';

const TONE = { valid: 'good', soon: 'wait', expired: 'error', stopped: 'error', missing: 'quiet' } as const;
type Draft = { days: Record<PaperKind, string>; ref: string; reason: string; touched: Partial<Record<PaperKind, true>>; tried?: 'save' | 'stop' };

/** Users > a captain: which papers Wind has checked, when each one ends, and the form that records or stops them. */
export function CaptainPapersCard({ user }: { user: User }) {
  const { c } = useCopy();
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(false); // stays mounted once opened: folding it away keeps the draft and a running save
  return <View>
    <AdminDisclosure label={c.captainPapers} accessibilityLabel={`${c.captainPapers}: ${user.name}`} open={open} onPress={() => { setOpen(!open); setSeen(true); }} />
    {seen && <View style={!open && { display: 'none' }}><Papers user={user} /></View>}
  </View>;
}

function Papers({ user }: { user: User }) {
  const { c, err } = useCopy();
  const path = `/admin/driver-docs/${user.id}`;
  const { data, error, reload } = useApi<CaptainPapers>(path);
  const [now] = useState(() => Date.now());
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<'save' | 'stop' | null>(null);
  const pending = useRef(false);
  const [failure, setFailure] = useState('');
  const paper: Record<PaperKind, string> = { driver_license: c.captainPaperLicence, vehicle_registration: c.captainPaperRegistration, vehicle_inspection: c.captainPaperInspection };
  const final = error === 'sqlite_driver_docs_only' || error === 'forbidden'; // asking again cannot help
  if (!data) return error ? <View><ErrorText>{err(error)}</ErrorText>{!final && <Loading failed onRetry={reload} />}</View> : <Loading />;
  const papers = paperStates(data, user.vehicle, now);
  const refusal = unexplainedRefusal(papers, data.refusal);
  const status = ({ state, expiresAt }: PaperState) => {
    const text = { valid: c.paperValid, soon: c.paperSoon, expired: c.paperExpired, stopped: c.paperStopped, missing: c.paperMissing }[state];
    return fill(text, { date: expiresAt === null ? '' : ltr(paperDay(expiresAt)) });
  };
  const edit = () => { setFailure(''); setDraft({ ref: '', reason: '', touched: {},
    days: Object.fromEntries(papers.map(p => [p.kind, p.expiresAt === null ? '' : paperDay(p.expiresAt)])) as Draft['days'] }); };

  async function send(kind: 'save' | 'stop', suffix: string, body: object) {
    if (pending.current) return;
    pending.current = true;
    setBusy(kind); setFailure('');
    try {
      await api(`${path}${suffix}`, body);
      haptic.success(); setDraft(null); await reload();
    } catch (e) { haptic.error(); setFailure(err(e)); }
    finally { pending.current = false; setBusy(null); }
  }
  const evidence = draft && { evidenceRef: draft.ref.trim(), reason: paperReason(draft.reason) };
  const evidenceOk = !!draft && paperRefOk(draft.ref) && paperReason(draft.reason).length >= 5;
  const dayOk = (kind: PaperKind) => !!draft && paperEnd(licenceExpiryFromText(draft.days[kind])) > now;
  // The buttons stay pressable: what is missing shows on its own field.
  const ready = (kind: 'save' | 'stop') => {
    setDraft(d => d && { ...d, tried: kind });
    if (evidenceOk && (kind === 'stop' || PAPER_KINDS.every(dayOk))) return true;
    haptic.error();
    return false;
  };
  const save = () => {
    if (!evidence) return;
    if ((user.plate ?? '').trim().length < 2) { setFailure(c.err_invalid_plate); return; } // the plate belongs to the account: Edit, above
    if (!draft || !ready('save')) return;
    const from = now - 86_400_000; // a phone clock ahead of the server must not make a paper start in the future
    const checks = PAPER_KINDS.map(kind => ({ kind, validFrom: from, expiresAt: paperEnd(licenceExpiryFromText(draft.days[kind])) }));
    void send('save', '', { plate: user.plate, vehicleClass: user.vehicle, validUntil: Math.max(...checks.map(check => check.expiresAt)), checks, ...evidence });
  };

  return <View style={{ gap: 8 }}>
    {papers.map(p => <Row key={p.kind} gap={12} style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
      <Txt variant="label">{paper[p.kind]}</Txt>
      <AdminStatus tone={TONE[p.state]}>{status(p)}</AdminStatus>
    </Row>)}
    <ErrorText>{failure || (error || refusal ? err((error || refusal)!) : undefined)}</ErrorText>
    {!!error && !final && <Loading failed onRetry={reload} />}
    {!draft ? <AdminActions><Button title={c.papersRecord} label={`${c.papersRecord}: ${user.name}`} size="sm" variant="outline" icon="document-text-outline" onPress={edit} /></AdminActions>
      : <Card style={{ marginBottom: 8 }}>
        <Txt variant="caption" style={{ marginBottom: 12 }}>{c.papersRule}</Txt>
        <AdminFields>
          {PAPER_KINDS.map(kind => <Field key={kind} label={fill(c.paperEnds, { paper: paper[kind] })} value={draft.days[kind]} placeholder="2027-12-31" keyboardType="number-pad" maxLength={10} disabled={!!busy}
            onChangeText={text => setDraft({ ...draft, days: { ...draft.days, [kind]: licenceExpiryText(text) } })} onBlur={() => setDraft(d => d && { ...d, touched: { ...d.touched, [kind]: true } })}
            error={draft.tried === 'save' && !dayOk(kind) || licenceExpiryError(draft.days[kind], now - 86_400_000, !!draft.touched[kind]) ? c.paperDateNeeded : undefined} />)}
        </AdminFields>
        <AdminFields>
          <Field label={c.docCameraRefLabel} value={draft.ref} placeholder="WIND-2027-014" keyboardType="email-address" maxLength={160} autoCorrect={false} disabled={!!busy} onChangeText={ref => setDraft({ ...draft, ref })}
            error={(draft.tried || draft.ref.trim().length > 2) && !paperRefOk(draft.ref) ? fill(c.paperRefNeeded, { ref: ltr('WIND-2027-014') }) : undefined} />
          <Field label={c.proofResetReason} value={draft.reason} maxLength={500} disabled={!!busy} onChangeText={reason => setDraft({ ...draft, reason })}
            error={draft.tried && paperReason(draft.reason).length < 5 ? c.err_reason_required : undefined} />
        </AdminFields>
        <AdminActions>
          <Button title={c.save} label={`${c.save}: ${c.captainPapers} · ${user.name}`} size="sm" loading={busy === 'save'} disabled={!!busy} onPress={save} />
          {data.eligibility?.state === 'approved' && <Button title={c.papersStop} label={`${c.papersStop}: ${user.name}`} size="sm" variant="danger" loading={busy === 'stop'} disabled={!!busy}
            onPress={() => ready('stop') && confirm(fill(c.papersStopConfirm, { name: isolate(user.name) }), () => void send('stop', '/revoke', { kind: 'driver_license', ...evidence }), c.papersStop, c.cancel)} />}
          <Button title={c.cancel} label={`${c.cancel}: ${c.captainPapers} · ${user.name}`} size="sm" variant="ghost" disabled={!!busy} onPress={() => { setDraft(null); setFailure(''); }} />
        </AdminActions>
      </Card>}
  </View>;
}

/** The applicant's own words about the car (and paper numbers), wherever a captain is decided or looked up. */
export function CaptainFacts({ user }: { user: User }) {
  const { c } = useCopy();
  const { car, seats, licence, registration } = applicationFacts(user);
  const lines = [[car && isolate(car), seats && `${c.captainSeatsLabel}: ${seats}`].filter(Boolean).join(' · '),
    licence && `${c.captainPaperLicence}: ${ltr(licence)}`, registration && `${c.captainPaperRegistration}: ${ltr(registration)}`].filter(Boolean) as string[];
  return lines.map(line => <Txt key={line} variant="caption" selectable>{line}</Txt>);
}
