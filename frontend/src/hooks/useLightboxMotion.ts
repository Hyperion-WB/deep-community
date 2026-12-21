import { useLayoutEffect, useRef } from 'react';
import { useMotionProfile } from '../utils/motion';

// 使用独立的 translate / scale，不覆盖图片缩放与拖拽的 transform。
function thumbnailFrame(image: HTMLImageElement, source: HTMLImageElement | null): Keyframe {
  const fallback = { opacity: 0, scale: '.95' };
  if (!source?.isConnected) return fallback;
  const start = source.getBoundingClientRect();
  const end = image.getBoundingClientRect();
  if (!start.width || !start.height || !end.width || !end.height ||
    start.bottom <= 0 || start.top >= innerHeight || start.right <= 0 || start.left >= innerWidth) return fallback;
  return {
    opacity: .32,
    translate: (start.x - end.x + (start.width - end.width) / 2) + 'px ' +
      (start.y - end.y + (start.height - end.height) / 2) + 'px',
    scale: String(Math.min(1, Math.max(.06, start.width / end.width, start.height / end.height))),
  };
}

export function useLightboxMotion(src: string | null, onClose: () => void) {
  const { lively } = useMotionProfile();
  const image = useRef<HTMLImageElement>(null);
  const source = useRef<HTMLImageElement | null>(null);
  const entering = useRef<Animation | null>(null);
  const closing = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    if (!src || !lively) return;
    const active = document.activeElement;
    const matches = (el: HTMLImageElement) => el !== image.current &&
      (el.getAttribute('src') === src || el.currentSrc === image.current?.src || el.src === src) &&
      !!el.getClientRects().length;
    const focused = active?.querySelector('img');
    source.current = focused && matches(focused) ? focused :
      Array.from(document.images).find(matches) ?? null;
    return () => {
      entering.current?.cancel();
      closing.current?.cancel();
      closing.current = null;
      source.current = null;
    };
  }, [src, lively]);

  function enter() {
    const node = image.current;
    if (!lively || !node?.animate || closing.current) return;
    entering.current?.cancel();
    entering.current = node.animate([thumbnailFrame(node, source.current),
      { opacity: 1, translate: 'none', scale: '1' }],
    { duration: 420, easing: 'cubic-bezier(.18,.86,.24,1)' });
  }

  function close() {
    if (closing.current) return;
    const node = image.current;
    if (!lively || !node?.animate || !node.naturalWidth) return onClose();
    const from = getComputedStyle(node);
    const frame = { opacity: from.opacity, translate: from.translate, scale: from.scale };
    entering.current?.cancel();
    const exit = node.animate([frame, thumbnailFrame(node, source.current)],
      { duration: 240, easing: 'ease-in-out', fill: 'forwards' });
    closing.current = exit;
    exit.onfinish = () => {
      if (closing.current === exit) onClose();
    };
  }
  return { image, enter, close, interrupt: () => entering.current?.cancel() };
}
