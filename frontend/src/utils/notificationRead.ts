import type { NotificationItem } from '../types';

const GROUP_EVENTS = new Set(['like_post', 'like_comment', 'comment']);

// A read receipt applies only to the exact old aggregate; a new arrival may
// reuse the same topic but has a different head, total or unread count.
export function readSnapshotKey(item: NotificationItem) {
  return JSON.stringify([item.id, item.created_at, item.action_type, item.group_total ?? 1,
    item.group_unread_count ?? (item.is_read ? 0 : 1)]);
}
export function applyReadSnapshot(rows: NotificationItem[], item: NotificationItem): NotificationItem[] {
  const key = readSnapshotKey(item);
  let changed = false;
  const next = rows.map(row => {
    if (row.is_read || readSnapshotKey(row) !== key) return row;
    changed = true;
    return { ...row, is_read: true, group_unread_count: 0 };
  });
  return changed ? next : rows;
}
export function needsNotificationRegroup(item: NotificationItem) {
  // Even a single like may merge into an existing read stack. Detail rows
  // can also change the parent stack's count, so include all grouped types.
  return (item.group_total ?? 1) > 1 || GROUP_EVENTS.has(item.action_type);
}
