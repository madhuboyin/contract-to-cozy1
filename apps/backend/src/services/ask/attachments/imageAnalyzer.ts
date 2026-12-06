// BICC-MM-009/MM-013: bounded provider adapter for one authorized chat image. Provider output is never rendered directly; it must pass the closed observation schema, identity/hash checks, and deterministic renderer.
import { createHash } from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { analyzeImagesWithPrompt } from '../../ai/geminiImageAnalysis.util';
import { renderImageObservations, verifyImageObservations, type ImageVerification } from './analysisCandidates';

export interface ImageAnalysisSource { id: string; version: string; mimeType: string; bytes: Buffer }
export type ImageObservationProvider = (source: ImageAnalysisSource, signal?: AbortSignal) => Promise<unknown>;

const promptFor = (source: ImageAnalysisSource): string => `Return JSON only: an array of at most 20 visible-observation candidates for this image.
Every object must contain exactly: imageId, version, contentHash, region {x,y,width,height as 0..1 fractions}, observation, urgency, confidence, limitations.
imageId=${JSON.stringify(source.id)} version=${JSON.stringify(source.version)} contentHash=${createHash('sha256').update(source.bytes).digest('hex')}.
observation must be one of STAIN, CRACK, CORROSION, MOLD_LIKE_GROWTH, WATER_PONDING, MISSING_MATERIAL, SCORCH_MARKS, EXPOSED_WIRING, OTHER_VISIBLE.
urgency must be ROUTINE, SOON, URGENT, or EMERGENCY. limitations may contain only BLURRY, PARTIAL_VIEW, LOW_LIGHT, SCALE_UNKNOWN.
Describe only visible conditions. Do not diagnose a cause, recommend an action, estimate cost, identify people or infer protected traits. Return [] when nothing in the closed list is supportable.`;

export function configuredImageObservationProvider(): ImageObservationProvider | null {
  if (
    process.env.ASK_VISION_ANALYSIS_ENABLED !== 'true'
    || process.env.ASK_VISION_ANALYSIS_KILL_SWITCH === 'true'
    || process.env.ASK_VISION_PROVIDER_TERMS_RECORDED !== 'true'
    || process.env.ASK_VISION_HOMEOWNER_IMAGE_APPROVED !== 'true'
  ) return null;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const ai = new GoogleGenAI({ apiKey });
  return async (source, signal) => (await analyzeImagesWithPrompt(ai, [{ buffer: source.bytes, mimeType: source.mimeType }], promptFor(source), { temperature: 0, maxOutputTokens: 1800, ...(signal ? { signal } : {}) })).parsed;
}

export async function analyzeAuthorizedImage(source: ImageAnalysisSource, provider: ImageObservationProvider, signal?: AbortSignal): Promise<{ verification: ImageVerification; blocks: ReturnType<typeof renderImageObservations> }> {
  const contentHash = createHash('sha256').update(source.bytes).digest('hex');
  const raw = await provider(source, signal);
  const verification = verifyImageObservations(raw, { imageId: source.id, version: source.version, contentHash });
  return { verification, blocks: renderImageObservations(verification) };
}
