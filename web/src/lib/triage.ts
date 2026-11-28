import { toast } from 'sonner';
import { copyText } from '@/clipboard';

// The MCP prompt as Claude Code exposes it, for a server configured as `unifi-power-tools`.
export const TRIAGE_PROMPT = '/mcp__unifi-power-tools__triage';

export async function copyTriagePrompt(): Promise<boolean> {
  const ok = await copyText(TRIAGE_PROMPT);
  if (ok) toast.success('Triage command copied');
  else toast.error("Couldn't copy the triage command");
  return ok;
}
