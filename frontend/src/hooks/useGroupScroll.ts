import { useCallback, useLayoutEffect, useRef, type DOMAttributes, type RefObject } from 'react';
import type { VirtuosoHandle } from 'react-virtuoso';

const BOTTOM_GAP = 4;

export function atGroupBottom(el: HTMLElement | null) {
  return !!el?.clientHeight && el.scrollHeight - el.clientHeight - el.scrollTop <= BOTTOM_GAP;
}

// Virtuoso 负责测量与历史分页补偿。只有跟随最新消息时才允许校正列表末尾。
export function useGroupScroll(
  room: string | null,
  lastMessageId: string | undefined,
  onAway: () => void,
  onBottom: () => void,
  paused?: RefObject<boolean>,
) {
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<VirtuosoHandle>(null);
  const following = useRef(true);
  const frame = useRef<number | null>(null);
  const touch = useRef<number | null>(null);
  const dragging = useRef(false);
  const downward = useRef(false);
  const lastTop = useRef(0);
  const corrections = useRef({ start: 0, count: 0 });
  // 一批真实新消息与同一条消息反复重新测量分开计算。
  useLayoutEffect(() => { corrections.current.count = 0; }, [lastMessageId]);
  const cancel = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);

  const leave = useCallback(() => {
    cancel();
    downward.current = false;
    following.current = false;
    onAway();
  }, [cancel, onAway]);

  const sync = useCallback(() => {
    const el = scroller.current;
    if (!el || paused?.current || !following.current || frame.current !== null) return;
    frame.current = requestAnimationFrame(now => {
      frame.current = null;
      if (paused?.current || el !== scroller.current || !el.clientHeight || !following.current || dragging.current) return;
      if (!atGroupBottom(el)) {
        // 异步卡片反复改变高度时，停止连续校正并保留手动返回入口。
        const burst = corrections.current;
        if (now - burst.start >= 250) {
          burst.start = now;
          burst.count = 0;
        }
        if (++burst.count > 6) return leave();
        list.current?.scrollTo({ top: el.scrollHeight - el.clientHeight, behavior: 'auto' });
      }
      if (atGroupBottom(el)) onBottom();
    });
  }, [leave, onBottom, paused]);

  const latest = useCallback(() => {
    corrections.current.count = 0;
    following.current = true;
    downward.current = false;
    sync();
  }, [sync]);

  useLayoutEffect(() => {
    following.current = true;
    downward.current = dragging.current = false;
    touch.current = null;
    if (room) latest();
    return cancel;
  }, [room, cancel, latest]);

  const cleanup = useRef<() => void>(() => {});
  const bind = useCallback((node: HTMLElement | Window | null) => {
    cleanup.current();
    dragging.current = false;
    cancel();
    const el = node instanceof HTMLDivElement ? node : null;
    scroller.current = el;
    if (!el) return;
    lastTop.current = el.scrollTop;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    const endScroll = () => { downward.current = false; };
    const release = () => {
      if (!dragging.current) return;
      dragging.current = false;
      if (atGroupBottom(el)) latest();
      else leave();
    };
    el.addEventListener('scrollend', endScroll);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('blur', release);
    cleanup.current = () => {
      observer.disconnect();
      el.removeEventListener('scrollend', endScroll);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('blur', release);
    };
  }, [cancel, latest, leave, sync]);

  function direction(el: HTMLDivElement, down: boolean) {
    if (el.scrollHeight <= el.clientHeight + BOTTOM_GAP) return;
    // 合成线程可能已把 scrollTop 移到 0，仍须取消待执行的贴底。
    if (!down) leave();
    else if (atGroupBottom(el)) latest();
    else downward.current = true;
  }

  const events = {
    onScroll({ currentTarget: el }) {
      const previous = lastTop.current;
      lastTop.current = el.scrollTop;
      if (dragging.current && el.scrollTop < previous && !atGroupBottom(el)) leave();
      if (!following.current && (downward.current || dragging.current) && atGroupBottom(el)) latest();
    },
    onPointerDown({ currentTarget: el, clientX, pointerType }) {
      if (pointerType === 'mouse' && clientX >= el.getBoundingClientRect().right - Math.max(16, el.offsetWidth - el.clientWidth)) {
        dragging.current = true;
        lastTop.current = el.scrollTop;
        cancel();
      }
    },
    onWheel({ currentTarget, deltaY, ctrlKey }) {
      if (deltaY && !ctrlKey) direction(currentTarget, deltaY > 0);
    },
    onTouchStart({ touches }) { touch.current = touches[0]?.clientY ?? null; },
    onTouchMove({ currentTarget, touches }) {
      const y = touches[0]?.clientY;
      if (touch.current === null || y === undefined || Math.abs(y - touch.current) < 3) return;
      direction(currentTarget, y < touch.current);
      touch.current = y;
    },
    onKeyDown({ target, currentTarget, key, shiftKey }) {
      if (target !== currentTarget) return;
      if (['ArrowDown', 'PageDown', 'End'].includes(key) || (key === ' ' && !shiftKey)) direction(currentTarget, true);
      if (['ArrowUp', 'PageUp', 'Home'].includes(key) || (key === ' ' && shiftKey)) direction(currentTarget, false);
    },
  } satisfies DOMAttributes<HTMLDivElement>;
  return { scroller, list, following, leave, latest, sync, bind, events };
}
