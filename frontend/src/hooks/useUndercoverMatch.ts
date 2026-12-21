import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../api/client';

export type MatchPhase = 'idle' | 'searching' | 'retry' | 'matched';
export type MatchAction = 'join' | 'continue' | 'leave';
export interface UndercoverMatchSnapshot {
  phase: MatchPhase;
  count: number;
  target: number;
  min: number;
  remaining_seconds: number;
  joined: boolean;
  confirmed?: boolean;
  game_id: string | null;
  round_id: string | null;
}
export type UndercoverMatchView = UndercoverMatchSnapshot & { deadline: number };
export type UndercoverMatchNotice = { room_id: string; round_id: string; phase: 'retry' | 'matched'; game_id?: string | null };

const phases: ReadonlySet<string> = new Set(['idle', 'searching', 'retry', 'matched']);
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length < 100;
export function validUndercoverNotice(value: unknown): value is UndercoverMatchNotice {
  if (!value || typeof value !== 'object') return false;
  const notice = value as Partial<UndercoverMatchNotice>;
  return isId(notice.room_id) && isId(notice.round_id) && (notice.phase === 'retry' || notice.phase === 'matched');
}

export function readMatchSnapshot(value: unknown, receivedAt: number): UndercoverMatchView {
  if (!value || typeof value !== 'object') throw new Error('Invalid match response');
  const data = value as Partial<UndercoverMatchSnapshot>;
  const { phase, count, target, min, remaining_seconds: seconds, joined, game_id, round_id } = data;
  if (typeof phase !== 'string' || !phases.has(phase) || typeof count !== 'number'
    || typeof target !== 'number' || typeof min !== 'number' || !Number.isInteger(count)
    || !Number.isInteger(target) || !Number.isInteger(min) || count < 0 || count > target
    || min < 2 || target < min || target > 10 || typeof joined !== 'boolean'
    || typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0 || seconds > 180
    || (phase === 'retry' && seconds > 10) || (phase !== 'idle' && !isId(round_id))
    || (phase === 'matched' && (!isId(game_id) || !joined))) {
    throw new Error('Invalid match response');
  }
  return { phase, count, target, min, remaining_seconds: seconds, joined, confirmed: data.confirmed === true,
    round_id: isId(round_id) ? round_id : null, game_id: isId(game_id) ? game_id : null,
    deadline: receivedAt + Math.ceil(seconds * 1000) };
}

type State = { data: UndercoverMatchView | null; busy: boolean; error: string; action: MatchAction | null };
const EMPTY: State = { data: null, busy: false, error: '', action: null };
function matchError(reason: unknown, fallback: string) {
  const detail = (reason as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : fallback;
}

export function useUndercoverMatch(roomId: string | null, connected: boolean) {
  const [entry, setEntry] = useState<{ roomId: string; state: State } | null>(null);
  const scoped = entry?.roomId === roomId && entry ? entry.state : EMPTY;
  const calls = useRef<{ refresh: (force?: boolean) => void; act: (action: MatchAction) => Promise<boolean> } | null>(null);
  const reconnect = useRef(connected);
  useEffect(() => {
    if (connected && !reconnect.current) calls.current?.refresh(true);
    reconnect.current = connected;
  }, [connected]);

  useEffect(() => {
    if (!roomId) return;
    const endpoint = `/chat/groups/${encodeURIComponent(roomId)}/undercover/match`;
    let closed = false;
    let state: State = EMPTY;
    let read: AbortController | null = null;
    let write: AbortController | null = null;
    let timer: number | undefined;
    let queued = false;
    let lastRead = -Infinity;
    // Pending responses after a room switch are ignored, but the queue remains server-owned.
    const patch = (changes: Partial<State>) => {
      if (!closed) {
        state = { ...state, ...changes };
        setEntry({ roomId, state });
      }
    };
    const schedule = (delay: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => refresh(), delay);
    };
    const scheduleRefresh = () => {
      const data = state.data;
      const active = data?.phase === 'searching' || data?.phase === 'retry';
      const interval = active ? 12_000 : reconnect.current ? 45_000 : 20_000;
      const due = active ? Math.max(1250, data.deadline - performance.now() + 200) : interval;
      schedule(Math.min(interval, due));
    };
    const refresh = (force = false) => {
      if (closed || (!force && document.hidden)) return;
      if (write || read) { queued = queued || force; return; }
      const delay = 750 - (performance.now() - lastRead);
      if (delay > 0) { schedule(delay); return; }
      lastRead = performance.now();
      const controller = new AbortController();
      read = controller;
      if (!state.data) patch({ busy: true });
      void apiClient.get<UndercoverMatchSnapshot>(endpoint, { signal: controller.signal }).then(({ data }) => {
        if (!controller.signal.aborted) patch({ data: readMatchSnapshot(data, performance.now()), error: '' });
      }).catch(() => {
        if (!controller.signal.aborted && !state.data) patch({ error: '暂时无法读取匹配状态' });
      }).finally(() => {
        if (read !== controller || closed) return;
        read = null;
        if (!write) patch({ busy: false });
        if (queued) { queued = false; schedule(750); }
        else scheduleRefresh();
      });
    };
    const act = async (action: MatchAction) => {
      if (closed || write) return false;
      const round = state.data?.round_id;
      read?.abort();
      read = null;
      window.clearTimeout(timer);
      const controller = new AbortController();
      write = controller;
      patch({ busy: true, action, error: '' });
      try {
        const payload = { action, ...(action !== 'join' && round ? { round_id: round } : {}) };
        const { data } = await apiClient.post<UndercoverMatchSnapshot>(endpoint, payload, { signal: controller.signal });
        if (closed || controller.signal.aborted) return false;
        patch({ data: readMatchSnapshot(data, performance.now()), error: '' });
        return true;
      } catch (reason) {
        if (!closed && !controller.signal.aborted) {
          patch({ error: matchError(reason, '没能更新匹配，请重试') });
          queued = true;
        }
        return false;
      } finally {
        if (write === controller && !closed) {
          write = null;
          patch({ busy: false, action: null });
          if (queued) { queued = false; schedule(750); }
          else scheduleRefresh();
        }
      }
    };
    const visibility = () => { if (!document.hidden) refresh(); };
    const sync = (event: Event) => {
      if ((event as CustomEvent<{ room_id?: string }>).detail?.room_id === roomId) refresh(true);
    };
    const current = { act, refresh };
    calls.current = current;
    // Reset by room rather than retaining a snapshot for a previous membership.
    patch(EMPTY);
    window.addEventListener('geek:undercover-match', sync);
    window.addEventListener('geek:undercover-update', sync);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', visibility);
    refresh();
    return () => {
      closed = true;
      read?.abort();
      write?.abort();
      window.clearTimeout(timer);
      window.removeEventListener('geek:undercover-match', sync);
      window.removeEventListener('geek:undercover-update', sync);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', visibility);
      if (calls.current === current) calls.current = null;
    };
  }, [roomId]);

  const refresh = useCallback(() => calls.current?.refresh(true), []);
  const act = useCallback((action: MatchAction) => calls.current?.act(action) ?? Promise.resolve(false), []);
  return { ...scoped, refresh, act };
}
export type UndercoverMatchController = ReturnType<typeof useUndercoverMatch>;
