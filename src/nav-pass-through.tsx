// metro.config.js points expo-router's bundled native stack and bottom tabs at this module instead of their shared `elements`.
// Those elements draw full-screen layout Views that can cover the shared map on Android and web. Everything else is the
// original module, so opaque screens retain their normal background and touch behavior.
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

const isPassThroughStyle = (style: StyleProp<ViewStyle>) => {
  const flattened = StyleSheet.flatten(style);
  return flattened?.pointerEvents === 'box-none' && flattened.backgroundColor === 'transparent';
};

function hasPassThroughChild(node: ReactNode): boolean {
  if (!isValidElement(node)) return Array.isArray(node) && node.some(hasPassThroughChild);
  if (isPassThroughStyle((node.props as { style?: StyleProp<ViewStyle> }).style)) return true;
  return hasPassThroughChild((node.props as { children?: ReactNode }).children);
}

function isFlexContentView(node: ReactElement, style: StyleProp<ViewStyle>): boolean {
  return node.type === View && StyleSheet.flatten(style)?.flex === 1;
}

function cloneChildren(children: ReactNode, cloned: { value: boolean }): ReactNode[] {
  const next = Array.isArray(children) ? children.map(child => cloneContentView(child, cloned)) : cloneContentView(children, cloned);
  return Array.isArray(next) ? next : [next];
}

function cloneContentView(node: ReactNode, cloned: { value: boolean }): ReactNode {
  if (!isValidElement(node)) {
    return Array.isArray(node) ? node.map(child => cloneContentView(child, cloned)) : node;
  }
  const props = node.props as { children?: ReactNode; style?: StyleProp<ViewStyle> };
  if (!cloned.value && isFlexContentView(node, props.style)) {
    cloned.value = true;
    return cloneElement(node as ReactElement<{ pointerEvents?: string }>, { pointerEvents: 'box-none' });
  }
  if (props.children == null) return node;
  const next = cloneChildren(props.children, cloned);
  return cloned.value ? cloneElement(node, undefined, ...next) : node;
}

/** A map screen is identified by its scene style or by the transparent contentStyle passed through NativeStackView.js. */
function Screen(props: ScreenProps) {
  const passThrough = StyleSheet.flatten(props.style as StyleProp<ViewStyle>)?.pointerEvents === 'box-none'
    || hasPassThroughChild(props.children);
  // Call the upstream function directly in every render. It owns hooks, and conditional invocation would violate hook order.
  const element = elements.Screen(passThrough
    ? { ...props, style: [props.style, styles.transparentPassThrough] }
    : props) as ReactElement<{ children?: ReactNode }>;
  if (!passThrough) return element;
  const children = cloneContentView(element.props.children, { value: false });
  return cloneElement(element, undefined, ...(Array.isArray(children) ? children : [children]));
}

const styles = StyleSheet.create({
  passThrough: { pointerEvents: 'box-none' },
  transparentPassThrough: { backgroundColor: 'transparent', pointerEvents: 'box-none' },
});

export { SafeAreaProviderCompat, Screen };
