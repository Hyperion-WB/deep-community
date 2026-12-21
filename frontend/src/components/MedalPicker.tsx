import { useEffect, useId, useState } from 'react';
import { Award } from 'lucide-react';
import { apiClient } from '../api/client';
import type { WornMedal } from '../types';
import { invalidateCommentCache } from '../utils/commentCache';
import { useToast } from './Toast';
import { Modal } from './Modal';
import { MedalIcon, WornMedals } from './MedalIcon';

type Inventory = { available: WornMedal[]; equipped: WornMedal[] };

const actionClass = 'wb-pressable rounded-capsule border border-wb-border-subtle px-3 py-1.5 text-xs font-semibold disabled:opacity-45';
const CATEGORIES: { key: string; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'egg', label: '彩蛋' },
  { key: 'normal', label: '普通' },
  { key: 'limited', label: '限时' },
  { key: 'special', label: '特殊' },
  { key: 'pet', label: '宠物' },
];

export function MedalPicker({ onSaved }: { onSaved?: (medals: WornMedal[]) => void }) {
  const toast = useToast();
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    setInventory(null);
    setQuery('');
    setCategory('all');
    setError('');
    void apiClient.get<Inventory>('/achievements/me/medals', { signal: request.signal })
      .then(({ data }) => {
        if (request.signal.aborted) return;
        setInventory(data);
        setCodes(data.equipped.map((medal) => medal.code));
      })
      .catch(() => {
        if (!request.signal.aborted) setError('勋章加载失败');
      });
    return () => request.abort();
  }, [open, retry]);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const { data } = await apiClient.put<{ equipped: WornMedal[] }>('/achievements/me/medals', { codes });
      invalidateCommentCache();
      onSaved?.(data.equipped);
      setOpen(false);
      toast.success('勋章佩戴已更新');
    } catch (err: any) {
      setError(typeof err.response?.data?.detail === 'string' ? err.response.data.detail : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  const selected = codes.flatMap((code) => inventory?.available.find((medal) => medal.code === code) ?? []);
  const available = inventory?.available ?? [];
  const categories = CATEGORIES;
  const shown = available.filter(medal =>
    (category === 'all' || medal.category === category) &&
    medal.name.toLowerCase().includes(query.trim().toLowerCase()));
  const edited = codes.join(',') !== inventory?.equipped.map((medal) => medal.code).join(',');

  return (
    <>
      <button type="button" className="wb-pressable inline-flex items-center gap-1.5 rounded-capsule border border-wb-border-subtle bg-wb-bg-subtle px-3 py-1.5 text-xs font-semibold" onClick={() => setOpen(true)}>
        <Award className="h-3.5 w-3.5" aria-hidden="true" /> <span>佩戴勋章</span>
      </button>
      <Modal open={open} labelledBy={headingId} onClose={() => { if (!saving) setOpen(false); }} widthClass="w-full max-w-lg">
        <div className="space-y-3 p-5">
          <h2 id={headingId} className="text-base font-bold">佩戴勋章</h2>
          {inventory && <>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold">已选 {codes.length}/1</span>
              <WornMedals medals={selected} showNames />
            </div>
            <p className="text-xs text-wb-text-muted">每次只能佩戴 1 枚，勋章只在个人主页展示。再次点选可卸下。</p>
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="勋章分类">
              {categories.map(item => (
                <button key={item.key} type="button" role="tab" aria-selected={category === item.key}
                  onClick={() => setCategory(item.key)}
                  className={actionClass + ' ' + (category === item.key ? 'border-wb-brand bg-wb-brand/10 text-wb-brand' : 'bg-wb-bg-surface')}>
                  {item.label}
                </button>
              ))}
            </div>
            {inventory.available.length > 12 && <input
              type="search" aria-label="搜索勋章" placeholder="搜索已获得的勋章" value={query} onChange={(event) => setQuery(event.target.value)}
              className="w-full rounded-xl border border-wb-border-subtle bg-wb-bg-page px-3 py-2 text-sm"
            />}
            {shown?.length ? <div className="flex h-[min(40dvh,320px)] flex-wrap content-start gap-2 overflow-y-auto p-0.5">
              {shown.map((medal) => {
                const active = codes.includes(medal.code);
                return <button type="button" key={medal.code} aria-pressed={active}
                  disabled={saving || (!active && codes.length === 1)}
                  onClick={() => setCodes((prev) => prev.includes(medal.code) ? [] : [medal.code])}
                  className={actionClass + ' flex items-center gap-1.5 ' + (active ? 'border-wb-brand bg-wb-brand/10 text-wb-brand' : 'bg-wb-bg-surface')}
                ><MedalIcon name={medal.icon} className="h-3.5 w-3.5 leading-none" />{medal.name}</button>;
              })}
            </div> : <p className="text-sm text-wb-text-muted">{query ? '没有匹配的勋章' : '还没有可佩戴的勋章'}</p>}
          </>}
          {!inventory && !error && <p className="text-sm text-wb-text-muted" role="status">正在加载勋章…</p>}
          {error && <div className="flex items-center gap-2 text-sm" role="alert">{error}
            {!inventory && <button type="button" className={actionClass} onClick={() => setRetry((n) => n + 1)}>重试</button>}
          </div>}
          <div className="flex justify-end gap-2">
            <button type="button" className={actionClass} disabled={saving} onClick={() => setOpen(false)}>取消</button>
            <button type="button" className={actionClass + ' bg-wb-text-primary text-wb-bg-page'} disabled={!inventory || saving || !edited} onClick={() => void save()}>
              {saving ? '保存中…' : '保存佩戴'}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
