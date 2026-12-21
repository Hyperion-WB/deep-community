import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AtSign, Reply, RotateCcw } from 'lucide-react';

type Props = {
  mine: boolean; sender: string; children: ReactNode; media?: boolean;
  reply?: () => void; mention?: () => void; recall?: () => void;
  recallUntil: number; recalling: boolean;
  holdTimeline: () => () => void;
};

// A portal inside this dialog escapes the clipped/virtualized message list without
// moving any rows. A recycled or recalled message unmounts its own menu.
export function QuickMessage({ mine, sender, children, media, reply, mention, recall, recallUntil, recalling, holdTimeline }: Props) {
  const trigger = useRef<HTMLDivElement>(null);
  const mediaActions = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const canRecall = recall && Date.now() < recallUntil;
  const actionable = Boolean(reply || mention || canRecall);
  const open = Boolean(host && actionable);
  useLayoutEffect(() => {
    if (open) return holdTimeline();
  }, [open, holdTimeline]);
  function close() {
    setHost(null);
    (mediaActions.current ?? trigger.current)?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    const anchor = trigger.current, node = menu.current;
    if (!host || !anchor || !node || !open) return;
    const panel = host.getBoundingClientRect();
    const rect = anchor.getBoundingClientRect();
    const x = (mine ? rect.right - panel.left - node.offsetWidth : rect.left - panel.left);
    const top = rect.top - panel.top - node.offsetHeight - 5;
    const y = top > 6 ? top : rect.bottom - panel.top + 5;
    node.style.left = Math.max(4, Math.min(x, host.clientWidth - node.offsetWidth - 6)) + 'px';
    node.style.top = Math.max(4, Math.min(y, host.clientHeight - node.offsetHeight - 6)) + 'px';
    node.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true });
    const dismiss = () => setHost(null);
    const outside = (event: Event) => {
      if (event.target instanceof Node && !anchor.contains(event.target) && !node.contains(event.target)) dismiss();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    host.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    // Only an open, owner-limited menu needs a timer. Server validation still applies.
    const timer = canRecall && Number.isFinite(recallUntil)
      ? window.setTimeout(close, Math.max(0, recallUntil - Date.now())) : undefined;
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      host.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
      window.clearTimeout(timer);
    };
  }, [host, open, mine, canRecall, recallUntil]);

  const toggle = () => setHost(host ? null : trigger.current?.closest<HTMLElement>('#quick-chat-panel') ?? null);
  const item = 'wb-pressable flex min-h-9 items-center gap-1 rounded-lg px-2.5 hover:bg-wb-bg-subtle focus-visible:bg-wb-bg-subtle';
  return <>
    <div ref={trigger} role={actionable && !media ? 'button' : undefined} tabIndex={actionable && !media ? 0 : undefined}
      aria-haspopup={actionable && !media ? 'menu' : undefined} aria-expanded={actionable && !media ? open : undefined}
      aria-controls={open && !media ? id : undefined} title={actionable ? '点击打开消息操作' : undefined}
      className={'relative max-w-full select-text whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm leading-relaxed [overflow-wrap:anywhere] ' +
        (mine ? 'rounded-br-md bg-wb-brand text-white' : 'rounded-bl-md bg-wb-bg-subtle text-wb-text-primary') +
        (actionable ? ' cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wb-brand' : '')}
      onClick={event => {
        if (!actionable) return;
        const selection = window.getSelection();
        if (event.detail > 1 || (selection && !selection.isCollapsed && selection.containsNode(event.currentTarget, true))) {
          setHost(null);
          return;
        }
        toggle();
      }}
      onKeyDown={event => {
        if (!actionable || event.target !== event.currentTarget || event.repeat || !['Enter', ' ', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        toggle();
      }}>
      {media && actionable && <button ref={mediaActions} type="button" aria-label={'消息操作：' + sender}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
        className="sr-only focus:not-sr-only focus:absolute focus:right-1 focus:top-1 focus:z-10 focus:rounded-lg focus:bg-wb-bg-surface focus:px-2 focus:py-1 focus:text-wb-text-primary"
        onClick={event => { event.stopPropagation(); toggle(); }}>消息操作</button>}
      {children}
    </div>
    {open && host && createPortal(<div ref={menu} id={id} role="menu" aria-label="消息操作" aria-orientation="horizontal"
      className="absolute z-20 flex gap-0.5 rounded-xl border border-wb-border-subtle bg-wb-bg-surface p-1 text-xs text-wb-text-primary shadow-lg"
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          close();
        } else if (event.key === 'Tab') {
          close();
        } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
          const index = items.indexOf(document.activeElement as HTMLButtonElement);
          const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + step + items.length) % items.length;
          items[next]?.focus({ preventScroll: true });
        }
      }}>
      {reply && <button type="button" role="menuitem" tabIndex={-1} className={item} aria-label={'回复 ' + sender}
        onClick={() => { close(); reply(); }}><Reply size={14} />回复</button>}
      {mention && <button type="button" role="menuitem" tabIndex={-1} className={item} aria-label={'提及 ' + sender}
        onClick={() => { close(); mention(); }}><AtSign size={14} />提及</button>}
      {canRecall && <button type="button" role="menuitem" tabIndex={-1} className={item + ' text-wb-danger'} disabled={recalling}
        onClick={() => { close(); if (Date.now() < recallUntil) recall(); }}><RotateCcw size={14} />撤回</button>}
    </div>, host)}
  </>;
}
