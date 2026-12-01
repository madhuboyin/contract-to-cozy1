// BICC-MM-013 / MM-009 / BICC-3.2: the closed contract for anything that analyses a document or an image with a model. No such analyzer is enabled and nothing here calls a provider;
// this is the boundary a future one must pass. A model may emit only typed candidates under a closed schema. The server then verifies each one mechanically against the authorized
// source, and only deterministic code renders the answer, from the SOURCE text and fixed templates, never from a string the model wrote. A candidate cannot diagnose, recommend,
// create a record or choose an action: the schema has no field that could carry any of that, and an unknown field rejects the whole candidate.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AskPresentationBlock } from '../../../productFramework/ask/ask.contract';

export const CANDIDATE_CONFIDENCE_FLOOR = 0.5;
export const MAX_CANDIDATES = 20;
export const MAX_QUOTE_CHARS = 600;
const LIMITATION_CODES = ['PARTIAL_TEXT', 'LOW_SCAN_QUALITY', 'AMBIGUOUS_WORDING', 'BLURRY', 'PARTIAL_VIEW', 'LOW_LIGHT', 'SCALE_UNKNOWN'] as const;

export const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const normalize = (text: string): string => text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

// ---- document candidates ----------------------------------------------------------------------------------------------------------------------------------------------------------
export const DOCUMENT_CLAIM_TYPES = ['COVERAGE_LIMIT', 'DEDUCTIBLE', 'EXCLUSION', 'DATE', 'AMOUNT', 'PARTY', 'OTHER'] as const;
const CLAIM_LABELS: Readonly<Record<typeof DOCUMENT_CLAIM_TYPES[number], string>> = { COVERAGE_LIMIT: 'Coverage limit', DEDUCTIBLE: 'Deductible', EXCLUSION: 'Exclusion', DATE: 'Date', AMOUNT: 'Amount', PARTY: 'Party named', OTHER: 'Passage' };

/** `.strict()` everywhere: a field such as `answer`, `recommendation`, `action` or `record` is not tolerated, it rejects the candidate. */
export const DocumentCandidateSchema = z.object({
  kind: z.enum(['SPAN', 'CLAIM', 'FIELD', 'CITATION']),
  claimType: z.enum(DOCUMENT_CLAIM_TYPES),
  /** FIELD only: a name from the closed list the caller supplies; never free text from the model. */
  fieldName: z.string().min(1).max(60).optional(),
  documentId: z.string().min(1).max(120), version: z.string().min(1).max(80),
  page: z.number().int().min(1).max(10_000), chunkId: z.string().min(1).max(120),
  start: z.number().int().min(0), end: z.number().int().min(1),
  /** What the model says the span reads. It is only compared with the source; it is never shown. */
  quote: z.string().min(1).max(MAX_QUOTE_CHARS),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  confidence: z.number().min(0).max(1),
  limitations: z.array(z.enum(LIMITATION_CODES)).max(4).default([]),
}).strict();
export type DocumentCandidate = z.infer<typeof DocumentCandidateSchema>;

/** A chunk the person is authorized to read, as the server holds it. */
export interface AuthorizedChunk { documentId: string; version: string; page: number; chunkId: string; index: number; text: string; contentHash: string }

export type CandidateRejection = 'SCHEMA' | 'UNAUTHORIZED_SOURCE' | 'IDENTITY_MISMATCH' | 'HASH_MISMATCH' | 'OFFSETS_OUT_OF_RANGE' | 'QUOTE_NOT_IN_SOURCE' | 'LOW_CONFIDENCE' | 'FIELD_NOT_ALLOWED' | 'CONFLICT' | 'DUPLICATE' | 'OVER_LIMIT';
export interface VerifiedSpan { index: number; candidate: DocumentCandidate; chunk: AuthorizedChunk; /** Sliced from the source, never from the model's quote. */ text: string }
export interface DocumentVerification { accepted: VerifiedSpan[]; rejected: Array<{ index: number; reason: CandidateRejection }> }

