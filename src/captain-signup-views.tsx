// Wind 4 Captain sign-up views (Group 7): Q-CaptainCar, Q-CaptainPapers, and Q-DocCamera.
// Rebuilt with src/ui.tsx and src/wind-kit.tsx from tasks/WIND-DESIGN-HANDOFF-2026-12-07/screens/.
import { useRef, useState } from 'react';
import { Modal, Platform, StyleSheet, Switch, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { aloud, ltr, type Vehicle } from './model';
import {
  CAPTAIN_VEHICLE_ORDER,
  carStepReady,
  clampSeats,
  missingCaptainPapers,
  seatBounds,
  supportsSharedRides,
  validatePaperUpload,
  type CaptainPaperCapture,
  type CaptainPaperKey,
  type CarStepInput,
} from './captain-signup';
import { palettes } from './theme';
import { themedStyles, useTheme } from './theme-context';
import { Button, Card, ErrorText, Field, fill, Press, Row, Txt, useCopy } from './ui';
import { SafetyRow } from './wind-kit';

/** 4-step sign-up progress bar: You -> Car -> Papers -> Review. */
export function CaptainSignupSteps({ active }: { active: 2 | 3 | 4 }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c } = useCopy();
  const steps = [c.captainStepYou, c.captainStepCar, c.captainStepPapers, c.captainStepReview];
  return <Row gap={6} style={{ marginBottom: 14 }}>
    {steps.map((label, idx) => {
      const done = idx + 1 <= active;
      return <View key={label} style={styles.stepCol}>
        <View style={[styles.stepBar, { backgroundColor: done ? palette.ink : palette.line }]} />
        <Txt variant="micro" style={{ color: done ? palette.ink : palette.secondary }}>{label}</Txt>
      </View>;
    })}
  </Row>;
}

/** Q-CaptainCar (Step 2 of 4): vehicle type, make/colour/year/plate, seats stepper, shared-rides toggle. */
export function CaptainCarStep({ value, onChange, onNext, busy }: {
  value: CarStepInput;
  onChange: (next: CarStepInput) => void;
  onNext: () => void;
  busy?: boolean;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, money, row } = useCopy();
  const [minSeats, maxSeats] = seatBounds(value.vehicle);
  const needsCarFields = value.vehicle !== 'bicycle' && value.vehicle !== 'motorcycle';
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
        return <Press key={v} accessibilityRole="radio" accessibilityLabel={aloud(c[v])}
          accessibilityState={{ checked: on }} disabled={busy}
          onPress={() => pickVehicle(v)}
          style={[styles.chip, on && { backgroundColor: palette.ink, borderColor: palette.ink }]}>
          <Txt variant="label" style={on ? { color: palette.card } : undefined}>{c[v]}</Txt>
        </Press>;
      })}
    </View>

    {needsCarFields && <>
      <Field label={c.captainMakeModel} value={value.make} onChangeText={make => onChange({ ...value, make })}
        placeholder={c.captainMakeHint} maxLength={40} disabled={busy} />
      <Row gap={8} style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <Field label={c.captainColour} value={value.colour} onChangeText={colour => onChange({ ...value, colour })}
            placeholder={c.captainColourHint} maxLength={30} disabled={busy} />
        </View>
        <View style={{ flex: 1 }}>
          <Field label={c.captainYear} value={value.year}
            onChangeText={year => onChange({ ...value, year: year.replace(/\D/g, '').slice(0, 4) })}
            placeholder="2016" keyboardType="number-pad" maxLength={4} disabled={busy} />
        </View>
      </Row>
    </>}

    {value.vehicle !== 'bicycle' && <Field label={c.plate} value={value.plate}
      onChangeText={plate => onChange({ ...value, plate })}
      placeholder={c.plateHint} maxLength={12} disabled={busy} />}

    {maxSeats > 0 && <Row gap={12} style={styles.splitRow}>
      <Txt variant="title" style={{ flex: 1 }}>{c.captainSeatsLabel}</Txt>
      <Row gap={8}>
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

    {canShare && <Row gap={12} style={styles.splitRow}>
      <View style={{ flex: 1 }}>
        <Txt variant="title">{c.captainSharedTitle}</Txt>
        <Txt variant="caption">{fill(c.captainSharedSub, { p: money(9) })}</Txt>
      </View>
      <Switch value={value.sharedRides} disabled={busy}
        onValueChange={sharedRides => onChange({ ...value, sharedRides })}
        accessibilityLabel={aloud(c.captainSharedTitle)}
        trackColor={{ false: palette.line, true: palette.ink }}
        thumbColor={value.sharedRides ? palette.clay : palette.card} />
    </Row>}

    <Txt variant="caption">{c.captainCarVisibleNote}</Txt>
    <Button title={c.captainNextPapers} disabled={busy || !ready}
      reason={!ready ? c.captainCarIncomplete : undefined}
      onPress={onNext} />
  </View>;
}

