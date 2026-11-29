'use strict';
const { Referral } = require('./referral');
/* WebSocket ulanishlari, stollar va ovozli chat signallari. */
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Room } = require('./room');
const THROW_GAP_MS = 2000;
const { validateInitData } = require('./auth');
const { displayName, safePhoto } = require('./util');
const { hasTurn } = require('./ice');

const ANNOUNCE_GAP_MS = 10 * 60 * 1000; // bir odam haqida 10 daqiqada bir marta xabar
const INVITE_GAP_MS = 20 * 1000;          // bir odamni qayta chaqirish oraligʻi
const INVITE_TTL_MS = 60 * 1000;          // taklif 1 daqiqa amal qiladi
const MAX_ROOMS = 5000;
const IDLE_MS = 2 * 60 * 60 * 1000; // 2 soat hech kim boʻlmasa stol oʻchadi
const VOICE_MAX = 6;                // bitta stolda ovozli chatda bir vaqtda (har kim har kim bilan ulanadi)
const MAX_SDP = 20000;
const HALL_MAX = 20;                // guruh zalida koʻpi bilan shuncha stol
const PUBLIC_MAX = 60;              // umumiy zalda (guruhsiz stollar)
const PUBLIC_ID = 'public';         // botni shaxsiy chatdan ochganlar uchun umumiy zal
const HALL_HIDE_EMPTY_MS = 10 * 60 * 1000; // hech kim qolmagan eski stol zalda koʻrsatilmaydi
const CREATE_COOLDOWN_MS = 15000;   // bir kishi zaldan tez-tez stol ochmasin
// Server orqali ovoz (toʻgʻridan-toʻgʻri WebRTC ulanmagan juftliklar uchun)
const FWD_TAG = 0xA1;               // kadrning birinchi bayti
const FWD_MIN = 8;
const FWD_MAX = 900;                // 40 ms 16 kHz ADPCM ≈ 327 bayt
const FWD_BACKLOG = 128 * 1024;     // qabul qiluvchi sekin boʻlsa — kadr tashlab yuboriladi (ovoz kechikmasin)
const VID_RE = /^[0-9a-f]{10}$/;
const LINK_NAME = { ok: 'toʻgʻridan', fwd: 'server orqali', wait: 'ulanmoqda', fail: 'ulanib boʻlmadi' };

function cryptoRng() { return crypto.randomInt(0, 4294967296) / 4294967296; }

// WebRTC signal xabarini tekshirish: faqat kerakli maydonlar uzatiladi
function cleanSignal(d) {
  if (!d || typeof d !== 'object') return null;
  if (typeof d.sid !== 'string' || !/^[A-Za-z0-9]{1,24}$/.test(d.sid)) return null;
  if (d.type === 'offer' || d.type === 'answer') {
    if (typeof d.sdp !== 'string' || d.sdp.length > MAX_SDP || !/^v=0\r?\n/.test(d.sdp)) return null;
    return { type: d.type, sid: d.sid, sdp: d.sdp };
  }
  if (d.type === 'cand') {
    if (!Array.isArray(d.c) || d.c.length > 40) return null;
    const c = [];
    for (const x of d.c) {
      if (!x || typeof x.candidate !== 'string' || x.candidate.length > 1024) continue;
      const o = { candidate: x.candidate };
      if (typeof x.sdpMid === 'string' && x.sdpMid.length <= 64) o.sdpMid = x.sdpMid;
      if (Number.isInteger(x.sdpMLineIndex) && x.sdpMLineIndex >= 0 && x.sdpMLineIndex < 16) o.sdpMLineIndex = x.sdpMLineIndex;
      if (typeof x.usernameFragment === 'string' && x.usernameFragment.length <= 256) o.usernameFragment = x.usernameFragment;
      if (o.sdpMid == null && o.sdpMLineIndex == null) continue;
      c.push(o);
    }
    return c.length ? { type: 'cand', sid: d.sid, c: c } : null;
  }
  return null;
}

const VOICE_MSG = { rtc: 1, voice_join: 1, voice_leave: 1, voice_set: 1, voice_fwd: 1, voice_stat: 1 };

class Hub {
  constructor(cfg) {
    this.cfg = cfg;
    this.rooms = new Map();
    this.stats = cfg.stats || null; // oʻyinchilar samaradorligi va tashriflar
    this.referral = cfg.referral || null; // doʻst/guruh taklif dasturi
    this.clients = new Set();
    this.invites = new Map(); // id -> { from, to, room, seat, at }
    this.invSent = new Map(); // kim>kimga -> vaqt (spam boʻlmasin)       // ulangan mijozlar (ilovada oʻtirgan vaqtni hisoblash uchun)
    this.conns = new Map(); // roomId -> Set(conn)
    this.onRoomChange = cfg.onRoomChange || function () {};
    this.onRoomRemoved = cfg.onRoomRemoved || function () {};
    this.inviteLink = cfg.inviteLink || function (id) { return '/?room=' + id; };
    this.iceServers = Array.isArray(cfg.iceServers) ? cfg.iceServers : [];
    this.turn = cfg.turn || null;          // TURN kalitlari API orqali (Cloudflare / Metered)
    this.voiceRelay = !!cfg.voiceRelay;    // faqat TURN orqali (TURN boʻlsa)
    this.voiceFwd = cfg.voiceFwd !== false; // ulanmagan juftliklar ovozini server uzatadi
    this.voiceSeq = 0;
    // Guruh zallari: kalit guruh raqamidan imzo bilan yasaladi — server qayta ishga tushsa ham havola ishlaydi
    this.groups = new Map(); // key -> { key, chatId, title, rooms:Set, subs:Set, sig, timer }
    this.hallSecret = crypto.createHash('sha256').update('bura-hall:' + (cfg.botToken || 'dev')).digest();
    this.onHallChange = cfg.onHallChange || function () {};
    this.onTableCreated = cfg.onTableCreated || function () {};
  }

