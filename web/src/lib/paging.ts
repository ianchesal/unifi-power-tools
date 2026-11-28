export const PAGE_SIZE = 20;

// A reopen or a narrower filter can leave the current page past the end:
// step back to the last page that has rows.
export function clampPage(page: number, total: number): number {
  return Math.min(page, Math.max(0, Math.ceil(total / PAGE_SIZE) - 1));
}
