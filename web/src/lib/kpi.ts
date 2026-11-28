export function eventsDelta(rows: { day: string; count: number }[]): { last24h: number | null; deltaPct: number | null } {
  const byDay = new Map<string, number>();
  for (const r of rows) byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.count);
  const days = [...byDay.keys()].sort();
  const today = days.at(-1);
  const yesterday = days.at(-2);
  if (today === undefined) return { last24h: null, deltaPct: null };
  const last24h = byDay.get(today) ?? 0;
  const prior = yesterday === undefined ? 0 : (byDay.get(yesterday) ?? 0);
  return { last24h, deltaPct: prior > 0 ? Math.round(((last24h - prior) / prior) * 100) : null };
}
