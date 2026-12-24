import { Loader2, Play, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { errorMessage, fetchJson, postJson } from '@/api';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';
import { AnalyzeQueueButton } from '@/findings/AnalyzeQueueButton';
import { formatUsd, relativeTime } from '@/format';
import { useAiRun } from '@/lib/aiRun';
import { useRefresh } from '@/lib/refresh';
import { useLatest } from '@/lib/useLatest';
import { PageHeader } from '@/shell/PageHeader';
import type { AiProvider, QueueStats, RunStatus } from '@/types';

interface BackfillResult {
  checked: number;
  closed: number;
  byRule: Record<
    | 'admin_login'
    | 'operational_noise'
    | 'low_signal_category'
    | 'reputation_blocklist'
    | 'homelab_service_egress'
    | 'exposed_host_scan'
    | 'ignored_signature',
    number
  >;
}

const RULE_LABELS: Record<keyof BackfillResult['byRule'], string> = {
  admin_login: 'admin-audit-login rule',
  operational_noise: 'operational-noise rule',
  low_signal_category: 'low-signal-category rule',
  reputation_blocklist: 'reputation-blocklist rule',
  homelab_service_egress: 'homelab-service-egress rule',
  exposed_host_scan: 'exposed-host-scan rule',
  ignored_signature: 'ignored-signature list',
};

// Status lives in the server's memory, so a restart forgets the last run.
function lastRunText(run: RunStatus | null): string {
  if (run?.state === 'running') return 'A run is in progress.';
  if (!run?.started_at) return 'No run since the service started.';
  return `Last run ${relativeTime(run.finished_at) ?? 'at an unknown time'}: ${run.done} analyzed, ${run.closed} closed, ${run.attention} need you, ${run.rejected} rejected, ${run.failed} failed · ${formatUsd(run.cost_usd)}`;
}

const PROVIDER_PHRASE: Record<AiProvider, string> = {
  openrouter: 'through OpenRouter',
  litellm: 'through your LiteLLM proxy',
};

// Startup config problems that didn't stop the service, such as deprecated
// variables. Renders nothing when there are none (or the list can't be read).
function ConfigWarningsCard() {
  const { key } = useRefresh();
  const warnings = useLatest(() => fetchJson<{ warnings: string[] }>('/api/config/warnings'), [key]).data?.warnings;
  if (!warnings?.length) return null;

  return (
    <Card className="border-warning/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <TriangleAlert className="size-4 text-warning" aria-hidden />
          Configuration warnings
        </CardTitle>
        <CardDescription>The service started, but its environment needs attention. Fix these and restart.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid list-disc gap-1 pl-5 text-sm">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function AiAnalysisCard() {
  const { key } = useRefresh();
  const { info } = useAiRun();
  const queue = useLatest(() => fetchJson<QueueStats>('/api/queue'), [key]).data;
  if (!info?.ai_enabled) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>AI analysis</CardTitle>
        <CardDescription>
          Sends findings still waiting on AI to {info.model} {PROVIDER_PHRASE[info.provider ?? 'openrouter']}, which closes each one or marks it as needing you.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-1 text-sm">
        <p>{lastRunText(info.run)}</p>
        {info.run?.state === 'idle' && info.run.first_error && <p className="text-critical">{info.run.first_error}</p>}
        <p>Total AI spend: {formatUsd(info.total_cost_usd)}</p>
      </CardContent>
      <CardFooter>
        <AnalyzeQueueButton queue={queue} />
      </CardFooter>
    </Card>
  );
}

export function AdminPage() {
  const { refresh } = useRefresh();
  const [params, setParams] = useSearchParams();
  // The command palette links here with ?confirm=backfill: it opens the
  // confirmation, never runs the backfill itself.
  const [confirming, setConfirming] = useState(params.get('confirm') === 'backfill');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<BackfillResult | null>(null);

  const closeConfirm = () => {
    setConfirming(false);
    if (params.has('confirm')) setParams({}, { replace: true });
  };

  const run = async () => {
    closeConfirm();
    setRunning(true);
    try {
      const r = await postJson<BackfillResult>('/api/admin/backfill-rule-triage');
      setResult(r);
      toast.success(`Closed ${r.closed} of ${r.checked} findings`);
      refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  const ruled = result ? (Object.entries(result.byRule) as [keyof BackfillResult['byRule'], number][]).filter(([, n]) => n > 0) : [];

  return (
    <>
      <PageHeader title="Admin" subtitle="Maintenance actions for unifi-power-tools" />
      <div className="grid max-w-3xl gap-6 p-4 md:p-6">
        <ConfigWarningsCard />
        <AiAnalysisCard />
        <Card>
          <CardHeader>
            <CardTitle>Rule-triage backfill</CardTitle>
            <CardDescription>
              Re-checks findings still waiting on AI analysis against the auto-triage rules (admin logins, WAN noise, blocklist scans).
              Findings created before a rule existed — or before it was configured — never got a rule pass; this catches them up and
              closes any that match.
            </CardDescription>
          </CardHeader>
          {result && (
            <CardContent className="grid gap-3">
              <p className="text-sm">
                Checked {result.checked} finding{result.checked === 1 ? '' : 's'} · {result.closed} auto-closed
              </p>
              {ruled.length > 0 && (
                <Table>
                  <TableBody>
                    {ruled.map(([rule, n]) => (
                      <TableRow key={rule}>
                        <TableCell>{RULE_LABELS[rule]}</TableCell>
                        <TableCell className="text-right tabular-nums">{n}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          )}
          <CardFooter>
            <Button disabled={running} onClick={() => setConfirming(true)}>
              {running ? <Loader2 className="animate-spin" /> : <Play />}
              {running ? 'Running…' : 'Run backfill'}
            </Button>
          </CardFooter>
        </Card>
      </div>
      <AlertDialog open={confirming} onOpenChange={(o) => !o && closeConfirm()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Run the rule-triage backfill?</AlertDialogTitle>
            <AlertDialogDescription>
              Findings waiting on AI that a rule matches will be closed by that rule. Each close is recorded in the finding's history and
              can be undone with “This was wrong”.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button onClick={run}>Run backfill</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
