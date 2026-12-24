import { act } from '@testing-library/react';
import type { AiRunInfo, QueueStats, RunStatus, UndecidedRequest } from '@/types';

// Lets the mocked responses land, so "not shown" means not shown.
export const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 50)));

export function makeRun(over: Partial<RunStatus> = {}): RunStatus {
  return {
    state: 'idle',
    kind: null,
    request_id: null,
    started_at: null,
    finished_at: null,
    total: 0,
    done: 0,
    closed: 0,
    attention: 0,
    rejected: 0,
    failed: 0,
    skipped: 0,
    ineligible: 0,
    cost_usd: 0,
    first_error: null,
    feedback: null,
    ...over,
  };
}

export const running = (over: Partial<RunStatus> = {}) =>
  makeRun({ state: 'running', kind: 'queue', started_at: '2026-12-23T10:00:00Z', total: 3, ...over });

export const aiOn = (run: RunStatus = makeRun()): AiRunInfo => ({
  ai_enabled: true,
  provider: 'openrouter',
  model: 'anthropic/claude-haiku-5.5',
  run,
  total_cost_usd: 0,
});

export const makeQueue = (over: Partial<QueueStats> = {}): QueueStats => ({
  count: 0,
  oldest_created_at: null,
  last_answered_at: null,
  undecided: [],
  ...over,
});

export const makeUndecided = (finding_id: number, entity_key = '192.0.2.50'): UndecidedRequest => ({
  request_id: finding_id + 100,
  finding_id,
  entity_type: 'source_ip',
  entity_key,
  last_error: 'close needs an operator-backed entry',
  rejected_at: '2026-12-23T10:00:00Z',
});
