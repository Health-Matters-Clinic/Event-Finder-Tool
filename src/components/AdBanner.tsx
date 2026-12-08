import React, { useState, useEffect, useRef } from 'react';
import { AdBanner } from '../config';

interface AdBannerProps {
  banners: AdBanner[];
  className?: string;
  // Which banner this slot opens on. Every slot on the page rotates through the same list,
  // so without an offset they all showed the same ad at the same moment. App.tsx passes a
  // different number per slot, which keeps neighbouring slots on different ads.
  startIndex?: number;
}

// A banner that links to a YouTube video opens it in a modal instead of sending the visitor
// away from the map. Returns the video id, or null for any other link.
function youtubeId(url: string): string | null {
  const m = url.match(/^https?:\/\/(?:www\.)?(?:youtu\.be\/|youtube\.com\/watch\?v=|youtube\.com\/shorts\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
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

const AdBannerComponent: React.FC<AdBannerProps> = ({ banners, className = '', startIndex = 0 }) => {
  const activeBanners = banners.filter(b => b.isActive);
  const [currentIndex, setCurrentIndex] = useState(startIndex);
  const [openVideo, setOpenVideo] = useState<{ id: string; title: string } | null>(null);
  const [visible, setVisible] = useState(true);
  // Track which banner indices have broken images
  const [erroredIndices, setErroredIndices] = useState<Set<number>>(new Set());
  // Responsive: track whether we are in mobile viewport
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handler);
    return () => window.removeEventListener('resize', handler);
  }, []);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hovered = useRef(false);

  // Advance to the next banner that hasn't errored; returns true if we found one
  const advanceToNextValid = (fromIndex: number, total: number, errored: Set<number>): number | null => {
    for (let i = 1; i < total; i++) {
      const next = (fromIndex + i) % total;
      if (!errored.has(next)) return next;
    }
    return null; // all errored
  };

  const rotateBanner = () => {
    if (hovered.current || activeBanners.length <= 1) return;
    setVisible(false);
    setTimeout(() => {
      setCurrentIndex(i => {
        // Skip errored banners during rotation
        for (let step = 1; step < activeBanners.length; step++) {
          const next = (i + step) % activeBanners.length;
          if (!erroredIndices.has(next)) return next;
        }
        return i; // all errored, stay
      });
      setVisible(true);
    }, 300);
  };

  useEffect(() => {
    if (activeBanners.length <= 1) return;
    intervalRef.current = setInterval(rotateBanner, 7000);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBanners.length, erroredIndices]);

  // Reset state when banners prop changes
  useEffect(() => {
    setCurrentIndex(activeBanners.length > 0 ? startIndex % activeBanners.length : 0);
    setErroredIndices(new Set());
    setVisible(true);
  }, [banners]);

  // Hide entirely if no banners or all images errored
  if (activeBanners.length === 0) return null;
  if (erroredIndices.size >= activeBanners.length) return null;

  // If the current banner has errored, skip to a valid one
  // startIndex can be larger than the list (slot 5 of a 3-ad rotation), so wrap it here
  // rather than trusting the state, which is only reset after the first render.
  const wrappedIndex = currentIndex % activeBanners.length;
  const displayIndex = erroredIndices.has(wrappedIndex)
    ? (advanceToNextValid(wrappedIndex, activeBanners.length, erroredIndices) ?? wrappedIndex)
    : wrappedIndex;

  const banner = activeBanners[displayIndex];

  // Non-errored banners for dot nav
  const visibleBanners = activeBanners.filter((_, i) => !erroredIndices.has(i));

  // Pick the correct image source and dimensions based on viewport.
  //
  // objectFit matters most when no mobile image was supplied. Width and height are both
  // pinned here, so without it the browser stretches whatever it is given to fill the
  // box: a 728x90 leaderboard forced into the 320x50 mobile slot came out squeezed about
  // a fifth narrower than it was drawn, which on a banner that is mostly lettering reads
  // as a condensed, slightly wrong typeface. 'contain' keeps the proportions and
  // letterboxes the difference instead, so skipping the mobile upload is the graceful
  // fallback the form already promises it is.
  const imgSrc = isMobile && banner.mobileImageUrl ? banner.mobileImageUrl : banner.imageUrl;
  const imgStyle = isMobile
    ? { maxWidth: '320px', height: '50px', width: '100%', objectFit: 'contain' as const, display: 'block' as const }
    : { maxWidth: '728px', height: '90px', width: '100%', objectFit: 'contain' as const, display: 'block' as const };

  return (
    <div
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
            const id = youtubeId(banner.linkUrl);
            if (id) { e.preventDefault(); setOpenVideo({ id, title: banner.altText || 'Video' }); }
          }}
        >
          <img
            key={`${displayIndex}-${isMobile ? 'm' : 'd'}`}
            src={imgSrc}
            alt={banner.altText}
            style={{
              opacity: visible ? 1 : 0,
              transition: 'opacity 0.3s ease',
              borderRadius: '4px',
              ...imgStyle,
            }}
            onError={() => {
              setErroredIndices(prev => {
                const next = new Set<number>(prev);
                next.add(displayIndex);
                return next;
              });
              setVisible(false);
              setTimeout(() => {
                setCurrentIndex(ci => {
                  const newErrored = new Set<number>(erroredIndices);
                  newErrored.add(displayIndex);
                  const next = advanceToNextValid(ci, activeBanners.length, newErrored);
                  return next !== null ? next : ci;
                });
                setVisible(true);
              }, 300);
            }}
          />
        </a>
      ) : (
        <img
          key={`${displayIndex}-${isMobile ? 'm' : 'd'}`}
          src={imgSrc}
          alt={banner.altText}
          style={{
            opacity: visible ? 1 : 0,
            transition: 'opacity 0.3s ease',
            borderRadius: '4px',
            ...imgStyle,
          }}
          onError={() => {
            setErroredIndices(prev => {
              const next = new Set<number>(prev);
              next.add(displayIndex);
              return next;
            });
            setVisible(false);
            setTimeout(() => {
              setCurrentIndex(ci => {
                const newErrored = new Set<number>(erroredIndices);
                newErrored.add(displayIndex);
                const next = advanceToNextValid(ci, activeBanners.length, newErrored);
                return next !== null ? next : ci;
              });
              setVisible(true);
            }, 300);
          }}
        />
      )}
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
      <p style={{ fontSize: '9px', color: '#9ca3af', margin: '8px 0 0', letterSpacing: '0.05em', textTransform: 'uppercase' }}>Sponsored</p>
      {openVideo && <VideoModal videoId={openVideo.id} title={openVideo.title} onClose={() => setOpenVideo(null)} />}
    </div>
  );
};

export default AdBannerComponent;
