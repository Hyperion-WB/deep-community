import { useState } from 'react';
import { apiClient } from '../api/client';
import type { UserProfile } from '../types';

export function FirstSteps({ user, go, onDismiss }: {
  user: UserProfile;
  go: (tab: string, helpTopic?: string) => void;
  onDismiss: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const active = user.status === 'active';
  const dismiss = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await apiClient.put('/users/me/onboarding/dismiss');
      onDismiss();
    } catch { setError(true); }
    finally { setSaving(false); }
  };
  const style = 'rounded-xl border border-wb-border-subtle p-3 text-left hover:bg-wb-bg-subtle';
  return <aside aria-label="新手入门" className="mx-auto my-4 max-w-4xl space-y-3 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-4 text-wb-text-primary">
    <div className="flex items-center justify-between">
      <h2 className="text-sm font-semibold">欢迎加入，想先试试哪一项？</h2>
      <button className="px-2 py-1 text-xs underline" disabled={saving} onClick={dismiss}>{saving ? '保存中…' : '跳过，不再显示'}</button>
    </div>
    <div className="grid gap-2 text-sm sm:grid-cols-3">
      <button className={style} onClick={() => window.dispatchEvent(new Event('community:open-topics'))}>找一个感兴趣的话题 <span aria-hidden>→</span></button>
      <button className={style} onClick={() => active ? go('write') : go('help', '发帖')}>{active ? '写第一篇帖子' : '先看发帖指南'} <span aria-hidden>→</span></button>
    </div>
    {!active && <p className="text-xs text-wb-text-muted">正式会员可发帖、种菜。你可以先浏览话题和教程。</p>}
    <button className="text-xs underline" onClick={() => go('help')}>打开帮助中心</button>
    {error && <span role="status" className="ml-3 text-xs">暂时无法保存，请重试</span>}
  </aside>;
}
