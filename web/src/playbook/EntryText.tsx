export function EntryText({ title, body }: { title: string; body: string }) {
  return (
    <div className="grid gap-1">
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">{body}</p>
    </div>
  );
}
