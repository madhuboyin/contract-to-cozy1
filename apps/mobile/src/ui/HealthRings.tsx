import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

export type RingSpec = {
  /** 0 to 100. */
  percent: number;
  color: string;
  track: string;
};

/** Concentric Apple Fitness–style progress rings using react-native-svg. */
export function HealthRings({ rings, size = 68, stroke = 7, gap = 3 }: {
  rings: RingSpec[];
  size?: number;
  stroke?: number;
  gap?: number;
}) {
  const half = size / 2;
  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        {rings.map((ring, idx) => {
          const r = half - stroke / 2 - idx * (stroke + gap);
          if (r <= 2) return null;
          const c = 2 * Math.PI * r;
          const clamped = Math.max(0, Math.min(100, ring.percent));
          // Show a small visible cap even at low non-zero values so the ring reads as active.
          const filled = clamped === 0 ? 0 : Math.max(0.06, clamped / 100);
          const offset = c * (1 - filled);
          return (
            <Circle
              key={idx}
              cx={half}
              cy={half}
              r={r}
              stroke={ring.track}
              strokeWidth={stroke}
              fill="none"
            />
          );
        })}
        {rings.map((ring, idx) => {
          const r = half - stroke / 2 - idx * (stroke + gap);
          if (r <= 2) return null;
          const c = 2 * Math.PI * r;
          const clamped = Math.max(0, Math.min(100, ring.percent));
          if (clamped <= 0) return null;
          const filled = Math.max(0.06, clamped / 100);
          const offset = c * (1 - filled);
          return (
            <Circle
              key={`fill-${idx}`}
              cx={half}
              cy={half}
              r={r}
              stroke={ring.color}
              strokeWidth={stroke}
              strokeDasharray={`${c} ${c}`}
              strokeDashoffset={offset}
              strokeLinecap="round"
              fill="none"
              transform={`rotate(-90 ${half} ${half})`}
            />
          );
        })}
      </Svg>
    </View>
  );
}
