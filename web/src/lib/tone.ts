import type { Tone } from './findingLogic';

// Tailwind classes for a status tone, shared by badges and dots.
export const TONE_BADGE: Record<Tone, string> = {
  good: 'border-good/30 bg-good/10 text-good',
  warning: 'border-warning/30 bg-warning/10 text-warning',
  critical: 'border-critical/30 bg-critical/10 text-critical',
  muted: 'border-border bg-muted text-muted-foreground',
};

export const TONE_DOT: Record<Tone, string> = {
  good: 'bg-good',
  warning: 'bg-warning',
  critical: 'bg-critical',
  muted: 'bg-muted-foreground',
};
