import { useEffect, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { apiClient } from '../api/client';

type Reminder = { game_id: string; turn: string; kind: 'speak' | 'vote'; deadline: number; server_time: number };
const keyOf = (reminder: Reminder) => `${reminder.game_id}:${reminder.turn}:${reminder.kind}`;

export function UndercoverReminders({ roomId, viewedGameId, onOpen }: { roomId: string; viewedGameId: string | null; onOpen: (id: string) => void }) {
  const [reminders, setReminders] = useState<(Reminder & { expiresAt: number })[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const current = reminders.find(reminder => reminder.game_id !== viewedGameId && !hidden.has(keyOf(reminder)) && reminder.expiresAt > Date.now());

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    let pending = false;
    const load = async () => {
      if (document.hidden || controller.signal.aborted) return;
      if (loading) { pending = true; return; }
      loading = true;
      try {
        const { data } = await apiClient.get<Reminder[]>(`/chat/groups/${roomId}/undercover/reminders`, { signal: controller.signal });
        if (!controller.signal.aborted && Array.isArray(data)) {
          const now = Date.now();
          setReminders(data.map(item => ({ ...item, expiresAt: now + (item.deadline - (item.server_time ?? Math.floor(now / 1000))) * 1000 })).sort((a, b) => a.expiresAt - b.expiresAt));
        }
      } catch { /* 实时帧或下次轮询会重试。 */ }
      finally {
        loading = false;
        if (pending) { pending = false; void load(); }
      }
    };
    const onUpdate = (event: Event) => {
      if ((event as CustomEvent<{ room_id: string }>).detail?.room_id === roomId) void load();
    };
    window.addEventListener('geek:undercover-update', onUpdate);
    document.addEventListener('visibilitychange', load);
    const timer = window.setInterval(load, 12_000);
    void load();
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('geek:undercover-update', onUpdate);
      document.removeEventListener('visibilitychange', load);
    };
  }, [roomId]);

  useEffect(() => {
    if (!current) return;
    const timer = window.setTimeout(() => {
      setReminders(items => items.filter(item => keyOf(item) !== keyOf(current)));
    }, Math.max(0, current.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [current]);

  if (!current) return null;
  return <div role="status" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-wb-border-subtle bg-wb-brand/10 px-3 py-2 text-xs text-wb-text-primary">
    <span className="flex min-w-0 items-center gap-1.5"><Bell size={14} className="text-wb-brand" />谁是卧底 · {current.kind === 'speak' ? '轮到你发言了' : '投票已开始'}</span>
    <div className="flex items-center gap-2">
      <button type="button" className="font-semibold text-wb-brand hover:underline" onClick={() => onOpen(current.game_id)}>打开对局</button>
      <button type="button" aria-label="关闭卧底提醒" className="rounded p-1 hover:bg-wb-bg-subtle" onClick={() => setHidden(items => new Set(items).add(keyOf(current)))}><X size={14} /></button>
    </div>
  </div>;
}
