import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Clock, Eye, MessageSquare, Users, Vote } from 'lucide-react';
import { apiClient } from '../api/client';
import { CustomDropdown } from './CustomDropdown';
import { FinishedUndercoverGame, UndercoverHistory, type UndercoverRoundSummary } from './UndercoverHistory';

type Phase = 'idle' | 'lobby' | 'speaking' | 'voting' | 'tie_speaking' | 'tie_voting' | 'finished';
type Mode = 'free' | 'turns';
type Action = 'create' | 'join' | 'leave' | 'start' | 'speak' | 'vote' | 'discuss' | 'end';
interface Game {
  id?: string;
  viewer_id?: string;
  phase: Phase;
  round?: number;
  deadline?: number | null;
  server_time: number;
  min_players: number;
  max_players: number;
  two_undercovers_min_players?: number;
  players?: { id: string; name: string; alive: boolean }[];
  joined?: boolean;
  alive?: boolean;
  can_manage?: boolean;
  my_word?: string | null;
  has_voted?: boolean;
  voted_ids?: string[];
  speech_exp_gain?: number;
  spoke?: boolean;
  vote_count?: number;
  speeches?: { id: string; text: string }[];
  history?: UndercoverRoundSummary[];
  active_games?: { id: string; phase: Phase; players: number; round: number; joined?: boolean; host: string; mode: Mode }[];
  current_speaker?: string | null;
  can_speak?: boolean;
  mode?: Mode;
  turn?: string;
  turn_started?: boolean;
  turn_ends_at?: number | null;
  vote_targets?: string[];
  discussion?: { key: string; id: string; text: string }[];
  winner?: 'civilians' | 'undercover' | 'cancelled';
  reason?: string;
  solution?: { civilian: string; undercover_word: string; undercover_id: string; undercover_ids?: string[] } | null;
}

const PHASE_LABEL = { idle: '尚未开局', lobby: '等待加入', speaking: '发言中', voting: '投票中', tie_speaking: '平票加赛发言', tie_voting: '平票加赛投票', finished: '本局结束' };
const ACTION_STYLE = 'rounded-xl bg-wb-brand px-3 py-2 text-xs font-semibold text-white disabled:opacity-45';
const SECONDARY_STYLE = 'rounded-xl border border-wb-border-subtle px-3 py-2 text-xs font-medium hover:bg-wb-bg-subtle disabled:opacity-45';

function errorText(error: unknown) {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : '暂时无法完成操作，请重试';
}

