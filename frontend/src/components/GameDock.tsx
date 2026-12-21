import { AnimatePresence } from 'framer-motion';
import { PresenceLayer } from './PresenceLayer';
import { useOverlayEscape } from '../hooks/useDialogA11y';
import { useMotionProfile } from '../utils/motion';
import { GameClock, gameDeadline } from './GameClock';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Brush, ChevronRight, Feather, Gamepad2, Link2, Loader2, Search, Sparkles, X } from 'lucide-react';
import { apiClient } from '../api/client';

export type GameDockKind = 'draw' | 'chain' | 'feihua' | 'undercover';

interface ActiveGame {
  kind: GameDockKind;
  id: string;
  title: string;
  subtitle: string;
  deadline?: number;
}

interface Props {
  roomId: string;
  connected?: boolean;
  onOpenGame: (kind: GameDockKind, id?: string) => void;
}

const KIND_META: Record<GameDockKind, { icon: React.ReactNode; accent: string }> = {
  draw: { icon: <Brush className="h-4 w-4" />, accent: 'bg-rose-500/10 text-rose-500' },
  chain: { icon: <Link2 className="h-4 w-4" />, accent: 'bg-sky-500/10 text-sky-500' },
  feihua: { icon: <Feather className="h-4 w-4" />, accent: 'bg-violet-500/10 text-violet-500' },
  undercover: { icon: <Search className="h-4 w-4" />, accent: 'bg-indigo-500/10 text-indigo-500' },
};

export const GameDock: React.FC<Props> = props => <RoomGameDock key={props.roomId} {...props} />;

