import { type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

// Title + body form in a dialog: add an entry, edit one, or edit a proposal
// before accepting it. Remount (via `key`) to reset it.
export function EntryFormDialog({
  open,
  title,
  description,
  initial = { title: '', body: '' },
  submitLabel,
  busy,
  notice,
  onSubmit,
  onClose,
}: {
  open: boolean;
  title: string;
  description?: string;
  initial?: { title: string; body: string };
  submitLabel: string;
  busy: boolean;
  notice?: ReactNode;
  onSubmit: (title: string, body: string) => void;
  onClose: () => void;
}) {
  const [entryTitle, setEntryTitle] = useState(initial.title);
  const [body, setBody] = useState(initial.body);
  const blank = entryTitle.trim() === '' || body.trim() === '';
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && !blank) onSubmit(entryTitle.trim(), body.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          {notice}
          <div className="grid gap-2">
            <Label htmlFor="entry-title">Title</Label>
            <Input id="entry-title" value={entryTitle} onChange={(e) => setEntryTitle(e.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="entry-body">Body</Label>
            <Textarea
              id="entry-body"
              rows={6}
              placeholder="Name the hosts, ports, signatures or CIDRs this covers, and what to do"
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || blank}>
              {busy ? 'Saving…' : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
