import type { NotificationPreferences } from '../types';

export const defaults: NotificationPreferences = {
  replies: true, mentions: true, announcements: true, quiet: false, start: '22:00', end: '08:00',
};

export function quietNow(prefs?: NotificationPreferences | null, date = new Date()) {
  if (!prefs?.quiet) return false;
  const now = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', timeZone: 'Asia/Shanghai' }).format(date);
  return prefs.start < prefs.end ? prefs.start <= now && now < prefs.end : now >= prefs.start || now < prefs.end;
}
