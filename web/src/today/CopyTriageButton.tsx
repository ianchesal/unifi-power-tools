import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAiRun } from '@/lib/aiRun';
import { copyTriagePrompt } from '@/lib/triage';

// The Claude Code handoff. Hidden once the server can analyze the queue itself.
export function CopyTriageButton() {
  const { info } = useAiRun();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  if (info?.ai_enabled) return null;
  return (
    <Button variant="outline" onClick={async () => setCopied(await copyTriagePrompt())}>
      {copied ? <Check /> : <Copy />}
      {copied ? 'Copied' : 'Copy command'}
    </Button>
  );
}
