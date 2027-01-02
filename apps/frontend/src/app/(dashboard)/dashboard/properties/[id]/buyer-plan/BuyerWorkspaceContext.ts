'use client';

import { createContext } from 'react';
import type { BuyerPlanWorkspaceKey } from './BuyerPlanExperience';

export const BuyerWorkspaceContext = createContext<{
  propertyId: string;
  workspace: BuyerPlanWorkspaceKey | null;
} | null>(null);
