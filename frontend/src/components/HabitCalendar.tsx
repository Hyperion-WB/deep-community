import { CustomDropdown } from './CustomDropdown';
import { useEffect, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { apiClient } from '../api/client';

type Cell = {
  day: number;
  state: 'done' | 'extra' | 'missed' | 'pending' | 'future' | 'rest';
  makeup: boolean;
};
type MonthGoal = {
  id: string; title: string; archived: boolean; days: Cell[];
  done: number; missed: number; required: number;
};
type Month = { today: string; earliest: string; month: string; goals: MonthGoal[] };
const labels = { done: '已完成', extra: '额外打卡', missed: '漏打', pending: '待打卡', future: '计划打卡', rest: '休息或自由安排' };
const control = 'wb-pressable inline-flex min-h-9 items-center justify-center rounded-xl border border-wb-border-subtle px-2 text-xs font-semibold hover:bg-wb-bg-subtle disabled:opacity-40';
const hit = (cell: Cell) => cell.state === 'done' || cell.state === 'extra';
const rate = (done: number, total: number) => total ? Math.round(done * 100 / total) + '%' : '—';

export function HabitCalendar({ revision }: { revision: number }) {
  const [month, setMonth] = useState('');
  const [data, setData] = useState<Month>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState('');
  const [day, setDay] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    apiClient.get<Month>('/habits/calendar', { params: { month: month || undefined }, signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setData(data);
        setFilter(old => data.goals.some(g => g.id === old) ? old : '');
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [month, revision, retry]);
  if (failed) return <button type="button" className={control} onClick={() => setRetry(n => n + 1)}>日历加载失败，点击重试</button>;
  if (!data) return <p role="status" className="text-sm text-wb-text-muted">正在加载打卡日历…</p>;

  const [year, m] = data.month.split('-').map(Number);
  const current = data.today.slice(0, 7);
  const today = data.month === current ? Number(data.today.slice(-2)) : 0;
  const offset = (new Date(year, m - 1, 1).getDay() + 6) % 7;
  const count = new Date(year, m, 0).getDate();
  const selected = day || today || count;
  const rows = data.goals.filter(g => !filter || filter === g.id);
  const cells = Array.from({ length: count }, () => [] as (Cell & { title: string; id: string })[]);
  for (const row of rows) {
    for (const item of row.days) cells[item.day - 1].push({ ...item, title: row.title, id: row.id });
  }
  const total = rows.reduce((sum, g) => sum + g.required, 0);
  const done = rows.reduce((sum, g) => sum + g.done, 0);
  const missed = rows.reduce((sum, g) => sum + g.missed, 0);
  const days = cells.filter(list => list.some(hit)).length;
  const jump = (delta: number) => {
    setMonth(delta ? new Date(Date.UTC(year, m - 1 + delta, 1)).toISOString().slice(0, 7) : '');
    setDay(0);
  };

  return <section aria-label="打卡日历和月度总结" className="space-y-4 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-3 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 font-bold"><CalendarDays size={18} className="text-wb-brand" />打卡日历</h2>
      <CustomDropdown ariaLabel="日历目标" size="sm" className="sm:max-w-56"
        value={filter} onChange={setFilter} options={[{ value: '', label: '全部目标' },
          ...data.goals.map(g => ({ value: g.id, label: g.title + (g.archived ? '（已归档）' : '') }))]} />
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <button className={control} aria-label="上个月" disabled={data.month <= data.earliest} onClick={() => jump(-1)}><ChevronLeft size={16} /></button>
      <strong className="text-sm tabular-nums">{year} 年 {m} 月</strong>
      <button className={control} aria-label="下个月" disabled={data.month >= current} onClick={() => jump(1)}><ChevronRight size={16} /></button>
      <button className={control + ' ml-auto'} onClick={() => jump(0)}>今天</button>
    </div>
    <div key={data.month + filter} className="discovery-enter space-y-3">
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {Array.from('一二三四五六日', week => <span key={week} className="py-1 text-wb-text-muted">{week}</span>)}
        {Array.from({ length: offset }, (_, i) => <span key={'empty' + i} />)}
        {cells.map((list, index) => {
          const date = index + 1;
          const filled = list.filter(hit).length;
          const missing = list.some(c => c.state === 'missed');
          const pending = list.some(c => c.state === 'pending');
          const status = missing ? filled ? '部分完成' : '漏打' : pending ? '待打卡' : filled ? '已完成' : '无到期任务';
          const tone = missing ? filled ? 'bg-wb-warn/15 text-wb-warn' : 'bg-wb-danger/10 text-wb-danger'
            : pending ? 'bg-wb-brand/10 text-wb-brand' : filled ? 'bg-wb-success/15 text-wb-success' : 'text-wb-text-muted';
          return <button key={date} aria-pressed={date === selected} aria-current={date === today ? 'date' : undefined}
            aria-label={`${m}月${date}日 ${status}，打卡${filled}项`} onClick={() => setDay(date)}
            className={`wb-pressable grid min-h-11 place-content-center rounded-xl font-semibold tabular-nums ${tone} ${selected === date ? 'ring-2 ring-inset ring-wb-brand' : ''}`}>
            <span>{date}</span><span className="text-[10px]">{missing ? filled ? '部分' : '漏' : pending ? '待' : filled ? '✓' : date === today ? '今' : '·'}</span>
          </button>;
        })}
      </div>
      <div className="rounded-xl bg-wb-bg-subtle p-3 text-xs" aria-live="polite">
        <strong>{m} 月 {selected} 日{selected === today ? ' · 今天' : ''}</strong>
        {!cells[selected - 1]?.length && <span className="ml-2 text-wb-text-muted">当天没有目标</span>}
        {cells[selected - 1]?.map(c => <div key={c.id} className="mt-2 flex justify-between gap-2">
          <span className="min-w-0 break-words">{c.title}</span>
          <span className={`shrink-0 ${c.state === 'missed' ? 'text-wb-danger' : 'text-wb-text-secondary'}`}>{c.makeup ? '补卡 · ' : ''}{labels[c.state]}</span>
        </div>)}
      </div>
      <h3 className="pt-1 font-semibold">月度总结</h3>
      <div className="grid grid-cols-3 gap-2">
        {[['完成率', rate(done, total)], ['坚持天数', days + ' 天'], ['漏打次数', missed + ' 次']].map(([label, value]) =>
          <div key={label} className="rounded-xl bg-wb-brand/5 px-1 py-3 text-center">
            <strong className="block text-lg tabular-nums text-wb-brand">{value}</strong>
            <span className="text-xs text-wb-text-secondary">{label}</span>
          </div>)}
      </div>
      {rows.map(g => <div key={g.id}>
        <div className="mb-1 flex justify-between gap-2 text-xs">
          <span className="min-w-0 break-words">{g.title}{g.archived && ' · 已归档'}</span>
          <span className="shrink-0 tabular-nums">{g.done} / {g.required} 次 · {rate(g.done, g.required)}</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-wb-bg-subtle">
          <div className="h-full rounded-full bg-wb-brand transition-[width] duration-300" style={{ width: g.required ? rate(g.done, g.required) : '0%' }} />
        </div>
      </div>)}
      <p className="text-xs leading-5 text-wb-text-muted">完成率按已完成与截至当天应打卡的次数计算。补卡计入个人记录，额外打卡只增加坚持天数。同一天打卡多次只算一天。</p>
    </div>
  </section>;
}
