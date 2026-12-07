import { cn } from '@/lib/utils';

// A long answer body reads better as a list than as a wall of text. The producer's wording is kept: the body is only split at sentence ends, and only when it
// is long enough to be hard to scan (at least MIN_SENTENCES sentences and MIN_CHARS characters). A body the producer already broke into lines is left alone.
const MIN_SENTENCES = 3;
const MIN_CHARS = 200;
// A sentence ends at . ! or ? followed by a space and a capital, digit, dollar sign, quote or bracket, except after a common abbreviation ("U.S. Department", "e.g. a roof").
const SENTENCE_END = /(?<=[.!?])(?<!\b(?:U\.S|e\.g|i\.e|vs|Inc|Dr|St|No|approx)\.)\s+(?=[A-Z0-9$“"(‘'])/;

export const splitSentences = (text: string): string[] => text.split(SENTENCE_END).map((part) => part.trim()).filter(Boolean);

export function BodyText({ body, className, minSentences = MIN_SENTENCES, minChars = MIN_CHARS }: { body: string; className: string; minSentences?: number; minChars?: number }) {
  if (body.includes('\n') || body.length < minChars) return <p className={className}>{body}</p>;
  const points = splitSentences(body);
  if (points.length < minSentences) return <p className={className}>{body}</p>;
  return <ul className={cn(className, 'list-disc space-y-1 pl-5')}>{points.map((point, index) => <li key={`${index}-${point.slice(0, 24)}`}>{point}</li>)}</ul>;
}
