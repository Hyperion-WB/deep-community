import { useCheckinStatus } from '../hooks/useCheckinStatus';
import { ViewSwitch } from '../components/ViewSwitch';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CalendarCheck, Flame, Gift, Loader2, Medal, Ticket } from 'lucide-react';
import { apiClient } from '../api/client';
import { useToast } from '../components/Toast';
import { CheckinHeatmap } from '../components/CheckinHeatmap';
import { Leaderboard } from '../components/Leaderboard';
import type { UserProfile } from '../types';

interface Props {
  user: UserProfile | null;
  onBack: () => void;
  onRequireAuth: () => void;
  onSelectUser?: (username: string) => void;
  onGoHabit: () => void;
}

interface DailyRewards {
  day: string;
  points: number;
  cards: number;
  card_cost: number;
  tasks: Array<{ code: string; label: string; points: number; done: boolean }>;
}

/**
 * 每日签到独立页。
 * 迁移包的专业版 Navbar 里签到按钮是 onSelectTab('checkin')，但包内没有
 * 附带这个页面组件；这里用现有的 /users/checkin 接口、CheckinHeatmap 与
 * 签到榜补齐，两个门户共用。
 */
export const Checkin: React.FC<Props> = ({ user, onBack, onRequireAuth, onSelectUser, onGoHabit }) => {
  const toast = useToast();
  const { data: status, display: summary, failed, loading, retry } = useCheckinStatus(user?.id);
  const [panel, setPanel] = useState(0);
  const [busy, setBusy] = useState(false);
  const signing = useRef(false);
  const exchanging = useRef(false);
  const [habitProgress, setHabitProgress] = useState<{ completed: number; total: number; active?: number } | null>(null);
  const viewerId = user?.id;
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    const refresh = () => {
      setHabitProgress(null);
      setRefreshKey(value => value + 1);
    };
    window.addEventListener('geek:checkin-refresh', refresh);
    return () => window.removeEventListener('geek:checkin-refresh', refresh);
  }, []);
  useEffect(() => {
    if (!viewerId) return;
    const request = new AbortController();
    apiClient.get('/habits/today', { signal: request.signal })
      .then(({ data }) => { if (!request.signal.aborted) setHabitProgress(data); })
      .catch(() => {});
    return () => request.abort();
  }, [viewerId, refreshKey]);
  const [rewards, setRewards] = useState<DailyRewards | null>(null);
  const [rewardsError, setRewardsError] = useState(false);
  const [redeeming, setRedeeming] = useState(false);
  const redemptionRef = useRef<string | null>(null);
  const redemptionKey = user?.id ? `wb_checkin_redemption:${user.id}` : null;

  const rememberRedemption = (requestId: string | null) => {
    redemptionRef.current = requestId;
    if (!redemptionKey) return;
    try {
      if (requestId) sessionStorage.setItem(redemptionKey, requestId);
      else sessionStorage.removeItem(redemptionKey);
    } catch { /* 继续使用当前页面内的请求编号 */ }
  };

  const rewardsRequest = useRef<AbortController | null>(null);
  const loadRewards = useCallback(async () => {
    if (!viewerId) return;
    rewardsRequest.current?.abort();
    const request = new AbortController();
    rewardsRequest.current = request;
    try {
      const response = await apiClient.get<DailyRewards>('/users/checkin/tasks', { signal: request.signal });
      if (request.signal.aborted) return;
      setRewards(response.data);
      setRewardsError(false);
    } catch {
      if (!request.signal.aborted) setRewardsError(true);
    }
  }, [viewerId]);

  useEffect(() => {
    setRewards(null);
    void loadRewards();
    return () => rewardsRequest.current?.abort();
  }, [loadRewards, refreshKey]);

  useEffect(() => {
    try {
      redemptionRef.current = redemptionKey ? sessionStorage.getItem(redemptionKey) : null;
    } catch {
      redemptionRef.current = null;
    }
  }, [redemptionKey]);

  // 热力图里补签会改变连续天数与补签卡数量：完成补签后同步刷新顶部状态
  useEffect(() => {
    const onDone = () => {
      void loadRewards();
    };
    window.addEventListener('geek:checkin-done', onDone);
    return () => window.removeEventListener('geek:checkin-done', onDone);
  }, [loadRewards]);

  const exchangeCard = async () => {
    if (!rewards || (rewards.points < rewards.card_cost && !redemptionRef.current) || redeeming || exchanging.current) return;
    const requestId = redemptionRef.current || crypto.randomUUID();
    rememberRedemption(requestId);
    exchanging.current = true;
    setRedeeming(true);
    try {
      const response = await apiClient.post<DailyRewards>('/users/checkin/tasks/redeem', { request_id: requestId });
      setRewards(response.data);
      rememberRedemption(null);
      toast.success('已兑换 1 张补签卡');
      window.dispatchEvent(new CustomEvent('geek:checkin-done'));
    } catch (err: any) {
      if (err?.response?.status === 409) {
        rememberRedemption(null);
        void loadRewards();
      }
      toast.info(err?.response?.data?.detail || '兑换结果未确认，请重试');
    } finally {
      exchanging.current = false;
      setRedeeming(false);
    }
  };

  const handleCheckin = async () => {
    if (!user) { onRequireAuth(); return; }
    if (!status || status.checked_today || busy || signing.current) return;
    signing.current = true;
    setBusy(true);
    try {
      const r = await apiClient.post('/users/checkin');
      toast.success(`签到成功 · 连续 ${r.data?.continuous_days || 1} 天，经验 +${r.data?.exp_gained || 0}`);
      window.dispatchEvent(new CustomEvent('geek:checkin-done'));
    } catch (err: any) {
      if (String(err?.response?.data?.detail).includes('今日已经完成签到')) {
        window.dispatchEvent(new CustomEvent('geek:checkin-done'));
      }
      toast.info(err?.response?.data?.detail || '签到失败，稍后再试');
    } finally {
      signing.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="wb-layout-page max-w-5xl space-y-4 animate-fade-in sm:space-y-5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="p-2 rounded-xl bg-wb-bg-surface border border-wb-border-subtle text-wb-text-secondary hover:text-wb-text-primary transition-colors"
          aria-label="返回首页"
          title="返回首页"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div>
          <h1 className="text-base font-bold text-wb-text-primary flex items-center gap-2">
            <CalendarCheck className="w-4 h-4 text-wb-brand" /> 每日签到
          </h1>
          <p className="text-2xs text-wb-text-muted">连续签到攒经验，补签卡可以补回漏掉的日子</p>
        </div>
      </div>

      {!user ? (
        <div className="p-8 rounded-3xl surface border border-wb-border-subtle text-center space-y-3">
          <CalendarCheck className="w-8 h-8 mx-auto text-wb-text-muted stroke-1" />
          <p className="text-xs text-wb-text-secondary">登录后即可签到并查看自己的打卡日历</p>
          <button type="button" onClick={onRequireAuth}
            className="px-4 h-9 rounded-capsule bg-wb-text-primary text-wb-bg-page text-xs font-semibold">
            立即登录
          </button>
        </div>
      ) : (
        <>
          {failed && <button type="button" className="wb-pressable min-h-10 text-sm text-wb-brand" onClick={retry}>
            {summary ? '同步失败，暂时显示上次状态。点击重试' : '签到状态未确认，点击重试'}
          </button>}
          {loading && !summary && <p role="status" className="text-sm text-wb-text-muted">正在同步签到状态…</p>}
          {summary && (
          <div className="p-5 sm:p-6 rounded-3xl surface border border-wb-border-subtle shadow-card flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-wb-warn/10 text-wb-warn text-2xs font-semibold">
                  <Flame className="w-3.5 h-3.5" /> 连续 {summary.streak} 天
                </span>
                <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-wb-info/10 text-wb-info text-2xs font-semibold">
                  <Medal className="w-3.5 h-3.5" /> 最佳 {summary.best_streak} 天
                </span>
                <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-wb-bg-subtle text-wb-text-secondary text-2xs font-semibold">
                  <Ticket className="w-3.5 h-3.5" /> 补签卡 {summary.makeup_left}
                </span>
              </div>
              <p className="text-xs text-wb-text-secondary leading-relaxed">
                {summary.checked_today
                  ? '今天已经打过卡啦，明天再来保持连击～'
                  : '今天还没签到，点一下领取每日经验，连续满 7 天有额外奖励。'}
              </p>
              <p className="text-3xs text-wb-text-muted flex items-center gap-1">
                <Gift className="w-3 h-3" /> 基础 +5 经验 · 每连续 7 天额外 +15
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCheckin()}
              aria-busy={busy || loading} disabled={busy || !status || status.checked_today}
              className={`wb-pressable inline-flex items-center justify-center gap-2 h-11 px-6 rounded-capsule text-sm font-bold shrink-0 transition-colors disabled:opacity-60 ${
                summary.checked_today
                  ? 'bg-wb-bg-subtle border border-wb-border-subtle text-wb-text-muted'
                  : 'bg-wb-text-primary text-wb-bg-page hover:opacity-90'
              }`}
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarCheck className="w-4 h-4" />}
              {busy ? '签到中…' : summary.checked_today ? '今日已签到' : '立即签到'}
            </button>
          </div>)}

          <section aria-label="自律打卡" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-4 sm:p-5">
            <div>
              <h2 className="text-sm font-bold text-wb-text-primary">自律打卡</h2>
              <p className="mt-1 text-xs text-wb-text-secondary">
                {habitProgress?.total ? `今日已完成 ${habitProgress.completed} / ${habitProgress.total} 项` : habitProgress?.active ? '今日可自由安排' : habitProgress ? '还没有自律目标' : '查看今天的自律目标'}
              </p>
            </div>
            <button type="button" onClick={onGoHabit} className="min-h-10 rounded-xl border border-wb-border-subtle px-3 text-xs font-semibold text-wb-text-primary hover:bg-wb-bg-subtle">
              {habitProgress && !(habitProgress.active ?? habitProgress.total) ? '创建自律目标' : '查看我的打卡'}
            </button>
          </section>
          <section className="p-4 sm:p-5 rounded-3xl surface border border-wb-border-subtle shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xs font-bold text-wb-text-primary">每日任务</h2>
                <p className="mt-1 text-2xs text-wb-text-muted">每日零点刷新，完成后自动到账。任务积分和兑换的补签卡可跨月使用。</p>
              </div>
              {rewards && (
                <button
                  type="button"
                  aria-busy={redeeming}
                  disabled={redeeming || (rewards.points < rewards.card_cost && !redemptionRef.current)}
                  onClick={() => void exchangeCard()}
                  className="wb-pressable inline-flex items-center gap-1.5 rounded-capsule bg-wb-text-primary text-wb-bg-page h-9 px-3 text-xs font-semibold disabled:opacity-55"
                >
                  <Ticket className="w-3.5 h-3.5" />
                  {redeeming ? '兑换中…' : `${rewards.card_cost} 积分兑换 1 张`}
                </button>
              )}
            </div>
            {rewards && (
              <>
                <p className="mt-3 text-xs text-wb-text-secondary">可用积分 <strong>{rewards.points}</strong> · 兑换卡库存 <strong>{rewards.cards}</strong></p>
                <ul className="mt-2 divide-y divide-wb-border-subtle">
                  {rewards.tasks.map((task) => (
                    <li key={task.code} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2 text-xs [overflow-wrap:anywhere]">
                      {task.code === 'habit'
                        ? <button type="button" onClick={onGoHabit} className="min-h-9 text-left font-semibold text-wb-brand hover:underline">{task.label}</button>
                        : <span className="text-wb-text-primary">{task.label}</span>}
                      <span className={task.done ? 'text-wb-brand' : 'text-wb-text-muted'}>
                        {task.done ? '已完成' : '待完成'} · +{task.points} 积分
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {!rewards && !rewardsError && <p className="mt-3 text-xs text-wb-text-muted">正在加载今日任务…</p>}
            {rewardsError && (
              <button type="button" className="mt-3 min-h-9 text-xs text-wb-brand" onClick={() => void loadRewards()}>
                任务加载失败，点击重试
              </button>
            )}
          </section>

          <section className="min-w-0 space-y-3" aria-label="签到明细">
            <ViewSwitch label="签到明细" selected={panel} onSelect={setPanel}
              options={['打卡日历', '社区签到榜']} />
            {panel === 0 && <div className="min-w-0 rounded-3xl surface border border-wb-border-subtle p-3 sm:p-5">
              <CheckinHeatmap username={user.username} canMakeup status={status ?? null} />
            </div>}
            {panel === 1 && <Leaderboard onSelectUser={onSelectUser} showHeading={false} />}

          </section>
        </>
      )}
    </div>
  );
};
