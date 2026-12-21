import axios from 'axios';

const API_BASE = '/api';

// 图片/动图上传专用超时：大 GIF 在弱网上行可能远超全局 15s，
// 用全局超时会把「还在传」误判成失败，请求被 abort 后用户只能重来一遍。
export const UPLOAD_TIMEOUT = 180000;

export const apiClient = axios.create({
  baseURL: API_BASE,
  // 全局超时：避免接口挂起导致页面永久骨架屏
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// JWT 的 sub 只用于前端竞态隔离，不作为身份验证依据；真实认证仍由服务端完成。
export function authOwner(token: string | null): string | null {
  if (!token) return null;
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const decoded = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '=')));
    return typeof decoded.sub === 'string' ? decoded.sub : token;
  } catch { return token; }
}
export type AuthSnapshot = { token: string | null; logoutStamp: string };
export const authSnapshot = (): AuthSnapshot => ({
  token: localStorage.getItem('access_token'),
  logoutStamp: localStorage.getItem('wb_auth_logout_stamp') || '',
});
export const sameAuthSession = (start: AuthSnapshot, now = authSnapshot()) =>
  start.logoutStamp === now.logoutStamp && authOwner(start.token) === authOwner(now.token);
function sessionChanged() {
  return Object.assign(new Error('登录状态已变更，请重新操作'), { code: 'ERR_CANCELED' });
}

