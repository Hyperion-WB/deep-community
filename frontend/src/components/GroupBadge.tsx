import type { CSSProperties, FC } from 'react';
import { GROUP_BADGE_MAX_LEVEL, GROUP_BADGE_NAMES, groupBadgeAppearance } from './groupBadgePalette';

export { GROUP_BADGE_NAMES } from './groupBadgePalette';

interface Props {
  level: number;
  /** Only deliberately worn special badges provide display text. */
  specialName?: string | null;
  size?: 'xs' | 'sm';
  showLevel?: boolean;
}

export const GroupBadge: FC<Props> = ({
  level, specialName, size = 'xs', showLevel = true,
}) => {
  const badge = groupBadgeAppearance(level);
  const label = specialName?.trim() || badge.name;
  const isMax = badge.level === GROUP_BADGE_MAX_LEVEL;

  return (
    <span
      className={`wb-group-badge ${size === 'sm' ? 'wb-group-badge-sm' : ''}`}
      data-level={badge.level}
      data-static-gradient={badge.level >= 7 ? '1' : '0'}
      data-badge-finish={badge.finish}
      title={`群等级 Lv.${badge.level} · ${label}${isMax ? '（满级渐变铭牌）' : ''}`}
      style={{ background: badge.gradient, '--badge-glow': badge.glow } as CSSProperties}
    >
      {showLevel && <b className="wb-group-badge-lv">{badge.level}</b>}
      <span className="wb-group-badge-name">{label}</span>
    </span>
  );
};

export const badgeOptionList = GROUP_BADGE_NAMES.map((name, i) => ({
  value: i + 1, label: `Lv.${i + 1} · ${name}`,
}));
