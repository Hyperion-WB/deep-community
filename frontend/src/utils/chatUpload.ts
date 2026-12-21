export function isChatUpload(url: string) {
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.origin === window.location.origin && parsed.pathname.startsWith('/uploads/');
  } catch {
    return false;
  }
}
