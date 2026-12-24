import { describe, expect, it } from 'vitest';
import { analyzerLabel } from '@/findings/labels';

describe('analyzerLabel', () => {
  it.each([
    ['openrouter:anthropic/claude-haiku-5.5', 'claude-haiku-5.5'],
    ['litellm:anthropic/claude-haiku-5.5', 'claude-haiku-5.5'],
    ['litellm:triage-alias', 'triage-alias'],
    ['openrouter:plain', 'plain'],
  ])('%s shows the model name %s', (by, label) => {
    expect(analyzerLabel(by)).toBe(label);
  });

  it.each([['claude_code'], [null], ['something:else']])('%s is Claude Code', (by) => {
    expect(analyzerLabel(by)).toBe('Claude Code');
  });
});
