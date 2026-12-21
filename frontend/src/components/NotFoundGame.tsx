import { useTrafficView } from '../hooks/useTrafficView';
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Home, Medal, Trophy, Clock, Gamepad2, Spade } from 'lucide-react';
import { apiClient, formatApiErrorDetail } from '../api/client';
import { CustomDropdown } from './CustomDropdown';

const FleaGameFrame = lazy(() =>
  import('./minigames/FleaGameFrame').then((m) => ({ default: m.FleaGameFrame }))
);
import type { Match } from "./minigames/BoardGame";

const BoardGame = lazy(() =>
  import('./minigames/BoardGame').then((m) => ({ default: m.BoardGame }))
);
const DouDizhu = lazy(() => import('./minigames/DouDizhu'));
const Snake = lazy(() =>
  import('./minigames/CanvasGames').then((m) => ({ default: m.Snake }))
);

interface GameDef {
  code: string; name: string; zone: 'solo' | 'versus';
  engine: string; path: string; difficulty: number;
  target_score: number; ref_seconds: number; license: string;
}

const TIER_META: Record<string, { label: string; style: string }> = {
  gold: { label: '迷途霸主', style: 'border-amber-400/50 bg-amber-400/10 text-amber-600' },
  silver: { label: '迷途高手', style: 'border-slate-300/60 bg-slate-300/10 text-slate-500' },
  bronze: { label: '迷路玩家', style: 'border-orange-400/50 bg-orange-400/10 text-orange-600' },
};

const MEDAL_LABELS = [
  '月度摸鱼战神 / 月度惜败高手 / 月度运气选手',
  '不死连杀王 / 稳赢机器 / 好运传送带',
  '老牌赢麻大师 / 对局劳模 / 长期上分选手',
];

const RankCard: React.FC<{ title: string; url: string; season: string; reload: number; unit?: string }> =
  ({ title, url, season, reload, unit }) => {
    const [items, setItems] = useState<any[]>([]);
    const [myRank, setMyRank] = useState<number | null>(null);
    const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
      const request = new AbortController();
      setStatus('loading');
      apiClient.get(url, { params: { season }, signal: request.signal })
        .then(({ data }) => {
          if (request.signal.aborted) return;
          setItems(data.items || []);
          setMyRank(data.my_rank ?? null);
          setStatus('ready');
        })
        .catch(() => { if (!request.signal.aborted) setStatus('error'); });
      return () => request.abort();
    }, [url, season, reload, attempt]);
    return (
      <div className="p-4 rounded-2xl bg-wb-bg-surface border border-wb-border-subtle">
        <div className="flex items-center gap-1.5 mb-2">
          <Trophy className="w-3.5 h-3.5 text-wb-brand" />
          <h3 className="text-2xs font-bold text-wb-text-primary">{title}</h3>
          <span className="ml-auto text-3xs text-wb-text-muted">前 10</span>
        </div>
        {status === 'loading' ? (
          <p role="status" className="text-3xs text-wb-text-muted py-3 text-center">正在加载排行榜…</p>
        ) : status === 'error' ? (
          <div className="flex items-center justify-center gap-2 py-2 text-3xs text-wb-text-muted">
            <span role="status">排行榜加载失败</span>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="rounded px-2 py-1 text-wb-brand hover:bg-wb-bg-subtle">重试</button>
          </div>
        ) : items.length === 0 ? (
          <p className="text-3xs text-wb-text-muted py-3 text-center">本赛季暂无成绩</p>
        ) : (
          <ol className="space-y-1">
            {items.slice(0, 10).map((r) => (
              <li key={r.user_id || r.rank} className="flex items-center gap-2 text-2xs">
                <span className={`w-5 text-center font-mono font-bold ${r.rank <= 3 ? 'text-wb-brand' : 'text-wb-text-muted'}`}>
                  {r.rank}
                </span>
                <span className="flex-1 truncate text-wb-text-primary">{r.nickname || r.username}</span>
                {r.breakdown?.doudizhu_check_in > 0 && (
                  <span className="shrink-0 rounded-md bg-wb-bg-subtle px-1.5 py-0.5 text-wb-text-secondary">
                    签到 +{r.breakdown.doudizhu_check_in}
                  </span>
                )}
                <span className="font-mono text-wb-text-secondary">
                  {r.total_score ?? r.score}{unit || ''}
                </span>
              </li>
            ))}
          </ol>
        )}
        {status === 'ready' && myRank !== null && <p className="mt-2 text-2xs text-wb-text-secondary">我的排名 · 第 {myRank} 名</p>}
      </div>
    );
  };

