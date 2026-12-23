import { Link } from 'react-router';
import { entityHeading } from '@/findings/entity';
import type { UndecidedRequest } from '@/types';

// Rejected requests stay in triaging, where Today never opens them, so they are
// linked by name.
export function UndecidedLinks({ requests }: { requests: UndecidedRequest[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1">
      {requests.map((r) => (
        <li key={r.request_id}>
          <Link to={`/findings/${r.finding_id}`} className="font-mono break-all text-foreground underline underline-offset-4">
            {entityHeading(r)}
          </Link>
        </li>
      ))}
    </ul>
  );
}
