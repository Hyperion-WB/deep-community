import './FortuneScene.css';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Share2, Sparkles, X } from 'lucide-react';
import { apiClient } from '../api/client';
import { useDialogA11y } from '../hooks/useDialogA11y';
import type { GroupChatMessage } from '../types';

const tiers = ['great', 'good', 'mild', 'steady', 'rest'] as const;

interface FortuneCardData {
  tier: typeof tiers[number];
  label: string;
  grade: string;
  stars: number;
  icon: string;
  wish: string;
  quote: string;
  lucky: string;
  date: string;
}

interface OwnFortune extends FortuneCardData {
  draw_id: string;
  occurrence: number;
  shared?: boolean;
}

interface DailyState {
  draws: OwnFortune[];
  remaining: number;
  ring_tier: string | null;
}

interface Props {
  roomId: string;
  roomName: string;
  canDraw: boolean;
  shared?: { card: FortuneCardData; author: string };
  onClose: () => void;
  onShared: (message?: GroupChatMessage) => void;
  onDrawn: (result: unknown) => void;
}

export function readFortuneCard(content: string): FortuneCardData | null {
  try {
    const value = JSON.parse(content);
    if (!value || !tiers.includes(value.tier)) return null;
    if (['label', 'grade', 'icon', 'wish', 'quote', 'lucky', 'date'].some(key => typeof value[key] !== 'string')) return null;
    if (!Number.isInteger(value.stars) || value.stars < 1 || value.stars > 5) return null;
    return value;
  } catch {
    return null;
  }
}

export function FortuneMessageCard({ content, onOpen }: { content: string; onOpen: () => void }) {
  const result = readFortuneCard(content);
  if (!result) return <span>每日求签</span>;
  return (
    <button type="button" onClick={event => { event.stopPropagation(); onOpen(); }}
      className="lot-slip wb-no-hotspot" data-tier={result.tier} aria-label={`查看每日求签 · ${result.label} · ${result.grade}`}>
      <FortuneScene result={result} />
      <span className="lot-quote">{result.quote || result.wish}</span>
      <span className="lot-bottom"><span>{result.lucky || result.date}</span><b>查看签文<ChevronRight size={15} /></b></span>
    </button>
  );
}

function FortuneScene({ result }: { result: FortuneCardData }) {
  return <span className="lot-scene">
    <span className="lot-name">每日求签</span>
    <strong>{result.label}</strong>
    <span className="lot-grade">{result.grade}<span aria-label={result.stars + ' 星'}>{'★'.repeat(result.stars)}</span></span>
  </span>;
}

function FortuneReading({ result }: { result: FortuneCardData }) {
  return <div className="lot-slip lot-reading" data-tier={result.tier}>
    <FortuneScene result={result} />
    <p className="lot-wish">{result.wish}</p>
    <p className="lot-quote">{result.quote}</p>
    <div className="lot-bottom"><b>{result.lucky}</b><span>{result.date}</span></div>
  </div>;
}

const primary = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-wb-text-primary px-3.5 text-sm font-semibold text-wb-bg-page hover:opacity-90 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-wb-brand';
const secondary = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-wb-border-subtle px-3.5 text-sm font-semibold text-wb-text-primary hover:bg-wb-bg-subtle disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-wb-brand';

function failureText(error: unknown, fallback: string) {
  const detail = (error as { response?: { data?: { detail?: unknown } } } | null)?.response?.data?.detail;
  return typeof detail === 'string' ? detail : fallback;
}