type ChessKind = 'xiangqi' | 'gomoku';
type ChessHolder = { user_id: string; nickname: string; equipped: boolean; expires_at: string };
type ChessRow = { rank: number; user_id: string; nickname: string; score: number; wins: number; best_streak: number };
type ChessBoard = { key: ChessKind | 'overall'; label: string; title: string; holder: ChessHolder | null; my_rank: number | null; items: ChessRow[] };
type ChessBoardsData = { is_current: boolean; streak_weight: number; series: ChessSeries[]; boards: ChessBoard[] };
type ChessSeries = { id: string; game_code: ChessKind; title: string; challenger_id: string; holder_id: string; best_of: 3 | 5; challenger_wins: number; holder_wins: number; status: string; winner_id: string | null; current_match_id: string | null; expires_at?: string };

const ChessBoards: React.FC<{ season: string; reload: number; myId: string; onInvite: () => void }> =
  ({ season, reload, myId, onInvite }) => {
    const [data, setData] = useState<ChessBoardsData>();
    const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [attempt, setAttempt] = useState(0);
    const [working, setWorking] = useState(false);
    const [notice, setNotice] = useState('');
    const [seriesBestOf, setSeriesBestOf] = useState<3 | 5>(3);
    const myPendingSeries = data?.series.find((item) => item.status === 'pending' && item.holder_id === myId) || null;
    useEffect(() => {
      const request = new AbortController();
      setStatus('loading');
      apiClient.get<ChessBoardsData>('/minigames/chess/boards', { params: { season }, signal: request.signal })
        .then(({ data }) => { if (!request.signal.aborted) { setData(data); setStatus('ready'); } })
        .catch(() => { if (!request.signal.aborted) setStatus('error'); });
      return () => request.abort();
    }, [season, reload, attempt, myId]);

    const createSeries = async (board: ChessBoard, bestOf: 3 | 5) => {
      const holder = board.holder;
      if (!holder || !myId) return;
      setWorking(true);
      setNotice('');
      try {
        await apiClient.post('/battles/series', {
          game_code: board.key, title: board.title, best_of: bestOf, holder_id: holder.user_id,
        });
        setNotice('系列赛邀请已发送，等待头衔持有人接受');
      } catch (error: unknown) {
        const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
        setNotice(formatApiErrorDetail(detail));
      } finally { setWorking(false); }
    };

    const acceptSeries = async (seriesId: string) => {
      await act(async () => {
        await apiClient.post(`/battles/series/${seriesId}/accept`);
        onInvite();
      }, '已接受系列赛，第一局已创建', () => undefined);
    };

    const act = async (action: () => Promise<unknown>, success: string, done: () => void) => {
      setWorking(true);
      setNotice('');
      try { await action(); setNotice(success); done(); }
      catch (error: unknown) {
        const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
        setNotice(formatApiErrorDetail(detail));
      } finally { setWorking(false); }
    };

    return (
      <section className="space-y-3" aria-label="棋类赛季榜">
        <h2 className="flex items-center gap-2 text-xs font-bold"><Trophy className="h-4 w-4 text-wb-brand" /> {season} 棋类赛季榜</h2>
        <p className="text-xs text-wb-text-muted">
          专项按胜场排序。综合分 = 两种棋的总胜场 + {data?.streak_weight ?? 2} × 较高的单项最高连胜。和棋、负局中断该棋种连胜；认输计负。至少一胜才上榜。
          同分依次比较胜场、最高连胜和较少负场，仍相同按账号 ID 排序。每榜第一名在下月获得限时头衔。
        </p>
        {notice && <p role="status" className="text-xs text-wb-text-secondary">{notice}</p>}
        {status === 'loading' && <p role="status" className="text-xs text-wb-text-muted">正在加载棋榜…</p>}
        {status === 'error' && <p role="status" className="text-xs text-wb-text-muted">棋榜加载失败 · <button type="button" className="text-wb-brand" onClick={() => setAttempt((n) => n + 1)}>重试</button></p>}
        {status === 'ready' && data && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.boards.map((board) => {
            const holder = board.holder;
            const leader = board.items[0];
            const kind = board.key;
            return <article key={kind} className="space-y-2 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-4 text-xs">
              <h3 className="font-bold">{board.label}</h3>
              <div className="rounded-xl bg-wb-bg-subtle p-2.5 text-wb-text-secondary">
                <p className="font-semibold text-wb-brand">{board.title}</p>
                <p className="break-words">当前持有人：{holder?.nickname || '暂无'}</p>
                {holder && <p className="text-2xs text-wb-text-muted">有效至 {new Date(holder.expires_at).toLocaleString()}</p>}
                {myId && holder?.user_id === myId && (
                  <button type="button" disabled={working || holder.equipped} className="mt-1.5 rounded-lg border border-wb-border-subtle px-2 py-1 text-wb-brand disabled:opacity-50"
                    onClick={() => void act(() => apiClient.put('/users/me', { equipped_title: board.title }), '已佩戴棋类头衔', () => setAttempt((n) => n + 1))}>
                    {holder.equipped ? '已佩戴' : '佩戴头衔'}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-wb-text-secondary">
                <span className="min-w-0 flex-1 break-words">{data.is_current ? '当前榜首' : '当月榜首'}：{leader?.nickname || '暂无'}</span>
                {data.is_current && kind !== 'overall' && leader && myId && leader.user_id !== myId && (
                  <label className="flex items-center gap-1.5">
                    <span className="sr-only">选择系列赛局数</span>
                    <CustomDropdown
                      ariaLabel={`${board.label}挑战局数`}
                      size="xs"
                      value={seriesBestOf}
                      disabled={working}
                      options={[{ value: 3, label: 'BO3' }, { value: 5, label: 'BO5' }]}
                      onChange={(value) => setSeriesBestOf(Number(value) as 3 | 5)}
                    />
                    <button type="button" disabled={working || !holder || holder.user_id !== leader.user_id} className="rounded-lg border border-wb-border-subtle px-2 py-1 text-wb-brand disabled:opacity-50"
                      title={!holder ? '头衔尚未发放给当前榜首' : holder.user_id !== leader.user_id ? '现持有人与当前榜首不同，本赛季不接受夺衔挑战' : undefined}
                      onClick={() => void createSeries(board, seriesBestOf)}>
                      挑战头衔
                    </button>
                  </label>
                )}
                {myId && holder?.user_id === myId && myPendingSeries?.status === 'pending' && myPendingSeries.holder_id === myId && myPendingSeries.game_code === kind && (
                  <button type="button" disabled={working} className="rounded-lg border border-wb-border-subtle px-2 py-1 text-wb-brand disabled:opacity-50" onClick={() => void acceptSeries(myPendingSeries.id)}>
                    接受 BO{myPendingSeries.best_of} 头衔挑战
                  </button>
                )}
                {myPendingSeries?.game_code === kind && <p className="w-full text-2xs text-wb-text-muted">
                  BO{myPendingSeries.best_of} 系列赛比分：挑战者 {myPendingSeries.challenger_wins} - {myPendingSeries.holder_wins} 持有人
                  {myPendingSeries.status === 'finished' ? ` · ${myPendingSeries.winner_id === myPendingSeries.challenger_id ? '挑战者夺衔成功' : '持有人守擂成功'}` : myPendingSeries.status === 'playing' ? ' · 对局进行中' : ' · 等待持有人接受'}
                  {myPendingSeries.expires_at && ` · 截止 ${new Date(myPendingSeries.expires_at).toLocaleString()}`}
                </p>}
              </div>
              {board.items.length > 0 && <ol className="space-y-1 text-2xs">
                {board.items.map((row) => <li key={row.user_id} className="flex items-center gap-2">
                  <span className="w-4 shrink-0 font-mono text-wb-text-muted">{row.rank}</span>
                  <span className="min-w-0 flex-1 truncate" title={row.nickname}>{row.nickname}</span>
                  <span className="shrink-0 text-wb-text-secondary">{row.wins} 胜 · {row.best_streak} 连胜{kind === 'overall' ? ` · ${row.score} 分` : ''}</span>
                </li>)}
              </ol>}
              {board.my_rank !== null && <p className="text-2xs text-wb-text-muted">我的排名 · 第 {board.my_rank} 名</p>}
            </article>;
          })}
        </div>}
      </section>
    );
  };

/** 贪吃蛇保留自研，但接入同一套 run_id 反作弊凭证 */
const SnakeScored: React.FC<{ loggedIn: boolean; onDone?: () => void }> = ({ loggedIn, onDone }) => {
  type Round = { id?: string; result?: { score: number; durationMs: number; won: boolean }; sending: boolean };
  const current = useRef<Round | undefined>(undefined);
  const [status, setStatus] = useState('');
  const [canRetry, setCanRetry] = useState(false);
  const onRoundStart = useCallback(async () => {
    const round: Round = { sending: false };
    current.current = round;
    setCanRetry(false);
    if (!loggedIn) return;
    setStatus('正在领取本局计分凭证');
    try {
      const { data } = await apiClient.post<{ run_id: string }>('/minigames/snake/run');
      round.id = data.run_id;
      setStatus(round.id ? '本局结束后自动结算' : '本局未取得计分凭证');
    } catch {
      setStatus('本局以练习模式进行，计分凭证领取失败');
    }
  }, [loggedIn]);
  const submit = useCallback(async (round: Round) => {
    if (!round.id || !round.result || round.sending) return;
    const { score, durationMs, won } = round.result;
    round.sending = true;
    setCanRetry(false);
    setStatus('正在结算本局成绩');
    try {
      const { data } = await apiClient.post<{ season_score: number }>('/minigames/snake/score', {
        run_id: round.id, score, duration_ms: durationMs, completed: true,
        metrics: { raw: score, elapsedMs: durationMs, won, finished: true },
      });
      if (current.current === round) setStatus(`已计分 · 原始分 ${score} · 赛季分 ${data.season_score}`);
      onDone?.();
    } catch (error: any) {
      if (current.current !== round) return;
      if (error.response?.status === 409 && error.response?.data?.detail === '该局已结算，不能重复上报') {
        setStatus('本局成绩已计入赛季积分');
        onDone?.();
        return;
      }
      round.sending = false;
      setStatus(error.response?.data?.detail || '成绩结算失败');
      setCanRetry(!error.response || error.response.status >= 500);
    }
  }, [onDone]);
  const onScore = useCallback((score: number, durationMs: number, won: boolean) => {
    const round = current.current;
    if (!round?.id || round.result) return;
    round.result = { score, durationMs, won };
    void submit(round);
  }, [submit]);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-3xs text-wb-text-muted">
        <span role="status">{loggedIn ? status : '登录后成绩才会计入榜单'}</span>
        {canRetry && <button type="button" className="text-wb-brand" onClick={() => {
          if (current.current) void submit(current.current);
        }}>重试成绩提交</button>}
      </div>
      <Snake onScore={onScore} onRoundStart={onRoundStart} />
    </div>
  );
};

