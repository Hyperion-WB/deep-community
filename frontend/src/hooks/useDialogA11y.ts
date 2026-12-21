import { useId, useLayoutEffect, useRef } from 'react';
import { acquireScrollLock, isTopOverlay, registerEsc } from '../utils/overlay';

export function useOverlayEscape(open: boolean, onClose: () => void, priority?: number) {
  const id = useId();
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useLayoutEffect(() => {
    if (open) return registerEsc(id, () => onCloseRef.current(), priority);
  }, [id, open, priority]);
  return id;
}

/**
 * 手写弹窗的无障碍与交互补全：
 * - role="dialog" / aria-modal 由调用方绑定；
 * - Esc 关闭、背景滚动锁定、Tab 焦点循环、关闭后焦点归还触发元素。
 *
 * 用法：
 *   const dialogRef = useDialogA11y(open, onClose);
 *   <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="...">
 */
export function useDialogA11y(open: boolean, onClose: () => void, priority?: number) {
  const overlayId = useOverlayEscape(open, onClose, priority);
  const containerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const releaseLock = acquireScrollLock();
    const dialog = containerRef.current;

    const getFocusable = (): HTMLElement[] => {
      const root = containerRef.current;
      if (!root) return [];
      return Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter(el => !!el.getClientRects().length && !el.closest('[inert], [hidden]') &&
        getComputedStyle(el).visibility !== 'hidden');
    };

    // ESC 由全局栈处理
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !isTopOverlay(overlayId)) return;
      const focusable = getFocusable();
      if (!focusable.length) {
        event.preventDefault();
        containerRef.current?.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!containerRef.current?.contains(document.activeElement) || document.activeElement === containerRef.current) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    // 不等待动效完成，也不抢走子组件已经设置的焦点。
    const focusFrame = window.requestAnimationFrame(() => {
      const root = containerRef.current;
      if (!root || !isTopOverlay(overlayId) || root.contains(document.activeElement)) return;
      const target = root.querySelector<HTMLElement>('[data-initial-focus]') || getFocusable()[0] || root;
      target.focus({ preventScroll: true });
    });

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      releaseLock();
      window.cancelAnimationFrame(focusFrame);
      if (previouslyFocused?.isConnected && !previouslyFocused.closest('[inert]') &&
          (dialog?.contains(document.activeElement) || document.activeElement === document.body)) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [open, overlayId]);

  return containerRef;
}
