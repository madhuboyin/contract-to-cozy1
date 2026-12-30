import { Children, Fragment, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon, IconTile, type IconName } from './Icon';
import { lift, useTheme } from './theme';

/** Rows on one rounded surface with a divider between them. */
export function Group({ title, children }: { title?: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.group}>
      {title ? <Text accessibilityRole="header" style={[styles.title, { color: theme.muted }]}>{title}</Text> : null}
      <View style={[styles.card, { backgroundColor: theme.surface }, lift(theme)]}>
        {Children.toArray(children).map((child, i) => (
          <Fragment key={i}>{i ? <View style={[styles.divider, { backgroundColor: theme.border }]} /> : null}{child}</Fragment>
        ))}
      </View>
    </View>
  );
}

export function Row({ icon, label, detail, value, onPress, right, danger, selected, hint, plain }: {
  icon?: IconName; label: string; detail?: string; value?: string; onPress?(): void; right?: ReactNode; danger?: boolean; selected?: boolean; hint?: string;
  /** It acts at once instead of opening something: no arrow. */
  plain?: boolean;
}) {
  const theme = useTheme();
  const content = (
    <>
      {icon ? <IconTile name={icon} size={38} /> : null}
      <View style={styles.words}>
        <Text style={[styles.label, { color: danger ? theme.critical : theme.text }]}>{label}</Text>
        {detail ? <Text style={[styles.detail, { color: theme.muted }]}>{detail}</Text> : null}
      </View>
      {value ? <Text numberOfLines={2} style={[styles.value, { color: theme.muted }]}>{value}</Text> : null}
      {right ?? (selected ? <Icon name="check" color={theme.brand} strokeWidth={2.4} /> : onPress && !danger && !plain ? <Icon name="next" size={18} color={theme.muted} /> : null)}
    </>
  );
  if (!onPress) return <View style={styles.row}>{content}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[label, value, detail].filter(Boolean).join(', ')} accessibilityHint={hint}
      accessibilityState={selected === undefined ? undefined : { selected }} onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  title: { fontSize: 15, fontWeight: '600', paddingHorizontal: 6 },
  card: { borderRadius: 26, paddingHorizontal: 16, paddingVertical: 3 },
  divider: { height: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58, paddingVertical: 9 },
  pressed: { opacity: 0.6 },
  words: { flex: 1, gap: 1 },
  label: { fontSize: 16, fontWeight: '500' },
  detail: { fontSize: 14, lineHeight: 19 },
  value: { fontSize: 15, maxWidth: '45%' },
});
