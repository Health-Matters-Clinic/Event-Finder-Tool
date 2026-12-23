/*
 * Annual report notice for www.healthmatters.clinic.
 * Adds an "Annual Report" link to the footer on every page and a statement above the home page signup.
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

  // A bright statement above the "Stay connected" signup on the home page.
  function statement() {
    if (location.pathname !== '/' || document.getElementById('hmc-ar-band')) return;
    var head = Array.prototype.filter.call(document.querySelectorAll('h1,h2,h3'), function (h) {
      return /stay connected to/i.test(h.textContent);
    })[0];
    if (!head) return;
    // Climb to the block that spans the page, which is the signup section.
    var section = head;
    while (section.parentElement && section.parentElement !== document.body &&
           !/^(SECTION)$/.test(section.tagName) && section.parentElement.offsetHeight < section.offsetHeight + 400) {
      section = section.parentElement;
    }
    var band = document.createElement('section');
    band.id = 'hmc-ar-band';
    band.setAttribute('aria-labelledby', 'hmc-ar-band-title');
    band.innerHTML =
      '<style>#hmc-ar-band{background:#F9C74F;color:#0A0A0A;padding:clamp(56px,9vw,128px) 24px;text-align:center;font-family:Lato,system-ui,sans-serif}' +
      '#hmc-ar-band p.k{margin:0 0 20px;font-size:14px;font-weight:700;letter-spacing:.14em;text-transform:uppercase}' +
      '#hmc-ar-band h2{margin:0 auto;max-width:13em;font-family:Archivo,Lato,system-ui,sans-serif;font-weight:900;font-size:clamp(40px,7.4vw,108px);line-height:.92;letter-spacing:-.02em;text-transform:uppercase;color:#0A0A0A}' +
      '#hmc-ar-band p.s{margin:28px auto 36px;max-width:34em;font-size:clamp(17px,1.6vw,22px);line-height:1.5}' +
      '#hmc-ar-band a{display:inline-block;background:#0A0A0A;color:#fff;border-radius:999px;padding:18px 34px;font-size:17px;font-weight:700;text-decoration:none;transition:transform .2s}' +
      '#hmc-ar-band a:hover{transform:translateY(-2px)}#hmc-ar-band a:focus-visible{outline:3px solid #233DFF;outline-offset:3px}' +
      '@media (prefers-reduced-motion:reduce){#hmc-ar-band a{transition:none}}</style>' +
      '<p class="k">2026 Annual Report</p>' +
      '<h2 id="hmc-ar-band-title">We showed up.<br>Los Angeles felt it.</h2>' +
      '<p class="s">See what this year built.</p>' +
      '<a href="' + REPORT + '">Read the report</a>';
    section.parentNode.insertBefore(band, section);
  }

  function start() {
    [800, 2500, 6000].forEach(function (ms) { setTimeout(function () { try { statement(); } catch (e) { /* ignore */ } }, ms); });
    try {
      [0, 800, 2500, 6000].forEach(function (ms) { setTimeout(function () { try { footerLink(); } catch (e) { /* ignore */ } }, ms); });
    } catch (e) { /* never break the page */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
