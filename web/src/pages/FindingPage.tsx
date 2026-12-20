import { ArrowLeft } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router';
import { Skeleton } from '@/components/ui/skeleton';
import { FindingView } from '@/findings/FindingView';
import { useEntryTitles, useFinding } from '@/findings/useFinding';
import { useRefresh } from '@/lib/refresh';
import { PageHeader } from '@/shell/PageHeader';

const STATUS = { attention: 'Needs attention', triaging: 'Triaging', closed: 'Closed' } as const;

export function FindingPage() {
  const id = Number(useParams().id);
  const [params] = useSearchParams();
  const { refresh } = useRefresh();
  const entryTitles = useEntryTitles();
  const { finding, loading, error } = useFinding(id);

  return (
    <>
      <PageHeader title={`Finding #${id}`} subtitle={finding ? STATUS[finding.status] : undefined} />
      <div className="grid gap-4 p-4 md:p-6">
        <Link
          to={{ pathname: '/findings', search: params.toString() }}
          className="inline-flex items-center gap-1.5 justify-self-start text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden />
          All findings
        </Link>
        {finding && <FindingView key={finding.id} finding={finding} entryTitles={entryTitles} onChanged={refresh} />}
        {!finding && loading && <Skeleton className="h-96" />}
        {!finding && !loading && (
          <p className="text-sm">{error ? `Couldn't load it: ${error}` : 'Finding not found. It may have been removed.'}</p>
        )}
      </div>
    </>
  );
}
