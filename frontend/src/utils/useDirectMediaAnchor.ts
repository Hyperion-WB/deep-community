import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

type Snapshot = { scroller: HTMLDivElement; id: string; offset: number };

// Virtualization measures delayed cards and media. While the reader is away
// from the tail, hold the first visible message's start instead of a raw pixel
// position. The rendered overscan is small: only inspect mounted rows, and
// coalesce all measurements onto animation frames.
export function useDirectMediaAnchor(
  scroller: RefObject<HTMLDivElement | null>,
  following: RefObject<boolean>,
  key: string | null,
  syncBottom: () => void,
) {
  const snapshot = useRef<Snapshot | null>(null);
  const captureFrame = useRef(0);
  const fixFrame = useRef(0);
  const prependFrame = useRef(0);
  const inputGeneration = useRef(0);
  const blockedUntil = useRef(0);

  const cancel = useCallback(() => {
    if (captureFrame.current) cancelAnimationFrame(captureFrame.current);
    if (fixFrame.current) cancelAnimationFrame(fixFrame.current);
    if (prependFrame.current) cancelAnimationFrame(prependFrame.current);
    captureFrame.current = fixFrame.current = prependFrame.current = 0;
    snapshot.current = null;
    ++inputGeneration.current;
    // Let Virtuoso settle its own multi-frame prepend/scroll measurement.
    blockedUntil.current = performance.now() + 320;
  }, []);

  const measure = useCallback((): Snapshot | null => {
    const el = scroller.current;
    if (!el?.clientHeight) return null;
    const frame = el.getBoundingClientRect();
    const row = Array.from(el.querySelectorAll<HTMLElement>('[data-msg-id]')).find(node => {
      const box = node.getBoundingClientRect();
      return box.bottom > frame.top + 1 && box.top < frame.bottom;
    });
    return row?.dataset.msgId ? {
      scroller: el, id: row.dataset.msgId, offset: row.getBoundingClientRect().top - frame.top,
    } : null;
  }, [scroller]);
  const capture = useCallback(() => {
    if (captureFrame.current) return;
    captureFrame.current = requestAnimationFrame(() => {
      captureFrame.current = 0;
      snapshot.current = following.current ? null : measure();
    });
  }, [following, measure]);

  // Virtuoso keeps absolute firstItemIndex stable on prepend, but variable
  // row estimates can drift during its first measurements. Restore the
  // actual visible row (including a partially clipped top) after commit.
  const settlePosition = useCallback((before: Snapshot, generation: number, locate: (id: string) => void) => {
    const start = performance.now();
    let stable = 0, tries = 0, sought = false;
    const settle = (now: number) => {
      prependFrame.current = 0;
      if (generation !== inputGeneration.current || following.current || before.scroller !== scroller.current) return;
      const el = before.scroller;
      const row = el.querySelector<HTMLElement>('[data-msg-id="' + CSS.escape(before.id) + '"]');
      if (row && el.clientHeight) {
        const delta = row.getBoundingClientRect().top - el.getBoundingClientRect().top - before.offset;
        if (Math.abs(delta) > 1) { el.scrollTop += delta; stable = 0; }
        else ++stable;
      } else if (++tries >= 2 && !sought) {
        sought = true; locate(before.id);
      }
      if ((stable >= 5 && now - start >= 320) || now - start > 800) { capture(); return; }
      prependFrame.current = requestAnimationFrame(settle);
    };
    settle(start);
  }, [capture, following, scroller]);
  const pinPrepend = useCallback((locate: (id: string) => void) => {
    const before = measure();
    cancel();
    const generation = inputGeneration.current;
    return before ? () => settlePosition(before, generation, locate) : () => {};
  }, [cancel, measure, settlePosition]);
  const restoreAt = useCallback((id: string, offset: number, locate: (id: string) => void) => {
    const el = scroller.current;
    cancel();
    if (el) settlePosition({ scroller: el, id, offset }, inputGeneration.current, locate);
    return cancel;
  }, [cancel, scroller, settlePosition]);

  const correctMeasuredRow = useCallback(() => {
    if (following.current || prependFrame.current || performance.now() < blockedUntil.current) return;
    if (fixFrame.current) return;
    const before = snapshot.current;
    const generation = inputGeneration.current;
    if (!before) { capture(); return; }
    fixFrame.current = requestAnimationFrame(() => {
      fixFrame.current = 0;
      if (following.current || before.scroller !== scroller.current || generation !== inputGeneration.current) return;
      const el = before.scroller;
      // Virtuoso may already have compensated the size change. Zero delta
      // means no correction; offscreen rows never need to be rendered here.
      const row = el.querySelector<HTMLElement>('[data-msg-id="' + CSS.escape(before.id) + '"]');
      if (row && el.clientHeight) {
        const delta = row.getBoundingClientRect().top - el.getBoundingClientRect().top - before.offset;
        if (Math.abs(delta) > 1) el.scrollTop += delta;
      }
      capture();
    });
  }, [capture, following, scroller]);

  // Only an existing mounted row actually changing size is eligible. The
  // virtualizer's estimate can change as new rows mount or history prepends;
  // treating those estimate changes as media would fight its own correction.
  const measured = useRef(new Map<HTMLElement, number>());
  const rowObserver = useRef<ResizeObserver | null>(null);
  const observeRow = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    measured.current.set(node, node.getBoundingClientRect().height);
    if (!rowObserver.current) {
      rowObserver.current = new ResizeObserver(entries => {
        let changed = false;
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          const old = measured.current.get(el);
          if (old === undefined) continue;
          const height = el.getBoundingClientRect().height;
          measured.current.set(el, height);
          if (Math.abs(height - old) > 1) changed = true;
        }
        if (changed) correctMeasuredRow();
      });
    }
    const observer = rowObserver.current;
    observer.observe(node);
    return () => { observer.unobserve(node); measured.current.delete(node); };
  }, [correctMeasuredRow]);
  useLayoutEffect(() => () => {
    rowObserver.current?.disconnect(); rowObserver.current = null;
    measured.current.clear();
  }, []);
  const totalHeightChanged = useCallback(() => {
    syncBottom();
    if (following.current) snapshot.current = null;
    else if (!snapshot.current) capture();
  }, [capture, following, syncBottom]);

  // Explicit history prepends already use firstItemIndex, and hand gestures,
  // reply jumps and viewport switches must take precedence over correction.
  const reset = useCallback(() => { cancel(); capture(); }, [cancel, capture]);
  useLayoutEffect(() => { cancel(); return cancel; }, [key, cancel]);
  return { capture, totalHeightChanged, reset, cancel, observeRow, pinPrepend, restoreAt };
}
