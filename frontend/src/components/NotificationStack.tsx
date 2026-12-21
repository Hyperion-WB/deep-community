import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'framer-motion';
import { ChevronDown, Trash2 } from 'lucide-react';
import { apiClient } from '../api/client';
import type { NotificationItem } from '../types';
import { formatChatTime } from '../utils/format';
import { useMotionProfile } from '../utils/motion';
import { PageStepper } from './PageStepper';


function DetailPlaceholder({ index }: { index: number }) {
  return <div aria-hidden="true" data-detail-placeholder className="flex min-h-11 flex-1 items-center gap-3">
    <div className="min-w-0 flex-1 space-y-2">
      <div className="h-2 w-1/4 rounded-full bg-wb-border-subtle" />
      <div className="h-2.5 rounded-full bg-wb-border-strong/60" style={{ width: ['88%', '74%', '81%'][index % 3] }} />
    </div>
    <div className="mr-1.5 size-3 rounded bg-wb-border-subtle" />
  </div>;
}

function DetailContent({ children }: { children: React.ReactNode }) {
  const active = useIsPresent();
  return <div inert={!active} aria-hidden={!active || undefined} className="grid min-w-0 gap-1.5 py-1">{children}</div>;
}

type Props = {
  item: NotificationItem; open: boolean; siblingOpen: boolean; toggle: (trigger: HTMLButtonElement) => void;
  visit: (event: NotificationItem) => void; remove: (id: string) => void; busy: boolean;
};

export function NotificationStack({ item, open, siblingOpen, toggle, visit, remove, busy }: Props) {
  const profile = useMotionProfile();
  const [page, setPage] = useState(1);
  const [chunk, setChunk] = useState<{items: NotificationItem[]; has_more: boolean; page: number}>();
  const rows = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [revision, retry] = useState(0);
  const trail = useRef<string[]>([]);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) {
      trail.current = [];
      setChunk(undefined);
      setFailed(false);
      return;
    }
    const task = new AbortController();
    setFailed(false);
    apiClient.get('/users/me/notifications/' + item.id + '/details', {
      signal: task.signal, params: { size: 6, before_id: trail.current[page - 2] },
    }).then(({ data }) => {
      if (task.signal.aborted) return;
      trail.current.length = page - 1;
      if (data.items.length) trail.current.push(data.items[data.items.length - 1].id);
      if (rows.current) rows.current.scrollTop = 0;
      setChunk({ ...data, page });
    }).catch(() => { if (!task.signal.aborted) setFailed(true); });
    return () => task.abort();
  }, [open, item.id, item.group_total, item.group_unread_count, page, revision]);
  const target = 'notice-' + item.id;
  const count = item.group_total || 1;
  const unread = item.group_unread_count ?? (item.is_read ? 0 : count);
  const pending = chunk?.page !== page;
  // Keep the same shell for each slot; a fast response replaces the skeleton
  // immediately without restarting the reveal or waiting for a minimum delay.
  const slots = chunk?.items ?? (open ? Array.from<undefined>({ length: Math.min(count, 6) }) : []);
  const step = profile.lively ? 0.024 : 0.016;
  const hasPager = count > 6 || !!chunk?.has_more || page > 1;
  // 给明细和分页预留固定空间；慢响应、换页、重试均不改变相邻通知的位置。
  const height = 'min(44dvh, ' + Math.min(count * 4, 24) + 'rem)';
  return <div className="wb-inbox-stack relative" onClick={event => event.stopPropagation()}>
    <button type="button" ref={trigger} aria-expanded={open} aria-controls={target}
      aria-label={(open ? '收起' : '展开') + count + ' 条通知明细'}
      onClick={() => { if (!open) setPage(1); if (trigger.current) toggle(trigger.current); }}
      className="inline-flex min-h-11 items-center gap-1.5 rounded-full sm:min-h-9 px-2 text-xs font-semibold text-wb-brand hover:bg-wb-brand/10">
      <span className="tabular-nums">{count} 条记录{unread > 0 && ' · ' + unread + ' 未读'}</span>
      <span className="text-wb-text-muted">{open ? '收起' : '展开'}</span>
      <ChevronDown aria-hidden className="size-4" />
    </button>
    {!siblingOpen && <AnimatePresence mode="popLayout">
      {open && <motion.div key="details" id={target} role="region" aria-label="通知明细"
        initial={false}
        exit={{ opacity: 0, transition: profile.reduced ? profile.tween(0, 0) : { duration: .18, ease: 'easeIn' } }}
        className="origin-top overflow-hidden">
        <DetailContent>
          <div className="relative min-w-0" style={{ height }} aria-busy={pending && !failed}>
            <div ref={rows} inert={pending}
              className="grid h-full content-start gap-1.5 overflow-y-auto px-1 py-1 thin-scrollbar [scrollbar-gutter:stable]">
              {chunk && !chunk.items.length && <p role="status">这页已无记录</p>}
              {slots.map((row, index) => <motion.div key={index} data-detail-slot
                initial={profile.reduced || chunk ? false : { opacity: index === 0 ? .65 : .32, y: -9 }}
                animate={{ opacity: 1, y: 0 }}
                transition={profile.reduced ? profile.tween(0, 0) : {
                  duration: profile.lively ? .245 : .21, delay: index * step, ease: [.22, .8, .24, 1],
                }}
                exit={profile.reduced ? undefined : { opacity: 0, y: -6, transition: {
                  duration: .13, delay: (slots.length - index - 1) * .009, ease: [.4, 0, .7, .45],
                } }}
                className="min-w-0 rounded-xl border border-wb-border-subtle bg-wb-bg-surface px-2 py-1">
                {row ? <div key={row.id} className="wb-inbox-ready flex min-h-11 items-start gap-1">
                  <button type="button" className="min-h-10 min-w-0 flex-1 py-1 text-left text-xs leading-relaxed [overflow-wrap:anywhere]" onClick={() => visit(row)}>
                    <span className="flex items-center gap-1.5 text-2xs text-wb-text-muted">
                      {!row.is_read && <span aria-label="未读" className="inline-block size-1.5 shrink-0 rounded-full bg-wb-brand" />}
                      <span>{formatChatTime(row.created_at)}</span>
                      {item.action_type === 'comment' && <span className="truncate">{row.sender_nickname || row.sender_username}</span>}
                    </span>
                    {row.brief}
                  </button>
                  <button aria-label="删除这一条明细" type="button" className="wb-icon-action rounded-xl text-wb-text-muted hover:text-wb-danger"
                    disabled={busy} onClick={() => { trigger.current?.focus({ preventScroll: true }); remove(row.id); }}><Trash2 className="size-3.5" /></button>
                </div> : <DetailPlaceholder index={index} />}
              </motion.div>)}
            </div>
            {pending && (failed ? <div className="absolute inset-0 grid place-items-center bg-wb-bg-surface/60">
              <button type="button" className="rounded-xl border border-wb-border-subtle bg-wb-bg-surface p-3 text-xs text-wb-brand shadow-sm" onClick={() => {
                trigger.current?.focus({ preventScroll: true });
                setFailed(false);
                retry(n => n + 1);
              }}>明细加载失败，重试第 {page} 页</button>
            </div> : !chunk && <span role="status" className="sr-only">正在读取明细…</span>)}
          </div>
          {hasPager && <PageStepper name="明细" page={chunk?.page ?? page} more={chunk?.has_more ?? true}
            busy={(pending && !failed) || busy} blocked={failed} keepFocus onPage={setPage} />}
        </DetailContent>
      </motion.div>}
    </AnimatePresence>}
  </div>;
}
