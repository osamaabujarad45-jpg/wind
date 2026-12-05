// Android only: metro.config.js points expo-router's bundled native stack and bottom tabs at this module instead of their
// shared `elements`. Two of those elements draw a full-screen layout View that, like any React Native View with the default
// pointerEvents, claims every touch on Android (ReactViewGroup.onTouchEvent), so a finger on empty map space never reached
// the shared map page under the stack (src/map-host.tsx; A53, 4 Dec). Everything else is the original module.
// Code here adapts @react-navigation/elements (MIT) as bundled in expo-router; tests/android-map-touch.test.mjs runs it
// against the installed copy, so an expo-router upgrade that changes either element fails that test.
import { cloneElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
// Not redirected: metro.config.js only rewrites the import inside the two navigator views.
import * as elements from 'expo-router/build/react-navigation/elements';

export * from 'expo-router/build/react-navigation/elements';

type SafeAreaProps = ComponentProps<typeof elements.SafeAreaProviderCompat>;
type ScreenProps = ComponentProps<typeof elements.Screen>;

/** The navigator's root: a layout box around the screens, never a touch target itself (its children still are). */
function SafeAreaProviderCompat(props: SafeAreaProps) {
  return <elements.SafeAreaProviderCompat {...props} style={[props.style, styles.passThrough]} />;
}
SafeAreaProviderCompat.initialMetrics = elements.SafeAreaProviderCompat.initialMetrics;

/** A tab scene. A scene styled box-none (Home over the shared map) also lets its inner content box pass empty space
 * through; every other scene is the original, untouched. The scene's outer wrapper is a react-native-screens Screen,
 * a plain ViewGroup that takes no touch (tests/android-map-touch.test.mjs keeps screens switched on). */
function Screen(props: ScreenProps) {
  const element = elements.Screen(props) as ReactElement<{ children?: ReactNode }>;
  if (StyleSheet.flatten(props.style as StyleProp<ViewStyle>)?.pointerEvents !== 'box-none') return element;
  const children = ([] as ReactNode[]).concat(element.props.children);
  return cloneElement(element, undefined, ...children.map(child =>
    isValidElement(child) && child.type === View ? cloneElement(child as ReactElement<{ pointerEvents?: string }>, { pointerEvents: 'box-none' }) : child));
}

const styles = StyleSheet.create({ passThrough: { pointerEvents: 'box-none' } });

export { SafeAreaProviderCompat, Screen };
