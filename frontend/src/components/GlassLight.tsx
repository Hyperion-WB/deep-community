import { useEffect, useRef } from 'react';

// 只在导航条内移动一小块高光。指针离开时不再调度帧，也不触发 React 渲染。
export function GlassLight() {
  const light = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = light.current;
    const strip = node?.parentElement;
    const bar = strip?.parentElement;
    if (!node || !strip || !bar) return;
    const enabled = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) and (forced-colors: none) and (not (prefers-reduced-transparency: reduce))');
    let frame = 0;
    let x = 0;
    const move = (event: PointerEvent) => {
      if (!enabled.matches || event.pointerType === 'touch') return;
      x = event.clientX;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        node.style.transform = 'translate3d(' + (x - strip.getBoundingClientRect().left) + 'px,0,0)';
        node.style.opacity = '1';
      });
    };
    const clear = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      node.style.opacity = '0';
    };
    bar.addEventListener('pointermove', move, { passive: true });
    bar.addEventListener('pointerleave', clear);
    bar.addEventListener('pointercancel', clear);
    enabled.addEventListener('change', clear);
    return () => {
      clear();
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerleave', clear);
      bar.removeEventListener('pointercancel', clear);
      enabled.removeEventListener('change', clear);
    };
  }, []);

  return <span className="wb-glass-light" aria-hidden="true"><span ref={light} /></span>;
}
