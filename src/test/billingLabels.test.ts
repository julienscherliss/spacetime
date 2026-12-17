import { describe, expect, it } from 'vitest';
import { billingDisplay, billingPath, distinctWithin, lineText, segmentNames, type LabelContext } from '@/lib/billing/labels';

const ctx: LabelContext = {
  categories: [
    { value: 'projects', label: '// Projects' },
    { value: 'projects/barnbuild', label: '// Projects / BarnBuild' },
    { value: 'projects/barnbuild/framing', label: '// Projects / BarnBuild / Framing' },
    { value: 'work', label: 'Work' },
    { value: 'work/alder', label: 'Work / Alder Films' },
    { value: 'work/alder/coast', label: 'Work / Alder Films / Coast' },
    { value: 'work/alder/coast/prep', label: 'Work / Alder Films / Coast / Preproduction' },
    { value: 'coast', label: 'Coast' },
    { value: 'coast/prep', label: 'Coast / Preproduction' },
    { value: 'ab', label: 'A/B testing' },
    { value: 'acdc', label: 'AC//DC' },
    { value: 'cam', label: '#1 camera' },
    { value: 'work-real', label: 'Work' },
  ],
  projectTags: ['projects/barnbuild', 'projects/barnbuild/framing', 'work/alder/coast', 'work/alder/coast/prep', 'coast', 'coast/prep', 'ab', 'acdc', 'cam', 'work-real'],
};

describe('billing labels', () => {
  it('drops shortcut syntax and containers above the project', () => {
    expect(billingDisplay('projects/barnbuild', ctx)).toMatchObject({ project: 'BarnBuild', within: '', label: 'BarnBuild' });
    expect(billingDisplay('projects/barnbuild/framing', ctx)).toMatchObject({ project: 'BarnBuild', within: 'Framing', label: 'Framing', path: 'BarnBuild / Framing' });
    expect(billingDisplay('work/alder/coast/prep', ctx)).toMatchObject({ project: 'Coast', within: 'Preproduction', path: 'Coast / Preproduction' });
  });

  it('keeps a real project called Work, and literal punctuation in names', () => {
    expect(billingPath('work-real', ctx)).toBe('Work');
    expect(billingPath('ab', ctx)).toBe('A/B testing');
    expect(billingPath('acdc', ctx)).toBe('AC//DC');
    expect(billingPath('cam', ctx)).toBe('#1 camera');
    expect(segmentNames('projects', ctx.categories)).toEqual(['Projects']);
  });

  it('reads generated line text as the item, verified against the line’s own tag', () => {
    expect(lineText('Coast | Cinematography', 'coast', ctx)).toBe('Cinematography');
    expect(lineText('Preproduction | Coast', 'coast/prep', ctx)).toBe('Preproduction');
    expect(lineText('Preproduction | Coast | Alder Films', 'work/alder/coast/prep', ctx)).toBe('Preproduction');
    expect(lineText('Coast', 'coast', ctx)).toBe('Coast');
    expect(lineText('BarnBuild | Framing', 'projects/barnbuild/framing', ctx)).toBe('Framing');
    expect(lineText('work/alder/coast/prep', 'work/alder/coast/prep', ctx)).toBe('Preproduction'); // release 30's raw-key fallback
  });

  it('leaves typed text and unverified shapes exactly as written', () => {
    for (const text of ['Sound | Mix', 'https://example.com/a|b', 'AC//DC', '#1 camera', 'Coast | ', 'Color grade | Day 2']) {
      expect(lineText(text, 'coast', ctx)).toBe(text);
    }
    expect(lineText('Coast | Cinematography', 'ab', ctx)).toBe('Coast | Cinematography'); // not this line's tag
    expect(lineText('Coast | Cinematography', '', ctx)).toBe('Coast | Cinematography');
  });

  it('keeps two clients’ projects with the same name apart by tag', () => {
    const two: LabelContext = {
      categories: [{ value: 'a/launch', label: 'Alder / Launch' }, { value: 'b/launch', label: 'Birch / Launch' }],
      projectTags: ['a/launch', 'b/launch'],
    };
    expect(billingDisplay('a/launch', two)).toMatchObject({ root: 'a/launch', project: 'Launch' });
    expect(billingDisplay('b/launch', two)).toMatchObject({ root: 'b/launch', project: 'Launch' });
  });

  it('shows the shortest distinguishing parent when two leaves read the same', () => {
    const nested: LabelContext = {
      categories: [
        { value: 'p', label: 'Shoot' }, { value: 'p/day1', label: 'Shoot / Day 1' }, { value: 'p/day1/audio', label: 'Shoot / Day 1 / Audio' },
        { value: 'p/day2', label: 'Shoot / Day 2' }, { value: 'p/day2/audio', label: 'Shoot / Day 2 / Audio' }, { value: 'p/color', label: 'Shoot / Color' },
      ],
      projectTags: ['p'],
    };
    const names = distinctWithin(['p/day1/audio', 'p/day2/audio', 'p/color'], nested);
    expect(names.get('p/day1/audio')).toBe('Day 1 / Audio');
    expect(names.get('p/day2/audio')).toBe('Day 2 / Audio');
    expect(names.get('p/color')).toBe('Color');
  });

  it('humanizes a segment with no label', () => {
    expect(billingPath('misc/odd-jobs', { categories: [], projectTags: [] })).toBe('Misc / Odd Jobs');
  });
});
