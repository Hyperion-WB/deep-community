export const novelBatchLimit = 16;
export const sourceLimit = 360_000;

export type Manuscript = { title: string; body: string };
export type QueuedManuscript = Manuscript & { id: string; attempted?: boolean; saved?: boolean };
export type NovelBatch = { raw: string; rows: QueuedManuscript[]; needsPreview?: boolean };
export type NovelBatchTarget = { kind: 'short' } | { kind: 'chapter'; bookId: string; bookTitle: string };
const chapterLine = /^(?:#{1,6}\s+)?第\s*([0-9０-９零〇一二两兩三四五六七八九十百千万萬壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]+)\s*[章节節回话話](?=\s|[：:、.．—-]|$|[\u4e00-\u9fff])[^]{0,148}$/u;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function headingLabel(line: string) {
  return line.trim().replace(/^#{1,6}\s+/, '');
}

function fenceAt(line: string, open: string) {
  const candidate = line.match(/^\s{0,3}(\x60{3,}|~{3,})(.*)$/);
  if (!candidate) return open;
  if (!open) return candidate[1];
  return candidate[1][0] === open[0] && candidate[1].length >= open.length && !candidate[2].trim() ? '' : open;
}

export function splitNovelPaste(raw: string): { rows: Manuscript[]; notice?: string } {
  if (!raw.trim()) return { rows: [], notice: '请先粘贴正文。' };
  if (raw.length > sourceLimit) return { rows: [], notice: '这批稿件过长，请分几次粘贴。' };
  const lines = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  let fence = '';
  const splitters: number[] = [];
  const headings: number[] = [];
  lines.forEach((line, at) => {
    const insideFence = !!fence;
    fence = fenceAt(line, fence);
    if (insideFence || fence) return;
    if (line.trim() === '===') splitters.push(at);
    if (chapterLine.test(line.trim())) headings.push(at);
  });
  if (Math.max(splitters.length + 1, headings.length) > novelBatchLimit) {
    return { rows: [], notice: '每批最多 16 篇，请把这段稿件分成几批。' };
  }
  if (splitters.length) {
    const start = [-1, ...splitters];
    const end = [...splitters, lines.length];
    const parts = start.map((n, i) => lines.slice(n + 1, end[i]).join('\n').trim()).filter(Boolean);
    return { rows: parts.map(part => {
      const [head, ...rest] = part.split('\n');
      // A short first line only becomes a title when explicitly marked, or separated
      // from the body by a blank line. Ambiguous prose is never dropped.
      if ((/^#{1,6}\s+/.test(head) || chapterLine.test(head.trim()) ||
          (head.length <= 80 && rest.length > 1 && !rest[0].trim())) && rest.some(line => line.trim())) {
        return { title: headingLabel(head), body: rest.join('\n').trim() };
      }
      return { title: '', body: part };
    }) };
  }
  if (!headings.length) return { rows: [{ title: '', body: lines.join('\n').trim() }],
    notice: '没找到明确的章标题，先作为一篇。多篇短篇可用单独一行 === 分隔。' };
  const preceding = lines.slice(0, headings[0]).join('\n').trim();
  return { rows: headings.map((n, i) => ({
    title: headingLabel(lines[n]),
    body: [i === 0 ? preceding : '', lines.slice(n + 1, headings[i + 1] ?? lines.length).join('\n').trim()].filter(Boolean).join('\n\n'),
  })), notice: preceding ? '首个章标题之前的文字已保留在第一篇正文，请确认。' : undefined };
}

export const novelBatchKey = (owner: string, target: NovelBatchTarget) =>
  'wb:novel-import:v1:' + encodeURIComponent(owner) + ':' + (target.kind === 'short' ? 'short' : encodeURIComponent(target.bookId));

export function readNovelBatch(raw: string | null): NovelBatch {
  try {
    const parsed = JSON.parse(raw || '{}') as Partial<NovelBatch>;
    const rawText = typeof parsed.raw === 'string' && parsed.raw.length <= sourceLimit ? parsed.raw : '';
    const seen = new Set<string>();
    const rows = Array.isArray(parsed.rows) && parsed.rows.length <= novelBatchLimit ? parsed.rows.filter(row => {
      if (!row || typeof row.id !== 'string' || !uuid.test(row.id) || seen.has(row.id) ||
          typeof row.title !== 'string' || typeof row.body !== 'string' || row.body.length > sourceLimit) return false;
      seen.add(row.id);
      return true;
    }) : [];
    return { raw: rawText, rows, needsPreview: parsed.needsPreview === true };
  } catch { return { raw: '', rows: [] }; }
}

export function manuscriptError(row: Manuscript) {
  if (!row.title.trim()) return '请补标题';
  if (Array.from(row.title.trim()).length > 100) return '标题最多 100 字';
  if (!row.body.trim()) return '正文不能为空';
  if (row.body.length > 200_000 && Array.from(row.body).length > 200_000) return '正文超过单篇 20 万字上限';
  return '';
}

export function batchDraftPayload(row: QueuedManuscript, categoryId: number, target: NovelBatchTarget) {
  return {
    title: row.title.trim(), content_md: row.body, content_type: 'markdown', post_type: 'post', category_id: categoryId,
    book: { kind: target.kind, ...(target.kind === 'chapter' ? { book_id: target.bookId } : {}), request_id: row.id },
  };
}

export async function saveNovelBatch(
  starting: NovelBatch,
  checkpoint: (state: NovelBatch) => void,
  write: (row: QueuedManuscript) => Promise<string>,
  sameAccount: () => boolean,
) {
  if (starting.needsPreview || starting.rows.some(row => !row.saved && manuscriptError(row))) {
    throw new Error('先修正预览里的标题或正文。');
  }
  let state = starting;
  const update = (id: string, patch: Partial<QueuedManuscript>) => {
    state = {...state, rows: state.rows.map(row => row.id === id ? {...row, ...patch} : row)};
    checkpoint(state);
  };
  for (const row of starting.rows) {
    if (row.saved) continue;
    if (!sameAccount()) throw new Error('登录状态已变化，已暂停；重新登录原账号后可继续。');
    if (manuscriptError(row)) throw new Error('先修正预览里的标题或正文。');
    update(row.id, { attempted: true });
    const draftId = await write(row);
    // Older or mismatched servers cannot guarantee an idempotent retry.
    if (draftId !== row.id) throw new Error('服务端未确认草稿编号，请先在草稿箱核对，不要重复新建。');
    update(row.id, { saved: true });
  }
  return state;
}
