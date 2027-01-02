// Wind 4 Captain sign-up flow (Group 7): Q-CaptainCar -> Review (D-Pending).
// Q-CaptainPapers sits between them only while CAPTAIN_PAPERS_AT_SIGNUP is on.
import { useEffect, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, View } from 'react-native';
import { Redirect, router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api } from '../api';
import { useDeclinedCaptainApplication } from '../captain-application-status';
import {
  CAPTAIN_PAPERS_AT_SIGNUP,
  carStepReady,
  missingCaptainPapers,
  type CaptainPaperKey,
  type CaptainPaperNumbers,
  type CarStepInput,
} from '../captain-signup';
import { latinDigits } from '../model';
import { CaptainCarStep, CaptainPapersStep, CaptainSignupSteps, PaperNumberModal } from '../captain-signup-views';
import { useSession } from '../session';
import { useOnce } from '../use-once';
import { Button, Header, Row, Screen, Txt, useCopy } from '../ui';
import { useTheme } from '../theme-context';
import { space } from '../theme';
import { Banner, SignPanel } from '../wind-kit';

const shouldCheckDeclined = (profile: { captain?: unknown } | null | undefined, step: string) =>
  !!profile && !profile.captain && step === 'car';

const captainDocTitle = (openPaper: CaptainPaperKey | null, c: { captainPaperLicence: string; captainPaperRegistration: string }) =>
  openPaper === 'licence' ? c.captainPaperLicence : openPaper === 'registration' ? c.captainPaperRegistration : '';

export default function CaptainApply() {
  const { colors, palette } = useTheme();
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
  const [papers, setPapers] = useState<CaptainPaperNumbers>({});
  const [openPaper, setOpenPaper] = useState<CaptainPaperKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const declined = useDeclinedCaptainApplication(shouldCheckDeclined(profile, step));

  // Android hardware Back closes the open paper or returns from papers to the car step instead of discarding what was typed.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (openPaper) { setOpenPaper(null); return true; }
      if (step === 'papers' && !busy) { setStep('car'); return true; }
      return false;
    });
    return () => sub.remove();
  }, [openPaper, step, busy]);

  if (!profile) return <Redirect href="/" />;
  if (profile.mode !== 'personal' && !profile.captain) return <Redirect href="/profiles" />;

  const docTitle = captainDocTitle(openPaper, c);

  async function submitApplication() {
    if (busy || !carStepReady(car) || (CAPTAIN_PAPERS_AT_SIGNUP && missingCaptainPapers(papers).length > 0)) return;
    await once(async () => {
      setBusy(true);
      setError('');
      try {
        const documents = Object.fromEntries(Object.entries(papers).map(([key, label]) => [key, { kind: 'reference', label }]));
        const yearText = latinDigits(car.year).trim();
        const yearNum = /^\d{4}$/.test(yearText) ? Number(yearText) : undefined;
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
      <DeclinedApplicationBanner declined={step === 'car' && declined} text={c.profileState_rejected} action={c.support} />
      {step === 'car' && <CaptainCarStep value={car} onChange={setCar} busy={busy} error={error}
        onNext={() => {
          if (!CAPTAIN_PAPERS_AT_SIGNUP) { void submitApplication(); return; }
          setError(''); setStep('papers');
        }} />}
      {step === 'papers' && <>
        <CaptainPapersStep papers={papers} busy={busy} error={error}
          onOpen={key => setOpenPaper(key)}
          onSubmit={() => { void submitApplication(); }} />
        <View style={{ marginTop: 8 }}>
          <Button title={c.back} variant="ghost" disabled={busy} onPress={() => setStep('car')} />
        </View>
      </>}
      {step === 'review' && <>
        <SignPanel style={{ gap: space[1] }}>
          <Row gap={space[2]}>
            <Ionicons name="time-outline" size={24} color={palette.warn} />
            <Txt variant="h1" header style={{ flex: 1, color: colors.onSign }}>{c.captainReviewTitle}</Txt>
          </Row>
          <Txt style={{ color: colors.onSign }}>{c.captainReviewBody}</Txt>
        </SignPanel>
        <View style={{ marginTop: space[4] }}><Button title={c.captainBackToProfiles} onPress={() => router.replace('/profiles')} /></View>
      </>}
      <PaperNumberModal docKey={openPaper} docTitle={docTitle}
        onDone={(key, number) => setPapers(prev => ({ ...prev, [key]: number }))}
        onClose={() => setOpenPaper(null)} />
    </Screen>
  </KeyboardAvoidingView>;
}

function DeclinedApplicationBanner({ declined, text, action }: { declined: boolean; text: string; action: string }) {
  if (!declined) return null;
  return <View style={{ marginBottom: space[4] }}>
    <Banner icon="chatbubble-ellipses-outline" text={text} action={action} onAction={() => router.push('/support')} />
  </View>;
}
