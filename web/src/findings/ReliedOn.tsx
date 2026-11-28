import { Link } from 'react-router';
import { parseCitedEntries } from '@/lib/findingLogic';

// The playbook entries an analysis cited, linked to the Playbook page.
export function ReliedOn({ raw, titles }: { raw: string | null; titles: ReadonlyMap<number, string> }) {
  const ids = parseCitedEntries(raw);
  if (ids.length === 0) return null;
  return (
    <p className="text-sm text-muted-foreground">
      Relied on:{' '}
      {ids.map((id, i) => (
        <span key={id}>
          {i > 0 && ', '}
          <Link to={`/playbook#entry-${id}`} className="text-foreground underline-offset-4 hover:underline">
            {titles.get(id) ?? `entry #${id}`}
          </Link>
        </span>
      ))}
    </p>
  );
}
