import { createContext, useContext } from 'react';
import type { Transition } from 'framer-motion';
import type { MotionLevel } from './appearance';

export const MotionLevelContext = createContext<MotionLevel>('full');
export function motionScroll(): 'auto' | 'smooth' {
  const { motion, lowEnd } = document.documentElement.dataset;
  return motion === 'off' || motion === 'soft' || lowEnd === 'true' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

const spring: Transition = { type: 'spring', stiffness: 395, damping: 34, mass: 0.88 };
const ease = [0.22, 0.8, 0.24, 1] as const;
const settle = [0.18, 0.86, 0.24, 1] as const;

export function useMotionProfile() {
  const level = useContext(MotionLevelContext);
  const lively = level === 'lively';
  const reduced = level === 'soft' || level === 'off';
  const fade: Transition = { type: 'tween', duration: level === 'off' ? 0 : 0.12 };
  const tween = (standard: number, extended: number): Transition =>
    reduced ? fade : { duration: lively ? extended : standard, ease: lively ? settle : ease };
  return {
    lively,
    reduced,
    spring: (original: Transition): Transition => reduced ? fade : lively ? spring : original,
    tween,
    switchTab: tween(0.18, 0.26),
    menu: tween(0.16, 0.2),
    dismiss: tween(0.2, 0.16),
    mask: tween(0.24, 0.18),
    panel: lively ? { ...spring, opacity: tween(0.2, 0.17) } : tween(0.32, 0.4),
    drawer: tween(0.42, 0.32),
    // 独立的 transform 可交给合成线程，列表更新时不必逐帧在 JS 拼接 x 值。
    drawerMotion: reduced ? {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: fade,
    } : lively ? {
      initial: { transform: 'translateX(100%)' },
      animate: { transform: 'translateX(0%)' },
      exit: { transform: 'translateX(100%)', transition: tween(0.42, 0.21) },
      transition: tween(0.42, 0.32),
    } : null,
    popover: (above: boolean) => lively ? {
      initial: { opacity: 0, y: above ? 6 : -6, scale: 0.976 },
      animate: { opacity: 1, y: 0, scale: 1 },
      exit: { opacity: 0, y: above ? 4 : -4, scale: 0.985, transition: tween(0.12, 0.13) },
      transition: tween(0.16, 0.2),
    } : {},
    layout: tween(0.24, 0.28),
  };
}
