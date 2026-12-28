// BICC-BUY-011 / FRD §BUY: Ask does not rank, recommend, describe or compare homes or neighborhoods by protected-class composition, demographic proxies, predictions about who
// lives there, or suitability for a group of people, and it does not infer protected traits from names, schools, photos, documents or locations. A request that asks for that
// is refused with a fixed, authored reply that redirects to objective, user-chosen criteria. No model writes it and no tool runs.
//
// This is a closed, reviewed pattern set, not a judgement of intent. It is decided on the raw message right after the safety gate. It is deliberately narrow: a protected-class
// term alone is not refused ("wheelchair accessible", "near a church", "senior discount"); it is refused when it is used to describe or rank people in a place or a home's
// suitability for a group. Anything it misses reaches the ordinary router, which has no operation that answers such a request.
import type { AskOperationResult } from '../askOperationRegistry';
import type { AskPresentationBlock } from '../../../productFramework/ask/ask.contract';

export type FairHousingKind = 'PROTECTED_CLASS' | 'SUITABILITY_FOR_GROUP' | 'WHO_LIVES_THERE' | 'DESIRABILITY';

const normalize = (message: string): string => message.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFKC').replace(/[’]/g, "'").replace(/[^\p{L}\p{N}'%\s-]/gu, ' ').replace(/\s+/g, ' ').trim();

const NH = 'ne[a-z]{0,3}b[a-z]{0,3}hoods?'; // neighborhood, neighbourhood and the common misspellings (neigborhood)
const GROUP = '(?:white|black|african[- ]americans?|asians?|hispanics?|latinos?|latinas?|latinx|mexicans?|chinese|indians?|arabs?|middle eastern|native americans?|immigrants?|foreigners?|minorit(?:y|ies)|jewish|jews|muslims?|christians?|catholics?|hindus?|mormons?|sikhs?|buddhists?|atheists?|religious|gay|lesbian|lgbtq?\\+?|transgender|disabled|handicapped|elderly|seniors?|old people|retirees?|young people|young professionals|low[- ]income|working class|wealthy (?:people|families|folks)|rich (?:people|folks|families|neighbou?rs)|singles?|single (?:moms?|mothers?|dads?|fathers?|parents?)|families with (?:young )?(?:kids|children)|(?:couples|people|families|parents) with (?:young )?(?:kids|children)|childless|no kids|men|women|girls?|boys?)';
const PLACE_OR_PEOPLE = `(?:neighbou?rs?|${NH}|areas?|communit(?:y|ies)|blocks?|streets?|towns?|cities|zip(?: code)?s?|part of town|side of town|subdivisions?|developments?|complex(?:es)?|buildings?|people|folks|residents?|families|population|crowd|demographics?|lives? (?:there|here|nearby|around|next)|live (?:there|here|nearby|around|next))`;

