import { CSSProperties, useCallback, useEffect, useState } from 'react';

const IS_EMBEDDED = typeof window !== 'undefined' && window.self !== window.top;

/**
 * Places a popup where the visitor can see it when the app is inside the website embed.
 *
 * There the frame is taller than the screen and "fixed" means the middle of the frame, so a
 * popup could open above or below what the visitor is looking at. A frame cannot read the
 * outer page's scroll position, but an IntersectionObserver does report which slice of an
 * element is on screen, and the popup is centred in that slice.
 */
export const useEmbedPopup = (): { ref: (el: HTMLElement | null) => void; overlay?: CSSProperties; panel?: CSSProperties } => {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [slice, setSlice] = useState<{ top: number; bottom: number; height: number } | null>(null);
  const ref = useCallback((node: HTMLElement | null) => setEl(node), []);

  useEffect(() => {
    if (!IS_EMBEDDED || !el || typeof IntersectionObserver === 'undefined') { setSlice(null); return; }
    const observer = new IntersectionObserver((entries) => {
      const { intersectionRect: seen, boundingClientRect: all } = entries[entries.length - 1];
      if (seen.height < 1) return;
      setSlice({ top: seen.top - all.top, bottom: all.bottom - seen.bottom, height: seen.height });
      observer.disconnect();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);

  if (!slice) return { ref };
  return {
    ref,
    overlay: { paddingTop: slice.top + 12, paddingBottom: slice.bottom + 12 },
    panel: { maxHeight: Math.max(320, slice.height - 24) },
  };
};
