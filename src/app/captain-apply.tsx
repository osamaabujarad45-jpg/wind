// Wind 4 Captain sign-up flow (Group 7): Q-CaptainCar -> Review (D-Pending).
// Q-CaptainPapers (+ Q-DocCamera) sits between them only while CAPTAIN_PAPERS_AT_SIGNUP is on.
import { useEffect, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, View } from 'react-native';
import { Redirect, router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api } from '../api';
import {
  CAPTAIN_PAPERS_AT_SIGNUP,
  carStepReady,
  missingCaptainPapers,
  type CaptainPaperCapture,
  type CaptainPaperKey,
  type CarStepInput,
} from '../captain-signup';
import { CaptainCarStep, CaptainPapersStep, CaptainSignupSteps, DocCameraModal } from '../captain-signup-views';
import { useSession } from '../session';
import { useOnce } from '../use-once';
import { Button, Card, Header, Row, Screen, Txt, useCopy } from '../ui';
import { useTheme } from '../theme-context';

export default function CaptainApply() {
  const { palette } = useTheme();
  const { me, refresh } = useSession();
  const { c, err } = useCopy();
  const profile = me?.accountProfile;
  const once = useOnce();

  const [step, setStep] = useState<'car' | 'papers' | 'review'>(profile?.captain ? 'review' : 'car');
  const [car, setCar] = useState<CarStepInput>({
    vehicle: 'car',
    make: '',
    colour: '',
    year: '',
    plate: '',
    seats: 4,
    sharedRides: true,
  });
  const [papers, setPapers] = useState<Partial<Record<CaptainPaperKey, CaptainPaperCapture>>>({});
  const [cameraDoc, setCameraDoc] = useState<CaptainPaperKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Android hardware Back closes document camera or returns from papers to the car step instead of discarding car info & photos.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (cameraDoc) { setCameraDoc(null); return true; }
      if (step === 'papers' && !busy) { setStep('car'); return true; }
      return false;
    });
    return () => sub.remove();
  }, [cameraDoc, step, busy]);

  if (!profile) return <Redirect href="/" />;
  if (profile.mode !== 'personal' && !profile.captain) return <Redirect href="/profiles" />;

  const docTitle = cameraDoc === 'licence' ? c.captainPaperLicence
    : cameraDoc === 'registration' ? c.captainPaperRegistration
    : cameraDoc === 'selfie' ? c.captainPaperSelfie : '';

  async function submitApplication() {
    if (busy || !carStepReady(car) || (CAPTAIN_PAPERS_AT_SIGNUP && missingCaptainPapers(papers).length > 0)) return;
    await once(async () => {
      setBusy(true);
      setError('');
      try {
        const documents: Record<string, { kind: 'file' | 'reference'; label: string; dataUrl?: string }> = {};
        for (const [key, item] of Object.entries(papers)) {
          if (item) documents[key] = { kind: item.kind, label: item.label, ...(item.dataUrl ? { dataUrl: item.dataUrl } : {}) };
        }
        const yearNum = /^\d{4}$/.test(car.year.trim()) ? Number(car.year.trim()) : undefined;
        await api('/captain/application', {
          vehicle: car.vehicle,
          plate: car.vehicle === 'bicycle' ? '' : car.plate.trim(),
          carDetails: {
            ...(car.make.trim() ? { make: car.make.trim() } : {}),
            ...(car.colour.trim() ? { colour: car.colour.trim() } : {}),
            ...(yearNum !== undefined ? { year: yearNum } : {}),
            seats: car.seats,
            sharedRides: car.sharedRides,
          },
          ...(CAPTAIN_PAPERS_AT_SIGNUP && { documents }),
        });
        await refresh().catch(() => undefined);
        setStep('review');
      } catch (e) {
        setError(err(e));
      } finally {
        setBusy(false);
      }
    });
  }

  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <Screen>
      <Header title={c.captainSignupTitle} back />
      <CaptainSignupSteps active={step} />
      {step === 'car' && <CaptainCarStep value={car} onChange={setCar} busy={busy} error={error}
        onNext={() => {
          if (!CAPTAIN_PAPERS_AT_SIGNUP) { void submitApplication(); return; }
          setError(''); setStep('papers');
        }} />}
      {step === 'papers' && <>
        <CaptainPapersStep papers={papers} busy={busy} error={error}
          onOpenCamera={key => setCameraDoc(key)}
          onSubmit={() => { void submitApplication(); }} />
        <View style={{ marginTop: 8 }}>
          <Button title={c.back} variant="ghost" disabled={busy} onPress={() => setStep('car')} />
        </View>
      </>}
      {step === 'review' && <Card style={{ gap: 12 }}>
        <Row gap={10}>
          <Ionicons name="time-outline" size={24} color={palette.warn} />
          <Txt variant="h2" header style={{ flex: 1 }}>{c.captainReviewTitle}</Txt>
        </Row>
        <Txt variant="body">{c.captainReviewBody}</Txt>
        <Button title={c.captainBackToProfiles} onPress={() => router.replace('/profiles')} />
      </Card>}
      <DocCameraModal visible={cameraDoc !== null} docKey={cameraDoc} docTitle={docTitle}
        onCaptured={(key, capture) => setPapers(prev => ({ ...prev, [key]: capture }))}
        onClose={() => setCameraDoc(null)} />
    </Screen>
  </KeyboardAvoidingView>;
}