// 请求拦截器: 附加 Access Token，且禁止旧账号的请求在新账号中自动重试。
apiClient.interceptors.request.use((config) => {
  const request = config as typeof config & { __authScope?: AuthSnapshot };
  const snapshot = authSnapshot();
  if (request.__authScope && !sameAuthSession(request.__authScope, snapshot)) throw sessionChanged();
  request.__authScope = snapshot;
  const token = snapshot.token;
  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

/**
 * 将后端 FastAPI 返回的 422 验证错误对象或数组安全转换为易读的友好中文错误提示字符串，
 * 杜绝因为 detail 为对象直接传入 React JSX 导致 Minified React error #31 白屏崩溃。
 */
export function formatApiErrorDetail(detail: any): string {
  if (!detail) return '操作失败，请重试';
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    const messages = detail.map((d: any) => {
      if (typeof d === 'string') return d;
      if (d && typeof d === 'object') {
        const fieldLoc = Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : '';
        const fieldNames: Record<string, string> = {
          username: '用户名',
          email: '电子邮箱',
          password: '密码',
          title: '文章标题',
          content_md: '文章正文',
          content: '内容',
          code: '邀请码',
        };
        const name = fieldNames[fieldLoc] || (fieldLoc ? String(fieldLoc) : '');
        if (d.type === 'string_too_short') {
          return `${name ? name + ' ' : ''}长度不能少于 ${d.ctx?.min_length || 3} 个字符`;
        }
        if (d.type === 'string_too_long') {
          const max = d.ctx?.max_length;
          return max
            ? `${name ? name + ' ' : ''}长度不能超过 ${max} 个字符`
            : `${name ? name + ' ' : ''}内容过长，请精简后再提交`;
        }
        if (d.type === 'string_pattern_mismatch') {
          return `${name ? name + ' ' : ''}格式不符合规范（仅支持汉字、英文字母、数字和下划线）`;
        }
        if (d.type === 'value_error') {
          return d.msg || '填写内容有误';
        }
        return `${name ? name + ': ' : ''}${d.msg || '格式错误'}`;
      }
      return String(d);
    });
    return messages.join('；');
  }
  if (typeof detail === 'object') {
    return detail.msg || detail.message || JSON.stringify(detail);
  }
  return String(detail);
}

// 刷新令牌单例：首屏并发多个 401 时只发一次 /auth/refresh，
// 避免"后到的刷新用了旧 refresh token 而失败"导致被误登出
let refreshPromise: Promise<string> | null = null;

// refresh token 现在由后端写入 HttpOnly Cookie（JS 读不到），
// 历史版本可能残留在 localStorage，这里主动清理，避免被 XSS 读取后继续可用。
try {
  localStorage.removeItem('refresh_token');
} catch {}

// localStorage 是同源标签共享的权威快照；广播只作通知，不再用可能迟到的消息覆盖 token。
const authChannel: BroadcastChannel | null =
  typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('geek_auth') : null;

if (authChannel) {
  authChannel.addEventListener('message', (event: MessageEvent) => {
    const data = event.data;
    const now = authSnapshot();
    if (data?.type === 'logout' && data.logoutStamp === now.logoutStamp && !now.token) {
      window.dispatchEvent(new CustomEvent('auth:expired', { detail: { reason: 'logout' } }));
    }
  });
}

export const broadcastLogout = () => {
  const logoutStamp = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
  localStorage.setItem('wb_auth_logout_stamp', logoutStamp);
  localStorage.removeItem('access_token');
  authChannel?.postMessage({ type: 'logout', logoutStamp });
};

// 同一标签内共用同一续签；支持 Web Locks 的浏览器还跨标签串行续签。
// 若别的标签已成功续签同一账号，直接采用新 token 而非重复轮换 Cookie。
let refreshScope: AuthSnapshot | null = null;
export const refreshAccessToken = (scope = authSnapshot()): Promise<string> => {
  if (!scope.token || !sameAuthSession(scope)) return Promise.reject(sessionChanged());
  const current = authSnapshot();
  if (current.token && current.token !== scope.token) return Promise.resolve(current.token);
  if (refreshPromise && refreshScope && sameAuthSession(refreshScope, scope)) return refreshPromise;

  const doRefresh = async () => {
    const before = authSnapshot();
    if (!sameAuthSession(scope, before)) throw sessionChanged();
    if (before.token && before.token !== scope.token) return before.token;
    try {
      const res = await axios.post(`${API_BASE}/auth/refresh`, undefined, { withCredentials: true, timeout: 15000 });
      const now = authSnapshot();
      if (!sameAuthSession(scope, now)) throw sessionChanged();
      // 别的页面在网络请求期间完成续签时，保留共享存储中的最新结果。
      if (now.token && now.token !== scope.token) return now.token;
      const accessToken = res.data?.access_token;
      if (typeof accessToken !== 'string' || !accessToken || authOwner(accessToken) !== authOwner(scope.token)) {
        throw sessionChanged();
      }
      localStorage.setItem('access_token', accessToken);
      return accessToken;
    } catch (err) {
      const now = authSnapshot();
      if (!sameAuthSession(scope, now)) throw sessionChanged();
      if (now.token && now.token !== scope.token) return now.token;
      throw err;
    }
  };
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  const task = locks?.request ? locks.request('wb-auth-refresh', doRefresh) : doRefresh();
  refreshPromise = task;
  refreshScope = scope;
  const release = () => {
    if (refreshPromise === task) { refreshPromise = null; refreshScope = null; }
  };
  void task.then(release, release);
  return task;
};

// 响应拦截器: 401 自动使用 Refresh Token 续签，并全局防范 422 异常对象导致 React 白屏
apiClient.interceptors.response.use(
  (response) => {
    const scope = (response.config as typeof response.config & { __authScope?: AuthSnapshot }).__authScope;
    if (scope && !sameAuthSession(scope)) throw sessionChanged();
    return response;
  },
  async (error) => {
    // nginx 限流（429）与网关错误直接返回 HTML 页面，不带 detail 字段。
    // 若原样抛给上层，界面只能显示"登录失败/操作失败"，用户无法区分"被限流"与"服务异常"。
    const scope: AuthSnapshot | undefined = error.config?.__authScope;
    if (scope && !sameAuthSession(scope)) throw sessionChanged();
    const resp = error.response;
    const hasReadableDetail = typeof resp?.data?.detail === 'string' && resp.data.detail.trim();
    if (resp && !hasReadableDetail) {
      if (resp.status === 429) {
        resp.data = { detail: '操作过于频繁，已被服务器限流，请等待约 1 分钟后再试' };
      } else if (resp.status === 502 || resp.status === 503 || resp.status === 504) {
        resp.data = { detail: '服务暂时不可用，请稍后重试' };
      }
    }

    // 全局防崩溃兜底：若 error.response.data.detail 不是字符串（例如 422 验证对象数组），统一格式化为可读字符串
    if (error.response?.data && error.response.data.detail !== undefined) {
      if (typeof error.response.data.detail !== 'string') {
        error.response.data.detail = formatApiErrorDetail(error.response.data.detail);
      }
    }

    // 被 nginx 限流（429）时对幂等的 GET 做两次退避重试：
    // 首屏并发十几个接口很容易瞬时撞上限流，重试一次通常就正常，
    // 没必要把「操作过于频繁」直接甩给用户。
    const retryMethod = String(error.config?.method || 'get').toLowerCase();
    if (error.response?.status === 429 && (retryMethod === 'get' || retryMethod === 'head')) {
      const retried = Number(error.config?.__rateRetry || 0);
      if (retried < 2) {
        error.config.__rateRetry = retried + 1;
        await new Promise((resolve) => setTimeout(resolve, retried === 0 ? 700 : 1600));
        return apiClient(error.config);
      }
    }

    const originalRequest = error.config;
    // 只有「拿不到 token 的认证流程」才跳过续签；/auth/me 必须走刷新，
    // 否则 refresh_token 有效也会被直接清空导致随机登出。
    const AUTH_FLOW_PATHS = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout', '/auth/github/', '/auth/gitee/'];
    const requestUrl = typeof originalRequest?.url === 'string' ? originalRequest.url : '';
    const isAuthEndpoint = AUTH_FLOW_PATHS.some((path) => requestUrl.includes(path));
    if (error.response?.status === 401 && originalRequest && !originalRequest._retry && !isAuthEndpoint && scope?.token) {
      originalRequest._retry = true;
      try {
        const accessToken = await refreshAccessToken(scope);
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${accessToken}`;
        return apiClient(originalRequest);
      } catch (refreshErr: any) {
        const status = refreshErr?.response?.status;
        // 只有服务端明确判定凭证无效（401/403）才登出。
        // 网络抖动、502、超时也会走到这里，把用户踢下线属于误伤 —— 让请求失败即可，
        // 下一个请求会带着仍然有效的 Cookie 重试。
        if ((status === 401 || status === 403) && sameAuthSession(scope) && authSnapshot().token === scope.token) {
          localStorage.removeItem('access_token');
          // 不用 location.href='/' 硬跳转：保留当前地址（含 ?post= 深链），由 App 处理
          window.dispatchEvent(new CustomEvent('auth:expired', { detail: { reason: 'expired' } }));
        }
        throw refreshErr;
      }
    }
    // 服务端对本次刚续签后的凭证仍返回 401：只有它仍是当前共享 token 才清理。
    if (error.response?.status === 401 && originalRequest?._retry && !isAuthEndpoint && scope?.token &&
        sameAuthSession(scope) && authSnapshot().token === scope.token) {
      localStorage.removeItem('access_token');
      window.dispatchEvent(new CustomEvent('auth:expired', { detail: { reason: 'expired' } }));
    }
    return Promise.reject(error);
  }
);
