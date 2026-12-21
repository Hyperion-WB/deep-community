import { useState } from 'react';
import { apiClient } from '../api/client';
import type { NotificationPreferences, UserProfile } from '../types';
import { defaults } from '../utils/notificationPrefs';

export function NotificationSettings({ user, onSaved }: { user: UserProfile; onSaved: (user: UserProfile) => void }) {
  const [prefs, setPrefs] = useState({ ...defaults, ...user.notification_prefs });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const update = (patch: Partial<NotificationPreferences>) => { setMessage(''); setPrefs({ ...prefs, ...patch }); };
  const invalid = prefs.quiet && (!prefs.start || !prefs.end || prefs.start === prefs.end);
  const save = async () => {
    if (invalid || saving) return;
    setSaving(true);
    try {
      const res = await apiClient.put<NotificationPreferences>('/users/me/notification-preferences', prefs);
      onSaved({ ...user, notification_prefs: res.data });
      setMessage('通知偏好已保存');
    } catch { setMessage('保存失败，请重试'); }
    finally { setSaving(false); }
  };
  return <fieldset disabled={saving} className="rounded-3xl border border-wb-border-subtle bg-wb-bg-surface p-5 space-y-3 text-sm">
    <h3 className="font-semibold">通知偏好</h3>
    <p className="text-xs text-wb-text-secondary">关闭提醒不会删除收件箱或群公告记录。菜园细分提醒、会话免打扰仍独立生效。</p>
    <div className="grid gap-3 sm:grid-cols-2">
      {([['replies','评论与回复'], ['mentions','@ 提及'], ['announcements','群公告弹窗'], ['quiet','定时静音（北京时间）']] as const)
        .map(([key, label]) => <label key={key}><input type="checkbox" checked={prefs[key]} onChange={e => update({ [key]: e.target.checked })} /> {label}</label>)}
    </div>
    {prefs.quiet && <div className="flex flex-wrap gap-3">
      <label>开始 <input type="time" value={prefs.start} onChange={e => update({start: e.target.value})} className="bg-wb-bg-page p-1" /></label>
      <label>结束 <input type="time" value={prefs.end} onChange={e => update({end: e.target.value})} className="bg-wb-bg-page p-1" /></label>
      <span className="text-xs text-wb-text-muted">静音期间暂停通知红点、群公告弹窗和桌面提醒，可跨午夜。聊天未读数保留。</span>
    </div>}
    <button disabled={invalid || saving} className="rounded-full px-4 py-2 bg-wb-text-primary text-wb-bg-page disabled:opacity-50" onClick={save}>
      {saving ? '保存中…' : '保存通知偏好'}</button>
    <span role="status" className="ml-3 text-xs">{invalid ? '请设置不同的起止时间' : message}</span>
  </fieldset>;
}
