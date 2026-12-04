// First launch, signed out: the welcome tour. Skip or Get started finishes onboarding and opens sign-in.
import { useSession } from '../session';
import { WelcomeCarousel } from '../welcome-carousel';

export default function Welcome() {
  const { finishOnboarding } = useSession();
  return <WelcomeCarousel mode="onboarding" onDone={finishOnboarding} />;
}
