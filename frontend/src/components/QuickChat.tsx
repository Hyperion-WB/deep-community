import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, Maximize2, MessageCircle, Minus, X } from 'lucide-react';
import { motion } from 'framer-motion';
import { useMotionProfile } from '../utils/motion';

type Mode = 'launch' | 'panel' | 'ball' | 'hidden';
const preference = (id: string) => 'wb:quick-chat:hidden:' + id;

function initialMode(id: string): Mode {
  try { if (localStorage.getItem(preference(id)) === '1') return 'hidden'; } catch { /* optional */ }
  return 'launch';
}

export function useQuickChat(owner: string | null, full: boolean) {
  const [desktop, setDesktop] = useState(false);
  const [state, setState] = useState<{ id: string; mode: Mode }>();
  useEffect(() => {
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return;
    const query = matchMedia('(min-width: 1024px) and (hover: hover) and (pointer: fine)');
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const available = Boolean(owner && desktop && !full);
  const mode = owner && state?.id === owner ? state.mode : owner ? initialMode(owner) : 'launch';
  useLayoutEffect(() => {
    if (!owner) setState(undefined);
    else if (!available && mode === 'panel') setState({ id: owner, mode: 'ball' });
  }, [owner, available, mode]);

  const change = (next: Mode) => {
    if (!owner) return;
    try {
      if (next === 'hidden') localStorage.setItem(preference(owner), '1');
      if (next === 'panel') localStorage.removeItem(preference(owner));
    } catch { /* session only */ }
    if (next === 'panel' && mode === 'panel') {
      document.getElementById('quick-chat-panel')?.focus({ preventScroll: true });
    }
    setState({ id: owner, mode: next });
    if (next !== 'panel') requestAnimationFrame(() =>
      document.getElementById(next === 'hidden' ? 'quick-chat-menu' : 'quick-chat-launch')?.focus({ preventScroll: true }));
  };
  return { available, showMenu: Boolean(owner && desktop), mode, open: available && mode === 'panel', change };
}

export function QuickChatMenu({ open }: { open?: () => void }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const canOpen = Boolean(open);
  useLayoutEffect(() => {
    // Navigation changes only the menu's action, never the arrow or its slot.
    if (ref.current) ref.current.open = false;
  }, [canOpen]);
  useEffect(() => {
    const dismiss = (event: Event) => {
      if (ref.current?.open && !ref.current.contains(event.target as Node)) ref.current.open = false;
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, []);
  return <details ref={ref} className="relative -ml-1" onKeyDown={event => {
    if (event.key === 'Escape' && event.currentTarget.open) {
      event.stopPropagation();
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }
  }}>
    <summary id="quick-chat-menu" aria-label="头像菜单" title="头像菜单" className="grid h-8 w-6 list-none cursor-pointer place-items-center rounded-full text-wb-text-muted hover:bg-wb-bg-subtle">
      <ChevronDown size={14} />
    </summary>
    <div className="wb-menu-panel wb-menu-below absolute right-0 top-full z-50 mt-2 rounded-xl border border-wb-border-subtle bg-wb-bg-surface p-1.5 shadow-lg">
      {open ? (
        <button type="button" className="flex min-h-9 items-center gap-2 whitespace-nowrap rounded-lg px-3 text-xs text-wb-text-primary hover:bg-wb-bg-subtle"
          onClick={() => { if (ref.current) ref.current.open = false; open(); }}>
          <MessageCircle size={15} aria-hidden="true" />打开聊天小窗
        </button>
      ) : (
        <span className="flex min-h-9 items-center gap-2 whitespace-nowrap rounded-lg px-3 text-xs text-wb-text-muted">
          <MessageCircle size={15} aria-hidden="true" />已在聊天页
        </span>
      )}
    </div>
  </details>;
}

export function QuickChatLauncher({ ball, unread, open }: { ball: boolean; unread: number; open: () => void }) {
  const label = ball ? '恢复聊天小窗' : '聊一下';
  return <button id="quick-chat-launch" type="button" onClick={open}
    aria-label={label + (unread > 0 ? '，未读 ' + unread + ' 条' : '')} aria-haspopup="dialog" title={label}
    className={'wb-pressable fixed bottom-8 right-8 z-40 flex h-12 items-center justify-center gap-2 rounded-full bg-wb-brand text-sm font-semibold text-white shadow-lg ' + (ball ? 'w-12' : 'px-5')}>
    <MessageCircle size={21} />{!ball && label}
    {unread > 0 && <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-wb-danger px-1 text-2xs leading-5 ring-2 ring-wb-bg-surface">{unread > 99 ? '99+' : unread}</span>}
  </button>;
}

export type QuickChatControls = {
  socket: WebSocket | null;
  minimize: () => void;
  close: () => void;
  maximize: () => void;
};

export function QuickChatPanel({ controls, title, back, avatar, kind, children }: {
  controls: QuickChatControls; title: string; back?: () => void; children: React.ReactNode;
  avatar?: React.ReactNode; kind?: '私聊' | '群聊';
}) {
  const profile = useMotionProfile();
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { panel.current?.focus({ preventScroll: true }); }, [title]);
  const button = 'wb-pressable grid size-8 shrink-0 place-items-center rounded-full text-wb-text-secondary hover:bg-wb-bg-subtle';
  return <motion.div id="quick-chat-panel" ref={panel} tabIndex={-1} role="dialog" aria-label="聊天小窗" aria-modal={false}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
        event.stopPropagation();
        controls.minimize();
      }
    }}
    {...profile.popover(true)}
    className="fixed bottom-6 right-6 z-40 flex h-[min(35rem,calc(100dvh-6rem))] w-[23rem] origin-bottom-right flex-col overflow-hidden rounded-3xl border border-wb-border-subtle bg-wb-bg-surface text-sm text-wb-text-primary shadow-2xl outline-none">
    <header className="flex shrink-0 items-center gap-1 border-b border-wb-border-subtle px-3 py-2">
      {back ? <button type="button" className={button} aria-label="返回最近会话" onClick={back}><ArrowLeft size={17} /></button>
        : <MessageCircle size={18} className="mx-1 text-wb-brand" />}
      {avatar && <span aria-hidden="true" className="mr-1 shrink-0">{avatar}</span>}
      <div className="min-w-0 flex-1">
        <h2 className="truncate font-semibold leading-5" title={title}>{title}</h2>
        {kind && <span className="block text-2xs font-medium leading-4 text-wb-text-muted">{kind}</span>}
      </div>
      <button type="button" className={button} onClick={controls.minimize} aria-label="最小化聊天小窗" title="最小化 (Esc)"><Minus size={16} /></button>
      <button type="button" className={button} onClick={controls.maximize} aria-label="打开完整聊天" title="打开完整聊天"><Maximize2 size={15} /></button>
      <button type="button" className={button} onClick={controls.close} aria-label="关闭聊天小窗" title="关闭，可从头像菜单重新打开"><X size={16} /></button>
    </header>
    {children}
  </motion.div>;
}
