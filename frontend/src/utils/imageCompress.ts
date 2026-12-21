/**
 * 浏览器负责控制上行尺寸；服务端负责图片真实性、资源上限和最终存储。
 * 截图 PNG 尽量直传，由服务器一次无损/有损编码；已在浏览器编码的 WebP
 * 可在符合服务器校验及体积预算时直接存储，避免文字和照片经历两遍有损压缩。
 */
/** 与后端 MAX_IMAGE_SIZE_MB / MAX_GIF_SIZE_MB 保持一致 */
export const MAX_IMAGE_UPLOAD_MB = 5;
export const MAX_GIF_UPLOAD_MB = 20;

/**
 * 上传前本地预检：明确告诉用户超的是哪个上限、超了多少，
 * 避免大 GIF 传到一半才被后端 413 打断（弱网下体感就是"卡住/失败"）。
 */
export function validateUploadFile(file: File): string | null {
  if (!file.type.startsWith('image/')) return '只能上传图片文件';
  const isGif = file.type === 'image/gif';
  const limitMb = isGif ? MAX_GIF_UPLOAD_MB : MAX_IMAGE_UPLOAD_MB;
  if (file.size > limitMb * 1024 * 1024) {
    const sizeMb = (file.size / 1024 / 1024).toFixed(1);
    return `${isGif ? '动图' : '图片'} ${sizeMb}MB 超过上限 ${limitMb}MB`;
  }
  return null;
}


// Only use container flags to decide whether it is safe to replace an image.
// All security/format validation is performed again on the server.
async function isAnimatedContainer(file: File): Promise<boolean> {
  if (file.type === 'image/gif') return true;
  if (file.type !== 'image/webp' && file.type !== 'image/png') return false;
  const view = new DataView(await file.slice(0, Math.min(file.size, 64 * 1024)).arrayBuffer());
  if (file.type === 'image/webp') {
    // Animated WebP must begin with RIFF WEBP VP8X, with the animation flag set.
    return view.byteLength >= 21 && view.getUint32(12) === 0x56503858 && (view.getUint8(20) & 2) !== 0;
  }
  // APNG acTL precedes IDAT. If it is not possible to inspect the prefix safely,
  // retain the original PNG rather than silently flattening an animation.
  for (let offset = 8; offset + 8 <= view.byteLength;) {
    const length = view.getUint32(offset);
    const type = view.getUint32(offset + 4);
    if (type === 0x6163544c) return true;
    if (type === 0x49444154 || type === 0x49454e44) return false;
    if (length > view.byteLength - offset - 12) return true;
    offset += 12 + length;
  }
  return true;
}

export async function precompressImage(
  file: File,
  maxDimension = 1600,
  quality = 0.78
): Promise<File> {
  let bitmap: ImageBitmap | undefined;
  try {
    if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
    // PNG screenshots often contain tiny, coloured text. Keep the original
    // whenever it already fits the upload budget, avoiding browser YUV loss.
    if (file.type === 'image/png' && file.size <= 300 * 1024) return file;
    if (await isAnimatedContainer(file)) return file;
    if (typeof createImageBitmap !== 'function') return file;
    if (file.size < 300 * 1024 && file.type === 'image/webp') return file;

    // Increase spatial detail by about 10%, keeping the normal server
    // edge cap (1920) and chat images distinctly smaller than article images.
    const target = Math.min(1920, Math.max(1, Math.round(maxDimension * 1.10)));
    const targetQuality = Math.min(0.9, Math.max(quality + 0.04, 0.82));
    // Decode once; prior code decoded the full-size source and then decoded it again.
    bitmap = await createImageBitmap(file);
    if (file.type === 'image/png' && file.size <= MAX_IMAGE_UPLOAD_MB * 1024 * 1024) {
      const sample = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(64, 64) : document.createElement('canvas');
      sample.width = sample.height = 64;
      const ctx = sample.getContext('2d');
      if (ctx && 'getImageData' in ctx) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(bitmap, 0, 0, 64, 64);
        const pixels = ctx.getImageData(0, 0, 64, 64).data;
        const palette = new Map<number, number>();
        for (let i = 0; i < pixels.length; i += 4) {
          const key = ((pixels[i] << 24) | (pixels[i + 1] << 16) | (pixels[i + 2] << 8) | pixels[i + 3]) >>> 0;
          palette.set(key, (palette.get(key) || 0) + 1);
        }
        const popular = [...palette.values()].sort((a, b) => b - a).slice(0, 8).reduce((a, b) => a + b, 0);
        if (popular >= 3687 && palette.size <= 512) return file;
      }
    }
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = Math.min(1, target / longest);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    if (scale === 1 && file.size < 600 * 1024) return file;

    let blob: Blob | null = null;
    if (typeof OffscreenCanvas !== 'undefined') {
      try {
        const off = new OffscreenCanvas(width, height);
        const ctx = off.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(bitmap, 0, 0, width, height);
          blob = await off.convertToBlob({ type: 'image/webp', quality: targetQuality });
        }
      } catch {
        blob = null;
      }
    }
    if (!blob) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, width, height);
      blob = await new Promise<Blob | null>(resolve =>
        canvas.toBlob(resolve, 'image/webp', targetQuality)
      );
    }
    // Old or restricted browsers may return PNG from an unsupported WebP
    // encoder. Never mislabel that fallback as WebP.
    if (!blob || blob.type !== 'image/webp' || blob.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]+$/, '') + '.webp';
    return new File([blob], name, { type: 'image/webp', lastModified: Date.now() });
  } catch {
    return file;
  } finally {
    bitmap?.close?.();
  }
}
