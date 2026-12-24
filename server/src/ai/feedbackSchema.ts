import { z } from 'zod';
import type { RegistryCandidate } from '../db/feedbackReviewsStore.js';
import type { ProposalOp } from '../db/playbookStore.js';
import { clean, issueText, unfence } from './verdictSchema.js';

// The shape the AI provider's model must answer a feedback review in, and its
// parser. Whether the ids it cites were sent is the caller's check.

const MAX_ITEMS = 5;
// The prompt states these caps (FEEDBACK_FIELDS in mcp/playbook/core.ts).
const OBSERVATIONS_MAX_CHARS = 2000;
const TITLE_MAX_CHARS = 120;
const BODY_MAX_CHARS = 1000;
const RATIONALE_MAX_CHARS = 500;
const SUMMARY_MAX_CHARS = 300;
const HOST_MAX_CHARS = 120;
const SERVICE_MAX_CHARS = 120;
const WHY_MAX_CHARS = 300;

const OPS = ['add', 'edit', 'retire'] as const satisfies readonly ProposalOp[];

const string = { type: 'string' };
const nullableInteger = { type: ['integer', 'null'] };
const integers = { type: 'array', items: { type: 'integer' } };

// Strict mode: an object allows no other keys and requires every one it lists.
const object = <P extends Record<string, unknown>>(properties: P) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});

// Property order is the order the model writes in: it observes before it proposes.
export const FEEDBACK_JSON_SCHEMA = object({
  observations: string,
  proposals: {
    type: 'array',
    maxItems: MAX_ITEMS,
    items: object({
      op: { type: 'string', enum: OPS },
      entry_id: nullableInteger,
      title: string,
      body: string,
      rationale: string,
      finding_ids: integers,
      history_ids: integers,
    }),
  },
  registry_candidates: {
    type: 'array',
    maxItems: MAX_ITEMS,
    items: object({ host: string, port: nullableInteger, service: string, why: string }),
  },
  summary: string,
});

const capped = (max: number) => z.string().transform((text) => clean(text, max));

// An add's or edit's title and body are the entry's whole text, so cutting them
// would file text the model never meant. Over its cap, a proposal is marked
// (overCap) for the caller to skip, its text clipped only for the skipped copy.
// A retire's text comes from the entry, so its own is never checked.
function overCap(op: ProposalOp, title: string, body: string): string | null {
  if (op === 'retire') return null;
  if (title.length > TITLE_MAX_CHARS) return `title over ${TITLE_MAX_CHARS} characters`;
  if (body.length > BODY_MAX_CHARS) return `body over ${BODY_MAX_CHARS} characters`;
  return null;
}

const trimmed = z.string().transform((text) => text.trim());

// Mirrors FEEDBACK_JSON_SCHEMA: not every provider enforces it. The item limit
// is applied after parsing, so a long answer is cut rather than rejected.
const modelReview = z.strictObject({
  observations: capped(OBSERVATIONS_MAX_CHARS),
  proposals: z.array(
    z
      .strictObject({
        op: z.enum(OPS),
        entry_id: z.int().nullable(),
        title: trimmed,
        body: trimmed,
        rationale: capped(RATIONALE_MAX_CHARS).pipe(z.string().min(1, 'blank')),
        finding_ids: z.array(z.int()),
        history_ids: z.array(z.int()),
      })
      .transform((p) => ({
        ...p,
        title: p.title.slice(0, TITLE_MAX_CHARS),
        body: p.body.slice(0, BODY_MAX_CHARS),
        overCap: overCap(p.op, p.title, p.body),
      }))
  ),
  registry_candidates: z.array(
    z.strictObject({
      host: capped(HOST_MAX_CHARS),
      port: z.int().nullable(),
      service: capped(SERVICE_MAX_CHARS),
      why: capped(WHY_MAX_CHARS),
    })
  ),
  summary: capped(SUMMARY_MAX_CHARS).pipe(z.string().min(1, 'blank')),
});

export type ModelProposal = z.infer<typeof modelReview>['proposals'][number];

export type FeedbackParse =
  | {
      ok: true;
      observations: string;
      proposals: ModelProposal[];
      overLimit: ModelProposal[];
      registry_candidates: RegistryCandidate[];
      summary: string;
    }
  | { ok: false; kind: 'invalid_output'; message: string };

export function parseFeedbackReview(content: string): FeedbackParse {
  let json: unknown;
  try {
    json = JSON.parse(unfence(content));
  } catch {
    // The parser's own message quotes the input.
    return { ok: false, kind: 'invalid_output', message: 'the answer is not valid JSON' };
  }

  const result = modelReview.safeParse(json);
  if (!result.success) {
    return { ok: false, kind: 'invalid_output', message: issueText(result.error) };
  }

  const { observations, proposals, registry_candidates, summary } = result.data;
  return {
    ok: true,
    observations,
    proposals: proposals.slice(0, MAX_ITEMS),
    overLimit: proposals.slice(MAX_ITEMS),
    registry_candidates: registry_candidates.slice(0, MAX_ITEMS),
    summary,
  };
}
