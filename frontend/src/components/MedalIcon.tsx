import type { WornMedal } from '../types';
import React from 'react';
import {
  Award,
  Bomb,
  BookOpen,
  Bug,
  Calendar,
  Circle,
  Code2,
  Coffee,
  Compass,
  Copy,
  DoorOpen,
  Gamepad2,
  Handshake,
  Heart,
  Layers,
  MessageSquare,
  Moon,
  PenLine,
  Pointer,
  Printer,
  RefreshCw,
  Rocket,
  Satellite,
  Scroll,
  Sparkles,
  Target,
  Terminal,
  Trophy,
  Users,
} from 'lucide-react';

/** 勋章图标统一走线性图标，不使用 emoji（风格更克制，也更像产品而不是生成内容） */
const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  pen: PenLine,
  heart: Heart,
  calendar: Calendar,
  users: Users,
  message: MessageSquare,
  book: BookOpen,
  code: Code2,
  moon: Moon,
  compass: Compass,
  award: Award,
  rocket: Rocket,
  sparkles: Sparkles,
  target: Target,
  scroll: Scroll,
  handshake: Handshake,
  bug: Bug,
  layers: Layers,
  satellite: Satellite,
  pointer: Pointer,
  gamepad: Gamepad2,
  bomb: Bomb,
  refresh: RefreshCw,
  circle: Circle,
  trophy: Trophy,
  // 彩蛋专用图标
  terminal: Terminal,
  printer: Printer,
  copy: Copy,
  coffee: Coffee,
  door: DoorOpen,
};

export const MEDAL_ICON_KEYS = Object.keys(ICON_MAP);

export const MedalIcon: React.FC<{ name?: string; className?: string }> = ({
  name,
  className = 'w-4 h-4',
}) => {

  if (name && /[^\x00-\x7F]/u.test(name)) return <span className={className} aria-hidden="true">{name}</span>;
  const Component = (name && ICON_MAP[name]) || Trophy;
  return <Component className={className} />;
};

export function WornMedals({ medals, showNames = false }: { medals?: WornMedal[]; showNames?: boolean }) {
  if (!medals?.length) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {medals.slice(0, 2).map((medal) => (
        <span key={medal.code} title={medal.name} aria-label={medal.name} role="img"
          className="inline-flex items-center gap-1 rounded-capsule border border-wb-warn/25 bg-wb-warn/10 px-1.5 py-0.5 text-3xs font-semibold text-wb-text-primary">
          <MedalIcon name={medal.icon} className="h-3 w-3 shrink-0 text-wb-warn leading-none" />
          {showNames && <span>{medal.name}</span>}
        </span>
      ))}
    </span>
  );
}

export function DesktopPetBadge({ level }: { level?: number | null }) {
  if (level == null || !Number.isInteger(level) || level < 1 || level > 7) return null;

  const label = `桌宠勋章 Lv.${level}`;
  return (
    <span title={label} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-capsule border border-wb-warn/25 bg-wb-warn/10 px-1.5 py-0.5 font-semibold text-3xs text-wb-text-primary">
      <Award className="h-3 w-3 shrink-0 text-wb-warn" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
