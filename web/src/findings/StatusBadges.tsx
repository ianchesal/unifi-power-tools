import { Badge } from '@/components/ui/badge';
import { TONE_BADGE } from '@/lib/tone';
import type { Finding } from '@/types';
import { CLOSED_BY_LABEL } from './labels';

// The status signals a row and the drawer both show.
export function StatusBadges({ finding, recheck }: { finding: Finding; recheck?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {finding.status === 'closed' && finding.closed_by && (
        <Badge variant="outline">Closed by {CLOSED_BY_LABEL[finding.closed_by]}</Badge>
      )}
      {recheck && (
        <Badge variant="outline" className={TONE_BADGE.warning}>
          Recheck
        </Badge>
      )}
      {finding.reopen_count > 0 && (
        <Badge variant="outline" className={TONE_BADGE.critical}>
          Back after you closed it
        </Badge>
      )}
    </div>
  );
}
