import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { copyTriagePrompt } from '@/lib/triage';

export function CopyTriageButton() {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <Button variant="outline" onClick={async () => setCopied(await copyTriagePrompt())}>
      {copied ? <Check /> : <Copy />}
      {copied ? 'Copied' : 'Copy command'}
    </Button>
  );
}
