import { useCallback, useLayoutEffect, useRef } from 'react';
import { useMotionProfile } from '../utils/motion';

const settle = 'cubic-bezier(.18,.86,.24,1)';

// 只有刚发生的事件可以触发动效，历史记录和虚拟列表重新挂载时不重播。
export function useEntryMotion(scope: string | null) {
  const { lively } = useMotionProfile();
  const pending = useRef(new Map<string, number>());
  const running = useRef(new Set<Animation>());
  useLayoutEffect(() => {
    pending.current.clear();
    const animations = running.current;
    return () => {
      animations.forEach(animation => animation.cancel());
      animations.clear();
    };
  }, [scope, lively]);

  const mark = useCallback((id: string) => {
    const events = pending.current;
    if (!id || document.hidden) return;
    if (events.size >= 12) events.delete(events.keys().next().value!);
    events.set(id, performance.now());
  }, []);

  const mount = useCallback((node: HTMLElement | null) => {
    if (!node || !lively || !scope || !node.animate) return;
    const id = node.dataset.entry;
    if (!id) return;
    const time = pending.current.get(id);
    if (time === undefined) return;
    pending.current.delete(id);
    if (performance.now() - time > 800 || document.hidden) return;
    const side = node.dataset.side;
    const offset = side === 'end' ? 6 : side === 'start' ? -6 : 0;
    const animation = node.animate([
      { opacity: .45, translate: offset + 'px 6px', scale: '.988' },
      { opacity: 1, translate: 'none', scale: '1' },
    ], { duration: 220, easing: settle });
    running.current.add(animation);
    animation.onfinish = animation.oncancel = () => running.current.delete(animation);
  }, [lively, scope]);
  return { mark, mount };
}

// 只测量用户实际展开的一块内容，连续切换从当前可见高度继续。
export function useDisclosureMotion(value: unknown) {
  const { lively } = useMotionProfile();
  const before = useRef<{ node: HTMLElement; height: number } | null>(null);
  const running = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const snapshot = before.current;
    before.current = null;
    if (!snapshot || !lively || !snapshot.node.isConnected) return;
    const { node, height } = snapshot;
    const target = node.getBoundingClientRect().height;
    if (Math.abs(height - target) < 2 || Math.abs(height - target) > innerHeight * 2) return;
    const animation = node.animate([
      { height: height + 'px', overflow: 'clip' },
      { height: target + 'px', overflow: 'clip' },
    ], { duration: target > height ? 245 : 175, easing: settle });
    running.current = animation;
    return () => animation.cancel();
  }, [value, lively]);

  return (node: HTMLElement | null) => {
    if (!lively || !node?.animate) return;
    before.current = { node, height: node.getBoundingClientRect().height };
    running.current?.cancel();
  };
}

// 只由业务键切换触发，保留滚动、输入和焦点，不等待出场动画。
export function animateSwitch(node: HTMLElement | null, direction: number, axis: 'x' | 'y' = 'x', route = false) {
  if (!node?.animate || document.hidden || !node.getClientRects().length) return;
  const distance = Math.sign(direction) * (route ? Math.min(34, innerWidth * .061) : 9);
  // transform 会改变 fixed 子元素的定位参照，浮层存在时只淡入。
  const offset = !distance || node.querySelector('.fixed:not([hidden]), [aria-modal=true]')
    ? 'none' : axis === 'x' ? distance + 'px 0' : '0 ' + distance + 'px';
  if (route) {
    const settleBy = offset === 'none' ? 'none' : String(-Math.sign(distance) * 1.25) + 'px 0';
    const animation = node.animate([
      { opacity: .63, translate: offset, easing: 'cubic-bezier(.2,.76,.22,1)' },
      { opacity: 1, translate: settleBy, offset: .71, easing: 'ease-out' },
      { opacity: 1, translate: 'none' },
    ], { duration: direction < 0 ? 305 : 350, id: 'wb-route' });
    return () => animation.cancel();
  }
  const animation = node.animate([
    { opacity: .66, translate: offset },
    { opacity: 1, translate: 'none' },
  ], { duration: 220, easing: settle, id: 'wb-panel' });
  return () => animation.cancel();
}

export function usePanelChange<T extends HTMLElement = HTMLElement>(
  key: string | null, order?: readonly string[], section = key,
) {
  const { lively } = useMotionProfile();
  const panel = useRef<T>(null);
  const previous = useRef({ key, section });
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = { key, section };
    if (!key || !from.key || (from.key === key && from.section === section) || !lively) return;
    if (order && section && from.section && section !== from.section) {
      return animateSwitch(panel.current, order.indexOf(section) - order.indexOf(from.section));
    }
    // 同一个私聊/群聊列表内换人，只做纵向衔接，不伪造左右层级。
    return animateSwitch(panel.current, 1, 'y');
  }, [key, lively, order, section]);
  return panel;
}


// Only arm on a genuine empty-to-results transition. Appends, votes, returning
// from a reader and switching preferences never replay the initial card group.
export function useFeedArrival(active: boolean, waiting: boolean, populated: boolean) {
  const { lively } = useMotionProfile();
  const container = useRef<HTMLDivElement>(null);
  const armed = useRef(false);
  useLayoutEffect(() => {
    if (!active || !lively || document.hidden || document.documentElement.dataset.lowEnd === 'true' ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) {
      armed.current = false;
      return;
    }
    if (waiting && !populated) {
      armed.current = true;
      return;
    }
    const node = container.current;
    if (!armed.current || !populated || !node) return;
    armed.current = false;
    const animations: Animation[] = [];
    const cards = node.querySelectorAll<HTMLElement>('article[data-post-id]');
    for (let i = 0; i < Math.min(cards.length, 5); i++) {
      const card = cards[i];
      const rect = card.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top > innerHeight + 40 || !rect.height || !card.animate) continue;
      animations.push(card.animate([
        { opacity: .54, translate: '0 11px', easing: 'cubic-bezier(.19,.81,.24,1)' },
        { opacity: 1, translate: '0 -0.8px', offset: .76, easing: 'ease-out' },
        { opacity: 1, translate: 'none' },
      ], { id: 'wb-first-card', duration: 295, delay: animations.length * 24, fill: 'backwards' }));
    }
    return () => animations.forEach(animation => animation.cancel());
  }, [active, waiting, populated, lively]);
  return container;
}
