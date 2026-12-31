import { humanDate } from '../askFormatting';
import { USGS_HAZARD_SOURCE_KEY } from '../../../propertyIntelligence/pilots/usgsHazardPilot';

// What a past-hazard answer looked at, said first and in plain words: which hazards, from whom, over what period, and which common hazards nobody
// looked for (owner review 2026-12-31). Internal source names and coverage terms stay out of the answer.
type HazardSource = { source: { key: string; provider: string; observationTypes?: readonly string[] }; state: string; checkedThrough: Date | string | null; startedAt?: Date | string | null };

const COMMON_HAZARDS: Array<[RegExp, string]> = [
  [/EARTHQUAKE|SEISMIC/i, 'earthquakes'], [/FLOOD/i, 'floods'], [/STORM|HURRICANE|TORNADO|WIND|HAIL/i, 'storms'], [/FIRE/i, 'wildfires'],
];
const list = (words: string[], last = 'and') => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`);
const day = (value: Date | string | null | undefined) => (value ? humanDate(new Date(value)) : null);
const provider = (name: string) => name.replace(/^U\.S\. /, 'the U.S. ');
const hazardsOf = (source: HazardSource) => COMMON_HAZARDS.filter(([pattern]) => (source.source.observationTypes ?? []).some((type) => pattern.test(type))).map(([, name]) => name);

export function hazardScope(sources: readonly HazardSource[]): { hazards: string | null; text: string } {
  const checked = sources.filter((source) => hazardsOf(source).length);
  if (!checked.length) return { hazards: null, text: '' };
  const covered = [...new Set(checked.flatMap(hazardsOf))];
  const missed = COMMON_HAZARDS.map(([, name]) => name).filter((name) => !covered.includes(name));
  const parts = checked.map((source) => {
    const through = day(source.checkedThrough);
    // This feed only carries new events, so nothing from before it was set up can be here.
    const since = source.source.key === USGS_HAZARD_SOURCE_KEY ? day(source.startedAt) : null;
    const period = since && through ? `, from ${since} to ${through}` : through ? `, checked to ${through}` : '';
    return `${list(hazardsOf(source))} reported by ${provider(source.source.provider)}${period}`;
  });
  return {
    hazards: list(covered, 'or'),
    text: `Only ${covered.length === 1 ? `${covered[0]} were` : 'these were'} checked: ${parts.join('; ')}.${missed.length ? ` ${list(missed).replace(/^./, (c) => c.toUpperCase())} were not checked.` : ''}`,
  };
}

/** The service's own limits without its internal terms; one it does not know is kept as written. */
export function hazardLimits(limitations: readonly string[]): string {
  const said = limitations.flatMap((text) => {
    if (/awareness radii/i.test(text)) return ['An earthquake is listed when it was close enough for its size. That is not an estimate of shaking at the home.'];
    if (/^Coverage describes the reviewed provider scope|^Source coverage is bounded by/i.test(text)) return [];
    if (/^No reviewed source coverage is configured/i.test(text)) return ['No hazard source is set up for this area yet.'];
    return [text];
  });
  return [...new Set([...said, 'Nothing listed here is not an all-clear.'])].join(' ');
}

export const hazardSourceItems = (sources: readonly HazardSource[]) => sources.map((source) => ({
  label: source.source.provider,
  source: [list(hazardsOf(source)).replace(/^./, (c) => c.toUpperCase()), source.state === 'CURRENT' ? 'up to date' : 'may be out of date'].filter(Boolean).join(' · '),
  observedAt: source.checkedThrough ? new Date(source.checkedThrough).toISOString() : null,
}));
