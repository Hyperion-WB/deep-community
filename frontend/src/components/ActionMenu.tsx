import { useLayoutEffect, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { usePopupAnchor } from '../hooks/usePopupAnchor';
import { useOverlayEscape } from '../hooks/useDialogA11y';

type Props = {
  trigger: RefObject<HTMLButtonElement | null>;
  setOpen: (value: boolean) => void;
  label: string;
  stationary?: boolean;
  width: number;
  align?: 'left' | 'right';
  children: ReactNode;
};

const enabled = '[role="menuitem"]:not(:disabled)';

// 操作菜单不是选项框：回车直接执行，不保留选中项。
export function ActionMenu({ trigger, setOpen, label, width, align = 'left', stationary, children }: Props) {
  const { menuRef, menuStyle, placed } = usePopupAnchor(trigger, true, setOpen, align, false, false, stationary);
  const close = () => {
    trigger.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  useOverlayEscape(true, close, 400);
  useLayoutEffect(() => {
    const panel = menuRef.current;
    if (!panel || !placed) return;
    (panel.querySelector<HTMLElement>(enabled) || panel).focus({ preventScroll: true });
  }, [menuRef, placed]);

  const navigate = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') { close(); return; }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(enabled));
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 :
      (current + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next].focus({ preventScroll: true });
    items[next].scrollIntoView({ block: 'nearest', behavior: 'instant' });
  };
  if (!menuStyle) return null;
  const { top, left, maxWidth, maxHeight, placement } = menuStyle;
  return createPortal(
    <div ref={menuRef} role="menu" tabIndex={-1} aria-label={label} onKeyDown={navigate}
      className="wb-menu-panel bg-wb-bg-surface text-wb-text-primary space-y-0.5"
      style={{ position: 'fixed', zIndex: 400, top, left, width, maxWidth, maxHeight,
        translate: !stationary && placement === 'top' ? '0 -100%' : undefined }}
      onClick={event => event.stopPropagation()}>
      {children}
    </div>, document.body);
}
