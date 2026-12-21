import { useState } from 'react';
import type { GroupChatMessage } from '../types';
import { FortuneMessageCard, readFortuneCard } from './DailyFortune';
import { DiceCube } from './minigames/DiceCube';
import { Postcard } from './Postcard';

const types = new Set(['chain', 'feihua', 'poll', 'fortune', 'fortune_card', 'post_share', 'dice', 'checkin']);
export const isGroupPostcard = (type?: string) => types.has(type || '');

type Props = {
  message: GroupChatMessage;
  member: boolean;
  onActivity: (kind: 'chain' | 'feihua' | 'poll') => void;
  onPost?: (id: string) => void;
  onFortune: () => void;
  onLevels: () => void;
  onRoll: () => void;
  rolling: boolean;
  compact?: boolean;
};

// 虚拟列表挂载历史消息时不重复播放骰子。
const played = new WeakSet<GroupChatMessage>();
function Dice({ message, value, compact }: { message: GroupChatMessage; value: number; compact: boolean }) {
  const [animate] = useState(() => !played.has(message) && Math.abs(Date.now() - Date.parse(message.created_at)) < 5000);
  return <span ref={el => { if (el) played.add(message); }}><DiceCube value={value} size={compact ? 26 : 42} animate={animate} /></span>;
}

function fields(raw: string): Record<string, unknown> {
  try {
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch { return {}; }
}
const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';

export function GroupPostcard({ message, member, onActivity, onPost, onFortune, onLevels, onRoll, rolling, compact = false }: Props) {
  const { msg_type: type, content } = message;
  if (type === 'checkin') return <Postcard scene="checkin" label="每日签到" title={content || '今日已签到'}
    meta="群成长" action={member ? '查看等级榜' : undefined} onOpen={member ? onLevels : undefined} />;
  if (type === 'fortune_card') {
    if (!compact) return <FortuneMessageCard content={content} onOpen={onFortune} />;
    const slip = readFortuneCard(content);
    return slip ? <Postcard scene="fortune" label="每日求签" title={slip.label + ' · ' + slip.grade}
      note={slip.quote || slip.wish} meta={slip.lucky || slip.date} action="查看签文" onOpen={onFortune} />
      : <span>每日求签</span>;
  }
  const data = fields(content);
  if (type === 'post_share') {
    const id = text(data.post_id);
    if (!id) return <span>[文章分享]</span>;
    return <Postcard scene="article" label="社区文章" title={text(data.title) || '分享文章'}
      note={text(data.summary)} meta={'@' + (text(data.author) || '社区用户')}
      href={'/p/' + encodeURIComponent(id)} onOpen={onPost && (() => onPost(id))} action="阅读原文" />;
  }
  if (type === 'dice') {
    const value = Number(data.points);
    if (!Number.isInteger(value) || value < 1 || value > 6) return <span>[骰子]</span>;
    return <Postcard scene="dice" label="群骰子" title={value + ' 点'} art={<Dice message={message} value={value} compact={compact} />}
      actionOnly meta="投掷结果" action={member ? (rolling ? '投掷中…' : '掷一次') : undefined} disabled={rolling} onOpen={member ? onRoll : undefined} />;
  }
  if (type === 'fortune' || type === 'poll') {
    const poll = type === 'poll';
    return <Postcard scene={poll ? 'poll' : 'fortune'} label="群互动" title={text(data.title) || (poll ? '群投票' : '每日求签')}
      note={text(data.text) || (!content.startsWith('{') ? content : '')}
      action={member ? (poll ? '查看投票' : '打开求签') : undefined} onOpen={member ? () => poll ? onActivity('poll') : onFortune() : undefined} />;
  }
  const poetry = type === 'feihua';
  const game = poetry ? '飞花令' : '成语接龙';
  const ended = data.kind === 'end';
  const start = data.kind === 'start';
  const flag = text(data.flag);
  const title = ended ? game + '战报' : poetry && flag ? '令字「' + flag + '」' : text(data.word) || text(data.user_word) || game;
  const duration = Number(data.duration);
  const meta = ended ? (Number(data.participants) || 0) + ' 人参与'
    : start && !poetry && text(data.next) ? '起接「' + text(data.next) + '」'
    : start && duration > 0 ? duration + ' 分钟' : text(data.user);
  return <Postcard scene={ended ? (poetry ? 'poetry-result' : 'result') : poetry ? 'feihua' : 'chain'}
    label={game + ' · ' + (ended ? '已结束' : start ? '开局' : data.kind === 'wrong' ? '未通过' : data.kind === 'accept' ? '答对' : '提示')}
    title={title}
    note={text(data.text) || (!content.startsWith('{') ? content : '')} meta={meta}
    action={member ? (ended ? '游戏面板' : poetry ? '打开飞花令' : '打开接龙') : undefined}
    onOpen={member ? () => onActivity(poetry ? 'feihua' : 'chain') : undefined} />;
}
