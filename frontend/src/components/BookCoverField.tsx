import { useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { formatApiErrorDetail } from '../api/client';
import { BOOK_COVER_ACCEPT, uploadBookCover } from '../utils/bookCoverUpload';
import { SafeImage } from './SafeImage';

type Props = {
  value?: string | null;
  disabled?: boolean;
  onCommit: (value: string | null, signal: AbortSignal) => void | Promise<void>;
  onBusyChange?: (busy: boolean) => void;
};

const button = 'wb-pressable inline-flex min-h-10 items-center gap-2 rounded-xl border border-wb-border-subtle px-3 text-sm font-medium hover:bg-wb-bg-subtle disabled:opacity-50';
type Attempt = { file?: File; uploaded?: string | null };

export function BookCoverField({ value, disabled, onCommit, onBusyChange }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const operation = useRef<AbortController | null>(null);
  const retry = useRef<Attempt | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  useEffect(() => () => { operation.current?.abort(); onBusyChange?.(false); }, [onBusyChange]);

  const start = async (attempt: Attempt) => {
    if (disabled || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    retry.current = attempt;
    setBusy(true);onBusyChange?.(true);
    setError('');setStatus(attempt.uploaded === undefined ? '正在处理图片…' : '正在保存封面…');
    try {
      if (attempt.uploaded === undefined && attempt.file) {
        attempt.uploaded = await uploadBookCover(attempt.file, controller.signal,
          percent => { if (!controller.signal.aborted) setStatus(`正在上传 ${percent}%`); });
      }
      controller.signal.throwIfAborted();
      setStatus('正在保存封面…');
      await onCommit(attempt.uploaded ?? null, controller.signal);
      if (!controller.signal.aborted) {
        retry.current = null;
        setStatus(attempt.uploaded ? '封面已更新' : '已移除封面');
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const err = error as { response?: {data?: {detail?: unknown}}; message?: string };
      const detail = err.response?.data?.detail;
      setError(detail ? formatApiErrorDetail(detail) : err.response ? '封面未保存，请重试。' : (err.message || '封面上传失败，请重试。'));
      setStatus('');
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!controller.signal.aborted) {setBusy(false);onBusyChange?.(false);}
    }
  };

  return (
    <div aria-label="作品封面" aria-busy={busy} className="flex min-w-0 flex-wrap items-start gap-3">
      {value && <SafeImage src={value} alt="当前作品封面" className="h-20 w-14 shrink-0 rounded-lg object-cover" />}
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap gap-2">
          <input type="file" aria-label="上传作品封面" ref={picker} accept={BOOK_COVER_ACCEPT} hidden disabled={disabled || busy}
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void start({file});
            }} />
          <button type="button" className={button} disabled={disabled || busy} onClick={() => picker.current?.click()}>
            <ImagePlus size={16} aria-hidden />{value ? '更换封面' : '选择封面'}
          </button>
          {value && <button type="button" className={button} disabled={disabled || busy} onClick={() => void start({uploaded:null})}>移除封面</button>}
          {error && retry.current && <button type="button" className={button} disabled={disabled || busy} onClick={() => retry.current && void start(retry.current)}>重试</button>}
        </div>
        {error ? <p role="alert" className="text-sm text-wb-danger">{error}</p> :
          <p role="status" className="text-xs text-wb-text-secondary">{status || 'JPG、PNG、WebP 或 GIF，推荐竖版 2:3。'}</p>}
      </div>
    </div>
  );
}
