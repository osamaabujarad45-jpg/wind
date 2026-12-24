// Wind 4 Captain sign-up views (Group 7): Q-CaptainCar and Q-CaptainPapers.
// Rebuilt with src/ui.tsx and src/wind-kit.tsx from tasks/WIND-DESIGN-HANDOFF-2026-12-07/screens/.
import { useState } from 'react';
import { Modal, Platform, StyleSheet, Switch, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { aloud, ltr, type Vehicle } from './model';
import {
  CAPTAIN_PAPERS_AT_SIGNUP,
  CAPTAIN_VEHICLE_ORDER,
  captainSignupSteps,
  carStepReady,
  clampSeats,
  missingCaptainPapers,
  seatBounds,
  supportsSharedRides,
  type CaptainPaperKey,
  type CaptainPaperNumbers,
  type CarStepInput,
} from './captain-signup';
import { face, palettes, radius, sizes, space } from './theme';
import { themedStyles, useTheme } from './theme-context';
import { Button, Card, ErrorText, Field, fill, maxScale, Press, Row, Txt, useCopy } from './ui';
import { SafetyRow } from './wind-kit';

/** Sign-up progress bar: You -> Car -> (Papers, while sign-up asks for them) -> Review. */
export function CaptainSignupSteps({ active }: { active: 'car' | 'papers' | 'review' }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c } = useCopy();
  const steps = captainSignupSteps();
  const labels = { you: c.captainStepYou, car: c.captainStepCar, papers: c.captainStepPapers, review: c.captainStepReview };
  return <Row gap={space[2]} style={{ marginBottom: space[3] }}>
    {steps.map((step, idx) => {
      const done = idx <= steps.indexOf(active);
      return <View key={step} style={styles.stepCol}>
        <View style={[styles.stepBar, { backgroundColor: done ? palette.ink : palette.line }]} />
        <Txt variant="micro" style={{ color: done ? palette.ink : palette.secondary }}>{labels[step]}</Txt>
      </View>;
    })}
  </Row>;
}

