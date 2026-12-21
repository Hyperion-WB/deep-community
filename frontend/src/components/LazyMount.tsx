import React, { useEffect, useRef, useState } from 'react';

/**
 * 首屏以下内容的延迟挂载：
 * 进入视口（提前 rootMargin）后才渲染 children，避免榜单/专栏/友链等组件
 * 在首屏同时发起请求，把后端连接池挤满。
 */
export const LazyMount: React.FC<{
  children: React.ReactNode;
  /** 未挂载时占位高度，避免滚动条跳动；0 表示不占位 */
  minHeight?: number;
  rootMargin?: string;
}> = ({ children, minHeight = 0, rootMargin = '240px' }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (show) return;
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setShow(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShow(true);
          observer.disconnect();
        }
      },
      { rootMargin },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [show, rootMargin]);

  return <div ref={ref} style={show ? undefined : { minHeight }}>{show ? children : null}</div>;
};
