import { useCallback, useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { AccessibilityInfo, type ScrollView, type View } from 'react-native';

export type FieldView = ComponentRef<typeof View>;

/** The scrolling page of a form and the view its fields sit in. */
export interface FormPage { scroll: RefObject<ComponentRef<typeof ScrollView> | null>; content: RefObject<FieldView | null> }

/** Room left above the field, so its label is not against the edge. */
const ABOVE = 16;

/** Brings one field of a long form into view, and to a screen reader's attention. */
export function useJump() {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<FieldView>(null);
  const [page] = useState<FormPage>(() => ({ scroll, content }));
  const fields = useRef(new Map<string, FieldView>());
  const [target, setTarget] = useState<{ key: string } | null>(null);
  // After the render that marks the field: its section may only now have opened.
  useEffect(() => {
    const field = target && fields.current.get(target.key);
    if (!field) return;
    if (page.content.current) field.measureLayout(page.content.current, (_x, y) => page.scroll.current?.scrollTo({ y: Math.max(0, y - ABOVE), animated: true }), () => undefined);
    AccessibilityInfo.sendAccessibilityEvent(field, 'focus');
  }, [target, page]);
  const fieldRef = useCallback((key: string) => (view: FieldView | null) => { if (view) fields.current.set(key, view); else fields.current.delete(key); }, []);
  const jumpTo = useCallback((key: string | undefined) => { if (key) setTarget({ key }); }, []);
  return { page, fieldRef, jumpTo };
}
