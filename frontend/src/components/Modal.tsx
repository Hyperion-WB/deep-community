import { useMotionProfile } from '../utils/motion';
import React from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { PresenceLayer } from './PresenceLayer';
import { useOverlayViewport, usePhoneLayout } from '../hooks/useMobileOverlay';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /** 卡片最大宽度类，默认 max-w-lg */
  widthClass?: string;
  /** 点击遮罩是否关闭 */
  maskClosable?: boolean;
  labelledBy?: string;
  ariaLabel?: string;
  zIndex?: number;
  phoneSheet?: boolean;
  instant?: boolean;
}

/**
 * 统一弹窗基座
 * - Portal 到 body：不受祖先 transform 影响，遮罩永远铺满视口
 * - ESC 关闭 / 遮罩关闭 / 打开时锁定背景滚动
 * - 焦点进入弹窗、Tab 循环，关闭后焦点归还
 * - 遮罩与卡片各自带进出场动画，AnimatePresence 会等退出完成
 */
export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  children,
  widthClass = 'max-w-lg',
  maskClosable = true,
  labelledBy,
  ariaLabel,
  zIndex = 120,
  phoneSheet = false,
  instant = false,
}) => {
  const motionProfile = useMotionProfile();
  const overlayRef = React.useRef<HTMLDivElement>(null);
  useOverlayViewport(open, overlayRef);
  const isPhone = usePhoneLayout();
  const asSheet = phoneSheet && isPhone;
  const cardRef = useDialogA11y(open, onClose, zIndex);
  React.useLayoutEffect(() => {
    const trigger = document.activeElement;
    const card = cardRef.current;
    if (!open || !card) return;
    card.style.transformOrigin = 'center';
    if (instant || asSheet || !motionProfile.lively || !(trigger instanceof HTMLElement) ||
        trigger === document.body || card.contains(trigger)) return;
    const source = trigger.getBoundingClientRect();
    const target = card.getBoundingClientRect();
    if (!source.width || !target.width || !target.height) return;
    // 将触发点投影到卡片内，避免小弹窗从远处飞入或错误地偏向下方。
    const clamp = (ratio: number) => Math.min(94, Math.max(6, ratio * 100)) + '%';
    card.style.transformOrigin = clamp((source.left + source.width / 2 - target.left) / target.width)
      + ' ' + clamp((source.top + source.height / 2 - target.top) / target.height);
  }, [open, motionProfile.lively, cardRef, asSheet, instant]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <PresenceLayer
          key="modal-mask"
          ref={overlayRef}
          initial={instant ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={instant ? { duration: 0 } : motionProfile.mask}
          style={{ zIndex }}
          data-phone-sheet={asSheet || undefined}
          className="wb-visual-overlay wb-layout-dialog-overlay fixed inset-0 flex items-center justify-center bg-black/60"
          onMouseDown={(event) => {
            if (maskClosable && event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            ref={cardRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={labelledBy}
            aria-label={ariaLabel}
            tabIndex={-1}
            initial={instant ? false : { opacity: 0, scale: asSheet ? 1 : motionProfile.lively ? 0.955 : 0.96, y: asSheet ? 22 : motionProfile.lively ? 0 : 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: asSheet ? 1 : 0.97, y: asSheet ? 16 : motionProfile.lively ? 0 : 8, transition: instant ? { duration: 0 } : motionProfile.dismiss }}
            transition={instant ? { duration: 0 } : motionProfile.panel}
            className={`wb-layout-dialog w-full ${widthClass} flex flex-col overflow-y-auto frost-panel border border-wb-border-strong rounded-2xl shadow-2xl sm:rounded-3xl`}
          >
            {children}
          </motion.div>
        </PresenceLayer>
      )}
    </AnimatePresence>,
    document.body
  );
};
