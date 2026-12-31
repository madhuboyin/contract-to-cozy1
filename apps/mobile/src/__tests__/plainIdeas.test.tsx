import { fireEvent, render, screen } from '@testing-library/react-native';
import { searchIdeas, type IdeaGroup } from '../ask/exploreIdeas';
import { ideaIcon, partsOf, plainGroups } from '../ask/plainIdeas';
import { readable } from '../ask/readable';
import { Intro } from '../ask/blocks/Intro';

const idea = (id: string, categoryId: string, label: string, question: string, aliases: string[] = []) => ({ id, categoryId, categoryLabel: categoryId, label, question, operationId: 'OP', aliases });
const groups = [
  { id: 'MAINTAIN', label: 'Maintain', description: '', capabilityIds: ['a'], prompts: [idea('maintain-due', 'MAINTAIN', 'What maintenance is coming due?', 'What maintenance tasks are due this month?'), idea('tool-maintenance', 'MAINTAIN', 'Maintenance', 'Show maintenance tasks for this home')] },
  { id: 'PROTECT', label: 'Protect your home', description: '', capabilityIds: ['b'], prompts: [idea('tool-claims', 'PROTECT', 'Claims', 'What is the status of my insurance claims?')] },
  { id: 'DECIDE', label: 'Decide', description: '', capabilityIds: ['c'], prompts: [idea('protect-warranties', 'DECIDE', 'Review and manage my warranties', 'Show my warranties'), idea('tool-service-price-radar', 'DECIDE', 'Service Price Radar', 'Show my service price radar'), idea('brand-new', 'DECIDE', 'Something new', 'Ask something new')] },
] as unknown as IdeaGroup[];

test('ideas get plain names and the place someone would look; what they ask is unchanged', () => {
  const plain = plainGroups(groups);
  expect(plain.map(g => [g.id, g.prompts.map(p => p.label)])).toEqual([
    ['MAINTAIN', ['My maintenance tasks']], ['PROTECT', ['My warranties', 'My insurance claims']], ['DECIDE', ['Check a contractor’s quote', 'Something new']],
  ]);
  expect(plain[2].prompts[0].question).toBe('Show my service price radar');
});

test('the old name, and the words of an idea folded into another, still find it', () => {
  const plain = plainGroups(groups);
  const found = (typed: string) => searchIdeas(plain, typed).map(f => f.idea.id);
  expect(found('price radar')).toEqual(['tool-service-price-radar']);
  expect(found('coming due')).toEqual(['tool-maintenance']);
});

test('an idea is kept when the one it matches is not offered', () => {
  const only = [{ ...groups[0], prompts: [groups[0].prompts[0]] }] as IdeaGroup[];
  expect(plainGroups(only)[0].prompts.map(p => p.id)).toEqual(['maintain-due']);
});

test('a long introduction starts short and opens; a short one is just text', async () => {
  const long = 'All of this is about the list. '.repeat(8).trim();
  await render(<Intro text={long} />);
  expect(screen.getByText(long).props.numberOfLines).toBe(2);
  await fireEvent.press(screen.getByRole('button', { name: long }));
  expect(screen.getByText(long).props.numberOfLines).toBeUndefined();
  await render(<Intro text="Newest first." />);
  expect(screen.queryByRole('button')).toBeNull();
});

test('dates and lower-case labels read as people write them; anything else is left alone', () => {
  expect(readable('medium confidence')).toBe('Medium confidence');
  expect(readable('From 2026-12-24 to 2027-01-02')).toBe('From Dec 24, 2026 to Jan 2, 2027');
  expect(readable('Model 2026-99-10')).toBe('Model 2026-99-10');
  expect(readable('iPhone app')).toBe('iPhone app');
});

test('protecting the home is read in parts, and its rows do not all wear a shield', () => {
  const ids = ['protect-coverage', 'protect-warranties', 'protect-insurance-policies', 'protect-changes', 'tool-home-event-radar', 'protect-community-trash', 'protect-community-alerts', 'tool-guidance-overview'];
  const parts = partsOf({ id: 'PROTECT', label: '', description: '', capabilityIds: ['b'], prompts: ids.map(id => idea(id, 'PROTECT', id, id)) } as never);
  expect(parts.map(p => p.title)).toEqual(['Insurance and warranties', 'Risks and changes', 'Local services', 'Preparedness']);
  expect(parts.flatMap(p => p.prompts)).toHaveLength(ids.length);
  expect(new Set(ids.map(id => ideaIcon(id, 'Show my insurance', 'shield'))).size).toBe(ids.length);
});

test('reducing costs is read in parts, each row with its own picture', () => {
  const ids = ['save-opportunities', 'save-costs', 'save-expenses', 'tool-mortgage-refinance-radar', 'tool-property-tax'];
  const parts = partsOf({ id: 'SAVE', label: '', description: '', capabilityIds: ['b'], prompts: ids.map(id => idea(id, 'SAVE', id, id)) } as never);
  expect(parts.map(p => [p.title, p.prompts.length])).toEqual([['Your home’s costs', 3], ['Bigger decisions', 2]]);
  expect(new Set(ids.map(id => ideaIcon(id, 'cost', 'money'))).size).toBe(ids.length);
});
