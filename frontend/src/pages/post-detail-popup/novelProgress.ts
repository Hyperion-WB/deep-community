export type NovelCheckpoint = { index: number; fraction: number; fingerprint: string; chapterId: string; updatedAt: number };

const cap = 24;
const maxAge = 90 * 24 * 60 * 60 * 1000;
const unit = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
const range = (height: number, viewport: number) => Number.isFinite(height - viewport) ? Math.max(0, height - viewport) : 0;

export function novelProgress(top: number, height: number, viewport: number) {
  const limit = range(height, viewport);
  return limit ? Math.round(100 * unit(top / limit)) : 100;
}

export function novelScrollTarget(percent: number, height: number, viewport: number) {
  return Math.round(range(height, viewport) * unit(percent / 100));
}

export const checkpointKey = (owner: string, book: string) =>
  'wb:novel:checkpoint:v1:' + encodeURIComponent(owner) + ':' + encodeURIComponent(book);

export function parseCheckpoints(raw: string | null, now: number): NovelCheckpoint[] {
  try {
    const data: unknown = JSON.parse(raw || '[]');
    if (!Array.isArray(data)) return [];
    return data.filter((mark): mark is NovelCheckpoint => mark != null && typeof mark.chapterId === 'string' &&
      mark.chapterId.length > 0 && mark.chapterId.length <= 128 && typeof mark.fingerprint === 'string' &&
      /^[a-f0-9]{8}$/.test(mark.fingerprint) && Number.isInteger(mark.index) && mark.index >= 0 &&
      Number.isFinite(mark.fraction) && mark.fraction >= 0 && mark.fraction <= 1 &&
      Number.isFinite(mark.updatedAt) && mark.updatedAt <= now + 60000 && now - mark.updatedAt <= maxAge)
      .slice(0, cap);
  } catch { return []; }
}

export function recordCheckpoint(records: NovelCheckpoint[], mark: NovelCheckpoint) {
  return [mark, ...records.filter(entry => entry.chapterId !== mark.chapterId)].slice(0, cap);
}
