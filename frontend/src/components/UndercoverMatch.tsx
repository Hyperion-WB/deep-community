import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Clock3, Radar, Users, X } from 'lucide-react';
import type { UndercoverMatchController, UndercoverMatchView } from '../hooks/useUndercoverMatch';
import './undercover-match.css';

const SECONDARY = 'wb-match-action';
const PRIMARY = `${SECONDARY} wb-match-primary`;

function renderTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function useMatchSeconds(data: UndercoverMatchView) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (data.phase === 'idle' || data.phase === 'matched') return;
    const tick = () => setNow(performance.now());
    tick();
    const interval = window.setInterval(tick, 1000);
    const cutoff = window.setTimeout(tick, Math.max(0, Math.ceil(data.deadline - performance.now())) + 1);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(cutoff);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [data.deadline, data.phase]);
  return Math.min(data.remaining_seconds, Math.max(0, Math.ceil((data.deadline - now) / 1000)));
}

function MatchTimer({ data }: { data: UndercoverMatchView }) {
  const seconds = useMatchSeconds(data);
  return <span className="wb-match-time tabular-nums"><Clock3 size={13} aria-hidden="true" />{renderTime(seconds)}</span>;
}

const phaseTitle = (data: UndercoverMatchView) => data.phase === 'matched' ? '卧底 · 匹配成功'
  : data.phase === 'retry' ? (data.joined ? '卧底 · 匹配未满' : '卧底 · 等待下一轮') : '卧底 · 匹配中';

export function UndercoverMatchCapsule({ match, roomId, onOpen }: {
  match: UndercoverMatchController; roomId: string; onOpen: () => void;
}) {
  const { data } = match;
  if (!data || data.phase === 'idle' || (!data.joined && data.phase !== 'searching')) return null;
  return <LiveMatchCapsule key={JSON.stringify([roomId, data.round_id])} data={data} match={match} onOpen={onOpen} />;
}

