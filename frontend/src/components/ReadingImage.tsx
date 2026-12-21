import { useRef, useState, type CSSProperties } from 'react';
import { ImageOff, RefreshCw } from 'lucide-react';
import { SafeImage } from './SafeImage';
import { thumbUrl } from '../utils/thumb';

type Dimensions = { width: number; height: number };
const recentDimensions = new Map<string, Dimensions>();
const MAX_DIMENSIONS = 120;
function remember(src: string, dimensions: Dimensions) {
  if (!dimensions.width || !dimensions.height) return;
  recentDimensions.delete(src);
  recentDimensions.set(src, dimensions);
  if (recentDimensions.size > MAX_DIMENSIONS) recentDimensions.delete(recentDimensions.keys().next().value!);
}
type Props = {
  src?: string; alt?: string; title?: string; width?: number | string; height?: number | string;
  className?: string; imageClassName?: string; maxHeight?: number | string;
  compactPreview?: boolean;
  onOpen?: (src: string, alt: string, element: HTMLElement) => void;
};
function dimensionsOf(width: Props['width'], height: Props['height']): Dimensions | null {
  const w = Number(width), h = Number(height);
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 && w <= 16000 && h <= 16000 ? { width: w, height: h } : null;
}

/** Original artwork stays sharp in reading views. Small previews may use a
 * cached site thumbnail and fall back to the original; external images are
 * not sent to the image proxy solely to obtain a thumbnail. */
export function ReadingImage(props: Props) {
  if (!props.src || typeof props.src !== 'string') return null;
  return <ReadingImageBody key={props.src} {...props} src={props.src} />;
}

function ReadingImageBody({ src, alt = '', title, width, height, className = '', imageClassName = '', maxHeight, compactPreview = false, onOpen }: Props & { src: string }) {
  const [attempt, setAttempt] = useState(0);
  const [dims, setDims] = useState<Dimensions | null>(() => recentDimensions.get(src) ?? dimensionsOf(width, height));
  const [ready, setReady] = useState(false);
  const host = useRef<HTMLSpanElement>(null);
  const local = /^\/uploads\//.test(src) && !/\.gif(?:[?#]|$)/i.test(src);
  const preview = compactPreview && local ? thumbUrl(src, 640) : src;
  // A known intrinsic ratio is reserved on retry or reopening. Old Markdown
  // without dimensions gets a modest placeholder until its image decodes.
  const ratio = dims && dims.width / dims.height;
  const frameWidth = dims && ratio ? typeof maxHeight === 'string'
    ? `min(100%, ${dims.width}px, calc(${maxHeight} * ${ratio}))`
    : Math.min(dims.width, maxHeight ? maxHeight * ratio : dims.width) : undefined;
  const style: CSSProperties = dims && ratio ? {
    width: frameWidth, maxWidth: '100%', aspectRatio: String(ratio), display: 'block', marginInline: 'auto',
  } : { display: 'block', width: '100%', minHeight: ready ? undefined : 120, marginInline: 'auto' };
  const open = () => { if (onOpen && host.current) onOpen(src, alt || '正文图片', host.current); };
  return <span ref={host} className={'wb-reading-media relative ' + className} style={style}
    data-reading-src={src} data-reading-alt={alt || '正文图片'}>
    {!ready && <span aria-hidden="true" className="absolute inset-0 rounded-xl bg-wb-bg-subtle/70 pointer-events-none" />}
    <SafeImage key={attempt} src={preview} fallbackSrc={preview !== src ? src : undefined} compatiblePreview
      alt={alt || '正文图片'} title={title}
      loading="lazy" decoding="async"
      className={'relative block mx-auto max-w-full h-auto object-contain rounded-xl ' + (onOpen ? 'cursor-zoom-in focus-visible:outline focus-visible:outline-wb-brand ' : '') + imageClassName}
      style={{ maxHeight, ...(dims && ratio ? { width: '100%', height: '100%' } : undefined) }}
      role={onOpen ? 'button' : undefined} tabIndex={onOpen ? 0 : undefined}
      aria-label={onOpen ? '放大查看' + (alt || '正文图片') : undefined}
      onClick={onOpen ? event => { event.preventDefault(); event.stopPropagation(); open(); } : undefined}
      onKeyDown={onOpen ? event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault(); event.stopPropagation(); open();
      } : undefined}
      onLoad={event => {
        const image = event.currentTarget;
        if (image.naturalWidth && image.naturalHeight) {
          const measured = { width: image.naturalWidth, height: image.naturalHeight };
          // A compact decoded derivative must not shrink known original geometry.
          setDims(current => current && compactPreview ? current : measured);
          if (!compactPreview) remember(src, measured);
        }
        setReady(true);
      }}
      fallback={<span className="relative flex min-h-[120px] h-full w-full flex-col items-center justify-center gap-2 rounded-xl border border-wb-border-subtle bg-wb-bg-subtle p-2 text-xs text-wb-text-secondary" role="status">
        <ImageOff className="h-5 w-5" aria-hidden="true" />
        <span>图片加载失败</span>
        <button type="button" className="wb-control wb-control-sm rounded-lg border border-wb-border-subtle px-3 hover:bg-wb-bg-surface" onClick={event => { event.preventDefault(); event.stopPropagation(); setReady(false); setAttempt(n => n + 1); }}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />重试
        </button>
      </span>} />
  </span>;
}
