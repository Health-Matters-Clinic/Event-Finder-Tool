import React, { useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react';
import { displayableFlyerUrl } from './utils/flyerUrl';
import { isJoinLink, onlineLabel } from './utils/virtualAddress';
import { buildSeriesIndex, seriesFor } from './utils/recurrence';
import { EVENTS, I18N } from './constants';
import { GOOGLE_APPS_SCRIPT_URL, PORTAL_API_URL, STORAGE_KEYS, fetchAdBanners, AdBanner } from './config';
import { ClinicEvent, Language, RsvpMode } from './types';
import { Button } from './components/Button';
import { translateDescription, translateEventTitle, translateProgram } from './utils/translation';
import AdBannerComponent from './components/AdBanner';
import { downloadIcs } from './utils/ics';
import { useEmbedPopup } from './utils/useEmbedPopup';

const RSVPModal = lazy(() => import('./components/RSVPModal').then(m => ({ default: m.RSVPModal })));
const AdminModal = lazy(() => import('./components/AdminModal').then(m => ({ default: m.AdminModal })));
const PartnerModal = lazy(() => import('./components/PartnerModal').then(m => ({ default: m.PartnerModal })));

const HMC_SITE_URL = 'https://www.healthmatters.clinic';

declare const L: any;

const PROGRAM_COLORS: { [key: string]: string } = {
  'Unstoppable Workshop': '#233dff',
  'Unstoppable Wellness Meetup': '#7c3aed',
  'Community Walk & Run': '#059669',
  'Community Fair': '#ea580c',
  'Community Wellness': '#db2777',
  'Partner Event': '#0891b2',
  'Training': '#4338ca',
  'Volunteer': '#f59e0b',
  'Conference': '#b91c1c',
  'Meeting': '#0d9488',
  'Panel': '#a21caf',
  default: '#4b5563',
};

/** Last day an event runs. A single-day event's last day is its only day. */
const lastDayOf = (e: { date: string; endDate?: string }): string =>
  e.endDate && e.endDate >= e.date ? e.endDate : e.date;

/**
 * An event is over only after its final day. Judging by the start date alone
 * dropped a multi-day training out of the listing the morning of day two.
 */
const eventHasPassed = (e: { date: string; endDate?: string }): boolean => isPast(lastDayOf(e));

/** True when the event runs across more than one day. */
const isMultiDay = (e: { date: string; endDate?: string }): boolean =>
  Boolean(e.endDate && e.endDate > e.date);

/** Does the run of days touch the given two-digit month? */
const spansMonth = (e: { date: string; endDate?: string }, mm: string): boolean => {
  const start = (e.date || '').split('T')[0];
  const end = lastDayOf(e).split('T')[0];
  if (!start) return false;
  if (!isMultiDay(e)) return start.includes(`-${mm}-`);
  // Walk months rather than days: a range never spans enough months to matter.
  const [sy, sm] = start.split('-').map(Number);
  const [ey, em] = end.split('-').map(Number);
  for (let y = sy, m = sm; y < ey || (y === ey && m <= em); m === 12 ? (m = 1, y++) : m++) {
    if (String(m).padStart(2, '0') === mm) return true;
  }
  return false;
};

/** "September 14 to 18, 2026", or the plain display string for a single day. */
const dateRangeDisplay = (e: ClinicEvent, lang: Language = 'en'): string => {
  // The stored display string is English ("Tuesday, December 8, 2026"). In Spanish, build it
  // again from the ISO date so the weekday and month are Spanish too. Dates are formatted in
  // UTC at noon so a visitor's own time zone cannot move them to the day before.
  if (lang === 'es' && /^\d{4}-\d{2}-\d{2}/.test(e.date || '')) {
    const es = (d: string, opts: Intl.DateTimeFormatOptions) => {
      try { return new Date(`${d.split('T')[0]}T12:00:00Z`).toLocaleDateString('es-US', { ...opts, timeZone: 'UTC' }); }
      catch { return d; }
    };
    const first = e.date.split('T')[0];
    const last = isMultiDay(e) ? lastDayOf(e).split('T')[0] : first;
    if (first === last) return es(first, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    return `${es(first, { month: 'long', day: 'numeric' })} al ${es(last, { month: 'long', day: 'numeric', year: 'numeric' })}`;
  }
  if (!isMultiDay(e)) return e.dateDisplay;
  const fmt = (d: string, opts: Intl.DateTimeFormatOptions) => {
    try { return new Date(`${d.split('T')[0]}T12:00:00Z`).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' }); }
    catch { return d; }
  };
  const a = e.date.split('T')[0];
  const b = lastDayOf(e).split('T')[0];
  const sameMonth = a.slice(0, 7) === b.slice(0, 7);
  // The closing day is written out by hand for a same-month range. Asking
  // toLocaleDateString for day plus year without a month yields "2026 (day: 18)",
  // which is what a test caught here.
  return sameMonth
    ? `${fmt(a, { month: 'long', day: 'numeric' })} to ${Number(b.slice(8, 10))}, ${b.slice(0, 4)}`
    : `${fmt(a, { month: 'long', day: 'numeric' })} to ${fmt(b, { month: 'long', day: 'numeric', year: 'numeric' })}`;
};

const isVirtualEvent = (e: { isVirtual?: boolean; address?: string }): boolean => {
  if (typeof e.isVirtual === 'boolean') return e.isVirtual;
  const a = (e.address || '').toLowerCase();
  return !e.address || isJoinLink(e.address) || a.includes('online') || a.includes('virtual') || a.includes('zoom');
};

/**
 * The join link of an online event, or '' when it has none. An online event's
 * address is where to join it, so the same field that holds a street address for an
 * in-person event holds a Zoom, Meet or YouTube link here.
 */
const joinLinkOf = (e: { isVirtual?: boolean; address?: string }): string =>
  isVirtualEvent(e) && isJoinLink(e.address) ? (e.address as string).trim() : '';

/** How an online event reads before its link has been given out. */
const hiddenLinkLabel = (platform: string | undefined, lang: 'en' | 'es'): string => {
  if (lang === 'es') return platform ? `En línea por ${platform}` : 'En línea';
  return platform ? `Online on ${platform}` : 'Online';
};

/** Street line plus city, so the modal shows a full address rather than a fragment. */
const fullAddress = (e: { address?: string; city?: string }): string => {
  const parts = [e.address, e.city].map((x) => (x || '').trim()).filter(Boolean);
  // Do not repeat the city when the street line already ends with it.
  if (parts.length === 2 && parts[0].toLowerCase().endsWith(parts[1].toLowerCase())) return parts[0];
  return parts.join(', ');
};

/**
 * Whether the modal offers a way to sign up. A "save the date" event only becomes
 * bookable once it has a real time and somewhere to be; an online event satisfies
 * the second half by being online, which the old address-length check could not
 * express, so a virtual save-the-date could never open for RSVPs.
 */
const eventIsBookable = (e: ClinicEvent): boolean =>
  !eventHasPassed(e) &&
  (!e.saveTheDate ||
    Boolean(e.time && e.time !== 'TBD' && (e.isVirtual === true || e.locationTBD === true || (e.address && e.address.length > 15))));

/**
 * Who owns this event's RSVP.
 *
 * Records written before `rsvpMode` existed carry no value, and the honest reading
 * of those is the behaviour they were created under: a registration link meant the
 * host organization owned the signup, and a blank one meant HMC's own form. That is
 * exactly the default this field exists to end, so it is applied only as a
 * migration for old rows, never as a default for new ones. `unsetRsvpMode` finds
 * the rows still relying on it so they can be set deliberately.
 */
const resolveRsvpMode = (e: ClinicEvent): RsvpMode => {
  switch (e.rsvpMode) {
    case 'hmc':
    case 'hmc-for-partner':
    case 'external':
    case 'none':
      return e.rsvpMode;
    default:
      return e.websiteUrl ? 'external' : 'hmc';
  }
};

/** True while an event has never been told who owns its RSVP. */
const unsetRsvpMode = (e: ClinicEvent): boolean =>
  !['hmc', 'hmc-for-partner', 'external', 'none'].includes(String(e.rsvpMode || ''));

/** True when the RSVP reaches HMC's own sheet, whoever the event belongs to. */
const collectsToHmc = (e: ClinicEvent): boolean => {
  const mode = resolveRsvpMode(e);
  return mode === 'hmc' || mode === 'hmc-for-partner';
};

/** The organization to name on an outbound Register button. */
const hostLabel = (e: ClinicEvent, lang: Language): string =>
  (e.hostOrg || '').trim() || (lang === 'es' ? 'la organizacion' : 'the organizer');

/** True when the primary button is an outbound Register link rather than HMC RSVP. */
const showsRegisterButton = (e: ClinicEvent): boolean =>
  Boolean(eventIsBookable(e) && resolveRsvpMode(e) === 'external' && e.websiteUrl);

/**
 * A partner-hosted registration page is the one point in the funnel where the
 * visitor leaves and we lose them: rsvp_submit and rsvp_confirmed only fire for
 * HMC-hosted RSVPs, so an event that sends people to Eventbrite recorded
 * nothing at all. We cannot see a completion on someone else's site, but the
 * click-through is measurable and is the honest proxy for intent.
 *
 * label distinguishes the primary Register button from the secondary More Info
 * link, since they can point at the same URL.
 */
const trackExternalRsvp = (e: ClinicEvent, label: 'register' | 'more_info'): void => {
  try {
    const g = (window as any).gtag;
    if (!g) return;
    const raw = e.websiteUrl || '';
    const href = raw.startsWith('http') ? raw : `https://${raw}`;
    let host = '';
    try { host = new URL(href).hostname; } catch { host = 'unknown'; }
    g('event', 'rsvp_external_click', {
      event_id: e.id,
      event_title: e.title,
      destination_host: host,
      link_label: label,
    });
  } catch {
    /* tracking must never block the click */
  }
};

const DEFAULT_CENTER: [number, number] = [33.9719, -118.2108];

/** True inside the iframe on healthmatters.clinic, where the frame is taller than the screen. */
const IS_EMBEDDED = typeof window !== 'undefined' && window.self !== window.top;
const PUBLIC_EVENTFINDER_URL = 'https://eventfinder.healthmatters.clinic/';

const mergeEventData = (base: ClinicEvent, incoming: ClinicEvent): ClinicEvent => {
  const merged = { ...base, ...incoming };
  // Fill only from fields the incoming record does not carry at all. An empty
  // string is a value, not an absence: it is what the admin form writes when a
  // field is deliberately cleared. Treating '' as missing meant a field could
  // never be emptied, because the previous value was restored on every merge.
  // That is what made switching an event to Virtual impossible: clearing the
  // address brought the old address straight back, and the format, which was
  // derived from address, flipped to in-person again.
  (['title', 'dateDisplay', 'time', 'location', 'city', 'address', 'program', 'description', 'flyerUrl', 'websiteUrl', 'hostOrg', 'rsvpContact'] as const)
    .forEach((key) => {
      if (incoming[key] === undefined || incoming[key] === null) merged[key] = base[key] as any;
    });
  if ((!incoming.sessions || incoming.sessions.length === 0) && base.sessions?.length) merged.sessions = base.sessions;
  return merged;
};

// Sanitize raw event data from Google Sheets or cache before putting it in state.
// Drops records missing required fields; coerces optional fields to safe types.
const sanitizeEvent = (e: any): ClinicEvent | null => {
  if (!e || typeof e !== 'object') return null;
  if (!e.id || !e.date || typeof e.date !== 'string') return null;
  return {
    ...e,
    id: String(e.id),
    title: e.title ? String(e.title) : 'Untitled Event',
    date: String(e.date),
    dateDisplay: (() => {
      const raw = String(e.dateDisplay || e.date || '');
      // Format bare ISO dates (e.g. "2026-05-12") into readable display strings
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        try {
          const d = new Date(raw + 'T12:00:00Z');
          return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).toUpperCase();
        } catch { return raw; }
      }
      return raw;
    })(),
    time: e.time ? String(e.time) : '',
    location: e.location ? String(e.location) : '',
    city: e.city ? String(e.city) : '',
    address: e.address ? String(e.address) : '',
    program: e.program ? String(e.program) : 'Community Wellness',
    description: e.description ? String(e.description) : '',
    // 0 means "no coordinates", which the map loop already skips. This used to
    // fall back to DEFAULT_CENTER, which silently dropped every event lacking
    // coordinates onto one spot in Willowbrook and presented it as that event's
    // real location. No pin is honest; a confidently wrong pin is not.
    lat: typeof e.lat === 'number' ? e.lat : parseFloat(e.lat) || 0,
    lng: typeof e.lng === 'number' ? e.lng : parseFloat(e.lng) || 0,
    isVirtual: typeof e.isVirtual === 'boolean' ? e.isVirtual : undefined,
    locationTBD: typeof e.locationTBD === 'boolean' ? e.locationTBD : undefined,
    // Only trust an end date that is a plain YYYY-MM-DD at or after the start.
    endDate: (() => {
      const raw = e.endDate ? String(e.endDate).split('T')[0] : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
      return raw >= String(e.date).split('T')[0] ? raw : undefined;
    })(),
    // Share pages (Drive, Dropbox, Canva) are never shown as an image. See utils/flyerUrl.
    flyerUrl: displayableFlyerUrl(e.flyerUrl),
    websiteUrl: (() => {
      const raw = e.websiteUrl ? String(e.websiteUrl) : '';
      if (!raw) return '';
      const lower = raw.trim().toLowerCase();
      if (lower.startsWith('javascript:') || lower.startsWith('vbscript:')) return '';
      return raw;
    })(),
    sessions: Array.isArray(e.sessions) ? e.sessions : [],
    // Left undefined when the sheet holds nothing recognisable, so the record reads
    // as "never set" rather than silently becoming one of the four modes.
    rsvpMode: (['hmc', 'hmc-for-partner', 'external', 'none'] as const).includes(e.rsvpMode)
      ? (e.rsvpMode as ClinicEvent['rsvpMode'])
      : undefined,
    hostOrg: e.hostOrg ? String(e.hostOrg).trim() : '',
    rsvpContact: e.rsvpContact ? String(e.rsvpContact).trim() : '',
  };
};

const sanitizeEvents = (raw: any[]): ClinicEvent[] => {
  const events = raw.map(sanitizeEvent).filter((e): e is ClinicEvent => e !== null);
  // Deduplicate by title+date, preferring Eventbrite IDs (event-XXXXXX) over others
  const isEbId = (id: string) => /^event-\d+$/.test(id || '');
  const seen = new Map<string, number>();
  const deduped: ClinicEvent[] = [];
  for (const e of events) {
    const key = `${e.title.trim().toLowerCase()}|${e.date.split('T')[0]}`;
    if (!seen.has(key)) {
      seen.set(key, deduped.length);
      deduped.push(e);
    } else {
      const idx = seen.get(key)!;
      const existing = deduped[idx];
      if (isEbId(e.id) && !isEbId(existing.id)) {
        deduped[idx] = mergeEventData(e, { ...existing, id: e.id } as ClinicEvent);
      } else if (!isEbId(e.id) && isEbId(existing.id)) {
        deduped[idx] = mergeEventData(existing, { ...e, id: existing.id } as ClinicEvent);
      } else {
        deduped[idx] = mergeEventData(existing, e); // keep latest non-empty values
      }
    }
  }
  return deduped;
};

/**
 * The backend's events, merged over the bundled list.
 *
 * The feed is asked for every event (`?all=true`), finished ones included, so the Past
 * Events tab shows what an admin added. The bundled list is the floor underneath: it
 * keeps older events that were never in the feed, and keeps a partial backend response
 * from wiping the calendar. An event in both is merged by title and date, not doubled.
 * Before the portal honored `all`, this list was the only thing that filled the tab.
 */
const mergeWithBundledEvents = (raw: any[]): ClinicEvent[] => {
  const bundled = sanitizeEvents(EVENTS);
  const incoming = sanitizeEvents(raw);
  const byId = new Map<string, ClinicEvent>();

  bundled.forEach((event) => byId.set(event.id, event));
  incoming.forEach((event) => {
    const existing = byId.get(event.id);
    byId.set(event.id, existing ? mergeEventData(existing, event) : event);
  });

  return sanitizeEvents(Array.from(byId.values()));
};

/** "8:00 A.M." and "8:00 AM" are the same time; only one of them used to parse. */
const normalizeMeridiem = (v: string): string =>
  String(v || '').replace(/([AP])\.\s*M\./gi, '$1M').replace(/\u00a0/g, ' ');

/**
 * Clock time as HH:MM:SS, or '' when the string cannot be read.
 *
 * This used to return '08:00:00' for anything it could not parse, so an event
 * written "12PM - 2PM" was published to Google as starting at 8 in the morning.
 * Minutes are optional now, A.M./P.M. is accepted, and an unreadable value
 * returns nothing so the caller can fall back to a bare date instead of
 * inventing an hour.
 */
const parseTimeToISO = (timeStr: string): string => {
  const first = normalizeMeridiem(timeStr).split(/[-–]/)[0].trim();
  const match = first.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if (!match) return '';
  let h = parseInt(match[1], 10);
  const m = match[2] || '00';
  const ampm = match[3].toUpperCase();
  if (ampm === 'PM' && h !== 12) h += 12;
  if (ampm === 'AM' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${m}:00`;
};

/** Second clock time in a range like "12:00 PM - 4:00 PM"; empty when there is none. */
const endTimeOf = (timeStr: string): string => {
  const all = normalizeMeridiem(timeStr).match(/\d{1,2}(?::\d{2})?\s*(?:AM|PM)/gi);
  return all && all.length > 1 ? parseTimeToISO(all[all.length - 1]) : '';
};

/** Pacific UTC offset for a date: -07:00 during DST, -08:00 outside it. */
const pacificOffset = (dateStr: string): string => {
  try {
    const d = new Date(`${dateStr}T12:00:00Z`);
    const name = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', timeZoneName: 'short' })
      .formatToParts(d).find((p) => p.type === 'timeZoneName')?.value;
    return name === 'PDT' ? '-07:00' : '-08:00';
  } catch { return '-08:00'; }
};

const isPast = (dateStr: string) => {
  if (!dateStr) return false;
  // Handle both YYYY-MM-DD and ISO date strings (2026-06-05T05:00:00.000Z)
  let dateOnly = dateStr;
  if (dateStr.includes('T')) {
    dateOnly = dateStr.split('T')[0];
  }
  const eventDate = new Date(`${dateOnly}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return eventDate < today;
};

const App: React.FC = () => {
  const [lang, setLang] = useState<Language>('en');
  const [events, setEvents] = useState<ClinicEvent[]>(() => {
    // Hydrate from cache synchronously so the list is never blank on mount
    try {
      const cached = localStorage.getItem(STORAGE_KEYS.EVENTS_CACHE);
      if (cached) {
        const parsed = mergeWithBundledEvents(JSON.parse(cached));
        if (parsed.length > 0) return parsed;
      }
    } catch { /* ignore */ }
    return [];
  });
  const [eventsLoading, setEventsLoading] = useState(true);
  const [selectedEvent, setSelectedEvent] = useState<ClinicEvent | null>(null);
  const [isRSVPOpen, setIsRSVPOpen] = useState(false);
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [isPartnerOpen, setIsPartnerOpen] = useState(false);
  const [locationSearch, setLocationSearch] = useState('');
  const [filters, setFilters] = useState({ month: '', program: '', showPast: false, ceApproved: false });
  const [mobileView, setMobileView] = useState<'map' | 'list'>('list');
  const [filtersCollapsed, setFiltersCollapsed] = useState(false);
  const [pendingEventSlug, setPendingEventSlug] = useState<string | null>(null);
  const [referralCode, setReferralCode] = useState<string | null>(null);
  const [pendingCheckinToken, setPendingCheckinToken] = useState<string | null>(null);
  const [adBanners, setAdBanners] = useState<AdBanner[]>([]);

  const [checkinResult, setCheckinResult] = useState<{
    state: 'pending' | 'success' | 'already' | 'error' | 'notyet';
    name?: string;
    eventTitle?: string;
    message?: string;
  } | null>(null);

  const mapRef = useRef<any | null>(null);
  const markersRef = useRef<Record<string, any>>({});
  const heatLayerRef = useRef<any | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const listRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const t = I18N[lang];

  // Check URL parameters for deep linking
  useEffect(() => {
    const getEventParam = () => {
      // 1. Check own query string: ?event=slug (direct access)
      const urlParams = new URLSearchParams(window.location.search);
      const queryEvent = urlParams.get('event');
      if (queryEvent) return queryEvent;

      // 2. Check own hash: #event=slug
      const hash = window.location.hash;
      if (hash.startsWith('#event=')) return hash.slice(7);

      // 3. Check parent window (same-origin iframe)
      try {
        if (window.parent !== window) {
          const parentParams = new URLSearchParams(window.parent.location.search);
          const parentEvent = parentParams.get('event');
          if (parentEvent) return parentEvent;
        }
      } catch {
        // Cross-origin parent, can't access directly, fall through
      }

      // 4. Check document.referrer (cross-origin iframe, parent URL with query params)
      if (document.referrer) {
        try {
          const referrerUrl = new URL(document.referrer);
          const referrerEvent = referrerUrl.searchParams.get('event');
          if (referrerEvent) return referrerEvent;
        } catch {
          // Invalid referrer URL, ignore
        }
      }

      return null;
    };

    const eventParam = getEventParam();
    if (eventParam) {
      setPendingEventSlug(eventParam);
    }

    // Capture referral code (ambassador tracking) from any URL source
    const getRefParam = () => {
      const urlParams = new URLSearchParams(window.location.search);
      const refParam = urlParams.get('ref');
      if (refParam) return refParam;

      try {
        if (window.parent !== window) {
          const parentRef = new URLSearchParams(window.parent.location.search).get('ref');
          if (parentRef) return parentRef;
        }
      } catch { /* cross-origin */ }

      if (document.referrer) {
        try {
          const referrerRef = new URL(document.referrer).searchParams.get('ref');
          if (referrerRef) return referrerRef;
        } catch { /* invalid referrer */ }
      }

      return null;
    };

    const refParam = getRefParam();
    if (refParam) setReferralCode(refParam);

    const checkinParam = new URLSearchParams(window.location.search).get('checkin');
    if (checkinParam) setPendingCheckinToken(checkinParam);

    // Listen for postMessage from parent (Webflow can send event param)
    const ALLOWED_ORIGINS = ['https://www.healthmatters.clinic', 'https://healthmatters.clinic', 'https://teamhmc.github.io'];
    const onMessage = (e: MessageEvent) => {
      if (!ALLOWED_ORIGINS.includes(e.origin)) return;
      if (e.data?.type === 'selectEvent' && e.data?.eventSlug) {
        setPendingEventSlug(e.data.eventSlug);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Load events from Google Sheets backend on mount
  useEffect(() => {
    let isMounted = true;

    const loadEvents = async () => {
      // Stale-while-revalidate: cache was already applied synchronously in useState.
      // Just fetch fresh data and replace, never delete stale cache before fresh data arrives.

      const applyEvents = (events: ClinicEvent[]) => {
        const cleanEvents = mergeWithBundledEvents(events);
        if (isMounted && cleanEvents.length > 0) {
          setEvents(cleanEvents);
          const cacheEvents = cleanEvents.map((e) => ({
            ...e,
            flyerUrl: (e.flyerUrl && e.flyerUrl.startsWith('data:') && e.flyerUrl.length > 5000) ? '' : (e.flyerUrl || ''),
          }));
          try {
            localStorage.setItem(STORAGE_KEYS.EVENTS_CACHE, JSON.stringify(cacheEvents));
            localStorage.setItem(STORAGE_KEYS.EVENTS_CACHE + '_ts', String(Date.now()));
          } catch { /* quota exceeded */ }
          return true;
        }
        return false;
      };

      // Primary path is the portal API, which proxies GAS server-side (GAS is CORS-blocked from the browser)
      try {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 12000);
        const response = await fetch(`${PORTAL_API_URL}/api/public/events?all=true`, { signal: controller.signal });
        clearTimeout(tid);
        if (response.ok) {
          const events = await response.json();
          if (Array.isArray(events) && events.length > 0) {
            if (applyEvents(events)) return;
          }
        }
      } catch (e: any) {
        console.warn('Portal events fetch failed:', e.name === 'AbortError' ? 'timed out' : e.message);
      }

      // The portal did not answer. Before settling for a short cached or bundled list, try the
      // copy of the full public feed that ships with this site (public/events-snapshot.json).
      // It is only used when it has more events than what this browser already has, so a
      // visitor with a fresher cache never goes backwards.
      try {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 8000);
        const response = await fetch('/events-snapshot.json', { signal: controller.signal, cache: 'no-cache' });
        clearTimeout(tid);
        if (response.ok) {
          const snapshot = await response.json();
          if (Array.isArray(snapshot) && snapshot.length > 0) {
            const have = new Set<string>();
            try {
              const cached = localStorage.getItem(STORAGE_KEYS.EVENTS_CACHE);
              if (cached) mergeWithBundledEvents(JSON.parse(cached)).forEach((e) => have.add(e.id));
            } catch { /* ignore */ }
            const fresh = mergeWithBundledEvents(snapshot);
            if (fresh.length > have.size && applyEvents(fresh)) return;
          }
        }
      } catch (e: any) {
        console.warn('Events snapshot fetch failed:', e.name === 'AbortError' ? 'timed out' : e.message);
      }

      // If the backend failed and there is no cache, fall back to the bundled list.
      if (isMounted) {
        setEvents(prev => prev.length > 0 ? prev : EVENTS);
        setEventsLoading(false);
      }
    };

    loadEvents().finally(() => { if (isMounted) setEventsLoading(false); });

    return () => {
      isMounted = false;
    };
  }, []);

  // Handle deep link after events are loaded
  useEffect(() => {
    if (pendingEventSlug && events.length > 0) {
      // Find event by slug (id) or by title (url-friendly)
      const slugLower = pendingEventSlug.toLowerCase();

      // Helper to create URL-safe slug from any string
      const toSlug = (str: string) => str.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');

      // First pass: exact match by ID, title slug, date, or combo slug
      let foundEvent = events.find(e => {
        const idSlug = toSlug(e.id);
        if (e.id.toLowerCase() === slugLower || idSlug === slugLower) return true;
        const titleSlug = toSlug(e.title);
        if (titleSlug === slugLower) return true;
        const eventDate = e.date && e.date.includes('T') ? e.date.split('T')[0] : (e.date || null);
        if (eventDate === slugLower) return true;
        if (eventDate) {
          const comboSlug = toSlug(`${e.title}-${eventDate}`);
          if (comboSlug === slugLower) return true;
        }
        return false;
      });

      // Second pass: short slugs from the May 2026 flyers and QR codes, plus the original
      // Eventbrite IDs, keep resolving. Prefers an upcoming event over a past one, so an
      // old "unstoppable-transform" link lands on the next Unstoppable Experience.
      if (!foundEvent) {
        const keywordMatch = (e: ClinicEvent) => {
          const titleLower = e.title.toLowerCase();
          if (slugLower === 'unstoppable-move' || slugLower === 'event-1772063101013') {
            if (e.id === 'event-1772063101013') return true;
            if (titleLower.includes('unstoppable') && (titleLower.includes('walk') || titleLower.includes('run') || titleLower.includes('move') || titleLower.includes('live')) && !titleLower.includes('workshop')) return true;
          }
          if (slugLower === 'unstoppable-heal' || slugLower === 'event-1772064063990') {
            if (e.id === 'event-1772064063990') return true;
            if (titleLower.includes('unstoppable') && (titleLower.includes('meetup') || titleLower.includes('wellness')) && !titleLower.includes('workshop')) return true;
          }
          if (slugLower === 'unstoppable-transform' || slugLower === 'event-1773943614235') {
            if (e.id === 'event-1773943614235') return true;
            if (titleLower.includes('unstoppable') && (titleLower.includes('transform') || titleLower.includes('virtual') || titleLower.includes('experience')) && !titleLower.includes('workshop') && !titleLower.includes('meetup') && !titleLower.includes('walk') && !titleLower.includes('run')) return true;
          }
          return false;
        };
        // Prefer upcoming events over past ones
        const futureMatches = events.filter(e => keywordMatch(e) && !eventHasPassed(e));
        const pastMatches = events.filter(e => keywordMatch(e) && eventHasPassed(e));
        foundEvent = futureMatches.length > 0 ? futureMatches[0] : pastMatches[pastMatches.length - 1] || null;
      }

      if (foundEvent) {
        // If it's a past event, temporarily enable showPast filter so it appears in the list
        if (eventHasPassed(foundEvent)) {
          setFilters(f => ({ ...f, showPast: true }));
        }
        setSelectedEvent(foundEvent);
        // Check if URL also has rsvp=true parameter, check both own URL and parent/referrer
        const urlParams = new URLSearchParams(window.location.search);
        let hasRsvp = urlParams.get('rsvp') === 'true';
        if (!hasRsvp) {
          try {
            if (window.parent !== window) {
              hasRsvp = new URLSearchParams(window.parent.location.search).get('rsvp') === 'true';
            }
          } catch { /* cross-origin */ }
        }
        if (!hasRsvp && document.referrer) {
          try { hasRsvp = new URL(document.referrer).searchParams.get('rsvp') === 'true'; } catch {}
        }
        // ?rsvp=true must not force HMC's form open on an event whose RSVP belongs to
        // someone else. The link is shared and outlives whatever the event was when
        // it was written.
        if (hasRsvp && collectsToHmc(foundEvent)) {
          setIsRSVPOpen(true);
        }
        setPendingEventSlug(null);
      }
      // Don't clear pendingEventSlug if event not found, fresh data may still be loading
    }
  }, [pendingEventSlug, events]);

  // Handle check-in deep link (?checkin=TOKEN from confirmation email)
  useEffect(() => {
    if (!pendingCheckinToken) return;
    setCheckinResult({ state: 'pending' });
    fetch(`${GOOGLE_APPS_SCRIPT_URL}?action=checkin&checkinToken=${encodeURIComponent(pendingCheckinToken)}`)
      .then(r => r.json())
      .then((data: any) => {
        if (data.success && data.alreadyCheckedIn) {
          setCheckinResult({ state: 'already', name: data.name, eventTitle: data.eventTitle });
        } else if (data.success) {
          setCheckinResult({ state: 'success', name: data.name, eventTitle: data.eventTitle });
        } else if (data.error && (data.error.includes('day before') || data.error.includes('opens'))) {
          setCheckinResult({ state: 'notyet', eventTitle: data.eventTitle, message: data.error });
        } else {
          setCheckinResult({ state: 'error', message: data.error || 'Registration not found.' });
        }
      })
      .catch(() => setCheckinResult({ state: 'error', message: 'Could not connect. Please try again.' }));
  }, [pendingCheckinToken]);

  // Fetch ad banners from Google Sheet on mount
  useEffect(() => {
    fetchAdBanners().then(setAdBanners).catch(() => {});
  }, []);

  // Events that share a title are one recurring event, a card per date. See utils/recurrence.ts.
  const seriesIndex = useMemo<Map<string, ClinicEvent[]>>(() => buildSeriesIndex(events), [events]);

  const filteredEvents = useMemo(() => {
    return events
      .filter((event) => {
        if (!event.date) return false;
        // Handle both YYYY-MM-DD and ISO date strings
        const dateOnly = event.date.includes('T') ? event.date.split('T')[0] : event.date;
        const monthMatch = !filters.month || spansMonth(event, filters.month);
        const programMatch = !filters.program || event.program === filters.program;
        const ceMatch = !filters.ceApproved || event.ceApproved === true;

        const locQuery = locationSearch.toLowerCase();
        const locationMatch =
          !locationSearch ||
          (event.city && event.city.toLowerCase().includes(locQuery)) ||
          (event.address && !isJoinLink(event.address) && event.address.toLowerCase().includes(locQuery));

        const eventIsPast = eventHasPassed(event);
        const archivalMatch = filters.showPast ? eventIsPast : !eventIsPast;

        return monthMatch && programMatch && locationMatch && archivalMatch && ceMatch;
      })
      .sort((a, b) => {
        // Promoted events always come first, then sponsored ones. Not on the Past tab:
        // a promotion that ran in May should not sit above last week.
        if (!filters.showPast) {
          if (a.isPromoted && !b.isPromoted) return -1;
          if (!a.isPromoted && b.isPromoted) return 1;
          if (a.isSponsored && !b.isSponsored) return -1;
          if (!a.isSponsored && b.isSponsored) return 1;
        }

        // Then sort by date (handle ISO date strings)
        const dateA = a.date && a.date.includes('T') ? a.date.split('T')[0] : (a.date || '');
        const dateB = b.date && b.date.includes('T') ? b.date.split('T')[0] : (b.date || '');
        // Upcoming runs soonest first. Past runs newest first, so the last thing that
        // happened is at the top instead of buried under the oldest.
        const byDate = new Date(dateA).getTime() - new Date(dateB).getTime();
        return filters.showPast ? -byDate : byDate;
      });
  }, [events, filters, locationSearch]);

  // Escape closes the event window, as it does for any dialog. Without it a keyboard
  // user had to tab to the X.
  useEffect(() => {
    if (!selectedEvent) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isRSVPOpen) setIsRSVPOpen(false);
      else setSelectedEvent(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedEvent, isRSVPOpen]);

  useEffect(() => {
    const onPop = () => {
      if (!new URL(window.location.href).searchParams.get('event')) {
        setIsRSVPOpen(false);
        setSelectedEvent(null);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const eventPopup = useEmbedPopup();

  useEffect(() => {
    if (selectedEvent && listRefs.current[selectedEvent.id]) {
      listRefs.current[selectedEvent.id]?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    }
  }, [selectedEvent]);

  useEffect(() => {
    if (!mapRef.current && mapContainerRef.current) {
      mapRef.current = L.map(mapContainerRef.current, { zoomControl: false }).setView(
        DEFAULT_CENTER,
        10
      );
      // Esri's light grey canvas, not CARTO.
      //
      // CARTO's light_all tiles were free and unkeyed when this was written in
      // February. They now require an API key, and rather than failing they serve a
      // tile stamped "API KEY REQUIRED" over and over, so the map still rendered and
      // still moved while every street was covered in a watermark. Nothing in this
      // repo changed; the provider did.
      //
      // Esri's World Light Gray Canvas needs no key and is the closest match to what
      // the design was built around, so the page looks like itself again. Attribution
      // is required and given.
      // Esri's light gray canvas is two layers, not one: the base carries the
      // landmass and roads, and the labels live in a separate reference layer
      // drawn on top. Only the base was added when this moved off CARTO, which is
      // why the map went quiet: no city names, no street names, just gray shapes.
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
        attribution: '&copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors',
        maxZoom: 16,
      }).addTo(mapRef.current);
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 16,
        pane: 'overlayPane',
      }).addTo(mapRef.current);
      L.control.zoom({ position: 'topright' }).addTo(mapRef.current);
    }
  }, []);

  useEffect(() => {
    if (!mapRef.current) return;

    Object.values(markersRef.current).forEach((marker: any) => marker.remove());
    markersRef.current = {};

    filteredEvents.forEach((event) => {
      // Skip virtual/online events and events with invalid coordinates, no map pin
      if (isVirtualEvent(event) || event.locationTBD || (event.lat === 0 && event.lng === 0)) return;
      const isSelected = selectedEvent?.id === event.id;
      const color = PROGRAM_COLORS[event.program] || PROGRAM_COLORS.default;

      const icon = L.divIcon({
        className: 'custom-pin',
        html: `
          <div style="transform: translate(-50%, -100%); position: relative; width: ${
            isSelected ? '44px' : '32px'
          }; height: ${isSelected ? '54px' : '40px'}; transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);">
            <svg viewBox="0 0 32 40" fill="${color}" stroke="black" stroke-width="1.5">
              <path d="M16 2C9.373 2 4 7.373 4 14c0 8 12 26 12 26s12-18 12-26c0-6.627-5.373-12-12-12z" />
              <circle cx="16" cy="14" r="5" fill="white" stroke="black" stroke-width="1" />
            </svg>
          </div>
        `,
        iconSize: [32, 40],
        iconAnchor: [16, 40],
      });

      const marker = L.marker([event.lat, event.lng], {
        icon,
        zIndexOffset: isSelected ? 1000 : 0,
      }).addTo(mapRef.current!);
      marker.on('click', () => {
        setSelectedEvent(event);
        if (window.innerWidth < 768) {
          setMobileView('map');
        }
      });
      markersRef.current[event.id] = marker;
    });

    const size = mapRef.current.getSize();
    if (filteredEvents.length > 0 && !selectedEvent && size.x > 0 && size.y > 0) {
      try {
        const group = L.featureGroup(Object.values(markersRef.current));
        mapRef.current.fitBounds(group.getBounds().pad(0.2));
      } catch (e) {
        console.warn('fitBounds deferred:', e);
      }
    }
  }, [filteredEvents, selectedEvent]);

  useEffect(() => {
    if (!mapRef.current) return;

    const points = filteredEvents
      .filter((event) => event.address && !isVirtualEvent(event) && !(event.lat === 0 && event.lng === 0))
      .map(
        (event) =>
          [event.lat, event.lng, selectedEvent?.id === event.id ? 0.9 : 0.5] as [
            number,
            number,
            number
          ]
      );

    try {
      if (!heatLayerRef.current) {
        heatLayerRef.current = L.heatLayer(points, {
          radius: 28,
          blur: 22,
          maxZoom: 14,
          minOpacity: 0.25,
          gradient: {
            0.2: '#60a5fa',
            0.5: '#818cf8',
            0.8: '#f97316',
          },
        }).addTo(mapRef.current);
      } else {
        heatLayerRef.current.setLatLngs(points);
      }
    } catch (e) {
      console.warn('Heatmap render deferred:', e);
    }
  }, [filteredEvents, selectedEvent]);

  useEffect(() => {
    if (mobileView !== 'map' || !mapRef.current) return;
    const timer = setTimeout(() => {
      const map = mapRef.current;
      if (!map) return;
      map.invalidateSize();
      const markers = Object.values(markersRef.current);
      if (selectedEvent && markersRef.current[selectedEvent.id]) {
        map.setView([selectedEvent.lat, selectedEvent.lng], 14);
      } else if (markers.length) {
        map.fitBounds(L.featureGroup(markers).getBounds().pad(0.2));
      }
    }, 50);
    return () => clearTimeout(timer);
  // Only when the view changes; picking an event is handled where it is picked.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mobileView]);

  const handleSelectEvent = (event: ClinicEvent) => {
    setSelectedEvent(event);
    const isVirtual = isVirtualEvent(event) || (event.lat === 0 && event.lng === 0);
    if (!isVirtual) mapRef.current?.setView([event.lat, event.lng], 14);
  };

  const [shareConfirm, setShareConfirm] = useState('');

  const handleShare = async () => {
    if (!selectedEvent) return;
    const eventTitle = translateEventTitle(selectedEvent.title, lang, selectedEvent);
    const shareText = `${eventTitle} - ${dateRangeDisplay(selectedEvent, lang)}${selectedEvent.address && !joinLinkOf(selectedEvent) ? ` @ ${selectedEvent.address}` : ''}`;

    // Create event-specific share URL, always use event ID for reliable deep linking
    const shareUrl = `${PUBLIC_EVENTFINDER_URL}?event=${encodeURIComponent(selectedEvent.id)}&rsvp=true${referralCode ? `&ref=${encodeURIComponent(referralCode)}` : ''}`;

    const mailtoUrl = `mailto:?subject=${encodeURIComponent(eventTitle)}&body=${encodeURIComponent(`${shareText}\n\nRSVP here: ${shareUrl}`)}`;

    // Detect if we're in an iframe (cross-origin blocks navigator.share and location.href)
    const inIframe = window.self !== window.top;

    // 1. Try native share (Safari share sheet, Android share), only works outside iframes
    if (navigator.share && !inIframe) {
      try {
        await navigator.share({ title: eventTitle, text: shareText, url: shareUrl });
        return;
      } catch (err: any) {
        if (err.name === 'AbortError') return;
        console.warn('Native share failed:', err);
      }
    }

    // 2. Try clipboard copy (works in most contexts with user gesture)
    const copyText = shareUrl;
    let copied = false;
    try {
      await navigator.clipboard.writeText(copyText);
      copied = true;
    } catch {
      // Clipboard API blocked, use execCommand fallback
      try {
        const ta = document.createElement('textarea');
        ta.value = copyText;
        ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch { /* both methods failed */ }
    }
    if (copied) {
      setShareConfirm(lang === 'es' ? 'Enlace copiado!' : 'Link copied!');
      setTimeout(() => setShareConfirm(''), 2500);
      return;
    }

    // 3. If copy failed, try mailto as fallback
    if (inIframe) {
      try { window.open(mailtoUrl, '_blank'); return; } catch {}
    }

    // 3. Normal (not in iframe) email fallback
    window.location.href = mailtoUrl;
  };

  const handleEventsUpdate = (newEvents: ClinicEvent[]) => {
    setEvents(mergeWithBundledEvents(newEvents));
  };

  const programLabel = (program: string) => translateProgram(program, lang);

  // SEO: Inject JSON-LD structured data for Google rich results
  useEffect(() => {
    const upcoming = events.filter(e => !eventHasPassed(e));
    const jsonLd = upcoming.map(e => {
      const eventUrl = `${PUBLIC_EVENTFINDER_URL}?event=${e.id}`;
      const isVirtual = isVirtualEvent(e);
      const entry: any = {
        '@context': 'https://schema.org',
        '@type': 'Event',
        name: e.title,
        // Both carry an explicit Pacific offset. Without one a timestamp is read in
        // the crawler's timezone, which for an online event has no defensible
        // answer. endDate is emitted only when the event actually states an end
        // time: it used to be the bare date against a timestamped startDate, so
        // an evening event declared an end before its own start.
        // A bare date when the time cannot be read. Honest about an unknown hour,
        // and still valid schema.org; a made-up 08:00 is a claim, not an absence.
        startDate: parseTimeToISO(e.time)
          ? `${e.date}T${parseTimeToISO(e.time)}${pacificOffset(e.date)}`
          : e.date,
        ...(!parseTimeToISO(e.time)
          ? (isMultiDay(e) ? { endDate: lastDayOf(e) } : {})
          : isMultiDay(e)
          ? { endDate: endTimeOf(e.time)
              ? `${lastDayOf(e)}T${endTimeOf(e.time)}${pacificOffset(lastDayOf(e))}`
              : lastDayOf(e) }
          : endTimeOf(e.time)
            ? { endDate: `${e.date}T${endTimeOf(e.time)}${pacificOffset(e.date)}` }
            : {}),
        eventAttendanceMode: isVirtual ? 'https://schema.org/OnlineEventAttendanceMode' : 'https://schema.org/OfflineEventAttendanceMode',
        eventStatus: 'https://schema.org/EventScheduled',
        isAccessibleForFree: true,
        url: eventUrl,
        location: isVirtual
          ? { '@type': 'VirtualLocation', url: eventUrl }
          : {
              '@type': 'Place',
              name: e.location || e.city,
              address: { '@type': 'PostalAddress', streetAddress: e.address, addressLocality: e.city || 'Los Angeles', addressRegion: 'CA', addressCountry: 'US' },
              ...(e.lat && e.lng ? { geo: { '@type': 'GeoCoordinates', latitude: e.lat, longitude: e.lng } } : {}),
            },
        description: e.description || `${e.title}, a wellness event from Health Matters Clinic.`,
        // The listing carries other organizations' events, so naming HMC as organizer
        // on all of them was a false claim in machine-readable form.
        organizer: (e.hostOrg || '').trim()
          ? { '@type': 'Organization', name: (e.hostOrg as string).trim() }
          : { '@type': 'Organization', name: 'Health Matters Clinic', url: 'https://www.healthmatters.clinic' },
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD', availability: 'https://schema.org/InStock', url: eventUrl },
        image: e.flyerUrl || 'https://cdn.prod.website-files.com/67359e6040140078962e8a54/6912e29e5710650a4f45f53f_Untitled%20(256%20x%20256%20px).png',
      };
      return entry;
    });

    document.querySelectorAll('script[data-event-jsonld]').forEach(el => el.remove());

    if (jsonLd.length > 0) {
      const script = document.createElement('script');
      script.type = 'application/ld+json';
      script.setAttribute('data-event-jsonld', 'true');
      script.textContent = JSON.stringify(jsonLd);
      document.head.appendChild(script);
    }

    return () => {
      document.querySelectorAll('script[data-event-jsonld]').forEach(el => el.remove());
    };
  }, [events]);

  // SEO: Update URL and document title when an event is selected
  useEffect(() => {
    if (selectedEvent) {
      const url = new URL(window.location.href);
      // Add a history entry only when the address changes, so one Back closes the popup.
      if (url.searchParams.get('event') !== selectedEvent.id) {
        url.searchParams.set('event', selectedEvent.id);
        window.history.pushState({}, '', url.toString());
      }
      document.title = `${selectedEvent.title} | Health Matters Clinic Event Finder`;
    } else {
      const url = new URL(window.location.href);
      url.searchParams.delete('event');
      window.history.replaceState({}, '', url.toString());
      document.title = 'Event Finder | Wellness Events, Workshops & Training | Health Matters Clinic';
    }
  }, [selectedEvent]);

  // Post height to parent so Webflow iframe auto-resizes
  useEffect(() => {
    if (window.self === window.top) return;
    const PARENT_ORIGINS = ['https://www.healthmatters.clinic', 'https://healthmatters.clinic', 'https://teamhmc.github.io'];
    const parentOrigin = PARENT_ORIGINS.find(o => document.referrer.startsWith(o)) || 'https://www.healthmatters.clinic';
    const send = () => window.parent.postMessage({ type: 'efHeight', height: document.documentElement.scrollHeight }, parentOrigin);
    send();
    const ro = new ResizeObserver(send);
    ro.observe(document.documentElement);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="flex flex-col bg-[#f5f3ef] font-['Inter'] selection:bg-[#233dff] selection:text-white" style={{ minHeight: '100%' }}>
      <header className="bg-white border-b border-gray-200 px-3 sm:px-6 py-3 sm:py-4 z-[200] relative flex items-center justify-between gap-2 sm:gap-4 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
        {/* Left: Tool name */}
        <div className="flex min-w-0 items-center gap-4">
          <div className="min-w-0">
            <h1 className="whitespace-nowrap text-base sm:text-xl font-medium text-[#1a1a1a] tracking-normal leading-none">
              Event Finder
            </h1>
            <p className="hidden sm:block text-[10px] text-gray-500 font-semibold tracking-[0.02em]">{t.app_subtitle}</p>
          </div>
        </div>

        {/* Right: Compact buttons */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Language Toggle */}
          <div className="flex bg-white border border-black rounded-full overflow-hidden h-11 sm:h-9">
            <button
              onClick={() => setLang('en')}
              aria-label="Switch to English"
              aria-pressed={lang === 'en'}
              className={`px-3 sm:px-4 max-[359px]:px-2.5 py-2.5 text-[11px] font-semibold transition-all border-r border-black flex items-center gap-1.5 ${
                lang === 'en' ? 'bg-[#233dff] text-white' : 'text-gray-700 hover:bg-gray-50'
              }`}
            >
              <span
                className={`max-[359px]:hidden w-1.5 h-1.5 rounded-full ${lang === 'en' ? 'bg-white' : 'bg-black'}`}
                aria-hidden="true"
              />
              EN
            </button>
            <button
              onClick={() => setLang('es')}
              aria-label="Switch to Spanish"
              aria-pressed={lang === 'es'}
              className={`px-3 sm:px-4 max-[359px]:px-2.5 py-2.5 text-[11px] font-semibold transition-all flex items-center gap-1.5 ${
                lang === 'es' ? 'bg-[#233dff] text-white' : 'text-gray-700 hover:bg-gray-50'
              }`}
            >
              <span
                className={`max-[359px]:hidden w-1.5 h-1.5 rounded-full ${lang === 'es' ? 'bg-white' : 'bg-black'}`}
                aria-hidden="true"
              />
              ES
            </button>
          </div>

          {/* Partner Events Button */}
          <Button
            variant="outline"
            className="h-11 sm:h-9 !px-3 sm:!px-4 max-[359px]:!px-2"
            showDot={false}
            style={{ fontSize: '11px', fontWeight: 600, borderWidth: '1px', textTransform: 'uppercase', letterSpacing: '0.06em' }}
            onClick={() => setIsPartnerOpen(true)}
          >
            {t.partner_events}
          </Button>
        </div>
      </header>

      {/* On desktop the page grows to the length of the event list so the Webflow iframe
          can size itself to it. The map used to stretch with it, so Leaflet framed the pins
          in the middle of a page-tall box and scrolling showed empty map. It is now a
          viewport-height panel pinned to the top. The overflow-visible is what lets
          sticky work; overflow-hidden on this element makes it the scroll container. */}
      <main className="flex flex-1 overflow-hidden md:overflow-visible relative flex-col md:flex-row min-h-0">
        <div className="md:hidden bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-center gap-3">
          <button
            onClick={() => setMobileView('map')}
            aria-pressed={mobileView === 'map'}
            aria-label={lang === 'es' ? 'Ver mapa' : 'Show map view'}
            className={`flex-1 py-3 rounded-full text-[11px] font-semibold uppercase tracking-wide border-[1.5px] border-solid border-gray-200 transition-all flex items-center justify-center gap-2 min-h-[44px] ${
              mobileView === 'map'
                ? 'bg-[#233dff] text-white border-solid border-[#233dff] shadow-md'
                : 'bg-white text-gray-500'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                mobileView === 'map' ? 'bg-white' : 'bg-gray-400'
              }`}
              aria-hidden="true"
            />
            {lang === 'es' ? 'Mapa' : 'Map'}
          </button>
          <button
            onClick={() => setMobileView('list')}
            aria-pressed={mobileView === 'list'}
            aria-label={lang === 'es' ? 'Ver lista' : 'Show list view'}
            className={`flex-1 py-3 rounded-full text-[11px] font-semibold uppercase tracking-wide border-[1.5px] border-solid border-gray-200 transition-all flex items-center justify-center gap-2 min-h-[44px] ${
              mobileView === 'list'
                ? 'bg-[#233dff] text-white border-solid border-[#233dff] shadow-md'
                : 'bg-white text-gray-500'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                mobileView === 'list' ? 'bg-white' : 'bg-gray-400'
              }`}
              aria-hidden="true"
            />
            {lang === 'es' ? 'Lista' : 'List'}
          </button>
        </div>

        <div
          className={`flex-1 relative bg-[#e8e6e0] min-h-0 h-[50vh] ${IS_EMBEDDED ? 'md:h-[min(100dvh,760px)]' : 'md:h-[100dvh]'} md:sticky md:top-0 md:self-start ${
            mobileView === 'map' ? 'block' : 'hidden'
          } md:block`}
        >
          <div ref={mapContainerRef} id="map-container" className="absolute inset-0" />
        </div>
        {selectedEvent && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={selectedEvent.title}
              ref={eventPopup.ref}
              style={eventPopup.overlay}
              className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/40"
              onClick={() => setSelectedEvent(null)}
            >
              <div
                style={eventPopup.panel}
                className={`relative bg-white rounded-2xl p-6 w-full max-w-md shadow-xl border border-gray-200 ${IS_EMBEDDED ? 'max-h-[min(90dvh,600px)]' : 'max-h-[90dvh]'} overflow-y-auto`}
                onClick={(e) => e.stopPropagation()}
              >
              <button
                onClick={() => setSelectedEvent(null)}
                aria-label={lang === 'es' ? 'Cerrar' : 'Close'}
                className="absolute top-4 right-4 w-11 h-11 rounded-full flex items-center justify-center text-gray-400 hover:text-black hover:bg-gray-200 transition-all"
              >
                X
              </button>

              <div className="flex flex-wrap items-center gap-2 mb-4">
                <span
                  className="inline-block bg-[#f0f4ff] border border-[#233dff]/20 px-3 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wide"
                  style={{ color: PROGRAM_COLORS[selectedEvent.program] || PROGRAM_COLORS.default }}
                >
                  {programLabel(selectedEvent.program)}
                </span>
                {selectedEvent.isPromoted && (
                  <span className="inline-block bg-[#233dff] text-white border border-[#233dff] px-3 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wide">
                    {lang === 'es' ? 'NUEVO' : 'JUST ADDED'}
                  </span>
                )}
                {selectedEvent.isSponsored && (
                  <span className="inline-block bg-[#f0f4ff] text-[#233dff] border border-[#233dff]/30 px-3 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wide">
                    {lang === 'es' ? 'PATROCINADO' : 'SPONSORED'}
                  </span>
                )}
                {seriesFor(seriesIndex, selectedEvent).length > 0 && (
                  <span className="inline-block bg-gray-100 text-gray-700 border border-gray-200 px-3 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wide">
                    {lang === 'es' ? 'SE REPITE' : 'REPEATS'}
                  </span>
                )}
                {selectedEvent.date && eventHasPassed(selectedEvent) && (
                  <span className="inline-block bg-gray-100 text-gray-600 border border-gray-200 px-3 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wide">
                    {t.past}
                  </span>
                )}
                {selectedEvent.ceApproved && (
                  <span className="inline-block bg-[#ecfdf5] text-[#065f46] border border-[#6ee7b7]/50 px-3 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wide" title={selectedEvent.ceBoards ? `Approved: ${selectedEvent.ceBoards}` : 'CE/CEU Approved'}>
                    {selectedEvent.ceHours ? `${selectedEvent.ceHours} CEU` : 'CEU'}
                  </span>
                )}
              </div>

              <h3 className={`text-2xl font-semibold text-[#1a1a1a] pr-6 leading-tight ${
                (selectedEvent.hostOrg || '').trim() ? 'mb-1.5' : 'mb-6'
              }`}>
                {translateEventTitle(selectedEvent.title, lang, selectedEvent)}
              </h3>
              {/* Attribution for the events HMC lists but does not run. Without it the
                  whole modal reads as an HMC event, which is how the RSVP form came to
                  look like the natural next step on someone else's event. */}
              {(selectedEvent.hostOrg || '').trim() && (
                <p className="text-sm text-gray-500 mb-6 pr-6">
                  {lang === 'es' ? 'Organizado por ' : 'Hosted by '}
                  <span className="font-semibold text-gray-700">{(selectedEvent.hostOrg as string).trim()}</span>
                </p>
              )}

              <div className="space-y-6 mb-8">
                {/* Flyer Image */}
                {selectedEvent.flyerUrl && (
                  <div>
                    <img
                      src={selectedEvent.flyerUrl}
                      alt={`${selectedEvent.title} flyer`}
                      className="w-full h-auto rounded-xl border border-gray-200 shadow-sm object-contain"
                      onError={(e) => (e.currentTarget.style.display = 'none')}
                    />
                  </div>
                )}
                {/* The description was fetched, written into the JSON-LD schema and the
                    calendar export, and never shown to the reader. Rendered here in the
                    modal's own label + paragraph pattern rather than anything new, so it
                    matches When and Where exactly. Absent when empty: a placeholder like
                    "details coming soon" on a fully described event reads as broken. */}
                {selectedEvent.description && selectedEvent.description.trim() && (
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
                      {lang === 'es' ? 'Descripcion' : 'Description'}
                    </label>
                    <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">
                      {translateDescription(selectedEvent.description, lang, selectedEvent)}
                    </p>
                  </div>
                )}
                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
                    {lang === 'es' ? 'Cuando' : 'When'}
                  </label>
                  <p className="text-base font-bold text-gray-900 leading-snug">
                    {dateRangeDisplay(selectedEvent, lang)}
                    <br />
                    {selectedEvent.time}
                    {isMultiDay(selectedEvent) && selectedEvent.time && (
                      <span className="font-semibold text-gray-500"> {lang === 'es' ? 'cada dia' : 'each day'}</span>
                    )}
                  </p>
                </div>
                {/* Every date of a recurring event. Each date is its own event with its own
                    flyer and description, so this is a way to hop between them. */}
                {(() => {
                  const dates: ClinicEvent[] = seriesFor(seriesIndex, selectedEvent);
                  if (dates.length === 0) return null;
                  const fmt = (e: ClinicEvent) => {
                    const [y, m, d] = e.date.split('T')[0].split('-').map(Number);
                    return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', {
                      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
                    });
                  };
                  return (
                    <div>
                      <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
                        {lang === 'es' ? 'Todas las fechas' : 'All dates'}
                      </label>
                      <ul className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                        {dates.map((e) => {
                          const current = e.id === selectedEvent.id;
                          const over = e.date ? eventHasPassed(e) : false;
                          return (
                            <li key={e.id}>
                              <button
                                type="button"
                                aria-current={current ? 'true' : undefined}
                                disabled={current}
                                onClick={() => setSelectedEvent(e)}
                                className={`w-full min-h-[44px] flex items-center justify-between gap-3 text-left rounded-lg border px-3 py-2 text-sm transition-colors ${
                                  current
                                    ? 'border-[#233dff] bg-[#f0f4ff] text-[#233dff] font-bold'
                                    : over
                                      ? 'border-gray-200 text-gray-400 hover:border-gray-300'
                                      : 'border-gray-200 text-gray-800 font-semibold hover:border-[#233dff]'
                                }`}
                              >
                                <span>{fmt(e)}</span>
                                <span className="text-xs font-medium">
                                  {current
                                    ? (lang === 'es' ? 'Viendo' : 'Viewing')
                                    : over
                                      ? t.past
                                      : e.time}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })()}
                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
                    {lang === 'es' ? 'Donde' : 'Where'}
                  </label>
                  <p className="text-sm font-semibold text-gray-700 leading-relaxed">
                    {selectedEvent.locationTBD
                      ? [(lang === 'es' ? 'Lugar por anunciar' : 'Location to be announced'), selectedEvent.city]
                          .filter(Boolean).join(' \u00b7 ')
                      : joinLinkOf(selectedEvent)
                        ? onlineLabel(selectedEvent.address, lang)
                        : selectedEvent.hasJoinLink
                          ? hiddenLinkLabel(selectedEvent.joinPlatform, lang)
                          : fullAddress(selectedEvent) || (lang === 'es' ? 'Evento Virtual' : 'Virtual Event')}
                  </p>
                  {(joinLinkOf(selectedEvent) || selectedEvent.hasJoinLink) && (
                    joinLinkOf(selectedEvent) && resolveRsvpMode(selectedEvent) === 'none' ? (
                      // An open invite has no sign-up to put the link behind.
                      <a
                        href={joinLinkOf(selectedEvent)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 inline-block text-sm font-bold text-[#233dff] underline"
                      >
                        {lang === 'es' ? 'Unirse al evento' : 'Join the event'}
                      </a>
                    ) : collectsToHmc(selectedEvent) ? (
                      <p className="mt-1 text-xs font-medium text-gray-500">
                        {lang === 'es'
                          ? 'El enlace para unirte llega en tu correo de confirmación.'
                          : 'The join link comes in your confirmation email.'}
                      </p>
                    ) : null
                  )}
                </div>
                {selectedEvent.sessions && selectedEvent.sessions.length > 0 && (
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-3">
                      {lang === 'es' ? 'Agenda' : 'Agenda'}
                    </label>
                    <div className="space-y-2">
                      {selectedEvent.sessions.map(session => (
                        <div key={session.id} className="bg-gray-50 rounded-xl p-3 border border-gray-100">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-gray-800">{session.title}</p>
                              <p className="text-xs text-gray-500 mt-0.5">
                                {session.time}{session.instructor ? ` · ${session.instructor}` : ''}{session.location ? ` · ${session.location}` : ''}
                              </p>
                              {session.description && <p className="text-xs text-gray-400 mt-1">{session.description}</p>}
                            </div>
                            {session.capacity != null && (
                              <span className={`shrink-0 text-[10px] font-semibold px-2 py-1 rounded-full ${
                                (session.rsvpCount || 0) >= session.capacity ? 'bg-red-100 text-red-600' : 'bg-green-100 text-green-600'
                              }`}>
                                {(session.rsvpCount || 0) >= session.capacity
                                  ? (lang === 'es' ? 'Lleno' : 'Full')
                                  : `${session.capacity - (session.rsvpCount || 0)} ${lang === 'es' ? 'disponibles' : 'spots'}`}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {/* Shown only when the Register button below is not already rendering this
                    same URL, which it does for any upcoming event that has one. Two
                    controls to one destination read as two different destinations. */}
                {selectedEvent.websiteUrl && !showsRegisterButton(selectedEvent) && (
                  <a
                    href={selectedEvent.websiteUrl.startsWith('http') ? selectedEvent.websiteUrl : `https://${selectedEvent.websiteUrl}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => trackExternalRsvp(selectedEvent, 'more_info')}
                    className="text-sm font-semibold text-[#233dff] hover:underline inline-flex items-center gap-1.5"
                  >
                    {lang === 'es' ? 'Más Información' : 'More Info'}
                  </a>
                )}
              </div>

              <div className="flex flex-col gap-3">
                {eventIsBookable(selectedEvent) ? (
                  // Four registration routes, read from the event rather than guessed
                  // from whether a link happens to be filled in. See resolveRsvpMode.
                  resolveRsvpMode(selectedEvent) === 'none' ? (
                    <div className="bg-[#f0f4ff] border border-[#233dff]/20 rounded-xl px-4 py-3.5 text-center">
                      <p className="text-sm font-semibold text-[#233dff]">
                        {lang === 'es' ? 'No se necesita registro' : 'No RSVP needed'}
                      </p>
                      <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                        {lang === 'es'
                          ? 'Invitacion abierta. Solo preséntate.'
                          : 'Open invite. Just show up.'}
                      </p>
                    </div>
                  ) : resolveRsvpMode(selectedEvent) === 'external' ? (
                    selectedEvent.websiteUrl ? (
                      // An anchor styled as the button, not a button inside an anchor.
                      // The host name can be long, so the label wraps and the height grows.
                      <Button
                        href={selectedEvent.websiteUrl.startsWith('http') ? selectedEvent.websiteUrl : `https://${selectedEvent.websiteUrl}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => trackExternalRsvp(selectedEvent, 'register')}
                        className="w-full justify-center min-h-12 h-auto text-center pill-btn-wrap"
                      >
                        {lang === 'es'
                          ? `Registrarse con ${hostLabel(selectedEvent, lang)}`
                          : `RSVP with ${hostLabel(selectedEvent, lang)}`}
                      </Button>
                    ) : selectedEvent.rsvpContact ? (
                      // No registration page, but a real way to reach the host. A dead
                      // button would be worse than the contact details themselves.
                      <div className="bg-white border-[1.5px] border-gray-200 rounded-xl px-4 py-3.5">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1.5">
                          {lang === 'es'
                            ? `Registrarse con ${hostLabel(selectedEvent, lang)}`
                            : `RSVP with ${hostLabel(selectedEvent, lang)}`}
                        </p>
                        <p className="text-sm font-semibold text-[#1a1a1a] whitespace-pre-line leading-relaxed">
                          {selectedEvent.rsvpContact}
                        </p>
                      </div>
                    ) : (
                      <div className="bg-gray-50 border border-gray-200 rounded-xl px-4 py-3.5 text-center text-sm text-gray-600 leading-relaxed">
                        {lang === 'es'
                          ? `${hostLabel(selectedEvent, lang)} gestiona el registro de este evento.`
                          : `${hostLabel(selectedEvent, lang)} handles registration for this event.`}
                      </div>
                    )
                  ) : (
                    <>
                      <Button onClick={() => setIsRSVPOpen(true)} className="w-full justify-center h-12">
                        {t.submit_btn}
                      </Button>
                      {resolveRsvpMode(selectedEvent) === 'hmc-for-partner' && (
                        // Say plainly whose event this is when the form is ours but the
                        // event is not, so nobody assumes HMC is running it.
                        <p className="text-xs text-gray-500 text-center leading-relaxed -mt-1">
                          {lang === 'es'
                            ? `Health Matters Clinic recoge los registros para ${hostLabel(selectedEvent, lang)}.`
                            : `Health Matters Clinic is collecting RSVPs for ${hostLabel(selectedEvent, lang)}.`}
                        </p>
                      )}
                    </>
                  )
                ) : (
                  <div className="bg-gray-100 text-gray-500 rounded-full py-3 text-center text-base font-normal border border-gray-200">
                    {selectedEvent.saveTheDate
                      ? lang === 'es' ? 'Proximamente' : 'Coming Soon'
                      : lang === 'es' ? 'Evento archivado' : 'Archived Event'}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <Button
                    variant="outline"
                    className="justify-center h-11"
                    onClick={() => downloadIcs({
                      id: selectedEvent.id,
                      date: selectedEvent.date,
                      endDate: selectedEvent.endDate,
                      time: selectedEvent.time,
                      title: translateEventTitle(selectedEvent.title, lang, selectedEvent),
                      description: selectedEvent.description,
                      location: joinLinkOf(selectedEvent)
                        ? (resolveRsvpMode(selectedEvent) === 'none' ? joinLinkOf(selectedEvent) : 'Online')
                        : selectedEvent.hasJoinLink ? 'Online' : fullAddress(selectedEvent) || 'Online',
                    })}
                  >
                    {lang === 'es' ? 'Calendario' : 'Calendar'}
                  </Button>
                  <Button variant="outline" className="justify-center h-11" onClick={handleShare}>
                    {shareConfirm || (lang === 'es' ? 'Compartir' : 'Share')}
                  </Button>
                </div>

                {/* Mobile: View List button */}
                <Button
                  variant="outline"
                  className="md:hidden justify-center h-11 mt-1"
                  onClick={() => {
                    setSelectedEvent(null);
                    setMobileView('list');
                  }}
                >
                  {lang === 'es' ? 'Ver Lista' : 'View List'}
                </Button>
              </div>
            </div>
            </div>
          )}

        <aside
          className={`w-full md:w-[420px] bg-white border-l md:border-l border-t md:border-t-0 border-gray-200 flex flex-col z-30 shadow-[-4px_0_12px_rgba(0,0,0,0.08)] flex-1 min-h-0 overflow-hidden ${
            mobileView === 'list' ? 'flex' : 'hidden'
          } md:flex`}
        >
          <div className="border-b border-gray-200">
            {/* Filter Header - Always visible */}
            <button
              onClick={() => setFiltersCollapsed(!filtersCollapsed)}
              className="w-full p-4 sm:p-5 flex items-center justify-between hover:bg-gray-50 transition-colors"
            >
              <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 flex items-center gap-2">
                <svg
                  className="w-4 h-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"
                  />
                </svg>
                {t.filters}
                {(filters.month || filters.program || locationSearch) && (
                  <span className="bg-[#233dff] text-white text-[8px] px-2 py-0.5 rounded-full">
                    {[filters.month, filters.program, locationSearch].filter(Boolean).length}
                  </span>
                )}
              </span>
              <svg
                className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${
                  filtersCollapsed ? '' : 'rotate-180'
                }`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            {/* Collapsible Filter Content */}
            <div
              className={`overflow-hidden transition-all duration-300 ease-in-out ${
                filtersCollapsed ? 'max-h-0' : 'max-h-[500px]'
              }`}
            >
              <div className="px-4 sm:px-5 pb-4 sm:pb-5 space-y-4">
                {/* Location Search */}
                <div className="relative group">
                  <input
                    type="text"
                    placeholder={lang === 'es' ? 'Buscar ubicación...' : 'Search location...'}
                    value={locationSearch}
                    onChange={(e) => setLocationSearch(e.target.value)}
                    className="w-full bg-white border-[1.5px] border-solid border-gray-200 px-4 py-3 rounded-xl text-sm font-semibold focus:border-[#233dff] focus:bg-[#f0f4ff] outline-none transition-all pl-11"
                  />
                  <svg
                    className="w-5 h-5 absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 group-focus-within:text-[#233dff] transition-colors"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2.5}
                      d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                    />
                  </svg>
                </div>

                {/* Month & Program Filters */}
                <div className="grid grid-cols-2 gap-3">
                  <select
                    value={filters.month}
                    onChange={(e) => setFilters((f) => ({ ...f, month: e.target.value }))}
                    className="w-full bg-white border-[1.5px] border-solid border-gray-200 px-3 py-3 rounded-xl text-[11px] font-semibold focus:border-[#233dff] focus:bg-[#f0f4ff] outline-none appearance-none cursor-pointer"
                  >
                    <option value="">{lang === 'es' ? 'Todos' : 'All Months'}</option>
                    <option value="01">{lang === 'es' ? 'Enero' : 'January'}</option>
                    <option value="02">{lang === 'es' ? 'Febrero' : 'February'}</option>
                    <option value="03">{lang === 'es' ? 'Marzo' : 'March'}</option>
                    <option value="04">{lang === 'es' ? 'Abril' : 'April'}</option>
                    <option value="05">{lang === 'es' ? 'Mayo' : 'May'}</option>
                    <option value="06">{lang === 'es' ? 'Junio' : 'June'}</option>
                    <option value="07">{lang === 'es' ? 'Julio' : 'July'}</option>
                    <option value="08">{lang === 'es' ? 'Agosto' : 'August'}</option>
                    <option value="09">{lang === 'es' ? 'Septiembre' : 'September'}</option>
                    <option value="10">{lang === 'es' ? 'Octubre' : 'October'}</option>
                    <option value="11">{lang === 'es' ? 'Noviembre' : 'November'}</option>
                    <option value="12">{lang === 'es' ? 'Diciembre' : 'December'}</option>
                  </select>
                  <select
                    value={filters.program}
                    onChange={(e) => setFilters((f) => ({ ...f, program: e.target.value }))}
                    className="w-full bg-white border-[1.5px] border-solid border-gray-200 px-3 py-3 rounded-xl text-[11px] font-semibold focus:border-[#233dff] focus:bg-[#f0f4ff] outline-none appearance-none cursor-pointer"
                  >
                    <option value="">{lang === 'es' ? 'Todos' : 'All Types'}</option>
                    <option value="Unstoppable Wellness Meetup">
                      {programLabel('Unstoppable Wellness Meetup')}
                    </option>
                    <option value="Unstoppable Workshop">{programLabel('Unstoppable Workshop')}</option>
                    <option value="Community Walk & Run">{programLabel('Community Walk & Run')}</option>
                    <option value="Community Fair">{programLabel('Community Fair')}</option>
                    <option value="Community Wellness">{programLabel('Community Wellness')}</option>
                    <option value="Partner Event">{programLabel('Partner Event')}</option>
                    <option value="Conference">{programLabel('Conference')}</option>
                    <option value="Meeting">{programLabel('Meeting')}</option>
                    <option value="Panel">{programLabel('Panel')}</option>
                    <option value="Training">{programLabel('Training')}</option>
                    <option value="Volunteer">{programLabel('Volunteer')}</option>
                  </select>
                </div>

                {/* Upcoming/Past Toggle */}
                <div className="flex gap-2">
                  <button
                    onClick={() => setFilters((f) => ({ ...f, showPast: false }))}
                    className={`flex-1 py-2.5 rounded-full text-[10px] font-semibold uppercase tracking-wide transition-all border border-solid flex items-center justify-center gap-2 ${
                      !filters.showPast
                        ? 'bg-[#233dff] text-white border-black shadow-md'
                        : 'bg-white text-gray-700 border-black hover:bg-gray-50'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${!filters.showPast ? 'bg-white' : 'bg-gray-300'}`}
                    />
                    {t.upcoming}
                  </button>
                  <button
                    onClick={() => setFilters((f) => ({ ...f, showPast: true }))}
                    className={`flex-1 py-2.5 rounded-full text-[10px] font-semibold uppercase tracking-wide transition-all border border-solid flex items-center justify-center gap-2 ${
                      filters.showPast
                        ? 'bg-[#233dff] text-white border-black shadow-md'
                        : 'bg-white text-gray-700 border-black hover:bg-gray-50'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${filters.showPast ? 'bg-white' : 'bg-gray-300'}`}
                    />
                    {t.past}
                  </button>
                </div>

              </div>
            </div>
          </div>

          <div className="p-4 px-6 border-b border-gray-200 flex justify-between items-center bg-white">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
              {(filters.month || filters.program || locationSearch)
                ? t.filtered_results
                : filters.showPast ? t.past : t.upcoming}
            </p>
            {(filters.month || filters.program || locationSearch) && (
              <button
                onClick={() => {
                  setFilters({ month: '', program: '', showPast: false, ceApproved: false });
                  setLocationSearch('');
                }}
                className="text-[10px] font-semibold text-[#233dff] uppercase tracking-wide hover:underline"
              >
                {t.clear_filters}
              </button>
            )}
          </div>

          <div className="px-4 sm:px-4 pt-3 pb-1 bg-white">
            <AdBannerComponent banners={adBanners} slot={0} label={t.sponsored} />
          </div>

          <div className="flex-1 overflow-y-auto no-scrollbar p-4 sm:p-4 space-y-3 bg-white">
            {eventsLoading && filteredEvents.length === 0 ? (
              <div className="space-y-3">
                {[1, 2, 3].map(i => (
                  <div key={i} className="p-4 rounded-xl border border-gray-200 animate-pulse">
                    <div className="h-3 bg-gray-200 rounded w-1/3 mb-3" />
                    <div className="h-4 bg-gray-200 rounded w-3/4 mb-2" />
                    <div className="h-3 bg-gray-200 rounded w-1/2" />
                  </div>
                ))}
              </div>
            ) : filteredEvents.length > 0 ? (
              filteredEvents.reduce<React.ReactNode[]>((acc, event, index) => {
                acc.push(
                <div
                  key={event.id}
                  ref={(el) => {
                    listRefs.current[event.id] = el;
                  }}
                  onClick={() => handleSelectEvent(event)}
                  className={`group relative p-4 rounded-xl border-[1.5px] border-solid border-gray-200 transition-all cursor-pointer ${
                    selectedEvent?.id === event.id
                      ? 'bg-[#f0f4ff] border-[#233dff] shadow-[0_4px_12px_rgba(35,61,255,0.15)]'
                      : 'bg-white hover:border-[#233dff] hover:shadow-[0_4px_12px_rgba(35,61,255,0.12)]'
                  }`}
                >
                  <div className="flex justify-between items-start mb-3">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{
                          backgroundColor: PROGRAM_COLORS[event.program] || PROGRAM_COLORS.default,
                        }}
                      />
                      <span
                        className="text-[10px] font-semibold uppercase tracking-wide"
                        style={{ color: PROGRAM_COLORS[event.program] || PROGRAM_COLORS.default }}
                      >
                        {dateRangeDisplay(event, lang)}
                      </span>
                    </div>
                    {event.isPromoted && (
                      <span className="bg-[#233dff] text-white border border-[#233dff] px-2 py-0.5 rounded-full text-[8px] font-semibold uppercase tracking-wider">
                        {lang === 'es' ? 'NUEVO' : 'JUST ADDED'}
                      </span>
                    )}
                    {event.isSponsored && (
                      <span className="bg-[#f0f4ff] text-[#233dff] border border-[#233dff]/30 px-2 py-0.5 rounded-full text-[8px] font-semibold uppercase tracking-wider">
                        {lang === 'es' ? 'PATROCINADO' : 'SPONSORED'}
                      </span>
                    )}
                    {seriesFor(seriesIndex, event).length > 0 && (
                      <span className="bg-gray-100 text-gray-700 border border-gray-200 px-2 py-0.5 rounded-full text-[8px] font-semibold uppercase tracking-wider">
                        {lang === 'es' ? 'SE REPITE' : 'REPEATS'}
                      </span>
                    )}
                    {event.saveTheDate && !event.isPromoted && !(event.time && event.time !== 'TBD' && event.address && event.address.length > 15) && (
                      <span className="bg-[#fff3cd] text-[#856404] border border-[#ffe69c] px-2 py-0.5 rounded-full text-[8px] font-semibold uppercase tracking-wider">
                        {lang === 'es' ? 'POR CONFIRMAR' : 'DETAILS TBD'}
                      </span>
                    )}
                    {event.ceApproved && (
                      <span className="bg-[#ecfdf5] text-[#065f46] border border-[#6ee7b7]/50 px-2 py-0.5 rounded-full text-[8px] font-semibold uppercase tracking-wider" title={event.ceBoards ? `Approved: ${event.ceBoards}` : 'CE/CEU Approved'}>
                        {event.ceHours ? `${event.ceHours} CEU` : 'CEU'}
                      </span>
                    )}
                  </div>

                  <h4
                    className={`text-[15px] font-semibold leading-snug mb-2 transition-colors ${
                      selectedEvent?.id === event.id ? 'text-[#233dff]' : 'text-[#1a1a1a]'
                    }`}
                  >
                    {translateEventTitle(event.title, lang, event)}
                  </h4>

                  <div className="space-y-2">
                    <div className="flex items-center gap-2.5 text-xs text-gray-500 font-semibold">
                      <svg
                        className="w-4 h-4 text-gray-400"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2.5}
                          d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
                        />
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2.5}
                          d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"
                        />
                      </svg>
                      {event.locationTBD
                        ? (event.city || (lang === 'es' ? 'Lugar por anunciar' : 'Location TBA'))
                        : event.city}
                    </div>
                    {(event.hostOrg || '').trim() && (
                      <div className="text-[11px] text-gray-400 font-medium truncate">
                        {lang === 'es' ? 'Organizado por ' : 'Hosted by '}
                        {(event.hostOrg as string).trim()}
                      </div>
                    )}
                  </div>
                </div>
                );
                // Inject an ad banner after every 6th event card (0-indexed: after index 5, 11, 17, ...)
                if ((index + 1) % 6 === 0 && index < filteredEvents.length - 1) {
                  acc.push(
                    <div key={`ad-${index}`} style={{ margin: '4px 0' }}>
                      <AdBannerComponent banners={adBanners} slot={(index + 1) / 6} label={t.sponsored} />
                    </div>
                  );
                }
                return acc;
              }, [])
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center p-16 opacity-30">
                <p className="text-base font-semibold text-gray-500 uppercase tracking-wide">
                  {t.no_events}
                </p>
              </div>
            )}
          </div>

          <footer className="p-6 bg-white border-t border-gray-200 text-center shrink-0">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
              &copy; {new Date().getFullYear()} {t.copyright}
              <span className="mx-2">|</span>
              {/* Back-navigation for anyone who landed on the standalone subdomain.
                  It lives in the footer, not a top bar, so the Webflow embed of
                  this tool does not end up showing a second set of site chrome. */}
              <a
                href={HMC_SITE_URL}
                target="_top"
                className="text-gray-400 hover:text-[#233dff] transition-colors"
              >
                HEALTHMATTERS.CLINIC
              </a>
              <span className="mx-2">|</span>
              <button
                onClick={() => setIsAdminOpen(true)}
                className="text-gray-400 hover:text-[#233dff] transition-colors"
              >
                ADMIN
              </button>
            </p>
          </footer>
        </aside>
      </main>

      <Suspense fallback={null}>
        {isRSVPOpen && selectedEvent && (
          <RSVPModal
            event={selectedEvent}
            lang={lang}
            setLang={setLang}
            onClose={() => setIsRSVPOpen(false)}
            referralCode={referralCode}
          />
        )}

        {isAdminOpen && (
          <AdminModal
            lang={lang}
            events={events}
            onClose={() => setIsAdminOpen(false)}
            onEventsUpdate={handleEventsUpdate}
          />
        )}

        {isPartnerOpen && (
          <PartnerModal
            lang={lang}
            onClose={() => setIsPartnerOpen(false)}
          />
        )}

        {checkinResult && (
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/50">
            <div className="bg-white rounded-2xl shadow-2xl p-8 max-w-sm w-full text-center">
              <img
                src="/hmc-logo.png"
                alt="Health Matters Clinic"
                className="w-14 h-14 rounded-xl mx-auto mb-4"
              />
              {checkinResult.state === 'pending' && (
                <>
                  <div className="text-lg font-bold text-gray-900 mb-4">Verifying check-in...</div>
                  <div className="w-8 h-8 border-4 border-[#233dff]/20 border-t-[#233dff] rounded-full animate-spin mx-auto" />
                </>
              )}
              {checkinResult.state === 'success' && (
                <>
                  <div className="text-3xl font-black text-green-600 mb-2">Checked In</div>
                  {checkinResult.name && <p className="text-gray-800 font-semibold text-lg">{checkinResult.name}</p>}
                  {checkinResult.eventTitle && <p className="text-gray-500 text-sm mt-1">{checkinResult.eventTitle}</p>}
                  <button onClick={() => setCheckinResult(null)} className="mt-6 bg-[#233dff] text-white font-bold px-8 py-3 rounded-full hover:bg-[#1a2fd0] transition-colors">Close</button>
                </>
              )}
              {checkinResult.state === 'already' && (
                <>
                  <div className="text-3xl font-black text-[#233dff] mb-2">Already Checked In</div>
                  {checkinResult.name && <p className="text-gray-800 font-semibold text-lg">{checkinResult.name}</p>}
                  {checkinResult.eventTitle && <p className="text-gray-500 text-sm mt-1">{checkinResult.eventTitle}</p>}
                  <button onClick={() => setCheckinResult(null)} className="mt-6 bg-[#233dff] text-white font-bold px-8 py-3 rounded-full hover:bg-[#1a2fd0] transition-colors">Close</button>
                </>
              )}
              {checkinResult.state === 'notyet' && (
                <>
                  <div className="text-3xl font-black text-[#233dff] mb-2">Not Yet!</div>
                  <p className="text-gray-600 text-sm mt-1">Check-in opens the day before your event. Your spot is confirmed, we will see you there.</p>
                  {checkinResult.eventTitle && <p className="text-gray-400 text-xs mt-2">{checkinResult.eventTitle}</p>}
                  <button onClick={() => setCheckinResult(null)} className="mt-6 bg-[#233dff] text-white font-bold px-8 py-3 rounded-full hover:bg-[#1a2fd0] transition-colors">Got it</button>
                </>
              )}
              {checkinResult.state === 'error' && (
                <>
                  <div className="text-xl font-bold text-gray-800 mb-2">Something's Off</div>
                  <p className="text-gray-500 text-sm">{checkinResult.message}</p>
                  <div className="flex gap-3 mt-6 justify-center">
                    <a href="https://www.healthmatters.clinic" className="bg-[#233dff] text-white font-bold px-6 py-3 rounded-full text-sm hover:bg-[#1a2fd0] transition-colors">Visit Website</a>
                    <button onClick={() => setCheckinResult(null)} className="border border-gray-300 text-gray-600 font-bold px-6 py-3 rounded-full text-sm hover:bg-gray-50 transition-colors">Close</button>
                  </div>
                </>
              )}
              <p className="text-xs text-gray-400 mt-6 uppercase tracking-wider">Health Matters Clinic</p>
            </div>
          </div>
        )}
      </Suspense>

    </div>
  );
};

export default App;
