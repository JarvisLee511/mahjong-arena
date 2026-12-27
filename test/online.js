/* ============================================================
   連線對戰的測試:真的 match.js + host.js + online.js,三個「分頁」
   (房主、兩位朋友,第四家是電腦)接在模擬的訊息通道和虛擬時鐘上,
   可以掉封包、讓某一台睡著、讓房主斷線或重新整理。
   執行:node test/online.js
   ============================================================ */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const MJ = require('../js/engine.js');
const GM = require('../js/game.js');
const MJAI = require('../js/ai.js');
const SRC = ['match.js', 'host.js', 'online.js'].map((f) => new vm.Script(fs.readFileSync(path.join(__dirname, '../js', f), 'utf8'), { filename: f }));
const copy = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const ROOM = 'TEST42', LATENCY = 20, REACT = 30;

// ---------- 虛擬時鐘 --------------------------------------------
let now = 0, seq = 0, timers = [], crash = null;
const setT = (fn, ms) => { timers.push({ at: now + (Number(ms) || 0), id: ++seq, fn }); return seq; };
const clearT = (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
const breathe = () => new Promise((r) => setImmediate(r));
async function run(ms, until) {
  const end = now + ms;
  for (;;) {
    await breathe();
    if (crash) throw crash;
    if (until && until()) return true;
    let k = -1;
    for (let i = 0; i < timers.length; i++) if (k < 0 || timers[i].at < timers[k].at || (timers[i].at === timers[k].at && timers[i].id < timers[k].id)) k = i;
    if (k < 0 || timers[k].at > end) { now = end; return !!(until && until()); }
    const t = timers.splice(k, 1)[0]; now = Math.max(now, t.at);
    try { t.fn(); } catch (e) { crash = crash || e; }
  }
}

// ---------- 訊息通道 --------------------------------------------
let clients = [], drop = () => false;
function deliver(from, msg) {
  for (const c of clients) {
    if (c === from || c.dead || c.code !== from.code || (msg.to && msg.to !== c.cid) || drop(from, c, msg)) continue;
    const m = copy(msg);
    setT(() => { if (c.onMsg && !c.dead) c.onMsg(m.type, m.payload, m.from, m.pub); }, LATENCY);
  }
}

// ---------- 一個分頁 --------------------------------------------
let cidSeq = 0;
function element(client, tag) {
  const cls = new Set(), on = {};
  const e = {
    tag, style: {}, dataset: {}, value: '', textContent: '', disabled: false, hidden: false,
    classList: { add: (x) => cls.add(x), remove: (x) => cls.delete(x), contains: (x) => cls.has(x), toggle() {} },
    addEventListener: (type, fn) => { on[type] = fn; }, fire: (type) => on[type]({ currentTarget: e, preventDefault() {} }),
    append() {}, appendChild() {}, replaceChildren() {}, remove() {}, focus() {}, blur() {}, setAttribute() {},
  };
  client.made.push(e);
  return e;
}
function tab(kind, o) {
  o = o || {};
  const c = { kind, cid: kind + '#' + (++cidSeq), code: null, onMsg: null, made: [], sent: false, asleep: false, offline: false, mute: !!o.mute, lockouts: 0, hands: 0, saved: null, cleared: [], deals: 0, plays: 0, wrongReady: 0 };
  const dom = new Map(), $ = (sel) => { if (!dom.has(sel)) dom.set(sel, element(c, sel)); return dom.get(sel); };
  // 會自己出手的人:畫面一變就想一下,再做一個合法的動作
  function think() {
    const turn = c.turn = (c.turn || 0) + 1;         // 畫面換了,之前想到一半的就不算
    const v = c.view, h = c.handlers; if (!v || !h || c.sent || c.mute || v.phase === 'over') return;
    let go = null; const any = (a) => a[Math.floor(Math.random() * a.length)];
    if (v.phase === 'swap') { if (v.swap && !v.swap.done) go = () => h.onSwap(v.myHand.slice(0, 3)); } else if (v.myActions) {
      const win = v.myActions.find((a) => a.type === 'tsumo'), list = v.myActions.filter((a) => a.type !== 'ready');
      if (list.length) go = () => h.onAct(win || any(list));
    } else if (v.myClaims && v.myClaims.length) {
      const win = v.myClaims.find((a) => a.type === 'hu');
      go = () => h.onClaim(win || (Math.random() < 0.35 ? any(v.myClaims) : { type: 'pass' }));
    }
    if (go) setT(() => { if (c.turn === turn && !c.asleep && !c.dead && !c.sent) go(); }, REACT);
  }
  const view = {
    prefs: {}, setPref() {}, openingMode: () => 'off', clearSelection() {}, hideResult() {}, toast: (t) => c.log.push(t), showBubble() {}, people() {}, ask: async () => null,
    renderView(v, h) { c.view = v; c.handlers = h; think(); },
    setSent(v) { if (c.sent === !!v) return; c.sent = !!v; if (!c.sent) think(); },
    endHand(v, q) { c.hands++; if (q.onAgain && c.hands < (o.hands || 1)) setT(q.onAgain, 50); },
  };
  c.log = [];
  const opening = {
    busy: false, scriptOf: () => ({}), stop: async () => {}, skip() {}, wake() {},
    seats: async (q) => {
      const left = new Set([0, 1, 2, 3]);
      for (const p of q.draw.order) {
        if (o.slow && kind === 'host') await new Promise((r) => setT(r, o.slow));      // 房主的動畫比朋友慢
        const r = await q.pick(p, async () => (c.chose = [...left].pop())); if (!r) return;
        if (p === q.me) c.got = r.index;
        left.delete(r.index);
      }
    },
    deal: async () => { c.deals++; },
  };
  const send = async (type, payload, to) => {
    if (c.offline || c.dead || !c.code) return false;
    deliver(c, { type, payload: copy(payload), from: c.cid, to: to || null, pub: /join|welcome/.test(type) ? c.id.pub : undefined });
    return true;
  };
  const enter = (handler, room) => { c.onMsg = handler; c.code = room; };
  const net = {
    clientId: c.cid, secure: true, usingSupabase: false, get code() { return c.code; }, normalizeRoomCode: (v) => String(v || '').toUpperCase(),
    identity: async (s) => { c.id = s || c.id || { pub: 'key-' + c.cid }; return c.id; }, pairWith: async () => {}, set onResume(fn) { c.resume = fn; },
    create: async (h) => { enter(h, ROOM); return ROOM; }, join: async (r, h) => { enter(h, r); return r; }, restore: (r, role, h) => { enter(h, r); setT(() => c.resume(), 10); },
    send, to: (cid, type, payload) => send(type, payload, cid), leave() { c.code = null; },
  };
  const ai = Object.assign({}, MJAI, {
    act(game, seat, opts) {                          // 房主替在線上的朋友出牌 = 那位朋友被卡住了
      const t = c.win.MJOnline && c.win.MJOnline.table, q = t && t.state().people.find((_, i) => t.seatOf(i) === seat);
      if (q && q.remote && !q.ai && !q.away && !q.auto) c.lockouts++;
      if (q && opts.declare !== !!(q.ai && !q.remote)) c.wrongReady++;        // 只有真的電腦會自己按「聽」
      c.plays++;
      return MJAI.act(game, seat, opts);
    },
  });
  c.win = {
    MJ, MJGame: GM, MJAI: ai, MJView: view, MJOpening: opening, MJTable: {}, MJNet: net, MJBusts: { svg: () => '' },
    MJEffects: { fromEvent: () => ({}), fromResult: () => ({}), play() {} }, MJChars: { bustOf: () => 'g1', line: () => '' },
    MJSound: { fx() {}, unlock() {} }, MJSolo: { cfg: Object.assign({ rule: 'std', lvl: 'normal', len: 'round', stake: '30/10' }, o.cfg), enter: () => $('#app').classList.add('on'), toLobby() {} },
    MJSession: { load: () => o.session || null, loadHost: () => o.closed || null, alone: async () => !o.twin, save: (s) => { c.saved = copy(s); }, clear: (what) => { c.cleared.push(what); }, token: () => 't' + c.cid }, addEventListener() {},
  };
  const store = new Map();
  const box = {
    window: c.win, setTimeout: (fn, ms) => setT(() => { if (!c.dead) fn(); }, ms), clearTimeout: clearT, performance: { now: () => now }, console, URLSearchParams, navigator: {}, location: { origin: '', pathname: '', search: '' },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    document: { querySelector: (s) => (s === '#room' && !dom.has(s) ? null : $(s)), querySelectorAll: () => [], createElement: (t) => element(c, t), body: element(c, 'body'), addEventListener() {}, get hidden() { return c.asleep; } },
  };
  vm.createContext(box); SRC.forEach((s) => s.runInContext(box));
  c.$ = $; c.store = store; clients.push(c);
  c.game = () => c.win.MJOnline.table && c.win.MJOnline.table.game;
  return c;
}

// 房主開房、兩位朋友加入、開打
async function room(o) {
  now = 0; timers = []; crash = null; clients = []; drop = () => false;
  const host = tab('host', o); await host.$('#btnCreate').fire('click');
  const guests = [];
  for (const n of ['a', 'b']) { const g = tab('guest-' + n, o); g.$('#codeInput').value = ROOM; await g.$('#btnJoin').fire('click'); guests.push(g); }
  await run(3000, () => host.saved && host.saved.people.filter(Boolean).length === 3);
  await run(200);
  start(host);
  return { host, guests, all: [host, ...guests] };
}
const start = (host) => host.made.filter((e) => e.tag === 'button' && e.className === 'btn room-start').pop().fire('click');
const over = (c) => { const g = c.game(); return !!(g && g.phase === 'over'); };
const settled = (r) => r.guests.every((g) => g.dead || (g.view && g.view.phase === 'over' && !g.sent));
const scores = (v) => v.players.map((p) => p.name + p.score).sort().join();

// ---------- 測試 ------------------------------------------------
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('網路正常:40 局都打完,沒有人被電腦代打,三邊看到同樣的分數', async () => {
  let stuck = 0;
  for (let i = 0; i < 40; i++) {
    const r = await room(); await run(3e6, () => over(r.host) && settled(r));
    assert.ok(over(r.host), '第 ' + i + ' 局沒打完');
    stuck += r.host.lockouts;
    for (const g of r.guests) assert.equal(scores(g.view), scores(r.host.view));
    assert.equal(new Set(r.all.map((c) => c.view.mySeat)).size, 3, '三個人坐在不同的位子');
  }
  assert.equal(stuck, 0);
});

test('抓位:朋友的畫面比房主快、點得早,也要抓到自己點的那一張', async () => {
  for (let i = 0; i < 20; i++) {
    const r = await room({ slow: 900 }), at = now; await run(60000, () => r.host.deals > 0);
    assert.ok(r.host.deals && now - at < 8000, '等了 ' + (now - at) + ' 毫秒');
    await run(1000); for (const g of r.guests) assert.equal(g.got, g.chose);
  }
});

test('客人的畫面看不到別人的手牌和牌山', async () => {
  const r = await room(); let seen = 0;
  for (const g of r.guests) {
    const show = g.onMsg;
    g.onMsg = (type, d, ...rest) => {
      if (type === 'view') { seen++; const text = JSON.stringify(d); assert.ok(!('review' in d) || d.review === null); assert.ok(d.players.every((p) => !('hand' in p))); assert.ok(!/"wall":\[/.test(text)); }
      show(type, d, ...rest);
    };
  }
  await run(3e6, () => over(r.host) && settled(r)); assert.ok(seen > 20);
});

test('掉 6% 封包:40 局都打完,最後沒有人卡住', async () => {
  let stuck = 0;
  for (let i = 0; i < 40; i++) {
    const r = await room(); drop = (a, b, m) => !/join|welcome|beat/.test(m.type) && Math.random() < 0.06;
    await run(3e6, () => over(r.host) && settled(r));
    assert.ok(over(r.host) && settled(r), '第 ' + i + ' 局有人卡住');
    stuck += r.host.lockouts;
  }
  assert.ok(stuck < 40, '被代打 ' + stuck + ' 次');
});

test('朋友收不到畫面 12 秒,恢復後接得回來', async () => {
  for (let i = 0; i < 12; i++) {
    const r = await room(), g = r.guests[i % 2]; await run(20000);
    const until = now + 12000; drop = (a, b) => b === g && now < until;
    await run(3e6, () => over(r.host) && settled(r)); assert.ok(over(r.host) && settled(r));
  }
});

test('朋友的手機睡著 40 秒:先由電腦代打,回來之後自己打', async () => {
  for (let i = 0; i < 12; i++) {
    const r = await room(), g = r.guests[i % 2]; await run(15000); if (over(r.host)) continue;
    g.asleep = true; drop = (a, b) => (a === g || b === g) && g.asleep;
    await run(30000);
    if (!over(r.host)) assert.ok(r.host.log.some((t) => /斷線了/.test(t)), '應該說有人斷線');
    await run(10000); g.asleep = false; g.resume();
    await run(3e6, () => over(r.host) && settled(r)); assert.ok(over(r.host) && settled(r));
    assert.ok(r.host.log.some((t) => /回來了/.test(t)), '應該說他回來了'); assert.equal(r.host.wrongReady, 0, '代打時不能替人按「聽」');
  }
});

test('朋友離開:電腦接手,牌局繼續', async () => {
  const r = await room(), g = r.guests[0]; await run(8000);
  g.win.MJView.ask = async () => 1; await g.win.__onlineLeave(() => { g.dead = true; }); await run(2000); assert.ok(g.dead);
  await run(3e6, () => over(r.host) && settled(r)); assert.ok(over(r.host) && settled(r));
  assert.ok(r.host.log.some((t) => /離開了,由電腦接手/.test(t)));
});

test('房主自己斷線:牌局停住,連回來再繼續,朋友不會被當成斷線', async () => {
  for (let i = 0; i < 6; i++) {
    const r = await room(); await run(12000); if (over(r.host)) continue;
    r.host.offline = true; drop = (a, b) => a === r.host || b === r.host; await run(9000);
    const at = r.host.game().snapshot().wall; await run(30000); assert.equal(r.host.game().snapshot().wall, at, '停住的時候不能有人摸牌');
    r.host.offline = false; drop = () => false; r.host.resume();
    await run(3e6, () => over(r.host) && settled(r)); assert.ok(over(r.host) && settled(r));
    assert.ok(!r.host.log.some((t) => /斷線了/.test(t)));
  }
});

test('房主重新整理:座位、手牌、分數都接得回來', async () => {
  for (let i = 0; i < 8; i++) {
    const r = await room(); await run(15000); if (over(r.host)) continue;
    const old = r.host, hands = (g) => g.players.map((p) => p.hand.slice().sort().join()); old.dead = true; clients.splice(clients.indexOf(old), 1);
    const host = tab('host2', { session: old.saved }); r.host = host; await run(1, () => host.game());
    assert.deepEqual(hands(host.game()), hands(old.saved.game)); assert.equal(host.win.MJOnline.table.seatOf(0), old.view.mySeat);
    await run(3e6, () => over(host) && settled(r)); assert.ok(over(host) && settled(r));
    assert.equal(scores(r.guests[0].view), scores(host.view));
  }
});

test('房主把網頁關掉,從大廳按「回到房間」:同一桌接著打', async () => {
  for (let i = 0; i < 6; i++) {
    const r = await room(); await run(15000); if (over(r.host)) continue;
    const old = r.host, wall = old.saved.game.wall.join(); old.dead = true; clients.splice(clients.indexOf(old), 1); await run(20000);
    const host = tab('host2', { closed: old.saved }), b = host.$('#btnBackRoom'); r.host = host;
    assert.equal(b.hidden, false); assert.equal(b.textContent, '回到房間 ' + ROOM); assert.equal(host.game(), null);
    await b.fire('click'); assert.equal(host.game().exportState().wall.join(), wall);
    await run(3e6, () => over(host) && settled(r)); assert.ok(over(host) && settled(r));
    assert.equal(scores(r.guests[1].view), scores(host.view)); assert.ok(!host.log.some((t) => /斷線了/.test(t)));
  }
});

test('複製出來的分頁不會再開一次同樣的房間', async () => {
  const r = await room(); await run(8000);
  const twin = tab('host-twin', { session: r.host.saved, twin: true }); await run(100);
  assert.equal(twin.win.MJOnline.mode, null); assert.equal(twin.code, null); assert.ok(twin.log.some((t) => /另一個分頁/.test(t)));
  await run(3e6, () => over(r.host) && settled(r)); assert.ok(over(r.host) && settled(r));
});

test('朋友重新整理,或關掉分頁再輸入房號:回到原本的座位', async () => {
  for (const how of ['reload', 'code']) {
    const r = await room(); await run(15000); if (over(r.host)) continue;
    const old = r.guests[0], seat = old.view.mySeat; old.dead = true; clients.splice(clients.indexOf(old), 1);
    const g = tab('guest-a2', how === 'reload' ? { session: old.saved } : {});
    if (how === 'code') { old.store.forEach((v, k) => g.store.set(k, v)); g.$('#codeInput').value = ROOM; await g.$('#btnJoin').fire('click'); }
    r.guests[0] = g; await run(2500); assert.equal(g.view.mySeat, seat);
    await run(3e6, () => over(r.host) && settled(r)); assert.ok(settled(r));
  }
});

test('開打之後,陌生人和第五個人進不來', async () => {
  const r = await room(); await run(3000);
  const x = tab('guest-x'); x.$('#codeInput').value = ROOM; await x.$('#btnJoin').fire('click'); await run(3000);
  assert.equal(x.win.MJOnline.last, null); assert.ok(!x.$('#app').classList.contains('on'));
  assert.equal(r.host.win.MJOnline.table.state().people.filter((p) => p.remote).length, 2);
});

test('換三張、連打三局', async () => {
  for (let i = 0; i < 6; i++) {
    const r = await room({ cfg: { rule: 'swap' }, hands: 3 }); await run(6e6, () => r.host.hands >= 3 && settled(r));
    assert.equal(r.host.hands, 3); assert.ok(settled(r)); assert.equal(scores(r.guests[1].view), scores(r.host.view)); assert.equal(r.host.lockouts, 0);
  }
});

test('房主開了加玩的規則:朋友在等待室看得到,牌桌照同一套算,重新整理也不會變', async () => {
  const house = { leopard: true, dice: true, ligu: true, migi: true }; let odd = 0, plain = 0;
  for (let i = 0; i < 30 || (!(plain && odd) && i < 300); i++) {              // 豹子、全紅、順子加起來是六分之一,多打幾局一定會有
    const r = await room({ cfg: { house } });
    for (const g of r.guests) assert.ok(g.made.some((e) => e.textContent === '十六張 · 一圈 · 底 30、台 10\n加玩 豹子、骰規、哩咕哩咕、咪幾'), '等待室要寫出規則');
    await run(3e6, () => over(r.host) && settled(r)); assert.ok(over(r.host) && settled(r));
    const game = r.host.game(), v = r.guests[0].view, rule = MJ.diceRule(game.dice, house);
    assert.deepEqual(copy(v.house), house); assert.deepEqual(copy(v.dice), game.dice); assert.equal(scores(v), scores(r.host.view));
    if (v.result.type !== 'win') continue;
    assert.equal(v.result.times, rule.times); if (rule.times > 1 || rule.items.length) odd++; else plain++;
    for (const w of v.result.winners) for (const x of rule.items) assert.ok(w.breakdown.some((b) => b.name === x.name && b.tai === x.tai));
    assert.deepEqual(copy(v.delta), MJ.payments(game.result, { dealerIndex: game.dealerIndex, base: 30, per: 10 }).delta);
  }
  assert.ok(plain && odd, '兩種都要測到');
  const r = await room({ cfg: { house } }); await run(15000); if (over(r.host)) return;
  const old = r.host; old.dead = true; clients.splice(clients.indexOf(old), 1);
  const host = tab('host2', { session: old.saved }); r.host = host; await run(1, () => host.game());
  assert.deepEqual(copy(host.game().house), house); assert.deepEqual(copy(old.saved.cfg.house), house);
});
test('沒開的時候,等待室不會多出加玩的字,畫面資料寫明都沒開', async () => {
  const r = await room(); assert.ok(r.guests[0].made.some((e) => e.textContent === '十六張 · 一圈 · 底 30、台 10'));
  await run(3e6, () => over(r.host) && settled(r)); assert.deepEqual(copy(r.guests[0].view.house), MJ.houseOf()); assert.equal(r.guests[0].view.result.times || 1, 1);
});

test('一雀加中發白圈:等待室看得到,三邊的圈一直一樣,白圈打完才散場', async () => {
  const r = await room({ cfg: { len: 'dragon' }, hands: 999 }), seen = r.guests.map(() => []);
  for (const g of r.guests) assert.ok(g.made.some((e) => e.textContent === '十六張 · 一雀加中發白圈 · 底 30、台 10'), '等待室要寫出打多久');
  for (let hand = 0; hand < 400; hand++) {
    const n = r.host.hands; await run(3e6, () => over(r.host) && r.host.hands > n && settled(r)); assert.ok(over(r.host) && settled(r), '第 ' + hand + ' 局有人卡住');
    r.guests.forEach((g, i) => { assert.equal(g.view.roundWind, r.host.view.roundWind); assert.equal(g.view.progress, r.host.view.progress); assert.equal(g.view.roundOver, r.host.view.roundOver); if (seen[i].at(-1) !== g.view.roundWind) seen[i].push(g.view.roundWind); });
    if (r.host.view.roundOver) break;
    await run(1000, () => !over(r.host));
  }
  assert.ok(r.host.view.roundOver && r.guests.every((g) => g.view.ranking.length === 4)); assert.match(r.guests[0].view.progress, /白圈 · 換過 28\/28 莊/);
  for (const list of seen) assert.deepEqual(list, ['z1', 'z2', 'z3', 'z4', 'z5', 'z6', 'z7']);
  assert.equal(scores(r.guests[0].view), scores(r.host.view));
});

test('真人遲遲不決定要不要吃碰胡:時間到由電腦決定,牌局不會停住', async () => {
  let checked = 0;
  for (let i = 0; i < 30; i++) {
    const r = await room({ mute: true });              // 三個真人都不出手
    await run(6e5, () => r.host.game() && r.host.game().phase === 'claim' && r.guests.some((g) => g.view && g.view.myClaims));
    const g = r.host.game(); if (!g || g.phase !== 'claim') continue;
    const at = now, pc = g.pendingClaims; await run(13000, () => g.pendingClaims !== pc || g.phase !== 'claim');
    assert.ok(g.pendingClaims !== pc || g.phase !== 'claim', '10 秒後還卡在同一次詢問'); assert.ok(now - at <= 13000); checked++;
  }
  assert.ok(checked >= 10, '只測到 ' + checked + ' 次');
});

(async () => {
  const only = process.argv[2]; let bad = 0; const t0 = Date.now();
  for (const { name, fn } of tests) {
    if (only && !name.includes(only)) continue;
    try { await fn(); console.log('[PASS] ' + name); } catch (e) { bad++; console.error('[FAIL] ' + name + '\n' + (e.stack || e)); }
  }
  console.log(bad ? '\n' + bad + ' 項沒過' : '\n全部通過(' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒)');
  if (bad) process.exitCode = 1;
})();
