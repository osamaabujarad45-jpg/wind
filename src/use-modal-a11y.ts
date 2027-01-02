// Shared web modal accessibility contract (Ticket #36): Escape closes the active modal,
// and focus returns to the control that opened it once the modal closes or unmounts.
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

export function useModalA11y(visible: boolean, onClose: () => void) {
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });

  useEffect(() => {
    if (!visible) return;
    if (Platform.OS !== 'web') return;
    if (typeof document === 'undefined') return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [visible]);
}
