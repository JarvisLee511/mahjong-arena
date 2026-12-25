/* ============================================================
   開局,照真的牌桌走一遍:
     seats():四張風牌蓋著洗 → 擲骰決定誰先抓 → 逆時針輪流抓 → 照風位換座位
     deal() :洗牌 → 四家砌牌 → 擲骰 → 數人、數墩、開門 → 每次四張抓四輪 → 門牌 → 補花 → 理牌
   這裡只負責「演」。牌怎麼發、莊家是誰都由 game.js 先決定好,
   用 scriptOf() 變成劇本再照著演,所以連線的客人也能看同一場(只看得到自己的牌)。
   點一下桌面會加快,「跳過」直接到結果。
   ============================================================ */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const T = window.MJTable, V = window.MJView, MJ = window.MJ, GM = window.MJGame, SOUND = window.MJSound;
  const fx = (name) => SOUND && SOUND.fx(name);
  const STOP = { stop: true };                       // 按了跳過
  const WIND = { z1: '東', z2: '南', z3: '西', z4: '北' };
  const DEAL_N = 16;
  let run = null;                                    // 正在演的這一段

  // ---------- 共用的小工具 --------------------------------------
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const sleep = async (ms) => { if (run.skip) throw STOP; await T.wait(ms); if (run.skip) throw STOP; };
  function begin(kind, mode, canSkip) {
    if (run) throw new Error('opening already running');
    run = { kind, skip: false, canSkip, speed: mode === 'quick' ? 2 : 1, wake: null, relayout: null };
    run.over = new Promise((res) => { run.finish = res; });
    T.speed = run.speed;
    $('#app').classList.add('opening'); $('#app').classList.toggle('seating', kind === 'seats');
    const box = $('#opening'); box.replaceChildren();
    if (canSkip) { const b = el('button', 'skip', '跳過'); b.type = 'button'; b.addEventListener('click', skip); box.appendChild(b); }
  }
  function end() {
    $('#opening').replaceChildren(); $('#app').classList.remove('opening', 'seating');
    T.dice = []; T.speed = 1; const done = run.finish; run = null; done();
  }
  // 還在演就直接演完(下一段要開始了)
  async function stop() { while (run) { const p = run.over; skip(); await p; } }
  function skip() { if (!run) return; run.skip = true; if (run.wake) run.wake(); T.settle(); }
  // 旁白:陣列裡的字會變成金色粗體。say('莊家 ', ['阿明'], ' 擲骰')
  function say(...parts) {
    let s = $('#opening .op-say'); if (!s) { s = el('div', 'op-say'); s.setAttribute('role', 'status'); $('#opening').appendChild(s); }
    s.replaceChildren(...parts.map((p) => (Array.isArray(p) ? el('b', '', p[0]) : document.createTextNode(p))));
  }
  function mark(n, at) {                             // 數數用的圓圈數字
    const old = $('#opening .op-num'); if (old) old.remove();
    if (n == null) return;
    const e = el('div', 'op-num', n); e.style.left = at[0] + 'px'; e.style.top = at[1] + 'px'; $('#opening').appendChild(e);
  }
  const seatSpot = (pos) => { const f = T.frontOf(pos), p = T.project(f.x, 0.4, f.z); return [p[0], p[1]]; };
  // 等使用者點一下;ms 之後沒點就自動
  const prompt = (make, ms) => new Promise((resolve) => {
    let nodes = [], timer = null;
    const done = (v) => { clearTimeout(timer); nodes.forEach((n) => n.remove()); run.wake = null; run.redraw = null; resolve(v); };
    const draw = () => { nodes.forEach((n) => n.remove()); nodes = make(done); nodes.forEach((n) => $('#opening').appendChild(n)); };
    run.wake = () => done(null); run.redraw = draw; draw();
    timer = setTimeout(() => done(null), ms);
  });
  async function throwDice(values, pos, ask, z) {
    if (ask) {
      await prompt((done) => {
        const b = el('button', 'op-dice', '擲骰子'), p = T.project(0, 0, T.geo.center);
        b.type = 'button'; b.style.left = p[0] + 'px'; b.style.top = p[1] + 'px'; b.addEventListener('click', () => done(1)); return [b];
      }, 8000);
      if (run.skip) throw STOP;
    } else await sleep(420);
    fx('dice');
    await T.throwDice(values, pos, { z, onBounce: () => fx('die') });
    if (run.skip) throw STOP;
  }
  // 從 pos0 開始逆時針數 n 下
  async function countSeats(pos0, n) {
    for (let i = 1; i <= n; i++) {
      mark(i, seatSpot((pos0 + i - 1) & 3)); fx('tick');
      await sleep(i === n ? 520 : n > 9 && i > 3 && i < n - 2 ? 95 : 150);
    }
  }

  // ============================================================
  //  抓位
  //  o = { draw, people:[{name,bust}](照人), me(哪個人是我), skippable,
  //        pick(人, choose) → Promise<{ index, tile }>;choose() 讓使用者點一張,回傳第幾張 }
  // ============================================================
  async function seats(o) {
    const d = o.draw, mode = o.mode || V.openingMode(), mine = d.at.indexOf(o.me);
    const posAt = (k) => (k - mine + 4) & 3;         // 實體位置 → 螢幕方位
    const wind = [], where = d.at.reduce((m, person, k) => { m[person] = posAt(k); return m; }, []);
    const left = new Set([0, 1, 2, 3]), taken = {};  // 還蓋著的牌、人 → 第幾張
    const name = (person) => o.people[person].name;
    const settled = () => {                          // 抓完之後每個人坐哪個方位
      const e = o.people.map((_, p) => wind.indexOf('z1') === p);
      const w = wind.map((t) => +t[1] - 1), me = w[o.me];
      return { pos: w.map((x) => (x - me + 4) & 3), east: e.indexOf(true) };
    };
    begin('seats', mode, o.skippable !== false);
    V.reset(); T.clear(); window.MJChars.clearMoods();
    const tag = (pos, person) => { $((pos ? '#plate' + pos : '#myBar') + ' .wind').textContent = WIND[wind[person]] || ''; };
    const put = (person, pos) => {
      const p = o.people[person], root = pos ? '#plate' + pos : '#myBar';
      if (pos) V.person(pos, p.bust, 'normal');
      $(root + ' .name').textContent = p.name; $(root + ' .dealer-tag').textContent = ''; tag(pos, person);
    };
    d.at.forEach((person, k) => put(person, posAt(k)));

    const g = () => T.geo, W = 1.5, L = 2.05;
    const spot = (i) => ({ x: (i - 1.5) * 1.95, y: 0.2, z: g().botRows[0].z, yaw: 0, tilt: 180, w: W, l: L, t: 0.4 });
    const front = (pos) => Object.assign({}, T.frontOf(pos), { w: W, l: L, t: 0.4 });
    run.relayout = () => {
      for (const i of left) { const t = T.tiles.get('s' + i); if (t) t.pose = spot(i); }
      for (const p of Object.keys(taken)) { const t = T.tiles.get('s' + taken[p]); if (t) t.pose = front(where[p]); }
      if (run.redraw) run.redraw();
    };
    const auto = async () => {                       // 跳過:剩下的人直接抓(pick 回傳空的 = 不用抓了)
      for (const person of d.order) if (taken[person] == null) {
        const r = await o.pick(person, async () => [...left][Math.floor(Math.random() * left.size)]);
        if (!r) return;
        left.delete(r.index); taken[person] = r.index; wind[person] = r.tile;
      }
    };
    try {
      if (mode === 'off') throw STOP;
      say('拿東、南、西、北四張,', ['抓位'], '決定誰坐哪裡');
      ['z1', 'z2', 'z3', 'z4'].forEach((t, i) => { const p = spot(i); T.set('s' + i, t, Object.assign(p, { tilt: 0 })); });
      T.kick(); await sleep(mode === 'quick' ? 500 : 1300);
      for (let i = 0; i < 4; i++) { const t = T.tiles.get('s' + i); T.tween(t, t.pose, { to: spot(i), dur: 260, arc: 1, delay: i * 50 }); }
      fx('flip'); await sleep(440);
      say('蓋起來洗一洗');
      for (let i = 0; i < 4; i++) T.tiles.get('s' + i).face = null;
      for (let k = 0; k < (mode === 'quick' ? 2 : 4); k++) {
        const to = MJ.shuffle([0, 1, 2, 3]);
        to.forEach((s, i) => { const t = T.tiles.get('s' + i); T.tween(t, t.pose, { to: Object.assign(spot(s), { yaw: t.pose.yaw + (Math.random() < 0.5 ? 180 : -180), z: spot(s).z + (i % 2 ? 0.5 : -0.5) }), dur: 230 }); });
        fx('stack'); await sleep(235);
      }
      for (let i = 0; i < 4; i++) { const t = T.tiles.get('s' + i); T.tween(t, t.pose, { to: spot(i), dur: 200 }); }
      await sleep(260);

      const who = d.at[d.thrower], sum = GM.diceSum(d.dice);
      say([name(who)], who === o.me ? ',請擲骰' : ' 擲骰');
      await throwDice(d.dice, posAt(d.thrower), who === o.me && o.skippable !== false, (g().topRows[0].z + g().topRows[1].z) / 2);
      say(d.dice.join(' + ') + ' = ', [sum + ' 點'], ',從 ', [name(who)], ' 開始逆時針數');
      await sleep(620); await countSeats(posAt(d.thrower), sum);
      say('數到 ', [name(d.order[0])], ',', [name(d.order[0])], ' 先抓'); await sleep(760);
      mark(null); T.dice = [];

      for (const person of d.order) {
        const own = person === o.me;
        say(own ? '輪到你,點一張牌' : '輪到 ', ...(own ? [] : [[name(person)], ' 抓']));
        const choose = () => prompt((done) => [...left].map((i) => {
          const b = el('button', 'op-tile'), p = spot(i), a = T.project(p.x - W / 2, 0.4, p.z + L / 2), c = T.project(p.x + W / 2, 0, p.z - L / 2);
          b.type = 'button'; b.setAttribute('aria-label', '抓第 ' + (i + 1) + ' 張');
          Object.assign(b.style, { left: a[0] - 3 + 'px', top: a[1] - 3 + 'px', width: c[0] - a[0] + 6 + 'px', height: c[1] - a[1] + 6 + 'px' });
          b.addEventListener('click', () => done(i)); return b;
        }), 12000).then((i) => (i == null ? [...left][Math.floor(Math.random() * left.size)] : i));
        if (!own) await sleep(480);
        const r = await o.pick(person, choose);
        if (!r) throw STOP;
        left.delete(r.index); taken[person] = r.index; wind[person] = r.tile;
        if (run.skip) throw STOP;
        const t = T.tiles.get('s' + r.index), to = front(where[person]);
        T.tween(t, t.pose, { to: Object.assign({}, to, { tilt: 180 }), dur: 260, arc: 0.8, next: { to, face: r.tile, dur: 190, arc: 0.6 } });
        fx('flip'); await sleep(500); tag(where[person], person);
        say([name(person)], ' 抓到 ', [WIND[r.tile] + '風']); await sleep(own ? 800 : 520);
      }

      const s = settled();
      say(['抓到東風的坐東位'], ',其他人照南、西、北逆時針坐'); await sleep(900);
      const moving = [1, 2, 3].filter((pos) => s.pos[where.indexOf(pos)] !== pos);
      moving.forEach((pos) => { $('#who' + pos).classList.add('leave'); $('#plate' + pos).classList.add('leave'); });
      if (moving.length) {
        await sleep(300);
        o.people.forEach((_, p) => { if (where[p] === s.pos[p]) return; const t = T.tiles.get('s' + taken[p]); T.tween(t, t.pose, { to: front(s.pos[p]), dur: 420, arc: 1.2 }); });
        o.people.forEach((_, p) => { if (where[p] !== s.pos[p]) { put(p, s.pos[p]); $('#plate' + s.pos[p]).classList.remove('leave'); const w = $('#who' + s.pos[p]); w.classList.remove('leave'); w.classList.add('come'); } where[p] = s.pos[p]; });
        fx('stack'); await sleep(620);
      }
      if (s.east === o.me) say('你坐 ', ['東位'], ',由你擲骰起莊');
      else say('你坐 ', [WIND[wind[o.me]] + '位'], ',東位 ', [name(s.east)], ' 擲骰起莊');
      await sleep(1300);
    } catch (e) {
      if (e !== STOP) { end(); throw e; }
      await auto();
    }
    if (wind.filter(Boolean).length === 4) { const s = settled(); o.people.forEach((_, p) => put(p, s.pos[p])); }
    document.querySelectorAll('.who,.plate').forEach((w) => w.classList.remove('leave', 'come'));
    T.clear(); end();
  }

  // ============================================================
  //  發牌的劇本
  // ============================================================
  // 給座位 seat 看的版本:別家拿到什麼牌只留張數,花牌大家都看得到
  function scriptOf(game, seat, thrower) {
    return {
      first: game.firstHand, thrower, dealer: game.dealerIndex, dice: game.dice.slice(), owner: game.wallOwner, open: game.wallOpen, swap: game.swapMode,
      steps: game.dealLog.map((s) => ({ t: s.t, p: s.p, n: s.tiles.length, tiles: s.p === seat ? s.tiles.slice() : null, flowers: s.flowers ? s.flowers.slice() : null })),
    };
  }

  // 開門的骰子擲出豹子、全紅、順子(這桌有開才算)。回傳 [前面, 擲出什麼, 後面],沒有就是 null
  function luckOf(dice, house) {
    const r = MJ.diceRule(dice, house), what = r.items.map((x) => x.name.replace('骰子', '')), effect = r.items.map((x) => '加 ' + x.tai + ' 台');
    if (r.times > 1) { what.unshift('豹子'); effect.push('輸贏乘 ' + r.times); }
    return what.length ? ['擲出', what.join('、'), ',這一局' + effect.join('、')] : null;
  }

  // o = { script, view(發完牌的畫面), ask(輪到我擲骰時要不要讓我按), skippable }
  async function deal(o) {
    const sc = o.script, v = o.view, my = v.mySeat, mode = o.mode || V.openingMode(), posOf = (p) => (p - my + 4) & 3;
    let luck = luckOf(sc.dice, v.house);             // 還沒講過的
    const name = (p) => v.players[p].name;
    const players = v.players.map((p) => Object.assign({}, p, { flowers: [], melds: [], discards: [], declared: false }));
    const before = (dealer, streak) => Object.assign({}, v, { phase: 'deal', turn: -1, dealerIndex: dealer, streak, players, dice: null, result: null, locked: null, furiten: false });
    begin('deal', mode, o.skippable !== false);
    V.reset(); T.clear(); window.MJChars.clearMoods();
    const table = (dealer, streak) => { const b = before(dealer, streak); V.drawPlates(b); V.drawBar(b); V.drawPill(b); };
    table(sc.first ? -1 : sc.dealer, sc.first ? 0 : v.streak);         // 起莊之前還沒有莊家
    const hands = [0, 0, 0, 0], total = DEAL_N + (sc.dealer === my && !sc.swap ? 1 : 0), mine = Array(total).fill(null);
    const shown = [0, 0, 0, 0];                      // 每個方位亮出幾張花了
    const side = (pos) => ({ n: DEAL_N + (pos === posOf(sc.dealer) && !sc.swap ? 1 : 0), drawn: false, m: 0, f: shown[pos] });
    const placeOf = (key) => {                       // 手牌、花擺在哪裡
      const [a, b] = key.split(':');
      return key[0] === 'h' ? T.handPose(+a[1], +b, side(+a[1])) : key[0] === 'f' ? T.flowerPose(+a[1], +b, side(+a[1])) : null;
    };
    run.relayout = () => {                           // 轉螢幕:把已經在桌上的牌擺到新位置
      for (const [key, t] of [...T.tiles]) {
        const [a, b] = key.split(':');
        if (key[0] === 'w') t.pose = T.wallPose(my, +a.slice(1), +b);
        else if (key[0] === 't') T.tiles.delete(key);
        else if (placeOf(key)) { t.pose = placeOf(key); t.hide = false; }
      }
      if (run.redraw) run.redraw();
    };
    try {
      if (mode === 'off') throw STOP;
      V.setDealtHand(mine);
      if (mode === 'full') { await mix(); await build(my); } else { for (let k = 0; k < GM.RING; k++) for (const y of [0, 1]) T.set('w' + k + ':' + y, null, T.wallPose(my, k, y)); T.kick(); await sleep(200); }

      // 擲骰:起莊那一把由東位擲,之後每局莊家擲
      const sum = GM.diceSum(sc.dice), start = posOf(sc.thrower), own = sc.thrower === my;
      say(sc.first ? '東位 ' : '莊家 ', [name(sc.thrower)], own && o.ask ? ',請擲骰' : ' 擲骰');
      await throwDice(sc.dice, start, own && o.ask);
      if (luck) { say(luck[0], [luck[1]], luck[2]); luck = null; fx('kong'); await sleep(mode === 'quick' ? 2600 : 1700); }
      say(sc.dice.join(' + ') + ' = ', [sum + ' 點'], sc.first ? ',數出第一個莊家' : ',數出從誰面前開門');
      await sleep(620); await countSeats(start, sum);
      if (sc.first) { table(sc.dealer, 0); say([name(sc.dealer)], ' 起莊,也在莊家面前開門'); } else say('從 ', [name(sc.owner)], ' 面前開門');
      await sleep(760);
      await openWall(sc, my, sum, name);
      T.dice = [];

      // 抓牌:每次兩墩四張,逆時針輪四輪
      let front = 0, back = 0, turn = 0;
      const steps = sc.steps, pass = Math.round(210 / (mode === 'quick' ? 1.2 : 1));
      const take = (key) => { const t = T.tiles.get(key); T.tiles.delete(key); return t ? t.pose : T.wallPose(my, 0, 0); };
      const give = (p, from, code, delay, slot) => {  // 一張牌從牌山到某家手上
        const pos = posOf(p);
        if (pos === 0) {
          T.fly(code, from, [{ to: T.screenPose(V.slotRect(slot, total), 90, 0), dur: 270, arc: 1.3, delay, done: () => { if (!run) return; mine[slot] = code; V.setDealtHand(mine); } }]);
        } else {
          const t = T.set('h' + pos + ':' + slot, null, from);
          T.tween(t, from, { to: T.handPose(pos, slot, side(pos)), dur: 270, arc: 1.2, delay });
        }
      };
      for (const st of steps) {
        if (st.t === 'block') {
          if (turn % 4 === 0) say('每人每次拿兩墩四張,', ['第 ' + (turn / 4 + 1) + ' 輪'], '(共四輪)');
          for (let k = 0; k < st.n; k++) give(st.p, take(T.wallKey(sc.open, front++)), st.tiles && st.tiles[k], k * 22, hands[st.p]++);
          turn++; fx('deal'); await sleep(turn % 4 ? pass : pass + 90);
        } else if (st.t === 'door') {
          say('莊家 ', [name(st.p)], ' 多拿一張:', ['門牌']); await sleep(260);
          give(st.p, take(T.wallKey(sc.open, front++)), st.tiles && st.tiles[0], 0, hands[st.p]++);
          fx('deal'); await sleep(560);
        } else await flowerStep(st);
      }
      say(sc.swap ? '理牌,準備換三張' : '理牌,莊家先打'); await sleep(420);

      // 補花:花亮出來、擺到自己面前的桌上,再從牌尾補
      async function flowerStep(st) {
        const pos = posOf(st.p), n = st.flowers.length, had = shown[pos], slots = [];
        say([name(st.p)], ' 補花:', [st.flowers.map(MJ.tileName).join('')]);
        if (pos === 0) { V.setDealtHand(mine, true); st.flowers.forEach((f) => { const i = mine.findIndex((t, k) => t === f && !slots.includes(k)); slots.push(i); }); await sleep(420); } else for (let i = 0; i < n; i++) slots.push(hands[st.p] - 1 - i);
        const from = slots.map((slot) => {
          if (pos === 0) { mine[slot] = null; return T.screenPose(V.slotRect(slot, total), 90, 0); }
          const key = 'h' + pos + ':' + slot, t = T.tiles.get(key); T.tiles.delete(key); return t ? t.pose : T.frontOf(pos);
        });
        shown[pos] += n;
        for (const [key, t] of T.tiles) {            // 多了花:同一排的牌讓出位置
          const to = +key[1] === pos && placeOf(key);
          if (to && Math.abs(to.x - t.pose.x) > 0.02) T.tween(t, t.pose, { to, dur: 200 });
        }
        st.flowers.forEach((f, i) => {
          const show = T.frontOf(pos), key = 'f' + pos + ':' + (had + i), place = T.set(key, f, placeOf(key), { hide: true });
          show.x += (i - (n - 1) / 2) * 1.35;
          if (pos === 0) show.z = T.geo.botRows[0].z;    // 讓開旁白
          T.fly(f, from[i], [{ to: show, dur: 260, arc: 0.9, delay: i * 60 }, { to: place.pose, dur: 240, delay: 330, arc: 0.5, done: () => { place.hide = false; } }]);
        });
        if (pos === 0) V.setDealtHand(mine);
        fx('flip'); await sleep(620);
        for (let i = 0; i < st.n; i++) give(st.p, take(T.wallKey(sc.open, T.tailIndex(back++))), st.tiles && st.tiles[i], i * 60, slots[i]);
        if (st.n) { fx('deal'); await sleep(360 + st.n * 60); }
      }
    } catch (e) { if (e !== STOP) { end(); throw e; } }
    T.settle(); end();
    if (luck) V.toast(luck.join(''), 2600);          // 沒看開局動畫的人也要知道
  }

  // 洗牌:144 張在桌上攪
  async function mix() {
    say('洗牌');
    const g = T.geo, zc = (g.botWallZ + g.topWallZ) / 2, rx = g.xWall - 0.8, rz = (g.topWallZ - g.botWallZ) / 2 - 0.6;
    const list = MJ.shuffle(MJ.buildWall()).map((face, i) => {
      const r = Math.sqrt((i + 0.5) / 144), a = i * 2.39996;
      const at = (r1, a1, tilt, yaw) => ({ x: Math.cos(a1) * r1 * rx, y: g.wallT * (0.5 + (i % 3) * 0.55), z: zc + Math.sin(a1) * r1 * rz, yaw, tilt, w: g.wallW * 0.98, l: g.wallL, t: g.wallT });
      return { t: T.set('x' + i, face, at(r, a, i % 3 ? 0 : 180, Math.random() * 360)), r, a, at };
    });
    T.kick(); await sleep(420);
    for (let k = 0; k < 4; k++) {
      list.forEach((e) => {
        e.a += (0.75 + Math.random() * 0.5) * (e.r < 0.55 ? -1 : 1);
        const r = Math.min(1, Math.max(0.08, e.r + (Math.random() - 0.5) * 0.3)), from = e.t.pose;
        T.tween(e.t, from, { to: e.at(r, e.a, k < 1 ? from.tilt : 180, from.yaw + (Math.random() - 0.5) * 200), dur: 400, ease: k === 3 ? 'out' : 'linear' });
      });
      fx('mix'); await sleep(402);
    }
  }
  // 砌牌:四家同時,從自己的左手邊往右一墩一墩疊
  async function build(my) {
    say('四家各砌 18 墩,每墩兩張');
    const from = [...T.tiles].filter(([k]) => k[0] === 'x').map(([k, t]) => { T.tiles.delete(k); return t.pose; });
    // 離哪一面近就給哪一面,看起來才像每個人把面前的牌收好
    const side = (p) => { const g = T.geo, zc = (g.botWallZ + g.topWallZ) / 2, ax = p.x / g.xWall, az = (p.z - zc) / ((g.topWallZ - g.botWallZ) / 2); return Math.abs(ax) > Math.abs(az) ? (ax > 0 ? 1 : 3) : (az > 0 ? 2 : 0); };
    const pile = [[], [], [], []], rest = [];
    from.forEach((p) => { const s = side(p); (pile[s].length < GM.SIDE * 2 ? pile[s] : rest).push(p); });
    for (let seat = 0; seat < 4; seat++) {
      const pos = (seat - my + 4) & 3, start = GM.ringStart(seat);
      while (pile[pos].length < GM.SIDE * 2) pile[pos].push(rest.pop());
      for (let i = 0; i < GM.SIDE; i++) for (const layer of [0, 1]) {
        const k = start + GM.SIDE - 1 - i, to = T.wallPose(my, k, layer), a = pile[pos].pop();
        const t = T.set('w' + k + ':' + layer, null, to);
        T.tween(t, Object.assign({}, a, { tilt: 180 }), { to, dur: 330, arc: 0.7, ease: 'out', delay: i * 34 + layer * 420 + Math.random() * 40 });
      }
    }
    for (let i = 0; i < 6; i++) { fx('stack'); await sleep(200); }
    await sleep(240);
  }
  // 從開門那一家的右手邊數墩,數完的下一墩開始拿
  async function openWall(sc, my, sum, name) {
    const start = GM.ringStart(sc.owner), lit = [];
    say('從 ', [name(sc.owner)], ' 右手邊數 ', [sum + ' 墩'], ',下一墩開始拿');
    for (let i = 1; i <= sum; i++) {
      const k = (start + i - 1) % GM.RING, p = T.wallPose(my, k, 1);
      const at = p.yaw === 0 ? T.project(p.x, 0, p.z - 1.15) : T.project(p.x, p.y + 0.9, p.z);     // 自己這面數在牌山下面,才不會被旁白擋住
      for (const y of [0, 1]) { const t = T.tiles.get('w' + k + ':' + y); if (t) { t.lit = true; lit.push(t); } }
      T.redraw(); mark(i, at); fx('tick');
      await sleep(i === sum ? 480 : 85);
    }
    mark(null);
    // 開一道縫:數過的往回推一點
    const same = Math.floor(sc.open / GM.SIDE) === Math.floor(start / GM.SIDE);
    if (same) for (let k = sc.open; k < start + GM.SIDE; k++) for (const y of [0, 1]) { const t = T.tiles.get('w' + k + ':' + y); if (t) T.tween(t, t.pose, { to: T.wallPose(my, k, y, 0.3), dur: 200 }); }
    fx('stack'); await sleep(300);
    lit.forEach((t) => { t.lit = false; }); T.redraw();
  }

  // ---------- 尺寸變了、點桌面加快 -------------------------------
  function onLayout() { if (run && T.geo) { T.settle(); if (run && run.relayout) run.relayout(); T.redraw(); } }
  $('#app').addEventListener('pointerdown', (e) => { if (run && run.canSkip && !e.target.closest('button,.panel')) T.speed = run.speed * 3; });

  window.MJOpening = { seats, deal, scriptOf, skip, stop, onLayout, wake() { if (run && run.wake) run.wake(); }, get busy() { return !!run; } };
})();
