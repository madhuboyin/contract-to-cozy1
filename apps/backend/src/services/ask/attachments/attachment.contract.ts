// Public view of an Ask chat attachment. Kept free of runtime imports so the mobile
// contract generator (scripts/sync-ask-contracts.ts) can read it directly.
export interface AttachmentView {
  id: string; fileName: string; type: string; sizeBytes: number; state: string; scopeKind: 'PROPERTY' | 'CANDIDATE'; scopeId: string; sessionId: string | null;
  uploadedAt: string; deleteAfter: string; promotedRecordId?: string | null;
}
