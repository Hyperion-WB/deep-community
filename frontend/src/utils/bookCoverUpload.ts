import { apiClient, UPLOAD_TIMEOUT } from '../api/client';
import { precompressImage, validateUploadFile } from './imageCompress';

export const BOOK_COVER_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif';

// The picker can return an empty or generic MIME type (for example, files
// dragged from a desktop). Mirror the server's actual image formats.
export function bookCoverMime(bytes: Uint8Array): string | null {
  const starts = (...prefix: number[]) => prefix.every((value, index) => bytes[index] === value);
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(0x47, 0x49, 0x46, 0x38, 0x37, 0x61) || starts(0x47, 0x49, 0x46, 0x38, 0x39, 0x61)) return 'image/gif';
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return null;
}

export async function uploadBookCover(file: File, signal: AbortSignal, onProgress: (value: number) => void) {
  const type = bookCoverMime(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (!type) throw new Error('封面支持 JPG、PNG、WebP 和 GIF。HEIC 等格式请先转换。');
  const image = file.type === type ? file : new File([file], file.name, { type, lastModified: file.lastModified });
  // A modestly oversized static source can still pass after local compression.
  // Cap the source size before decoding to avoid unnecessarily large work.
  if (image.size > 20 * 1024 * 1024) throw new Error('请先将封面缩小到 20 MB 以内。');
  signal.throwIfAborted();
  const compressed = await precompressImage(image, 1600, 0.86);
  const invalid = validateUploadFile(compressed);
  if (invalid) throw new Error(invalid);
  signal.throwIfAborted();
  const body = new FormData();
  body.append('file', compressed);
  // The shared Axios client defaults to JSON; explicit multipart lets the
  // browser adapter create a boundary, rather than serializing the File to {}.
  const { data } = await apiClient.post<{ url?: string }>('/posts/upload-image', body, {
    signal, timeout: UPLOAD_TIMEOUT, headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress: event => {
      if (event.total) onProgress(Math.min(99, Math.round(event.loaded / event.total * 100)));
    },
  });
  if (typeof data?.url !== 'string' || !data.url.trim()) throw new Error('图片上传未返回地址，请重试。');
  return data.url;
}