  newId() {
    let id;
    do { id = crypto.randomBytes(4).toString('hex'); } while (this.rooms.has(id));
    return id;
  }

  createRoom(opts) {
    opts = opts || {};
    if (this.rooms.size >= MAX_ROOMS) this.gc(true);
    const id = this.newId();
    const self = this;
    // Har bir stol qaysidir zalda: guruh zali yoki umumiy zal
    const g = opts.group ? this.ensureGroup(opts.chatId, opts.title) : opts.solo ? null : this.publicHall();
    const room = new Room({
      id: id,
      stats: this.stats,
      chatId: opts.chatId || null,
      title: opts.title || '',
      groupKey: g ? g.key : null,
      no: g ? this.freeTableNo(g) : 0,
      size: opts.size === 2 ? 2 : 4,
      turnSeconds: this.cfg.turnSeconds,
      requireReady: this.cfg.requireReady !== false, // hamma «Tayyorman» bosgach boshlanadi
      readyMs: this.cfg.readyMs,
      rng: cryptoRng,
      onChange: function (r) { self.broadcast(r); },
      onRoundEnd: function (r) { self.logRound(r); self.onRoomChange(r, 'roundEnd'); },
      onEmpty: function (r, why) { self.closeRoom(r, why); }
    });
    this.rooms.set(id, room);
    this.conns.set(id, new Set());
    if (g) { g.rooms.add(id); this.hallChanged(g); }
    return room;
  }

  // Stolda faol oʻyinchi qolmadi — stol yopiladi; kuzatuvchilar zalga (yoki bosh sahifaga) qaytadi
  closeRoom(room, why) {
    if (!this.rooms.has(room.id)) return;
    const g = room.groupKey ? this.groups.get(room.groupKey) : null;
    const conns = Array.from(this.conns.get(room.id) || []);
    console.log('[stol] ' + room.id + ' yopildi: ' + (why === 'away' ? 'oʻyinchilar uzoq vaqt oflayn' : 'oʻyinchilar qolmadi'));
    this.removeRoom(room);
    for (const c of conns) {
      c.voice = null; c.fwd = null; c.room = null;
      this.send(c, { t: 'closed', why: why || 'empty' });
      if (g && this.groups.has(g.key)) this.enterHall(c, g);
      else this.send(c, { t: 'home', missing: false });
    }
  }

  removeRoom(room) {
    room.destroy();
    this.rooms.delete(room.id);
    this.conns.delete(room.id);
    const g = room.groupKey ? this.groups.get(room.groupKey) : null;
    if (g) { g.rooms.delete(room.id); this.hallChanged(g); }
    this.onRoomRemoved(room);
  }

  gc(force) {
    const rooms = Array.from(this.rooms.values());
    for (const r of rooms) if (r.isIdle(IDLE_MS)) this.removeRoom(r);
    if (force && this.rooms.size >= MAX_ROOMS) {
      rooms.filter((r) => r.onlineCount() === 0)
        .sort((a, b) => a.lastActive - b.lastActive)
        .slice(0, Math.ceil(MAX_ROOMS / 10))
        .forEach((r) => this.removeRoom(r));
    }
  }

  broadcast(room) {
    const set = this.conns.get(room.id);
    if (set) {
      const invite = this.inviteLink(room.id);
      const roster = this.voiceRoster(room);
      for (const c of set) {
        this.send(c, { t: 'state', room: room.snapshot(c.user.id), invite: invite, voice: this.voiceView(roster, c) });
      }
    }
    if (room.groupKey) this.hallChanged(this.groups.get(room.groupKey));
    this.onRoomChange(room, 'change');
  }

  // Sovgʻa yoki hazil yuborish (stoldagi oʻyinchiga yoki hammaga)
  throwItem(c, m) {
    const now = Date.now();
    if (c.lastThrow && now - c.lastThrow < THROW_GAP_MS) return this.send(c, { t: 'error', msg: 'Biroz kuting — juda tez yuboryapsiz' });
    const res = c.room.throwItem(c.user.id, m.to, String(m.item || ''));
    if (res.error) return this.send(c, { t: 'error', msg: res.error });
    c.lastThrow = now;
    const ev = { t: 'throw', from: res.from, to: res.to, targets: res.targets, item: res.item, kind: res.kind, name: res.name };
    for (const o of this.conns.get(c.room.id) || []) this.send(o, ev);
  }

  send(c, obj) {
    if (c.ws.readyState === 1) {
      try { c.ws.send(JSON.stringify(obj)); } catch (_) { /* yopilgan */ }
    }
  }

  attach(server) {
    const wss = new WebSocketServer({ server: server, path: '/ws', maxPayload: 48 * 1024 });
    this.wss = wss;
    wss.on('connection', (ws) => this.onConnection(ws));
    this.intervals = [
      setInterval(() => {
        for (const ws of wss.clients) {
          if (ws.isAlive === false) { ws.terminate(); continue; }
          ws.isAlive = false;
          try { ws.ping(); } catch (_) { /* */ }
        }
      }, 25000),
      setInterval(() => { for (const r of this.rooms.values()) r.sweep(); }, 5000),
      setInterval(() => this.gc(false), 60000),
      setInterval(() => this.tickTime(), 60000)
    ];
    return wss;
  }

