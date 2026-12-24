import { z } from 'zod';
import type { AiVerdictInput } from '../analysis/verdict.js';

// The shape the AI provider's model must answer in, and the parser that turns its
// text into a verdict for applyAiVerdict's guardrails.

const SUMMARY_MAX_CHARS = 300;
const TEXT_MAX_CHARS = 4000;
// An issue list names the answer's own keys, so it is bounded too.
const ERROR_MAX_CHARS = 300;

const VERDICTS = ['close', 'attention'] as const;
const RISK_LEVELS = ['low', 'medium', 'high'] as const;

// Property order is the order the model writes in: it reasons before it decides.
export const VERDICT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'observations',
    'reasoning',
    'verdict',
    'risk_level',
    'summary',
    'recommended_action',
    'why_now',
    'cited_entries',
  ],
  properties: {
    observations: { type: 'string' },
    reasoning: { type: 'string' },
    verdict: { type: 'string', enum: VERDICTS },
    risk_level: { type: 'string', enum: RISK_LEVELS },
    summary: { type: 'string' },
    recommended_action: { type: 'string' },
    why_now: { type: 'string' },
    cited_entries: { type: 'array', items: { type: 'integer' } },
  },
};

// Mirrors VERDICT_JSON_SCHEMA: not every provider enforces it.
const modelVerdict = z.strictObject({
  observations: z.string(),
  reasoning: z.string(),
  verdict: z.enum(VERDICTS),
  risk_level: z.enum(RISK_LEVELS),
  summary: z.string(),
  recommended_action: z.string(),
  why_now: z.string(),
  cited_entries: z.array(z.int()),
});

export type ParseResult =
  | { ok: true; input: AiVerdictInput }
  | { ok: false; kind: 'invalid_output' | 'rejected'; message: string };

// Only a fence around the whole answer is unwrapped.
const FENCE = /^```(?:json)?[ \t]*\n([\s\S]*)\n```$/;

export const clean = (text: string, max: number) => text.trim().slice(0, max);

export const unfence = (content: string) => {
  const trimmed = content.trim();
  return FENCE.exec(trimmed)?.[1] ?? trimmed;
};

export const issueText = (error: z.ZodError) =>
  clean(
    error.issues.map((i) => `${i.path.join('.') || 'answer'}: ${i.message}`).join('; '),
    ERROR_MAX_CHARS
  );

export function parseModelVerdict(content: string, sentEntryIds: ReadonlySet<number>): ParseResult {
  let json: unknown;
  try {
    json = JSON.parse(unfence(content));
  } catch {
    // The parser's own message quotes the input.
    return { ok: false, kind: 'invalid_output', message: 'the answer is not valid JSON' };
  }

  const result = modelVerdict.safeParse(json);
  if (!result.success) {
    return { ok: false, kind: 'invalid_output', message: issueText(result.error) };
  }

  const answer = result.data;
  const unsent = answer.cited_entries.filter((id) => !sentEntryIds.has(id));
  if (unsent.length > 0) {
    return {
      ok: false,
      kind: 'rejected',
      message: `cited_entries contains playbook entries that were not sent: ${unsent.join(', ')}`,
    };
  }

  const summary = clean(answer.summary, SUMMARY_MAX_CHARS);
  const reasoning = clean(
    [answer.observations.trim(), answer.reasoning.trim()].filter(Boolean).join('\n\n'),
    TEXT_MAX_CHARS
  );
  // A blank field is a formatting failure, which is retried; a guardrail
  // rejection of the same verdict never would be.
  const blank = [!summary && 'summary', !reasoning && 'reasoning'].filter(Boolean);
  if (blank.length > 0) {
    return { ok: false, kind: 'invalid_output', message: `blank: ${blank.join(', ')}` };
  }

  return {
    ok: true,
    input: {
      verdict: answer.verdict,
      risk_level: answer.risk_level,
      summary,
      reasoning,
      recommended_action: clean(answer.recommended_action, TEXT_MAX_CHARS) || undefined,
      why_now: clean(answer.why_now, TEXT_MAX_CHARS) || undefined,
      cited_entries: answer.cited_entries,
    },
  };
}
