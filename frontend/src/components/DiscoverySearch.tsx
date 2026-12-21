import { useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import './DiscoverySearch.css';

export function DiscoverySearch({ placeholder, onSearch, initialValue = '' }: {
  initialValue?: string;
  placeholder: string; onSearch: (value: string) => void;
}) {
  const [text, setText] = useState(initialValue);
  const field = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  return <form role="search" className="wb-discovery-search flex min-w-0 flex-1 items-center gap-2 rounded-2xl border border-wb-border-subtle bg-wb-bg-page py-1 pl-3 pr-1 focus-within:border-wb-brand"
    onSubmit={event => {
      event.preventDefault();
      if (composing.current) return;
      onSearch(text.trim());
      if (window.matchMedia('(pointer: coarse)').matches) field.current?.blur();
    }}>
    <Search size={16} className="shrink-0 text-wb-text-muted" />
    <input ref={field} onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; }} aria-label={placeholder} placeholder={placeholder} value={text} maxLength={60} enterKeyHint="search"
      className="min-w-0 flex-1 bg-transparent text-sm outline-none [@media(pointer:coarse)]:text-base" onChange={event => {
        setText(event.target.value);
        if (!event.target.value.trim()) onSearch('');
      }} />
    {text && <button type="button" aria-label="清空搜索" className="wb-control wb-control-icon text-wb-text-muted" onClick={() => {
      setText(''); onSearch(''); field.current?.focus();
    }}><X size={15} /></button>}
    <button type="submit" className="wb-control wb-pressable shrink-0 bg-wb-text-primary px-4 text-sm font-semibold text-wb-bg-page">搜索</button>
  </form>;
}
