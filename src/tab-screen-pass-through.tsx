// Web's bottom-tab fallback is a plain View. Give both wrapper layers box-none so an empty Home map area reaches the
// shared MapHost iframe. Opaque tabs still receive their own Screen background and controls.
import { type ComponentProps } from 'react';
import { MaybeScreen as RouterMaybeScreen, MaybeScreenContainer as RouterMaybeScreenContainer } from 'expo-router/build/react-navigation/bottom-tabs/views/ScreenFallback';

type ContainerProps = ComponentProps<typeof RouterMaybeScreenContainer>;
type ScreenProps = ComponentProps<typeof RouterMaybeScreen>;

export function MaybeScreenContainer(props: ContainerProps) {
  return <RouterMaybeScreenContainer {...props} pointerEvents="box-none" />;
}

export function MaybeScreen(props: ScreenProps) {
  return <RouterMaybeScreen {...props} pointerEvents="box-none" />;
}
