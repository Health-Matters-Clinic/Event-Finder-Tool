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
    // Brand palette, laid out like the HMC letterhead: overlapping rings, a four-color rule and four dots.
    var rings = function (where) {
      var ring = function (r, w, color) {
        return '<circle cx="0" cy="200" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="' + w + '" style="mix-blend-mode:multiply"/>';
      };
      return '<svg class="arc ' + where + '" viewBox="0 0 220 200" aria-hidden="true" focusable="false">' +
        ring(150, 44, '#233DFF') + ring(160, 40, '#FF6F91').replace('cx="0"', 'cx="34"') +
        ring(92, 34, '#F9C74F') + ring(70, 34, '#FF6E40').replace('cx="0"', 'cx="26"') + '</svg>';
    };
    band.innerHTML =
      '<style>#hmc-ar-band{position:relative;overflow:hidden;isolation:isolate;background:#FFFFFF;color:#000;padding:clamp(72px,9vw,132px) 24px;text-align:center;font-family:Lato,system-ui,sans-serif}' +
      '#hmc-ar-band .rule{position:absolute;left:0;right:0;top:0;height:8px;background:linear-gradient(90deg,#233DFF 0 46%,#FF6F91 46% 62%,#F9C74F 62% 81%,#FF6E40 81% 100%)}' +
      '#hmc-ar-band .arc{position:absolute;z-index:-1;width:clamp(120px,24vw,340px);height:auto}' +
      '#hmc-ar-band .bl{left:0;bottom:0}#hmc-ar-band .tr{right:0;top:8px;transform:rotate(180deg)}' +
      '#hmc-ar-band p.k{margin:0 0 20px;font-size:14px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#233DFF}' +
      '#hmc-ar-band h2{margin:0 auto;max-width:13em;font-family:Archivo,Lato,system-ui,sans-serif;font-weight:900;font-size:clamp(40px,7.4vw,108px);line-height:.92;letter-spacing:-.02em;text-transform:uppercase;color:#000}' +
      '#hmc-ar-band h2 span{color:#233DFF}' +
      '#hmc-ar-band p.s{margin:28px auto 32px;max-width:34em;font-size:clamp(17px,1.6vw,22px);line-height:1.5}' +
      '#hmc-ar-band a{display:inline-block;background:#233DFF;color:#fff;border-radius:999px;padding:18px 34px;font-size:17px;font-weight:700;text-decoration:none;transition:transform .2s}' +
      '#hmc-ar-band a:hover{transform:translateY(-2px)}#hmc-ar-band a:focus-visible{outline:3px solid #000;outline-offset:3px}' +
      '#hmc-ar-band .dots{display:flex;gap:10px;justify-content:center;margin-top:36px}#hmc-ar-band .dots i{width:12px;height:12px;border-radius:50%}' +
      '@media (max-width:600px){#hmc-ar-band{padding-top:96px;padding-bottom:112px}}' +
      '@media (prefers-reduced-motion:reduce){#hmc-ar-band a{transition:none}}</style>' +
      '<div class="rule"></div>' + rings('tr') + rings('bl') +
      '<p class="k">2026 Annual Report</p>' +
      '<h2 id="hmc-ar-band-title">We showed up.<br><span>Los Angeles felt it.</span></h2>' +
      '<p class="s">See what this year built.</p>' +
      '<a href="' + REPORT + '">Read the report</a>' +
      '<div class="dots" aria-hidden="true"><i style="background:#233DFF"></i><i style="background:#FF6F91"></i><i style="background:#F9C74F"></i><i style="background:#FF6E40"></i></div>';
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
