import React, { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, Clock3, Cpu, Database, Eye, FileText, Gauge, HardDrive, RefreshCw, Server, Users, Wifi, WifiOff } from 'lucide-react';
import { apiClient, formatApiErrorDetail } from '../api/client';
import { CustomDropdown } from './CustomDropdown';

interface OpsToday {
  pv: number; uv: number; api_requests: number; api_errors: number; api_slow: number; avg_ms: number;
}
interface Job { id: string; next_run: string | null }
interface OpsSystem {
  uptime_seconds: number;
  host_mem_total_mb: number; host_mem_available_mb: number;
  host_swap_total_mb: number; host_swap_free_mb: number;
  container_mem_limit_mb: number | null; container_mem_used_mb: number | null;
  cpu_count: number; load_avg: number[];
  disk_total_gb: number | null; disk_used_gb: number | null; disk_percent: number | null; db_size_mb: number | null;
  redis_ok: boolean; scheduler_running: boolean; scheduler_jobs: Job[];
}
interface OpsOverview {
  day: string; today: OpsToday;
  totals: { users: number; posts: number; comments: number; pending_reports: number };
  system: OpsSystem; generated_at: string;
}
interface TrendPoint extends OpsToday { day: string }
interface TopPage { path: string; pv: number }
type Metric = 'pv' | 'uv' | 'api_requests';
type SignalTone = 'neutral' | 'good' | 'warn' | 'danger';

const RANGE_OPTIONS = [7, 14, 30].map((value) => ({ value, label: `近 ${value} 天` }));
const METRIC_OPTIONS = [
  { value: 'pv', label: '访问量 PV' },
  { value: 'api_requests', label: '接口请求' },
  { value: 'uv', label: '单日独立访客 UV' },
];
const panel = 'min-w-0 rounded-3xl border border-wb-border-subtle bg-wb-bg-surface p-4 shadow-card md:p-5';
const control = 'wb-pressable inline-flex items-center justify-center gap-1.5 rounded-capsule border border-wb-border-subtle bg-wb-bg-subtle px-3 py-1.5 text-xs font-semibold text-wb-text-primary hover:border-wb-border-strong disabled:opacity-50';
const muted = 'text-xs leading-relaxed text-wb-text-muted';
const tones: Record<SignalTone, string> = {
  neutral: 'text-wb-text-secondary', good: 'text-wb-success', warn: 'text-wb-warn', danger: 'text-wb-danger',
};

const num = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const known = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const positive = (n: unknown): n is number => known(n) && n > 0;
function formatNumber(value?: number | null, suffix = '') {
  return known(value) ? `${num.format(value)}${suffix}` : '—';
}

function formatUptime(value?: number) {
  if (!known(value)) return '未采集';
  const d = Math.floor(value / 86400);
  const h = Math.floor((value % 86400) / 3600);
  const m = Math.floor((value % 3600) / 60);
  return d > 0 ? `${d} 天 ${h} 小时` : h > 0 ? `${h} 小时 ${m} 分` : `${m} 分钟`;
}

function formatClock(value: string | number | null | undefined, date = false) {
  if (value == null) return '—';
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) return '—';
  const format = { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false } as const;
  return date ? time.toLocaleString('zh-CN', { ...format, year: 'numeric', month: '2-digit', day: '2-digit' }) : time.toLocaleTimeString('zh-CN', format);
}

type Snapshot<T> = { data: T; days?: number; fetchedAt: number };
type RequestState<T> = { key: string; snapshot?: Snapshot<T>; error?: string };
const validOverview = (data: OpsOverview) => !!(data?.today && data?.totals && data?.system && data?.day);
const validTrend = (data: TrendPoint[]) => Array.isArray(data) && data.every((row) => row && typeof row.day === 'string');
const validPages = (data: TopPage[]) => Array.isArray(data) && data.every((row) => row && typeof row.path === 'string' && known(row.pv));

