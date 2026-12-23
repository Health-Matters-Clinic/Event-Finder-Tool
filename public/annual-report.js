/*
 * Annual report notice for www.healthmatters.clinic.
 * Adds an "Annual Report" link to the footer on every page, and shows a one-time popup on the home page.
 * Loaded by maintenance-banner.js, which the Webflow site already includes. Delete that loader line to remove it.
 */
(function () {
  'use strict';
  var REPORT = 'https://annualreport.healthmatters.clinic/2026/';
  var KEY = 'hmc-annual-report-2026-seen';
  var BLUE = '#233DFF';
  if (!/^(www\.)?healthmatters\.clinic$/.test(location.hostname) || window.self !== window.top) return;

  // The visible footer is drawn by the site's global script, after "Our Impact" in the About column.
  // It can arrive late, so the start function tries a few times.
  function footerLink() {
    var impact = document.querySelector('.hmc-footer .hmc-footer-links a[href$="/impact"]');
    if (!impact || document.querySelector('.hmc-footer a[href="' + REPORT + '"]')) return;
    var li = document.createElement('li');
    var a = impact.cloneNode(false);
    a.href = REPORT;
    a.textContent = 'Annual Report';
    li.appendChild(a);
    var item = impact.parentNode;
    item.parentNode.insertBefore(li, item.nextSibling);
  }

  function el(tag, css, text) {
    var e = document.createElement(tag);
    e.style.cssText = css;
    if (text) e.textContent = text;
    return e;
  }

  function popup() {
    try { if (localStorage.getItem(KEY)) return; } catch (e) { /* storage blocked, show it */ }
    var last = document.activeElement;
    var shade = el('div', 'position:fixed;inset:0;z-index:2147483000;background:rgba(10,10,10,.55);display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box');
    var card = el('div', 'position:relative;box-sizing:border-box;width:100%;max-width:420px;background:#fff;color:#0A0A0A;border-radius:28px;padding:40px 28px 28px;text-align:center;font-family:Lato,system-ui,-apple-system,sans-serif;box-shadow:0 24px 60px rgba(0,0,0,.25)');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'hmc-ar-title');
    var title = el('h2', 'margin:0 0 12px;font:900 32px/1 Archivo,Lato,system-ui,sans-serif;text-transform:uppercase;letter-spacing:-.02em;color:#0A0A0A', 'Our annual report is ready');
    title.id = 'hmc-ar-title';
    var body = el('p', 'margin:0 0 24px;font-size:17px;line-height:1.5;color:#3F3F46', 'See the year our community built together.');
    var go = el('a', 'display:block;box-sizing:border-box;background:' + BLUE + ';color:#fff;border-radius:999px;padding:15px 24px;font-size:16px;font-weight:700;text-decoration:none', 'Read the report');
    go.href = REPORT;
    var later = el('button', 'margin-top:8px;background:none;border:0;padding:10px 16px;font:400 15px Lato,system-ui,sans-serif;color:#52525B;cursor:pointer;text-decoration:underline', 'Not now');
    later.type = 'button';
    var x = el('button', 'position:absolute;top:12px;right:12px;width:36px;height:36px;border:0;border-radius:18px;background:#F4F4F5;font:400 22px/1 system-ui,sans-serif;color:#0A0A0A;cursor:pointer', String.fromCharCode(215));
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');

    function seen() { try { localStorage.setItem(KEY, '1'); } catch (e) { /* ignore */ } }
    function close() {
      seen();
      document.removeEventListener('keydown', keys, true);
      if (shade.parentNode) shade.parentNode.removeChild(shade);
      if (last && last.focus) last.focus();
    }
    function keys(e) {
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab') return;
      var f = [x, go, later];
      var i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
    }
    x.addEventListener('click', close);
    later.addEventListener('click', close);
    go.addEventListener('click', seen);
    shade.addEventListener('click', function (e) { if (e.target === shade) close(); });
    document.addEventListener('keydown', keys, true);
    card.appendChild(x); card.appendChild(title); card.appendChild(body); card.appendChild(go); card.appendChild(later);
    shade.appendChild(card);
    document.body.appendChild(shade);
    go.focus();
  }

  function start() {
    try {
      [0, 800, 2500, 6000].forEach(function (ms) { setTimeout(function () { try { footerLink(); } catch (e) { /* ignore */ } }, ms); });
      if (location.pathname === '/') setTimeout(popup, 1500);
    } catch (e) { /* never break the page */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
