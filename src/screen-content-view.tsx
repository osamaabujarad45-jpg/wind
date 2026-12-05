import React from 'react';
import { View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import ScreenContentWrapper from 'react-native-screens/src/components/ScreenContentWrapper';

type ContainerProps = ViewProps & {
  contentStyle?: StyleProp<ViewStyle>;
  stackPresentation: string;
  children: React.ReactNode;
};

/**
 * The Android stack wrapper needs to be a React Native View so pointerEvents can
 * let the shared map host receive touches. Form sheets keep the library wrapper
 * because react-native-screens uses it to measure and animate sheet content.
 */
export default function ScreenContentView({ contentStyle, stackPresentation, style, ...rest }: ContainerProps) {
  if (stackPresentation === 'formSheet') {
    return <ScreenContentWrapper style={[style, contentStyle]} {...rest} />;
  }

  return <View {...rest} collapsable={false} style={[style, contentStyle]} />;
}