export function DailyFortune({ roomId, roomName, canDraw, shared, onClose, onShared, onDrawn }: Props) {
  const dialogRef = useDialogA11y(true, onClose, 300);
  const [viewShared, setViewShared] = useState(Boolean(shared));
  const [state, setState] = useState<DailyState | null>(null);
  const [selection, setSelection] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState<'draw' | 'share' | null>(null);
  const inFlight = useRef(false);
  const lifetime = useRef<AbortController | null>(null);
  const base = `/chat/groups/${roomId}/fortune`;

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (viewShared || !canDraw) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    apiClient.get<DailyState>(`${base}/today`, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setState(data); })
      .catch(error => { if (!controller.signal.aborted) setError(failureText(error, '今天的签加载失败')); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [base, canDraw, retry, viewShared]);

  const selected = state?.draws.find(draw => draw.draw_id === selection) ?? state?.draws.at(-1);

  const act = async (kind: NonNullable<typeof busy>, run: (signal: AbortSignal) => Promise<void>) => {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || inFlight.current) return;
    inFlight.current = true;
    setBusy(kind);
    setError('');
    setNotice('');
    try {
      await run(signal);
    } catch (error) {
      if (!signal.aborted) setError(failureText(error, { draw: '求签失败', share: '分享失败' }[kind]));
    } finally {
      inFlight.current = false;
      if (!signal.aborted) setBusy(null);
    }
  };

  const draw = () => act('draw', async signal => {
    const { data } = await apiClient.post<OwnFortune & { remaining: number }>(base, null, { signal });
    if (signal.aborted) return;
    setState(current => ({
      draws: [...(current?.draws || []).filter(item => item.date === data.date && item.draw_id !== data.draw_id), data],
      remaining: data.remaining,
      ring_tier: current?.draws.some(item => item.date === data.date) ? current.ring_tier : null,
    }));
    setSelection(data.draw_id);
    onDrawn(data);
  });

  const share = () => selected && act('share', async signal => {
    const { data } = await apiClient.post<{ message?: GroupChatMessage }>(`${base}/${selected.draw_id}/share`, null, { signal });
    if (signal.aborted) return;
    setState(current => current && ({
      ...current, draws: current.draws.map(item => item.draw_id === selected.draw_id ? { ...item, shared: true } : item),
    }));
    setNotice(`已分享到「${roomName}」`);
    onShared(data.message);
  });

  return createPortal(
    <div className="fixed inset-0 z-[10010] flex items-center justify-center bg-black/55 p-3 sm:p-6" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="每日求签" tabIndex={-1}
        onClick={event => event.stopPropagation()}
        className="max-h-[min(90dvh,42rem)] w-full max-w-md space-y-4 overflow-y-auto overscroll-contain rounded-2xl border border-wb-border-subtle bg-wb-bg-elevated p-4 shadow-xl sm:p-5">
        <header className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-bold text-wb-text-primary"><Sparkles size={18} className="text-wb-brand" aria-hidden="true" />每日求签</h2>
            <p className="mt-1 break-words text-xs text-wb-text-secondary">{viewShared && shared ? `${shared.author} 分享于 ${shared.card.date}` : roomName}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭每日求签" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-wb-text-secondary hover:bg-wb-bg-subtle"><X size={18} /></button>
        </header>
        {viewShared && shared ? <>
          <FortuneReading result={shared.card} />
          {canDraw ? <button type="button" className={primary} onClick={() => setViewShared(false)}>去抽我的签 <ChevronRight size={16} aria-hidden="true" /></button> :
            <p className="text-sm text-wb-text-secondary">加入本群后可以抽取自己的签。</p>}
        </> : <>
          {loading && <p role="status" className="text-sm text-wb-text-secondary">正在加载今天的签…</p>}
          {!!state && !loading && <>
            {state.draws.length > 1 && <div className="flex gap-2" role="group" aria-label="今天抽到的签">
              {state.draws.map(item => <button key={item.draw_id} type="button" disabled={busy !== null} aria-pressed={selected?.draw_id === item.draw_id}
                className={selected?.draw_id === item.draw_id ? primary : secondary} onClick={() => { setSelection(item.draw_id); setNotice(''); setError(''); }}>第 {item.occurrence} 签</button>)}
            </div>}
            {selected ? <>
              <FortuneReading result={selected} />
              <div className="flex flex-wrap gap-2">
                <button type="button" className={secondary} onClick={() => void share()} disabled={busy !== null || selected.shared}>
                  <Share2 size={15} aria-hidden="true" />{busy === 'share' ? '分享中…' : selected.shared ? '已分享至本群' : '分享到本群'}
                </button>
              </div>
              
            </> : <p className="text-sm text-wb-text-secondary">抽取今天的签，看看签文与今日运势。</p>}
            <div className="flex flex-wrap items-center gap-2 border-t border-wb-border-subtle pt-3">
              {state.remaining > 0 && <button type="button" className={primary} onClick={() => void draw()} disabled={busy !== null}>{busy === 'draw' ? '求签中…' : selected ? '再抽一签' : '抽我的签'}</button>}
              <p className="text-xs text-wb-text-secondary">{state.remaining ? `今天还可抽 ${state.remaining} 次` : '今天两次机会已用完'}</p>
            </div>
          </>}
          {error && <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-sm text-wb-danger">{error}</p>
            <button type="button" className={secondary} disabled={busy !== null} onClick={() => setRetry(value => value + 1)}>刷新我的签</button>
          </div>}
          {notice && <p role="status" className="text-sm text-wb-success">{notice}</p>}
        </>}
      </div>
    </div>, document.body,
  );
}
