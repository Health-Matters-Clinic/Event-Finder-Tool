import React, { useState, useEffect, useRef } from 'react';
import { AdBanner } from '../config';

interface AdBannerProps {
  banners: AdBanner[];
  className?: string;
  // Which slot on the page this is, counting from 0 at the top. Each slot shows one fixed
  // ad (no rotation, no dots) and the slots walk down the active list, so the ad changes
  // as the visitor scrolls: slot 0 is the first ad, slot 1 the second, and so on.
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
  const activeBanners = banners.filter(b => b.isActive);
  // Indices of banners whose image failed to load, so a slot can fall through to the next ad.
  const [erroredIndices, setErroredIndices] = useState<Set<number>>(new Set());
  const [openVideo, setOpenVideo] = useState<{ id: string; title: string } | null>(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const seen = useRef<string>('');

  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handler);
    return () => window.removeEventListener('resize', handler);
  }, []);

  // A new banner list starts over.
  useEffect(() => { setErroredIndices(new Set()); }, [banners]);

  // This slot's ad: slot N takes the Nth active ad, wrapping around. If that ad's image is
  // broken, walk forward to the next one that loads.
  const total = activeBanners.length;
  let displayIndex = -1;
  if (total > 0) {
    for (let step = 0; step < total; step++) {
      const candidate = (slot + step) % total;
      if (!erroredIndices.has(candidate)) { displayIndex = candidate; break; }
    }
  }
  const banner = displayIndex >= 0 ? activeBanners[displayIndex] : null;

  // One impression per ad per slot, counted when at least half of it is on screen.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || !banner || typeof IntersectionObserver === 'undefined') return;
    const key = `${banner.id}:${slot}`;
    if (seen.current === key) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting && e.intersectionRatio >= 0.5)) {
        seen.current = key;
        trackAd('ad_impression', banner, slot);
        io.disconnect();
      }
    }, { threshold: [0.5] });
    io.observe(el);
    return () => io.disconnect();
  }, [banner?.id, slot]);

  if (!banner) return null;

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
      style={{ borderRadius: '4px', ...imgStyle }}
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
    <div ref={wrapRef} className={`ad-banner-wrap ${className}`} style={{ textAlign: 'center', lineHeight: 0 }}>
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
      <p style={{ fontSize: '9px', color: '#9ca3af', margin: '8px 0 0', letterSpacing: '0.05em', textTransform: 'uppercase' }}>{label}</p>
      {openVideo && <VideoModal videoId={openVideo.id} title={openVideo.title} onClose={() => setOpenVideo(null)} />}
    </div>
  );
};

export default AdBannerComponent;
