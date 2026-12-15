// BICC-3.2: recognises a question about the file the person attached to THIS conversation. Whole-message, closed forms only, decided from the question's own words (never from
// the document). Only consulted when the conversation has a live attachment, so it cannot affect any other turn.
const normalize = (m: string): string => m.toLowerCase().normalize('NFKC').replace(/[’]/g, "'").replace(/[^a-z0-9'$%\s-]/g, ' ').replace(/\s+/g, ' ').trim();
const DOC = '(?:pdf|document|doc|file|attachment|paperwork|policy|report|statement|letter|contract|quote|estimate|invoice|receipt|warranty|manual|owner\'s manual|guide|booklet|brochure|instructions|spec sheet|data sheet|datasheet)';
// Words that name a reference document a person keeps ("my furnace manual"): with a file attached here, "my manual" means that file. Records like a warranty or policy are also
// in Home Records, so for those only "the/this/attached" points at the file.
const KEPT_DOC = "(?:manual|owner's manual|guide|booklet|brochure|instructions|spec sheet|data sheet|datasheet)";
const THE = "(?:the|this|that|my|our|the attached|the uploaded|this attached|this uploaded|my attached|my uploaded|attached|uploaded)";
const THING = `${THE} ${DOC}`;

export type AttachedDocumentRequest = { kind: 'SEARCH'; query: string; facets?: string[] } | { kind: 'SUMMARY' } | { kind: 'IMAGE_REVIEW' };

export const MIN_DOCUMENT_PREFILTER = /\b(?:pdf|document|doc|file|attachment|attached|uploaded|photo|picture|image|paperwork|policy|report|statement|letter|contract|quote|estimate|invoice|receipt|warranty|manual|guide|booklet|brochure|instructions|spec sheet|data ?sheet|page \d+)\b/i;

export function classifyAttachedDocumentRequest(message: string): AttachedDocumentRequest | null {
  const text = normalize(message);
  if (!text || text.split(' ').length > 30) return null;
  if (/^(?:please )?(?:review|check|look at|analy[sz]e|what (?:do you see|is visible) in|what does) (?:the|this|that|my|our|the attached|the uploaded|this attached|this uploaded|my attached|my uploaded|attached|uploaded) (?:photo|picture|image)(?: show)?$/.test(text)) return { kind: 'IMAGE_REVIEW' };
  if (new RegExp(`^(?:please )?(?:summari[sz]e|give me a summary of|what(?:'s| is) in|what does) ${THING}(?: say)?$`).test(text) || new RegExp(`^(?:please )?(?:summari[sz]e|give me a summary of) ${THING}.{0,40}$`).test(text)) return { kind: 'SUMMARY' };
  const forms: RegExp[] = [
    new RegExp(`^what does ${THING} say about (.+)$`),
    new RegExp(`^(?:search|look|check|find|read)(?: in| through| for)? ${THING} for (.+)$`),
    new RegExp(`^(?:find|search for|look for|show me|where does it (?:say|mention)) (.+?) (?:in|from|inside) ${THING}$`),
    new RegExp(`^does ${THING} (?:mention|say|include|cover|list|have|contain|state) (.+)$`),
    new RegExp(`^what (?:does|did) ${THING} (?:say|state) (?:about|regarding|on) (.+)$`),
    new RegExp(`^(?:is|are) (.+?) (?:mentioned|covered|listed|included|stated) in ${THING}$`),
  ];
  for (const form of forms) {
    const match = form.exec(text);
    if (match && match[1] && match[1].trim().length > 1) return { kind: 'SEARCH', query: match[1].trim() };
  }
  return openDocumentQuestion(text);
}

// Browser re-run 2026-12-15 (SU-02/08/09/44/45): the library's own wordings ("What filter size does my furnace manual recommend and what does fault code 33 mean?",
// "Which water filter cartridge does this manual specify?") fit none of the fixed shapes above. A question that names the attached document (a determiner, up to two
// describing words, a document word) is searched for its remaining words; a question in two parts is searched as two facets, each quoted from its own passages.
const Q = '(?: [a-z0-9-]+){0,2}';
const FILE_WORD = `(?:pdf|document|doc|file|attachment|${KEPT_DOC.slice(3, -1)})`;
// "the Carrier warranty I added today" names a record in Home Records, not this file: plain "the" points at the file only for a file word (pdf, manual, …).
const DOC_REFERENCE = new RegExp(`\\b(?:(?:this|that|attached|uploaded|the attached|the uploaded|this attached|this uploaded)${Q} ${DOC}|the${Q} ${FILE_WORD}|(?:my|our)(?: attached| uploaded)?${Q} ${KEPT_DOC}|(?:my|our) (?:attached|uploaded)${Q} ${DOC})s?\\b|\\bon page \\d+\\b`, 'g');
const QUESTION_START = /^(?:what|which|how|does|do|is|are|where|when|why|find|show|list|tell me|according to|compare|quote|look up|search)\b/;
const SCAFFOLD = /\b(?:what|which|how|does|do|did|is|are|where|when|why|find|show|me|list|tell|according to|compare|quote|look up|search|say|says|said|state|states|mention|mentions|recommend|recommends|specify|specifies|specified|give|gives|guidance|mean|means|the|a|an|this|that|it|on page \d+|page \d+|in|from|inside|of)\b/g;
function openDocumentQuestion(text: string): AttachedDocumentRequest | null {
  if (!QUESTION_START.test(text) || !text.match(DOC_REFERENCE)) return null;
  const facets = text.replace(DOC_REFERENCE, ' ')
    .split(/\s*(?:\band\b|\bwith\b|\bversus\b|\bvs\b|,)\s*/)
    .map((part) => part.replace(SCAFFOLD, ' ').replace(/\s+/g, ' ').trim())
    .filter((part) => part.replace(/[^a-z0-9$%]/g, '').length > 1);
  if (!facets.length) return null;
  return facets.length > 1 ? { kind: 'SEARCH', query: facets.join(' and '), facets } : { kind: 'SEARCH', query: facets[0] };
}
