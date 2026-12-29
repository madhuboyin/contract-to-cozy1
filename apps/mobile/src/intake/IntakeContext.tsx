import { createContext, useContext } from 'react';
import type { IntakeKind } from './useIntake';

/** Opens the file intake sheet from anywhere in the Ask thread. Absent (null) where no sheet is mounted. */
export const IntakeContext = createContext<((kind?: IntakeKind) => void) | null>(null);
export const useOpenIntake = () => useContext(IntakeContext);
