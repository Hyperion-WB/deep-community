import React, { useLayoutEffect, useRef, useState } from 'react';
import { ActionMenu } from './ActionMenu';
import { CircleAlert, Loader2, RotateCw, X, AtSign, MoreHorizontal, Reply, Undo2 } from 'lucide-react';

interface Props {
  isMe: boolean;
  /** 当前消息是否为选中态（移动端常驻显示操作按钮） */
  active: boolean;
  onReply: () => void;
  /** 群聊 @ 提及原发言人（私聊不传） */
  onMention?: () => void;
  /** 是否可撤回（仅自己的消息在时限内 / 管理员） */
  canRecall?: boolean;
  onRecall?: () => void;
  /**
   * 私聊的头部行在气泡上方，需要把按钮中线压到气泡中线；
   * 用 rem 而非固定 px，跟随用户设置的根字号缩放。
   */
  compensateHeader?: boolean;
  sending?: 'sending' | 'failed';
  sendError?: string;
  onRetry?: () => void;
  onCancelSend?: () => void;
  holdTimeline?: () => () => void;
}

/**
 * 私聊与群聊共用的消息操作区。
 *
 * 早期把「回复 / 撤回」直接铺在气泡旁，悬停即出现、热区还向外扩了 8px，
 * 手机上很容易误触。现在只保留一个小「…」按钮，点开后才展示具体操作；
 * 菜单用 fixed 定位挂到 body，避免被消息滚动容器裁切，桌面右键也不会弹浏览器菜单。
 */
export const MessageActions: React.FC<Props> = ({
  isMe,
  active,
  onReply,
  onMention,
  canRecall = false,
  onRecall,
  compensateHeader = false,
  sending, sendError, onRetry, onCancelSend, holdTimeline,
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (open) return holdTimeline?.();
  }, [open, holdTimeline]);
  const close = () => setOpen(false);
  const toggle = (event: React.MouseEvent) => {
    event.stopPropagation();
    setOpen(value => !value);
  };

  // Use the existing actions slot, so neither the bubble width nor the row
  // height changes when an acknowledgement replaces the progress indicator.
  if (sending === 'sending') return (
    <span role="status" aria-label="发送中"
      className={`grid h-8 w-8 shrink-0 self-center place-items-center text-wb-text-muted ${compensateHeader ? 'mt-[1.375rem]' : ''}`}>
      <Loader2 aria-hidden="true" className="h-3.5 w-3.5 motion-safe:animate-spin" />
    </span>
  );
  const failed = sending === 'failed';
  return (
    <div
      className={`flex items-center self-center shrink-0 text-3xs text-wb-text-muted ${
        compensateHeader ? 'mt-[1.375rem]' : ''
      } ${isMe ? 'justify-end' : 'justify-start'}`}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        onMouseDown={(event) => event.preventDefault()}
        aria-label={failed ? '发送失败' : '更多消息操作'}
        aria-haspopup="menu"
        aria-expanded={open}
        title={failed ? sendError || '发送失败' : '更多操作'}
        className={`relative transition-colors self-center w-8 h-8 focus-visible:opacity-100 rounded-full bg-wb-bg-subtle hover:bg-wb-info/15 text-wb-text-muted hover:text-wb-info border border-wb-border-subtle flex items-center justify-center ${
          failed ? 'opacity-100 !text-wb-danger border-wb-danger/35' : open ? 'opacity-100' : `opacity-0 group-hover:opacity-100 ${active ? 'max-sm:opacity-100' : 'max-sm:opacity-0'}`
        }`}
      >
        {failed ? <CircleAlert className="h-4 w-4" /> : <MoreHorizontal className="w-3.5 h-3.5" />}
      </button>

      {open && (
        <ActionMenu stationary trigger={triggerRef} setOpen={setOpen} width={failed ? 216 : 152}
          align={isMe ? 'right' : 'left'} label={failed ? '发送失败' : '消息操作'}>
          {failed ? (
            <>
              {sendError && <p className="max-w-52 [overflow-wrap:anywhere] px-2 py-1 text-xs text-wb-text-muted">{sendError}</p>}
              <button type="button" role="menuitem" onClick={() => { close(); onRetry?.(); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-wb-bg-subtle">
                <RotateCw size={14} />重新发送
              </button>
              <button type="button" role="menuitem" onClick={() => { close(); onCancelSend?.(); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-wb-danger hover:bg-wb-danger/10">
                <X size={14} />取消发送
              </button>
            </>
          ) : <>
          <button
            type="button"
            role="menuitem"
            onClick={() => { close(); onReply(); }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-wb-text-secondary hover:bg-wb-bg-subtle hover:text-wb-text-primary"
          >
            <Reply className={`h-3.5 w-3.5 ${isMe ? 'scale-x-[-1]' : ''}`} />
            回复
          </button>
          {onMention && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { close(); onMention(); }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-wb-text-secondary hover:bg-wb-bg-subtle hover:text-wb-text-primary"
            >
              <AtSign className="h-3.5 w-3.5" />
              提及
            </button>
          )}
          {canRecall && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { triggerRef.current?.focus({ preventScroll: true }); close(); onRecall?.(); }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-wb-danger hover:bg-wb-danger/10"
            >
              <Undo2 className="h-3.5 w-3.5" />
              撤回
            </button>
          )}
          </>}
        </ActionMenu>
      )}
    </div>
  );
};
