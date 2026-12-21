import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { apiClient } from '../api/client';

type Player = { id: string; name: string; alive: boolean };
type Winner = 'civilians' | 'undercover' | 'cancelled';
export type UndercoverRoundSummary = {
  round: number;
  eliminated?: string | null;
  timed_out?: string[];
  counts?: Record<string, number>;
  tie_counts?: Record<string, number>;
  speeches?: Record<string, string>;
  tie_speeches?: Record<string, string>;
};
type FinishedGame = {
  id?: string;
  phase: string;
  players?: Player[];
  winner?: Winner | null;
  reason?: string | null;
  history?: UndercoverRoundSummary[];
  solution?: { civilian: string; undercover_word: string; undercover_id: string; undercover_ids?: string[] } | null;
};
interface GameHistoryRow {
  id: string;
  created_at: string;
  mode: 'free' | 'turns';
  round: number;
  winner: Winner | null;
  reason?: string | null;
  players: Player[];
}
interface GameHistoryPage {
  date: string;
  page: number;
  has_more: boolean;
  items: GameHistoryRow[];
}

const DAY = 86_400_000;
const BEIJING_OFFSET = 8 * 60 * 60 * 1000;
const beijingDay = (time: number) => new Date(time + BEIJING_OFFSET).toISOString().slice(0, 10);
const localTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const CONTROL = 'min-h-8 rounded-lg border border-wb-border-subtle px-2.5 py-1 text-xs font-medium hover:bg-wb-bg-subtle disabled:opacity-45';

function winnerText(winner?: Winner | null) {
  if (winner === 'civilians') return '平民获胜';
  if (winner === 'undercover') return '卧底获胜';
  if (winner === 'cancelled') return '本局已取消';
  return '本局结束';
}

export function FinishedUndercoverGame({ game, archived = false }: { game: FinishedGame; archived?: boolean }) {
  const name = (id: string) => game.players?.find(player => player.id === id)?.name ?? '群友';
  const aggregate = (counts?: Record<string, number>) => Object.entries(counts || {})
    .filter(([, count]) => Number.isFinite(count) && count > 0)
    .map(([id, count]) => name(id) + ' ' + count + ' 票').join('、');
  return (
    <section aria-label={archived ? '历史战局详情' : '战局结果'}
      className="space-y-2 rounded-xl bg-wb-bg-subtle p-3 text-xs [overflow-wrap:anywhere]">
      <h4 className="text-sm font-bold">{winnerText(game.winner)}</h4>
      {game.reason && <p className="text-wb-text-secondary">{game.reason}</p>}
      {archived && !!game.players?.length && <p>参与成员：{game.players.map(player => player.name).join('、')}</p>}
      {game.solution && <p>卧底是 {(game.solution.undercover_ids?.length ? game.solution.undercover_ids : [game.solution.undercover_id]).map(name).join('、')}，卧底词是「{game.solution.undercover_word}」，平民词是「{game.solution.civilian}」。</p>}
      {game.history?.map((round) => {
        const counts = aggregate(round.counts);
        const tiebreak = aggregate(round.tie_counts);
        return (
          <div key={round.round} className="space-y-0.5">
            <p>第 {round.round} 轮：{round.eliminated ? name(round.eliminated) + ' 被投出' : round.eliminated === null ? '无人被投出' : '投票未结算'}{round.timed_out?.length ? ' · 超时出局：' + round.timed_out.map(name).join('、') : ''}</p>
            {counts && <p className="text-wb-text-secondary">票数：{counts}</p>}
            {tiebreak && <p className="text-wb-text-secondary">加赛票数：{tiebreak}</p>}
          </div>
        );
      })}
      {archived && game.history?.some(round => Object.keys(round.speeches || {}).length || Object.keys(round.tie_speeches || {}).length) &&
        <details className="rounded-lg border border-wb-border-subtle p-2">
          <summary className="cursor-pointer font-semibold">查看发言</summary>
          <div className="mt-2 space-y-1">
            {game.history.flatMap(round => [
              ...Object.entries(round.speeches || {}).map(([id, text]) => <p key={round.round + ':' + id}>第 {round.round} 轮 · {name(id)}：{text}</p>),
              ...Object.entries(round.tie_speeches || {}).map(([id, text]) => <p key={round.round + ':tie:' + id}>第 {round.round} 轮加赛 · {name(id)}：{text}</p>),
            ])}
          </div>
        </details>}
    </section>
  );
}

function HistoryDetail({ endpoint, id }: { endpoint: string; id: string }) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<FinishedGame | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    apiClient.get<FinishedGame>(endpoint + '/state?game_id=' + encodeURIComponent(id), { signal: request.signal })
      .then(({ data }) => {
        if (request.signal.aborted) return;
        if (data?.id !== id || data.phase !== 'finished') setFailed(true);
        else setResult(data);
      })
      .catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [endpoint, id, retry]);

  if (result) return <FinishedUndercoverGame game={result} archived />;
  if (failed) return <div className="flex flex-wrap items-center gap-2 text-xs" role="status">
    这局的详情暂时无法查看。<button className={CONTROL} type="button" onClick={() => { setFailed(false); setRetry(value => value + 1); }}>重试详情</button>
  </div>;
  return <p role="status" className="text-xs text-wb-text-muted">正在加载战局详情…</p>;
}

