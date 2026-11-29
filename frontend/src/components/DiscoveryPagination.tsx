import { useId, useState } from 'react';

interface Props {
  page: number;
  totalPages: number;
  totalPosts: number;
  busy: boolean;
  onPageChange: (page: number) => void;
}

function visiblePages(page: number, total: number): (number | 'start-gap' | 'end-gap')[] {
  if (total <= 5) return Array.from({ length: total }, (_, i) => i + 1);
  if (page <= 3) return [1, 2, 3, 4, 'end-gap', total];
  if (page >= total - 2) return [1, 'start-gap', total - 3, total - 2, total - 1, total];
  return [1, 'start-gap', page - 1, page, page + 1, 'end-gap', total];
}

const buttonClass = 'wb-pressable min-h-8 rounded-capsule border border-wb-border-subtle bg-wb-bg-surface px-2.5 text-wb-text-secondary hover:border-wb-border-strong hover:text-wb-text-primary disabled:opacity-45';

export function DiscoveryPagination({ page, totalPages, totalPosts, busy, onPageChange }: Props) {
  const [input, setInput] = useState('');
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();
  const go = (target: number) => {
    if (busy || target < 1 || target > totalPages) return;
    setInput('');
    setInvalid(false);
    if (target !== page) onPageChange(target);
  };

  return (
    <nav aria-label="发现分页" aria-busy={busy} className="flex flex-col items-center gap-3 border-t border-wb-border-subtle/60 py-4 text-xs">
      <p aria-live="polite" className="text-wb-text-muted">第 {page} / {totalPages} 页 · 共 {totalPosts} 篇</p>
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <button type="button" className={buttonClass} disabled={busy || page <= 1} onClick={() => go(page - 1)}>上一页</button>
        {visiblePages(page, totalPages).map((item) => typeof item === 'number' ? (
          <button key={item} type="button" aria-label={`第 ${item} 页`} aria-current={item === page ? 'page' : undefined} disabled={busy}
            className={`${buttonClass} font-mono aria-[current=page]:border-wb-text-primary aria-[current=page]:bg-wb-text-primary aria-[current=page]:text-wb-bg-page`}
            onClick={() => go(item)}>{item}</button>
        ) : <span key={item} aria-hidden="true" className="text-wb-text-muted">…</span>)}
        <button type="button" className={buttonClass} disabled={busy || page >= totalPages} onClick={() => go(page + 1)}>下一页</button>
      </div>
      {totalPages > 1 && (
        <form className="flex flex-wrap items-center justify-center gap-2" onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          const value = input.trim();
          const target = Number(value);
          if (!/^\d+$/.test(value) || !Number.isSafeInteger(target) || target < 1 || target > totalPages) {
            setInvalid(true);
            return;
          }
          go(target);
        }}>
          <label className="flex items-center gap-1.5 text-wb-text-secondary">
            跳至第
            <input inputMode="numeric" value={input} placeholder={String(page)} disabled={busy}
              aria-label="跳转页码" aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined}
              onChange={(event) => { setInput(event.target.value); setInvalid(false); }}
              className="h-8 w-16 rounded-capsule border border-wb-border-subtle bg-wb-bg-surface px-2 text-center font-mono text-wb-text-primary" />
            页
          </label>
          <button type="submit" className={buttonClass} disabled={busy}>跳转</button>
          {invalid && <span id={errorId} role="alert" className="basis-full text-center text-wb-text-secondary">请输入 1 至 {totalPages} 之间的整数页码。</span>}
        </form>
      )}
    </nav>
  );
}