function RoomGameDock({ roomId, onOpenGame, connected }: Props) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [games, setGames] = useState<ActiveGame[]>([]);
  const refresh = useRef<(force?: boolean) => void>(() => {});
  const seenConnection = useRef(false);
  const liveView = useRef({open, games});
  useLayoutEffect(() => {liveView.current = {open, games};}, [open, games]);
  const [failed, setFailed] = useState(false);
  const [placement, setPlacement] = useState<{ bottom: number; right: number; maxHeight: number; transformOrigin: string }>();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const ballRef = useRef<HTMLButtonElement | null>(null);
  const motionProfile = useMotionProfile();
  useOverlayEscape(open, () => {
    setOpen(false);
    ballRef.current?.focus({ preventScroll: true });
  }, 121);

  // On entering a group the badge gets its own snapshot; WebSocket hints keep it
  // fresh even while closed. Retain the existing periodic safety net only while open.
  useEffect(() => {
    const controller = new AbortController();
    let refreshTimer: number | undefined;
    let inFlight = false;
    let queued = false;
    let lastStarted = -Infinity;
    let detailsDirty = false;

    const load = async () => {
      if (document.hidden || controller.signal.aborted) return;
      if (inFlight) {queued = true; return;}
      inFlight = true;
      lastStarted = performance.now();
      try {
        const { data } = await apiClient.get<{ games: {
          id: string; kind: GameDockKind; host?: string; players?: number; remaining?: number;
          phase?: string; mode?: string; joined?: boolean; prompt?: string;
        }[] }>(`/chat/groups/${roomId}/game-overview`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setGames(data.games.filter(game => Object.hasOwn(KIND_META, game.kind) && (game.remaining == null || game.remaining > 0)).map((game) => {
          const name = { draw: '你画我猜', chain: '成语接龙', feihua: '飞花令', undercover: '谁是卧底' }[game.kind];
          const phase = game.phase === 'lobby' ? '等待加入' : game.phase?.endsWith('speaking') ? '发言中' : '投票中';
          return {
            id: game.id, kind: game.kind,
            deadline: game.remaining != null ? gameDeadline(game.remaining) : undefined,
            title: game.host ? `${name} · ${game.host}` : game.prompt ? `${name} · ${game.prompt}` : name,
            subtitle: game.kind === 'undercover'
              ? `${game.mode === 'turns' ? '轮流发言' : '自由发言'} · ${game.players} 人 · ${phase}${game.joined ? ' · 已加入' : ''}`
              : game.kind === 'draw' ? `${game.players || 1} 人 · 剩余 ` : '剩余 ',
          };
        }));
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) {
          setLoading(false);
          if (queued) {queued = false; schedule();}
        }
      }
    };
    const schedule = (force = true) => {
      if (document.hidden || controller.signal.aborted) return;
      const since = performance.now() - lastStarted;
      if (!force && !detailsDirty && since < 15_000) return;
      if (inFlight) {queued = queued || force; return;}
      if (refreshTimer !== undefined) return;
      // Coalesce game event bursts without letting chat or canvas activity drive polling.
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        detailsDirty = false;
        void load();
      }, Math.max(120, 1200 - since));
    };
    const update = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.room_id !== roomId || detail.update_kind === 'canvas') return;
      const view = liveView.current;
      const wordGame = detail.type === 'chain_update' ? 'chain' : detail.type === 'feihua_update' ? 'feihua' : undefined;
      // A known game's ordinary turns affect its panel details, not the badge.
      if (!view.open && ((wordGame && detail.kind === 'update' && !detail.ended &&
        view.games.some(game => game.kind === wordGame)) ||
        (detail.type === 'draw_update' && detail.status === 'drawing' && detail.update_kind !== 'created' &&
          view.games.some(game => game.kind === 'draw' && game.id === detail.board_id)))) {
        detailsDirty = true;
        return;
      }
      schedule();
    };
    const onVisible = () => {if (!document.hidden) schedule();};
    refresh.current = schedule;
    void load();
    const events = ['geek:undercover-update', 'geek:draw-update', 'geek:group-game-update'];
    events.forEach(event => window.addEventListener(event, update));
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      controller.abort();
      refresh.current = () => {};
      window.clearTimeout(refreshTimer);
      events.forEach(event => window.removeEventListener(event, update));
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [roomId]);

  useEffect(() => {
    if (!connected) return;
    if (seenConnection.current) refresh.current();
    seenConnection.current = true;
  }, [connected]);

  useEffect(() => {
    if (!open) return;
    refresh.current(false);
    const timer = window.setInterval(() => refresh.current(false), 15_000);
    return () => window.clearInterval(timer);
  }, [open]);

  useEffect(() => {
    const next = Math.min(...games.map(game => game.deadline ?? Infinity));
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => {
      const now = Date.now();
      setGames(current => current.filter(game => game.deadline == null || game.deadline > now));
      refresh.current();
    }, Math.min(2_147_483_647, Math.max(0, next - Date.now() + 20)));
    return () => window.clearTimeout(timer);
  }, [games]);

  useEffect(() => {
    if (!open) return;
    const handleDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!wrapRef.current?.contains(target) && !ballRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', handleDown);
    return () => document.removeEventListener('pointerdown', handleDown);
  }, [open]);

  const launch = (kind: GameDockKind, id?: string) => {
    setOpen(false);
    onOpenGame(kind, id);
  };

  useLayoutEffect(() => {
    if (!open) { setPlacement(undefined); return; }
    const position = () => {
      const rect = ballRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(22 * parseFloat(getComputedStyle(document.documentElement).fontSize), window.innerWidth - 24);
      const right = Math.max(12, Math.min(window.innerWidth - width - 12, window.innerWidth - rect.right));
      const offset = Math.max(0, window.innerWidth - right - rect.left - rect.width / 2);
      setPlacement({
        bottom: window.innerHeight - rect.top + 8,
        right,
        transformOrigin: 'max(0px, calc(100% - ' + offset + 'px)) bottom',
        maxHeight: Math.max(0, rect.top - 16),
      });
    };
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position);
    window.visualViewport?.addEventListener('resize', position);
    const observer = new ResizeObserver(position);
    const chat = ballRef.current?.closest('main');
    const composer = ballRef.current?.closest('.wb-chat-rail')?.nextElementSibling;
    if (chat) observer.observe(chat);
    if (composer) observer.observe(composer);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position);
      window.visualViewport?.removeEventListener('resize', position);
      observer.disconnect();
    };
  }, [open]);

  return (
    <>
      <button
        ref={ballRef}
        type="button"
        aria-label={games.length ? `群内游戏，${games.length} 局活跃` : '群内游戏'}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="wb-chat-rail-button relative z-20 pointer-events-auto transition-transform active:scale-95"
      >
        {open ? <X className="h-5 w-5" /> : <Gamepad2 className="h-5 w-5" />}
        {games.length > 0 && (
          <span aria-hidden="true" className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white ring-2 ring-wb-bg-page">
            {games.length > 9 ? '9+' : games.length}
          </span>
        )}
      </button>

      {createPortal(
        <AnimatePresence>
        {open && placement && <PresenceLayer ref={wrapRef} style={placement} {...motionProfile.popover(true)}
          className="game-dock-morph fixed z-[121] w-[min(22rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain rounded-3xl border border-wb-border-strong bg-wb-bg-surface/96 shadow-[0_24px_70px_rgba(0,0,0,0.32)] backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-wb-border-subtle px-4 py-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm font-bold"><Gamepad2 className="h-4 w-4 text-wb-brand" />群内游戏</p>
              <p className="mt-0.5 text-2xs text-wb-text-muted">选择一局查看进度或参与</p>
            </div>
            <span className={`flex h-2 w-2 rounded-full ${games.length ? 'bg-emerald-500 shadow-[0_0_0_4px_rgba(16,185,129,0.12)]' : 'bg-wb-border-strong'}`} />
          </div>

          <div className="max-h-[min(24rem,calc(100dvh-13rem))] overflow-y-auto p-2.5">
            {loading && !games.length ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-wb-text-muted">
                <Loader2 className="h-4 w-4 animate-spin" />正在看看群里在玩什么…
              </div>
            ) : games.length ? (
              <div className="space-y-1.5">
                {games.map((game) => {
                  const meta = KIND_META[game.kind];
                  return (
                    <button key={`${game.kind}-${game.id}`} type="button" onClick={() => launch(game.kind, game.id)}
                      className="group flex w-full items-center gap-3 rounded-2xl border border-transparent px-2.5 py-2.5 text-left transition-colors hover:border-wb-border-subtle hover:bg-wb-bg-subtle">
                      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${meta.accent}`}>{meta.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-wb-text-primary">{game.title}</span>
                        <span className="mt-0.5 block truncate text-2xs text-wb-text-muted">{game.subtitle}{game.deadline && <GameClock deadline={game.deadline} />}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-[10px] font-semibold text-wb-text-muted">
                        进入<ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : failed ? null : (
              <div className="px-3 py-8 text-center">
                <Sparkles className="mx-auto mb-2 h-7 w-7 text-wb-text-muted/50" />
                <p className="text-xs font-semibold text-wb-text-secondary">群里还没有正在进行的游戏</p>
                <p className="mt-1 text-2xs text-wb-text-muted">发起一局，等群友一起加入</p>
              </div>
            )}
            {failed && <button type="button" className="w-full rounded-xl bg-wb-danger/10 px-2 py-3 text-xs text-wb-danger" onClick={() => refresh.current()}>游戏状态加载失败，点击重试</button>}
          </div>

          <div className="border-t border-wb-border-subtle bg-wb-bg-subtle/40 p-2.5">
            <div className="mb-1.5 flex items-center justify-between px-1 text-2xs font-semibold text-wb-text-muted">
              <span>发起新游戏</span><a href="/?tab=help&topic=聊天与群游戏" className="text-wb-brand hover:underline">玩法帮助</a>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {([
                ['draw', '你画我猜', Brush],
                ['chain', '成语接龙', Link2],
                ['feihua', '飞花令', Feather],
                ['undercover', '谁是卧底', Search],
              ] as const).map(([kind, label, Icon]) => (
                <button key={kind} type="button" onClick={() => launch(kind)}
                  className="flex min-w-0 flex-col items-center gap-1 rounded-xl border border-wb-border-subtle bg-wb-bg-surface px-1.5 py-2 text-[10px] font-semibold text-wb-text-secondary transition-colors hover:border-wb-border-strong hover:text-wb-text-primary">
                  <Icon className="h-3.5 w-3.5" />{label}
                </button>
              ))}
            </div>
          </div>
        </PresenceLayer>}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