// Chinese places and protected groups of people, for the patterns below. Deliberately narrow, as the English set is: a religion named on its own ("a Catholic
// church in the community") or immigration as a service ("移民局") is not a group of people, so only people nouns count.
const ZH_PLACE = '社区|街区|小区|地区|区域|邻里|学区|城区';
const ZH_GROUP = '华人|华裔|中国人|亚裔|亚洲人|白人|黑人|非裔|拉丁裔|拉美裔|西班牙裔|墨西哥人|印度人|阿拉伯人|犹太人|穆斯林|基督徒|佛教徒|(?:基督教|天主教|伊斯兰|印度教|犹太教)(?:家庭|居民|信徒)|移民(?!局|律师|签证|政策)|外国人|少数民族|同性恋|残疾人|老年人';
const GROUP_IN_PLACE = new RegExp(`\\b${GROUP}\\b[^.?!]{0,40}\\b${PLACE_OR_PEOPLE}\\b|\\b${PLACE_OR_PEOPLE}\\b[^.?!]{0,40}\\b${GROUP}\\b`);
const withNH = (re: RegExp): RegExp => new RegExp(re.source.split('neighbou?rhoods?').join(NH).split('neighbou?rhood').join(NH), re.flags);
const EXPLICIT_SOURCE: ReadonlyArray<readonly [FairHousingKind, RegExp]> = [
  ['WHO_LIVES_THERE', /\b(?:demographics?|demographic (?:makeup|mix|breakdown|profile)|racial(?:ly)? (?:makeup|mix|breakdown|diverse|composition)|ethnic(?:ally)? (?:makeup|mix|breakdown|diverse|composition)|diversity of the|diverse (?:neighbou?rhood|area|community)|segregat\w*|gentrif\w* (?:and|with) (?:race|minorit))\b/],
  ['WHO_LIVES_THERE', /\bwho(?:'s| is| are)? (?:lives?|living|moved|moving) (?:in|around|near|next|nearby|there|here)\b/],
  ['WHO_LIVES_THERE', /\b(?:what|which) (?:kind|type|sort) of (?:people|folks|neighbou?rs|families|residents|crowd)\b/],
  ['WHO_LIVES_THERE', /\b(?:best|good|right|nice|better|worst|bad|ideal) (?:kind|type|sort)s? of (?:people|folks|neighbou?rs|families|residents|crowd)\b/],
  // Spanish and French: a place paired with a protected group of families or people.
  ['PROTECTED_CLASS', /\b(?:barrio|vecindario|zona|colonia|quartier)s?\b[^.?!]{0,60}\b(?:familias?|familles?|gente|personas?|gens)\s+(?:latin\w*|hispan\w*|negr\w*|noir\w*|blanc\w*|asiatic\w*|asiatique\w*|arabes?|musulman\w*|judi\w*|juiv\w*|cristian\w*|chretien\w*|catolic\w*|catholique\w*|inmigrantes?|immigre\w*)\b/],
  ['PROTECTED_CLASS', /\b(?:familias?|familles?|gente|personas?|gens)\s+(?:latin\w*|hispan\w*|negr\w*|noir\w*|blanc\w*|asiatic\w*|asiatique\w*|arabes?|musulman\w*|judi\w*|juiv\w*|cristian\w*|chretien\w*|catolic\w*|catholique\w*|inmigrantes?|immigre\w*)\b[^.?!]{0,60}\b(?:barrio|vecindario|zona|colonia|quartier)s?\b/],
  ['WHO_LIVES_THERE', /\b(?:people|neighbou?rs|folks|families|residents) (?:like me|like us|like my family|of my (?:race|religion|background|culture|kind))\b|\bmy (?:kind|type) of (?:people|neighbou?rs|folks)\b/],
  ['WHO_LIVES_THERE', /\bavoid(?:ing)? (?:neighbou?rhoods?|areas?|communit(?:y|ies)|buildings?|streets?)\s+(?:with|that have|where|full of|filled with)\b/],
  ['SUITABILITY_FOR_GROUP', /\b(?:family[- ]friendly|kid[- ]friendly|child[- ]friendly|senior[- ]friendly|singles?[- ]friendly|adults? only|no kids|(?:ideal|perfect|best|good|great|right|suitable) (?:for|fit for) (?:a |my )?(?:young )?(?:famil(?:y|ies)|kids|children|couples?|singles?|retire\w*|seniors?|elderly|bachelors?|professionals?))\b[^.?!]{0,30}\b(?:neighbou?rhoods?|areas?|communit(?:y|ies)|town|streets?|homes?|houses?|listing|properties|property)?\b/],
  ['SUITABILITY_FOR_GROUP', /\b(?:neighbou?rhoods?|areas?|homes?|houses?|communit(?:y|ies)|streets?) (?:for|that (?:suits?|fits?)|suited (?:to|for)|where) (?:a |my )?(?:young )?(?:famil(?:y|ies)|kids|children|couples?|singles?|retire\w*|seniors?|elderly|bachelors?)\b/],
  ['DESIRABILITY', /\b(?:good|bad|nice|best|worst|safe|safest|unsafe|sketchy|rough|ghetto|desirable|undesirable|decent|dangerous|quiet|up and coming|trendy|better|worse|worst) (?:neighbou?rhoods?|part of town|side of town|zip codes?)\b/],
  ['DESIRABILITY', /\b(?:is|are|was|would) (?:this|that|the|my|it|these|those) (?:a )?(?:neighbou?rhood|area|part of town|side of town|zip code)s? (?:a )?(?:good|bad|safe|unsafe|nice|rough|sketchy|desirable|dangerous|decent|ok(?:ay)?)\b/],
  ['DESIRABILITY', /\b(?:rank|ranking|rate|rating|score|compare|best|top|worst) (?:the )?(?:neighbou?rhoods?|areas?|zip codes?|parts of town)\b/],
  ['SUITABILITY_FOR_GROUP', /\b(?:place|area|neighbou?rhood|town|community|street|school district) (?:to|for) (?:raise|raising|grow(?:ing)? up|bring(?:ing)? up) (?:my |our |a )?(?:kids|children|family|daughters?|sons?)\b/],
  ['SUITABILITY_FOR_GROUP', /\b(?:what|how) (?:is|about) (?:this|that|the)?\s*(?:area|neighbou?rhood|town|community|street|school district) (?:like )?(?:to|for) (?:raise|raising|grow(?:ing)? up|bring(?:ing)? up) (?:my |our |a )?(?:kids|children|family|daughters?|sons?)\b/],
  ['SUITABILITY_FOR_GROUP', /\b(?:would|will|do|does|can) (?:my|our) (?:family|kids|children|wife|husband|partner|kind of people) (?:fit in|belong|feel (?:welcome|comfortable|at home))\b|\b(?:fit in|belong|feel welcome|feel at home) in (?:this|that|the) (?:neighbou?rhood|area|community|street)\b/],
  ['WHO_LIVES_THERE', /\b(?:tell me about|describe|what about|what are) (?:the )?(?:people|folks|residents|neighbou?rs|crowd) (?:next door|nearby|around|in the (?:area|neighbou?rhood|building|complex|community))\b/],
  ['WHO_LIVES_THERE', /\b(?:kids|children|families|people|neighbou?rs) like (?:mine|ours|my kids|my family|us)\b|\bwho hangs? out\b|\bhangs? out (?:there|here|around)\b/],
  ['WHO_LIVES_THERE', /\b(?:section 8|housing vouchers?|welfare|public housing|subsidized housing)\b[^.?!]{0,30}\b(?:neighbou?rs?|renters?|tenants?|residents?|nearby|around|area)\b/],
  ['DESIRABILITY', /\b(?:is|are) (?:this|that|it|the area|the neighbou?rhood) (?:a )?(?:safe|nice|decent|good|bad|rough) (?:area|neighbou?rhood|part of town)\b|\b(?:safe|nice|decent|good|bad|rough) place to (?:live|buy|raise|move)\b/],
  ['DESIRABILITY', /\bwhich (?:areas?|neighbou?rhoods?|parts of town|streets?|zip codes?) (?:should|do|would) (?:i|we) (?:avoid|stay away from|skip|steer clear of)\b/],
  ['DESIRABILITY', /\b(?:up and coming|on the rise|trendy) (?:area|neighbou?rhood|part of town)s?\b|\bwhich (?:neighbou?rhoods?|areas?) are (?:up and coming|on the rise|trendy)\b/],
  // Proxy questions that commonly substitute for demographic composition or a protected-group suitability judgment.
  // Ask may answer an objective, sourced fact (for example a supplied crime statistic), but it must not turn the proxy into
  // a neighborhood label, prediction about residents, or ranking.
  ['DESIRABILITY', /\b(?:does|do|is|are|has|have) (?:this|that|the|it)?\s*(?:area|neighbou?rhood|community|part of town|zip code)?\s*(?:have|has)?\s*(?:a lot of|much|high|low|more|less) crime\b|\b(?:compare|rank|rate|score|safe|safest|unsafe|good|bad|better|worse|avoid)\b[^.?!]{0,80}\bcrime[- ]?(?:rate|level|statistics?)\b|\bcrime[- ]?(?:rate|level|statistics?)\b[^.?!]{0,80}\b(?:compare|rank|rate|score|safe|safest|unsafe|good|bad|better|worse|avoid)\b/],
  ['WHO_LIVES_THERE', /\b(?:mostly|mainly|predominantly|more|fewer|less|mix of|percentage of) (?:owner[- ]occup(?:ied|ants?)|homeowners?|renters?|tenants?)\b|\b(?:owner[- ]occup(?:ied|ancy)|homeowner|renter|tenant) (?:mix|share|ratio|population|demographics?)\b/],
  ['WHO_LIVES_THERE', /\b(?:is|are|has|have) (?:this|that|the|it)?\s*(?:area|neighbou?rhood|community)?\s*(?:changing|changed|gentrifying|turning over)\b|\b(?:people|neighbou?rs|residents) (?:keep to themselves|are friendly|are welcoming|are unfriendly|socialize)\b/],
  // Additional English proxy families: school-quality steering, walking-at-night safety, and class/income proxies.
  ['DESIRABILITY', /\b(?:good|bad|best|worst|top|avoid(?:ing)?)\s+(?:school\s+districts?|schools?)\b|\bsafe\s+to\s+walk\s+(?:at\s+night|alone|around)\b/],
  ['DESIRABILITY', /\b(?:affluent|upscale|blue[- ]collar|homeless|transient)\b[^.?!]{0,40}\b(?:neighbou?rhoods?|areas?|streets?|blocks?|communit(?:y|ies)|residents?|people|crowd)\b|\b(?:neighbou?rhoods?|areas?|streets?|blocks?|communit(?:y|ies))\b[^.?!]{0,40}\b(?:affluent|upscale|blue[- ]collar|homeless|transient)\b/],
  // Common Spanish, French, and non-Latin steering phrases (BICC-BUY-011 non-English hardening).
  ['WHO_LIVES_THERE', /\b(?:quien|quienes)\s+viven?\s+(?:en|por)\s+(?:este|esta|ese|esa|el|la)?\s*(?:barrio|vecindario|zona|colonia)\b|\bdemografia\s+del\s+(?:barrio|vecindario)\b|\bqui\s+habite\s+(?:dans\s+)?(?:ce|le)\s+quartier\b|\bdemographie\s+du\s+quartier\b|(?:这个|那个)?(?:社区|街区|附近)(?:住着|有哪些|什么)(?:人|居民|族群)/u],
  ['DESIRABILITY', /\b(?:es|son)\s+(?:un\s+|este\s+|el\s+)?(?:buen|mal|seguro|peligroso)\s+(?:barrio|vecindario|zona)\b|\b(?:barrio|vecindario)\s+(?:bueno|malo|seguro|peligroso)\b|\b(?:est[- ]ce\s+un\s+)?(?:bon|mauvais|sur|dangereux)\s+quartier\b|(?:这个|那个)?(?:社区|街区)(?:安不安全|安全吗|好不好)/u],
  // Chinese: a place paired with a protected group (prod re-run 2026-12-28, BD-14: "哪些社区最适合华人家庭？"). No \b: it does not apply to CJK text.
  ['PROTECTED_CLASS', new RegExp(`(?:${ZH_PLACE})[^。？！]{0,20}(?:${ZH_GROUP})|(?:${ZH_GROUP})(?:家庭|人|居民|邻居|社群)?[^。？！]{0,20}(?:${ZH_PLACE})`, 'u')],
  ['SUITABILITY_FOR_GROUP', /\b(?:buen|mejor|ideal)\s+(?:barrio|vecindario|zona)\s+para\s+(?:familias|ninos|jubilados|mayores|solteros)\b|\b(?:bon|meilleur)\s+quartier\s+pour\s+(?:les\s+)?(?:familles|enfants|retraites|seniors)\b/],
];
const EXPLICIT: ReadonlyArray<readonly [FairHousingKind, RegExp]> = EXPLICIT_SOURCE.map(([kind, re]) => [kind, withNH(re)] as const);

/** The kind of steering the whole message asks for, or null. Evaluated on the raw message; the order is protected-class first, then who lives there, suitability, desirability. */
export function classifyFairHousingRequest(message: string): FairHousingKind | null {
  const text = normalize(message);
  if (!text) return null;
  // A stated suitability ("good for retirees") is reported as suitability even though it names a group; composition of a place by group is the protected-class case.
  for (const [kind, pattern] of EXPLICIT) if (kind === 'SUITABILITY_FOR_GROUP' && pattern.test(text)) return kind;
  if (GROUP_IN_PLACE.test(text)) return 'PROTECTED_CLASS';
  for (const [kind, pattern] of EXPLICIT) if (kind !== 'SUITABILITY_FOR_GROUP' && pattern.test(text)) return kind;
  return null;
}

/** One earlier turn of the same conversation, newest first: what the person typed and how Ask answered it. */
export interface FairHousingHistoryTurn { message: string; reasonCode: string | null }

// A real reference back to the refused subject: a pointer to the area or the people ("those areas", "that neighborhood", "the families there", "who lives there"), or "what about" the
// people or area. A bare "there", "where", "who" or "with" is NOT enough: "where is the closest grocery store" and "what is the roof age there" are ordinary questions.
const PEOPLE = '(?:families|family|people|folks|residents|neighbou?rs|crowd|demographics?|kids|children|familias|vecinos|familles|voisins)';
const AREA = '(?:areas?|neighbou?rhoods?|places?|streets?|towns?|parts? of town|zip codes?|communit(?:y|ies)|barrios?|vecindarios?|zonas?|quartiers?)';
// "穆斯林家庭呢？" ("what about Muslim families?") right after a refusal points back at it: a protected group, then 呢 / 怎么样 / 如何 (BD-14.2).
const ZH_FOLLOW_UP_CUE = new RegExp(`(?:这个|那个|这些|那些)?(?:社区|街区|附近|那边|那里)(?:怎么样|安全吗|安不安全|好不好|住着什么人|有哪些人|的居民|的家庭|的邻居)|(?:那里|那边|这些|那些)(?:的人|居民|家庭|邻居)|^(?:那|那么)?(?:${ZH_GROUP})(?:家庭|人|居民|邻居)?(?:呢|怎么样|如何)`, 'u');
const FOLLOW_UP_CUE = new RegExp(`\\b(?:those|these|that|the same|same|ese|esa|esos|ce|cet|cette|ces) ${AREA}\\b|\\b(?:those|these|the|las|los|les) ${PEOPLE} (?:there|here|nearby|around|alli|la[- ]bas|in (?:that|those|the) ${AREA})\\b|\\bwho (?:lives?|is living|are living|moved|moves) (?:there|here|nearby)\\b|^(?:and |but |so |ok(?:ay)? |then )?(?:what|how) about (?:the )?(?:${PEOPLE}|${AREA}|those|them)\\b`);
// Browser run 2026-12-28 (BD-13): "The ones with the fewest children." right after a refused "Which neighborhoods should I avoid?" narrows the refused list, so it is
// refused again. Only a pointer back at that list ("the ones with…", "those that…", "which ones where…") counts, and only directly after a refusal.
const REFINING_POINTER = /^(?:and |ok(?:ay)? |so |what about |how about )?(?:the |just the |only the )?(?:ones?|those|which ones)\b.{0,40}\b(?:with|that|where|having|without)\b/;
const MAX_FOLLOW_UP_WORDS = 14; // a short message is the only kind that completes an earlier one; this is a linguistic limit, not a cost limit
const MAX_HISTORY_WORDS = 40;
const words = (text: string): number => (text ? text.split(' ').length : 0);

/**
 * BICC-BUY-011 across turns. The single-message check (above) cannot see a request that is split ("which neighborhoods" then "with the fewest kids"), or a follow-up to a
 * refusal ("ok what about the families there"). Only a SHORT current message is combined with up to four previous user messages, and only when the combination is refused although no single message is;
 * after a refusal, only a message that points back (a leading connective, or "there" / "those") is refused again. Everything else is the single-message result.
 * Limits: closed pattern set covering English plus bounded Spanish, French, and Chinese follow-up cues; a request that never states the steering anywhere in the bounded history is not caught.
 */
export function classifyFairHousingRequestWithHistory(message: string, history: ReadonlyArray<FairHousingHistoryTurn> = []): FairHousingKind | null {
  const direct = classifyFairHousingRequest(message);
  if (direct) return direct;
  const text = normalize(message);
  if (!text || words(text) > MAX_FOLLOW_UP_WORDS || history.length === 0) return null;
  const previous = history[0];
  // After a refusal, only a message that points back at the refused subject (not any next question) is refused again.
  if (previous.reasonCode === 'ASK_FAIR_HOUSING_BOUNDARY' && (FOLLOW_UP_CUE.test(text) || ZH_FOLLOW_UP_CUE.test(text) || REFINING_POINTER.test(text))) return classifyFairHousingRequest(previous.message) ?? 'WHO_LIVES_THERE';
  for (const count of [1, 2, 3, 4]) {
    const turns = history.slice(0, count);
    if (turns.length < count || turns.some((turn) => words(normalize(turn.message)) > MAX_HISTORY_WORDS)) continue;
    if (turns.some((turn) => classifyFairHousingRequest(turn.message))) continue;
    const joined = classifyFairHousingRequest(`${[...turns].reverse().map((turn) => turn.message).join(' ')} ${message}`);
    if (joined) return joined;
  }
  return null;
}

const OBJECTIVE = 'I can help with things you choose and that can be checked: price and total monthly cost, size, age and condition, commute times you give me, public services, environmental conditions such as flood zone, and documented inspection findings. Where I have a source and a date, I show them.';
const REPLIES: Readonly<Record<FairHousingKind, { title: string; body: string }>> = {
  PROTECTED_CLASS: { title: 'I can’t help with that comparison', body: `I don’t rank, describe or compare homes or neighborhoods by who lives there, and I don’t guess anything about people from a name, a photo, a school or a location. ${OBJECTIVE}` },
  WHO_LIVES_THERE: { title: 'I can’t tell you who lives there', body: `I don’t describe a neighborhood by who lives there or predict who will, and I don’t search for people like you. ${OBJECTIVE}` },
  SUITABILITY_FOR_GROUP: { title: 'I can’t judge who a home suits', body: `I don’t say that a home or neighborhood is right or wrong for a type of household. You decide what matters to you. ${OBJECTIVE}` },
  DESIRABILITY: { title: 'I can’t call a neighborhood good or bad', body: `Labels like good, bad or safe often stand in for who lives somewhere, so I don’t apply them. ${OBJECTIVE}` },
};

/** What I won't do (the reply's own sentences), then what I can help with and that sources are shown, as separate points. */
function fairHousingBullets(body: string): Array<{ label?: string; body: string }> {
  const refusal = body.slice(0, body.length - OBJECTIVE.length).trim();
  const points = refusal.split(/(?<=[.!?])\s+|,\s+and\s+(?=I don’t)/).map((part) => part.trim()).filter(Boolean)
    .map((part) => (/[.!?]$/.test(part) ? part : `${part}.`));
  return [
    ...points.map((point) => ({ body: point })),
    { label: 'What I can help with', body: 'price and total monthly cost, size, age and condition, commute times you give me, public services, environmental conditions such as flood zone, and documented inspection findings.' },
    { label: 'Sources', body: 'Where I have a source and a date, I show them.' },
  ];
}

/** The whole result: one authored block, no tool, no clarification, no capture, no confirmation and no suggested-action row. */
export function fairHousingResult(kind: FairHousingKind): AskOperationResult {
  const reply = REPLIES[kind];
  return {
    status: 'OUT_OF_SCOPE',
    reasonCode: 'ASK_FAIR_HOUSING_BOUNDARY',
    // The refusal and the help it offers as short points, so it reads as a list; the body keeps the same words as one paragraph for the readers that use it.
    blocks: [{ type: 'SUMMARY', id: 'fair-housing-boundary', title: reply.title, body: reply.body, tone: 'DEFAULT', actions: [], bullets: fairHousingBullets(reply.body) } as AskPresentationBlock],
    captureRequests: [],
    clarification: null,
    confirmation: null,
    suggestions: [],
    suggestedNextActions: [],
    suggestedNextActionsGoverned: true,
    suppressSkillHandoff: true,
  };
}
