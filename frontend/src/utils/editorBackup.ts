/** Debounced local draft writes. Failed writes stay queued for a later retry. */
export function createDraftBackup(
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
  onResult: (ok: boolean) => void,
  delay = 400,
) {
  const pending = new Map<string, string | null>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (!pending.size) return true;
    for (const [key, value] of pending) {
      try {
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, value);
        pending.delete(key);
      } catch {
        // Keep failed entries (e.g. storage quota or private browsing).
      }
    }
    const ok = pending.size === 0;
    onResult(ok);
    return ok;
  };
  return {
    schedule(entries: Record<string, string | null>) {
      for (const [key, value] of Object.entries(entries)) pending.set(key, value);
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(flush, delay);
    },
    flush,
    discard(keys: string[]) {
      for (const key of keys) pending.delete(key);
      if (!pending.size && timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    },
  };
}

/** Serializes mutations; a rejected operation must never block subsequent saves. */
export function createDraftSerialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    run<T>(operation: () => Promise<T>): Promise<T> {
      const result = tail.then(operation, operation);
      tail = result.then(() => undefined, () => undefined);
      return result;
    },
    async drain(): Promise<void> { await tail; },
  };
}

const scopedQueues = new Map<string, ReturnType<typeof createDraftSerialQueue>>();
/** A remount of the same editor still waits for the previous request to settle. */
export function draftQueueFor(key: string) {
  let queue = scopedQueues.get(key);
  if (!queue) {
    queue = createDraftSerialQueue();
    scopedQueues.set(key, queue);
  }
  return queue;
}
