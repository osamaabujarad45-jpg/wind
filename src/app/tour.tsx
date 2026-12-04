// The welcome tour again, from Help › App tour, signed in or out. Done or Skip goes back to where it was opened.
import { router } from 'expo-router';
import { WelcomeCarousel } from '../welcome-carousel';

const leave = () => { if (router.canGoBack()) router.back(); else router.replace('/'); };

export default function Tour() {
  return <WelcomeCarousel mode="replay" onDone={leave} />;
}
