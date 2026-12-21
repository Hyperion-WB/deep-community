import { useLayoutEffect, useRef } from 'react';
import { useMotionProfile } from '../utils/motion';

/** 只有数值变化时才播放，列表第一次展示时保持静止。 */
export function AnimatedCount({ value, limit }: { value: number; limit?: number }) {
  const { lively } = useMotionProfile();
  const element = useRef<HTMLSpanElement>(null);
  const current = limit ? Math.min(limit + 1, value) : value;
  const last = useRef(current);
  useLayoutEffect(() => {
    const delta = current - last.current;
    last.current = current;
    if (!lively || !delta || document.hidden || !element.current?.animate) return;
    const animation = element.current.animate([
      { opacity: .25, translate: delta > 0 ? '0 .45em' : '0 -.45em' },
      { opacity: 1, translate: 'none' },
    ], { duration: 290, easing: 'cubic-bezier(.18,.86,.24,1)' });
    return () => animation.cancel();
  }, [current, lively]);
  return <span ref={element} className="inline-block tabular-nums">{limit && value > limit ? limit + '+' : value}</span>;
}
