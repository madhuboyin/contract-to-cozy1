import { createContext, useContext } from 'react';
import type { IntakeKind } from './useIntake';

/** Opens the file intake sheet from anywhere in the Ask thread. Absent (null) where no sheet is mounted. */
export const IntakeContext = createContext<((kind?: IntakeKind) => void) | null>(null);
/** Opens the walk-around label scan, starting in a room when it was opened from one. Absent (null) where it is not mounted. */
export const WalkContext = createContext<((roomId?: string) => void) | null>(null);
export const useOpenWalk = () => useContext(WalkContext);
export const useOpenIntake = () => useContext(IntakeContext);
/** Opens the list of homes someone might buy. Absent (null) where it is not mounted. */
export const ConsideredContext = createContext<(() => void) | null>(null);
export const useOpenConsidered = () => useContext(ConsideredContext);
