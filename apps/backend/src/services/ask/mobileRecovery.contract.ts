import { z } from 'zod';

export const MobileRecoverySchema = z.object({
  version: z.literal(1),
  operationId: z.string().uuid(),
  expectedRevision: z.string().regex(/^[0-9a-f]{64}$/).optional(),
}).strict();
export type MobileRecovery = z.infer<typeof MobileRecoverySchema>;
export type MobileRecoveryTarget = 'execution' | 'attachment' | 'intake' | 'candidate';
export interface MobileOperationStatus {
  operationId: string;
  state: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'UNKNOWN';
  httpStatus: number | null;
  target: MobileRecoveryTarget;
  resourceId: string | null;
  revision: string | null;
}
