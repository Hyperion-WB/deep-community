// Compact chat needs readable descriptions, never card payloads or an action launcher.
const labels: Record<string, string> = {
  chain: '成语接龙', feihua: '飞花令', poll: '群投票', fortune: '每日求签', fortune_card: '签文分享',
  post_share: '文章分享', dice: '掷骰子', checkin: '群签到',
};

export function compactCard(type: string, content: string): string {
  const label = Object.hasOwn(labels, type) ? labels[type] : '群通知';
  const prefix = '【' + label + '】';
  const raw = (content || '').trim();
  let fields: Record<string, unknown> = {};
  const structured = /^(?:\{|\[)/.test(raw);
  if (structured) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) fields = parsed as Record<string, unknown>;
    } catch { return prefix; }
  }
  const field = (key: string) => typeof fields[key] === 'string' ? fields[key].trim() : '';
  let detail = field('title') || field('label') || field('headline') || field('name') || field('text');
  if (type === 'dice') {
    const points = Number(fields.points);
    detail = Number.isInteger(points) && points >= 1 && points <= 6 ? String(points) + ' 点' : '';
  } else if (type === 'chain' || type === 'feihua') {
    const stage = ({ start: '开局', end: '已结束', wrong: '未通过', accept: '答对' } as Record<string, string>)[field('kind')];
    detail = [typeof stage === 'string' && stage, field('user_word') || field('word') ||
      (field('flag') ? '令字「' + field('flag') + '」' : field('text'))].filter(Boolean).join(' · ');
  } else if (!structured && ['checkin', 'fortune', 'poll'].includes(type)) {
    detail = raw;
  }
  return prefix + (detail && !/^(?:\{|\[)/.test(detail) ? ' ' + detail.replace(/\s+/g, ' ').slice(0, 108) : '');
}

export function compactSnippet(raw?: string | null) {
  const text = (raw || '').trim();
  // Historical reply snapshots may contain the truncated first part of a card.
  const card = text.match(/(?:^|[:：]\s*)(\{\s*"[\s\S]*)/);
  if (!card) return text === '[群互动消息]' ? '【群活动通知】' : text;
  const body = card[1];
  if (/"points"\s*:/.test(body)) return compactCard('dice', body);
  if (/"post_id"\s*:/.test(body)) return compactCard('post_share', body);
  if (/"flag"\s*:/.test(body)) return compactCard('feihua', body);
  if (/"(?:word|user_word|next)"\s*:/.test(body)) return compactCard('chain', body);
  if (/"(?:grade|label)"\s*:/.test(body)) return compactCard('fortune_card', body);
  if (/"(?:poll_id|options)"\s*:/.test(body)) return compactCard('poll', body);
  return '【群活动通知】';
}
