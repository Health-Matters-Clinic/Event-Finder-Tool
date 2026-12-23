/*
 * HMC maintenance banner, standalone fallback.
 *
 * HMC already has one notice that the portal, the Member Hub and the Webflow site read from
 * site_config/notice through /api/public/site-notice. That notice cannot show while the portal
 * itself is down, so this file draws the same strip without depending on the portal.
 *
 * - Tools with no notice of their own load this file as is and always show the strip.
 * - Pages that already render the shared notice add data-existing to the script tag. They ask the
 *   notice API first and only draw this strip when the API cannot be reached, so nobody sees two.
 * - It hides itself after END_AT and stays quiet inside embedded frames.
 *
 * To change the message or end time, edit this file only. To turn it off early, set ENABLED to false.
 */
(function () {
  'use strict';
  // The website already includes this file, so it also brings in the annual report link and popup.
  if (/^(www\.)?healthmatters\.clinic$/.test(location.hostname)) {
    var ar = document.createElement('script');
    ar.src = 'https://eventfinder.healthmatters.clinic/annual-report.js';
    ar.async = true;
    document.head.appendChild(ar);
  }
  var ENABLED = true;
  // Tuesday, December 29, 2026, 10:00 AM Pacific (PST, UTC-8).
  var END_AT = Date.parse('2026-12-29T18:00:00Z');
  var LABEL = 'Scheduled maintenance:';
  var MESSAGE = 'Some HMC services are unavailable from Tuesday, December 22, until Tuesday, December 29, at 10:00 AM Pacific.';
  var DETAIL = 'This includes the volunteer portal, some sign-ups and texting. If you need support now, call or text 988.';
  var NOTICE_API = 'https://volunteer.healthmatters.clinic/api/public/site-notice';
  var KEY = 'hmc-maintenance-dismissed-2026-12-23';
  var BLUE = '#233DFF';

  var script = document.currentScript;
  var defers = !!(script && script.hasAttribute('data-existing'));

  function el(tag, css, text) {
    var e = document.createElement(tag);
    if (css) e.style.cssText = css;
    if (text) e.textContent = text;
    return e;
  }

  function mount() {
    if (!document.body || document.getElementById('hmc-maintenance-banner')) return;
    var bar = el('div', [
      'position:relative', 'z-index:200', 'box-sizing:border-box', 'width:100%',
      'background:#F4F4F5', 'color:#000000', 'border-top:2px solid ' + BLUE, 'border-bottom:1px solid #E4E4E7',
      'padding:12px 52px 12px 16px', 'display:flex', 'flex-wrap:wrap', 'align-items:center',
      'justify-content:center', 'gap:6px 14px', 'text-align:center',
      'font:400 14px/1.4 Lato,system-ui,-apple-system,Segoe UI,Roboto,sans-serif'
    ].join(';'));
    bar.id = 'hmc-maintenance-banner';
    bar.setAttribute('role', 'status');
    bar.setAttribute('aria-live', 'polite');

    var head = el('span', 'display:inline-flex;align-items:center;gap:8px;color:#000000');
    head.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="' + BLUE +
      '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>';
    head.appendChild(el('span', 'font-size:12px;font-weight:900;text-transform:uppercase;letter-spacing:.03em', LABEL));
    bar.appendChild(head);

    var body = el('span', 'flex:0 1 auto;min-width:0');
    body.appendChild(el('span', 'display:block;font-size:14px', MESSAGE));
    body.appendChild(el('span', 'display:block;font-size:12px;color:#52525B;margin-top:2px', DETAIL));
    bar.appendChild(body);

    var close = el('button', [
      'position:absolute', 'right:10px', 'top:50%', 'transform:translateY(-50%)', 'width:32px',
      'height:32px', 'border:0', 'border-radius:16px', 'background:transparent', 'color:#3F3F46',
      'font:400 22px/1 system-ui,sans-serif', 'cursor:pointer'
    ].join(';'), String.fromCharCode(215));
    close.type = 'button';
    close.setAttribute('aria-label', 'Dismiss maintenance notice');
    close.addEventListener('click', function () {
      try { sessionStorage.setItem(KEY, '1'); } catch (e) { /* ignore */ }
      if (bar._hmcRestore) bar._hmcRestore();
      if (bar.parentNode) bar.parentNode.removeChild(bar);
    });
    bar.appendChild(close);
    document.body.insertBefore(bar, document.body.firstChild);
    keepHeadersBelow(bar);
  }

  // A header fixed to the top of the screen ignores the strip above it and ends up underneath it.
  // Find those headers and move them down by however much of the strip is still on screen, so the
  // logo and menu stay clickable, then put them back when the strip is dismissed.
  function keepHeadersBelow(bar) {
    var tracked = [];
    function scan() {
      var all = document.body.querySelectorAll('*');
      for (var i = 0; i < all.length && i < 4000; i++) {
        var e = all[i];
        if (bar.contains(e) || e._hmcShift) continue;
        var cs = window.getComputedStyle(e);
        if (cs.position !== 'fixed' || cs.top === 'auto' || parseFloat(cs.top) > 1) continue;
        var r = e.getBoundingClientRect();
        // Skip full-screen overlays and drawers. Only slim bars that sit across the top.
        if (r.width < window.innerWidth * 0.5 || r.height <= 0 || r.height > window.innerHeight * 0.4) continue;
        e._hmcShift = { top: e.style.getPropertyValue('top'), pri: e.style.getPropertyPriority('top') };
        tracked.push(e);
      }
    }
    function place() {
      if (!bar.parentNode) return;
      var gap = Math.max(0, Math.round(bar.getBoundingClientRect().bottom));
      for (var i = 0; i < tracked.length; i++) tracked[i].style.setProperty('top', gap + 'px', 'important');
    }
    function restore() {
      for (var i = 0; i < tracked.length; i++) {
        var o = tracked[i]._hmcShift;
        if (o && o.top) tracked[i].style.setProperty('top', o.top, o.pri); else tracked[i].style.removeProperty('top');
        tracked[i]._hmcShift = null;
      }
      tracked = [];
      window.removeEventListener('scroll', place);
      window.removeEventListener('resize', place);
    }
    // Pages draw their header after this runs, so look again as the page settles.
    [0, 600, 1800, 4000].forEach(function (ms) { setTimeout(function () { if (bar.parentNode) { scan(); place(); } }, ms); });
    window.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', place);
    bar._hmcRestore = restore;
  }

  function whenReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }

  try {
    if (!ENABLED || Date.now() >= END_AT) return;
    if (window.self !== window.top) return;
    try { if (sessionStorage.getItem(KEY) === '1') return; } catch (e) { /* storage blocked, show it */ }

    if (!defers) { whenReady(mount); return; }

    // The page draws the shared notice itself when the API answers. Only step in when it does not.
    var done = false;
    function fallback() { if (!done) { done = true; whenReady(mount); } }
    var timer = setTimeout(fallback, 4000);
    fetch(NOTICE_API, { credentials: 'omit', cache: 'no-store' }).then(function (r) {
      clearTimeout(timer);
      if (r && r.ok) { done = true; return; }
      fallback();
    }, function () { clearTimeout(timer); fallback(); });
  } catch (e) { /* a banner must never break a page */ }
})();
