// A fake same-origin API. Keys are "METHOD /path" or "/path" (GET); a key with
// a query string matches only that exact URL, otherwise the pathname matches.
// Values are a JSON body, or a function returning [status, body].
export type Handler = unknown | ((body: unknown, url: URL) => [number, unknown] | unknown);
export interface Call {
  method: string;
  url: URL;
  body: unknown;
}

export function mockApi(routes: Record<string, Handler>): { calls: Call[]; set: (key: string, h: Handler) => void } {
  const table = { ...routes };
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      const full = `${url.pathname}${url.search}`;
      const keys = [`${method} ${full}`, `${method} ${url.pathname}`];
      if (method === 'GET') keys.push(full, url.pathname);
      const key = keys.find((k) => k in table);
      if (key === undefined) return new Response(JSON.stringify({ error: `unmocked ${method} ${full}` }), { status: 404 });
      const h = table[key];
      let status = 200;
      let out: unknown = h;
      if (typeof h === 'function') {
        const r = (h as (b: unknown, u: URL) => unknown)(body, url);
        if (Array.isArray(r) && r.length === 2 && typeof r[0] === 'number') [status, out] = r as [number, unknown];
        else out = r;
      }
      return new Response(JSON.stringify(out ?? {}), { status, headers: { 'Content-Type': 'application/json' } });
    })
  );
  return { calls, set: (key, h) => (table[key] = h) };
}

// The calls every signed-in page makes through the shell.
export const SHELL_ROUTES: Record<string, Handler> = {
  '/api/auth/session': { ok: true },
  '/health': { status: 'ok', syslog: { bound: true, droppedMessages: 0 }, eventsDb: 'ok' },
  '/api/findings-summary': { attention: 2, triaging: 1, closed_last_7d: { rule: 1, ai: 2, human: 0, system: 0 }, last_event_at: null },
  '/api/playbook/proposals': [],
  '/api/playbook': { entries: [], registry: {}, unreviewed_feedback: 0, last_feedback_review: null },
  '/api/queue': { count: 0, oldest_created_at: null, last_answered_at: null, undecided: [] },
  '/api/ai/run': { ai_enabled: false, model: null, run: null, total_cost_usd: 0 },
  '/api/config/warnings': { warnings: [] },
};