export function UndercoverPanel({ roomId, initialGameId, onGameViewed, matchSection }: { roomId: string; initialGameId?: string | null; onGameViewed?: (id: string | null) => void; matchSection?: ReactNode }) {
  const endpoint = `/chat/groups/${encodeURIComponent(roomId)}/undercover`;
  const [game, setGame] = useState<Game | null>(null);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(initialGameId || null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [clue, setClue] = useState('');
  const [target, setTarget] = useState('');
  const [discussion, setDiscussion] = useState('');
  const [speechGain, setSpeechGain] = useState<{ id?: string; amount: number } | null>(null);
  const typingTurn = useRef<string | null>(null);
  const deadlineRef = useRef<number | null>(null);
  const activeGames = useRef<Game['active_games']>([]);
  const [now, setNow] = useState(Date.now());
  const offset = useRef(0);
  const serverNow = useCallback(() => Date.now() - offset.current, []);
  const sequence = useRef(0);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const pendingCreate = useRef<{ id: string; mode: Mode } | null>(null);

  function apply(value: Game, requested: number) {
    if (!mounted.current || requested !== sequence.current) return;
    offset.current = Date.now() - value.server_time * 1000;
    deadlineRef.current = value.deadline ?? null;
    if (value.active_games) activeGames.current = value.active_games;
    setNow(Date.now());
    setGame({ ...value, active_games: value.active_games ?? activeGames.current });
  }

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    let loading = false;
    let pending = false;
    const load = async () => {
      if (document.hidden || controller.signal.aborted) return;
      if (loading || inFlight.current) { pending = true; return; }
      pending = false;
      loading = true;
      const requested = ++sequence.current;
      try {
        const suffix = selectedGameId ? `?game_id=${encodeURIComponent(selectedGameId)}` : '';
        const result = await apiClient.get<Game>(`${endpoint}/state${suffix}`, { signal: controller.signal });
        apply(result.data, requested);
        if (!controller.signal.aborted && requested === sequence.current && !selectedGameId && result.data.id) {
          setSelectedGameId(result.data.id);
        }
      } catch (reason) {
        if (!controller.signal.aborted && requested === sequence.current) setError(errorText(reason));
      } finally {
        loading = false;
        if (pending && !inFlight.current && !controller.signal.aborted) void load();
      }
    };
    const update = (event: Event) => {
      if ((event as CustomEvent<{ room_id: string }>).detail?.room_id === roomId) void load();
    };
    const interval = window.setInterval(() => { void load(); }, 6000);
    const tick = window.setInterval(() => {
      const wallTime = Date.now();
      setNow(wallTime);
      if (deadlineRef.current && wallTime >= deadlineRef.current * 1000 + offset.current) void load();
    }, 1000);
    const refresh = () => { void load(); };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('geek:undercover-update', update);
    void load();
    return () => {
      mounted.current = false;
      ++sequence.current;
      controller.abort();
      window.clearInterval(interval);
      window.clearInterval(tick);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('geek:undercover-update', update);
    };
  }, [endpoint, roomId, selectedGameId]);

  useEffect(() => {
    setClue('');
    setTarget('');
    setDiscussion('');
    typingTurn.current = null;
  }, [game?.id, game?.turn]);

  useEffect(() => {
    onGameViewed?.(game?.id ?? null);
    return () => onGameViewed?.(null);
  }, [game?.id, onGameViewed]);

  useEffect(() => {
    if (!speechGain) return;
    const timer = window.setTimeout(() => setSpeechGain(null), 3600);
    return () => window.clearTimeout(timer);
  }, [speechGain]);

  async function play(action: Action, mode?: Mode) {
    if (inFlight.current || !game) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    const requested = ++sequence.current;
    try {
      if (action === 'create' && mode && pendingCreate.current?.mode !== mode) {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        pendingCreate.current = { mode, id: Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('') };
      }
      const result = await apiClient.post<Game>(`${endpoint}/action`, {
        action, game_id: action === 'create' ? undefined : game.id,
        creation_id: action === 'create' ? pendingCreate.current?.id : undefined,
        round: action === 'create' ? undefined : game.round || undefined, turn: game.turn, mode,
        text: action === 'speak' ? clue.trim() : action === 'discuss' ? discussion.trim() : undefined,
        target: action === 'vote' ? target : undefined,
      });
      apply(result.data, requested);
      if (action === 'speak') {
        const amount = result.data.speech_exp_gain;
        if (mounted.current && requested === sequence.current && result.data.id === game.id &&
            typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0) {
          setSpeechGain({ id: game.id, amount });
        }
        setClue('');
      }
      if (action === 'vote') setTarget('');
      if (action === 'discuss') setDiscussion('');
      if (action === 'create') {
        pendingCreate.current = null;
        if (result.data.id) setSelectedGameId(result.data.id);
      }
    } catch (reason) {
      if (mounted.current) {
        setError(errorText(reason));
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) {
        setBusy(false);
        window.dispatchEvent(new CustomEvent('geek:undercover-update', { detail: { room_id: roomId } }));
      }
    }
  }

  const changeClue = (value: string) => {
    setClue(value);
    if (!value.trim() || game?.mode !== 'turns' || !game.can_speak || !game.id || !game.turn || game.turn_started) return;
    const { id, turn } = game;
    const key = `${id}:${turn}`;
    if (typingTurn.current === key) return;
    typingTurn.current = key;
    apiClient.post<Game>(`${endpoint}/action`, { action: 'typing', game_id: id, round: game.round, turn })
      .then(({ data }) => {
        if (!mounted.current || typingTurn.current !== key || data.id !== id || data.turn !== turn) return;
        deadlineRef.current = data.deadline ?? null;
        setGame(current => current?.id === id && current.turn === turn
          ? { ...current, deadline: data.deadline, turn_started: data.turn_started } : current);
      })
      .catch(() => { if (typingTurn.current === key) typingTurn.current = null; });
  };

  const archive = <UndercoverHistory key={roomId} endpoint={endpoint} now={serverNow} />;
  if (!game) return <div className="min-w-0 space-y-4">
    {matchSection}
    {archive}
    <p role="status" className="text-sm text-wb-text-muted">{error || '正在加载游戏…'}</p>
  </div>;
  const players = game.players || [];
  const living = players.filter((player) => player.alive);
  const voterIds = new Set(game.voted_ids || []);
  const hasVoted = game.has_voted === true || (game.viewer_id ? voterIds.has(game.viewer_id) : false);
  const voters = players.filter(player => voterIds.has(player.id));
  const name = (id: string) => players.find((player) => player.id === id)?.name ?? '群友';
  const active = ['speaking', 'voting', 'tie_speaking', 'tie_voting'].includes(game.phase);
  const remaining = game.deadline ? Math.max(0, Math.ceil((game.deadline * 1000 - now + offset.current) / 1000)) : null;
  const lastVote = game.history?.slice().reverse().find((round) => round.eliminated !== undefined);
  const currentTimeouts = game.history?.at(-1)?.timed_out ?? [];
  const speakingNow = game.current_speaker ? name(game.current_speaker) : '';
  const speaking = game.phase === 'speaking' || game.phase === 'tie_speaking';
  const turnRemaining = game.turn_ends_at ? Math.max(0, Math.ceil((game.turn_ends_at * 1000 - now + offset.current) / 1000)) : null;
  const twoUndercoversFrom = game.two_undercovers_min_players ?? 7;
  const displayHistory = (game.history || []).flatMap((round) => {
    const rows: { label: string; value: string }[] = [];
    Object.entries(round.speeches || {}).forEach(([id, text]) => rows.push({ label: `第${round.round}轮 ${name(id)} 发言`, value: text }));
    Object.entries(round.tie_speeches || {}).forEach(([id, text]) => rows.push({ label: `第${round.round}轮平票 ${name(id)} 发言`, value: text }));
    return rows;
  });

  return (
    <div className="min-w-0 space-y-4">
      {matchSection}
    {archive}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-wb-text-secondary">
        <span className="font-semibold text-wb-text-primary">{PHASE_LABEL[game.phase]}{game.round ? ` · 第 ${game.round} 轮` : ''}</span>
        {game.mode && <span>{game.mode === 'turns' ? '轮流发言' : '自由发言'}</span>}
        {players.length > 0 && <span className="inline-flex items-center gap-1"><Users size={14} />{players.length} 人参与</span>}
        {active && remaining !== null && <span className="inline-flex items-center gap-1 tabular-nums"><Clock size={14} />{speaking && game.mode === 'turns' && !game.turn_started && turnRemaining !== null
          ? `${remaining} 秒内开始输入 · 本回合 ${turnRemaining} 秒` : `${remaining} 秒`}</span>}
      </div>
      {speechGain && speechGain.id === game.id && <p role="status" className="text-xs text-wb-brand">有效发言 · +{speechGain.amount} 群经验</p>}
      {game.active_games && game.active_games.length > 0 && (
        <div className="flex min-w-0 flex-wrap gap-1.5" aria-label="群内卧底对局">
          {game.active_games.map((item) => (
            <button key={item.id} type="button" disabled={busy} aria-pressed={item.id === game.id}
              onClick={() => {
                if (item.id === game.id) return;
                ++sequence.current;
                typingTurn.current = null;
                setError('');
                setGame(null);
                setSelectedGameId(item.id);
              }}
              className={`max-w-full rounded-lg border px-2.5 py-1.5 text-left text-2xs disabled:opacity-60 ${item.id === game.id ? 'border-wb-brand bg-wb-brand/10 text-wb-brand' : 'border-wb-border-subtle bg-wb-bg-subtle'}`}>
              <span className="block break-all font-semibold">{item.host} · {item.mode === 'turns' ? '轮流发言' : '自由发言'}</span>
              <span>{PHASE_LABEL[item.phase]}{item.round ? ` · 第 ${item.round} 轮` : ''} · {item.players} 人{item.joined ? ' · 已加入' : ''}</span>
            </button>
          ))}
        </div>
      )}

      {game.phase === 'idle' && (
        <p className="text-xs leading-relaxed text-wb-text-secondary">
          邀请 {game.min_players}–{game.max_players} 位群友，各自描述拿到的词，再投票找出卧底。
          {game.min_players}–{twoUndercoversFrom - 1} 人 1 名卧底，{twoUndercoversFrom} 人及以上 2 名卧底。
        </p>
      )}
      {game.phase === 'lobby' && (
        <>
          <ul className="flex flex-wrap gap-1.5">
            {players.map((player) => <li key={player.id} className="max-w-full break-all rounded-lg bg-wb-bg-subtle px-2 py-1 text-xs">{player.name}</li>)}
          </ul>
          <p className="text-xs text-wb-text-muted">至少 {game.min_players} 人，最多 {game.max_players} 人。</p>
          <div className="flex flex-wrap gap-2">
            {game.joined
              ? <button disabled={busy} type="button" className={SECONDARY_STYLE} onClick={() => void play('leave')}>退出等待</button>
              : <button disabled={busy || players.length >= game.max_players} type="button" className={ACTION_STYLE} onClick={() => void play('join')}>加入游戏</button>}
            {game.can_manage && <button disabled={busy || players.length < game.min_players} type="button" className={ACTION_STYLE} onClick={() => void play('start')}>发词开局</button>}
          </div>
        </>
      )}

      {active && (
        <>
          {game.my_word && <div className="flex items-center gap-2 rounded-xl bg-wb-brand/10 p-3 text-sm"><Eye size={16} /> 仅你可见的词 <strong>{game.my_word}</strong></div>}
          <ul className="flex flex-wrap gap-1.5">
            {players.map((player) => <li key={player.id} className={`max-w-full break-all rounded-lg bg-wb-bg-subtle px-2 py-1 text-xs ${player.alive ? '' : 'line-through opacity-60'}`}>{player.name}</li>)}
          </ul>
          {lastVote && <p className="text-xs text-wb-text-secondary">
            第 {lastVote.round} 轮投票：{lastVote.eliminated ? `${name(lastVote.eliminated)} 被投出` : '无人被投出'}
          </p>}
          {currentTimeouts.length > 0 && <p className="text-xs text-wb-text-secondary">本轮超时出局：{currentTimeouts.map(name).join('、')}</p>}
          {(game.speeches ?? []).length > 0 && (
            <ol className="space-y-2 rounded-xl bg-wb-bg-subtle p-3">
              {game.speeches?.map(({ id, text }) => <li key={id} className="break-words text-xs"><strong>{name(id)}：</strong>{text}</li>)}
            </ol>
          )}
          {speaking && game.can_speak && (
            <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void play('speak'); }}>
              <label className="block text-xs" htmlFor="undercover-clue">{speakingNow ? `轮到 ${speakingNow} 发言` : '描述你拿到的词'}</label>
              <textarea id="undercover-clue" value={clue} onChange={(event) => changeClue(event.target.value)} maxLength={100} rows={2}
                className="w-full resize-y rounded-xl border border-wb-border-subtle bg-wb-bg-page p-2 text-sm" />
              <button type="submit" disabled={busy || !clue.trim()} className={ACTION_STYLE}><MessageSquare size={14} className="mr-1 inline" />发送描述</button>
            </form>
          )}
          {speaking && !game.can_speak && speakingNow && <p role="status" className="text-xs text-wb-text-secondary">轮到 {speakingNow} 发言</p>}
          {speaking && game.spoke && <p role="status" className="text-xs text-wb-text-muted">已发言，等待其他玩家。</p>}
          {(game.phase === 'voting' || game.phase === 'tie_voting') && (
            <div className="space-y-2">
              <p className="text-xs text-wb-text-secondary">已投票 {game.vote_count ?? voters.length} / {living.length}</p>
              {voters.length > 0 && <ul aria-label="投票进度" className="space-y-1 rounded-xl bg-wb-bg-subtle p-2 text-2xs [overflow-wrap:anywhere]">
                {voters.map(player => <li key={player.id}>【{player.name}】已投票</li>)}
              </ul>}
              {hasVoted && <p role="status" className="text-xs text-wb-text-muted">你已投票，等待结算。</p>}
              {game.alive && !hasVoted && (
                <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); void play('vote'); }}>
                  <CustomDropdown ariaLabel="选择投票对象" value={target} onChange={(value: string) => setTarget(value)}
                    className="max-w-full" menuWidth="16rem"
                    options={[{ value: '', label: '选择怀疑的玩家' }, ...living
                      .filter(player => game.vote_targets ? game.vote_targets.includes(player.id) : player.id !== game.viewer_id)
                      .map((player) => ({ value: player.id, label: player.name }))]} />
                  <button type="submit" disabled={busy || !target} className={ACTION_STYLE}><Vote size={14} className="mr-1 inline" />投票</button>
                </form>
              )}
              <section aria-label="投票讨论" className="space-y-2 rounded-xl border border-wb-border-subtle p-2.5">
                <h4 className="text-xs font-semibold">投票讨论 <span className="font-normal text-wb-text-muted">· 不计群经验</span></h4>
                <ol className="max-h-28 space-y-1 overflow-y-auto break-words text-xs [overflow-wrap:anywhere]">
                  {(game.discussion || []).map(line => <li key={line.key}><strong>{name(line.id)}：</strong>{line.text}</li>)}
                </ol>
                {game.alive && <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); void play('discuss'); }}>
                  <input aria-label="投票讨论内容" className="min-w-0 flex-1 rounded-lg border border-wb-border-subtle bg-wb-bg-page p-2 text-xs"
                    value={discussion} onChange={event => setDiscussion(event.target.value)} maxLength={100} />
                  <button type="submit" className={SECONDARY_STYLE} disabled={busy || !discussion.trim()}>发送讨论</button>
                </form>}
              </section>
            </div>
          )}
        </>
      )}

      {game.phase === 'finished' && <FinishedUndercoverGame game={game} />}
      {displayHistory.length > 0 && <details className="rounded-xl bg-wb-bg-subtle p-3"><summary className="cursor-pointer text-xs font-semibold">查看之前的发言</summary><div className="mt-2 space-y-1 text-xs">{displayHistory.map((row, index) => <p key={`${row.label}-${index}`}><strong>{row.label}：</strong>{row.value}</p>)}</div></details>}
      <details className="space-y-2 rounded-xl border border-wb-border-subtle p-2.5" open={game.phase === 'idle' || game.phase === 'finished' ? true : undefined}>
        <summary className="cursor-pointer text-xs font-semibold">发起新对局</summary>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} className={ACTION_STYLE} onClick={() => void play('create', 'free')}>发起自由发言局</button>
          <button type="button" disabled={busy} className={SECONDARY_STYLE} onClick={() => void play('create', 'turns')}>发起轮流发言局</button>
        </div>
        <p className="text-xs text-wb-text-secondary">轮流模式每人 30 秒，前 10 秒内需开始输入。发言超时的玩家本局出局。</p>
      </details>
      <details className="space-y-2 rounded-xl border border-wb-border-subtle p-2.5">
        <summary className="cursor-pointer text-xs font-semibold">投票与经验规则</summary>
        <ul className="list-disc space-y-1 pl-4 text-xs text-wb-text-secondary">
          <li>剩下 2 名平民和 2 名卧底时，游戏继续，不会立刻判卧底获胜。</li>
          <li>首次平票进入加赛；加赛投票还是平票，本轮无人被投出，进入下一轮。</li>
          <li>投票时只公布谁已经投票，不公布投给了谁。投票讨论不计群经验。</li>
        </ul>
      </details>
      {(active || game.phase === 'lobby') && game.can_manage && <button type="button" disabled={busy} className={SECONDARY_STYLE} onClick={() => void play('end')}>结束本局</button>}
      {error && <p role="alert" className="text-xs text-wb-danger">{error}</p>}
    </div>
  );
}
