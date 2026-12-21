export function PageStepper({ name, page, more, busy, onPage, keepFocus = false, blocked = false }: {
  keepFocus?: boolean; blocked?: boolean; name: string; page: number; more: boolean; busy: boolean; onPage: (page: number) => void;
}) {
  if (page === 1 && !more) return null;
  const style = 'wb-pressable min-h-10 rounded-full border border-wb-border-subtle bg-wb-bg-surface px-3 text-wb-text-primary hover:border-wb-border-strong aria-disabled:opacity-40';
  const previous = !blocked && !busy && page > 1;
  const next = !blocked && !busy && more;
  return (
    <nav aria-label={name + '分页'} className="flex flex-wrap items-center justify-center gap-2 py-1 text-xs font-medium">
      <button className={style} type="button" disabled={!keepFocus && !previous} aria-disabled={!previous} onClick={() => { if (previous) onPage(page - 1); }}>上一页</button>
      <span aria-live="polite" className="tabular-nums text-wb-text-muted">{busy ? '加载中…' : (name === '明细' || name === '通知' ? name + ' · ' : '') + '第 ' + page + ' 页'}</span>
      <button className={style} type="button" disabled={!keepFocus && !next} aria-disabled={!next} onClick={() => { if (next) onPage(page + 1); }}>下一页</button>
    </nav>
  );
}
