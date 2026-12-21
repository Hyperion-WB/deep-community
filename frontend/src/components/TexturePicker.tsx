import React, { useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { CustomDropdown } from './CustomDropdown';
import { Modal } from './Modal';
import { TEXTURE_PRESETS, type TextureId } from '../utils/appearance';

interface Props {
  value: TextureId;
  onChange: (value: TextureId) => void;
  onBrightConfirm?: () => void;
}

export const TexturePicker: React.FC<Props> = ({ value, onChange, onBrightConfirm }) => {
  const [pendingBright, setPendingBright] = useState<TextureId | null>(null);
  return (
    <div className="min-w-0">
      <CustomDropdown value={value} ariaLabel="背景质感" size="sm" align="right" menuWidth="w-80"
        options={TEXTURE_PRESETS.map(item => ({
          value: item.value, label: item.label, description: item.desc, badge: item.bright ? '特效' : undefined,
        }))}
        onChange={(next: TextureId) => {
          if (TEXTURE_PRESETS.find(item => item.value === next)?.bright) setPendingBright(next);
          else onChange(next);
        }}
      />
      <Modal open={!!pendingBright} onClose={() => setPendingBright(null)} zIndex={410} widthClass="max-w-md" ariaLabel="闪光弹模式确认">
        <div className="px-6 pt-5 pb-4 border-b border-wb-border-subtle flex items-start gap-3">
          <div className="p-2 rounded-xl bg-wb-warn/15 text-wb-warn border border-wb-warn/25 shrink-0">
            <TriangleAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-wb-text-primary">前方高能：闪光弹模式</h3>
            <p className="text-2xs text-wb-text-muted">这不是演习，这是真的会很亮。</p>
          </div>
        </div>

        <div className="px-6 py-4 space-y-2.5 text-xs text-wb-text-secondary leading-relaxed">
          <p>
            打开之后，页面背后会跑起一层 WebGL 流体：色彩一直在缓慢流动，
            鼠标拖一下还会炸开一簇新的颜色。很好玩，也很容易让人忘记自己在干什么。
          </p>
          <p>使用建议（认真的）：</p>
          <ul className="space-y-1 pl-4 list-disc marker:text-wb-warn/70">
            <li>白天用最好看，深夜全屏盯着会比较费眼；</li>
            <li>投屏/开会前记得换回「极光」，不然同事会记恨你；</li>
            <li>截图分享效果极佳，但别拿它当长时间阅读背景。</li>
          </ul>
          <p className="text-2xs text-wb-warn/90 leading-relaxed">
            严肃提醒：若你对闪烁或强光敏感，或有光敏性癫痫史，请勿使用此背景。
            使用中出现眼部不适，请立即切回「极光」或「纯色」。
          </p>
        </div>

        <div className="px-6 pb-5 pt-1 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setPendingBright(null)}
            className="wb-pressable px-3.5 py-1.5 rounded-capsule border border-wb-border-strong bg-wb-bg-subtle text-wb-text-primary text-xs font-semibold"
          >
            算了，低调点
          </button>
          <button
            type="button"
            onClick={() => {
              const next = pendingBright;
              setPendingBright(null);
              if (next) {
                onChange(next);
                onBrightConfirm?.();
              }
            }}
            className="wb-pressable px-3.5 py-1.5 rounded-capsule bg-wb-warn text-white text-xs font-bold"
          >
            我就要闪
          </button>
        </div>
      </Modal>
    </div>
  );
};
