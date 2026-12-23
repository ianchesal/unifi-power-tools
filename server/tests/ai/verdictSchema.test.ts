import { describe, expect, it } from 'vitest';
import { parseModelVerdict, VERDICT_JSON_SCHEMA } from '../../src/ai/verdictSchema.js';

const VALID = {
  observations: 'Three blocked alerts from one source.',
  reasoning: 'All were dropped at the gateway.',
  verdict: 'close',
  risk_level: 'low',
  summary: 'Blocked scan.',
  recommended_action: '',
  why_now: '',
  cited_entries: [] as number[],
};
const NONE: ReadonlySet<number> = new Set();

const json = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ ...VALID, ...overrides });

function parsed(content: string, sent: ReadonlySet<number> = NONE) {
  const result = parseModelVerdict(content, sent);
  if (!result.ok) throw new Error(`${result.kind}: ${result.message}`);
  return result.input;
}

function failureKind(content: string) {
  const result = parseModelVerdict(content, NONE);
  return result.ok ? 'ok' : result.kind;
}

describe('VERDICT_JSON_SCHEMA', () => {
  it('requires every property, observations and reasoning before the verdict', () => {
    const order = [
      'observations',
      'reasoning',
      'verdict',
      'risk_level',
      'summary',
      'recommended_action',
      'why_now',
      'cited_entries',
    ];
    expect(Object.keys(VERDICT_JSON_SCHEMA.properties)).toEqual(order);
    expect(VERDICT_JSON_SCHEMA.required).toEqual(order);
    expect(VERDICT_JSON_SCHEMA.additionalProperties).toBe(false);
  });
});

describe('parseModelVerdict', () => {
  it('parses a valid verdict', () => {
    expect(parsed(json())).toStrictEqual({
      verdict: 'close',
      risk_level: 'low',
      summary: 'Blocked scan.',
      reasoning: 'Three blocked alerts from one source.\n\nAll were dropped at the gateway.',
      recommended_action: undefined,
      why_now: undefined,
      cited_entries: [],
    });
  });

  it('keeps non-blank optional fields and maps blank ones to undefined', () => {
    const input = parsed(json({ recommended_action: '  Check the host. ', why_now: '  \n ' }));
    expect(input.recommended_action).toBe('Check the host.');
    expect(input.why_now).toBeUndefined();
  });

  it('trims and caps', () => {
    const input = parsed(
      json({
        observations: '  o  ',
        reasoning: 'r'.repeat(5000),
        summary: `  ${'s'.repeat(400)}`,
        recommended_action: 'a'.repeat(5000),
        why_now: 'w'.repeat(5000),
      })
    );
    expect(input.summary).toBe('s'.repeat(300));
    // The cap covers observations and reasoning together.
    expect(input.reasoning).toBe(`o\n\n${'r'.repeat(3997)}`);
    expect(input.recommended_action).toHaveLength(4000);
    expect(input.why_now).toHaveLength(4000);
  });

  it('accepts one fenced json block', () => {
    expect(parsed(`\n\`\`\`json\n${json()}\n\`\`\`\n`).verdict).toBe('close');
  });

  it.each([
    ['text around a fence', `Here:\n\`\`\`json\n${json()}\n\`\`\``],
    ['two fenced blocks', `\`\`\`json\n${json()}\n\`\`\`\n\`\`\`json\n${json()}\n\`\`\``],
    ['invalid JSON', '{"verdict": '],
    ['a missing field', JSON.stringify({ ...VALID, why_now: undefined })],
    ['an extra field', json({ analyzed_by: 'someone' })],
    ['a wrong enum', json({ verdict: 'ignore' })],
    ['a non-integer cited entry', json({ cited_entries: [1.5] })],
    ['an empty string', ''],
  ])('%s → invalid_output', (_name, content) => {
    expect(failureKind(content)).toBe('invalid_output');
  });

  it.each([
    ['a whitespace-only summary', json({ summary: '  \n ' })],
    ['blank observations and reasoning', json({ observations: ' ', reasoning: '' })],
  ])('%s → invalid_output', (_name, content) => {
    expect(failureKind(content)).toBe('invalid_output');
  });

  it('leaves no separator behind blank observations', () => {
    expect(parsed(json({ observations: '  ' })).reasoning).toBe('All were dropped at the gateway.');
  });

  it('does not echo the content in an invalid JSON message', () => {
    const result = parseModelVerdict('hunter2 is not JSON', NONE);
    expect(result).toMatchObject({ ok: false, message: expect.not.stringContaining('hunter2') });
  });

  it('cited id not sent → rejected, naming the id', () => {
    expect(parseModelVerdict(json({ cited_entries: [3, 7] }), new Set([3]))).toEqual({
      ok: false,
      kind: 'rejected',
      message: expect.stringMatching(/: 7$/),
    });
  });

  it('cited ids that were sent → ok', () => {
    expect(parsed(json({ cited_entries: [3, 7] }), new Set([3, 7, 9])).cited_entries).toEqual([
      3, 7,
    ]);
  });
});