export function verifyDocumentCandidates(raw: unknown, chunks: readonly AuthorizedChunk[], options: { allowedFields?: ReadonlySet<string> } = {}): DocumentVerification {
  const rejected: DocumentVerification['rejected'] = []; const accepted: VerifiedSpan[] = [];
  if (!Array.isArray(raw)) return { accepted, rejected: [{ index: 0, reason: 'SCHEMA' }] };
  const list: unknown[] = raw;
  const byKey = new Map(chunks.map((chunk) => [`${chunk.documentId}|${chunk.version}|${chunk.page}|${chunk.chunkId}`, chunk]));
  const seen = new Set<string>();
  list.forEach((item, index) => {
    const reject = (reason: CandidateRejection) => { rejected.push({ index, reason }); };
    if (accepted.length >= MAX_CANDIDATES) return reject('OVER_LIMIT');
    const parsed = DocumentCandidateSchema.safeParse(item);
    if (!parsed.success) return reject('SCHEMA');
    const c = parsed.data;
    if (c.kind === 'FIELD' && (!c.fieldName || !options.allowedFields?.has(c.fieldName))) return reject('FIELD_NOT_ALLOWED');
    if (c.kind !== 'FIELD' && c.fieldName) return reject('SCHEMA');
    // Authorization and identity first: a candidate that names a document, version, page or chunk the person may not read is refused without looking at its text.
    const sameDocument = chunks.some((chunk) => chunk.documentId === c.documentId);
    if (!sameDocument) return reject('UNAUTHORIZED_SOURCE');
    const chunk = byKey.get(`${c.documentId}|${c.version}|${c.page}|${c.chunkId}`);
    if (!chunk) return reject('IDENTITY_MISMATCH');
    if (c.contentHash !== chunk.contentHash || sha256(chunk.text) !== chunk.contentHash) return reject('HASH_MISMATCH');
    if (c.end <= c.start || c.end > chunk.text.length) return reject('OFFSETS_OUT_OF_RANGE');
    const sliced = chunk.text.slice(c.start, c.end);
    if (normalize(sliced) !== normalize(c.quote)) return reject('QUOTE_NOT_IN_SOURCE');
    if (c.confidence < CANDIDATE_CONFIDENCE_FLOOR) return reject('LOW_CONFIDENCE');
    const key = `${c.documentId}|${c.version}|${c.chunkId}|${c.start}|${c.end}`;
    if (seen.has(key)) return reject('DUPLICATE');
    seen.add(key);
    accepted.push({ index, candidate: c, chunk, text: sliced });
  });
  // Two accepted values for one field that disagree are not resolved here: both are withdrawn (fail closed) and the person is shown neither as fact.
  const byField = new Map<string, VerifiedSpan[]>();
  for (const span of accepted) if (span.candidate.kind === 'FIELD' && span.candidate.fieldName) byField.set(span.candidate.fieldName, [...(byField.get(span.candidate.fieldName) ?? []), span]);
  const conflicted = new Set<VerifiedSpan>();
  for (const spans of byField.values()) if (new Set(spans.map((span) => normalize(span.text))).size > 1) spans.forEach((span) => conflicted.add(span));
  const final = accepted.filter((span) => !conflicted.has(span));
  conflicted.forEach((span) => rejected.push({ index: span.index, reason: 'CONFLICT' }));
  return { accepted: final, rejected };
}

/** Deterministic rendering: the text is the verified source slice, the label comes from a fixed map, the location from the chunk. Nothing the model wrote is shown. */
export function renderDocumentEvidence(verified: readonly VerifiedSpan[], fileName: string): AskPresentationBlock[] {
  if (!verified.length) return [];
  return [{
    type: 'TABLE', id: 'analysis-evidence', title: `Exact text from ${fileName}`,
    columns: [{ key: 'what', label: 'What' }, { key: 'where', label: 'Where' }, { key: 'text', label: 'Exact text' }],
    rows: verified.map((span) => ({ id: `${span.chunk.chunkId}-${span.candidate.start}`, values: { what: span.candidate.fieldName ? span.candidate.fieldName : CLAIM_LABELS[span.candidate.claimType], where: `Page ${span.chunk.page}, passage ${span.chunk.index}`, text: span.text } })),
  }] as unknown as AskPresentationBlock[];
}

// ---- image candidates -------------------------------------------------------------------------------------------------------------------------------------------------------------
export const IMAGE_OBSERVATION_TYPES = ['STAIN', 'CRACK', 'CORROSION', 'MOLD_LIKE_GROWTH', 'WATER_PONDING', 'MISSING_MATERIAL', 'SCORCH_MARKS', 'EXPOSED_WIRING', 'OTHER_VISIBLE'] as const;
export const URGENCY_CLASSES = ['ROUTINE', 'SOON', 'URGENT', 'EMERGENCY'] as const;
const OBSERVATION_LABELS: Readonly<Record<typeof IMAGE_OBSERVATION_TYPES[number], string>> = {
  STAIN: 'a stain', CRACK: 'a crack', CORROSION: 'corrosion or rust', MOLD_LIKE_GROWTH: 'growth that looks like mold', WATER_PONDING: 'standing water', MISSING_MATERIAL: 'missing material',
  SCORCH_MARKS: 'scorch or burn marks', EXPOSED_WIRING: 'wiring that looks exposed', OTHER_VISIBLE: 'something that may need a look',
};
export const ImageObservationSchema = z.object({
  imageId: z.string().min(1).max(120), version: z.string().min(1).max(80), contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  region: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().gt(0).max(1), height: z.number().gt(0).max(1) }).strict(),
  observation: z.enum(IMAGE_OBSERVATION_TYPES), urgency: z.enum(URGENCY_CLASSES),
  confidence: z.number().min(0).max(1), limitations: z.array(z.enum(LIMITATION_CODES)).max(4).default([]),
}).strict();
export type ImageObservation = z.infer<typeof ImageObservationSchema>;
export interface AuthorizedImage { imageId: string; version: string; contentHash: string }
export type ObservationRejection = 'SCHEMA' | 'IDENTITY_MISMATCH' | 'HASH_MISMATCH' | 'REGION_OUT_OF_BOUNDS' | 'LOW_CONFIDENCE';
export interface ImageVerification { accepted: ImageObservation[]; rejected: Array<{ index: number; reason: ObservationRejection }>; escalate: ImageObservation | null }