function HistoryList({ endpoint, now }: { endpoint: string; now: () => number }) {
  const [data, setData] = useState<GameHistoryPage | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [failedPage, setFailedPage] = useState<number | null>(null);
  const current = useRef<GameHistoryPage | null>(null);
  const running = useRef<AbortController | null>(null);
  const attemptedDay = useRef<string | null>(null);

  const load = useCallback(async function fetchPage(page: number) {
    running.current?.abort();
    const request = new AbortController();
    running.current = request;
    setBusy(true);
    setFailedPage(null);
    try {
      const { data: result } = await apiClient.get<GameHistoryPage>(endpoint + '/history?page=' + page, { signal: request.signal });
      if (request.signal.aborted) return;
      if (!result || result.page !== page || !Array.isArray(result.items) ||
          typeof result.has_more !== 'boolean' || !/^\d{4}-\d{2}-\d{2}$/.test(result.date)) throw new Error('Invalid history page');
      if (page > 1 && result.date !== current.current?.date) {
        // A page requested just before midnight belongs to yesterday's list;
        // the server's new date starts a new catalogue at page one.
        current.current = null; setData(null); setSelected(null);
        void fetchPage(1);
        return;
      }
      current.current = result;
      setData(result);
      setSelected(null);
    } catch {
      if (!request.signal.aborted) setFailedPage(page);
    } finally {
      if (!request.signal.aborted) {
        running.current = null;
        setBusy(false);
      }
    }
  }, [endpoint]);

  useEffect(() => {
    void load(1);
    let timer: number;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(checkDay, DAY - ((now() + BEIJING_OFFSET) % DAY) + 250);
    };
    const checkDay = () => {
      const day = beijingDay(now());
      if (!document.hidden && current.current && current.current.date !== day && attemptedDay.current !== day) {
        attemptedDay.current = day;
        current.current = null; setData(null); setSelected(null);
        void load(1);
      }
      schedule();
    };
    schedule();
    document.addEventListener('visibilitychange', checkDay);
    return () => {
      running.current?.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkDay);
    };
  }, [load, now]);

  return (
    <div className="space-y-2" aria-label="今日战局列表" aria-busy={busy}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-wb-text-muted">
        <span>{data ? data.date + ' · 北京时间开局' : '按北京时间开局日期归档'}</span>
        <button className={CONTROL} type="button" disabled={busy} onClick={() => void load(1)}>刷新战局</button>
      </div>
      {busy && <p role="status" className="text-xs text-wb-text-muted">正在加载今日战局…</p>}
      {failedPage !== null && <div role="status" className="flex flex-wrap items-center gap-2 text-xs text-wb-text-secondary">
        加载战局失败。<button className={CONTROL} type="button" onClick={() => void load(failedPage)}>重试列表</button>
      </div>}
      {data && (!data.items.length
        ? <p className="py-1 text-xs text-wb-text-muted">今天还没有开局并结束的战局。</p>
        : <ul className="space-y-1.5">
          {data.items.map((item) => {
            const time = Date.parse(item.created_at);
            const summary = (Number.isFinite(time) ? localTime.format(time) + ' · ' : '') +
              (item.mode === 'turns' ? '轮流发言' : '自由发言') + ' · ' + winnerText(item.winner);
            return (
              <li key={item.id} className="min-w-0">
                <button className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg border border-wb-border-subtle px-2.5 py-2 text-left text-xs hover:bg-wb-bg-subtle"
                  type="button" aria-expanded={selected === item.id}
                  onClick={() => setSelected(value => value === item.id ? null : item.id)}>
                  <span className="min-w-0 break-words font-medium">{summary}</span>
                  <span className="text-wb-text-muted">{item.players.length} 人 · 第 {item.round} 轮</span>
                </button>
                {selected === item.id && <div className="mt-1.5"><HistoryDetail key={item.id} endpoint={endpoint} id={item.id} /></div>}
              </li>
            );
          })}
        </ul>)}
      {data && (data.page > 1 || data.has_more) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs" aria-label="战局分页">
          <button className={CONTROL} type="button" disabled={busy || data.page <= 1} onClick={() => void load(data.page - 1)}>上一页</button>
          <span className="text-wb-text-muted">第 {data.page} 页</span>
          <button className={CONTROL} type="button" disabled={busy || !data.has_more} onClick={() => void load(data.page + 1)}>下一页</button>
        </div>
      )}
    </div>
  );
}

export function UndercoverHistory({ endpoint, now }: { endpoint: string; now: () => number }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className="space-y-2 rounded-xl border border-wb-border-subtle p-2.5">
      <button type="button" className="flex w-full items-center justify-between gap-2 rounded-lg px-1 py-1 text-left text-xs font-semibold"
        aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
        今日战局<span aria-hidden="true" className="text-wb-text-muted">{open ? '收起' : '展开'}</span>
      </button>
      <div id={id} hidden={!open}>{open && <HistoryList endpoint={endpoint} now={now} />}</div>
    </section>
  );
}
