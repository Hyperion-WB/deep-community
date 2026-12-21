import { useEffect, useRef, useState } from 'react';
import { ImagePlus, UserRound } from 'lucide-react';

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
const button = 'wb-pressable inline-flex min-h-10 items-center gap-1.5 rounded-capsule border border-wb-border-subtle px-3 py-1.5 text-xs font-semibold text-wb-text-primary disabled:opacity-50';

export function useAIAvatarDraft() {
  const [file, setFile] = useState<File | null>(null);
  const [clear, setClear] = useState(false);
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  const [decoded, setDecoded] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!file) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const url = preview && preview.file === file ? preview.url : '';
  const reset = () => { setFile(null); setClear(false); setDecoded(''); setError(''); };
  const choose = (candidate: File) => {
    if (!ACCEPT.split(',').includes(candidate.type)) {
      setError('请选择 PNG、JPEG、WebP 或 GIF 图片。');
    } else if (!candidate.size || candidate.size > MAX_BYTES) {
      setError('请选择大于 0 且不超过 5 MiB 的图片。');
    } else {
      setFile(candidate); setClear(false); setDecoded(''); setError('');
    }
  };
  return {
    file, clear, url, error, choose, reset,
    remove: () => { reset(); setClear(true); },
    markReady: (source: string) => { if (source === url) setDecoded(source); },
    markFailed: (source: string) => { if (source === url) { reset(); setError('图片无法预览，请重新选择。'); } },
    dirty: file !== null || clear, ready: !file || (!!url && decoded === url),
  };
}

export function AIAvatarDraft({ draft, saved, disabled, label }: {
  draft: ReturnType<typeof useAIAvatarDraft>; saved: string | null; disabled: boolean; label: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [failedSaved, setFailedSaved] = useState('');
  const pending = draft.file !== null;
  const src = draft.clear ? '' : pending ? draft.url : saved && saved !== failedSaved ? saved : '';
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-wb-border-subtle bg-wb-bg-page p-3">
      <div className="inline-grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-full border border-wb-border-subtle bg-wb-bg-surface">
        {src ? <img key={src} src={src} alt={label + '头像预览'} className="h-full w-full object-cover"
          onLoad={() => { if (pending) draft.markReady(src); }}
          onError={() => pending ? draft.markFailed(src) : setFailedSaved(src)} /> :
          <UserRound aria-hidden="true" className="h-6 w-6 text-wb-text-muted" />}
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <p role="status" className="break-all text-xs text-wb-text-secondary">
          {pending ? (draft.ready ? '待保存：' + draft.file?.name : '正在读取预览…') :
            draft.clear ? '将恢复默认头像，保存后生效。' : saved && failedSaved === saved ? '原头像无法载入，可换一张。' :
            '选图后可预览，点击保存才会上传。'}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={disabled} onClick={() => input.current?.click()}>
            <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" /> 选择头像
          </button>
          <input ref={input} type="file" accept={ACCEPT} hidden disabled={disabled} aria-label={label + '头像文件'}
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) draft.choose(file);
            }} />
          {draft.dirty && <button type="button" className={button} disabled={disabled} onClick={draft.reset}>取消更换</button>}
          {saved && !draft.clear && <button type="button" className={button} disabled={disabled} onClick={draft.remove}>恢复默认头像</button>}
        </div>
        {draft.error && <p role="alert" className="text-xs text-wb-danger">{draft.error}</p>}
      </div>
    </div>
  );
}