/** Q-CaptainCar: Car, Van, Small truck; make/colour/year/plate; seats stepper; shared-rides toggle. */
export function CaptainCarStep({ value, onChange, onNext, busy, error }: {
  value: CarStepInput;
  onChange: (next: CarStepInput) => void;
  onNext: () => void;
  busy?: boolean;
  error?: string;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, money, row } = useCopy();
  const [minSeats, maxSeats] = seatBounds(value.vehicle);
  const canShare = supportsSharedRides(value.vehicle);
  const ready = carStepReady(value);

  const pickVehicle = (vehicle: Vehicle) => {
    const [, max] = seatBounds(vehicle);
    const seats = max > 0 ? clampSeats(vehicle, value.seats || max) : 0;
    onChange({ ...value, vehicle, seats, sharedRides: supportsSharedRides(vehicle) ? value.sharedRides : false });
  };

  return <View style={styles.stack}>
    <Txt variant="h1" header>{c.captainCarTitle}</Txt>
    <View accessibilityRole="radiogroup" accessibilityLabel={aloud(c.vehicle)} style={[styles.chipsWrap, { flexDirection: row }]}>
      {CAPTAIN_VEHICLE_ORDER.map(v => {
        const on = value.vehicle === v;
        const label = v === 'truck' ? c.captainSmallTruck : c[v];
        return <Press key={v} accessibilityRole="radio" accessibilityLabel={aloud(label)}
          accessibilityState={{ checked: on }} disabled={busy}
          onPress={() => pickVehicle(v)}
          style={[styles.chip, on && { backgroundColor: palette.ink, borderColor: palette.ink }]}>
          <Txt variant="label" style={on ? { color: palette.card } : undefined}>{label}</Txt>
        </Press>;
      })}
    </View>

    <Field label={c.captainMakeModel} value={value.make} onChangeText={make => onChange({ ...value, make })}
      placeholder={c.captainMakeHint} maxLength={40} disabled={busy} />
    <Row gap={space[2]} style={{ alignItems: 'flex-start' }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Field label={c.captainColour} value={value.colour} onChangeText={colour => onChange({ ...value, colour })}
          placeholder={c.captainColourHint} maxLength={30} disabled={busy} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Field label={c.captainYear} value={value.year}
          onChangeText={year => onChange({ ...value, year: year.replace(/\D/g, '').slice(0, 4) })}
          placeholder="2016" keyboardType="number-pad" maxLength={4} disabled={busy} />
      </View>
    </Row>

    <Field label={c.plate} value={value.plate}
      onChangeText={plate => onChange({ ...value, plate })}
      placeholder={c.plateHint} maxLength={12} disabled={busy} />

    {maxSeats > 0 && <Row gap={space[3]} style={styles.splitRow}>
      <Txt variant="title" style={{ flex: 1 }}>{c.captainSeatsLabel}</Txt>
      <Row gap={space[2]}>
        <Press accessibilityRole="button" accessibilityLabel={aloud(`${c.stepperDecrease} ${c.captainSeatsLabel}`)}
          disabled={busy || value.seats <= minSeats}
          onPress={() => onChange({ ...value, seats: clampSeats(value.vehicle, value.seats - 1) })}
          style={[styles.stepBtn, (busy || value.seats <= minSeats) && styles.dim]}>
          <Txt variant="title">−</Txt>
        </Press>
        <Txt variant="title" style={[styles.num, { minWidth: 28, textAlign: 'center' }]}>{String(value.seats)}</Txt>
        <Press accessibilityRole="button" accessibilityLabel={aloud(`${c.stepperIncrease} ${c.captainSeatsLabel}`)}
          disabled={busy || value.seats >= maxSeats}
          onPress={() => onChange({ ...value, seats: clampSeats(value.vehicle, value.seats + 1) })}
          style={[styles.stepBtn, (busy || value.seats >= maxSeats) && styles.dim]}>
          <Txt variant="title">+</Txt>
        </Press>
      </Row>
    </Row>}

    {canShare && <Row gap={space[3]} style={styles.splitRow}>
      <View style={{ flex: 1 }}>
        <Txt variant="title">{c.captainSharedTitle}</Txt>
        <Txt variant="caption">{fill(c.captainSharedSub, { p: money(9) })}</Txt>
      </View>
      <Switch value={value.sharedRides} disabled={busy}
        onValueChange={sharedRides => onChange({ ...value, sharedRides })}
        accessibilityLabel={aloud(c.captainSharedTitle)}
        trackColor={{ true: palette.olive, false: palette.field }} thumbColor={palette.card}
        // the same switch as the shop's stock list; react-native-web needs its own prop while on
        {...(Platform.OS === 'web' && { activeThumbColor: palette.card })} />
    </Row>}

    <Txt variant="caption">{c.captainCarVisibleNote}</Txt>
    <ErrorText>{error}</ErrorText>
    <Button title={CAPTAIN_PAPERS_AT_SIGNUP ? c.captainNextPapers : c.captainSubmitForReview} loading={busy} disabled={busy || !ready}
      reason={!ready ? c.captainCarIncomplete : undefined}
      onPress={onNext} />
  </View>;
}

/** Q-CaptainPapers: Licence and Registration numbers; Insurance is "Not needed for now · Later". */
export function CaptainPapersStep({ papers, busy, error, onOpen, onSubmit }: {
  papers: CaptainPaperNumbers;
  busy: boolean;
  error: string;
  onOpen: (key: CaptainPaperKey) => void;
  onSubmit: () => void;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, row } = useCopy();
  const missing = missingCaptainPapers(papers);
  const ready = missing.length === 0;

  const requiredRows: { key: CaptainPaperKey; title: string; sub: string }[] = [
    { key: 'licence', title: c.captainPaperLicence, sub: c.captainPaperLicenceSub },
    { key: 'registration', title: c.captainPaperRegistration, sub: c.captainPaperRegistrationSub },
  ];

  return <View style={styles.stack}>
    <Txt variant="h1" header>{c.captainPapersTitle}</Txt>
    <Txt variant="body">{c.captainPapersBody}</Txt>
    <Card style={styles.papersCard}>
      {requiredRows.map((item, idx) => {
        const added = papers[item.key];
        return <View key={item.key} style={[styles.paperRow, { flexDirection: row }, idx > 0 && styles.paperDivider]}>
          <View style={[styles.paperBadge, { backgroundColor: added ? palette.olivePale : palette.muted }]}>
            <Ionicons name={added ? 'checkmark' : 'add'} size={18} color={added ? palette.olive : palette.ink} />
          </View>
          <View style={styles.paperGrow}>
            <Txt variant="title">{item.title}</Txt>
            <Txt variant="caption">{added ? ltr(added) : item.sub}</Txt>
          </View>
          {added ? <Press accessibilityRole="button" accessibilityLabel={aloud(`${c.captainPaperRetake} ${item.title}`)}
            disabled={busy} onPress={() => onOpen(item.key)} style={styles.addedTag}>
            <Txt variant="label" style={{ color: palette.olive }}>{c.captainPaperAdded}</Txt>
          </Press> : <Press accessibilityRole="button" accessibilityLabel={aloud(`${c.captainPaperAdd} ${item.title}`)}
            disabled={busy} onPress={() => onOpen(item.key)} style={styles.addBtn}>
            <Txt variant="label">{c.captainPaperAdd}</Txt>
          </Press>}
        </View>;
      })}
      {/* Owner rule (7 Dec 2026): Insurance is not needed for now; row stays for later with zero warnings/blocks. */}
      <View style={[styles.paperRow, { flexDirection: row }, styles.paperDivider]}>
        <View style={[styles.paperBadge, { backgroundColor: palette.muted }]}>
          <Ionicons name="remove" size={18} color={palette.secondary} />
        </View>
        <View style={styles.paperGrow}>
          <Txt variant="title">{c.captainPaperInsurance}</Txt>
          <Txt variant="caption">{c.captainInsuranceNotNeeded}</Txt>
        </View>
        <Txt variant="label" style={{ color: palette.secondary }}>{c.captainLater}</Txt>
      </View>
    </Card>
    <SafetyRow icon="shield-outline">{c.captainPapersPrivacy}</SafetyRow>
    <ErrorText>{error}</ErrorText>
    <Button title={ready ? c.captainSubmitForReview : fill(c.captainAddMoreToContinue, { n: missing.length })}
      loading={busy} disabled={busy || !ready}
      onPress={onSubmit} />
  </View>;
}

/** The number printed on one paper, on the Night sheet the design drew for papers. */
export function PaperNumberModal({ docKey, docTitle, onDone, onClose }: {
  docKey: CaptainPaperKey | null;
  docTitle: string;
  onDone: (key: CaptainPaperKey, number: string) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const { c, rtl } = useCopy();
  const night = palettes.night;
  const [text, setText] = useState('');
  const ready = text.trim().length >= 3;
  const close = () => { setText(''); onClose(); };
  if (!docKey) return null;
  return <Modal visible transparent animationType="fade" onRequestClose={close}>
    <View style={[styles.camBackdrop, { backgroundColor: night.paper }]}>
      <Row gap={space[3]} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <Press accessibilityRole="button" accessibilityLabel={aloud(c.close)} onPress={close}
          style={[styles.camClose, { backgroundColor: night.muted }]}>
          <Ionicons name="close" size={20} color={night.ink} />
        </Press>
        <View style={[styles.camTag, { backgroundColor: night.muted }]}>
          <Txt variant="label" style={{ color: night.ink }}>{docTitle}</Txt>
        </View>
        <View style={{ width: sizes.touchMin }} />
      </Row>

      <View style={[styles.camFrame, { borderColor: night.forest, backgroundColor: night.card }]}>
        <Ionicons name="document-text-outline" size={42} color={night.forest} />
      </View>

      <View style={styles.camNativeBox}>
        <Txt variant="label" style={{ color: night.ink }}>{c.docCameraRefLabel}</Txt>
        <TextInput
          maxFontSizeMultiplier={maxScale}
          accessibilityLabel={aloud(c.docCameraRefLabel)}
          value={text}
          onChangeText={setText}
          placeholder={c.docCameraRefHint}
          placeholderTextColor={night.secondary}
          maxLength={40}
          style={[styles.nightInput, { backgroundColor: night.card, borderColor: night.field, color: night.ink, textAlign: rtl ? 'right' : 'left' }]}
        />
        <Press accessibilityRole="button" accessibilityLabel={aloud(c.docCameraConfirmRef)}
          disabled={!ready}
          onPress={() => { onDone(docKey, text.trim()); close(); }}
          style={[styles.nightPrimaryBtn, { backgroundColor: ready ? night.forest : night.muted }]}>
          <Txt variant="title" style={{ color: ready ? night.onFill : night.secondary }}>{c.docCameraConfirmRef}</Txt>
        </Press>
      </View>
    </View>
  </Modal>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  stack: { gap: space[3] },
  stepCol: { flex: 1, gap: space[1] },
  stepBar: { height: space[1], borderRadius: radius.pill },
  chipsWrap: { flexWrap: 'wrap', gap: space[2] },
  chip: { minHeight: sizes.touchMin, paddingHorizontal: space[4], borderRadius: radius.md, borderWidth: 1, borderColor: palette.secondary, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center' },
  splitRow: { justifyContent: 'space-between', alignItems: 'center', paddingVertical: space[1] },
  stepBtn: { width: sizes.control, height: sizes.control, borderRadius: radius.pill, borderWidth: 1, borderColor: palette.secondary, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.45 },
  num: { fontVariant: ['tabular-nums'], writingDirection: 'ltr' },
  papersCard: { paddingVertical: space[1], paddingHorizontal: space[3], gap: 0 },
  paperRow: { alignItems: 'center', gap: space[3], paddingVertical: space[3], minHeight: sizes.rowTall },
  paperDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.hair },
  paperBadge: { width: 36, height: 36, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  paperGrow: { flex: 1, minWidth: 0, gap: space[1] },
  addBtn: { minHeight: sizes.touchMin, minWidth: 64, paddingHorizontal: space[3], borderRadius: radius.pill, borderWidth: 1, borderColor: palette.secondary, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center' },
  addedTag: { minHeight: sizes.touchMin, paddingHorizontal: space[2], justifyContent: 'center' },
  camBackdrop: { flex: 1, paddingHorizontal: space[4], paddingTop: space[12], paddingBottom: space[8], justifyContent: 'space-between' },
  camClose: { width: sizes.touchMin, height: sizes.touchMin, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  camTag: { paddingHorizontal: space[3], paddingVertical: space[1], borderRadius: radius.pill },
  camFrame: { alignSelf: 'center', width: '92%', maxWidth: 340, height: 210, borderRadius: radius.lg, borderWidth: 3, alignItems: 'center', justifyContent: 'center', padding: space[4] },
  camNativeBox: { gap: space[3] },
  nightPrimaryBtn: { minHeight: sizes.controlLg, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[5] },
  nightInput: { minHeight: sizes.control, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space[3], fontFamily: face.regular, fontSize: 15, lineHeight: 26 },
}));
