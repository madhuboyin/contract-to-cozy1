import { useContext, useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

const NONE = { top: 0, bottom: 0, left: 0, right: 0 };

/** Safe-area insets, or none outside a provider. */
export const useInsets = () => useContext(SafeAreaInsetsContext) ?? NONE;

/** While the keyboard is up it covers the bottom inset, so no space is needed for it. */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const [show, hide] = Platform.OS === 'ios' ? ['keyboardWillShow', 'keyboardWillHide'] as const : ['keyboardDidShow', 'keyboardDidHide'] as const;
    const subscriptions = [Keyboard.addListener(show, () => setOpen(true)), Keyboard.addListener(hide, () => setOpen(false))];
    return () => subscriptions.forEach(s => s.remove());
  }, []);
  return open;
}
