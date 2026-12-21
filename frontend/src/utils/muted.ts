import { apiClient } from '../api/client';

export const MUTED_GROUPS_KEY = 'geek_chat_muted_groups';
export const MUTED_CONVS_KEY = 'geek_chat_muted_convs';
export const MUTED_AT_KEY = 'geek_chat_muted_at';

const read = (key: string): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

const emitSync = (groups: string[], convs: string[]) => {
  window.dispatchEvent(new CustomEvent('muted-sync', { detail: { groups, convs } }));
};

/** 把本地免打扰设置推送到云端（登录后多端同步）。 */
export const pushMutedToCloud = async (): Promise<void> => {
  if (!localStorage.getItem('access_token')) return;
  try {
    const { data } = await apiClient.put('/users/me/muted', {
      groups: read(MUTED_GROUPS_KEY),
      convs: read(MUTED_CONVS_KEY),
    });
    if (data?.updated_at) localStorage.setItem(MUTED_AT_KEY, String(data.updated_at));
  } catch {}
};

/** 登录/回到页面时从云端拉回；只有云端版本更新才覆盖本地，避免旧数据回滚。 */
export const syncMutedFromCloud = async (): Promise<void> => {
  if (!localStorage.getItem('access_token')) return;
  try {
    const res = await apiClient.get('/users/me/muted');
    const groups = res.data?.groups;
    const convs = res.data?.convs;
    const serverAt = Number(res.data?.updated_at || 0);
    const localAt = Number(localStorage.getItem(MUTED_AT_KEY) || 0);
    const localGroups = read(MUTED_GROUPS_KEY);
    const localConvs = read(MUTED_CONVS_KEY);
    if ((!groups || groups.length === 0) && (!convs || convs.length === 0)
        && (localGroups.length || localConvs.length)) {
      await pushMutedToCloud();
      return;
    }
    if (Array.isArray(groups) && Array.isArray(convs) && serverAt > localAt) {
      localStorage.setItem(MUTED_GROUPS_KEY, JSON.stringify(groups));
      localStorage.setItem(MUTED_CONVS_KEY, JSON.stringify(convs));
      localStorage.setItem(MUTED_AT_KEY, String(serverAt));
      emitSync(groups, convs);
    } else if (localAt > serverAt) {
      await pushMutedToCloud();
    }
  } catch {}
};
