import { usePopupAnchor } from '../hooks/usePopupAnchor';
import { useMotionProfile } from '../utils/motion';
import React, { useState, useRef, useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'framer-motion';
import { PresenceLayer } from './PresenceLayer';
import { useOverlayEscape } from '../hooks/useDialogA11y';
import { ChevronDown, Check } from 'lucide-react';

export interface DropdownOption {
  value: string | number;
  label: string;
  description?: string;
  badge?: string;
  disabled?: boolean;
}

interface Props {
  label?: string;
  name?: string;
  id?: string;
  value: string | number;
  onChange: (value: any) => void;
  options: DropdownOption[];
  icon?: React.ReactNode;
  placeholder?: string;
  disabled?: boolean;
  size?: 'xs' | 'sm' | 'md';
  align?: 'left' | 'right';
  menuWidth?: string;
  className?: string;
  /** 追加到触发按钮上的类（写在默认样式之后，可用于局部配色/尺寸覆写） */
  triggerClassName?: string;
  menuClassName?: string;
  /** 外部覆盖层若有独立层叠上下文，挂在其不裁剪滚动内容的一层。 */
  portalContainer?: HTMLElement | null;
  ariaLabel?: string;
  preserveMouseFocus?: boolean;
}

export const CustomDropdown: React.FC<Props> = ({
  label,
  name,
  id,
  value,
  onChange,
  options,
  icon,
  placeholder = '请选择...',
  disabled = false,
  size = 'md',
  align = 'left',
  menuWidth,
  className = '',
  triggerClassName = '',
  menuClassName = '',
  portalContainer,
  ariaLabel,
  preserveMouseFocus = false,
}) => {
  const menuId = useId();
  const triggerId = id ?? menuId + '-trigger';
  const focusOnOpen = useRef<number | null>(null);
  const typed = useRef({ text: '', time: 0 });
  const motionProfile = useMotionProfile();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selectedOption = options.find(option => option.value === value);
  const { menuRef, menuStyle, placed } = usePopupAnchor(triggerRef, open, setOpen, align, size === 'md' && !menuWidth, disabled);
  useEffect(() => {
    if (!open) typed.current.text = '';
  }, [open]);

  const close = () => {
    if (!preserveMouseFocus || menuRef.current?.contains(document.activeElement)) {
      triggerRef.current?.focus({ preventScroll: true });
    }
    setOpen(false);
  };
  useOverlayEscape(open, close, 400);

  const focusItem = (index: number) => {
    const menu = menuRef.current;
    if (!menu) return;
    const item = menu.querySelector<HTMLElement>('[data-index="' + index + '"]:not(:disabled)');
    if (!item) return;
    item.focus({ preventScroll: true });
    const top = item.offsetTop;
    if (top < menu.scrollTop) menu.scrollTop = top;
    else if (top + item.offsetHeight > menu.scrollTop + menu.clientHeight) menu.scrollTop = top + item.offsetHeight - menu.clientHeight;
  };
  React.useLayoutEffect(() => {
    if (!open || !placed || focusOnOpen.current === null) return;
    focusItem(focusOnOpen.current);
    focusOnOpen.current = null;
  }, [open, placed]);

  const current = options.findIndex(item => item.value === value && !item.disabled);
  const first = options.findIndex(item => !item.disabled);
  const handleKey = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Tab') {
      if (open) close();
      return;
    }
    if (first < 0) return;
    let index = event.currentTarget === menuRef.current
      ? Number((document.activeElement as HTMLElement)?.dataset.index ?? current) : current;
    const key = event.key;
    if (key === 'Home') index = first;
    else if (key === 'End') {
      index = options.length - 1;
      while (index > first && options[index].disabled) index--;
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      const step = key === 'ArrowDown' ? 1 : -1;
      if (open || index < 0) {
        if (index < 0 && step < 0) index = options.length;
        do { index += step; } while (options[index]?.disabled);
      }
    } else if (key.length === 1 && key !== ' ') {
      const now = performance.now();
      const letter = key.toLocaleLowerCase();
      const previous = now - typed.current.time < 650 ? typed.current.text : '';
      const text = previous === letter ? letter : previous + letter;
      typed.current = { text, time: now };
      const start = Math.max(0, index + (text.length === 1 ? 1 : 0));
      index = -1;
      for (let step = 0; step < options.length; step++) {
        const i = (start + step) % options.length;
        if (!options[i].disabled && String(options[i].label).toLocaleLowerCase().startsWith(text)) { index = i; break; }
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
    if (!options[index]) return;
    if (open && menuRef.current) focusItem(index);
    else {
      focusOnOpen.current = index;
      setOpen(true);
    }
  };

  const triggerSizeClasses = {
    xs: 'px-2.5 rounded-capsule text-2xs gap-1.5',
    sm: 'px-3 rounded-capsule text-xs gap-2',
    md: 'w-full px-3.5 rounded-2xl text-xs gap-2',
  }[size];

  const itemSizeClasses = {
    xs: 'px-2 py-1.5 rounded-lg text-2xs',
    sm: 'px-2.5 py-2 rounded-xl text-xs',
    md: 'p-2.5 rounded-xl text-xs',
  }[size];

  return (
    <div
      className={`wb-select relative min-w-0 max-w-full select-none ${open ? 'z-50' : 'z-10'} ${
        size === 'md' ? 'space-y-1.5 w-full' : 'inline-block'
      } ${className}`}
    >
      {label && (
        <label htmlFor={triggerId} className="block text-xs font-semibold text-wb-text-secondary">{label}</label>
      )}

      {name && !disabled && selectedOption && !selectedOption.disabled &&
        <input type="hidden" name={name} value={selectedOption.value} />}

      {/* 触发器按钮 (与全站黑白钛金属设计语言对齐) */}
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel || label ? `${ariaLabel || label}：${selectedOption?.label ?? placeholder}` : undefined}
        aria-haspopup="listbox"
        data-control-size={size}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onMouseDown={(event) => { if (preserveMouseFocus && event.button === 0) event.preventDefault(); }}
        onClick={(event) => {
          focusOnOpen.current = event.detail === 0 ? (current >= 0 ? current : first) : null;
          setOpen(!open);
        }}
        onKeyDown={handleKey}
        className={`wb-select-trigger flex min-w-0 max-w-full items-center justify-between border text-left transition-colors wb-pressable ${triggerSizeClasses} ${
          open
            ? 'bg-[color-mix(in_srgb,var(--wb-bg-surface),var(--wb-brand)_7%)] border-[color-mix(in_srgb,var(--wb-border-strong),var(--wb-brand)_50%)] shadow-sm'
            : 'bg-wb-bg-subtle/90 border-wb-border-subtle hover:border-wb-border-strong text-wb-text-primary'
        } ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'} ${triggerClassName}`}
      >
        <div className="flex items-center gap-1.5 truncate">
          {icon && <span className="text-wb-text-muted flex-shrink-0">{icon}</span>}
          <span className={`font-medium truncate ${selectedOption ? 'text-wb-text-primary' : 'text-wb-text-muted'}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          {selectedOption?.badge && (
            <span className="text-3xs font-semibold px-1.5 py-0.2 rounded-capsule bg-wb-bg-elevated border border-wb-border-subtle text-wb-text-secondary">
              {selectedOption.badge}
            </span>
          )}
        </div>

        <ChevronDown
          className={`w-3.5 h-3.5 text-wb-text-muted transition-transform duration-200 flex-shrink-0 ${
            open ? 'rotate-180 text-wb-text-primary' : ''
          }`}
        />
      </button>

      {createPortal(
        <AnimatePresence>
          {open && menuStyle && (
            <PresenceLayer
              ref={menuRef}
              id={menuId}
              role="listbox"
              aria-label={ariaLabel || label || placeholder}
              onKeyDown={handleKey}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={motionProfile.tween(0.12, 0.2)}
              {...motionProfile.popover(menuStyle.placement === 'top')}
              style={{
                position: 'fixed',
                left: menuStyle.left,
                top: menuStyle.top,
                width: menuStyle.width,
                maxWidth: menuStyle.maxWidth,
                minWidth: Math.min(menuStyle.maxWidth, size === 'md' ? 0 : 140),
                maxHeight: menuStyle.maxHeight,
                translate: menuStyle.placement === 'top' ? '0 -100%' : undefined,
                transformOrigin: 'min(100%, ' + menuStyle.anchorX + 'px) ' + (menuStyle.placement === 'top' ? 'bottom' : 'top'),
                zIndex: 400,
              }}
              className={`wb-select-panel wb-menu-panel bg-wb-bg-surface text-wb-text-primary space-y-1 ${
                menuWidth || ''
              } ${menuClassName}`}
            >
              {!options.length && <p className="p-2 text-xs text-wb-text-muted" role="status">暂无可选项</p>}
              {options.map((opt, index) => {
                const isSelected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    data-index={index}
                    disabled={opt.disabled}
                    aria-disabled={opt.disabled || undefined}
                    tabIndex={-1}
                    aria-selected={isSelected}
                    onMouseDown={(event) => { if (preserveMouseFocus && event.button === 0) event.preventDefault(); }}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (opt.disabled || disabled) return;
                      close();
                      onChange(opt.value);
                    }}
                    className={`w-full min-w-0 flex items-center justify-between transition-colors text-left disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-wb-brand focus-visible:-outline-offset-2 ${itemSizeClasses} ${
                      isSelected
                        ? 'bg-[color-mix(in_srgb,var(--wb-bg-surface),var(--wb-brand)_16%)] text-wb-text-primary font-semibold ring-1 ring-inset ring-wb-brand/25'
                        : 'text-wb-text-primary hover:bg-[color-mix(in_srgb,var(--wb-bg-surface),var(--wb-brand)_8%)]'
                    }`}
                  >
                    <div className="flex min-w-0 flex-col items-start gap-0.5 whitespace-normal [overflow-wrap:anywhere]">
                      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
                        <span className="min-w-0">{opt.label}</span>
                        {opt.badge && (
                          <span
                            className={`text-3xs px-1.5 py-0.2 rounded-capsule ${
                              isSelected
                                ? 'bg-wb-bg-surface/80 text-wb-text-secondary'
                                : 'bg-wb-bg-subtle text-wb-text-secondary border border-wb-border-subtle'
                            }`}
                          >
                            {opt.badge}
                          </span>
                        )}
                      </div>
                      {opt.description && (
                        <span
                          className={`text-3xs leading-tight ${
                            isSelected ? 'text-wb-text-secondary' : 'text-wb-text-muted'
                          }`}
                        >
                          {opt.description}
                        </span>
                      )}
                    </div>

                    {isSelected && <Check className="w-3.5 h-3.5 ml-2 flex-shrink-0 text-wb-brand" />}
                  </button>
                );
              })}
            </PresenceLayer>
          )}
        </AnimatePresence>,
        portalContainer ?? document.body
      )}
    </div>
  );
};