function LiveMatchCapsule({ data, match, onOpen }: {
  data: UndercoverMatchView; match: UndercoverMatchController; onOpen: () => void;
}) {
  // Keep the shell, trigger and action mounted across both directions.
  // The compact viewport overrides this desktop preference via CSS.
  const [override, setOverride] = useState<boolean | null>(null);
  const [compact, setCompact] = useState(true);
  const actionId = useId();
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!slot) return;
    const sync = () => setCompact(getComputedStyle(slot).getPropertyValue('--wb-match-compact').trim() !== '0');
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(slot.closest('.wb-match-header-shell') ?? slot);
    return () => observer.disconnect();
  }, [slot]);
  const seconds = useMatchSeconds(data);
  if (!data.joined && (!seconds || !data.count)) return null;
  const expanded = !compact && (override ?? data.joined);
  const summary = data.phase === 'matched' ? '卧底匹配成功，进入游戏'
    : `${phaseTitle(data)}，当前 ${data.count} 人，剩余 ${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  return <div ref={setSlot} className="wb-match-slot" data-expanded={expanded}
    data-phase={data.phase} onKeyDown={event => {
      if (event.key === 'Escape' && expanded) {
        event.stopPropagation();
        event.currentTarget.querySelector<HTMLButtonElement>('.wb-match-toggle')?.focus({ preventScroll: true });
        setOverride(false);
      }
    }}>
    <div className="wb-match-capsule">
      <button type="button" className="wb-match-toggle"
        aria-label={compact ? `打开匹配详情，${summary}` : `${expanded ? '收起' : '展开'}卧底匹配提示，${summary}`}
        aria-expanded={compact ? undefined : expanded} aria-controls={compact ? undefined : actionId}
        onClick={() => compact ? onOpen() : setOverride(!expanded)}>
        <span className="wb-match-orb-face" aria-hidden="true">
          <Radar size={14} />{data.phase === 'matched' ? '入局' : renderTime(seconds)}
        </span>
        <span className="wb-match-info" aria-hidden="true">
          <span className="wb-match-radar"><Radar size={15} /></span>
          <span className="wb-match-capsule-label">{phaseTitle(data)}</span>
          <span className="wb-match-meta"><Users size={13} />{data.count}/{data.target}</span>
          {data.phase !== 'matched' && <span className="wb-match-time tabular-nums"><Clock3 size={13} />{renderTime(seconds)}</span>}
        </span>
      </button>
      <button id={actionId} type="button" className="wb-match-visitor-open" aria-hidden={!expanded}
        tabIndex={expanded ? 0 : -1} aria-disabled={!data.joined && match.busy}
        onClick={async event => {
          if (!expanded) return;
          if (data.joined) { onOpen(); return; }
          if (match.busy || performance.now() >= data.deadline) return;
          const trigger = event.currentTarget;
          if (!await match.act('join') && trigger.isConnected) onOpen();
        }}
        aria-label={data.joined ? '打开卧底匹配详情' : '加入卧底匹配'}>
        {data.joined ? '详情' : match.action === 'join' ? '加入中…' : '加入'}
        <ChevronRight size={13} aria-hidden="true" />
      </button>
    </div>
  </div>;
}

function RetryActions({ match, round }: { match: UndercoverMatchController; round: string | null }) {
  const [acceptedRound, setAcceptedRound] = useState<string | null>(null);
  const accepted = match.data?.confirmed === true || (round !== null && acceptedRound === round);
  return <div className="wb-match-controls">
    <button type="button" className={PRIMARY} disabled={match.busy || accepted} onClick={async () => {
      if (await match.act('continue')) setAcceptedRound(round);
    }}>{match.action === 'continue' ? '正在确认…' : accepted ? '已确认继续' : '继续匹配'}</button>
    <button type="button" className={SECONDARY} disabled={match.busy} onClick={() => void match.act('leave')}>
      {match.action === 'leave' ? '正在退出…' : '退出匹配'}
    </button>
  </div>;
}

export function UndercoverMatchSection({ match, onEnter, onHang, viewingGameId }: {
  match: UndercoverMatchController;
  onEnter: (id: string) => void;
  onHang: () => void;
  viewingGameId?: string | null;
}) {
  const { data, busy, error, action } = match;
  if (data?.phase === 'matched' && data.game_id === viewingGameId) return null;
  const canEnter = data?.phase === 'matched' && data.game_id;
  const retry = data?.phase === 'retry' && data.joined;
  const queued = data?.phase === 'searching' && data.joined;
  return <section className="wb-match-section" aria-label="卧底自动匹配" data-phase={data?.phase}>
    <div className="wb-match-section-top">
      <span className="wb-match-emblem"><Radar size={19} aria-hidden="true" /></span>
      <div className="min-w-0 flex-1">
        <strong className="block text-sm">{data && data.phase !== 'idle' ? phaseTitle(data) : '自动匹配'}</strong>
        <p className="mt-0.5 text-2xs text-wb-text-secondary">
          {canEnter ? '已为你入局，准备好后再进入。' : retry ? '人数不足，本轮未开局。倒计时结束后自动继续。'
            : queued ? '可以收起面板，匹配会继续进行。' : '10 人即开；3 分钟时满 5 人也开局。'}
        </p>
      </div>
      {data && (data.phase === 'searching' || data.phase === 'retry') && <MatchTimer data={data} />}
    </div>
    {data && (data.phase === 'searching' || data.phase === 'retry') && <div className="wb-match-progress" aria-label={`当前 ${data.count} 人，目标 ${data.target} 人`}>
      <div className="wb-match-track" aria-hidden="true">
        {Array.from({ length: data.target }, (_, index) => <i key={index} data-full={index < data.count} />)}
      </div>
      <span>{data.count}/{data.target} 人</span>
    </div>}
    {error && <p role="status" className="text-2xs text-wb-danger">{error}</p>}
    {retry && data ? <RetryActions match={match} round={data.round_id} />
      : <div className="wb-match-controls">
        {canEnter ? <button type="button" className={PRIMARY} onClick={() => onEnter(canEnter)}>进入游戏<ChevronRight size={14} /></button>
          : queued ? <button type="button" disabled={busy} className={SECONDARY} onClick={() => void match.act('leave')}>
            {action === 'leave' ? '正在退出…' : '退出匹配'}
          </button>
            : !data ? <button type="button" disabled={busy} className={SECONDARY} onClick={match.refresh}>
              {busy ? '读取匹配状态…' : '重试载入匹配'}
            </button>
              : <button type="button" disabled={busy || data.phase === 'retry'} className={PRIMARY} onClick={async () => { if (await match.act('join')) onHang(); }}>
                {action === 'join' ? '正在加入…' : data.phase === 'retry' ? '等待下一轮' : '开始匹配'}
              </button>}
      </div>}
  </section>;
}

export function UndercoverMatchPrompt({ match, onEnter, onDismiss }: {
  match: UndercoverMatchController; onEnter: (id: string) => void; onDismiss: () => void;
}) {
  const data = match.data;
  if (!data?.joined || (data.phase !== 'retry' && data.phase !== 'matched')) return null;
  return createPortal(
    <aside className="wb-match-prompt" aria-label="卧底匹配通知" data-phase={data.phase}>
      <div className="wb-match-prompt-top">
        <span className="wb-match-emblem"><Radar size={17} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1" role="status" aria-live="polite">
          <strong className="block text-sm">{data.phase === 'retry' ? '卧底匹配未满' : '卧底匹配成功'}</strong>
          <span className="block text-2xs text-wb-text-secondary">{data.phase === 'retry'
            ? '不足 5 人，倒计时结束后自动继续。' : `${data.count} 人已开局，可以进入游戏。`}</span>
        </div>
        {data.phase === 'retry' && <MatchTimer data={data} />}
        <button type="button" className="wb-match-close" aria-label="关闭匹配提示" onClick={onDismiss}><X size={15} /></button>
      </div>
      {match.error && <p role="status" className="text-2xs text-wb-danger">{match.error}</p>}
      {data.phase === 'retry' ? <RetryActions match={match} round={data.round_id} />
        : data.game_id && <div className="wb-match-controls"><button type="button" className={PRIMARY} onClick={() => onEnter(data.game_id!)}>进入游戏<ChevronRight size={14} /></button></div>}
    </aside>, document.body
  );
}
