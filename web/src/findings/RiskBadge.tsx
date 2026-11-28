import { Badge } from '@/components/ui/badge';
import { riskTone } from '@/lib/findingLogic';
import { TONE_BADGE } from '@/lib/tone';
import { cn } from '@/lib/utils';

export function RiskBadge({ risk, className }: { risk: string | null; className?: string }) {
  return (
    <Badge variant="outline" className={cn(TONE_BADGE[riskTone(risk)], className)}>
      {risk ? `${risk[0].toUpperCase()}${risk.slice(1)} risk` : 'Risk unknown'}
    </Badge>
  );
}
