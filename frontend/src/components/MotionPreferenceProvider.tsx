import React, { useLayoutEffect, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { UI_PREFS_CHANGE_EVENT, getUiPreferences, type MotionLevel } from '../utils/appearance';
import { MotionLevelContext } from '../utils/motion';

function effectiveLevel(): MotionLevel {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'off';
  // 页面属性是当前实际选择；隐私模式下 localStorage 可能无法保存。
  const level = (document.documentElement.dataset.motion as MotionLevel | undefined) ?? getUiPreferences().motion;
  return level !== 'off' && document.documentElement.dataset.lowEnd === 'true' ? 'soft' : level;
}

export const MotionPreferenceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [level, setLevel] = useState(effectiveLevel);
  useLayoutEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setLevel(effectiveLevel());
    sync();
    media.addEventListener('change', sync);
    window.addEventListener(UI_PREFS_CHANGE_EVENT, sync);
    return () => {
      media.removeEventListener('change', sync);
      window.removeEventListener(UI_PREFS_CHANGE_EVENT, sync);
    };
  }, []);

  return (
    <MotionLevelContext.Provider value={level}>
      <MotionConfig reducedMotion={level === 'off' || level === 'soft' ? 'always' : 'user'} skipAnimations={level === 'off'}>
        {children}
      </MotionConfig>
    </MotionLevelContext.Provider>
  );
};
