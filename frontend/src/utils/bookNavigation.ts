// Mark only history entries created by a shelf action; never call back() from
// an unmarked deep link, which could send the reader out of the community.
export type ShelfSource = 'home' | 'books';
export const shelfSource = (state: unknown): ShelfSource | undefined => {
  if (!state || typeof state !== 'object') return undefined;
  const source = (state as { wbShelfSource?: unknown }).wbShelfSource;
  return source === 'home' || source === 'books' ? source : undefined;
};
export function shelfReturnLabel(source?: ShelfSource) {
  return source === 'books' ? '返回书架' : '返回首页';
}
