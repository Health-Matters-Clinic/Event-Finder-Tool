/*
 * Annual report notice for www.healthmatters.clinic.
 * Adds an "Annual Report" link to the footer on every page.
 * Loaded by maintenance-banner.js, which the Webflow site already includes. Delete that loader line to remove it.
 */
(function () {
  'use strict';
  var REPORT = 'https://annualreport.healthmatters.clinic/2026/';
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

  function start() {
    try {
      [0, 800, 2500, 6000].forEach(function (ms) { setTimeout(function () { try { footerLink(); } catch (e) { /* ignore */ } }, ms); });
    } catch (e) { /* never break the page */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
