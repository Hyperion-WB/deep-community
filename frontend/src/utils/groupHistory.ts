import { apiClient } from '../api/client';
import type { GroupChatMessage } from '../types';

export const GROUP_PAGE_SIZE = 50;
export type GroupHistoryCursor = { token?: string; legacySeq?: number };

async function fetchGroupPage(room: string, signal: AbortSignal, page: number, cursor: GroupHistoryCursor | null) {
  const { data, headers } = await apiClient.get<GroupChatMessage[]>(`/chat/groups/${room}/messages`, {
    signal,
    params: {
      page, size: GROUP_PAGE_SIZE,
      ...(cursor?.token ? { before_cursor: cursor.token } : cursor?.legacySeq ? { before_seq_id: cursor.legacySeq } : {}),
    },
  });
  if (!Array.isArray(data)) throw new Error('群消息响应格式异常');
  const token = headers['x-next-history-cursor'];
  const legacySeq = Number(headers['x-next-cursor']);
  const next = typeof token === 'string' && token ? { token } : legacySeq > 0 ? { legacySeq } : null;
  const more = headers['x-has-more'] === '1'
    || (headers['x-has-more'] === undefined && data.length >= GROUP_PAGE_SIZE);
  return { data, next, more };
}

// 重连从最新页补到同步点；跳转未读从历史游标翻到目标。全部成功后一次提交，
// 避免逐页重排列表，也避免中途失败后把缺口误认为已同步。
export async function fetchGroupRange(
  room: string, signal: AbortSignal, page: number, cursor: GroupHistoryCursor | null,
  until?: { id: string; created_at?: string } | null,
) {
  let current = await fetchGroupPage(room, signal, page, cursor);
  const pages = [current.data];
  // undefined 只取一页；null 表示上次同步时群里还没有消息。
  while (until !== undefined && current.more && !signal.aborted) {
    if (until && current.data.some(m => m.id === until.id)) break;
    if (until?.created_at && Date.parse(current.data[0]?.created_at) < Date.parse(until.created_at)) break;
    const older = await fetchGroupPage(room, signal, ++page, current.next);
    if (!older.data.length && !older.more) {
      current = older;
      break;
    }
    if (!older.data.length || older.data[0].id === current.data[0]?.id) throw new Error('群消息分页未前进');
    pages.push(older.data);
    current = older;
  }
  return { data: pages.reverse().flat(), next: current.next, more: current.more, page };
}
