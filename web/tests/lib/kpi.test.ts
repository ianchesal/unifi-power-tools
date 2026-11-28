import { eventsDelta } from '@/lib/kpi';

test('sums per day and compares the last two days', () => {
  expect(
    eventsDelta([
      { day: 'd1', count: 20 },
      { day: 'd1', count: 30 },
      { day: 'd2', count: 75 },
    ])
  ).toEqual({ last24h: 75, deltaPct: 50 });
});
test('no delta when the prior day is zero', () => {
  expect(eventsDelta([{ day: 'd1', count: 0 }, { day: 'd2', count: 5 }])).toEqual({ last24h: 5, deltaPct: null });
});
test('no rows gives nulls', () => expect(eventsDelta([])).toEqual({ last24h: null, deltaPct: null }));
