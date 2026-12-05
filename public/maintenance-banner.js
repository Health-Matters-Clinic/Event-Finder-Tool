/*
 * HMC maintenance banner. One file, loaded by every HMC tool and by the Webflow site.
 *
 * To change the message or the end time, edit this file only. Every site picks it up.
 * To turn it off early, set ENABLED to false. After END_AT passes it hides itself.
 * Sites embedded inside another HMC page (iframes) stay quiet so the banner shows once.
 */
(function () {
  'use strict';
  var ENABLED = true;
  // Monday, December 7, 2026, 10:00 AM Pacific (PST, UTC-8).
  var END_AT = Date.parse('2026-12-07T18:00:00Z');
  var MESSAGE = 'We are under maintenance until Monday, December 7, at 10:00 AM Pacific. Some tools and features may not be working. Thank you for your patience.';
  var KEY = 'hmc-maintenance-dismissed-2026-12-05';

  try {
    if (!ENABLED || Date.now() >= END_AT) return;
    if (window.self !== window.top) return;
    if (document.getElementById('hmc-maintenance-banner')) return;
    try { if (sessionStorage.getItem(KEY) === '1') return; } catch (e) { /* storage blocked, show it */ }

    function mount() {
      if (!document.body || document.getElementById('hmc-maintenance-banner')) return;
      var bar = document.createElement('div');
      bar.id = 'hmc-maintenance-banner';
      bar.setAttribute('role', 'status');
      bar.style.cssText = [
        'position:relative', 'z-index:2147483000', 'box-sizing:border-box', 'width:100%',
        'background:#233DFF', 'color:#FFFFFF', 'display:flex', 'align-items:center',
        'justify-content:center', 'gap:12px', 'padding:10px 48px 10px 16px',
        'font:700 14px/1.45 Lato,system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
        'text-align:center'
      ].join(';');

      var text = document.createElement('span');
      text.textContent = MESSAGE;
      bar.appendChild(text);

      var close = document.createElement('button');
      close.type = 'button';
      close.setAttribute('aria-label', 'Dismiss maintenance notice');
      close.textContent = String.fromCharCode(215);
      close.style.cssText = [
        'position:absolute', 'right:8px', 'top:50%', 'transform:translateY(-50%)',
        'width:32px', 'height:32px', 'border:0', 'border-radius:16px', 'background:transparent',
        'color:#FFFFFF', 'font:400 22px/1 system-ui,sans-serif', 'cursor:pointer'
      ].join(';');
      close.addEventListener('click', function () {
        try { sessionStorage.setItem(KEY, '1'); } catch (e) { /* ignore */ }
        if (bar.parentNode) bar.parentNode.removeChild(bar);
      });
      bar.appendChild(close);

      document.body.insertBefore(bar, document.body.firstChild);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
    else mount();
  } catch (e) { /* a banner must never break a page */ }
})();