function useOpsSection<T>(
  endpoint: string, label: string, refreshId: number, validate: (data: T) => boolean, days?: number, limit?: number,
) {
  const [retryId, setRetryId] = useState(0);
  const key = `${days ?? 'now'}/${refreshId}/${retryId}`;
  const [state, setState] = useState<RequestState<T>>({ key: '' });
  useEffect(() => {
    const controller = new AbortController();
    apiClient.get<T>(`/admin/ops/${endpoint}`, {
      params: days ? { days, limit } : undefined,
      signal: controller.signal,
    }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (!validate(data)) {
        setState((previous) => ({ ...previous, key, error: `${label}返回了无法读取的数据` }));
        return;
      }
      setState({ key, snapshot: { data, days, fetchedAt: Date.now() } });
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      const message = detail ? formatApiErrorDetail(detail) : `${label}暂时无法加载`;
      setState((previous) => ({ ...previous, key, error: message }));
    });
    return () => controller.abort();
  }, [endpoint, label, validate, days, key, limit]);

  const busy = state.key !== key;
  return {
    snapshot: state.snapshot,
    busy,
    error: busy ? undefined : state.error,
    showingPreviousDays: !!state.snapshot && state.snapshot.days !== days,
    retry: () => setRetryId((id) => id + 1),
  };
}

function SectionStatus({ section }: { section: ReturnType<typeof useOpsSection<unknown>> }) {
  return (
    <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs" aria-live="polite">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-wb-text-muted">
        {section.snapshot && <span>最近成功 {formatClock(section.snapshot.fetchedAt, true)}</span>}
        {section.busy && <span>{section.showingPreviousDays ? '正在加载所选范围，仍显示上一范围' : section.snapshot ? '更新中 · 保留上一份数据' : '正在加载…'}</span>}
        {section.error && <span role="alert" className="inline-flex max-w-full items-center gap-1 text-wb-warn">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{section.error}{section.snapshot ? ' · 正显示上次成功数据' : ''}</span>
        </span>}
      </div>
      {section.error && <button type="button" className={control} onClick={section.retry}>重试</button>}
    </div>
  );
}

function Heading({ icon: Icon, children }: { icon: React.ElementType; children: React.ReactNode }) {
  return <h3 className="flex items-center gap-2 text-sm font-semibold text-wb-text-primary"><Icon className="h-4 w-4 shrink-0 text-wb-brand" aria-hidden="true" />{children}</h3>;
}

