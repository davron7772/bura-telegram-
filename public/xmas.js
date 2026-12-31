// Yangi yil bezagi: qor, archa shoxli gulchambar va o'yinchoqlar, Qorbobo qalpoqlari,
// zalda Yangi yilgacha qolgan vaqt va salyut. Faqat 15-dekabrdan 15-yanvargacha ishlaydi.
(function () {
  'use strict';
  const now0 = new Date(), m0 = now0.getMonth(), d0 = now0.getDate();
  if (!((m0 === 11 && d0 >= 15) || (m0 === 0 && d0 <= 15))) return;

  const calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DPR = Math.min(2, window.devicePixelRatio || 1);
  const YEAR = m0 === 11 ? now0.getFullYear() + 1 : now0.getFullYear();
  const NY = new Date(YEAR, 0, 1, 0, 0, 0).getTime();          // telefon vaqti bo'yicha 1-yanvar 00:00
  document.documentElement.classList.add('xm-on');

  const lang = function () { return window.BuraI18n && window.BuraI18n.lang === 'ru' ? 'ru' : 'uz'; };
  const pad = function (n) { return (n < 10 ? '0' : '') + n; };
  function left() { return NY - Date.now(); }
  function cdText(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60);
  }

  // ---------- zal uchun banner (app.js hallHTML ichida chaqiriladi) ----------
  const TREE = '<svg class="xm-tree" viewBox="0 0 60 76" aria-hidden="true">' +
    '<path d="M30 6 L44 26 H37 L50 44 H41 L56 64 H4 L19 44 H10 L23 26 H16 Z" fill="#1f6b3b"/>' +
    '<path d="M30 6 L44 26 H37 L50 44 H41 L56 64 H30 Z" fill="#185a31"/>' +
    '<rect x="26" y="64" width="8" height="9" rx="1.5" fill="#6b3f22"/>' +
    '<path d="M18 40 Q30 47 43 38 M12 58 Q30 66 49 56" stroke="#f3c44f" stroke-width="1.4" fill="none" opacity=".9"/>' +
    '<circle class="b1" cx="24" cy="31" r="2.6" fill="#ff5d5d"/><circle class="b2" cx="37" cy="47" r="2.6" fill="#7fd6ff"/>' +
    '<circle class="b3" cx="20" cy="52" r="2.6" fill="#ffcf5a"/><circle class="b1" cx="41" cy="60" r="2.6" fill="#ff9de2"/>' +
    '<circle class="b2" cx="31" cy="38" r="2" fill="#fff"/>' +
    '<path class="xm-star" d="M30 0 L32 4.6 L37 5 L33.2 8.2 L34.4 13 L30 10.4 L25.6 13 L26.8 8.2 L23 5 L28 4.6 Z" fill="#ffd86b"/></svg>';

  function banner() {
    const ms = left(), ru = lang() === 'ru';
    let title, sub;
    if (ms > 0) {
      title = ru ? 'До Нового года' : 'Yangi yilgacha';
      sub = '<b class="xm-cd" data-xm-cd>' + cdText(ms) + '</b>';
    } else {
      title = YEAR + (ru ? ' — с Новым годом!' : ' — Yangi yil muborak!');
      sub = '<span class="xm-wish">' + (ru ? 'Пусть козыри всегда будут у вас!' : 'Yangi yilda koʻzirlar doim sizda boʻlsin!') + '</span>';
    }
    return '<button type="button" class="xm-banner" data-xm="fw" data-noi18n aria-label="' + title + '">' + TREE +
      '<span class="xm-txt"><small>' + title + '</small>' + sub + '</span>' +
      '<span class="xm-hint" aria-hidden="true">' + (ru ? 'нажмите — салют' : 'bosing — salyut') + ' ✨</span>' +
      '<i class="xm-sp s1"></i><i class="xm-sp s2"></i><i class="xm-sp s3"></i><i class="xm-sp s4"></i></button>';
  }
  window.XM = { banner: banner };

  // ---------- qor ----------
  const cv = document.createElement('canvas');
  cv.className = 'xm-snow';
  cv.setAttribute('aria-hidden', 'true');
  const ctx = cv.getContext('2d');
  let W = 0, H = 0, flakes = [], last = 0, run = true;

  function flake(top) {
    const isBig = Math.random() > 0.88;
    const z = 0.35 + Math.random() * 0.65;
    return {
      x: Math.random() * W, y: top ? Math.random() * H : -12,
      s: isBig ? 3.4 + z * 3.2 : 0.8 + z * 2,
      v: (isBig ? 14 : 18) + z * 28,
      a: isBig ? 0.42 + z * 0.25 : 0.35 + z * 0.5,
      ph: Math.random() * 6.28, sw: 6 + Math.random() * 14, f: 0.3 + Math.random() * 0.5,
      rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.6, big: isBig
    };
  }
  function crystal(c, x, y, p) {
    c.save(); c.translate(x, y); c.rotate(p.rot);
    c.strokeStyle = 'rgba(255,255,255,' + p.a + ')'; c.lineWidth = 0.9; c.lineCap = 'round';
    c.beginPath();
    for (let k = 0; k < 6; k++) {
      c.rotate(Math.PI / 3);
      c.moveTo(0, 0); c.lineTo(0, p.s);
      c.moveTo(0, p.s * 0.55); c.lineTo(p.s * 0.28, p.s * 0.78);
      c.moveTo(0, p.s * 0.55); c.lineTo(-p.s * 0.28, p.s * 0.78);
    }
    c.stroke(); c.restore();
  }

  // ---------- salyut ----------
  const fw = document.createElement('canvas');
  fw.className = 'xm-fw';
  fw.setAttribute('aria-hidden', 'true');
  const fx = fw.getContext('2d');
  const PAL = [['#ffd86b', '#fff2c4'], ['#ff5d5d', '#ffc2c2'], ['#7fd6ff', '#e6f7ff'], ['#9cf08a', '#e8ffe2'], ['#ff9de2', '#ffe3f6'], ['#c6a4ff', '#efe6ff']];
  let rockets = [], sparks = [], nextIdle = 0, fwActive = false;

  function launch(x) {
    if (calm || !W) return;
    const col = PAL[(Math.random() * PAL.length) | 0];
    const ty = H * (0.14 + Math.random() * 0.28);
    rockets.push({ x: x != null ? x : W * (0.15 + Math.random() * 0.7), y: H + 4, vx: (Math.random() - 0.5) * 30,
      vy: -Math.sqrt(2 * H * 1.3 * (H - ty)) * 1.04, ty: ty, col: col });
    fwActive = true;
    wake();
  }
  function burst(r) {
    const n = 46 + ((Math.random() * 26) | 0), ring = Math.random() > 0.6, sp = 70 + Math.random() * 70;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.2832 + Math.random() * 0.15, v = ring ? sp : sp * (0.35 + Math.random() * 0.75);
      sparks.push({ x: r.x, y: r.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, decay: 0.55 + Math.random() * 0.45,
        c: Math.random() > 0.25 ? r.col[0] : r.col[1], g: Math.random() > 0.7 });
    }
  }
  function drawFw(dt) {
    fx.globalCompositeOperation = 'destination-out';
    fx.fillStyle = 'rgba(0,0,0,' + Math.min(1, dt * 9) + ')';         // izlar asta so'nadi
    fx.fillRect(0, 0, W, H);
    fx.globalCompositeOperation = 'lighter';
    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i];
      const ox = r.x, oy = r.y;
      r.vy += H * 1.3 * dt; r.x += r.vx * dt; r.y += r.vy * dt;
      fx.strokeStyle = r.col[1]; fx.lineWidth = 2; fx.lineCap = 'round'; fx.beginPath(); fx.moveTo(ox, oy); fx.lineTo(r.x, r.y); fx.stroke();
      if (r.y <= r.ty || r.vy >= 0) { burst(r); rockets.splice(i, 1); }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i];
      p.vx *= 1 - 1.4 * dt; p.vy = p.vy * (1 - 1.4 * dt) + 60 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.life -= p.decay * dt;
      if (p.life <= 0) { sparks.splice(i, 1); continue; }
      const a = p.g ? p.life * (0.5 + 0.5 * Math.sin(p.life * 40)) : p.life;   // ba'zilari yaltiraydi
      fx.globalAlpha = Math.max(0, a);
      fx.fillStyle = p.c; fx.beginPath(); fx.arc(p.x, p.y, 1.5 + p.life, 0, 6.28); fx.fill();
    }
    fx.globalAlpha = 1;
    fx.globalCompositeOperation = 'source-over';
    fwActive = rockets.length > 0 || sparks.length > 0;
    if (!fwActive) fx.clearRect(0, 0, W, H);
  }

  // ---------- umumiy kadr ----------
  let ticking = false;
  function wake() { if (!ticking && run) { ticking = true; last = 0; requestAnimationFrame(frame); } }
  function frame(t) {
    if (!run) { ticking = false; return; }
    const dt = Math.min(0.05, last ? (t - last) / 1000 : 0.016);
    last = t;
    ctx.clearRect(0, 0, W, H);
    for (let i = 0; i < flakes.length; i++) {
      const p = flakes[i];
      p.ph += p.f * dt; p.y += p.v * dt * (calm ? 0.5 : 1); p.rot += p.vr * dt;
      const x = p.x + Math.sin(p.ph) * p.sw;
      if (p.y > H + 12) { flakes[i] = flake(false); continue; }
      if (p.big) { crystal(ctx, x, p.y, p); continue; }
      ctx.fillStyle = 'rgba(255,255,255,' + p.a + ')';
      ctx.beginPath(); ctx.arc(x, p.y, p.s, 0, 6.2832); ctx.fill();
    }
    if (fwActive) drawFw(dt);
    requestAnimationFrame(frame);
  }
  function size() {
    W = innerWidth; H = innerHeight;
    [cv, fw].forEach(function (c) { c.width = Math.round(W * DPR); c.height = Math.round(H * DPR); });
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); fx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const n = Math.round(Math.min(80, Math.max(30, (W * H) / 8000)) * (calm ? 0.4 : 1));
    while (flakes.length < n) flakes.push(flake(true));
    flakes.length = n;
  }

  // ---------- archa shoxli gulchambar ----------
  const COLORS = ['#ffcf5a', '#ff6b6b', '#7fd6ff', '#9cf08a', '#ff9de2'];
  const BAUBLES = [['#ffe08a', '#c98a12'], ['#ff7b7b', '#a3161f'], ['#d8e6ff', '#6f86b5'], ['#9ff0c4', '#17734a']];
  const gw = document.createElement('div');
  gw.className = 'xm-garland';
  gw.setAttribute('aria-hidden', 'true');
  function garland(game) {
    const w = innerWidth, span = w < 420 ? 74 : 96, n = Math.max(3, Math.round(w / span)), sp = w / n, sag = 8;
    let path = 'M-4 4', bulbs = '', balls = '', defs = '';
    for (let i = 0; i < n; i++) {
      const x0 = i * sp, x1 = x0 + sp;
      path += ' Q' + (x0 + sp / 2).toFixed(1) + ' ' + (4 + sag * 2) + ' ' + (i === n - 1 ? x1 + 4 : x1).toFixed(1) + ' 4';
      for (let j = 1; j <= 3; j++) {
        const u = j / 4, x = x0 + sp * u, y = 4 + sag * 2 * 2 * u * (1 - u) + 3;
        bulbs += '<i style="left:' + x.toFixed(1) + 'px;top:' + y.toFixed(1) + 'px;--c:' + COLORS[(i * 3 + j) % COLORS.length] +
          ';animation-delay:' + (-((i * 1.1 + j * 0.9) % 3.4)).toFixed(2) + 's"></i>';
      }
      if (i > 0 && !game) {                              // o'yinchoq (faqat zalda) — yoylar tutashgan joyda osilib turadi
        const b = BAUBLES[i % BAUBLES.length], len = 6 + (i % 3) * 4, r = game ? 5 : 6.5, id = 'xb' + i;
        defs += '<radialGradient id="' + id + '" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#fff"/><stop offset=".25" stop-color="' + b[0] + '"/><stop offset="1" stop-color="' + b[1] + '"/></radialGradient>';
        balls += '<g class="xm-bb" style="transform-origin:' + x0.toFixed(1) + 'px 6px;animation-delay:' + (-(i * 0.8 % 4)).toFixed(2) + 's">' +
          '<line x1="' + x0.toFixed(1) + '" y1="6" x2="' + x0.toFixed(1) + '" y2="' + (6 + len) + '" stroke="#d9c38a" stroke-width=".8"/>' +
          '<rect x="' + (x0 - 2).toFixed(1) + '" y="' + (5 + len) + '" width="4" height="3" rx="1" fill="#c9a54a"/>' +
          '<circle cx="' + x0.toFixed(1) + '" cy="' + (8 + len + r) + '" r="' + r + '" fill="url(#' + id + ')"/></g>';
      }
    }
    const H2 = game ? 30 : 46;
    gw.style.height = H2 + 'px';
    gw.innerHTML = '<svg width="' + w + '" height="' + H2 + '"><defs>' + defs + '</defs>' + balls +
      '<path d="' + path + '" fill="none" stroke="#123a20" stroke-width="9" stroke-linecap="round"/>' +
      '<path d="' + path + '" fill="none" stroke="#2c6e3c" stroke-width="8" stroke-dasharray="1.2 2.2" stroke-linecap="round"/>' +
      '<path d="' + path + '" fill="none" stroke="#5aa364" stroke-width="5" stroke-dasharray=".8 3.6" stroke-linecap="round" opacity=".8"/>' +
      '</svg>' + bulbs;
  }

  // ---------- yarim tungi sanoq va salyut ----------
  const bigEl = document.createElement('div');
  bigEl.className = 'xm-big';
  bigEl.setAttribute('aria-live', 'polite');
  let showUntil = 0, shown = '';
  function second() {
    const ms = left();
    const t = cdText(ms);
    document.querySelectorAll('[data-xm-cd]').forEach(function (el) { if (el.textContent !== t) el.textContent = t; });
    let txt = '';
    if (ms > 0 && ms <= 10000) txt = String(Math.ceil(ms / 1000));
    else if (ms <= 0 && ms > -12000) txt = String(YEAR);
    if (txt !== shown) {
      shown = txt;
      bigEl.innerHTML = txt ? '<b class="' + (txt.length > 2 ? 'yr' : '') + '">' + txt + '</b>' +
        (txt.length > 2 ? '<small>' + (lang() === 'ru' ? 'С Новым годом!' : 'Yangi yil muborak!') + '</small>' : '') : '';
      bigEl.classList.toggle('on', !!txt);
      if (txt.length > 2) {
        showUntil = Date.now() + 90000;                    // 00:00 dan 1,5 daqiqa salyut
        document.querySelectorAll('.xm-banner').forEach(function (b) { b.outerHTML = banner(); });
      }
    }
    const now = Date.now();
    if (now < showUntil) { launch(); if (Math.random() > 0.5) launch(); }
    else if (document.querySelector('.hall') && now > nextIdle) {   // zalda vaqti-vaqti bilan bitta salyut
      nextIdle = now + 12000 + Math.random() * 8000;
      launch();
    }
  }

  function start() {
    document.body.appendChild(fw);
    document.body.appendChild(cv);
    document.body.appendChild(gw);
    document.body.appendChild(bigEl);
    size();
    let mode = null, top = -1;
    function place() {
      const bar = document.querySelector('.bar'), game = !!bar;
      const t = bar ? Math.round(bar.getBoundingClientRect().bottom) - 5 : -2;
      if (game !== mode) { mode = game; garland(game); }
      if (t !== top) { top = t; gw.style.top = t + 'px'; }
    }
    place();
    setInterval(place, 400);
    nextIdle = Date.now() + 2500;
    setInterval(second, 1000);
    let rt = 0;
    addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { size(); mode = null; place(); }, 150); });
    document.addEventListener('visibilitychange', function () { run = !document.hidden; if (run) wake(); });
    document.addEventListener('click', function (e) {
      const b = e.target.closest && e.target.closest('[data-xm="fw"]');
      if (!b) return;
      const r = b.getBoundingClientRect();
      launch(r.left + r.width * 0.3); setTimeout(function () { launch(r.left + r.width * 0.7); }, 260); setTimeout(function () { launch(); }, 520);
      if (navigator.vibrate) try { navigator.vibrate(15); } catch (x) { /* */ }
    });
    wake();
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
