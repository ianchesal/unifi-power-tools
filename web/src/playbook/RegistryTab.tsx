import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TONE_BADGE } from '@/lib/tone';
import type { HomelabHost } from '@/types';

export function RegistryTab({ registry }: { registry: Record<string, HomelabHost> }) {
  const hosts = Object.entries(registry);
  if (hosts.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">
        No hosts listed: point <code className="rounded bg-muted px-1 font-mono">HOMELAB_SERVICES_PATH</code> at a JSON file of your LAN
        hosts and services, then restart the service.
      </p>
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Host</TableHead>
          <TableHead>Services</TableHead>
          <TableHead className="w-44">Exposure</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {hosts.map(([ip, host]) => (
          // The file is hand-written and not validated by the server.
          <TableRow key={ip} className="align-top">
            <TableCell>
              <div className="font-medium">{host.label}</div>
              <div className="font-mono text-xs text-muted-foreground">{ip}</div>
              {(host.notes ?? []).map((n) => (
                <p key={n} className="mt-1 max-w-sm text-xs whitespace-normal text-muted-foreground">
                  {n}
                </p>
              ))}
            </TableCell>
            <TableCell className="whitespace-normal">
              <ul className="grid gap-0.5 text-sm">
                {(host.services ?? []).map((s) => (
                  <li key={`${s.port}-${s.name}`}>
                    <span className="font-mono text-xs">{s.port}</span> {s.name}
                    {s.description && <span className="text-muted-foreground"> — {s.description}</span>}
                  </li>
                ))}
              </ul>
            </TableCell>
            <TableCell>
              <Badge variant="outline" className={host.wanExposed ? TONE_BADGE.warning : TONE_BADGE.muted}>
                {host.wanExposed ? 'WAN exposed' : 'Not marked WAN exposed'}
              </Badge>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
