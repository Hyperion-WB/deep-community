import { isChatUpload } from './chatUpload';

const imagePath = /^\/uploads\/(?:[\w-]+\/)*[\w.-]+\.(?:webp|gif|png|jpe?g)$/i;
const mediaToken = /(?<![\w./:%?=#@&-])(?:https?:\/\/[^\s/]+)?\/uploads\/[\w/.-]+\.(?:webp|gif|png|jpe?g)(?:\?[^\s<>"'()]+)?(?![\w./:%?=#@&-])/gi;

/** The quick composer and thumbnails share the site's same-origin upload policy.
 * Normalize absolute same-origin URLs to relative paths before displaying/sending. */
export function quickMediaUrl(raw: string): string | null {
  if (!/^(?:\/uploads\/|https?:\/\/)/i.test(raw) || raw.includes('\\') || !isChatUpload(raw)) return null;
  // Do not accept paths that only become upload paths after URL normalization.
  const rawPath = raw.split('?')[0];
  if (rawPath.includes('%') || /\/(?:\.|\.\.)(?=\/|#|$)/.test(rawPath)) return null;
  try {
    const url = new URL(raw, window.location.origin);
    return imagePath.test(url.pathname) && !url.username && !url.password
      ? url.pathname + url.search : null;
  } catch {
    return null;
  }
}

export function quickMediaIsSticker(url: string): boolean {
  return url.startsWith('/uploads/stickers/');
}

/** Photos/stickers have historically been sent as normal text, with the
 * image path either alone or beside a caption. Keep the caption visible. */
export function splitQuickChatMedia(content: string) {
  const images: string[] = [];
  // Legacy messages sometimes stored a literal "\n" right before the upload.
  const normalized = content.replace(/\\n(?=(?:https?:\/\/[^\s/]+)?\/uploads\/)/gi, '\n');
  const caption = normalized.replace(mediaToken, token => {
    const url = quickMediaUrl(token);
    if (!url) return token;
    if (!images.includes(url)) images.push(url);
    return '';
  }).trim();
  return { caption, images };
}
