import { Badge } from '@/components/ui/badge';
import type { Tone } from '@/lib/findingLogic';
import { TONE_BADGE } from '@/lib/tone';
import { cn } from '@/lib/utils';
import { type SeverityBand, severityBand } from '@/severity';

const BAND_TONE: Record<SeverityBand, Tone> = { crit: 'critical', high: 'critical', med: 'warning', low: 'muted' };

export function SeverityBadge({ score }: { score: number }) {
  const band = severityBand(score);
  return (
    <Badge variant="outline" className={cn('tabular-nums', TONE_BADGE[BAND_TONE[band]], band === 'crit' && 'font-semibold')} title={`Priority ${score}`}>
      P{score}
    </Badge>
  );
}
