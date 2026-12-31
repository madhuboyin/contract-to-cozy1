import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { haptics } from '../ui/haptics';
import { Icon, type IconName } from '../ui/Icon';
import { Tap } from '../ui/Tap';
import { useTheme } from '../ui/theme';
import type { Option } from './capture';

const PICTURES: Record<string, IconName> = {
  PAINT: 'paint', TILE: 'grid', FLOORING: 'planks', GROUT: 'grid', COUNTERTOP: 'counter', CABINET: 'cabinet', HARDWARE: 'wrench', TRIM_MOLDING: 'trim', WALLPAPER: 'photo',
  ROOFING: 'home', SIDING: 'siding', WINDOW: 'window', DOOR: 'door', INSULATION: 'waves',
};

/** The kinds of material as pictures to press, all in view at once. */
export function MaterialTypes({ options, value, disabled, onChange }: { options: Option[]; value: string; disabled?: boolean; onChange(value: string): void }) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <View style={styles.wrap}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>What kind of material?</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Type of material" style={styles.tiles}>
        {options.map(option => {
          const on = option.value === value;
          return (
            <Tap key={option.value} accessibilityRole="radio" accessibilityLabel={option.label} accessibilityState={{ selected: on, disabled: !!disabled }} disabled={disabled}
              onPress={() => { haptics.choose(); onChange(option.value); }}
              style={({ pressed }) => [styles.tile, fontScale > 1.3 && styles.wide, { backgroundColor: on ? theme.tint : theme.subtle, borderColor: on ? theme.brand : 'transparent', opacity: pressed ? 0.8 : 1 }]}>
              <Icon name={PICTURES[option.value] ?? 'box'} size={26} color={on ? theme.brand : theme.text} />
              <Text style={[styles.words, { color: theme.text }, on && styles.on]}>{option.label}</Text>
            </Tap>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 12, gap: 10 },
  heading: { fontSize: 16, lineHeight: 22, fontWeight: '600', paddingHorizontal: 2 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { flexGrow: 1, flexBasis: '30%', minHeight: 84, borderRadius: 18, borderWidth: 2, padding: 8, gap: 6, alignItems: 'center', justifyContent: 'center' },
  wide: { flexBasis: '45%' },
  words: { fontSize: 14, lineHeight: 19, textAlign: 'center' },
  on: { fontWeight: '700' },
});