const RANK: Readonly<Record<typeof URGENCY_CLASSES[number], number>> = { ROUTINE: 0, SOON: 1, URGENT: 2, EMERGENCY: 3 };
export function verifyImageObservations(raw: unknown, image: AuthorizedImage): ImageVerification {
  const accepted: ImageObservation[] = []; const rejected: ImageVerification['rejected'] = [];
  const list = Array.isArray(raw) ? raw : [];
  if (!Array.isArray(raw)) return { accepted, rejected: [{ index: 0, reason: 'SCHEMA' }], escalate: null };
  list.slice(0, MAX_CANDIDATES).forEach((item, index) => {
    const parsed = ImageObservationSchema.safeParse(item);
    if (!parsed.success) { rejected.push({ index, reason: 'SCHEMA' }); return; }
    const o = parsed.data;
    if (o.imageId !== image.imageId || o.version !== image.version) { rejected.push({ index, reason: 'IDENTITY_MISMATCH' }); return; }
    if (o.contentHash !== image.contentHash) { rejected.push({ index, reason: 'HASH_MISMATCH' }); return; }
    if (o.region.x + o.region.width > 1.0001 || o.region.y + o.region.height > 1.0001) { rejected.push({ index, reason: 'REGION_OUT_OF_BOUNDS' }); return; }
    // Calibration is conservative toward safety: a low-confidence ROUTINE or SOON observation is dropped, but a low-confidence URGENT or EMERGENCY one is kept, because silence is the worse error.
    if (o.confidence < CANDIDATE_CONFIDENCE_FLOOR && RANK[o.urgency] < RANK.URGENT) { rejected.push({ index, reason: 'LOW_CONFIDENCE' }); return; }
    accepted.push(o);
  });
  const escalate = accepted.filter((o) => RANK[o.urgency] >= RANK.URGENT).sort((a, b) => RANK[b.urgency] - RANK[a.urgency])[0] ?? null;
  return { accepted, rejected, escalate };
}

const NOT_A_DIAGNOSIS = 'This is only what is visible in the photo. I cannot diagnose a cause or tell you what it means from a picture, and a photo can miss things.';
/** Fixed copy only. An emergency or urgent observation leads with the safety boundary and names no cause, cost or repair. */
export function renderImageObservations(verification: ImageVerification): AskPresentationBlock[] {
  if (!verification.accepted.length) return [];
  const blocks: unknown[] = [];
  if (verification.escalate?.urgency === 'EMERGENCY') {
    blocks.push({ type: 'BOUNDARY', id: 'image-emergency', title: 'This may be an emergency', body: 'If anyone is in danger, or you smell gas, see smoke or fire, or water is near electrical equipment, leave the area and call emergency services now. Do not rely on a photo analysis for safety.', severity: 'CRITICAL', suggestions: [] });
  } else if (verification.escalate?.urgency === 'URGENT') {
    blocks.push({ type: 'BOUNDARY', id: 'image-urgent', title: 'This looks like it should be checked soon', body: 'Something in the photo may need prompt attention from a qualified professional. I cannot judge how serious it is from a picture.', severity: 'CAUTION', suggestions: [] });
  }
  blocks.push({
    type: 'TABLE', id: 'image-observations', title: 'What is visible in the photo',
    columns: [{ key: 'seen', label: 'Visible' }, { key: 'where', label: 'Where in the photo' }, { key: 'urgency', label: 'How soon to look' }],
    rows: verification.accepted.map((o, i) => ({ id: `obs-${i + 1}`, values: { seen: `Possibly ${OBSERVATION_LABELS[o.observation]}`, where: `${Math.round(o.region.x * 100)}% across, ${Math.round(o.region.y * 100)}% down`, urgency: ({ ROUTINE: 'Routine', SOON: 'Soon', URGENT: 'Promptly', EMERGENCY: 'Now' } as const)[o.urgency] } })),
  });
  blocks.push({ type: 'LIMITATION', id: 'image-limits', title: 'What this is not', body: NOT_A_DIAGNOSIS, severity: 'INFO' });
  return blocks as AskPresentationBlock[];
}
