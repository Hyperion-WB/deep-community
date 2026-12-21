export type NovelAnchor = { index: number; fraction: number };
export type ParagraphBookmark = NovelAnchor & {
  id: string;
  chapterId: string;
  chapterTitle: string;
  fingerprint: string;
  preview: string;
};

export function novelParagraphs(root: ParentNode) {
  const body = root.querySelector('.wb-article-prose');
  if (!body) return [];
  const plain = body.querySelectorAll('[data-plain-line]');
  return Array.from(plain.length ? plain : body.children);
}

export function captureNovelAnchor(root: HTMLElement | null): NovelAnchor | null {
  const nodes = novelParagraphs(root ?? document);
  if (!nodes.length) return null;
  const line = (root?.getBoundingClientRect().top ?? 0) + 12;
  if (nodes[0].getBoundingClientRect().top > line) return null;
  let lo = 0, hi = nodes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (nodes[mid].getBoundingClientRect().bottom <= line) lo = mid + 1;
    else hi = mid;
  }
  const rect = nodes[lo].getBoundingClientRect();
  return { index: lo, fraction: rect.height ? Math.max(0, Math.min(1, (line - rect.top) / rect.height)) : 0 };
}

export function restoreNovelAnchor(root: HTMLElement | null, anchor: NovelAnchor) {
  const nodes = novelParagraphs(root ?? document);
  const node = nodes[Math.max(0, Math.min(nodes.length - 1, anchor.index))];
  if (!node) return;
  const rect = node.getBoundingClientRect();
  const line = (root?.getBoundingClientRect().top ?? 0) + 12;
  (root ?? window).scrollBy({ top: rect.top - line + rect.height * anchor.fraction, behavior: 'instant' });
}

const normalized = (text: string | null) => (text || '').replace(/\s+/g, ' ').trim();

function fingerprint(value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function captureParagraphBookmark(root: HTMLElement, chapterId: string, chapterTitle: string): ParagraphBookmark | null {
  const nodes = novelParagraphs(root);
  if (!nodes.length) return null;
  const selection = getSelection();
  const selected = selection && !selection.isCollapsed && selection.anchorNode && root.contains(selection.anchorNode)
    ? nodes.findIndex(node => node.contains(selection.anchorNode)) : -1;
  const reading = captureNovelAnchor(root);
  let index = selected >= 0 ? selected : (reading?.index ?? 0);
  let text = normalized(nodes[index]?.textContent ?? '');
  if (!text) {
    const next = nodes.findIndex((node, n) => n >= index && normalized(node.textContent));
    const previous = nodes.findLastIndex((node, n) => n < index && normalized(node.textContent));
    index = next >= 0 ? next : previous;
    if (index < 0) return null;
    text = normalized(nodes[index].textContent);
  }
  return {
    id: crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2),
    chapterId, chapterTitle, index,
    fraction: index === reading?.index && selected < 0 ? reading.fraction : 0,
    fingerprint: fingerprint(text),
    preview: text.slice(0, 96),
  };
}

export function locateParagraphBookmark(root: HTMLElement, mark: NovelAnchor & { fingerprint: string }) {
  const nodes = novelParagraphs(root);
  if (!nodes.length) return null;
  const origin = Math.min(nodes.length - 1, mark.index);
  const exact = (at: number) => nodes[at] && fingerprint(normalized(nodes[at].textContent)) === mark.fingerprint;
  for (let distance = 0; distance < nodes.length; distance++) {
    const found = [origin - distance, ...(distance ? [origin + distance] : [])].find(exact);
    if (found !== undefined) return { exact: true, index: found, fraction: mark.fraction };
  }
  return { exact: false, index: origin, fraction: 0 };
}

export function captureNovelCheckpoint(root: HTMLElement) {
  const anchor = captureNovelAnchor(root);
  if (!anchor) return null;
  const node = novelParagraphs(root)[anchor.index];
  const text = normalized(node?.textContent ?? '');
  return text ? { ...anchor, fingerprint: fingerprint(text) } : null;
}

export const maxParagraphBookmarks = 100;
export const paragraphBookmarkKey = (owner: string, bookId: string) =>
  'wb:paragraph-bookmarks:v1:' + encodeURIComponent(owner) + ':' + encodeURIComponent(bookId);

export function readParagraphBookmarks(key: string): ParagraphBookmark[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is ParagraphBookmark => item && typeof item.id === 'string' &&
      typeof item.chapterId === 'string' && typeof item.chapterTitle === 'string' && typeof item.preview === 'string' &&
      typeof item.fingerprint === 'string' && Number.isInteger(item.index) && item.index >= 0 &&
      Number.isFinite(item.fraction) && item.fraction >= 0 && item.fraction <= 1).slice(0, maxParagraphBookmarks);
  } catch { return []; }
}

export function writeParagraphBookmarks(key: string, marks: ParagraphBookmark[]) {
  try {
    localStorage.setItem(key, JSON.stringify(marks));
    return true;
  } catch { return false; }
}

const searchLimit = 2000;
export type ChapterHit = { node: Element; range: Range; line: number };
export function findChapterHits(root: ParentNode, query: string): { hits: ChapterHit[]; capped: boolean } {
  const hits: ChapterHit[] = [];
  const queryText = query.trim().slice(0, 120);
  if (!queryText) return { hits, capped: false };
  // Escaping keeps wildcards and punctuation literal and retains the original UTF-16 offsets for Range.
  const escaped = queryText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(escaped, 'giu');
  const blocks = novelParagraphs(root);
  for (const [line, node] of blocks.entries()) {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const slices: { text: Text; offset: number }[] = [];
    let offset = 0;
    let next: Node | null;
    while ((next = walker.nextNode())) {
      const text = next as Text;
      if (!text.length || text.parentElement?.closest('.wb-novel-image, [aria-hidden="true"]')) continue;
      slices.push({ text, offset });
      offset += text.length;
    }
    const lineText = slices.map(slice => slice.text.data).join('');
    let sliceIndex = 0;
    for (const match of lineText.matchAll(pattern)) {
      if (hits.length === searchLimit) return { hits, capped: true };
      const start = match.index ?? 0;
      const end = start + match[0].length;
      while (slices[sliceIndex].offset + slices[sliceIndex].text.length <= start) sliceIndex++;
      const from = slices[sliceIndex];
      let last = sliceIndex;
      while (slices[last].offset + slices[last].text.length < end) last++;
      const to = slices[last];
      const range = new Range();
      range.setStart(from.text, start - from.offset);
      range.setEnd(to.text, end - to.offset);
      hits.push({ node, range, line });
    }
  }
  return { hits, capped: false };
}

export function jumpToNovelRange(root: HTMLElement, hit: ChapterHit) {
  const viewport = root.getBoundingClientRect();
  const anchor = hit.range.getClientRects()[0] || hit.node.getBoundingClientRect();
  root.scrollBy({ top: anchor.top - viewport.top - Math.min(90, root.clientHeight / 5), behavior: 'instant' });
}
