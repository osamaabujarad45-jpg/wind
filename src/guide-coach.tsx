// The first-time guides on screen (flags in ./guides): one quiet line each, never in the way. A hint by Confirm while placing
// a pin, a hint in the captain's sheet the first time online, and the iPhone Add to Home Screen steps behind the install link.
import { useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { API_URL } from './api';
import { useGuide } from './guides';
import { useReducedMotion } from './motion';
import { useModalA11y } from './use-modal-a11y';
import { Button, iconSize, Press, Row, Txt, useCopy, type IconName } from './ui';
import { themedStyles, useTheme } from './theme-context';

/** Beside the pin step's help action: shown the first time a pin is placed; the first drag of the map or a tap puts it away. */
export function PinDragCoach({ moving }: { moving: boolean }) {
  const { c } = useCopy();
  const { palette } = useTheme();
  const styles = useStyles();
  const { show, dismiss } = useGuide('pin_drag');
  // The drag the line asks for is its dismissal: once the map has moved, it stays away for this pin.
  const [moved, setMoved] = useState(false);
  if (moving && !moved) setMoved(true);
  if (!show || moving || moved) return null;
  return <Press accessibilityLabel={c.guidePinDrag} accessibilityHint={c.close} onPress={dismiss} style={styles.pill}>
    <Row gap={8}>
      <Txt variant="caption" style={styles.pillText}>{c.guidePinDrag}</Txt>
      <Ionicons name="close" size={iconSize.sm} color={palette.secondary} />
    </Row>
  </Press>;
}

/** In the captain's sheet, the first time they are online: what to do next, with a 44 px close. */
export function CaptainOnlineGuide() {
  const { c } = useCopy();
  const { show, dismiss } = useGuide('captain_online');
  return show ? <GuideLine icon="flash-outline" text={c.guideCaptainOnline} onClose={dismiss} /> : null;
}

function GuideLine({ icon, text, onClose }: { icon: IconName; text: string; onClose: () => void }) {
  const { c } = useCopy();
  const { palette } = useTheme();
  const styles = useStyles();
  return <View style={styles.line}>
    <Row gap={8}>
      <Ionicons name={icon} size={iconSize.md} color={palette.forest} />
      <Txt variant="caption" style={styles.lineText}>{text}</Txt>
      <Press accessibilityLabel={c.close} onPress={onClose} style={styles.close}>
        <Ionicons name="close" size={iconSize.md} color={palette.secondary} />
      </Press>
    </Row>
  </View>;
}

const iosSteps: { icon: IconName; key: 'guideIosShare' | 'guideIosAdd' | 'guideIosWeb' | 'guideIosConfirm' }[] = [
  { icon: 'share-outline', key: 'guideIosShare' },
  { icon: 'add-circle-outline', key: 'guideIosAdd' },
  { icon: 'toggle-outline', key: 'guideIosWeb' },
  { icon: 'checkmark-circle-outline', key: 'guideIosConfirm' },
];

/** Safari on iPhone has no install prompt: show the steps, in the order Safari shows them, and the illustrated page. */
export function IosInstallSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { c } = useCopy();
  const { palette } = useTheme();
  const styles = useStyles();
  const still = useReducedMotion();
  const insets = useSafeAreaInsets();
  useModalA11y(visible, onClose);
  return <Modal visible={visible} transparent animationType={still ? 'none' : 'slide'} onRequestClose={onClose}>
    <View style={[styles.modalRoot, { paddingLeft: insets.left, paddingRight: insets.right }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={c.close} onPress={onClose} style={[StyleSheet.absoluteFill, styles.scrim]} />
      <View accessibilityViewIsModal aria-modal style={[styles.sheet, { paddingBottom: 16 + insets.bottom }]}>
        <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ gap: 12 }} showsVerticalScrollIndicator={false}>
          <Txt variant="h2" header>{c.guideIosTitle}</Txt>
          {iosSteps.map(({ icon, key }) => <Row key={key} gap={12} style={styles.step}>
            <Ionicons name={icon} size={iconSize.xl} color={palette.forest} />
            <Txt variant="label" style={styles.stepText}>{c[key]}</Txt>
          </Row>)}
          <Button title={c.guideIosMore} icon="open-outline" variant="ghost" size="sm"
            onPress={() => { void Linking.openURL(`${API_URL}/install.html#iphone`).catch(() => undefined); }} />
        </ScrollView>
        <Button title={c.close} variant="outline" onPress={onClose} />
      </View>
    </View>
  </Modal>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  pill: { minHeight: 44, flexShrink: 1, borderRadius: 22, paddingHorizontal: 10, paddingVertical: 8, justifyContent: 'center', backgroundColor: palette.card },
  pillText: { flexShrink: 1 },
  line: { minHeight: 48, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6, marginTop: 8, justifyContent: 'center', backgroundColor: palette.muted },
  lineText: { flex: 1, color: palette.ink },
  close: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  scrim: { backgroundColor: palette.shade },
  sheet: { width: '100%', maxWidth: 640, maxHeight: '85%', alignSelf: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 20, borderTopLeftRadius: 24, borderTopRightRadius: 24,
    backgroundColor: palette.paper },
  step: { minHeight: 44 },
  stepText: { flex: 1 },
}));