  // Ilovada oʻtkazilgan vaqt: har daqiqada va uzilganda qoʻshib boriladi
  tickTime(only) {
    if (!this.stats) return;
    const now = Date.now();
    const list = only ? [only] : this.clients;
    for (const c of list) {
      if (!c.user || !c.tick) continue;
      this.stats.online(c.user, now - c.tick, !!(c.room && c.room.seatOf(c.user.id) >= 0));
      c.tick = now;
    }
  }

  close() {
    for (const i of this.intervals || []) clearInterval(i);
    for (const r of this.rooms.values()) r.destroy();
    for (const g of this.groups.values()) clearTimeout(g.timer);
    if (this.wss) this.wss.close();
  }

  onConnection(ws) {
    const now = Date.now();
    const c = {
      ws: ws, user: null, room: null,
      vid: crypto.randomBytes(5).toString('hex'), // ovozli chatdagi ichki raqam (har ulanishga yangi)
      voice: null,
      fwd: null, // server orqali ovoz yuboriladigan qatnashchilar (vid)
      raw: 120, rawLast: now, tokens: 30, last: now, rtc: 120, rtcLast: now, aud: 40, audLast: now
    };
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (raw, isBinary) => {
      if (isBinary) return this.onAudio(c, raw);
      if (!this.allowRaw(c)) return;
      let m;
      try { m = JSON.parse(raw); } catch (_) { return; }
      if (!m || typeof m !== 'object') return;
      if (!(m.t === 'rtc' ? this.allowRtc(c) : this.allow(c))) return;
      try { this.onMessage(c, m); } catch (e) { console.error('[ws] xato:', e); }
    });
    this.clients.add(c);
    ws.on('close', () => { this.tickTime(c); this.clients.delete(c); this.detach(c); this.leaveHall(c); });
    ws.on('error', () => {});
  }

  // Cheklovlar (token chelak): umumiy — soniyasiga ~10 ta, signal xabarlari — ~30 ta
  bucket(c, key, lastKey, cap, perMs) {
    const now = Date.now();
    c[key] = Math.min(cap, c[key] + (now - c[lastKey]) * perMs);
    c[lastKey] = now;
    if (c[key] < 1) return false;
    c[key] -= 1;
    return true;
  }
  allowRaw(c) { return this.bucket(c, 'raw', 'rawLast', 120, 0.05); }
  allow(c) { return this.bucket(c, 'tokens', 'last', 30, 0.01); }
  allowRtc(c) { return this.bucket(c, 'rtc', 'rtcLast', 120, 0.03); }
  allowAudio(c) { return this.bucket(c, 'aud', 'audLast', 40, 0.035); } // ~35 kadr/s (odatda 25)

  onMessage(c, m) {
    if (m.t === 'ping') return this.send(c, { t: 'pong' });
    if (m.t === 'hello') return this.hello(c, m);
    if (!c.user) return this.send(c, { t: 'error', msg: 'Avval tizimga kiring' });
    if (m.t === 'create') return this.createFor(c, m);
    if (m.t === 'hall') return this.toHall(c);
    if (m.t === 'stats') {
      if (!this.stats) return this.send(c, { t: 'stats', list: [], me: null, min: 3 });
      return this.send(c, { t: 'stats', list: this.stats.list(100), me: this.stats.me(c.user.id), min: require('./stats').MIN_ROUNDS, total: this.stats.total() });
    }
    if (m.t === 'ref') return this.sendRef(c);
    if (m.t === 'claim') {
      if (!this.referral) return;
      const res = this.referral.claim(c.user.id, m.kind, m.months);
      if (res.error) this.send(c, { t: 'error', msg: res.error });
      else this.send(c, { t: 'toast', msg: 'Soʻrovingiz yuborildi — tasdiqlangach, Premium Telegram orqali keladi' });
      return this.sendRef(c);
    }
    if (m.t === 'join') return this.join(c, m);
    if (m.t === 'invitable') return this.send(c, { t: 'invitable', list: this.invitable(c), seat: m.seat });
    if (m.t === 'invite') return this.invite(c, m);
    if (m.t === 'invite_reply') return this.inviteReply(c, m);
    if (!c.room) {
      if (m.t === 'voice_join') return this.send(c, { t: 'voice_end', reason: 'noroom' });
      if (VOICE_MSG[m.t]) return; // eski signal — jimgina tashlaymiz
      return this.send(c, { t: 'error', msg: 'Stol topilmadi' });
    }
    switch (m.t) {
      case 'throw': return this.throwItem(c, m);
      case 'rtc': return this.relay(c, m);
      case 'voice_join': return this.voiceJoin(c, m);
      case 'voice_leave': return this.voiceLeave(c);
      case 'voice_set': return this.voiceSet(c, m);
      case 'voice_fwd': return this.voiceFwdTo(c, m);
      case 'voice_stat': return this.voiceStat(c, m);
    }
    const err = c.room.dispatch(c.user.id, m);
    if (err) this.send(c, { t: 'error', msg: err });
  }

  hello(c, m) {
    let user = null, startParam = '';
    const auth = this.cfg.botToken ? validateInitData(String(m.initData || ''), this.cfg.botToken) : null;
    if (auth) {
      user = { id: 'tg:' + auth.user.id, name: displayName(auth.user), photo: safePhoto(auth.user.photo_url),
        username: typeof auth.user.username === 'string' ? auth.user.username.slice(0, 40) : '' };
      startParam = auth.startParam;
    } else if (this.cfg.devMode && m.dev && m.dev.id) {
      user = { id: 'dev:' + String(m.dev.id).slice(0, 32), name: displayName({ first_name: String(m.dev.name || 'Mehmon') }), photo: null };
    }
    if (!user) return this.send(c, { t: 'auth_error', msg: 'Ilovani Telegram orqali oching' });
    if (c.room) this.detach(c);
    this.leaveHall(c);
    const sp = Referral.parseStart(startParam);
    startParam = sp.route;
    if (this.stats && (!c.user || c.user.id !== user.id)) {
      const old = this.stats.users.get(String(user.id));
      const isNew = !old || (!old.visits && !old.rounds);
      this.tickTime(c); this.stats.visit(user); c.tick = Date.now();
      if (sp.ref && this.referral) this.referral.attach(user, sp.ref, isNew);
    }
    c.user = user;
    this.send(c, { t: 'welcome', me: { name: user.name, ref: /^tg:\d+$/.test(user.id) ? 'r' + user.id.slice(3) : '' }, refOn: !!this.referral });
    this.route(c, String(m.room || startParam || ''));
    this.announce(c);
  }

  sendRef(c) {
    if (!this.referral) return this.send(c, { t: 'ref', off: true });
    const id = String(c.user.id);
    const link = /^tg:\d+$/.test(id) ? this.inviteLink('r' + id.slice(3)) : '';
    this.send(c, Object.assign({ t: 'ref' }, this.referral.view(id, link)));
  }

  // Ilova ochilganda: zalga yoki aniq stolga
  route(c, raw) {
    const user = c.user;
    const ref = raw.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40);
    if (!ref || ref[0] === 'g') { // zal: guruhniki yoki umumiy
      const g = ref ? this.groupByKey(ref) : this.publicHall();
      if (!g) { this.send(c, { t: 'error', msg: 'Bu zal topilmadi' }); return this.enterHall(c, this.publicHall()); }
      const own = this.ownTable(g, user.id);
      if (own) return this.enter(c, own);
      return this.enterHall(c, g);
    }
    // Aniq oʻringa taklif: <stol>s<oʻrin> (masalan, sherik oʻrniga)
    const seatRef = /^([0-9a-f]{8})s([0-9]*)$/.exec(ref);
    const room = ref ? this.rooms.get(seatRef ? seatRef[1] : ref.slice(0, 16)) : null;
    const seat = seatRef && /^[0-3]$/.test(seatRef[2]) ? Number(seatRef[2]) : -1;
    if (room) return this.enter(c, room, seat);
    this.send(c, { t: 'error', msg: 'Stol topilmadi — u yopilgan boʻlishi mumkin' });
    this.enterHall(c, this.publicHall());
  }

  // Har raund natijasi logga yoziladi (keyin hisobni tekshirish uchun; ismlarsiz)
  logRound(r) {
    if (this.stats && this.stats.tableRound) this.stats.tableRound();
    const x = r.lastResult;
    if (!x) return;
    const who = r.seats.map((s) => (s ? (s.bot ? 'bot' : 'odam') : '-')).join(',');
    console.log('[raund] stol ' + r.id + ' #' + x.round + ' (' + r.size + ' kishi: ' + who + ') ' + x.type +
      ' ochko ' + (x.points || []).join(':') + ' · yutqazgan ' + (x.loser >= 0 ? (x.loser + 1) + '-tomon' : '-') +
      ' +' + (x.award || 0) + (x.bonus ? ' (' + x.base + '+' + x.bonus + ' durang)' : '') + ' · hisob ' + (x.score || []).join(':'));
  }

  // ---------- Guruhdoshlar: kirganini bildirish va stolga chaqirish ----------

  // Guruhdosh oʻyinni ochdi — shu zalda stolda oʻtirganlarga xabar (qayta ulanishlarda emas)
  announce(c) {
    const g = c.hall;
    if (!g || !c.user) return;
    const now = Date.now();
    if (!g.seen) g.seen = new Map();
    const last = g.seen.get(c.user.id) || 0;
    g.seen.set(c.user.id, now);
    if (now - last < ANNOUNCE_GAP_MS) return;
    if (g.seen.size > 5000) g.seen.clear();
    const sent = new Set();
    for (const o of g.subs) {
      if (!o.user || o.user.id === c.user.id || !o.room || o.room.seatOf(o.user.id) < 0) continue;
      if (sent.has(o.user.id)) continue;
      this.send(o, { t: 'notice', kind: 'came', name: c.user.name, free: o.room.seats.some((s) => !s) ? 1 : 0 });
      sent.add(o.user.id);
    }
  }

  // Shu zaldagi boshqa odamlar (boshqa stolda oʻtirganlar avval) — chaqirish roʻyxati
  invitable(c) {
    const g = c.hall || (c.room && c.room.groupKey ? this.groups.get(c.room.groupKey) : null);
    const out = [], seen = new Set();
    if (g) {
      for (const o of g.subs) {
        if (!o.user || o.user.id === c.user.id || seen.has(o.user.id)) continue;
        if (c.room && c.room.seatOf(o.user.id) >= 0) continue; // shu stolda allaqachon
        seen.add(o.user.id);
        const r = o.room && !o.room.destroyed ? o.room : null;
        const seat = r ? r.seatOf(o.user.id) : -1;
        out.push({ uid: o.user.id, name: o.user.name, photo: o.user.photo || null, table: r ? r.no : 0, seated: seat >= 0, playing: !!(r && seat >= 0 && r.phase === 'playing') });
      }
    }
    out.sort((a, b) => (b.seated - a.seated) || (a.table - b.table) || a.name.localeCompare(b.name));
    c.invList = out.slice(0, 60).map((x) => x.uid); // mijozga id emas, tartib raqami beriladi
    return out.slice(0, 60).map((x, k) => ({ k: k, name: x.name, photo: x.photo, table: x.table, seated: x.seated, playing: x.playing }));
  }

  invite(c, m) {
    const room = c.room;
    if (!room || room.destroyed) return this.send(c, { t: 'error', msg: 'Avval stolga oʻting' });
    if (room.seatOf(c.user.id) < 0) return this.send(c, { t: 'error', msg: 'Chaqirish uchun stolda oʻtirgan boʻlishingiz kerak' });
    const seat = Number(m.seat);
    if (!Number.isInteger(seat) || seat < 0 || seat >= room.size || room.seats[seat]) return this.send(c, { t: 'error', msg: 'Bu oʻrin band' });
    const uid = c.invList && c.invList[Number(m.k)];
    if (!uid) return this.send(c, { t: 'error', msg: 'Roʻyxat eskirdi — qaytadan oching' });
    const now = Date.now();
    const key = c.user.id + '>' + uid;
    if (now - (this.invSent.get(key) || 0) < INVITE_GAP_MS) return this.send(c, { t: 'error', msg: 'Taklif yuborilgan — javobini kuting' });
    let targets = 0;
    const id = crypto.randomBytes(6).toString('hex');
    const g = room.groupKey ? this.groups.get(room.groupKey) : null;
    for (const o of g ? g.subs : []) {
      if (!o.user || o.user.id !== uid) continue;
      this.send(o, { t: 'invited', id: id, from: c.user.name, photo: c.user.photo || null, no: room.no, seat: seat, size: room.size, role: room.size === 2 ? 'raqib' : seat % 2 === room.seatOf(c.user.id) % 2 ? 'sherik' : 'raqib' });
      targets++;
    }
    if (!targets) return this.send(c, { t: 'error', msg: 'U hozir oʻyindan chiqib ketgan' });
    this.invSent.set(key, now);
    if (this.invSent.size > 2000) this.invSent.clear();
    this.invites.set(id, { from: c.user.id, fromName: c.user.name, to: uid, room: room.id, seat: seat, at: now });
    if (this.invites.size > 2000) for (const [k, v] of this.invites) if (now - v.at > INVITE_TTL_MS) this.invites.delete(k);
    this.send(c, { t: 'notice', kind: 'sent', name: '' });
  }

  inviteReply(c, m) {
    const inv = this.invites.get(String(m.id || ''));
    if (!inv || inv.to !== c.user.id || Date.now() - inv.at > INVITE_TTL_MS) return this.send(c, { t: 'error', msg: 'Taklif eskirgan' });
    this.invites.delete(String(m.id));
    const room = this.rooms.get(inv.room);
    const tell = (msg) => { for (const o of this.clients) if (o.user && o.user.id === inv.from) this.send(o, { t: 'notice', kind: msg, name: c.user.name }); };
    if (!m.go) return tell('stay');
    if (!room || room.destroyed) return this.send(c, { t: 'error', msg: 'Bu stol yopilgan' });
    // Eski stoldagi oʻrnidan turadi (u yerda oʻyin boʻlsa — toʻxtaydi, kimdir oʻtirguncha)
    const old = c.room;
    if (old && old !== room && old.seatOf(c.user.id) >= 0) old.dispatch(c.user.id, { t: 'leave' });
    const free = !room.seats[inv.seat];
    this.join(c, { room: room.id, seat: free ? inv.seat : undefined });
    if (!free) this.send(c, { t: 'error', msg: 'Oʻrin band boʻlib qoldi — boshqa boʻsh joyni tanlang' });
    tell(free ? 'came_in' : 'late');
  }

  // Foydalanuvchi oʻtirgan stol (zalga qayta kirganda toʻgʻri shu stolga)
  ownTable(g, uid) {
    for (const id of g.rooms) {
      const r = this.rooms.get(id);
      if (r && !r.destroyed && r.seatOf(uid) >= 0) return r;
    }
    return null;
  }

  // Stolga kirish. Stol zalda boʻlsa — zal ham koʻrinib turadi (lobbida stollar roʻyxati — asosiy ekran)
  enter(c, room, seat) {
    if (c.room) this.detach(c);
    this.leaveHall(c);
    c.room = room;
    this.conns.get(room.id).add(c);
    room.connect(c.user, seat); // holat hammaga yuboriladi
    const g = room.groupKey ? this.groups.get(room.groupKey) : null;
    if (g && c.room === room) {
      c.hall = g;
      g.subs.add(c);
      this.send(c, { t: 'hall', hall: this.hallView(g, c.user.id) });
    }
  }

  publicHall() {
    const g = this.ensureGroup(PUBLIC_ID);
    if (!g.title) g.title = '';
    return g;
  }
  isPublic(g) { return !!g && g.chatId === PUBLIC_ID; }
  hallMax(g) { return this.isPublic(g) ? PUBLIC_MAX : HALL_MAX; }

  // ---------- guruh zali: guruhdagi barcha stollar ----------
  groupKeyFor(chatId) {
    if (chatId === 'dev') return 'gdev';
    if (chatId === PUBLIC_ID) return 'gpub';
    const n = Number(chatId);
    const sig = crypto.createHmac('sha256', this.hallSecret).update('g:' + n).digest('hex').slice(0, 10);
    return 'g' + (n < 0 ? 'n' : 'p') + Math.abs(n).toString(36) + 'x' + sig;
  }

  // Kalitdan guruh raqamini tiklash (imzo tekshiriladi — begona guruhni topib boʻlmaydi)
  parseGroupKey(key) {
    if (key === 'gdev') return this.cfg.devMode ? { chatId: 'dev' } : null;
    if (key === 'gpub') return { chatId: PUBLIC_ID };
    const m = /^g([np])([0-9a-z]{1,12})x([0-9a-f]{10})$/.exec(key || '');
    if (!m) return null;
    const n = parseInt(m[2], 36) * (m[1] === 'n' ? -1 : 1);
    if (!Number.isSafeInteger(n) || n === 0) return null;
    const want = Buffer.from(this.groupKeyFor(n));
    const got = Buffer.from(key);
    return want.length === got.length && crypto.timingSafeEqual(want, got) ? { chatId: n } : null;
  }

  ensureGroup(chatId, title) {
    const key = this.groupKeyFor(chatId);
    let g = this.groups.get(key);
    if (!g) {
      g = { key: key, chatId: chatId, title: '', rooms: new Set(), subs: new Set(), sig: '', timer: null, lastCreate: new Map() };
      this.groups.set(key, g);
    }
    if (title) g.title = String(title).slice(0, 64);
    if (chatId !== PUBLIC_ID && this.stats && this.stats.group) this.stats.group({ id: chatId, title: title || '' }, true);
    return g;
  }

  groupByKey(key) {
    const g = this.groups.get(key);
    if (g) return g;
    const p = this.parseGroupKey(key);
    return p ? this.ensureGroup(p.chatId) : null;
  }

  freeTableNo(g) {
    const used = new Set();
    for (const id of g.rooms) { const r = this.rooms.get(id); if (r) used.add(r.no); }
    let n = 1;
    while (used.has(n)) n++;
    return n;
  }

  // Zalda koʻrinadigan stollar: odami bor yoki yangi ochilgan stollar
  // Hozirgi faollik (egasi uchun /statistika)
  live() {
    const online = new Set(), playing = new Set(), waiting = new Set(), watching = new Set(), chats = new Set();
    let tables = 0;
    for (const c of this.clients) if (c.user && c.user.id != null) online.add(String(c.user.id));
    for (const r of this.rooms.values()) {
      let here = 0;
      r.seats.forEach(function (s) {
        if (!s || s.bot || !r.isOnline(s.id)) return;
        here++;
        (r.phase === 'lobby' ? waiting : playing).add(String(s.id));
      });
      r.spectators.forEach(function (u, id) { if (r.isOnline(id)) watching.add(String(id)); });
      if (here && r.phase !== 'lobby') { tables++; if (r.chatId) chats.add(String(r.chatId)); }
    }
    return { online: online.size, playing: playing.size, waiting: waiting.size, watching: watching.size, tables: tables, groups: chats.size };
  }

  hallTables(g) {
    const now = Date.now();
    const list = [];
    for (const id of g.rooms) {
      const r = this.rooms.get(id);
      if (!r || r.destroyed) continue;
      const humans = r.seats.some((s) => s && !s.bot);
      if (!humans && r.onlineCount() === 0 && now - r.createdAt > HALL_HIDE_EMPTY_MS) continue;
      list.push(r);
    }
    list.sort((a, b) => a.no - b.no);
    return list.slice(0, this.hallMax(g));
  }

  tableView(r, uid) {
    let voice = 0;
    const set = this.conns.get(r.id);
    if (set) for (const c of set) if (c.voice) voice++;
    return {
      id: r.id,
      no: r.no,
      phase: r.phase,
      size: r.size,
      round: r.round,
      score: r.score.slice(),
      matchOver: r.matchOver,
      seats: r.seats.map((s) => (s ? {
        name: s.name, photo: s.photo || null, bot: !!s.bot, auto: !!s.auto,
        online: !!s.bot || r.isOnline(s.id), you: uid != null && s.id === uid, ready: !!(s.bot || s.ready)
      } : null)),
      readyIn: r.readyAt ? Math.max(0, r.readyAt - r.now()) : 0,
      spectators: r.spectators.size,
      voice: voice,
      mine: uid != null ? r.seatOf(uid) : -1
    };
  }

  hallView(g, uid) {
    return { key: g.key, title: g.title, tables: this.hallTables(g).map((r) => this.tableView(r, uid)) };
  }

  // Stollardan biri oʻzgardi: zalni koʻrib turganlarga va guruhdagi xabarga yetkazamiz (faqat koʻrinish oʻzgarsa)
  hallChanged(g) {
    if (!g) return;
    const sig = JSON.stringify(this.hallTables(g).map((r) => this.tableView(r, null)));
    if (sig === g.sig) return;
    g.sig = sig;
    if (!g.timer && g.subs.size) {
      g.timer = setTimeout(() => {
        g.timer = null;
        for (const c of g.subs) this.send(c, { t: 'hall', hall: this.hallView(g, c.user.id) });
      }, 250);
    }
    if (!this.isPublic(g)) this.onHallChange(g); // umumiy zal Telegram guruhiga tegishli emas
  }

  // Zalga oʻtish (stoldan chiqib): out — mijoz stol ekranini yopsin
  enterHall(c, g) {
    const had = !!c.room;
    this.leaveRoomFor(c);
    this.leaveHall(c);
    c.hall = g;
    g.subs.add(c);
    this.send(c, { t: 'hall', hall: this.hallView(g, c.user.id), out: true, had: had });
  }

  leaveHall(c) {
    if (c.hall) { c.hall.subs.delete(c); c.hall = null; }
  }

  // Zalga oʻtish: lobbida oʻrin darhol boʻshaydi; oʻyin paytida oʻrin saqlanadi (vaqti tugasa avtomatik yuriladi,
  // zaldan «Stolga qaytish» mumkin). Stoldagi hamma odam 90 soniya qaytmasa — stol yopiladi (Room.checkEmpty).
  // Oʻrinni butunlay boʻshatish — «Stoldan turish».
  leaveRoomFor(c) {
    const r = c.room;
    if (!r) return;
    if (r.phase === 'lobby' && r.seatOf(c.user.id) >= 0) {
      let others = 0;
      for (const o of this.conns.get(r.id) || []) if (o !== c && o.user && o.user.id === c.user.id) others++;
      if (!others) r.dispatch(c.user.id, { t: 'leave' });
    }
    this.detach(c);
  }

  toHall(c) {
    const g = (c.room && c.room.groupKey ? this.groups.get(c.room.groupKey) : c.hall) || this.publicHall();
    this.enterHall(c, g);
  }

  // Zaldan stolga: kuzatish yoki aniq oʻringa oʻtirish
  join(c, m) {
    const id = String(m.room || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16);
    const room = this.rooms.get(id);
    if (!room || room.destroyed) {
      this.send(c, { t: 'error', msg: 'Bu stol yopilgan' });
      if (c.hall) this.send(c, { t: 'hall', hall: this.hallView(c.hall, c.user.id) });
      return;
    }
    if (c.room !== room) {
      this.leaveRoomFor(c);
      this.enter(c, room);
    }
    if (Number.isInteger(m.seat) && m.seat >= 0 && m.seat < room.size && room.seatOf(c.user.id) !== m.seat) {
      const err = room.dispatch(c.user.id, { t: 'sit', seat: m.seat });
      if (err) this.send(c, { t: 'error', msg: err });
    }
  }

  // Yangi stol: zaldan (yoki guruh stolidan) ochilsa — shu guruhga, aks holda alohida stol.
  // bots: true — boʻsh oʻrinlarga darhol botlar oʻtiradi (oʻyin shu zahoti boshlanadi), aks holda stol botsiz ochiladi
  createFor(c, m) {
    const bots = !!(m && m.bots === true);
    const g = c.hall || (c.room && c.room.groupKey ? this.groups.get(c.room.groupKey) : null) || this.publicHall();
    const now = Date.now();
    if (now - (g.lastCreate.get(c.user.id) || 0) < CREATE_COOLDOWN_MS) return this.send(c, { t: 'error', msg: 'Biroz kuting — stol hozirgina ochildi' });
    if (this.hallTables(g).length >= this.hallMax(g)) return this.send(c, { t: 'error', msg: 'Zalda stollar toʻla' });
    g.lastCreate.set(c.user.id, now);
    const room = this.createRoom({ group: true, chatId: g.chatId, title: g.title, size: m && m.size === 2 ? 2 : 4 });
    this.leaveRoomFor(c);
    this.enter(c, room);
    if (bots) room.fillBots(c.user.id); // stol toʻla — guruhni chaqirishning keragi yoʻq
    else if (!this.isPublic(g)) this.onTableCreated(room, c.user);
  }

  detach(c) {
    const room = c.room;
    if (!room) return;
    const hadVoice = !!c.voice;
    c.voice = null;
    c.fwd = null;
    c.room = null;
    const set = this.conns.get(room.id);
    if (set) set.delete(c);
    if (c.user) room.disconnect(c.user.id);
    if (hadVoice) this.broadcastVoice(room);
  }

  // ---------- ovozli chat ----------
  // Ovoz serverdan oʻtmaydi: server faqat kim qoʻshilganini aytadi va ulanish xabarlarini uzatadi.
  voiceRoster(room) {
    const set = this.conns.get(room.id);
    const list = [];
    if (set) for (const c of set) if (c.voice) list.push(c);
    list.sort((a, b) => a.voice.seq - b.voice.seq);
    return list.map((c) => ({ v: c.vid, seat: room.seatOf(c.user.id), name: c.user.name, muted: c.voice.muted, mic: c.voice.mic }));
  }

  voiceView(roster, c) { return { roster: roster, me: c.voice ? c.vid : null }; }

  broadcastVoice(room) {
    const set = this.conns.get(room.id);
    if (!set) return;
    const roster = this.voiceRoster(room);
    for (const c of set) this.send(c, Object.assign({ t: 'voice' }, this.voiceView(roster, c)));
    if (room.groupKey) this.hallChanged(this.groups.get(room.groupKey)); // zalda 🎙 soni
  }

  voiceJoin(c, m) {
    const set = this.conns.get(c.room.id);
    // Bir kishi ikkinchi qurilmadan qoʻshilsa, birinchisi chiqariladi (aks holda ovoz qaytadi)
    for (const o of set) {
      if (o !== c && o.voice && o.user.id === c.user.id) {
        o.voice = null;
        o.fwd = null;
        this.send(o, { t: 'voice_end', reason: 'elsewhere' });
      }
    }
    const mic = m.mic !== false;
    const muted = mic && !!m.muted;
    if (c.voice) {
      c.voice.mic = mic;
      c.voice.muted = muted;
    } else {
      let n = 0;
      for (const o of set) if (o.voice) n++;
      if (n >= VOICE_MAX) return this.send(c, { t: 'voice_end', reason: 'full', max: VOICE_MAX });
      c.voice = { mic: mic, muted: muted, seq: ++this.voiceSeq };
      c.fwd = null;
      c.statLine = '';
    }
    const ice = this.iceFor();
    this.send(c, { t: 'voice_cfg', ice: ice, relay: this.voiceRelay && hasTurn(ice), fwd: this.voiceFwd, max: VOICE_MAX });
    this.broadcastVoice(c.room);
  }

  // STUN (+ sozlangan boʻlsa TURN) roʻyxati; TURN kalitlari API orqali olinsa — eng yangisi qoʻshiladi
  iceFor() {
    const extra = this.turn ? this.turn.current() : null;
    return extra && extra.length ? this.iceServers.concat(extra).slice(0, 10) : this.iceServers;
  }

  voiceLeave(c) {
    if (!c.voice) return;
    c.voice = null;
    c.fwd = null;
    this.broadcastVoice(c.room);
  }

  voiceSet(c, m) {
    if (!c.voice) return;
    if (typeof m.mic === 'boolean') c.voice.mic = m.mic;
    c.voice.muted = c.voice.mic && !!m.muted;
    this.broadcastVoice(c.room);
  }

  // Mijoz kimga server orqali ovoz yuborishini aytadi (WebRTC ulanmagan qatnashchilar)
  voiceFwdTo(c, m) {
    if (!c.voice || !this.voiceFwd) return;
    const to = Array.isArray(m.to) ? m.to.filter((v) => typeof v === 'string' && VID_RE.test(v) && v !== c.vid).slice(0, VOICE_MAX) : [];
    c.fwd = to.length ? new Set(to) : null;
  }

  // Ovoz kadri: [0xA1][tartib raqami 2 bayt][ADPCM] → qabul qiluvchilarga [0xA1][yuboruvchi vid 5 bayt][tartib raqami][ADPCM]
  onAudio(c, buf) {
    if (!c.room || !c.voice || !c.fwd || !c.voice.mic || c.voice.muted || !this.voiceFwd) return;
    if (!Buffer.isBuffer(buf) || buf.length < FWD_MIN || buf.length > FWD_MAX || buf[0] !== FWD_TAG) return;
    if (!this.allowAudio(c)) return;
    let out = null;
    for (const o of this.conns.get(c.room.id) || []) {
      if (o === c || !o.voice || !c.fwd.has(o.vid) || o.ws.readyState !== 1 || o.ws.bufferedAmount > FWD_BACKLOG) continue;
      if (!out) {
        out = Buffer.allocUnsafe(buf.length + 5);
        out[0] = FWD_TAG;
        out.write(c.vid, 1, 5, 'hex');
        buf.copy(out, 6, 1);
      }
      try { o.ws.send(out, { binary: true }); } catch (_) { /* yopilgan */ }
    }
  }

  // Diagnostika: kim kim bilan qanday ulangan — Render loglarida koʻrinadi (ismlarsiz, faqat oʻrin raqami)
  voiceStat(c, m) {
    if (!c.voice || !Array.isArray(m.peers)) return;
    const set = this.conns.get(c.room.id) || new Set();
    const parts = [];
    for (const x of m.peers.slice(0, VOICE_MAX)) {
      if (!x || typeof x.v !== 'string' || !LINK_NAME[x.st]) continue;
      let o = null;
      for (const k of set) if (k.vid === x.v && k.voice) { o = k; break; }
      if (!o) continue;
      const path = typeof x.path === 'string' && /^[a-z]{1,6}\/[a-z]{1,6}$/.test(x.path) ? ' (' + x.path + ')' : '';
      parts.push(this.seatLabel(c.room, o) + ': ' + LINK_NAME[x.st] + path);
    }
    const line = parts.join(', ');
    if (!line || line === c.statLine) return;
    c.statLine = line;
    console.log('[ovoz] stol ' + c.room.id + ' · ' + this.seatLabel(c.room, c) + ' → ' + line);
  }

  seatLabel(room, c) {
    const s = room.seatOf(c.user.id);
    return s >= 0 ? (s + 1) + '-oʻrin' : 'tomoshabin';
  }

  relay(c, m) {
    if (!c.voice) return;
    const data = cleanSignal(m.data);
    if (!data) return;
    const to = String(m.to || '');
    for (const o of this.conns.get(c.room.id)) {
      if (o !== c && o.vid === to && o.voice) {
        this.send(o, { t: 'rtc', from: c.vid, data: data });
        return;
      }
    }
  }
}

module.exports = { Hub, cleanSignal, VOICE_MAX, FWD_TAG };
