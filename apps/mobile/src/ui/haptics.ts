import * as Haptics from 'expo-haptics';

// Light confirmation that an action registered. Haptics are a supplement: every one of these moments also has a
// visible and announced change, and a device without a haptic engine (or with system haptics off) simply does nothing.
const safely = (run: () => Promise<void>) => { run().catch(() => undefined); };

export const haptics = {
  /** A message was sent or a file was attached. */
  tap: () => safely(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** One of several was picked: a date, an option, an order. */
  choose: () => safely(() => Haptics.selectionAsync()),
  /** A change was saved or a task finished. */
  done: () => safely(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** Something the person did could not be completed. */
  failed: () => safely(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
};