/** Q-CaptainPapers (Step 3 of 4): Licence, Registration, Photo; Insurance is "Not needed for now · Later". */
export function CaptainPapersStep({ papers, busy, error, onOpenCamera, onSubmit }: {
  papers: Partial<Record<CaptainPaperKey, CaptainPaperCapture>>;
  busy: boolean;
  error: string;
  onOpenCamera: (key: CaptainPaperKey) => void;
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
    { key: 'selfie', title: c.captainPaperSelfie, sub: c.captainPaperSelfieSub },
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
            <Txt variant="caption">{added ? added.label : item.sub}</Txt>
          </View>
          {added ? <Press accessibilityRole="button" accessibilityLabel={aloud(`${c.captainPaperRetake} ${item.title}`)}
            disabled={busy} onPress={() => onOpenCamera(item.key)} style={styles.addedTag}>
            <Txt variant="label" style={{ color: palette.olive }}>{c.captainPaperAdded}</Txt>
          </Press> : <Press accessibilityRole="button" accessibilityLabel={aloud(`${c.captainPaperAdd} ${item.title}`)}
            disabled={busy} onPress={() => onOpenCamera(item.key)} style={styles.addBtn}>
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

/** Q-DocCamera (Night/dark capture surface): real web camera/file capture with quality checks, or truthful doc-reference entry on native builds without a camera module. */
export function DocCameraModal({ visible, docKey, docTitle, onCaptured, onClose }: {
  visible: boolean;
  docKey: CaptainPaperKey | null;
  docTitle: string;
  onCaptured: (key: CaptainPaperKey, capture: CaptainPaperCapture) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const { c, row } = useCopy();
  const night = palettes.night;
  const [webDraft, setWebDraft] = useState<{ label: string; byteSize: number; width?: number; height?: number; lowRes: boolean } | null>(null);
  const [refText, setRefText] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const resetAndClose = () => {
    setWebDraft(null);
    setRefText('');
    onClose();
  };

  const triggerWebPicker = () => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const input = fileInputRef.current ?? document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.setAttribute('capture', docKey === 'selfie' ? 'user' : 'environment');
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const baseCheck = validatePaperUpload({ byteSize: file.size });
      if (!baseCheck.ok) return;
      const readerUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
      if (readerUrl && typeof Image !== 'undefined') {
        const img = new Image();
        img.onload = () => {
          const check = validatePaperUpload({ byteSize: file.size, width: img.naturalWidth, height: img.naturalHeight });
          URL.revokeObjectURL(readerUrl);
          setWebDraft({ label: file.name, byteSize: file.size, width: img.naturalWidth, height: img.naturalHeight, lowRes: check.lowRes });
        };
        img.onerror = () => {
          URL.revokeObjectURL(readerUrl);
          setWebDraft({ label: file.name, byteSize: file.size, lowRes: false });
        };
        img.src = readerUrl;
      } else {
        setWebDraft({ label: file.name, byteSize: file.size, lowRes: false });
      }
    };
    fileInputRef.current = input;
    input.value = '';
    input.click();
  };

  if (!docKey) return null;
  const isWeb = Platform.OS === 'web';

  return <Modal visible={visible} transparent animationType="fade" onRequestClose={resetAndClose}>
    <View style={[styles.camBackdrop, { backgroundColor: night.paper }]}>
      <Row gap={12} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <Press accessibilityRole="button" accessibilityLabel={aloud(c.close)} onPress={resetAndClose}
          style={[styles.camClose, { backgroundColor: night.muted }]}>
          <Ionicons name="close" size={20} color={night.ink} />
        </Press>
        <View style={[styles.camTag, { backgroundColor: night.muted }]}>
          <Txt variant="label" style={{ color: night.ink }}>{docTitle}</Txt>
        </View>
        <View style={{ width: 44 }} />
      </Row>

      <View style={[styles.camFrame, { borderColor: night.forest, backgroundColor: night.card }]}>
        <Ionicons name={docKey === 'selfie' ? 'person-outline' : 'document-text-outline'} size={42} color={night.forest} />
        {webDraft && <Txt variant="caption" center style={{ color: night.ink, marginTop: 8 }}>{webDraft.label}</Txt>}
      </View>

      <View style={{ alignItems: 'center', gap: 10 }}>
        <Txt variant="title" center style={{ color: night.ink }}>{c.docCameraFrameHint}</Txt>
        {webDraft && <View style={[styles.camStatusRow, { flexDirection: row }]}>
          <View style={[styles.camChip, { backgroundColor: webDraft.lowRes ? night.warnPale : night.olivePale }]}>
            <Txt variant="label" style={{ color: webDraft.lowRes ? night.warn : night.olive }}>
              {webDraft.lowRes ? c.docCameraLowResTag : c.docCameraReadyTag}
            </Txt>
          </View>
        </View>}
        <Txt variant="caption" center style={{ color: night.secondary }}>{c.docCameraNoFlashHint}</Txt>
      </View>

      {isWeb ? <View style={styles.camFooter}>
        {webDraft ? <View style={{ width: '100%', gap: 10 }}>
          <Button title={c.docCameraConfirm} onPress={() => {
            onCaptured(docKey, {
              kind: 'file', label: webDraft.label, byteSize: webDraft.byteSize,
              width: webDraft.width, height: webDraft.height, capturedAt: Date.now(),
            });
            resetAndClose();
          }} />
          <Button title={c.docCameraRetake} variant="outline" onPress={triggerWebPicker} />
        </View> : <Press accessibilityRole="button" accessibilityLabel={aloud(c.docCameraTakePhoto)}
          onPress={triggerWebPicker}
          style={[styles.shutterOuter, { borderColor: night.ink }]}>
          <View style={[styles.shutterInner, { backgroundColor: night.forest }]} />
        </Press>}
      </View> : <View style={styles.camNativeBox}>
        <Txt variant="caption" style={{ color: night.secondary }}>{c.docCameraNativeNote}</Txt>
        <Field label={c.docCameraRefLabel} value={refText} onChangeText={setRefText}
          placeholder={c.docCameraRefHint} maxLength={40} />
        <Button title={c.docCameraConfirmRef} disabled={refText.trim().length < 3}
          onPress={() => {
            onCaptured(docKey, { kind: 'reference', label: ltr(refText.trim()), capturedAt: Date.now() });
            resetAndClose();
          }} />
      </View>}
    </View>
  </Modal>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  stack: { gap: 12 },
  stepCol: { flex: 1, gap: 4 },
  stepBar: { height: 4, borderRadius: 2 },
  chipsWrap: { flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 44, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, borderColor: palette.secondary, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center' },
  splitRow: { justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 },
  stepBtn: { width: 48, height: 48, borderRadius: 24, borderWidth: 1, borderColor: palette.secondary, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.45 },
  num: { fontVariant: ['tabular-nums'], writingDirection: 'ltr' },
  papersCard: { paddingVertical: 4, paddingHorizontal: 14, gap: 0 },
  paperRow: { alignItems: 'center', gap: 12, paddingVertical: 12, minHeight: 60 },
  paperDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.hair },
  paperBadge: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  paperGrow: { flex: 1, minWidth: 0, gap: 2 },
  addBtn: { minHeight: 44, minWidth: 64, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: palette.secondary, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center' },
  addedTag: { minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' },
  camBackdrop: { flex: 1, paddingHorizontal: 16, paddingTop: 52, paddingBottom: 32, justifyContent: 'space-between' },
  camClose: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  camTag: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999 },
  camFrame: { alignSelf: 'center', width: '92%', maxWidth: 340, height: 210, borderRadius: 16, borderWidth: 3, alignItems: 'center', justifyContent: 'center', padding: 16 },
  camStatusRow: { flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  camChip: { paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999 },
  camFooter: { alignItems: 'center', paddingBottom: 12 },
  shutterOuter: { width: 76, height: 76, borderRadius: 38, borderWidth: 4, alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 62, height: 62, borderRadius: 31 },
  camNativeBox: { gap: 10 },
}));
