import { findFindingById, hasCurrentRecommendation, parseCitedEntries, riskTone } from '@/lib/findingLogic';
import { makeAnalysis, makeFinding } from '../fixtures/finding';

describe('hasCurrentRecommendation', () => {
  test('an attention verdict with no later human decision is current', () => {
    expect(hasCurrentRecommendation(makeFinding())).toBe(true);
  });
  test('a human decision after the verdict makes it stale', () => {
    expect(hasCurrentRecommendation(makeFinding({ last_triaged_at: '2026-11-27T12:00:00Z' }))).toBe(false);
  });
  test('a close verdict is not a recommendation', () => {
    expect(hasCurrentRecommendation(makeFinding({ latest_analysis: makeAnalysis({ verdict: 'close' }) }))).toBe(false);
  });
  test('no analysis means no recommendation', () => {
    expect(hasCurrentRecommendation(makeFinding({ latest_analysis: null }))).toBe(false);
  });
});

describe('parseCitedEntries', () => {
  test('keeps unique numbers only', () => expect(parseCitedEntries('[3,3,"x",5]')).toEqual([3, 5]));
  test('bad JSON gives none', () => expect(parseCitedEntries('nope')).toEqual([]));
  test('null gives none', () => expect(parseCitedEntries(null)).toEqual([]));
});

describe('riskTone', () => {
  test.each([
    ['low', 'good'],
    ['medium', 'warning'],
    ['high', 'critical'],
    [null, 'muted'],
    ['weird', 'muted'],
  ] as const)('%s → %s', (risk, tone) => expect(riskTone(risk)).toBe(tone));
});

describe('findFindingById', () => {
  test('stops at the first view that has it', async () => {
    const seen: string[] = [];
    const found = await findFindingById(7, async (view) => {
      seen.push(view);
      return view === 'triaging' ? [makeFinding({ id: 7, status: 'triaging' })] : [makeFinding({ id: 1 })];
    });
    expect(found?.id).toBe(7);
    expect(seen).toEqual(['attention', 'triaging']);
  });
  test('returns null when no view has it', async () => {
    expect(await findFindingById(99, async () => [makeFinding({ id: 1 })])).toBeNull();
  });
});