/** 404 页：注册中心驱动的游戏大厅 + 赛季榜单 + 棋类对战。 */
function GameLobby() {
  const [games, setGames] = useState<GameDef[]>([]);
  const [zones, setZones] = useState<Record<string, string>>({ solo: '单人摸鱼池', versus: '双人互坑局' });
  const [zone, setZone] = useState<'solo' | 'versus'>('solo');
  const [selected, setSelected] = useState('');
  const [cardTable, setCardTable] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('game') === 'doudizhu' || params.has('room');
  });
  const [season, setSeason] = useState('');
  const [seasons, setSeasons] = useState<string[]>([]);
  const [tiers, setTiers] = useState<string[]>([]);
  const [reload, setReload] = useState(0);
  const [entryMatch, setEntryMatch] = useState<Match>();
  const [deepGame, setDeepGame] = useState('');
  const [myId, setMyId] = useState('');
  const [identityReady, setIdentityReady] = useState(false);
  const [battles, setBattles] = useState<{ items: Match[]; active?: Match | null }>({ items: [] });
  const [liveMatches, setLiveMatches] = useState<Match[]>([]);
  const [spectatingMatchId, setSpectatingMatchId] = useState<string | null>(null);
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const activeMatchRef = useRef<string | null>(null);
  activeMatchRef.current = activeMatchId;
  const [battleRefresh, setBattleRefresh] = useState(0);
  const [battleSocketOnline, setBattleSocketOnline] = useState(false);
  const finishedBattlesRef = useRef<Set<string> | null>(null);
  const pendingInvites = battles.items.filter((m) => m.status === "pending" && m.invitee_id === myId);
  const refreshBattles = useCallback(() => setBattleRefresh((n) => n + 1), []);
  const refreshLiveMatches = useCallback(async () => {
    if (!localStorage.getItem('access_token')) return;
    try {
      const response = await apiClient.get('/battles/live');
      setLiveMatches(response.data?.items || []);
    } catch { /* 棋局列表短暂不可用时保留上一份数据 */ }
  }, []);
  const clearSpectator = useCallback(() => {
    setSpectatingMatchId(null);
    setEntryMatch(undefined);
    setActiveMatchId(null);
    void refreshLiveMatches();
  }, [refreshLiveMatches]);
  const reportBattleResult = useCallback((id: string) => {
    const finished = finishedBattlesRef.current ??= new Set();
    if (finished.has(id)) return;
    finished.add(id);
    setReload((n) => n + 1);
  }, []);
  const autoEnteredRef = useRef<Set<string>>(new Set());
  const deepLockRef = useRef('');
  const loggedIn = !!localStorage.getItem('access_token');

  const applyBattleUpdate = useCallback((next: Match) => {
    setBattles((previous) => {
      const merge = (current: Match | null | undefined) => {
        if (current?.id !== next.id || current.move_seq > next.move_seq) return current;
        if (current.status === 'finished' && next.status !== 'finished') return current;
        return { ...current, ...next };
      };
      return {
        items: previous.items.map((current) => merge(current) ?? current),
        active: activeMatchRef.current === next.id
          ? (previous.active?.id === next.id ? merge(previous.active) : next)
          : previous.active,
      };
    });
    if (next.status === 'finished') reportBattleResult(next.id);
  }, [reportBattleResult]);

  useEffect(() => {
    if (!loggedIn || !myId) return;
    let closed = false;
    let socket: WebSocket | undefined;
    let ping: number | undefined;
    let retry: number | undefined;
    let failures = 0;
    let lastFrame = 0;
    const connect = () => {
      const token = localStorage.getItem('access_token');
      if (closed || !token) return;
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const connection = new WebSocket(`${protocol}//${location.host}/api/chat/ws`, ['access_token', token]);
      socket = connection;
      connection.onopen = () => {
        failures = 0;
        lastFrame = Date.now();
        setBattleSocketOnline(true);
        ping = window.setInterval(() => {
          if (Date.now() - lastFrame > 75000) connection.close();
          else if (connection.readyState === WebSocket.OPEN) connection.send('{"type":"ping"}');
        }, 25000);
      };
      connection.onmessage = (event) => {
        lastFrame = Date.now();
        try {
          const message = JSON.parse(event.data);
          if (message.type === 'game_invite') refreshBattles();
          if (message.type === 'game_end' || message.type === 'game_state') {
            if (message.id && message.board_state) applyBattleUpdate(message);
            if (!message.id || message.status === 'finished' || message.move_seq === 0) refreshBattles();
          }
        } catch { /* 忽略无效消息 */ }
      };
      connection.onclose = async (event) => {
        window.clearInterval(ping);
        if (closed) return;
        setBattleSocketOnline(false);
        if (event.code === 4003) return;
        if (event.code === 4001) {
          try { await apiClient.get('/auth/me'); } catch { /* HTTP 轮询继续兜底 */ }
        }
        if (!closed) retry = window.setTimeout(connect, Math.min(30000, 1000 * 2 ** failures++));
      };
      connection.onerror = () => connection.close();
    };
    connect();
    return () => {
      closed = true;
      window.clearInterval(ping);
      window.clearTimeout(retry);
      socket?.close();
    };
  }, [loggedIn, myId, applyBattleUpdate, refreshBattles]);

  // 页内对战邀请：不用跳去通知中心，在 404 页直接看到并接受
  useEffect(() => {
    if (!loggedIn) return;
    let alive = true;
    apiClient.get('/auth/me')
      .then((res) => { if (alive) setMyId(res.data?.id || ''); })
      .catch(() => undefined)
      .finally(() => { if (alive) setIdentityReady(true); });
    return () => { alive = false; };
  }, [loggedIn]);

  useEffect(() => {
    if (!loggedIn || !myId) return;
    const controller = new AbortController();
    let timer: number | undefined;
    const poll = async () => {
      try {
        const res = await apiClient.get("/battles/me", {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const items: Match[] = res.data?.items || [];
        const finished = items.filter((match) => match.status === "finished");
        if (finishedBattlesRef.current === null) {
          finishedBattlesRef.current = new Set(finished.map((match) => match.id));
        } else {
          finished.forEach((match) => reportBattleResult(match.id));
        }
        setBattles((previous) => ({
          ...previous,
          items: items.map((item) => {
            const latest = previous.items.find((current) => current.id === item.id);
            return latest && (latest.move_seq > item.move_seq ||
              (latest.status === 'finished' && item.status !== 'finished')) ? latest : item;
          }),
        }));

        // 明确的深链或当前打开的棋局优先于自动进入另一局。
        if (cardTable || activeMatchId || spectatingMatchId || new URLSearchParams(window.location.search).get("match")) return;
        const begun = items.find((m) =>
          m.status === "playing" && m.inviter_id === myId &&
          !autoEnteredRef.current.has(m.id) &&
          m.created_at && Date.now() - new Date(m.created_at).getTime() < 10 * 60 * 1000
        );
        if (begun) {
          autoEnteredRef.current.add(begun.id);
          setDeepGame(begun.game_code);
          setZone("versus");
          setSelected(begun.game_code);
          setEntryMatch(begun);
        }
      } catch { /* 下次轮询继续同步 */ }
      finally {
        if (!controller.signal.aborted) timer = window.setTimeout(() => void poll(), document.hidden ? 30000 : 12000);
      }
    };
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [loggedIn, myId, activeMatchId, battleRefresh, reportBattleResult, cardTable, spectatingMatchId]);

  useEffect(() => {
    if (!activeMatchId || spectatingMatchId || !loggedIn) return;
    const controller = new AbortController();
    let timer: number | undefined;
    const poll = async () => {
      try {
        const response = await apiClient.get<Match>(`/battles/${activeMatchId}`, {
          params: { include_moves: false },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        applyBattleUpdate(response.data);
        if (response.data.status === 'finished') return;
      } catch { /* 下次继续校准棋盘 */ }
      if (!controller.signal.aborted) {
        timer = window.setTimeout(poll, document.hidden ? 30000 : battleSocketOnline ? 15000 : 3000);
      }
    };
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [activeMatchId, spectatingMatchId, loggedIn, applyBattleUpdate, battleSocketOnline]);

  useEffect(() => {
    if (!loggedIn || zone !== 'versus' || cardTable) return;
    const refresh = () => { if (!document.hidden) void refreshLiveMatches(); };
    refresh();
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [loggedIn, zone, cardTable, refreshLiveMatches]);

  const GAME_NAME: Record<string, string> = { gomoku: '五子棋', xiangqi: '中国象棋', tictactoe: '井字棋' };

  const [inviteNotice, setInviteNotice] = useState('');

  const answerInvite = async (m: Match, action: 'accept' | 'decline') => {
    try {
      const res = await apiClient.post(`/battles/${m.id}/${action}`);
      setBattles((prev) => ({ ...prev, items: prev.items.map((match) => match.id === m.id
        ? { ...match, status: action === "accept" ? "playing" : "declined" } : match) }));
      refreshBattles();
      if (action === 'accept') {
        setCardTable(false);
        setDeepGame(m.game_code);
        setZone('versus');
        setSelected(m.game_code);
        setEntryMatch({ ...m, ...res.data });
      }
    } catch (err: any) {
      setInviteNotice(err?.response?.data?.detail || '操作失败，请到「我的对局」里处理');
    }
  };

  // 把任意未知路径统一规范成正式的 /404 入口（保留查询串，便于深链）
  useEffect(() => {
    const target = '/404';
    const p = window.location.pathname.replace(/\/+$/, '') || '/';
    if (p !== target) {
      try {
        window.history.replaceState({}, '', target + window.location.search + window.location.hash);
      } catch { /* 某些浏览器隐私模式可能拒绝 */ }
    }
  }, []);

  // 通知/深链带 ?zone=versus&match=<id> 时自动切到双人区并选中对应棋种
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const mid = q.get('match');
    if (q.get('zone') === 'versus') setZone('versus');
    if (!mid) return;
    apiClient.get(`/battles/${mid}`, { params: { include_moves: false } })
      .then((res) => {
        const code = res.data?.game_code;
        if (code) { setEntryMatch(res.data); setDeepGame(code); setZone('versus'); setSelected(code); }
      })
      .catch(() => setZone('versus'));
  }, []);

  useEffect(() => {
    let alive = true;
    apiClient.get('/minigames/games').then((res) => {
      if (!alive) return;
      const d = res.data || {};
      setGames(d.games || []);
      setZones(d.zones || zones);
      setSeason((s) => s || d.season || '');
    }).catch(() => undefined);
    apiClient.get('/minigames/seasons').then((res) => {
      if (alive) setSeasons(res.data?.seasons || []);
    }).catch(() => undefined);
    if (loggedIn) {
      apiClient.get('/minigames/me/status').then((res) => {
        if (alive) setTiers(res.data?.tiers || []);
      }).catch(() => undefined);
    }
    return () => { alive = false; };
  }, [loggedIn]);

  const zoneGames = useMemo(() => games.filter((g) => g.zone === zone), [games, zone]);
  useEffect(() => {
    // 深链指定的棋种只强制应用一次，避免用户手动切 tab 后被反复拉回
    if (deepGame && deepLockRef.current !== deepGame && zoneGames.some((g) => g.code === deepGame)) {
      deepLockRef.current = deepGame;
      if (selected !== deepGame) setSelected(deepGame);
      return;
    }
    if (zoneGames.length && !zoneGames.some((g) => g.code === selected)) {
      setSelected(zoneGames[0].code);
    }
  }, [zoneGames, selected, deepGame]);
  const current = zoneGames.find((g) => g.code === selected) || zoneGames[0];
  useTrafficView('/view/lobby');
  useTrafficView(cardTable ? '/game/doudizhu' : current ? `/game/arcade/${current.code}` : null);

  const bump = useCallback(() => setReload((n) => n + 1), []);

  return (
    <div className="min-h-dvh bg-wb-bg-page text-wb-text-primary">
      <div className="wb-layout-page max-w-6xl space-y-4 sm:space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-3 sm:rounded-3xl sm:p-7">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-wb-bg-subtle text-wb-brand"><Gamepad2 className="h-6 w-6" aria-hidden="true" /></div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">摸鱼游乐场</h1>
              <p className="mt-1 text-sm text-wb-text-muted">单人小游戏、在线棋局与好友牌桌</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">

            <a href="/" className="inline-flex items-center gap-2 rounded-xl border border-wb-border-subtle px-3 py-2 text-sm text-wb-text-secondary hover:bg-wb-bg-subtle"><Home className="h-4 w-4" /> 返回社区</a>
          </div>
        </header>

        {inviteNotice && (
          <div className="px-3 py-2 rounded-2xl bg-wb-danger/10 border border-wb-danger/30 text-2xs text-wb-danger">
            {inviteNotice}
          </div>
        )}

        {/* 页内对战邀请：有待接受邀请时直接横幅提示，不必跳去通知中心 */}
        {pendingInvites.length > 0 && (
          <div className="space-y-1.5">
            {pendingInvites.map((m) => (
              <div key={m.id} className="flex items-center gap-2 flex-wrap px-3 py-2 rounded-2xl bg-wb-info/10 border border-wb-info/30 text-2xs">
                <span className="flex-1 min-w-0 truncate text-wb-text-primary font-semibold">
                  {m.inviter_name || '有人'} 邀请你下{GAME_NAME[m.game_code] || '棋'}
                </span>
                <button type="button" onClick={() => void answerInvite(m, 'accept')}
                  className="h-7 px-3 rounded-capsule bg-wb-success text-white font-semibold shrink-0">接受并进入</button>
                <button type="button" onClick={() => void answerInvite(m, 'decline')}
                  className="h-7 px-3 rounded-capsule bg-wb-bg-surface border border-wb-border-subtle shrink-0">拒绝</button>
              </div>
            ))}
          </div>
        )}

        {/* 分区 + 赛季（全部榜单支持回看） */}
        <div className="flex items-center justify-between gap-2 flex-wrap p-2 rounded-2xl bg-wb-bg-surface border border-wb-border-subtle">
          <div className="flex items-center gap-1.5">
            {(['solo', 'versus'] as const).map((z) => (
              <button key={z} type="button" aria-pressed={!cardTable && zone === z} onClick={() => { setCardTable(false); setZone(z); setDeepGame(''); setEntryMatch(undefined); deepLockRef.current = ''; }}
                className={`h-9 px-3 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${!cardTable && zone === z ? 'bg-wb-text-primary text-wb-bg-page' : 'bg-wb-bg-subtle text-wb-text-secondary hover:text-wb-text-primary'}`}>
                {z === 'versus' ? '在线棋局' : zones[z]}
              </button>
            ))}
            <button type="button" aria-pressed={cardTable} onClick={() => setCardTable(true)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold whitespace-nowrap transition-colors ${cardTable ? 'bg-wb-text-primary text-wb-bg-page' : 'bg-wb-bg-subtle text-wb-text-secondary hover:text-wb-text-primary'}`}>
              <Spade className="h-3.5 w-3.5" aria-hidden="true" /> 斗地主
            </button>
          </div>
          <div className="flex items-center gap-1.5 text-2xs text-wb-text-muted">
            <Clock className="w-3.5 h-3.5" /> <span>赛季</span>
            <CustomDropdown
              value={season}
              onChange={(v) => setSeason(String(v))}
              options={(seasons.length ? seasons : [season || '']).filter(Boolean).map((s) => ({ value: s, label: s }))}
              icon={<Clock className="w-3 h-3" />}
              size="xs"
              align="right"
              menuWidth="w-32"
            />
          </div>
        </div>

        {cardTable ? (
          <Suspense fallback={<div className="py-16 text-center text-sm text-wb-text-muted">正在准备牌桌…</div>}>
            <DouDizhu userId={loggedIn && !identityReady ? null : myId || undefined} onPointsChange={bump} />
          </Suspense>
        ) : <>
        {/* 游戏 tab（注册中心下发，懒加载） */}
        <div className="wb-scroll-table flex gap-1.5 pb-1" aria-label="游戏列表">
          {zoneGames.map((g) => (
            <button key={g.code} type="button" onClick={() => {
              setSelected(g.code); setDeepGame(''); setEntryMatch(undefined); deepLockRef.current = '';
            }}
              className={`h-9 px-3 rounded-capsule text-2xs font-semibold whitespace-nowrap shrink-0 transition-colors ${current?.code === g.code ? 'bg-wb-text-primary text-wb-bg-page' : 'bg-wb-bg-surface border border-wb-border-subtle text-wb-text-secondary hover:text-wb-text-primary'}`}>
              {g.name}
            </button>
          ))}
        </div>

        {/* 游戏区 */}
        <div className="min-w-0 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-2 sm:rounded-3xl sm:p-4">
          <Suspense fallback={<div className="py-16 text-center text-2xs text-wb-text-muted">游戏加载中…</div>}>
            {current?.engine === 'iframe' && (
              <FleaGameFrame game={current} loggedIn={loggedIn} onScoreSubmitted={bump} />
            )}
            {current?.engine === 'react' && (
              <div className="space-y-2">
                <p className="text-3xs text-wb-text-muted px-1">登录后成绩计入赛季积分</p>
                <SnakeScored loggedIn={loggedIn} onDone={bump} />
              </div>
            )}
            {current?.engine === 'battle' && (
              <BoardGame
                key={current.code} gameCode={current.code as "gomoku" | "xiangqi" | "tictactoe"}
                loggedIn={loggedIn} myId={myId} matches={battles.items} activeSnapshot={battles.active}
                initialMatch={entryMatch} onActiveMatch={setActiveMatchId}
                onResult={reportBattleResult} refreshBattles={refreshBattles}
                liveMatches={liveMatches} spectatingMatchId={spectatingMatchId} setSpectatingMatchId={setSpectatingMatchId} onLiveMatchesRefresh={refreshLiveMatches} onSpectatorExit={clearSpectator} onSpectate={(matchId) => {
                  void apiClient.get(`/battles/${matchId}/spectate`).then((res) => {
                    setDeepGame(res.data.game_code); setZone('versus'); setSelected(res.data.game_code);
                    setEntryMatch({ ...res.data, observing: true }); setSpectatingMatchId(matchId); setActiveMatchId(matchId);
                  }).catch(() => setInviteNotice('该棋局已结束或暂时无法观战'));
                }}
              />
            )}
          </Suspense>
        </div>

        </>}

        {!cardTable && zone === 'versus' && <ChessBoards season={season} reload={reload} myId={myId} onInvite={refreshBattles} />}

        <section className="space-y-3" aria-label="赛季榜单">
          <div className="flex flex-wrap items-center gap-2">
            <Medal className="w-4 h-4 text-wb-brand" />
            <h2 className="text-xs font-bold">{season} 赛季榜单</h2>
            <span className="text-3xs text-wb-text-muted">切换上方赛季可回看历史</span>
          </div>
          <p className="text-xs text-wb-text-muted">当月斗地主签到每 100 积分折算总榜 1 分，最多加 3 分。赛季奖励仍需参加可计分的游戏。</p>
          <div className="grid sm:grid-cols-2 gap-3">
            <RankCard title="跨游戏总榜" url="/minigames/overall" season={season} reload={reload} unit=" 分" />
            {!cardTable && current?.zone === 'solo' && (
              <RankCard title={`${current.name} · 独立榜`} url={`/minigames/${current.code}/leaderboard`} season={season} reload={reload} />
            )}
            <RankCard title="连胜榜" url="/minigames/streak" season={season} reload={reload} unit=" 连胜" />
            <RankCard title="累计胜利榜" url="/minigames/wins" season={season} reload={reload} unit=" 胜" />
          </div>
        </section>

        {/* 勋章说明 */}
        <div className="p-4 rounded-2xl bg-wb-bg-surface border border-wb-border-subtle space-y-2">
          <div className="flex items-center gap-1.5 text-2xs font-semibold">
            <Medal className="w-3.5 h-3.5 text-wb-brand" /> 摸鱼勋章 · 每月结算，下月佩戴整月
          </div>
          <p className="text-3xs text-wb-text-muted leading-relaxed">
            总榜前三：{MEDAL_LABELS[0]}<br />
            连胜榜前三：{MEDAL_LABELS[1]}<br />
            累计胜利榜前三：{MEDAL_LABELS[2]}
          </p>
          <p className="text-3xs text-wb-text-muted/80">
            单游戏段位实时判定：🥉 有成绩 · 🥈 任意一款前 5 · 🥇 任意一款第 1
          </p>
          {tiers.length > 0 && (
            <div className="flex gap-1.5 flex-wrap">
              {tiers.map((t) => (
                <span key={t} className={`px-2 py-0.5 rounded-capsule border text-3xs font-semibold ${TIER_META[t]?.style || ''}`}>
                  {TIER_META[t]?.label || t}
                </span>
              ))}
            </div>
          )}
          <p className="text-3xs text-wb-text-muted/70">
            游戏来源：huazie/flea-game、stringify/ChineseChessOnline（MIT）。和棋中断连胜，认输计负；AI 练习不计分。
          </p>
        </div>
      </div>
    </div>
  );
}

export const NotFoundGame: React.FC = () => <GameLobby />;
