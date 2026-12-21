import { useEffect, useRef, useState } from 'react';

// 接口返回相对时间，按本地接收时刻计算截止点，避免设备时钟与服务器有偏差。
export function gameDeadline(seconds: number) {
  return Date.now() + Math.max(0, Number(seconds) || 0) * 1000;
}

export function GameClock({ deadline, onExpire }: { deadline: number; onExpire?: () => void }) {
  const [now, setNow] = useState(Date.now);
  const expired = useRef<number | null>(null);
  const left = Math.max(0, Math.ceil((deadline - now) / 1000));
  useEffect(() => {
    if (!left) {
      if (expired.current !== deadline) {
        expired.current = deadline;
        onExpire?.();
      }
      return;
    }
    const tick = () => setNow(Date.now());
    const timer = window.setTimeout(tick, Math.min(1000, Math.max(0, deadline - Date.now())));
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [now, left, deadline, onExpire]);
  return <span className="tabular-nums">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>;
}
