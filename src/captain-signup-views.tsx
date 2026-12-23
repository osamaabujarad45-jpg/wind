// Wind 4 Captain sign-up views (Group 7): Q-CaptainCar, Q-CaptainPapers, and Q-DocCamera.
// Rebuilt with src/ui.tsx and src/wind-kit.tsx from tasks/WIND-DESIGN-HANDOFF-2026-12-07/screens/.
import { useEffect, useRef, useState } from 'react';
import { Modal, Platform, StyleSheet, Switch, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { aloud, ltr, type Vehicle } from './model';
import {
  CAPTAIN_PAPERS_AT_SIGNUP,
  CAPTAIN_VEHICLE_ORDER,
  captainSignupSteps,
  carStepReady,
  clampSeats,
  evaluatePaperImage,
  missingCaptainPapers,
  seatBounds,
  supportsSharedRides,
  type CaptainPaperCapture,
  type CaptainPaperKey,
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

/** Q-CaptainPapers: Licence, Registration, Photo; Insurance is "Not needed for now · Later". */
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
    <Txt variant="body">{Platform.OS === 'web' ? c.captainPapersBody : c.captainPapersBodyNative}</Txt>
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

type WebDraft = {
  label: string;
  dataUrl: string;
  byteSize: number;
  width?: number;
  height?: number;
  cornersOk: boolean;
  tooDark: boolean;
};

/** Measure real average luma and export a bounded JPEG data URL on web canvas. */
function analyzeAndCompressWebImage(img: HTMLImageElement): { dataUrl: string; avgLuma?: number } {
  const maxSide = 1024;
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { dataUrl: '' };
  ctx.drawImage(img, 0, 0, w, h);
  let avgLuma: number | undefined;
  try {
    const sample = document.createElement('canvas');
    sample.width = 32;
    sample.height = 32;
    const sctx = sample.getContext('2d');
    if (sctx) {
      sctx.drawImage(img, 0, 0, 32, 32);
      const data = sctx.getImageData(0, 0, 32, 32).data;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
      avgLuma = sum / (data.length / 4);
    }
  } catch { /* canvas readback unavailable */ }
  let dataUrl = canvas.toDataURL('image/jpeg', 0.72);
  if (dataUrl.length > 580_000) dataUrl = canvas.toDataURL('image/jpeg', 0.5);
  return { dataUrl, avgLuma };
}

/** Q-DocCamera (Night/dark capture surface): real web camera/file capture with framing + brightness checks, or truthful doc-reference entry on native builds without a camera module. */
export function DocCameraModal({ visible, docKey, docTitle, onCaptured, onClose }: {
  visible: boolean;
  docKey: CaptainPaperKey | null;
  docTitle: string;
  onCaptured: (key: CaptainPaperKey, capture: CaptainPaperCapture) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const { c, row, rtl } = useCopy();
  const night = palettes.night;
  const [webDraft, setWebDraft] = useState<WebDraft | null>(null);
  const [refText, setRefText] = useState('');
  // A web picker rejection (oversized, encode failure, unreadable image) must say why it stopped, not vanish.
  const [pickerError, setPickerError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captureGen = useRef(0);
  const pendingUrl = useRef<string | null>(null);

  const revokePending = () => {
    if (pendingUrl.current && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(pendingUrl.current);
      pendingUrl.current = null;
    }
  };

  useEffect(() => {
    const genRef = captureGen;
    const urlRef = pendingUrl;
    const clear = () => {
      genRef.current++;
      if (urlRef.current && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(urlRef.current);
        urlRef.current = null;
      }
    };
    clear();
    return clear;
  }, [docKey, visible]);

  const resetAndClose = () => {
    captureGen.current++;
    revokePending();
    setWebDraft(null);
    setRefText('');
    setPickerError('');
    onClose();
  };

  const triggerWebPicker = () => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const gen = ++captureGen.current;
    revokePending();
    setPickerError('');
    const input = fileInputRef.current ?? document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.setAttribute('capture', docKey === 'selfie' ? 'user' : 'environment');
    input.onchange = () => {
      if (captureGen.current !== gen) return;
      const file = input.files?.[0];
      if (!file) return;
      const baseCheck = evaluatePaperImage({ byteSize: file.size });
      if (!baseCheck.ok) { setPickerError(c.err_generic); return; } // oversized or empty file
      if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof Image === 'undefined') { setPickerError(c.err_generic); return; }
      const objectUrl = URL.createObjectURL(file);
      pendingUrl.current = objectUrl;
      const img = new Image();
      img.onload = () => {
        if (pendingUrl.current === objectUrl) {
          URL.revokeObjectURL(objectUrl);
          pendingUrl.current = null;
        }
        if (captureGen.current !== gen) return;
        const { dataUrl, avgLuma } = analyzeAndCompressWebImage(img);
        if (!dataUrl || dataUrl.length > 600_000) { setPickerError(c.err_generic); return; } // encode failed or still too large
        const check = evaluatePaperImage({ byteSize: file.size, width: img.naturalWidth, height: img.naturalHeight, avgLuma });
        if (!check.ok) { setPickerError(c.err_generic); return; }
        setPickerError('');
        setWebDraft({
          label: file.name, dataUrl, byteSize: file.size,
          width: img.naturalWidth, height: img.naturalHeight,
          cornersOk: check.cornersOk, tooDark: check.tooDark,
        });
      };
      img.onerror = () => {
        if (pendingUrl.current === objectUrl) {
          URL.revokeObjectURL(objectUrl);
          pendingUrl.current = null;
        }
        if (captureGen.current !== gen) return;
        setPickerError(c.err_generic); // the browser could not decode the chosen file
      };
      img.src = objectUrl;
    };
    fileInputRef.current = input;
    input.value = '';
    input.click();
  };

  if (!docKey) return null;
  const isWeb = Platform.OS === 'web';
  const refReady = refText.trim().length >= 3;

  return <Modal visible={visible} transparent animationType="fade" onRequestClose={resetAndClose}>
    <View style={[styles.camBackdrop, { backgroundColor: night.paper }]}>
      <Row gap={space[3]} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <Press accessibilityRole="button" accessibilityLabel={aloud(c.close)} onPress={resetAndClose}
          style={[styles.camClose, { backgroundColor: night.muted }]}>
          <Ionicons name="close" size={20} color={night.ink} />
        </Press>
        <View style={[styles.camTag, { backgroundColor: night.muted }]}>
          <Txt variant="label" style={{ color: night.ink }}>{docTitle}</Txt>
        </View>
        <View style={{ width: sizes.touchMin }} />
      </Row>

      <View style={[styles.camFrame, { borderColor: night.forest, backgroundColor: night.card }]}>
        <Ionicons name={docKey === 'selfie' ? 'person-outline' : 'document-text-outline'} size={42} color={night.forest} />
        {webDraft && <Txt variant="caption" center style={{ color: night.ink, marginTop: space[2] }}>{webDraft.label}</Txt>}
      </View>

      <View style={{ alignItems: 'center', gap: space[2] }}>
        <Txt variant="title" center style={{ color: night.ink }}>{c.docCameraFrameHint}</Txt>
        {webDraft && <View style={[styles.camStatusRow, { flexDirection: row }]}>
          <View style={[styles.camChip, { backgroundColor: webDraft.cornersOk ? night.olivePale : night.warnPale }]}>
            <Txt variant="label" style={{ color: webDraft.cornersOk ? night.olive : night.warn }}>
              {webDraft.cornersOk ? `✓ ${c.docCameraReadyTag}` : `! ${c.docCameraLowResTag}`}
            </Txt>
          </View>
          {webDraft.tooDark && <View style={[styles.camChip, { backgroundColor: night.warnPale }]}>
            <Txt variant="label" style={{ color: night.warn }}>{`! ${c.docCameraTooDarkTag}`}</Txt>
          </View>}
        </View>}
        <Txt variant="caption" center style={{ color: night.secondary }}>{c.docCameraNoFlashHint}</Txt>
      </View>

      {!!pickerError && <View style={{ paddingHorizontal: space[1] }}><ErrorText>{pickerError}</ErrorText></View>}

      {isWeb ? <View style={styles.camFooter}>
        {webDraft ? <View style={{ width: '100%', gap: space[2] }}>
          <Press accessibilityRole="button" accessibilityLabel={aloud(c.docCameraConfirm)}
            onPress={() => {
              onCaptured(docKey, {
                kind: 'file', label: webDraft.label, dataUrl: webDraft.dataUrl,
                byteSize: webDraft.byteSize, width: webDraft.width, height: webDraft.height,
                capturedAt: Date.now(),
              });
              resetAndClose();
            }}
            style={[styles.nightPrimaryBtn, { backgroundColor: night.forest }]}>
            <Txt variant="title" style={{ color: night.onFill }}>{c.docCameraConfirm}</Txt>
          </Press>
          <Press accessibilityRole="button" accessibilityLabel={aloud(c.docCameraRetake)}
            onPress={triggerWebPicker}
            style={[styles.nightOutlineBtn, { borderColor: night.field, backgroundColor: night.card }]}>
            <Txt variant="label" style={{ color: night.ink }}>{c.docCameraRetake}</Txt>
          </Press>
        </View> : <Press accessibilityRole="button" accessibilityLabel={aloud(c.docCameraTakePhoto)}
          onPress={triggerWebPicker}
          style={[styles.shutterOuter, { borderColor: night.ink }]}>
          <View style={[styles.shutterInner, { backgroundColor: night.forest }]} />
        </Press>}
      </View> : <View style={styles.camNativeBox}>
        <Txt variant="caption" style={{ color: night.secondary }}>{c.docCameraNativeNote}</Txt>
        <Txt variant="label" style={{ color: night.ink }}>{c.docCameraRefLabel}</Txt>
        <TextInput
          maxFontSizeMultiplier={maxScale}
          accessibilityLabel={aloud(c.docCameraRefLabel)}
          value={refText}
          onChangeText={setRefText}
          placeholder={c.docCameraRefHint}
          placeholderTextColor={night.secondary}
          maxLength={40}
          style={[styles.nightInput, { backgroundColor: night.card, borderColor: night.field, color: night.ink, textAlign: rtl ? 'right' : 'left' }]}
        />
        <Press accessibilityRole="button" accessibilityLabel={aloud(c.docCameraConfirmRef)}
          disabled={!refReady}
          onPress={() => {
            onCaptured(docKey, { kind: 'reference', label: ltr(refText.trim()), capturedAt: Date.now() });
            resetAndClose();
          }}
          style={[styles.nightPrimaryBtn, { backgroundColor: refReady ? night.forest : night.muted }]}>
          <Txt variant="title" style={{ color: refReady ? night.onFill : night.secondary }}>{c.docCameraConfirmRef}</Txt>
        </Press>
      </View>}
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
  camStatusRow: { flexWrap: 'wrap', gap: space[2], justifyContent: 'center' },
  camChip: { paddingHorizontal: space[3], paddingVertical: space[1], borderRadius: radius.pill },
  camFooter: { alignItems: 'center', paddingBottom: space[3] },
  shutterOuter: { width: 76, height: 76, borderRadius: radius.pill, borderWidth: 4, alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 62, height: 62, borderRadius: radius.pill },
  camNativeBox: { gap: space[3] },
  nightPrimaryBtn: { minHeight: sizes.controlLg, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[5] },
  nightOutlineBtn: { minHeight: sizes.control, borderRadius: radius.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[4] },
  nightInput: { minHeight: sizes.control, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space[3], fontFamily: face.regular, fontSize: 15, lineHeight: 26 },
}));
