import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './motion.css'
import './glass.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'
import { MotionPreferenceProvider } from './components/MotionPreferenceProvider.tsx'
import { applyCustomFont, getStoredCustomFont } from './utils/fontUtils'
import { applyColorPalette, getStoredPalette } from './utils/themePalette'
import { applyUiPreferences, getUiPreferences } from './utils/appearance'

// 在首次渲染前选好动效档位，避免较弱设备先播放一帧完整动画。
const cores = navigator.hardwareConcurrency || 8
const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 8
document.documentElement.dataset.lowEnd = String(cores <= 4 || memory <= 4)

// 初始化应用本地系统自定义字体设置
applyCustomFont(getStoredCustomFont());

// 初始化应用当前设备持久化的配色方案（不重复写入 localStorage）
applyColorPalette(getStoredPalette(), { persist: false, animate: false });

// 初始化字号 / 密度 / 动效 / 背景质感 / 代码块主题 / 强调色
applyUiPreferences(getUiPreferences());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <MotionPreferenceProvider>
        <App />
      </MotionPreferenceProvider>
    </ErrorBoundary>
  </StrictMode>,
)
