import { ImageLightbox } from './ImageLightbox';

interface Props {
  src: string | null;
  name?: string;
  onClose: () => void;
}

export function AvatarPreview({ src, name, onClose }: Props) {
  return src ? <ImageLightbox src={src} alt={name || '头像'} caption={name} onClose={onClose} /> : null;
}
