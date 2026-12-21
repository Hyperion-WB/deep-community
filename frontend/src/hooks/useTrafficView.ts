import { useEffect, useRef } from 'react';

// Fixed route/module and public game codes only. A local occurrence key may
// distinguish two articles/books, but must never be included in the payload.
const allowed = /^\/(?:home|feedback|help|books|write|daily|chat|profile|admin|rules|legal|links|checkin|habit|pet|view\/(?:article|book-detail|login|qr-login|notifications|lobby|chat\/(?:group|private|poll|quick))|game\/(?:doudizhu|arcade\/[a-z0-9][a-z0-9_-]{0,31}|group\/(?:undercover|draw|chain|feihua)))$/;

export function useTrafficView(path: string | null, occurrence = '') {
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!path || !allowed.test(path)) { seen.current = null; return; }
    const key = path + '\0' + occurrence;
    if (seen.current === key) return;
    let timer: number | undefined;
    const send = () => {
      if (document.hidden || seen.current === key) return;
      seen.current = key;
      // Random per navigation, no persistent cookie/device identifier.
      const event_id = globalThis.crypto?.randomUUID?.();
      void fetch('/api/ops/visit', {
        method: 'POST', credentials: 'omit', keepalive: true,
        referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, event_id }),
      }).catch(() => undefined);
    };
    const schedule = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(send, 250);
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', schedule); };
  }, [path, occurrence]);
}
