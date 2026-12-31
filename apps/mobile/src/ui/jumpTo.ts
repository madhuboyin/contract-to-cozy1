import { createContext, useCallback, useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { AccessibilityInfo, Keyboard, type ScrollView, type TextInput, type View } from 'react-native';

export type FieldView = ComponentRef<typeof View>;
export type TypedField = ComponentRef<typeof TextInput>;

/** The scrolling page of a form and the view its fields sit in. */
export interface FormPage { scroll: RefObject<ComponentRef<typeof ScrollView> | null>; content: RefObject<FieldView | null> }

/** Where a field's text input says which one it is, so a jump to the field can start typing in it. */
export const TypingContext = createContext<((input: TypedField | null) => void) | null>(null);

/** Room left above the field, so its label is not against the edge. */
const ABOVE = 16;
/** The keyboard makes the page shorter, which can leave a field near the end behind it. */
const KEYBOARD_WITHIN = 1_000;

/** Brings one field of a long form into view and ready to correct: typing starts in a text field; anything else has a screen reader's attention. */
export function useJump() {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<FieldView>(null);
  const [page] = useState<FormPage>(() => ({ scroll, content }));
  const fields = useRef(new Map<string, FieldView>());
  const inputs = useRef(new Map<string, TypedField>());
  const [target, setTarget] = useState<{ key: string; problem?: string } | null>(null);
  // After the render that marks the field: its section may only now have opened.
  useEffect(() => {
    const field = target && fields.current.get(target.key);
    if (!field) return;
    const show = () => { if (page.content.current) field.measureLayout(page.content.current, (_x, y) => page.scroll.current?.scrollTo({ y: Math.max(0, y - ABOVE), animated: true }), () => undefined); };
    show();
    const input = inputs.current.get(target.key);
    if (!input) { AccessibilityInfo.sendAccessibilityEvent(field, 'focus'); return; }
    const opened = Keyboard.addListener('keyboardDidShow', () => { opened.remove(); show(); });
    const late = setTimeout(() => opened.remove(), KEYBOARD_WITHIN);
    input.focus();
    // Focus reads the field's name; what is wrong with it is said after that.
    if (target.problem) AccessibilityInfo.announceForAccessibilityWithOptions(target.problem, { queue: true });
    return () => { clearTimeout(late); opened.remove(); };
  }, [target, page]);
  const fieldRef = useCallback((key: string) => (view: FieldView | null) => { if (view) fields.current.set(key, view); else fields.current.delete(key); }, []);
  const inputRef = useCallback((key: string) => (input: TypedField | null) => { if (input) inputs.current.set(key, input); else inputs.current.delete(key); }, []);
  const jumpTo = useCallback((key: string | undefined, problem?: string) => { if (key) setTarget({ key, problem }); }, []);
  return { page, fieldRef, inputRef, jumpTo };
}
