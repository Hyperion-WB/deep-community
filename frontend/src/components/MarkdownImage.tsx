import { useState, type ComponentProps } from 'react';
import { ImageLightbox } from './ImageLightbox';
import { ReadingImage } from './ReadingImage';

type Photo = { src: string; alt: string };

export function MarkdownImage({ node: _node, src, alt, title, width, height }: ComponentProps<'img'> & { node?: unknown }) {
  const [gallery, setGallery] = useState<{ photos: Photo[]; index: number } | null>(null);
  if (!src || typeof src !== 'string') return alt || null;

  function open(original: string, caption: string, image: HTMLElement) {
    const article = image.closest('[data-image-gallery]');
    const images = article ? Array.from(article.querySelectorAll<HTMLElement>('[data-reading-src]')) : [image];
    const photos = images.map(item => ({ src: item.dataset.readingSrc || '', alt: item.dataset.readingAlt || '正文图片' }));
    const index = images.indexOf(image);
    setGallery(index >= 0 && photos[index]?.src ? { photos, index } : { photos: [{ src: original, alt: caption }], index: 0 });
  }

  return <>
    <ReadingImage src={src} alt={alt} title={title} width={width} height={height} onOpen={open} />
    {gallery && <ImageLightbox {...gallery.photos[gallery.index]} onClose={() => setGallery(null)}
      index={gallery.index} total={gallery.photos.length}
      onPrev={gallery.index > 0 ? () => setGallery({ ...gallery, index: gallery.index - 1 }) : undefined}
      onNext={gallery.index + 1 < gallery.photos.length ? () => setGallery({ ...gallery, index: gallery.index + 1 }) : undefined} />}
  </>;
}
