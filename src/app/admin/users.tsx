import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from '../../session';
import { FlatList, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { AdminActions, AdminLine, AdminStatus, AdminTabs, useAdminColumns } from '../../admin-layout';
import { api, ApiError, useApi } from '../../api';
import { CaptainFacts, CaptainPapersCard } from '../../captain-papers-card';
import { isolate, listSep, ltr, vehicles, type Role, type User, type Vehicle } from '../../model';
import { useFormat } from '../../parts';
import { codeInput } from '../../phone/flow';
import {
  Button, Card, Choices, confirm, Empty, ErrorText, Field, fill, haptic, Header, Loading, Press, Row, Screen, screenContentStyle, screenScrollStyle, Txt, useCopy, usePullRefresh,
} from '../../ui';
import { useTheme } from '../../theme-context';
import { SkeletonList } from '../../wind-kit';

function shopReviewPath(user: User | undefined, profiles?: boolean) {
  if (!user) return null;
  const personalCaptain = profiles && user.role === 'driver';
  if (user.role !== 'customer' && !personalCaptain) return null;
  return `/admin/users/${user.id}/shop-review`;
}

type CashReviewProps = {
  note: string;
  disabled: boolean;
  loading: boolean;
  onChange: (note: string) => void;
  onReview: (note: string) => void;
};

function CashReview({ note, disabled, loading, onChange, onReview }: CashReviewProps) {
  const { c } = useCopy();
  const trimmed = note.trim();
  return <Card tone="warn" style={{ marginTop: 12, marginBottom: 4, gap: 8 }}>
    <Txt variant="title">{c.adminCashPaused}</Txt>
    <Txt variant="caption">{c.adminCashReview}</Txt>
    <Field label={c.adminNote} maxLength={500} value={note} onChangeText={onChange} multiline disabled={disabled} />
    <Button title={c.adminCashLift} disabled={disabled || trimmed.length < 5} loading={loading} onPress={() => onReview(trimmed)} />
  </Card>;
}

function ApprovalVehicle({ user, plateLabel }: { user: User; plateLabel: string }) {
  return <>
    {!!user.plate && <Txt variant="caption" selectable>{plateLabel} · {ltr(user.plate)}</Txt>}
    <CaptainFacts user={user} />
  </>;
}

type CaptainApprovalActionProps = {
  user: User;
  expanded: boolean;
  busy: number | null;
  profiles?: boolean;
  onApprove: (body: object) => void;
};

function CaptainApprovalAction({ user, expanded, busy, profiles, onApprove }: CaptainApprovalActionProps) {
  const { c } = useCopy();
  const approval = user.captainApproval;
  if (!approval && (profiles || user.role !== 'driver' || user.permanentlyApprovedAt)) return null;
  const body = approval ? { expectedApplicationId: approval.applicationId, expectedRevision: approval.revision, expectedState: approval.state } : { expectedStatus: user.status };
  return <>
    {approval && !expanded && <View style={{ gap: 4 }}><ApprovalVehicle user={user} plateLabel={c.plate} /></View>}
    <Button title={c.permanentlyApprove} size="sm" icon="checkmark-circle-outline" loading={busy === user.id} disabled={busy !== null} reason={c.wait_busy} label={`${c.permanentlyApprove}: ${user.name}`}
      onPress={() => confirm(fill(c.approvalConfirm, { name: isolate(user.name) }), () => onApprove(body), c.approve, c.cancel, false)} />
  </>;
}

export default function Users() {
  const { palette } = useTheme();
  const columns = useAdminColumns();
  const { c, err, language } = useCopy();
  const { date, time } = useFormat();
  const { me } = useSession();
  const [role, setRole] = useState<'all' | Role | 'no_papers'>('all');
  const [q, setQ] = useState('');
  // The search waits for a pause in typing, and the rows already on screen stay until the new ones arrive (no spinner per key).
  const [asked, setAsked] = useState('');
  useEffect(() => { const t = setTimeout(() => setAsked(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const path = `/admin/users?q=${encodeURIComponent(asked)}${role === 'all' ? '' : role === 'no_papers' ? '&role=driver&papers=missing' : `&role=${role}`}`;
  const fetched = useApi<User[]>(path);
  const { error, reload } = fetched;
  const [openId, setOpenId] = useState<number | null>(null);
  // Keep the rows already on screen only for the path that fetched them: a new role tab or search must not show (or leave
  // actionable) the previous tab's users while its own answer loads.
  const [kept, setKept] = useState<{ path: string; rows: User[] } | null>(null);
  if (fetched.data && fetched.data !== kept?.rows) setKept({ path, rows: fetched.data }); // adjusted during render, not in an effect
  else if (error && !fetched.data && kept) setKept(null); // revoked access or a failed search shows no rows from before
  const held = kept?.path === path ? kept.rows : null;
  const data = fetched.data ?? (error ? null : held);
  const openUser = data?.find(user => user.id === openId);
  const [busy, setBusy] = useState<number | null>(null);
  const pending = useRef<number | null>(null);
  const [actionError, setActionError] = useState('');
  // One user open at a time: a closed row is a scannable line (design review 17 Nov: ~300 px and four buttons per user).
  // A Dashboard paper warning names one captain. The names are used once, so the same link works again after this list was searched.
  const { captain, name: captainName, papers } = useLocalSearchParams<{ captain?: string; name?: string; papers?: string }>();
  useFocusEffect(useCallback(() => {
    if (papers !== 'missing') return;
    setRole('no_papers'); setQ(''); setAsked('');
    router.setParams({ papers: undefined });
  }, [papers]));
  useFocusEffect(useCallback(() => {
    if (!captain || !captainName) return;
    setRole('driver'); setQ(captainName); setAsked(captainName.trim()); setOpenId(Number(captain));
    router.setParams({ captain: undefined, name: undefined });
  }, [captain, captainName]));
  // The list is long and the error line sits above it: a failed action scrolls up to it, the card stays open as it was.
  const list = useRef<FlatList<User>>(null);
  const fail = (message: string) => { setActionError(message); list.current?.scrollToOffset({ offset: 0, animated: false }); };
  const [temp, setTemp] = useState<{ id: number; password: string } | null>(null);
  // Support caller check: a one-time code goes to the user's verified email and the caller reads it back.
  const [identity, setIdentity] = useState<{ id: number; code: string; confirmedAt?: number; proof?: string } | null>(null);
  // With no email path, what the admin checked goes in the audit. Held per account: a note about one caller must never justify another's reset.
  const [attestation, setAttestation] = useState({ id: 0, text: '' });
  const noteFor = (user: User) => attestation.id === user.id ? attestation.text : '';
  // Mirrors the server: an account the app can email passes the code check; otherwise the admin writes down what they checked.
  const resetByEmail = (user: User) => !!(me?.capabilities?.emailVerification && user.email && user.emailVerifiedAt);
  const resetBlocked = (user: User) => resetByEmail(user) ? !(identity?.id === user.id && identity.proof) : noteFor(user).trim().length < 10 || noteFor(user).trim().length > 300;
  const [editing, setEditing] = useState<{ id: number; name: string; email: string; phone: string; role: 'customer' | 'driver'; vehicle: Vehicle; plate: string } | null>(null);
  const reviewPath = shopReviewPath(openUser, me?.capabilities?.accountProfiles);
  const shopReview = useApi<{ paused: boolean; reason: string | null }>(reviewPath, 30_000);
  const [cashNote, setCashNote] = useState({ id: 0, text: '' });
  const cashNoteFor = (user: User) => cashNote.id === user.id ? cashNote.text : '';

  async function action(user: User, suffix: string, body?: object, method?: 'POST' | 'PATCH' | 'DELETE') {
    if (pending.current !== null) return;
    pending.current = user.id;
    setBusy(user.id); setActionError('');
    let recover = false;
    try {
      await api(`/admin/users/${user.id}${suffix}`, body, method);
      haptic.success(); setEditing(null); setTemp(null); await reload();
      if (suffix === '/shop-review') { setCashNote({ id: 0, text: '' }); await shopReview.reload(); }
    } catch (e) {
      // A courier mid-job: support confirms what happens to the parcels before the block goes through.
      if (e instanceof ApiError && e.message === 'carrying_parcels' && (!body || !('recovery' in body))) recover = true;
      else fail(err(e));
    } finally { pending.current = null; setBusy(null); }
    if (recover) confirm(c.blockCarrying, () => { void action(user, suffix, { ...body, recovery: 'return' }, method); }, c.block, c.cancel);
  }

  async function resetPassword(user: User) {
    if (pending.current !== null) return;
    pending.current = user.id;
    setBusy(user.id); setActionError('');
    try {
      const { password } = await api<{ password: string }>(`/admin/users/${user.id}/password`,
        identity?.id === user.id && identity.proof ? { proof: identity.proof } : { attestation: noteFor(user) });
      haptic.success(); setTemp({ id: user.id, password }); setAttestation({ id: 0, text: '' });
      if (identity?.id === user.id) setIdentity(null); // the receipt bought this one reset
    } catch (e) {
      fail(err(e));
      if (e instanceof ApiError && e.message === 'identity_check_required') setIdentity(null); // it lapsed: the button sends a fresh code
    }
    finally { pending.current = null; setBusy(null); }
  }

  async function identityStep(user: User) {
    if (pending.current !== null) return;
    pending.current = user.id;
    setBusy(user.id); setActionError('');
    try {
      if (identity?.id !== user.id) {
        await api(`/admin/users/${user.id}/identity-code`, {});
        setIdentity({ id: user.id, code: '' });
      } else {
        const { at, proof } = await api<{ at: number; proof: string }>(`/admin/users/${user.id}/identity-check`, { code: identity.code });
        setIdentity({ ...identity, confirmedAt: at, proof });
      }
      haptic.success();
    } catch (e) {
      haptic.error(); fail(err(e));
      if (e instanceof ApiError && e.message === 'code_expired') setIdentity(null); // the button sends a fresh one
    } finally { pending.current = null; setBusy(null); }
  }

  const refreshControl = usePullRefresh(reload);
  const header = <View>
    <Header title={c.users} />
    <Field label={c.search} value={q} onChangeText={setQ} placeholder={c.usersSearch} />
    <View style={{ marginBottom: 12 }}>
      <AdminTabs label={c.users} items={(['all', 'customer', 'driver', 'no_papers', 'admin'] as const).map(key => ({ key, label: key === 'all' ? c.all : key === 'no_papers' ? c.captainsNoPapers : c[key] }))} value={role} onChange={setRole} />
    </View>
    <ErrorText>{actionError || (data && error ? err(error) : undefined)}</ErrorText>
  </View>;

  return <Screen scroll={false}>
    <FlatList
      ref={list}
      data={data ?? []}
      extraData={{ openId, busy, editing, temp, identity, attestation, columns, language }}
      keyExtractor={user => String(user.id)}
      renderItem={({ item: user }) => <AdminLine>
        <Press onPress={() => setOpenId(openId === user.id ? null : user.id)} accessibilityState={{ expanded: openId === user.id }}
          accessibilityLabel={[user.name, user.phone, c[user.role], c[user.status], user.vehicle && c[user.vehicle], user.permanentlyApprovedAt && c.permanentlyApproved].filter(Boolean).join(listSep(language))}
          style={{ minHeight: 44, justifyContent: 'center' }}>
          <Row gap={12} style={{ alignItems: columns ? 'center' : 'flex-start', flexWrap: 'wrap' }}>
            <View style={{ flex: 1, minWidth: 130 }}>
              <Txt variant="title">{isolate(user.name)}</Txt>
              <Txt variant="caption">{user.phone && ltr(user.phone)}</Txt>
            </View>
            {columns && <Row gap={8} style={{ flex: 1, flexWrap: 'wrap' }}>
              <Txt variant="label">{c[user.role]}</Txt>
              {user.vehicle && <Txt variant="caption">{c[user.vehicle]}</Txt>}
              {!!user.permanentlyApprovedAt && <Txt variant="caption">{c.permanentlyApproved}</Txt>}
            </Row>}
            <AdminStatus tone={user.status === 'active' ? 'good' : user.status === 'pending' ? 'wait' : 'error'}>{c[user.status]}</AdminStatus>
            <Ionicons name={openId === user.id ? 'chevron-up' : 'chevron-down'} size={18} color={palette.secondary} />
            {!columns && <Row gap={8} style={{ width: '100%', flexWrap: 'wrap' }}>
              <Txt variant="label">{c[user.role]}</Txt>
              {user.vehicle && <Txt variant="caption">{c[user.vehicle]}</Txt>}
              {!!user.permanentlyApprovedAt && <Txt variant="caption">{c.permanentlyApproved}</Txt>}
            </Row>}
          </Row>
        </Press>
          {openId === user.id && <View style={{ gap: 4 }}>
            <Txt variant="caption" selectable>{user.phone ? `${ltr(user.phone)} · ` : ''}{c.phone} · {user.phoneVerifiedAt ? c.verified : c.unverified}</Txt>
            {!!user.email && <Txt variant="caption" selectable>{ltr(user.email)} · {user.emailVerifiedAt ? c.verified : c.unverified}</Txt>}
            <ApprovalVehicle user={user} plateLabel={c.plate} />
            {shopReview.data?.paused && <CashReview note={cashNoteFor(user)} disabled={busy !== null} loading={busy === user.id}
              onChange={text => setCashNote({ id: user.id, text })}
              onReview={note => { void action(user, '/shop-review', { note }); }} />}
            <Txt variant="micro">{date(user.createdAt)}</Txt>
          </View>}
          {openId === user.id && user.role === 'driver' && user.captainApproval?.state !== 'under_review' && user.vehicle && user.vehicle !== 'bicycle' && <CaptainPapersCard key={`papers-${user.id}`} user={user} />}
          {openId === user.id && user.role !== 'admin' && me?.capabilities?.emailVerification && user.email && user.emailVerifiedAt && <View style={{ marginTop: 12 }}>
            <Txt variant="label">{c.identityTitle}</Txt>
            {identity?.id === user.id && identity.confirmedAt
              ? <Txt variant="title" style={{ color: palette.olive, marginTop: 6 }}>{fill(c.identityConfirmed, { time: time(identity.confirmedAt) })}</Txt>
              : <>
                <Txt variant="caption" style={{ marginVertical: 6 }}>{fill(c.identityBody, { email: user.email ? ltr(user.email) : '' })}</Txt>
                {identity?.id === user.id && <Field label={c.emailCodeLabel} value={identity.code} keyboardType="number-pad" maxLength={6} disabled={busy !== null}
                  onChangeText={code => setIdentity({ id: user.id, code: codeInput(code) })} />}
                <Button title={identity?.id === user.id ? c.identityCheck : c.identitySend} icon={identity?.id === user.id ? 'shield-checkmark-outline' : 'mail-outline'} variant="soft"
                  loading={busy === user.id} disabled={busy !== null || (identity?.id === user.id && identity.code.length !== 6)} reason={busy !== null ? c.wait_busy : c.code_six_digits} onPress={() => identityStep(user)} />
              </>}
          </View>}
          {user.role !== 'admin' && (openId === user.id || !!user.captainApproval || user.role === 'driver' && !user.permanentlyApprovedAt) && <View style={{ gap: 8 }}>
            <CaptainApprovalAction user={user} expanded={openId === user.id} busy={busy} profiles={me?.capabilities?.accountProfiles}
              onApprove={body => action(user, '/approve', body)} />
            {openId === user.id && <><AdminActions>
              <Button title={c.editUser} label={`${c.editUser}: ${user.name}`} size="sm" variant="outline" disabled={busy !== null} reason={c.wait_busy} onPress={() => setEditing({ id: user.id, name: user.name, email: user.email ?? '', phone: user.phone, role: user.role as 'customer' | 'driver', vehicle: user.vehicle ?? 'car', plate: user.plate ?? '' })} />
              <Button title={user.status === 'blocked' ? c.unblock : c.block} label={`${user.status === 'blocked' ? c.unblock : c.block}: ${user.name}`} size="sm" variant={user.status === 'blocked' ? 'soft' : 'danger'} disabled={busy !== null} reason={c.wait_busy}
                onPress={() => user.status === 'blocked'
                  ? action(user, '', { status: !me?.capabilities?.accountProfiles && user.role === 'driver' && !user.permanentlyApprovedAt ? 'pending' : 'active' }, 'PATCH')
                  : confirm(fill(c.blockConfirm, { name: isolate(user.name) }), () => action(user, '', { status: 'blocked' }, 'PATCH'), c.block, c.cancel)} />
            </AdminActions>
            {editing?.id === user.id && <Card style={{ marginBottom: 0 }}>
              <Field label={c.name} value={editing.name} onChangeText={name => setEditing({ ...editing, name })} maxLength={60} disabled={busy !== null} />
              <Field label={c.email} value={editing.email} onChangeText={email => setEditing({ ...editing, email })} keyboardType="email-address" maxLength={254} disabled={busy !== null} />
              <Field label={c.phone} value={editing.phone} onChangeText={phone => setEditing({ ...editing, phone })} keyboardType="phone-pad" disabled={busy !== null} />
              <Choices label={`${c.customer} · ${c.driver}`} items={[{ key: 'customer', label: c.customer }, { key: 'driver', label: c.driver }]} value={editing.role} onChange={next => setEditing({ ...editing, role: next })} disabled={busy !== null} />
              {editing.role === 'driver' && <View style={{ marginTop: 8 }}><Choices label={c.vehicle} items={vehicles.map(key => ({ key, label: c[key] }))} value={editing.vehicle} onChange={vehicle => setEditing({ ...editing, vehicle })} disabled={busy !== null} /></View>}
              {editing.role === 'driver' && editing.vehicle !== 'bicycle' && <Field label={c.plate} value={editing.plate} onChangeText={plate => setEditing({ ...editing, plate })} placeholder={c.plateHint} maxLength={12} disabled={busy !== null} />}
              <Row style={{ marginVertical: 10 }}>
                <View style={{ flex: 1 }}><Button title={c.save} loading={busy === user.id} onPress={() => {
                  const save = () => action(user, '', { name: editing.name, email: editing.email || null, phone: editing.phone, role: editing.role, expectedRole: user.role, vehicle: editing.vehicle, plate: editing.vehicle === 'bicycle' ? null : editing.plate.trim() || null }, 'PATCH');
                  // A role change moves the account to another app: name the person, phone and both roles first. Otherwise save as before.
                  if (editing.role !== user.role) confirm(fill(c.userRoleChangeConfirm, { name: `${isolate(user.name)} · ${ltr(user.phone)}`, from: c[user.role], to: c[editing.role] }), save, c.save, c.cancel, false);
                  else void save();
                }} /></View>
                <View style={{ flex: 1 }}><Button title={c.cancel} variant="ghost" disabled={busy !== null} reason={c.wait_busy} onPress={() => setEditing(null)} /></View>
              </Row>
              {temp?.id === user.id ? <Txt variant="title" selectable center style={{ color: palette.warn }}>{fill(c.tempPassword, { password: temp.password })}</Txt>
                : <>
                  {!resetByEmail(user) && <Field label={c.resetAttestation} value={noteFor(user)} onChangeText={text => setAttestation({ id: user.id, text })} placeholder={c.resetAttestationHint} maxLength={300} multiline disabled={busy !== null} />}
                  <Button title={c.resetPassword} icon="key-outline" variant="ghost" disabled={busy !== null || resetBlocked(user)} reason={busy !== null ? c.wait_busy : resetByEmail(user) ? c.resetNeedsIdentity : c.resetNeedsAttestation}
                    onPress={() => confirm(fill(c.resetConfirm, { name: isolate(user.name) }), () => resetPassword(user), c.resetPassword, c.cancel)} />
                </>}
            </Card>}
            <Button title={c.deleteAccount} label={`${c.deleteAccount}: ${user.name}`} icon="trash-outline" variant="danger" size="sm" disabled={busy !== null} reason={c.wait_busy}
              onPress={() => confirm(fill(c.deleteUserConfirm, { name: isolate(user.name) }), () => action(user, '', undefined, 'DELETE'), c.deleteAccount, c.cancel)} />
            </>}
          </View>}
      </AdminLine>}
      ListHeaderComponent={header}
      ListEmptyComponent={!data ? (error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />) : <Empty icon="people-outline" title={c.noUsers} />}
      refreshControl={refreshControl}
      style={screenScrollStyle}
      contentContainerStyle={screenContentStyle}
      initialNumToRender={12}
      maxToRenderPerBatch={10}
      windowSize={7}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    />
  </Screen>;
}
