import { useEffect, useRef, type ReactNode } from 'react';

export function FeedRail({ label, className, children }: { label: string; className: string; children: ReactNode }) {
  const railRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    let frame = 0;
    let lastTop: number | undefined;
    const measure = () => {
      frame = 0;
      if (!rail.clientWidth) return;
      const top = Math.ceil(rail.getBoundingClientRect().top);
      if (top === lastTop) return;
      lastTop = top;
      rail.style.setProperty('--wb-rail-visible-top', top + 'px');
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };

    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    resize?.observe(rail);
    const main = rail.closest('main');
    if (main) resize?.observe(main);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      resize?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <aside ref={railRef} aria-label={label} tabIndex={0} className={'wb-feed-rail focus-visible:outline focus-visible:outline-wb-brand ' + className}>
      {children}
    </aside>
  );
}
