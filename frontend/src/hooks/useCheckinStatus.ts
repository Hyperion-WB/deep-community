import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../api/client';

export interface CheckinStatus {
  today?: string;
  checked_today: boolean;
  streak: number;
  best_streak: number;
  makeup_left: number;
  makeup_since: string;
  makeup_until: string;
  milestones?: number[];
}

// 同账号的导航与懒加载页面允许 1 秒挂载差；只在内存短暂复用成功值，写入事件总是强制刷新。
type StatusRead = { data: CheckinStatus; offset?: number };
const pending = new Map<string, { day: string; event?: Event; result: Promise<StatusRead> }>();
function readStatus(owner: string, event?: Event) {
  const current = pending.get(owner);
  if (current?.day === shanghaiDate() && (!event || current.event === event)) return current.result;
  const result = apiClient.get<CheckinStatus>('/users/checkin/status').then(({ data, headers }) => {
    if (typeof data?.checked_today !== 'boolean' || !Number.isFinite(data.streak) ||
        !Number.isFinite(data.best_streak) || !Number.isInteger(data.makeup_left)) throw new Error('签到状态不完整');
    // The backend's day must agree with the HTTP clock. Ignore an inconsistent proxy Date.
    const serverNow = Date.parse(String(headers?.date ?? ''));
    const offset = Number.isFinite(serverNow) && siteDay(serverNow) === data.today
      ? serverNow - Date.now() : undefined;
    return { data, offset };
  });
  const release = () => {
    if (pending.get(owner)?.result === result) pending.delete(owner);
  };
  void result.then(() => window.setTimeout(release, 1000), release);
  pending.set(owner, { day: shanghaiDate(), event, result });
  return result;
}

// One shared clock for navigation, calendar, tasks and status. No minute polling.
let clockOffset = 0;
const siteDay = (time: number) => new Date(time + 8 * 3600_000).toISOString().slice(0, 10);
export const shanghaiDate = () => siteDay(Date.now() + clockOffset);
let listeners = 0;
let timer: number | undefined;
let lastRefresh = 0;
let lastDay = '';
function scheduleReset() {
  window.clearTimeout(timer);
  if (!document.hidden) {
    const next = Date.parse(shanghaiDate() + 'T00:00:00+08:00') + 86400_000;
    timer = window.setTimeout(refreshDay, Math.max(100, next - (Date.now() + clockOffset) + 80));
  }
}
function refreshDay(event?: Event) {
  if (!document.hidden && (lastDay !== shanghaiDate() || Date.now() - lastRefresh > 1500 ||
      event?.type === 'visibilitychange')) {
    lastRefresh = Date.now();
    lastDay = shanghaiDate();
    window.dispatchEvent(new Event('geek:checkin-refresh'));
  }
  scheduleReset();
}
export function useCheckinClock(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    if (++listeners === 1) {
      lastDay = shanghaiDate();
      scheduleReset();
      document.addEventListener('visibilitychange', refreshDay);
      window.addEventListener('focus', refreshDay);
    }
    return () => {
      if (--listeners > 0) return;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refreshDay);
      window.removeEventListener('focus', refreshDay);
    };
  }, [enabled]);
}

export function useCheckinStatus(owner?: string) {
  useCheckinClock(!!owner);
  const generation = useRef(0);
  const [snapshot, setSnapshot] = useState<{
    owner: string; day: string; phase: 'loading' | 'ready' | 'failed'; status?: CheckinStatus;
  }>();
  const reload = useCallback((event?: Event) => {
    if (!owner) return;
    const ticket = ++generation.current;
    const day = shanghaiDate();
    // Keep same-day content for display only. Never authorize check-in or makeup
    // from the previous result during a refresh, after failure, or following a write.
    setSnapshot(previous => ({
      owner, day, phase: 'loading',
      status: event?.type !== 'geek:checkin-done' && previous?.owner === owner && previous.day === day
        ? previous.status : undefined,
    }));
    const read = readStatus(owner, event);
    void read.then(({ data, offset }) => {
      if (generation.current !== ticket) return;
      // Ignore clock samples from a superseded request or a previous account.
      const request = pending.get(owner);
      if (request?.result === read && offset !== undefined && offset !== clockOffset) {
        clockOffset = offset;
        request.day = shanghaiDate();
        scheduleReset();
      }
      setSnapshot({ owner, day: shanghaiDate(), phase: 'ready', status: data });
    }).catch(() => {
      if (generation.current === ticket) setSnapshot(previous =>
        previous?.owner === owner ? { ...previous, phase: 'failed' } : previous);
    });
  }, [owner]);
  useEffect(() => {
    if (!owner) {
      setSnapshot(undefined);
      return;
    }
    reload();
    window.addEventListener('geek:checkin-done', reload);
    window.addEventListener('geek:checkin-refresh', reload);
    return () => {
      generation.current++;
      window.removeEventListener('geek:checkin-done', reload);
      window.removeEventListener('geek:checkin-refresh', reload);
    };
  }, [owner, reload]);
  const current = snapshot && snapshot.owner === owner && snapshot.day === shanghaiDate() ? snapshot : undefined;
  const failed = current?.phase === 'failed';
  const data = current?.phase === 'ready' ? current.status : failed ? null : undefined;
  return {
    data, display: current?.status, failed, loading: !!owner && data === undefined,
    retry: () => window.dispatchEvent(new Event('geek:checkin-refresh')),
  };
}
