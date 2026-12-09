import React, { useState, useEffect, useRef } from 'react';
import { AdBanner } from '../config';

/**
 * Ad slots.
 *
 * The page has several places an ad can sit. Slot 0 is the banner above the event list. Slots
 * 1, 2, 3 and so on are the ones that follow every sixth event card down the list. Each slot is
 * its own rotation, with its own dots, so each can carry different ads and be sold on its own.
 *
 * Which ad belongs to which slot is read from the Order number already on every ad in the
 * admin, so no new column is needed:
 *
 *   Order below 100   Slot 0, the top banner. Anything with a negative order lands here too.
 *   Order 100 to 199  Slot 1, the first banner in the list.
 *   Order 200 to 299  Slot 2.
 *   Order 300 to 399  Slot 3, and so on.
 *
 * Inside a slot, the lower order shows first. A slot with no ads of its own borrows the next
 * one that has some (slot 4 reuses slot 1 when only slots 1 to 3 are set up), so the list
 * never goes blank. If nobody has used the hundreds at all, every slot rotates the full list,
 * which is how the page behaved before slots existed.
 */
export const SLOT_BAND = 100;

const slotOfOrder = (order: number | undefined): number => Math.max(0, Math.floor((order || 0) / SLOT_BAND));

export function adsForSlot(banners: AdBanner[], slot: number): AdBanner[] {
  const active = banners.filter(b => b.isActive);
  if (active.length === 0) return [];
  const byOrder = (a: AdBanner, b: AdBanner) => (a.order || 0) - (b.order || 0);
  const bands = new Map<number, AdBanner[]>();
  for (const ad of active) {
    const k = slotOfOrder(ad.order);
    bands.set(k, [...(bands.get(k) || []), ad]);
  }
  bands.forEach(list => list.sort(byOrder));
  const feedSlots = [...bands.keys()].filter(k => k >= 1).sort((a, b) => a - b);
  // Nobody has set up per-slot ads, so every slot rotates the whole list.
  if (feedSlots.length === 0) return [...active].sort(byOrder);
  if (slot === 0) return bands.get(0) || [...active].sort(byOrder);
  if (bands.has(slot)) return bands.get(slot)!;
  return bands.get(feedSlots[(slot - 1) % feedSlots.length])!;
}

interface AdBannerProps {
  banners: AdBanner[];
  className?: string;
  // Which slot on the page this is, counting from 0 at the top.
  slot?: number;
  // The word under the ad, in the visitor's language.
  label?: string;
}

