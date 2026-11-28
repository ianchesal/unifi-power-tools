import { useEffect, useState } from 'react';
import type { Tone } from './findingLogic';

export interface Health {
  status: 'ok' | 'degraded';
  syslog: { bound: boolean; droppedMessages: number };
  eventsDb: 'ok' | 'error';
}

export function healthLabel(h: Health | null): { text: string; tone: Tone } {
  if (h === null) return { text: 'Checking ingest…', tone: 'muted' };
  if (h.status === 'ok') return { text: 'Syslog listening', tone: 'good' };
  return { text: h.syslog.bound ? 'Events DB error' : 'Syslog not listening', tone: 'critical' };
}

// /health answers 503 with the same body when degraded, so the body is read
// either way rather than going through fetchJson.
export function useHealth(refreshKey: number): Health | null {
  const [health, setHealth] = useState<Health | null>(null);
  useEffect(() => {
    let stale = false;
    fetch('/health')
      .then((r) => r.json() as Promise<Health>)
      .then((h) => !stale && setHealth(h))
      .catch(() => !stale && setHealth(null));
    return () => {
      stale = true;
    };
  }, [refreshKey]);
  return health;
}
