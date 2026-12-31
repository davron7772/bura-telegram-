// Yangi yil bezagi: yengil qor va tepada mayda chiroqli gulchambar.
// Faqat 15-dekabrdan 15-yanvargacha koʻrinadi, boshqa paytda hech narsa qilmaydi.
(function () {
  'use strict';
  const d = new Date(), m = d.getMonth(), day = d.getDate();
  if (!((m === 11 && day >= 15) || (m === 0 && day <= 15))) return;

  const calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DPR = Math.min(2, window.devicePixelRatio || 1);

  // ---------- qor ----------
  const cv = document.createElement('canvas');
  cv.className = 'xm-snow';
  cv.setAttribute('aria-hidden', 'true');
  const ctx = cv.getContext('2d');
  let W = 0, H = 0, flakes = [], last = 0, run = true;

  function flake(top) {
    const r = Math.random();
    const big = r > 0.9;                       // har oʻninchisi — kristall shaklli
    const z = 0.35 + Math.random() * 0.65;     // chuqurlik: uzoqdagilari kichik va sekin
    return {
      x: Math.random() * W,
      y: top ? Math.random() * H : -12,
      s: big ? 3.2 + z * 3 : 0.8 + z * 1.9,
      v: (big ? 14 : 18) + z * 26,              // px/s
      a: big ? 0.38 + z * 0.25 : 0.35 + z * 0.5,
      ph: Math.random() * 6.28, sw: 6 + Math.random() * 14, f: 0.3 + Math.random() * 0.5,
      rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.6, big: big
    };
  }
  function size() {
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const n = Math.round(Math.min(70, Math.max(26, (W * H) / 9000)) * (calm ? 0.4 : 1));
    while (flakes.length < n) flakes.push(flake(true));
    flakes.length = n;
  }
  function crystal(p) {
    ctx.save();
    ctx.translate(p.x, p.y); ctx.rotate(p.rot);
    ctx.strokeStyle = 'rgba(255,255,255,' + p.a + ')';
    ctx.lineWidth = 0.9; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      ctx.rotate(Math.PI / 3);
      ctx.moveTo(0, 0); ctx.lineTo(0, p.s);
      ctx.moveTo(0, p.s * 0.55); ctx.lineTo(p.s * 0.28, p.s * 0.78);
      ctx.moveTo(0, p.s * 0.55); ctx.lineTo(-p.s * 0.28, p.s * 0.78);
    }
    ctx.stroke();
    ctx.restore();
  }
  function frame(t) {
    if (!run) return;
    const dt = Math.min(0.05, last ? (t - last) / 1000 : 0.016);
    last = t;
    ctx.clearRect(0, 0, W, H);
    for (let i = 0; i < flakes.length; i++) {
      const p = flakes[i];
      p.ph += p.f * dt;
      p.y += p.v * dt * (calm ? 0.5 : 1);
      p.rot += p.vr * dt;
      const x = p.x + Math.sin(p.ph) * p.sw;
      if (p.y > H + 12) { flakes[i] = flake(false); continue; }
      if (p.big) { const o = p.x; p.x = x; crystal(p); p.x = o; continue; }
      ctx.fillStyle = 'rgba(255,255,255,' + p.a + ')';
      ctx.beginPath(); ctx.arc(x, p.y, p.s, 0, 6.2832); ctx.fill();
    }
    requestAnimationFrame(frame);
  }

  // ---------- gulchambar ----------
  const COLORS = ['#ffcf5a', '#ff6b6b', '#7fd6ff', '#9cf08a', '#ffcf5a', '#ff9de2'];
  const gw = document.createElement('div');
  gw.className = 'xm-garland';
  gw.setAttribute('aria-hidden', 'true');
  function garland() {
    const w = innerWidth, span = w < 420 ? 64 : 84, n = Math.max(3, Math.round(w / span)), sp = w / n, sag = 9;
    let path = 'M0 2', bulbs = '';
    for (let i = 0; i < n; i++) {
      const x0 = i * sp, x1 = x0 + sp;
      path += ' Q' + (x0 + sp / 2).toFixed(1) + ' ' + (2 + sag * 2) + ' ' + x1.toFixed(1) + ' 2';
      for (let j = 1; j <= 2; j++) {          // har bir yoyda 2 ta chiroq
        const u = j / 3, x = x0 + sp * u, y = 2 + sag * 2 * 2 * u * (1 - u);
        const c = COLORS[(i * 2 + j) % COLORS.length];
        bulbs += '<i style="left:' + x.toFixed(1) + 'px;top:' + y.toFixed(1) + 'px;--c:' + c + ';animation-delay:' + (-(i * 0.7 + j * 1.3) % 3.2).toFixed(2) + 's"></i>';
      }
    }
    gw.innerHTML = '<svg width="' + w + '" height="24"><path d="' + path + '" fill="none" stroke="rgba(150,165,140,.5)" stroke-width="1.2"/></svg>' + bulbs;
  }

  function start() {
    document.body.appendChild(cv);
    document.body.appendChild(gw);
    size(); garland();
    let rt = 0;
    addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { size(); garland(); }, 150); });
    document.addEventListener('visibilitychange', function () {
      run = !document.hidden; last = 0;
      if (run) requestAnimationFrame(frame);
    });
    requestAnimationFrame(frame);
    // Oʻyin stolida gulchambar sarlavha tagidan osilib turadi (tugmalar ustiga tushmasin)
    let top = -1;
    setInterval(function () {
      const bar = document.querySelector('.bar');
      const t = bar ? Math.round(bar.getBoundingClientRect().bottom) - 3 : 0;
      if (t !== top) { top = t; gw.style.top = t + 'px'; }
    }, 400);
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
