import { useLayoutEffect, useSyncExternalStore, type RefObject } from 'react';

const narrow = '(max-width: 639px), (max-height: 480px) and (pointer: coarse)';
const query = () => window.matchMedia(narrow);

function subscribe(onChange: () => void) {
  const media = query();
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

export function usePhoneLayout() {
  return useSyncExternalStore(subscribe, () => query().matches, () => false);
}

// A keyboard can shrink the visual viewport without shrinking 100dvh.
export function useOverlayViewport(open: boolean, layer: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = layer.current;
    const view = window.visualViewport;
    if (!open || !el || !view) return;
    const handset = window.matchMedia('(pointer: coarse)');
    let frame = 0;
    function update() {
      if (!el || !view) return;
      if (handset.matches && Math.abs(view.scale - 1) < 0.02) {
        el.style.setProperty('--wb-visible-height', Math.round(view.height) + 'px');
        el.style.setProperty('--wb-visible-top', Math.round(view.offsetTop) + 'px');
      } else {
        el.style.removeProperty('--wb-visible-height');
        el.style.removeProperty('--wb-visible-top');
      }
    }
    function enqueue() {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(update);
    }
    update();
    view.addEventListener('resize', enqueue);
    view.addEventListener('scroll', enqueue);
    handset.addEventListener('change', enqueue);
    return () => {
      window.cancelAnimationFrame(frame);
      view.removeEventListener('resize', enqueue);
      view.removeEventListener('scroll', enqueue);
      handset.removeEventListener('change', enqueue);
    };
  }, [open, layer]);
}