function StatCard({ icon: Icon, label, value, hint, tone = 'neutral' }: {
  icon: React.ElementType; label: string; value: React.ReactNode; hint: string; tone?: SignalTone;
}) {
  return (
    <div className="min-w-0 space-y-1.5 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-3 shadow-card sm:p-4">
      <div className="flex items-center justify-between gap-1">
        <span className="text-xs font-medium text-wb-text-muted">{label}</span>
        <Icon className={`h-3.5 w-3.5 shrink-0 ${tone === 'neutral' ? 'text-wb-brand' : tones[tone]}`} aria-hidden="true" />
      </div>
      <div className="break-words font-mono text-lg font-bold leading-tight text-wb-text-primary">{value}</div>
      <p className="text-xs leading-relaxed text-wb-text-muted">{hint}</p>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex min-w-0 flex-wrap items-center justify-between gap-1 border-b border-wb-border-subtle/60 py-2 last:border-0">
    <dt className="text-xs text-wb-text-muted">{label}</dt>
    <dd className="min-w-0 break-words text-right font-mono text-xs font-medium text-wb-text-primary">{value}</dd>
  </div>;
}

function classifyUsage(percent: number | null): { detail: string; tone: SignalTone } {
  if (!known(percent)) return { detail: '未采集', tone: 'neutral' };
  if (percent >= 90) return { detail: '余量紧张', tone: 'danger' };
  if (percent >= 80) return { detail: '占用偏高', tone: 'warn' };
  return { detail: '余量正常', tone: 'good' };
}

function ResourceMeter({ title, used, total, percent, unit, note }: {
  title: string; used?: number | null; total?: number | null; percent?: number | null; unit: string; note: string;
}) {
  const measured = positive(total) && known(used);
  const value = measured ? Math.max(0, Math.min(100, known(percent) ? percent : (used / total) * 100)) : null;
  const { detail, tone } = classifyUsage(value);
  const color = tone === 'danger' ? 'bg-wb-danger' : tone === 'warn' ? 'bg-wb-warn' : 'bg-wb-brand/65';
  return <div className="min-w-0 space-y-1.5 rounded-2xl border border-wb-border-subtle px-3 py-2.5">
    <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
      <span className="font-semibold text-wb-text-primary">{title}</span>
      <span className={tones[tone]}>{detail}</span>
    </div>
    {known(value) ? <>
      <div role="meter" aria-label={title} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-wb-bg-subtle">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${value}%` }} />
      </div>
      <div className="flex flex-wrap justify-between gap-1 font-mono text-xs text-wb-text-secondary">
        <span>已用 {formatNumber(used)} / {formatNumber(total)} {unit}</span><span>{formatNumber(value, '%')}</span>
      </div>
    </> : <p className={muted}>{known(used) && !positive(total) ? `已用 ${formatNumber(used)} ${unit}，无可用配额数据` : '容量或占用未返回，不记为 0。'}</p>}
    <p className={muted}>{note}</p>
  </div>;
}

function jobState(job: Job, generatedAt: string) {
  const next = job.next_run ? Date.parse(job.next_run) : NaN;
  const reference = Date.parse(generatedAt);
  return !Number.isFinite(next) ? 'unknown' : Number.isFinite(reference) && next + 60000 < reference ? 'late' : 'scheduled';
}

function ratio(part: number, total: number) {
  return positive(total) && known(part) ? formatNumber(part / total * 100, '%') : '—';
}

export const OpsDashboard: React.FC = () => {
  const [range, setRange] = useState(14);
  const [metric, setMetric] = useState<Metric>('pv');
  const [refreshId, setRefreshId] = useState(0);

  const overviewStatus = useOpsSection('overview', '运行概览', refreshId, validOverview);
  const trendStatus = useOpsSection('trend', '访问走势', refreshId, validTrend, range);
  const topStatus = useOpsSection('top-pages', '热门页面', refreshId, validPages, range, 10);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setRefreshId((id) => id + 1);
    }, 60000);
    return () => window.clearInterval(timer);
  }, []);

  const overview = overviewStatus.snapshot?.data;
  const today = overview?.today;
  const totals = overview?.totals;
  const system = overview?.system;
  const trend = trendStatus.snapshot?.data;
  const topPages = topStatus.snapshot?.data;
  const latest = Math.max(...[overviewStatus, trendStatus, topStatus].map(({ snapshot }) => snapshot?.fetchedAt ?? 0));
  const busiest = useMemo(() => trend?.reduce<TrendPoint | undefined>((best, item) => !best || item.uv > best.uv ? item : best, undefined), [trend]);
  const chartData = useMemo(() => {
    const max = Math.max(1, ...(trend ?? []).map((p) => known(p[metric]) ? p[metric] : 0));
    return (trend ?? []).map((p) => ({ ...p, height: known(p[metric]) && p[metric] > 0 ? Math.max(2, Math.round(p[metric] / max * 100)) : 0 }));
  }, [trend, metric]);
  const sums = useMemo(() => {
    const sum = (key: 'pv' | 'api_requests' | 'api_errors' | 'api_slow') => (trend ?? []).reduce((acc, item) => acc + (known(item[key]) ? item[key] : 0), 0);
    return { pv: sum('pv'), api: sum('api_requests'), errors: sum('api_errors'), slow: sum('api_slow') };
  }, [trend]);
  const jobs = system?.scheduler_jobs ?? [];
  const lateCount = overview ? jobs.filter((job) => jobState(job, overview.generated_at) === 'late').length : 0;
  const unknownJobs = overview ? jobs.filter((job) => jobState(job, overview.generated_at) === 'unknown').length : 0;
  const redisTone: SignalTone = system?.redis_ok === true ? 'good' : system?.redis_ok === false ? 'danger' : 'neutral';
  const schedulerTone: SignalTone = system?.scheduler_running === true ? lateCount || unknownJobs || !jobs.length ? 'warn' : 'good' : system?.scheduler_running === false ? 'warn' : 'neutral';
  const hostMemUsed = positive(system?.host_mem_total_mb) && known(system.host_mem_available_mb) && system.host_mem_available_mb <= system.host_mem_total_mb
    ? system.host_mem_total_mb - system.host_mem_available_mb : null;
  const topMax = Math.max(1, ...(topPages ?? []).map((row) => row.pv));

  return (
    <div className="min-w-0 space-y-4">
      <section className={`${panel} space-y-3`} aria-label="运维概览">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <Heading icon={Activity}>站点运维</Heading>
            <p className={muted}>{latest ? `本页最近收到数据：${formatClock(latest, true)}` : '等待首次取数'} · 前台每 60 秒更新</p>
          </div>
          <button type="button" className={control} onClick={() => setRefreshId((id) => id + 1)}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />刷新全部
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <StatCard icon={Eye} label="今日访问量 PV" value={formatNumber(today?.pv)} hint={overview ? `业务日 ${overview.day}（UTC+8）` : '等待今日数据'} />
          <StatCard icon={Users} label="今日独立访客 UV" value={formatNumber(today?.uv)} hint="当天按 IP 与浏览器标识去重，并非登录人数" />
          <StatCard icon={Activity} label="今日接口请求" value={formatNumber(today?.api_requests)} hint={today ? `慢请求 ${formatNumber(today.api_slow)} 次` : '尚未获取慢请求数'} />
          <StatCard icon={Gauge} label="平均响应耗时" value={positive(today?.api_requests) ? formatNumber(today?.avg_ms, ' ms') : '—'}
            hint={today ? `错误 ${formatNumber(today.api_errors)} 次 · ${ratio(today.api_errors, today.api_requests)}` : '尚未获取错误数'} tone={positive(today?.api_errors) ? 'warn' : 'neutral'} />
        </div>
        <SectionStatus section={overviewStatus} />
      </section>

      <section className={`${panel} space-y-3`} aria-label="访问走势">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Heading icon={Activity}>访问与接口走势</Heading>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <CustomDropdown ariaLabel="查询范围" value={range} onChange={(value) => setRange(Number(value))} options={RANGE_OPTIONS} size="sm" />
            <CustomDropdown ariaLabel="走势图指标" value={metric} onChange={(value) => setMetric(value as Metric)} options={METRIC_OPTIONS} size="sm" />
          </div>
        </div>
        {trendStatus.snapshot && <p className={muted}>当前图表：近 {trendStatus.snapshot.days} 天{trendStatus.showingPreviousDays ? `（已选择近 ${range} 天）` : ''}</p>}
        {positive(trend?.length) && <dl className="flex flex-wrap gap-2 text-xs">
          <div className="rounded-xl bg-wb-bg-subtle px-3 py-2"><dt className="text-wb-text-muted">累计 PV</dt><dd className="font-mono font-semibold text-wb-text-primary">{formatNumber(sums.pv)}</dd></div>
          <div className="rounded-xl bg-wb-bg-subtle px-3 py-2"><dt className="text-wb-text-muted">单日 UV 峰值</dt><dd className="font-mono font-semibold text-wb-text-primary">{formatNumber(busiest?.uv)} {positive(busiest?.uv) ? <small className="text-wb-text-muted">{busiest?.day.slice(5)}</small> : null}</dd></div>
          <div className="rounded-xl bg-wb-bg-subtle px-3 py-2"><dt className="text-wb-text-muted">累计接口请求</dt><dd className="font-mono font-semibold text-wb-text-primary">{formatNumber(sums.api)}</dd></div>
          <div className="rounded-xl bg-wb-bg-subtle px-3 py-2"><dt className="text-wb-text-muted">接口错误率</dt><dd className="font-mono font-semibold text-wb-text-primary">{ratio(sums.errors, sums.api)} <small className="text-wb-text-muted">{formatNumber(sums.errors)} 次</small></dd></div>
          <div className="rounded-xl bg-wb-bg-subtle px-3 py-2"><dt className="text-wb-text-muted">慢请求占比</dt><dd className="font-mono font-semibold text-wb-text-primary">{ratio(sums.slow, sums.api)} <small className="text-wb-text-muted">{formatNumber(sums.slow)} 次</small></dd></div>
        </dl>}
        {chartData.length ? <>
          <div className="flex h-36 items-end gap-1 border-b border-wb-border-subtle sm:gap-1.5" aria-hidden="true">
            {chartData.map((point, i) => <div key={point.day} className="group relative flex h-full min-w-0 flex-1 items-end"
              title={`${point.day}｜PV ${point.pv}｜单日 UV ${point.uv}｜接口 ${point.api_requests}`}>
              <div className={`w-full rounded-t-md motion-safe:transition-[height] ${i === chartData.length - 1 ? 'bg-wb-brand' : 'bg-wb-brand/45 group-hover:bg-wb-brand/70'}`}
                style={{ height: `${point.height}%` }} />
            </div>)}
          </div>
          <div className="flex justify-between font-mono text-xs text-wb-text-muted"><span>{chartData[0].day}</span><span>{chartData[chartData.length - 1].day}</span></div>
          <p className={muted}>UV 只按天去重，不累加为跨日访客数。每日原始计数见历史明细。</p>
        </> : <p className={`${muted} grid min-h-36 place-items-center rounded-2xl bg-wb-bg-subtle/50`}>{trendStatus.busy ? '正在获取走势…' : trendStatus.error ? '暂无可显示的走势' : '该范围暂无走势数据'}</p>}
        <SectionStatus section={trendStatus} />
      </section>

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
        <section className={`${panel} space-y-3`} aria-label="运行环境">
          <Heading icon={Server}>运行环境</Heading>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <ResourceMeter title="根文件系统" used={system?.disk_used_gb} total={system?.disk_total_gb} percent={system?.disk_percent} unit="GB" note="读取当前服务所在的 / 文件系统，不代表所有独立挂载盘。" />
            <ResourceMeter title="容器内存" used={system?.container_mem_used_mb} total={system?.container_mem_limit_mb} unit="MB" note="按容器可读配额；80% 提醒，90% 余量紧张。" />
            <ResourceMeter title="宿主内存" used={hostMemUsed} total={system?.host_mem_total_mb} unit="MB" note="已用按总量减可用量计算；不等同于容器占用。" />
          </div>
          <dl>
            <InfoRow label="服务进程运行时长" value={formatUptime(system?.uptime_seconds)} />
            <InfoRow label="数据库体积" value={positive(system?.db_size_mb) ? formatNumber(system?.db_size_mb, ' MB') : '未采集'} />
            <InfoRow label="Swap 空闲" value={positive(system?.host_swap_total_mb) && known(system?.host_swap_free_mb)
              ? `${formatNumber(system.host_swap_free_mb)} / ${formatNumber(system.host_swap_total_mb)} MB`
              : positive(system?.host_mem_total_mb) && system?.host_swap_total_mb === 0 ? '总量为 0 或未采集' : '未采集'} />
            <InfoRow label="系统负载（1 / 5 / 15 分钟）" value={system?.load_avg?.length ? system.load_avg.map((value) => formatNumber(value)).join(' / ') : '未采集'} />
            <InfoRow label="服务端生成时间" value={formatClock(overview?.generated_at, true)} />
          </dl>
          {overviewStatus.error && <p className={muted}>运行环境与站点存量共用运行概览数据；有故障时以上仍显示上一份快照。</p>}
        </section>

        <section className={`${panel} space-y-3`} aria-label="站点存量和服务检查">
          <Heading icon={Database}>站点存量与依赖</Heading>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <StatCard icon={redisTone === 'good' ? Wifi : WifiOff} label="Redis 连通性"
              value={system?.redis_ok === true ? '正常' : system?.redis_ok === false ? '探测失败' : '未采集'}
              hint="仅表示本次探测结果，不代表所有缓存操作状态。" tone={redisTone} />
            <StatCard icon={Cpu} label="当前进程调度"
              value={system?.scheduler_running === true ? '运行中' : system?.scheduler_running === false ? '未运行 / 未采集' : '未采集'}
              hint={system?.scheduler_running ? (jobs.length ? `登记 ${jobs.length} 项 · 疑似超时 ${lateCount} · 无计划时间 ${unknownJobs}` : '无任务可显示') : '当前进程状态，不推断其他 worker。'} tone={schedulerTone} />
          </div>
          <dl>
            <InfoRow label="注册用户" value={formatNumber(totals?.users)} />
            <InfoRow label="已发布文章" value={formatNumber(totals?.posts)} />
            <InfoRow label="可见评论" value={formatNumber(totals?.comments)} />
            <InfoRow label="待审举报" value={formatNumber(totals?.pending_reports)} />
          </dl>
          <details className="rounded-xl border border-wb-border-subtle">
            <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-wb-text-primary">查看调度任务{jobs.length ? `（${jobs.length}）` : ''}</summary>
            {jobs.length ? <ul className="space-y-1 border-t border-wb-border-subtle p-2">
              {jobs.map((job) => {
                const state = overview ? jobState(job, overview.generated_at) : 'unknown';
                return <li key={job.id} className="flex min-w-0 flex-wrap items-start justify-between gap-2 rounded-lg bg-wb-bg-subtle px-2 py-1.5 text-xs">
                  <span className="min-w-0 break-all font-mono text-wb-text-secondary">{job.id}</span>
                  <span className={state === 'late' ? tones.warn : tones.neutral}>{state === 'unknown' ? '未提供下次时间' : state === 'late' ? `疑似超时 · ${formatClock(job.next_run, true)}` : formatClock(job.next_run, true)}</span>
                </li>;
              })}
            </ul> : <p className={`${muted} border-t border-wb-border-subtle p-3`}>服务未返回任务明细。</p>}
          </details>
          <p className={muted}>计划时间比快照早超过 1 分钟才标为疑似超时，不能据此确认任务执行失败。</p>
        </section>
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
        <section className={`${panel} space-y-3`} aria-label="热门页面">
          <Heading icon={HardDrive}>热门页面</Heading>
          <p className={muted}>{topStatus.snapshot ? `近 ${topStatus.snapshot.days} 天${topStatus.showingPreviousDays ? `（已选择近 ${range} 天）` : ''} · ` : ''}按 PV 排序，最多 10 条</p>
          {topPages?.length ? <ol className="space-y-2">
            {topPages.map((row, i) => <li key={`${row.path}-${i}`} className="space-y-1">
              <div className="flex justify-between gap-2 font-mono text-xs text-wb-text-secondary">
                <span title={row.path} className="min-w-0 truncate">{row.path || '/'}</span><span>{formatNumber(row.pv)}</span>
              </div>
              <div className="h-1 overflow-hidden rounded-full bg-wb-bg-subtle" aria-hidden="true"><div className="h-full rounded-full bg-wb-brand/60" style={{ width: `${row.pv / topMax * 100}%` }} /></div>
            </li>)}
          </ol> : <p className={`${muted} py-4 text-center`}>{topStatus.busy ? '正在获取热门页面…' : topStatus.error ? '暂无可显示的热门页面' : '该范围暂无访问数据'}</p>}
          <SectionStatus section={topStatus} />
        </section>

        <section className={`${panel} space-y-3`} aria-label="历史明细">
          <Heading icon={FileText}>历史明细</Heading>
          <p className={muted}>显示当前图表末尾最多 7 天，日期按 UTC+8。</p>
          {trend?.length ? <div role="region" aria-label="运维历史明细" tabIndex={0} className="min-w-0 overflow-x-auto rounded-xl border border-wb-border-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-wb-brand">
            <table className="w-full whitespace-nowrap text-xs tabular-nums [&_td]:px-2 [&_td]:py-1.5 [&_th]:px-2 [&_th]:py-1.5">
              <thead className="bg-wb-bg-subtle text-wb-text-secondary">
                <tr>
                  <th scope="col" className="text-left font-medium">日期</th>
                  {['PV', '单日 UV', '接口', '错误', '均耗时'].map((title) => <th key={title} scope="col" className="text-right font-medium">{title}</th>)}
                </tr>
              </thead>
              <tbody>
                {trend.slice(-7).reverse().map((row) => <tr key={row.day} className="border-t border-wb-border-subtle/60 text-right text-wb-text-secondary">
                  <td className="text-left">{row.day.slice(5)}</td><td>{formatNumber(row.pv)}</td><td>{formatNumber(row.uv)}</td>
                  <td>{formatNumber(row.api_requests)}</td><td className={positive(row.api_errors) ? tones.warn : ''}>{formatNumber(row.api_errors)}</td>
                  <td>{positive(row.api_requests) ? formatNumber(row.avg_ms, ' ms') : '—'}</td>
                </tr>)}
              </tbody>
            </table>
          </div> : <p className={`${muted} py-4 text-center`}>{trendStatus.busy ? '等待走势数据…' : '暂无明细'}</p>}
        </section>
      </div>
      <p className={`${muted} flex items-center justify-center gap-2 text-center`}><Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />仅超级管理员可见。访问明细保留 60 天，接口指标按日归档。</p>
    </div>
  );
};
