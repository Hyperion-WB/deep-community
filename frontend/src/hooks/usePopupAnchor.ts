import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

const MENU_MAX_HEIGHT = 280;
const VIEWPORT_MARGIN = 8;

// 选项和操作菜单共享几何边界与关闭行为；选择状态、键盘逻辑各自管理。
export function usePopupAnchor(
  triggerRef: RefObject<HTMLButtonElement | null>, open: boolean, setOpen: (value: boolean) => void,
  align: 'left' | 'right', matchWidth = false, disabled = false, stationary = false,
) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuStyle, setMenuStyle] = useState<{
    left: number;
    top: number;
    width?: number;
    maxWidth: number;
    maxHeight: number;
    anchorX: number;
    placement: 'bottom' | 'top';
  } | null>(null);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewport = window.visualViewport;
    const leftEdge = (viewport?.offsetLeft ?? 0) + VIEWPORT_MARGIN;
    const topEdge = (viewport?.offsetTop ?? 0) + VIEWPORT_MARGIN;
    const rightEdge = leftEdge + Math.min(viewport?.width ?? innerWidth, document.documentElement.clientWidth) - 2 * VIEWPORT_MARGIN;
    const bottomEdge = topEdge + (viewport?.height ?? innerHeight) - 2 * VIEWPORT_MARGIN;
    if (!rect.width || rect.bottom < topEdge || rect.top > bottomEdge || rect.right < leftEdge || rect.left > rightEdge) {
      setOpen(false);
      return;
    }
    const below = bottomEdge - rect.bottom - 6;
    const above = rect.top - topEdge - 6;
    const placement = below < 180 && above > below ? 'top' : 'bottom';
    const maxHeight = Math.max(0, Math.min(MENU_MAX_HEIGHT, placement === 'top' ? above : below));
    const maxWidth = Math.max(0, rightEdge - leftEdge);
    const width = matchWidth ? Math.min(maxWidth, rect.width) : undefined;
    const measured = Math.min(maxWidth, width ?? (menuRef.current?.offsetWidth || 180));
    const left = Math.max(leftEdge, Math.min(align === 'right' ? rect.right - measured : rect.left, rightEdge - measured));
    const next = {
      left, width, maxWidth, maxHeight, placement,
      // Use a measured, absolute top for message actions: when recall expires,
      // a shorter menu must not shift another button into the pointer's path.
      top: placement === 'bottom' ? rect.bottom + 6 :
        rect.top - 6 - (stationary ? Math.min(maxHeight, menuRef.current?.offsetHeight ?? 0) : 0),
      anchorX: Math.max(0, rect.left + rect.width / 2 - left),
    } as const;
    setMenuStyle(prev => prev && (Object.keys(next) as (keyof typeof next)[]).every(k => prev[k] === next[k]) ? prev : next);
  }, [align, matchWidth, triggerRef, setOpen, stationary]);

  const placed = !!menuStyle;
  useLayoutEffect(() => {
    if (!open || disabled) {
      if (disabled) setOpen(false);
      setMenuStyle(null);
      return;
    }
    updatePosition();
    // A message can move while a hand is choosing an action. Freeze after the
    // first measured layout. Dismiss on intentional scrolling or viewport changes;
    // do not chase background scroll adjustments made by virtualized lists.
    if (stationary) {
      if (!placed) return;
      const dismiss = () => setOpen(false);
      const scrollIntent = (event: Event) => {
        if (!(event.target instanceof Node && menuRef.current?.contains(event.target))) dismiss();
      };
      window.addEventListener('wheel', scrollIntent, { capture: true, passive: true });
      window.addEventListener('touchmove', scrollIntent, { capture: true, passive: true });
      window.addEventListener('resize', dismiss);
      window.visualViewport?.addEventListener('resize', dismiss);
      return () => {
        window.removeEventListener('wheel', scrollIntent, true);
        window.removeEventListener('touchmove', scrollIntent, true);
        window.removeEventListener('resize', dismiss);
        window.visualViewport?.removeEventListener('resize', dismiss);
      };
    }
    const observer = new ResizeObserver(updatePosition);
    if (triggerRef.current) observer.observe(triggerRef.current);
    if (menuRef.current) observer.observe(menuRef.current);
    const handle = (event: Event) => {
      if (!(event.target instanceof Node && menuRef.current?.contains(event.target))) updatePosition();
    };
    window.addEventListener('resize', handle);
    window.addEventListener('scroll', handle, true);
    window.visualViewport?.addEventListener('resize', handle);
    window.visualViewport?.addEventListener('scroll', handle);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', handle);
      window.removeEventListener('scroll', handle, true);
      window.visualViewport?.removeEventListener('resize', handle);
      window.visualViewport?.removeEventListener('scroll', handle);
    };
  }, [open, placed, disabled, updatePosition, setOpen, stationary]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const target = e.target as Node;
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
    };
  }, [open, triggerRef, setOpen]);

  return { menuRef, menuStyle, placed };
}
