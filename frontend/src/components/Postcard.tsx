import { createContext, useContext, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import './GroupPostcard.css';

// Text presentations share the original actions without mounting artwork or animation.
export const CardStyle = createContext<string | null>(null);

type Face = {
  scene: 'link' | 'chain' | 'feihua' | 'result' | 'poetry-result' | 'dice' | 'poll' | 'article' | 'checkin' | 'fortune' | 'notice' | 'apology' | 'harvest' | 'fireworks';
  label: string;
  title: string;
  art?: ReactNode;
  note?: string;
  meta?: string;
  action?: string;
  onOpen?: () => void;
  href?: string;
  tooltip?: string;
  disabled?: boolean;
  actionOnly?: boolean;
};

export function Postcard({ scene, label, title, art, note, meta, action, onOpen, href, tooltip, disabled, actionOnly }: Face) {
  const style = useContext(CardStyle);
  const prefix = style === 'vscode' ? '// ' : style === 'idea' ? 'INFO  ' : style === 'terminal' ? '> '
    : style === 'word' ? '批注 · ' : style === 'ppt' ? '备注 · ' : '';
  const detail = style ? [title, meta !== title && scene !== 'link' && meta, scene !== 'article' && note]
    .filter(Boolean).join(' · ').replace(/\s+/g, ' ') : '';
  const body = style ? <>
    <span className="opacity-70">{prefix}{style === 'excel' ? label + ' ｜ ' : '[' + label + '] '}</span>
    <span>{detail.length > 88 ? detail.slice(0, 88) + '…' : detail}</span>
    {actionOnly && onOpen && <button type="button" disabled={disabled} className="ml-2 underline"
      onClick={event => { event.stopPropagation(); onOpen(); }}>{action}</button>}
  </> : <>
    <span className="gpc-scene">
      {art && <span className="gpc-stamp" aria-hidden="true">{art}</span>}
      <span className="gpc-title"><small>{label}</small><strong>{title}</strong></span>
    </span>
    {note && <span className="gpc-note">{note}</span>}
    {(meta || action) && <span className="gpc-foot">
      <span>{meta}</span>
      {actionOnly && onOpen ? <button type="button" className="wb-no-hotspot" disabled={disabled}
        onClick={event => { event.stopPropagation(); onOpen(); }}>{action}</button> : action && <b>{action}<ArrowUpRight size={14} aria-hidden="true" /></b>}
    </span>}
  </>;
  const shared = {
    className: style ? 'wb-no-hotspot inline max-w-full break-words text-left text-inherit hover:underline' : 'gpc wb-no-hotspot',
    'data-scene': scene,
    title: tooltip || (style ? [detail, action].filter(Boolean).join(' · ') : undefined),
  };
  if (href) return <a {...shared} href={href} onClick={e => {
    e.stopPropagation();
    if (onOpen && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { e.preventDefault(); onOpen(); }
  }}>{body}</a>;
  return onOpen && !actionOnly ? <button {...shared} type="button" disabled={disabled} onClick={e => {
    e.stopPropagation();
    onOpen();
  }}>{body}</button> : <span {...shared}>{body}</span>;
}
