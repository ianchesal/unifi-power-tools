import { describe, expect, it } from 'vitest';
import { FEEDBACK_JSON_SCHEMA, parseFeedbackReview } from '../../src/ai/feedbackSchema.js';

const proposal = (over: Record<string, unknown> = {}) => ({
  op: 'add',
  entry_id: null,
  title: 'Backup host',
  body: 'The backup host talks to 192.0.2.10 nightly.',
  rationale: 'The operator closed it twice.',
  finding_ids: [1],
  history_ids: [2],
  ...over,
});

const candidate = (over: Record<string, unknown> = {}) => ({
  host: 'nas.example',
  port: null,
  service: 'backup',
  why: 'seen nightly',
  ...over,
});

const answer = (over: Record<string, unknown> = {}) => ({
  observations: 'One repeated close.',
  proposals: [proposal()],
  registry_candidates: [candidate()],
  summary: 'One proposal.',
  ...over,
});

const parse = (value: unknown) => parseFeedbackReview(JSON.stringify(value));

function parsed(value: unknown) {
  const result = parse(value);
  if (!result.ok) throw new Error(result.message);
  return result;
}

describe('parseFeedbackReview', () => {
  it('parses a valid answer', () => {
    expect(parsed(answer())).toEqual({
      ok: true,
      ...answer(),
      proposals: [{ ...proposal(), overCap: null }],
      overLimit: [],
    });
  });

  it('unwraps a fence around the whole answer', () => {
    const result = parseFeedbackReview(`\n\`\`\`json\n${JSON.stringify(answer())}\n\`\`\`\n`);
    expect(result).toMatchObject({ ok: true, summary: 'One proposal.' });
  });

  it('rejects text that is not JSON without quoting it', () => {
    expect(parseFeedbackReview('secret words')).toEqual({
      ok: false,
      kind: 'invalid_output',
      message: 'the answer is not valid JSON',
    });
  });

  const { summary: _summary, ...noSummary } = answer();
  const { entry_id: _entryId, ...noEntryId } = proposal();
  it.each([
    ['a blank summary', answer({ summary: '  ' })],
    ['a blank rationale', answer({ proposals: [proposal({ rationale: ' \n' })] })],
    [
      'a blank rationale past the limit',
      answer({
        proposals: [...Array.from({ length: 5 }, () => proposal()), proposal({ rationale: '' })],
      }),
    ],
    ['an unknown op', answer({ proposals: [proposal({ op: 'delete' })] })],
    ['a missing field', noSummary],
    ['a missing proposal field', answer({ proposals: [noEntryId] })],
    ['an extra field', answer({ extra: 1 })],
    ['a fractional port', answer({ registry_candidates: [candidate({ port: 1.5 })] })],
  ])('rejects %s', (_name, value) => {
    expect(parse(value)).toMatchObject({ ok: false, kind: 'invalid_output' });
  });

  it('bounds the issue list', () => {
    const result = parse(answer({ ['x'.repeat(1000)]: 1 }));
    if (result.ok) throw new Error('expected a failure');
    expect(result.message).toHaveLength(300);
  });

  it('keeps 5 proposals, returns the rest as overLimit and drops extra candidates', () => {
    const titles = ['1', '2', '3', '4', '5', '6', '7'];
    const result = parsed(
      answer({
        proposals: titles.map((title) => proposal({ title })),
        registry_candidates: titles.map((host) => candidate({ host })),
      })
    );
    expect(result.proposals.map((p) => p.title)).toEqual(titles.slice(0, 5));
    expect(result.overLimit.map((p) => p.title)).toEqual(titles.slice(5));
    expect(result.registry_candidates.map((c) => c.host)).toEqual(titles.slice(0, 5));
  });

  it.each([
    ['add', 'title', 121, 'title over 120 characters'],
    ['add', 'body', 1001, 'body over 1000 characters'],
    ['edit', 'title', 121, 'title over 120 characters'],
    ['edit', 'body', 1001, 'body over 1000 characters'],
    ['add', 'title', 120, null],
    ['add', 'body', 1000, null],
    ['retire', 'body', 1001, null],
  ] as const)('an %s with a %s of %i trimmed characters is over its cap: %s', (op, field, length, reason) => {
    const text = `  ${'a'.repeat(length)}  `;
    const [p] = parsed(answer({ proposals: [proposal({ op, entry_id: op === 'add' ? null : 1, [field]: text })] })).proposals;
    expect(p.overCap).toBe(reason);
    expect(p[field].length).toBe(Math.min(length, field === 'title' ? 120 : 1000));
  });

  it('marks a proposal past the item limit that is over its cap', () => {
    const result = parsed(
      answer({
        proposals: [...Array.from({ length: 5 }, () => proposal()), proposal({ title: 'a'.repeat(121) })],
      })
    );
    expect(result.overLimit[0].overCap).toBe('title over 120 characters');
  });

  it('trims and clips every string to its cap', () => {
    const long = `  ${'a'.repeat(5000)}  `;
    const result = parsed(
      answer({
        observations: long,
        summary: long,
        proposals: Array.from({ length: 6 }, () =>
          proposal({ title: long, body: long, rationale: long })
        ),
        registry_candidates: [candidate({ host: long, service: long, why: long })],
      })
    );
    expect(result.observations).toBe('a'.repeat(2000));
    expect(result.summary).toHaveLength(300);
    for (const p of [result.proposals[0], result.overLimit[0]]) {
      expect(p.title).toHaveLength(120);
      expect(p.body).toHaveLength(1000);
      expect(p.rationale).toHaveLength(500);
    }
    expect(result.registry_candidates[0].host).toHaveLength(120);
    expect(result.registry_candidates[0].service).toHaveLength(120);
    expect(result.registry_candidates[0].why).toHaveLength(300);
  });
});

describe('FEEDBACK_JSON_SCHEMA', () => {
  it('limits proposals and candidates to 5', () => {
    expect(FEEDBACK_JSON_SCHEMA.properties.proposals.maxItems).toBe(5);
    expect(FEEDBACK_JSON_SCHEMA.properties.registry_candidates.maxItems).toBe(5);
  });

  it('is strict: every object closes itself and requires all its fields', () => {
    const { proposals, registry_candidates } = FEEDBACK_JSON_SCHEMA.properties;
    for (const node of [FEEDBACK_JSON_SCHEMA, proposals.items, registry_candidates.items]) {
      expect(node.additionalProperties).toBe(false);
      expect([...node.required].sort()).toEqual(Object.keys(node.properties).sort());
    }
  });
});
