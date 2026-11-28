import type { ReactNode } from 'react';
import type { Finding } from '@/types';
import { ENTITY_ICON, ENTITY_LABEL } from './entity';
import { SeverityBadge } from './SeverityBadge';
import { TriggerBadges } from './triggers';

// Entity icon and key (a client shows `display_name · MAC`), priority, type,
// optional extra badge, and the trigger badges.
export function FindingIdentity({ finding, badge }: { finding: Finding; badge?: ReactNode }) {
  const Icon = ENTITY_ICON[finding.entity_type];
  return (
    <div className="grid gap-3">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted">
          <Icon className="size-4 text-muted-foreground" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <div className="break-all font-mono text-sm font-medium">
            {finding.display_name ? `${finding.display_name} · ${finding.entity_key}` : finding.entity_key}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {ENTITY_LABEL[finding.entity_type]}
            {badge}
          </div>
        </div>
        <SeverityBadge score={finding.severity_score} />
      </div>
      <TriggerBadges triggers={finding.triggers} />
    </div>
  );
}
