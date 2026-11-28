import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { Trigger } from '@/types';
import { STANDING, TRIGGER, triggerLabel } from './labels';

export function TriggerBadges({ triggers }: { triggers: Trigger[] }) {
  if (triggers.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {triggers.map((t) => {
        const def = TRIGGER[t.type];
        const Icon = def?.icon;
        return (
          <Badge
            key={t.type}
            variant="outline"
            className={cn(
              'gap-1 font-normal',
              t.active && STANDING.has(t.type) && 'border-warning/40 bg-warning/10 text-warning',
              !t.active && 'opacity-50'
            )}
          >
            {Icon && <Icon className="size-3" aria-hidden />}
            {triggerLabel(t)}
          </Badge>
        );
      })}
    </div>
  );
}