// A banner that links to a YouTube video opens it in a modal instead of sending the visitor
// away from the map. Returns the video id, or null for any other link.
function youtubeId(url: string): string | null {
  const m = url.match(/^https?:\/\/(?:www\.)?(?:youtu\.be\/|youtube\.com\/watch\?v=|youtube\.com\/shorts\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

// Ad performance goes to Google Analytics the same way rsvp_external_click does. gtag is
// loaded with Consent Mode, so nothing is stored for visitors who have not agreed.
function trackAd(name: 'ad_impression' | 'ad_click', banner: AdBanner, slot: number): void {
  try {
    const g = (window as any).gtag;
    if (!g) return;
    let host = '';
    try { host = new URL(banner.linkUrl).hostname; } catch { host = ''; }
    g('event', name, {
      ad_id: banner.id,
      ad_name: (banner.altText || '').slice(0, 80),
      ad_slot: slot,
      destination_host: host,
      destination_url: (banner.linkUrl || '').slice(0, 100),
    });
  } catch {
    // Analytics must never break the ad.
  }
}

const VideoModal: React.FC<{ videoId: string; title: string; onClose: () => void }> = ({ videoId, title, onClose }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(10,10,10,0.78)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', lineHeight: 'normal' }}
    >
      <div onClick={e => e.stopPropagation()} style={{ position: 'relative', width: '100%', maxWidth: '880px' }}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close video"
          style={{ position: 'absolute', top: '-40px', right: 0, background: 'transparent', border: 'none', color: '#fff', fontSize: '28px', cursor: 'pointer', lineHeight: 1 }}
        >
          &times;
        </button>
        <div style={{ position: 'relative', paddingBottom: '56.25%', height: 0, background: '#000', borderRadius: '12px', overflow: 'hidden' }}>
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1`}
            title={title}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }}
          />
        </div>
      </div>
    </div>
  );
};

const AdBannerComponent: React.FC<AdBannerProps> = ({ banners, className = '', slot = 0, label = 'Sponsored' }) => {
  const activeBanners = adsForSlot(banners, slot);
  // Slots that share a list start on different ads, so two neighbours are not in step.
  const [currentIndex, setCurrentIndex] = useState(slot);
  const [visible, setVisible] = useState(true);
  const [erroredIndices, setErroredIndices] = useState<Set<number>>(new Set());
  const [openVideo, setOpenVideo] = useState<{ id: string; title: string } | null>(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [inView, setInView] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const hovered = useRef(false);
  const seen = useRef<Set<string>>(new Set());
  // The list this slot rotates through, as ids, so the reset below only fires when it changes.
  const listKey = activeBanners.map(b => b.id).join(',');

  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handler);
    return () => window.removeEventListener('resize', handler);
  }, []);

  const total = activeBanners.length;
  const wrapped = total > 0 ? currentIndex % total : 0;

  // Move to the next ad that has not errored.
  useEffect(() => {
    if (total <= 1) return;
    const id = setInterval(() => {
      if (hovered.current) return;
      setVisible(false);
      setTimeout(() => {
        setCurrentIndex(i => {
          for (let step = 1; step < total; step++) {
            const next = (i + step) % total;
            if (!erroredIndices.has(next)) return next;
          }
          return i;
        });
        setVisible(true);
      }, 300);
    }, 7000);
    return () => clearInterval(id);
  }, [total, erroredIndices, listKey]);

  // A new list for this slot starts over.
  useEffect(() => {
    setCurrentIndex(slot);
    setErroredIndices(new Set());
    setVisible(true);
  }, [listKey, slot]);

  // Is at least half of the slot on screen?
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      entries.forEach(e => setInView(e.isIntersecting && e.intersectionRatio >= 0.5));
    }, { threshold: [0, 0.5] });
    io.observe(el);
    return () => io.disconnect();
  }, [total > 0]);

  const displayIndex = total === 0
    ? -1
    : erroredIndices.has(wrapped)
      ? (() => { for (let s = 1; s < total; s++) { const n = (wrapped + s) % total; if (!erroredIndices.has(n)) return n; } return wrapped; })()
      : wrapped;
  const banner = displayIndex >= 0 ? activeBanners[displayIndex] : null;

  // One impression per ad per slot, counted while at least half of it is on screen. This sits
  // above the early return so the hooks run in the same order on every render.
  useEffect(() => {
    if (!inView || !banner) return;
    const key = `${banner.id}:${slot}`;
    if (seen.current.has(key)) return;
    seen.current.add(key);
    trackAd('ad_impression', banner, slot);
  }, [inView, banner?.id, slot]);

  if (!banner || erroredIndices.size >= total) return null;

  const visibleBanners = activeBanners.filter((_, i) => !erroredIndices.has(i));

  // objectFit 'contain' keeps the proportions of whatever was uploaded and letterboxes the
  // difference, so a banner made at another size is never stretched.
  const imgSrc = isMobile && banner.mobileImageUrl ? banner.mobileImageUrl : banner.imageUrl;
  const imgStyle = isMobile
    ? { maxWidth: '320px', height: '50px', width: '100%', objectFit: 'contain' as const, display: 'block' as const }
    : { maxWidth: '728px', height: '90px', width: '100%', objectFit: 'contain' as const, display: 'block' as const };

  const img = (
    <img
      key={`${displayIndex}-${isMobile ? 'm' : 'd'}`}
      src={imgSrc}
      alt={banner.altText}
      style={{ opacity: visible ? 1 : 0, transition: 'opacity 0.3s ease', borderRadius: '4px', ...imgStyle }}
      onError={() => {
        setErroredIndices(prev => {
          const next = new Set<number>(prev);
          next.add(displayIndex);
          return next;
        });
      }}
    />
  );

  return (
    <div
      ref={wrapRef}
      className={`ad-banner-wrap ${className}`}
      onMouseEnter={() => { hovered.current = true; }}
      onMouseLeave={() => { hovered.current = false; }}
      style={{ textAlign: 'center', lineHeight: 0 }}
    >
      {banner.linkUrl ? (
        <a
          href={banner.linkUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={banner.altText}
          style={{ display: 'inline-block' }}
          onClick={(e) => {
            trackAd('ad_click', banner, slot);
            const id = youtubeId(banner.linkUrl);
            if (id) { e.preventDefault(); setOpenVideo({ id, title: banner.altText || 'Video' }); }
          }}
        >
          {img}
        </a>
      ) : img}
      {visibleBanners.length > 1 && (
        <div style={{ display: 'flex', justifyContent: 'center', gap: '4px', marginTop: '4px' }}>
          {activeBanners.map((_, i) => {
            if (erroredIndices.has(i)) return null;
            return (
              <button
                key={i}
                onClick={() => {
                  setVisible(false);
                  setTimeout(() => { setCurrentIndex(i); setVisible(true); }, 300);
                }}
                aria-label={`Show banner ${i + 1}`}
                style={{
                  width: '6px', height: '6px', borderRadius: '50%',
                  border: 'none', cursor: 'pointer', padding: 0,
                  background: i === displayIndex ? '#233dff' : '#d1d5db',
                  transition: 'background 0.2s',
                }}
              />
            );
          })}
        </div>
      )}
      <p style={{ fontSize: '9px', color: '#9ca3af', margin: '8px 0 0', letterSpacing: '0.05em', textTransform: 'uppercase' }}>{label}</p>
      {openVideo && <VideoModal videoId={openVideo.id} title={openVideo.title} onClose={() => setOpenVideo(null)} />}
    </div>
  );
};

export default AdBannerComponent;
