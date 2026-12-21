import { motion, useIsPresent, type HTMLMotionProps } from 'framer-motion';

// 视觉退场与逻辑关闭分离。旧层不再拦截点击、Tab 或读屏，重新打开时立即恢复。
export function PresenceLayer(props: HTMLMotionProps<'div'>) {
  const present = useIsPresent();
  return <motion.div {...props} inert={!present} aria-hidden={present ? props['aria-hidden'] : true} />;
}
