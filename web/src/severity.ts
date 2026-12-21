export type SeverityBand = 'crit' | 'high' | 'med' | 'low';

export function severityBand(score: number): SeverityBand {
  if (score >= 7) return 'crit';
  if (score >= 5) return 'high';
  if (score >= 3) return 'med';
  return 'low';
}

// The bands the findings list filters by. The server applies them
// (PRIORITY_BAND_SQL in server/src/db/findingsStore.ts); keep the cut-offs in
// step with it and with severityBand above, whose `crit` counts as High.
export const PRIORITY_FILTERS = [
  { value: 'high', label: 'High', range: 'P5+' },
  { value: 'medium', label: 'Medium', range: 'P3–4' },
  { value: 'low', label: 'Low', range: 'P0–2' },
] as const;
