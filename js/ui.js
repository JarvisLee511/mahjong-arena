/* ============================================================
   牌桌畫面(單機、房主、客人共用)
   renderView(view, handlers) 把一個「以我為視角」的畫面畫出來:
     · 桌子、牌山、別家的牌、牌河、骰子 → table3d.js(canvas)
     · 自己的手牌、名牌、人物、按鈕、結算 → 這裡(DOM)
   開局的抓位、擲骰、砌牌、抓牌 → opening.js
   ============================================================ */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const T = window.MJTable, MJ = window.MJ;
  const WIND = { z1: '東', z2: '南', z3: '西', z4: '北' };
  const calm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };     // 系統設定要求少一點動畫

  // ---------- 使用者的偏好(存在這台裝置) -----------------------
  const PREF_KEY = 'mj_prefs';
  const stored = (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {}; } catch (e) { return {}; } })();
  const prefs = Object.assign({ felt: 'red', opening: 'full', tap: 'two' }, stored);
  // 開局動畫演多長。系統要求減少動畫時就不演,除非使用者自己在選單選過
  const openingMode = () => (calm.matches && !stored.opening ? 'off' : prefs.opening);
  function setPref(key, value) {
    prefs[key] = stored[key] = value;
    try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) {}
  }

  // ============================================================
  //  尺寸:手牌排滿螢幕寬,其他東西照它排
  // ============================================================
  let box = null;                       // 最近一次算出來的尺寸
  const RATIO = 1.5, UNITS = 17.75;     // 牌高/牌寬;一整排 = 17 張 + 摸牌間隔 + 兩側留白
  function measure() {
    const vv = window.visualViewport, css = getComputedStyle(document.documentElement);
    const inset = (k) => parseFloat(css.getPropertyValue(k)) || 0;
    const w = window.innerWidth, h = Math.round(vv ? vv.height : window.innerHeight);
    const safeL = inset('--safe-left'), safeR = inset('--safe-right'), safeB = inset('--safe-bottom');
    const usable = Math.max(280, w - safeL - safeR);
    const u = clamp(Math.min(usable / 844, h / 390), 0.76, 1.75);
    const tw = Math.min((usable - 6) / UNITS, h * 0.205 / RATIO, 80), th = Math.round(tw * RATIO);
    const bar = Math.round(Math.max(21 * u, 18, safeB + 3)), band = Math.round(clamp(50 * u, 46, 76));
    const rackTop = h - bar - th - 1, bandTop = rackTop - Math.round(th * 0.11) - band;
    return { w, h, safeL, safeR, safeB, usable, u, tw, th, bar, band, rackTop, bandTop, top: vv ? Math.round(vv.offsetTop) : 0 };
  }
  function layout(force) {
    const b = measure(), same = box && ['w', 'h', 'safeL', 'safeR', 'safeB', 'top'].every((k) => box[k] === b[k]);
    if (same && !force) return false;
    box = b;
    const s = document.documentElement.style, px = (k, v) => s.setProperty(k, (Math.round(v * 100) / 100) + 'px');
    px('--app-h', b.h); px('--app-top', b.top); px('--tw', b.tw); px('--th', b.th);
    px('--bar', b.bar); px('--band', b.band); px('--rack-top', b.rackTop); px('--band-top', b.bandTop);
    s.setProperty('--u', b.u.toFixed(3));
    if (T.ready) {
      T.layout({ w: b.w, h: b.h, rackTop: b.rackTop, bandTop: b.bandTop, safeL: b.safeL, safeR: b.safeR });
      placePeople();
    }
    if (window.MJOpening) window.MJOpening.onLayout();
    if (cur) refresh();
    return true;
  }
  // 背景、人物、名牌:跟著桌子的邊緣走
  function placePeople() {
    const g = T.geo, b = box; if (!g) return;
    const s = document.documentElement.style, px = (k, v) => s.setProperty(k, (Math.round(v * 10) / 10) + 'px');
    const rim = T.project(-g.hw - 0.95, 0.42, g.D + 0.85);
    const size = clamp(g.E * 0.52, 92 * b.u, 210), topSize = clamp(g.yFar * 1.06, 74, 230);
    px('--far-y', g.yFar); px('--far-x', rim[0] - b.safeL); px('--who', size); px('--who-top', topSize);
    px('--who-y', g.yFar + g.E * 0.40); px('--who-top-y', rim[1] + 6);
    const sceneH = Math.max(g.yFar + g.E * 0.62, 180);
    px('--scene-h', sceneH);
  }

  // ============================================================
  //  牌
  // ============================================================
  function tileEl(t, cls, tag) {
    const d = el(tag || 'div', 'tile' + (cls ? ' ' + cls : ''));
    d.innerHTML = window.MJArt.face(t);
    d.dataset.tile = t;
    return d;
  }
  const backTile = (cls) => el('div', 'tile back' + (cls ? ' ' + cls : ''));
  function meldEl(m) {                               // 一組吃碰槓:第四張疊在中間那張上面
    const g = el('div', 'meld');
    const an = m.type === 'kong' && m.subtype === 'an';
    const faces = m.hidden ? [null, null, null, null] : m.tiles;
    faces.forEach((t, i) => {
      const shut = !t || (an && i < 3);              // 自己的暗槓:下面三張蓋著,上面那張打開
      const e = shut ? backTile() : tileEl(t);
      if (i === 3) e.classList.add('on-top');
      g.appendChild(e);
    });
    return g;
  }

  // ============================================================
  //  畫面
  // ============================================================
  let cur = null, handlers = {}, selected = null, readyMode = false, swapPick = new Set(), swapKey = null;
  let clickedRect = null, going = null, myTurnSince = 0, lastTurnKey = '';
  const posOf = (v, p) => ((p - v.mySeat) + 4) & 3;
  const signed = (n) => (n > 0 ? '+' : '') + n;
  // 風位是抓位時抓到的,整場不變;莊家另外用「莊」標
  const windOf = (v, p) => WIND[MJ.SEAT_WIND[((p - (v.east || 0)) + 4) & 3]];
  const dealerTag = (v, p) => (p === v.dealerIndex ? '莊' + (v.streak ? '連' + v.streak : '') : '');
  // 開門的骰子有沒有帶來什麼(豹子、骰規有開才算)。['豹子 ×3', '全紅 +1 台']
  const diceWords = (dice, house) => { const r = MJ.diceRule(dice, house); return (r.times > 1 ? ['豹子 ×' + r.times] : []).concat(r.items.map((x) => x.name.replace('骰子', '') + ' +' + x.tai + ' 台')); };

  function renderView(v, h, opts) {
    opts = opts || {};
    handlers = h || {};
    const prev = cur;
    const swapNow = v.phase === 'swap' && v.swap ? v.mySeat + ':' + v.swap.round : null;
    if (swapNow !== swapKey) { swapPick.clear(); swapKey = swapNow; }
    const turnKey = v.phase + ':' + v.turn + ':' + v.wall;
    if (turnKey !== lastTurnKey) { lastTurnKey = turnKey; if (v.phase === 'act' && v.turn === v.mySeat) myTurnSince = performance.now(); }
    if (!(v.phase === 'act' && v.turn === v.mySeat)) readyMode = false;
    if (selected && !handKeys(v).some((k) => k.key === selected)) selected = null;
    // 自己剛打出去的牌:從它原來的位置飛出去
    let from = clickedRect; clickedRect = null;
    if (prev && !from) {
      const a = prev.players[prev.mySeat].discards.length, b = v.players[v.mySeat].discards;
      if (b.length === a + 1) { const e = $(`#myHand .tile[data-tile="${b[b.length - 1]}"]`); if (e) from = e.getBoundingClientRect(); }
    }
    cur = v;
    if (v.phase === 'over' && v.review && v.result) v.reveal = revealOf(v);
    $('#app').classList.toggle('reveal', v.phase === 'over');
    drawPlates(v);
    const nodes = drawRack(v, prev);
    drawActs(v); drawHint(v); drawBar(v); drawPill(v); drawClock(v);
    if (!T.ready || !T.geo) return;
    if (opts.instant || calm.matches) { T.show(v); return; }
    const top = box.top;
    const rel = (r) => r && { left: r.left, top: r.top - top, width: r.width, height: r.height };
    const land = nodes.meld && (nodes.meld.querySelector('.on-top') || nodes.meld.children[1]);   // 吃碰來的牌落在中間,槓的落在上面
    const time = T.update(v, {
      from: rel(from), drawn: rel(nodes.drawn && nodes.drawn.getBoundingClientRect()),
      meld: rel(land && land.getBoundingClientRect()),
    });
    const late = (e, ms) => { if (e && ms > 0) { e.style.setProperty('--late', Math.round(ms / T.speed) + 'ms'); e.classList.add('arrive'); } };
    if (nodes.newDraw) late(nodes.drawn, time.draw - 30);
    if (nodes.newMeld) late(nodes.meld, time.act - 60);
    return time.total / T.speed;                     // 這一步要演多久(毫秒)
  }
  // 尺寸、選牌、設定改變:同一個畫面重畫,不演動畫
  function refresh() { if (cur) { const v = cur; drawPlates(v); drawRack(v, v); drawActs(v); drawHint(v); drawBar(v); drawPill(v); drawClock(v); } }

  // 結束時四家攤牌
  function revealOf(v) {
    const r = v.result, out = {};
    v.review.forEach((pl, p) => {
      const hand = pl.hand.slice(), won = r.type === 'win' && r.winners.some((w) => w.player === p);
      let win = null;
      if (won && r.winTile) win = r.winTile;
      else if (won && r.selfDraw && v.winDrawn && hand.includes(v.winDrawn)) { hand.splice(hand.lastIndexOf(v.winDrawn), 1); win = v.winDrawn; }
      out[p] = { hand, win };
    });
    return out;
  }

  // ---------- 三家的人物與名牌 -----------------------------------
  const bustNow = {};
  function person(pos, id, mood) {                   // 螢幕方位 pos 坐著誰、什麼表情
    const key = id + mood; if (bustNow[pos] === key) return;
    bustNow[pos] = key; $('#who' + pos + ' .fig').innerHTML = window.MJBusts.svg(id, mood);
  }
  function drawPlates(v) {
    for (const p of [0, 1, 2, 3]) {
      const pos = posOf(v, p); if (!pos) continue;
      const sp = v.players[p], who = $('#who' + pos), plate = $('#plate' + pos);
      const mood = window.MJChars.moodOf(p) || (v.phase === 'act' && v.turn === p ? 'think' : 'normal');
      person(pos, sp.bust || window.MJChars.bustOf(sp.name, p), mood);
      who.classList.toggle('turn', v.turn === p && (v.phase === 'act'));
      who.classList.toggle('ready', !!sp.declared);
      plate.classList.toggle('turn', v.turn === p && v.phase === 'act');
      plate.classList.toggle('off', !!sp.away);
      setText(plate, '.wind', windOf(v, p));
      setText(plate, '.name', sp.name);
      setText(plate, '.dealer-tag', dealerTag(v, p));
      setText(plate, '.score', signed(sp.score));
    }
  }
  const setText = (root, sel, txt) => { const e = root.querySelector(sel); if (e.textContent !== txt) e.textContent = txt; };

  // ---------- 自己的手牌 ----------------------------------------
  function handKeys(v) {                             // [{ key, t, drawn }],摸到的牌放最右邊、隔開
    const list = (v.myHand || []).slice(), out = [], seen = {};
    let drawn = null;
    const mine = v.phase === 'act' && v.turn === v.mySeat;
    if (mine && v.myDrawn) { const i = list.lastIndexOf(v.myDrawn); if (i >= 0) drawn = list.splice(i, 1)[0]; }
    for (const t of list) { const n = seen[t] = (seen[t] || 0) + 1; out.push({ key: t + '#' + n, t, drawn: false }); }
    if (drawn) out.push({ key: drawn + '#d', t: drawn, drawn: true });
    return out;
  }
  function handTile(t) { const e = tileEl(t, '', 'button'); e.type = 'button'; e.setAttribute('aria-label', MJ.tileName(t)); return e; }
  function drawRack(v, prev) {
    const melds = $('#myMelds'), hand = $('#myHand'), me = v.players[v.mySeat];
    const sig = JSON.stringify(me.melds || []);
    const newMeld = prev && prev !== v && (me.melds || []).length > (prev.players[prev.mySeat].melds || []).length;
    if (melds.dataset.sig !== sig) { melds.dataset.sig = sig; melds.replaceChildren(...(me.melds || []).map(meldEl)); }

    const swapping = v.phase === 'swap' && v.swap && !v.swap.done;
    const mine = !sent && v.phase === 'act' && v.turn === v.mySeat && !!v.myActions && v.myActions.some((a) => a.type === 'discard');
    const legal = new Set((v.myActions || []).filter((a) => a.type === 'discard').map((a) => a.tile));
    const keep = new Set(v.readyTiles || []);       // 打出去就聽牌的牌
    const limited = mine && (v.readyPending || v.locked || readyMode);
    const allowed = (t) => (readyMode && !v.readyPending ? keep.has(t) : legal.has(t));
    const claim = new Set();                        // 可以拿來吃碰槓的牌
    if (v.myClaims && v.claimTile) for (const o of v.myClaims) {
      if (o.type === 'pung' || o.type === 'kong') claim.add(v.claimTile);
      else if (o.type === 'chow') o.tiles.forEach((t) => { if (t !== v.claimTile) claim.add(t); });
    }

    const list = handKeys(v), pool = new Map(), spare = new Map(), oldX = new Map();
    for (const e of [...hand.children]) {
      oldX.set(e, e.offsetLeft); pool.set(e.dataset.key, e);
      if (!spare.has(e.dataset.tile)) spare.set(e.dataset.tile, []);
      spare.get(e.dataset.tile).push(e);
    }
    const used = new Set(), nodes = { drawn: null, meld: melds.lastElementChild, newMeld, newDraw: false };
    const order = list.map((it) => {
      let e = pool.get(it.key);
      if (!e || used.has(e)) e = (spare.get(it.t) || []).find((x) => !used.has(x) && !list.some((o) => o.key === x.dataset.key));
      const fresh = !e;
      if (fresh) e = handTile(it.t);
      used.add(e);
      e.dataset.key = it.key;
      const can = mine && (!limited || allowed(it.t));
      e.className = 'tile' + (it.drawn ? ' drawn' : '') + ((swapping ? swapPick.has(it.key) : selected === it.key || (sent && going === it.key)) ? ' up' : '')
        + (claim.has(it.t) ? ' flash' : '') + (limited ? (can ? ' pick' : ' dim') : '')
        + (mine && !limited && !v.locked && keep.has(it.t) ? ' tenpai' : '');
      e.onclick = () => tapTile(it.key, it.t, e);
      if (it.drawn) { nodes.drawn = e; nodes.newDraw = fresh || !oldX.has(e) || (prev && prev !== v && prev.wall !== v.wall); }
      return e;
    });
    [...hand.children].forEach((e) => { if (!used.has(e)) e.remove(); });
    order.forEach((e, i) => { if (hand.children[i] !== e) hand.insertBefore(e, hand.children[i] || null); });
    if (!calm.matches) for (const e of order) {     // 位置變了就滑過去(理牌)
      const was = oldX.get(e); if (was == null || e.classList.contains('drawn')) continue;
      const dx = was - e.offsetLeft;
      if (Math.abs(dx) > 1 && e.animate) e.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 190, easing: 'cubic-bezier(.2,.7,.3,1)', composite: 'add' });
    }
    return nodes;
  }

  function tapTile(key, t, e) {
    const v = cur; if (!v || sent) return;
    if (v.phase === 'swap' && v.swap && !v.swap.done) {
      if (swapPick.has(key)) swapPick.delete(key); else if (swapPick.size < 3) swapPick.add(key);
      refresh(); return;
    }
    const mine = v.phase === 'act' && v.turn === v.mySeat && v.myActions;
    const ready = readyMode && !v.readyPending;
    const can = mine && (ready ? (v.readyTiles || []).includes(t) : v.myActions.some((a) => a.type === 'discard' && a.tile === t));
    if (can && (selected === key || prefs.tap === 'one') && performance.now() - myTurnSince > 320) {
      clickedRect = e.getBoundingClientRect(); selected = null; readyMode = false; going = key;
      if (handlers.onAct) handlers.onAct(ready ? { type: 'discard', tile: t, ready: true } : { type: 'discard', tile: t });
      return;
    }
    if (mine && !can) return;
    selected = selected === key ? null : key;
    if (window.MJSound) window.MJSound.fx('tick');
    refresh();
  }

  // ---------- 五顆圓鈕(吃碰槓聽胡)+ 過 ---------------------------
  const ACTS = [['chow', '吃'], ['pung', '碰'], ['kong', '槓'], ['ready', '聽'], ['hu', '胡'], ['pass', '過']];
  let chooser = null;
  function buildActs() {
    const wrap = $('#acts');
    ACTS.forEach(([id, label]) => {
      const b = el('button', 'act act-' + id); b.type = 'button'; b.id = 'act-' + id;
      b.appendChild(el('span', 'act-word', label)); b.appendChild(el('small', 'act-note'));
      b.disabled = true;
      b.addEventListener('click', () => pressAct(id));
      wrap.appendChild(b);
    });
  }
  function options(v) {                              // 每顆鈕現在能做什麼
    const o = { chow: [], pung: [], kong: [], ready: [], hu: [], pass: [] };
    if (!v || sent) return o;
    if (v.phase === 'act' && v.turn === v.mySeat && v.myActions) {
      if (readyMode) { o.pass.push({ cancelReady: true }); }
      for (const a of v.myActions) {
        if (a.type === 'tsumo') o.hu.push(a);
        if (readyMode) continue;
        if (a.type === 'ankong' || a.type === 'addkong') o.kong.push(a);
        if (a.type === 'ready') o.ready.push(a);
      }
    } else if (v.phase === 'claim' && v.myClaims && v.myClaims.length) {
      for (const a of v.myClaims) if (o[a.type]) o[a.type].push(a);
      o.pass.push({ type: 'pass' });
    }
    return o;
  }
  function drawActs(v) {
    const o = options(v), band = $('#band');
    closeChooser();
    let any = false;
    for (const [id] of ACTS) {
      const b = $('#act-' + id), on = o[id].length > 0;
      b.disabled = !on; b.hidden = false; b.classList.toggle('lit', on); any = any || on;
      const note = b.querySelector('.act-note');
      note.textContent = id === 'hu' && on && v.phase === 'act' ? '自摸' : id === 'pass' && on && o.pass[0].cancelReady ? '取消' : '';
    }
    band.classList.toggle('busy', any);
    const sb = $('#swapGo');
    if (v.phase === 'swap' && v.swap) {
      const n = swapPick.size;
      sb.hidden = false; sb.disabled = v.swap.done || n !== 3;
      sb.textContent = v.swap.done ? '等其他家選好…' : n < 3 ? `再選 ${3 - n} 張` : '傳給下家';
    } else sb.hidden = true;
    $('#acts').hidden = v.phase === 'swap';
  }
  function send(kind, action) {
    if (kind === 'act') { if (handlers.onAct) handlers.onAct(action); } else if (handlers.onClaim) handlers.onClaim(action);
  }
  function pressAct(id) {
    const v = cur, o = options(v)[id]; if (!o || !o.length) return;
    const kind = v.phase === 'act' ? 'act' : 'claim';
    if (id === 'ready') { readyMode = true; selected = null; refresh(); return; }
    if (id === 'pass' && o[0].cancelReady) { readyMode = false; refresh(); return; }
    if (o.length === 1) { closeChooser(); send(kind, o[0]); return; }
    openChooser(id, o, kind);
  }
  function openChooser(id, list, kind) {             // 有好幾種吃法(或槓法):選一組
    closeChooser();
    chooser = el('div', 'chooser');
    list.forEach((a) => {
      const b = el('button', 'choice'); b.type = 'button';
      const eat = a.type === 'chow', tiles = eat ? window.MJGame.laidChow(a.tiles, cur.claimTile) : [a.tile, a.tile, a.tile, a.tile];
      b.setAttribute('aria-label', (eat ? '吃 ' : '槓 ') + (eat ? a.tiles : tiles).map(MJ.tileName).join(' '));
      tiles.forEach((t) => b.appendChild(tileEl(t, eat && t === cur.claimTile ? 'mid claimed' : 'mid')));
      b.addEventListener('click', () => { closeChooser(); send(kind, a); });
      chooser.appendChild(b);
    });
    $('#band').appendChild(chooser);
  }
  function closeChooser() { if (chooser) { chooser.remove(); chooser = null; } }
  // 連線時:動作送出去、還沒收到新畫面之前先鎖住按鈕
  let sent = false;
  function setSent(v) { if (sent === !!v) return; sent = !!v; if (!sent) going = null; if (cur) refresh(); }

  // ---------- 提示:聽哪幾張、各剩幾張、幾台 ------------------------
  function seenCount(v, tile) {
    let n = 0;
    for (const t of (v.myHand || [])) if (t === tile) n++;
    for (const p of v.players) {
      for (const t of (p.discards || [])) if (t === tile) n++;
      for (const m of (p.melds || [])) for (const t of (m.tiles || [])) if (t === tile) n++;
    }
    return n;
  }
  function taiOf(v, rest, t, ready) {                // 胡別人打的這張有幾台(不含自摸)
    const me = v.players[v.mySeat];
    try {
      const s = MJ.scoreWin(rest.concat([t]), {
        seatIndex: v.mySeat, dealerIndex: v.dealerIndex, streak: v.streak || 0, loserIndex: v.mySeat === v.dealerIndex ? (v.mySeat + 1) & 3 : [0, 1, 2, 3].find((q) => q !== v.mySeat && q !== v.dealerIndex),
        roundWind: v.roundWind, selfDraw: false, winTile: t, flowers: me.flowers || [], exposedMelds: me.melds || [], ready: ready || null,
        house: v.house, dice: v.dice,
      });
      return s ? s.tai : null;
    } catch (e) { return null; }
  }
  function drawHint(v) {
    const box2 = $('#hint'); box2.replaceChildren();
    const me = v.players[v.mySeat];
    box2.style.marginLeft = (me.flowers || []).length && T.geo ? Math.round(T.flowersEnd() - box.safeL) + 'px' : '';      // 左邊那段桌面擺著自己的花,字排在右邊
    const label = (t, cls) => box2.appendChild(el('span', 'hint-label' + (cls ? ' ' + cls : ''), t));
    // 一種牌一格:幾台、剩幾張。放不下就先收起左邊按不了的鈕;還是放不下就合成一格,牌全部排出來,寫幾台、共剩幾張
    const chips = (list, rest, ready) => {
      const all = list.map((t) => ({ t, left: Math.max(0, 4 - seenCount(v, t)), tai: taiOf(v, rest, t, ready) }));
      const cell = (some, left) => {
        const none = !some.some((x) => x.left), c = el('div', 'wait' + (none ? ' none' : '')), note = el('span', 'wait-note');
        const tai = some.map((x) => x.tai).filter((n) => n != null), lo = Math.min(...tai), hi = Math.max(...tai);
        some.forEach((x) => c.appendChild(tileEl(x.t, 'mid' + (none || x.left ? '' : ' gone'))));
        if (tai.length) note.appendChild(el('b', '', (lo === hi ? lo : lo + '–' + hi) + '台'));
        note.appendChild(el('span', '', left)); c.appendChild(note);
        return c;
      };
      const wrap = el('div', 'waits'), fits = () => wrap.scrollWidth <= wrap.clientWidth + 1;
      const tuck = () => {                           // 胡和過一直都在,不會收起來
        const off = ['chow', 'pung', 'kong', 'ready'].map((id) => $('#act-' + id)); off.forEach((b) => { b.hidden = false; });
        for (const b of off) { if (fits() || !b.disabled) break; b.hidden = true; }
        return fits();
      };
      wrap.append(...all.map((x) => cell([x], '剩' + x.left))); box2.appendChild(wrap);
      if (tuck()) return;
      wrap.replaceChildren(cell(all, '共剩' + all.reduce((n, x) => n + x.left, 0)));
      if (!tuck() && !v.locked && sel) box2.querySelector('.hint-label.on').textContent = '聽';      // 「打 白 聽」太長,要打的那張已經站起來了
    };
    if (v.phase === 'swap') { label(v.swap && v.swap.done ? '換三張' : `換三張 第 ${v.swap ? v.swap.round : 1} / 2 輪:選 3 張傳給下家`); return; }
    if (v.phase === 'over') return;
    if (v.hold) { label('等其他人看完開局…', 'quiet'); return; }
    const mine = v.phase === 'act' && v.turn === v.mySeat;
    if (v.claimSubmitted) { label('已選好,等其他家…', 'quiet'); return; }
    const sel = selected && selected.slice(0, selected.indexOf('#'));
    if (mine && readyMode && !sel) label('選一張打出去,就聽牌');
    else if (v.noSelfWin) label('明槓補進來的牌不能自摸,先打一張', 'quiet');
    if (v.locked && v.waitsNow && v.waitsNow.length) { label('聽', 'on'); chips(v.waitsNow, handWithoutDrawn(v), v.locked === true ? 'ready' : v.locked); return; }
    if (sel) {
      const rest = (v.myHand || []).slice(), i = rest.indexOf(sel); if (i >= 0) rest.splice(i, 1);
      if (rest.length % 3 === 1) {
        const w = MJ.winningTiles(rest, me.melds || [], !!(v.house && v.house.ligu));
        if (w.length) { label('打 ' + MJ.tileName(sel) + ' 聽', 'on'); chips(w, rest, v.readyAs || 'ready'); return; }
        if (mine && (v.readyTiles || []).length) label('打 ' + MJ.tileName(sel) + ' 不聽', 'quiet');
      }
      return;
    }
    if (!mine && v.waitsNow && v.waitsNow.length) { label('在等', 'on'); chips(v.waitsNow, handWithoutDrawn(v), null); }
  }
  function handWithoutDrawn(v) {
    const h = (v.myHand || []).slice();
    if (h.length % 3 === 2 && v.myDrawn) { const i = h.lastIndexOf(v.myDrawn); if (i >= 0) h.splice(i, 1); }
    return h;
  }

  // ---------- 底部狀態列、右上角圈數 ------------------------------
  function drawBar(v) {
    const me = v.players[v.mySeat], bar = $('#myBar');
    setText(bar, '.wind', windOf(v, v.mySeat));
    setText(bar, '.dealer-tag', dealerTag(v, v.mySeat));
    setText(bar, '.name', me.name); setText(bar, '.score', signed(me.score));
    const migi = v.house && v.house.migi, kind = { tian: migi ? '咪幾' : '天聽', di: migi ? '咪幾' : '地聽', ready: '已聽' }[v.locked === true ? 'ready' : v.locked] || '';
    setText(bar, '.state', [kind, v.furiten ? '過水中' : '', v.auto ? '託管中' : ''].filter(Boolean).join(' · '));
    bar.classList.toggle('turn', v.phase === 'act' && v.turn === v.mySeat);
    const b = $('#btnAuto'); b.setAttribute('aria-pressed', String(!!v.auto)); b.textContent = v.auto ? '取消託管' : '託管';
  }
  function drawPill(v) {
    const pill = $('#roundPill');
    setText(pill, '.round', window.MJMatch.ROUNDS[v.roundWind]);
    setText(pill, '.left', v.phase === 'swap' ? '換三張' : '剩 ' + (v.wallLive ?? v.wall) + ' 張');
    pill.classList.toggle('low', v.phase !== 'swap' && (v.wallLive ?? 99) <= 8);
    const dice = pill.querySelector('.dice');
    const pts = v.dice || [];
    if (dice.dataset.v !== pts.join()) { dice.dataset.v = pts.join(); dice.replaceChildren(...pts.map(dieEl)); dice.setAttribute('aria-label', pts.length ? '骰子 ' + pts.join('、') : ''); }
    setText(pill, '.luck', diceWords(pts, v.house).join(' '));
  }
  const PIP = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
  function dieEl(n) {
    const d = el('i', 'die' + (n === 1 || n === 4 ? ' red' : ''));
    PIP[n].forEach((k) => { const s = el('b'); s.style.gridArea = (1 + Math.floor((k - 1) / 3)) + ' / ' + (1 + (k - 1) % 3); d.appendChild(s); });
    return d;
  }

  // ---------- 倒數(連線才有) ------------------------------------
  let clockTimer = null, clockEnd = 0;
  function drawClock(v) {
    clearInterval(clockTimer);
    const face = $('#clock');
    if (!(v.timer > 0) || v.phase === 'over') { face.hidden = true; return; }
    if (v.timerKey !== face.dataset.key) { face.dataset.key = v.timerKey; clockEnd = performance.now() + v.timer; }
    const tick = () => {
      const left = Math.max(0, Math.ceil((clockEnd - performance.now()) / 1000));
      face.textContent = left; face.classList.toggle('hurry', left <= 5);
    };
    face.hidden = false; tick(); clockTimer = setInterval(tick, 250);
  }

  // ============================================================
  //  演出:大字、泡泡、胡牌、震動
  // ============================================================
  function toast(txt, ms) { const t = el('div', 'toast', txt); t.setAttribute('role', 'status'); t.style.animationDuration = (ms || 1500) + 'ms'; ($('#app').classList.contains('on') ? $('#app') : document.body).appendChild(t); setTimeout(() => t.remove(), ms || 1500); }
  const FX = { pung: ['碰', '#e5402d'], kong: ['槓', '#8d4bd6'], chow: ['吃', '#1f8fd0'], ready: ['聽', '#d79a14'] };
  function shake() { if (calm.matches) return; const a = $('#app'); a.classList.remove('shake'); void a.offsetWidth; a.classList.add('shake'); setTimeout(() => a.classList.remove('shake'), 600); }
  function actionFX(kind, who) {
    const s = FX[kind]; if (!s) return;
    const wrap = el('div', 'bigfx'), w = el('div', 'bigfx-word', s[0]);
    w.style.setProperty('--fx-c', s[1]); wrap.appendChild(w);
    if (who) wrap.appendChild(el('div', 'bigfx-who', who));
    $('#app').appendChild(wrap);
    if (kind !== 'chow') shake();
    setTimeout(() => wrap.remove(), 950);
  }
  function showBubble(pos, text) {
    document.querySelectorAll('.bubble.at' + pos).forEach((b) => b.remove());
    const b = el('div', 'bubble at' + pos, text); $('#app').appendChild(b);
    setTimeout(() => b.remove(), 2400);
  }
  // 胡牌:先攤牌,再砸大字、撒金幣,最後才進結算
  function playWinAnim(kind, cb, who) {
    const wrap = $('#winanim'); wrap.replaceChildren(); wrap.classList.add('on'); shake();
    wrap.appendChild(el('div', 'rays')); wrap.appendChild(el('div', 'flash'));
    const stamp = el('div', 'stamp');
    stamp.appendChild(el('div', 'big', kind === 'tsumo' ? '自摸' : '胡'));
    if (who) stamp.appendChild(el('div', 'sub', who));
    wrap.appendChild(stamp);
    if (!calm.matches) for (let i = 0; i < 30; i++) {
      const c = el('i', 'coin'); c.style.left = Math.random() * 100 + '%'; wrap.appendChild(c);
      const turn = 360 + Math.random() * 540;
      c.animate([
        { transform: 'translateY(-12vh) rotateX(0)', opacity: 0 }, { transform: `translateY(12vh) rotateX(${turn * 0.2}deg)`, opacity: 1, offset: 0.15 },
        { transform: `translateY(116vh) rotateX(${turn}deg)`, opacity: 1 },
      ], { duration: 1100 + Math.random() * 900, delay: Math.random() * 500, easing: 'cubic-bezier(.3,.2,.5,1)', fill: 'both' });
    }
    setTimeout(() => { wrap.classList.remove('on'); wrap.replaceChildren(); if (cb) cb(); }, calm.matches ? 900 : 1900);
  }

  // ============================================================
  //  結算
  // ============================================================
  function showResult(v, onAgain, canAgain, opts) {
    const animate = !(opts && opts.noAnim) && !calm.matches;
    const r = v.result, card = $('#resultCard'); card.replaceChildren();
    const many = r.type === 'win' && r.winners.length > 1;
    const main = el('div', 'rs-main' + (many ? ' many' : '')), side = el('div', 'rs-side');
    if (r.type === 'draw') {
      main.append(el('h2', 'rs-title', '流局'), el('p', 'rs-line', '牌摸到只剩留底的張數,沒有人胡。莊家連莊。'));
    } else {
      const title = el('h2', 'rs-title', many ? (r.winners.length > 2 ? '一炮三響' : '一炮雙響') : r.selfDraw ? '自摸' : '胡牌');
      if (many) title.appendChild(el('span', 'rs-from', v.players[r.loser].name + ' 放槍'));      // 每一家胡的都是同一個人,說一次就好
      if (r.times > 1) title.appendChild(el('span', 'rs-times', '豹子:輸贏 ×' + r.times));
      main.appendChild(title);
      r.winners.forEach((w, wi) => {
        const row = el('div', 'rs-win'), head = el('p', 'rs-line'), n = el('b', 'rs-tai', animate ? '0' : String(w.tai));
        head.append(el('strong', '', v.players[w.player].name), document.createTextNode(many || r.selfDraw || r.loser == null ? '' : ' 胡 ' + v.players[r.loser].name + ' 的牌'), document.createTextNode(' · '), n, document.createTextNode(' 台'));
        if (w.dealerExtra) head.appendChild(el('small', '', '(莊家另加 ' + w.dealerExtra.tai + ' 台)'));
        row.appendChild(head);
        const pl = v.review && v.review[w.player];
        if (pl) row.appendChild(handStrip(pl, r, v, w.player));
        const list = el('ul', 'rs-list');
        w.breakdown.forEach((b, i) => { const li = el('li', animate ? 'call' : ''); li.append(el('span', '', b.name), el('b', '', String(b.tai))); li.style.animationDelay = (250 + i * 190) + 'ms'; list.appendChild(li); });
        row.appendChild(list); main.appendChild(row);
        if (animate) {                                // 台數一條一條加上去
          let acc = 0;
          w.breakdown.forEach((b, i) => setTimeout(() => {
            if (!n.isConnected) return;
            acc += b.tai; n.textContent = acc; if (!wi) window.MJSound.fx('tick');
            if (i === w.breakdown.length - 1) { n.textContent = String(w.tai); if (!wi) window.MJSound.fx('hu'); }
          }, 250 + i * 190));
        }
      });
    }
    // 右欄:四家這局的輸贏與累計
    const tb = el('table', 'rs-score'), hd = el('tr');
    ['', '這局', '累計'].forEach((t) => hd.appendChild(el('th', '', t))); tb.appendChild(hd);
    v.players.forEach((pl, p) => {
      const tr = el('tr', p === v.mySeat ? 'me' : ''), d = v.delta ? v.delta[p] : 0;
      const nm = el('td', 'rs-name'); nm.append(el('span', '', pl.name));
      if (v.wasDealer === p) nm.appendChild(el('i', 'dealer-tag', '莊'));
      tr.append(nm, el('td', d > 0 ? 'plus' : d < 0 ? 'minus' : '', signed(d)), el('td', '', signed(pl.score))); tb.appendChild(tr);
    });
    side.appendChild(tb);
    if (v.progress && !v.roundOver) side.appendChild(el('p', 'rs-note', v.progress));
    if (v.roundOver && v.ranking) {
      side.appendChild(el('h3', 'rs-sub', '整場結束'));
      const ol = el('ol', 'rs-rank');
      v.ranking.forEach((q) => { const li = el('li'); li.append(el('span', '', q.name), el('b', '', signed(q.score))); if (q.tag) li.appendChild(el('small', '', q.tag)); ol.appendChild(li); });
      side.appendChild(ol);
    } else if (v.nicks && v.nicks.length) {
      const ul = el('ul', 'rs-nicks');
      v.nicks.forEach((n) => { if (!n.tag) return; const li = el('li'); li.append(document.createTextNode(n.name + ' '), el('b', '', n.tag)); ul.appendChild(li); });
      if (ul.children.length) side.appendChild(ul);
    }
    const foot = el('div', 'rs-foot'), btn = (txt, cls, fn) => { const b = el('button', 'btn ' + cls, txt); b.type = 'button'; b.addEventListener('click', fn); foot.appendChild(b); return b; };
    btn('看牌桌', 'ghost', () => peek(v, onAgain, canAgain));
    btn('不服上訴', 'ghost', appeal);
    btn('離開', 'ghost', () => window.MJLeaveGame && window.MJLeaveGame());
    if (canAgain) btn(v.roundOver ? '再來一場' : '下一局', 'go', () => { hideResult(); if (onAgain) onAgain(); });
    else foot.appendChild(el('span', 'rs-wait', '等房主開始下一局…'));
    card.append(main, side, foot);
    $('#result').classList.add('on');
    hintMore(main); hintMore(side);
  }
  // 手機看不到捲軸:下面還有東西就讓那一邊淡掉,才知道可以往下滑
  function hintMore(col) {
    const look = () => col.classList.toggle('more', col.scrollHeight - col.clientHeight - col.scrollTop > 4);
    col.addEventListener('scroll', look, { passive: true });
    if (window.ResizeObserver) { const ro = new ResizeObserver(look); ro.observe(col); for (const c of col.children) ro.observe(c); }
    look();
  }
  function handStrip(pl, r, v, p) {
    const wrap = el('div', 'rs-hand'), hand = pl.hand.slice();
    let win = r.winTile;
    if (!win && r.selfDraw && v.winDrawn && hand.includes(v.winDrawn)) { win = v.winDrawn; hand.splice(hand.lastIndexOf(win), 1); }
    (pl.melds || []).forEach((m) => { const g = el('span', 'rs-group'); m.tiles.forEach((t) => g.appendChild(tileEl(t, 'mid'))); wrap.appendChild(g); });
    const g = el('span', 'rs-group'); hand.forEach((t) => g.appendChild(tileEl(t, 'mid'))); wrap.appendChild(g);
    if (win) { const w = el('span', 'rs-group'); w.appendChild(tileEl(win, 'mid won')); wrap.appendChild(w); }
    if ((pl.flowers || []).length) { const f = el('span', 'rs-group flowers-group'); pl.flowers.forEach((t) => f.appendChild(tileEl(t, 'mid'))); wrap.appendChild(f); }
    const all = wrap.querySelectorAll('.tile').length, fl = (pl.flowers || []).length;
    wrap.style.setProperty('--n', all - fl + fl * 0.76); wrap.style.setProperty('--g', wrap.children.length - 1);       // 一共幾張寬、幾個間隔
    return wrap;
  }
  function peek(v, onAgain, canAgain) {              // 暫時收起結算,看四家攤開的牌
    hideResult();
    const b = el('button', 'btn go peek-back', '回到結算'); b.type = 'button';
    b.addEventListener('click', () => { b.remove(); showResult(v, onAgain, canAgain, { noAnim: true }); });
    document.querySelectorAll('.peek-back').forEach((x) => x.remove());
    $('#app').appendChild(b);
  }
  function appeal() {                                // 不服上訴:蓋一個「駁回」的印章
    const ov = el('div', 'appeal-stamp', '上訴駁回'); $('#result').appendChild(ov);
    window.MJSound.fx('lose'); window.MJSound.say(['免談', '駁回', '認命吧', '不要吵'][(Math.random() * 4) | 0]);
    setTimeout(() => ov.remove(), 1500);
  }
  function hideResult() { endId++; $('#result').classList.remove('on'); document.querySelectorAll('.peek-back').forEach((x) => x.remove()); }

  // 一局結束:攤牌 → 胡牌大字(或流局)→ 結算。o = { quiet 直接結算, fast 託管中, onAgain }
  let endId = 0;
  function endHand(v, o) {
    const id = ++endId, r = v.result, show = () => { if (id === endId && cur) showResult(v, o.onAgain, !!o.onAgain, { noAnim: o.quiet }); };
    if (o.quiet) { show(); return; }
    if (r.type === 'draw') { toast('流局'); setTimeout(show, o.fast ? 300 : 1500); return; }
    const who = r.winners.map((w) => v.players[w.player].name + (w.breakdown.some((b) => b.name === '哩咕哩咕') ? ' 哩咕哩咕' : '')).join('、');
    setTimeout(() => { if (id === endId && cur) playWinAnim(r.selfDraw ? 'tsumo' : 'hu', show, who); }, o.fast ? 200 : 700);    // 先看到攤開的牌
  }

  // ============================================================
  //  對話框(離開牌局等)
  // ============================================================
  function ask(title, text, buttons) {               // 回傳 Promise<按鈕的 value>
    return new Promise((resolve) => {
      const ov = el('div', 'dialog'), card = el('div', 'dialog-card');
      card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-label', title);
      card.append(el('h2', '', title), el('p', '', text));
      const row = el('div', 'dialog-row');
      const done = (value) => { document.removeEventListener('keydown', esc); ov.remove(); resolve(value); };
      const esc = (e) => { if (e.key === 'Escape') done(null); };
      buttons.forEach((b, i) => { const x = el('button', 'btn ' + (b.cls || 'ghost'), b.label); x.type = 'button'; x.addEventListener('click', () => done(b.value)); row.appendChild(x); if (!i) setTimeout(() => x.focus(), 30); });
      card.appendChild(row); ov.appendChild(card); document.body.appendChild(ov);
      ov.addEventListener('click', (e) => { if (e.target === ov) done(null); });
      document.addEventListener('keydown', esc);
    });
  }

  // ============================================================
  //  選單:聲音、桌布、開局動畫、台數表
  // ============================================================
  function buildMenu() {
    const panel = $('#menuPanel'), btn = $('#btnMenu'), S = window.MJSound;
    const vol = S.volumes();
    const bind = (id, key, demo) => {
      const s = $('#' + id); s.value = Math.round(vol[key] * 100);
      s.addEventListener('input', () => S.setVolume(key, s.value / 100));
      if (demo) s.addEventListener('change', demo);
    };
    bind('volTts', 'tts', () => S.tile('m5', '五萬'));
    bind('volBgm', 'bgm', null);
    bind('volVoice', 'voice', () => S.voice('pung'));
    const seg = (id, key, apply) => {
      const wrap = $('#' + id), mark = () => [...wrap.children].forEach((b) => { const on = b.dataset.v === prefs[key]; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      wrap.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; setPref(key, b.dataset.v); mark(); if (apply) apply(b.dataset.v); });
      mark();
    };
    seg('segFelt', 'felt', (v) => T.setFelt(v));
    seg('segOpening', 'opening'); seg('segTap', 'tap');
    const toggle = (p, on) => p.classList.toggle('on', on);
    btn.addEventListener('click', (e) => { e.stopPropagation(); toggle(panel, !panel.classList.contains('on')); toggle($('#emotePanel'), false); });
    $('#btnEmote').addEventListener('click', (e) => { e.stopPropagation(); toggle($('#emotePanel'), !$('#emotePanel').classList.contains('on')); toggle(panel, false); });
    document.addEventListener('click', (e) => { for (const p of [panel, $('#emotePanel')]) if (!p.contains(e.target)) toggle(p, false); });
    const mute = $('#btnSound'), paint = () => { mute.textContent = S.enabled ? '聲音:開' : '聲音:關'; mute.setAttribute('aria-pressed', String(S.enabled)); };
    mute.addEventListener('click', () => { S.enabled = !S.enabled; if (S.enabled) S.bgmStart('game'); paint(); }); paint();
    document.querySelectorAll('[data-help]').forEach((b) => b.addEventListener('click', () => { toggle(panel, false); showHelp(b.dataset.help); }));
  }
  function buildEmotes() {
    const panel = $('#emotePanel');
    ['碰!', '槓!', '胡啦!', '聽牌囉', '等你很久了', '快一點啦', '手氣真好齁', '再一盤!', '穩住', '唉呦', '😎', '😭', '🔥', '💰', '👏', '🀄'].forEach((t) => {
      const b = el('button', '', t); b.type = 'button';
      b.addEventListener('click', () => { panel.classList.remove('on'); if (window.__onlineEmote) window.__onlineEmote(t); else showBubble(0, t); });
      panel.appendChild(b);
    });
  }
  // 台數表直接讀引擎的資料,不會跟算分對不上。在牌桌上只列這桌會算的;在大廳全部列出來
  function showHelp(tab) {
    const house = $('#app').classList.contains('on') && cur ? cur.house || {} : null;
    const ov = el('div', 'dialog help'), card = el('div', 'dialog-card help-card');
    const head = el('div', 'help-head'), body = el('div', 'help-body');
    const tabs = [['flow', '開局流程'], ['tai', '台數表'], ['rules', '這桌的規則']];
    const show = (id) => {
      [...head.querySelectorAll('.help-tab')].forEach((b) => { b.classList.toggle('on', b.dataset.id === id); b.setAttribute('aria-pressed', String(b.dataset.id === id)); });
      body.replaceChildren(); body.scrollTop = 0;
      if (id === 'tai') {
        const list = el('dl', 'tai-list');
        MJ.TAI_TABLE.forEach((t) => {
          if (house && (t.house ? !house[t.house] : house.migi && /^[天地]聽$/.test(t.name))) return;
          const d = el('div'), name = el('dt', '', t.name); if (t.house) name.appendChild(el('small', 'extra', '加玩'));
          d.append(name, el('b', '', t.tai + ' 台'), el('dd', '', t.note)); list.appendChild(d);
        });
        body.appendChild(list);
      } else {
        const items = id === 'flow' ? [
          ['抓位', '東南西北四張風牌蓋著洗一洗。有人先擲骰,從他開始逆時針數,數到誰誰先抓,再逆時針輪流抓。抓到東風的坐東位,其他人照東南西北逆時針坐。'],
          ['起莊', '東位的人擲三顆骰子,從自己開始逆時針數,數到誰誰就是第一個莊家。同一次的點數也用來開門。之後每局由莊家擲骰。'],
          ['砌牌', '四家各砌 18 墩、每墩兩張,一共 144 張。'],
          ['開門', '從莊家開始逆時針數點數,數到誰,就從那一家的右手邊往左數同樣的墩數,從下一墩開始拿牌。'],
          ['抓牌', '莊家先拿,逆時針輪流,每次兩墩四張,拿四輪,每家 16 張。莊家再多拿一張,叫門牌。'],
          ['補花', '從莊家開始,手上的花牌亮出來、擺在自己面前的桌上,再從牌尾補同樣張數。補到花就等下一輪再補。之後理牌、莊家先打。'],
        ] : [
          ['台數', '照明星三缺一的十六張台數表,見花見字都算台。另外保留「七搶一」8 台。'],
          ['底和台', '開局前選底和台。每一家要付:底 + 台數 × 每台的點數。自摸三家付,放槍只有放槍的人付。'],
          ['莊家', '莊家胡牌,或胡的是莊家的牌,多算莊家 1 台和連莊的台。閒家自摸時,只有莊家那一份要多付。'],
          ['連莊', '莊家胡牌或流局就連莊,最多連十。'],
          ['一圈、一雀', '四個人都做過莊是一圈。一雀(也叫一將)是東、南、西、北四圈。一雀加中發白圈是北風圈打完,接著打中圈、發圈、白圈,一共七圈。每一圈規則都一樣,只有中圈的中、發圈的發、白圈的白多算 1 台(刻子或槓)。'],
          ['過水', '可以胡卻沒有胡,就不能胡別人打的牌。等你打出一張自己沒有在聽的牌才解除。自摸不受影響。'],
          ['聽牌', '按「聽」再打出一張牌,手牌就鎖住,之後摸到什麼打什麼。莊家打第一張就聽叫天聽;四家都沒吃碰、桌上八張以內就聽叫地聽。'],
          ['明槓', '上家打的牌只能吃或碰,不能明槓。明槓補進來的那張不能自摸;加槓、暗槓、補花補進來的可以,還多算槓上開花 1 台。'],
          ['流局', '牌尾留 16 張不摸,每開一槓再多留一張。剩最後一張能摸的牌時不能開槓。'],
          ['一炮多響', '一張牌有兩家以上要胡,每一家都算,放槍的人都要付。'],
          ['加玩的規則', house ? '開桌的人在大廳選的,這一場打完之前不會變。' : '大廳的「加玩」可以一條一條開關。連線的時候照房主選的。'],
          ...MJ.HOUSE.map((x) => [x.name, (house ? (house[x.id] ? '【這桌有開】' : '【這桌沒開】') : '') + x.note]),
        ];
        const dl = el('dl', 'rule-list');
        items.forEach(([k, t]) => { const d = el('div'); d.append(el('dt', '', k), el('dd', '', t)); dl.appendChild(d); });
        body.appendChild(dl);
      }
    };
    tabs.forEach(([id, name]) => { const b = el('button', 'help-tab', name); b.type = 'button'; b.dataset.id = id; b.addEventListener('click', () => show(id)); head.appendChild(b); });
    const x = el('button', 'help-close', '關閉'); x.type = 'button';
    const close = () => { document.removeEventListener('keydown', esc); ov.remove(); };
    const esc = (e) => { if (e.key === 'Escape') close(); };
    x.addEventListener('click', close); ov.addEventListener('click', (e) => { if (e.target === ov) close(); }); document.addEventListener('keydown', esc);
    head.appendChild(x); card.append(head, body); ov.appendChild(card); document.body.appendChild(ov); show(tab || 'flow');
  }

  // ---------- 鍵盤(桌機):←→ 選牌、Enter 打牌、1–5 吃碰槓聽胡、空白鍵 過 ----
  document.addEventListener('keydown', (e) => {
    if (!cur || !$('#app').classList.contains('on') || document.querySelector('.dialog') || $('#result').classList.contains('on') || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    const n = '12345'.indexOf(e.key);
    if (n >= 0) { pressAct(ACTS[n][0]); return; }
    if (e.key === ' ') { e.preventDefault(); pressAct('pass'); return; }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Enter') return;
    const list = [...$('#myHand').children]; if (!list.length) return;
    let i = list.findIndex((x) => x.classList.contains('up'));
    if (e.key === 'Enter') { if (i >= 0) { e.preventDefault(); list[i].click(); } return; }
    e.preventDefault();
    i = i < 0 ? list.length - 1 : (i + (e.key === 'ArrowLeft' ? -1 : 1) + list.length) % list.length;
    selected = list[i].dataset.key; refresh();
  });

  // ============================================================
  //  進場、離場
  // ============================================================
  function enterTable() {
    const a = document.activeElement; if (a && a.blur) a.blur();
    $('#lobby').style.display = 'none'; $('#app').classList.add('on');
    if (!T.ready) { T.init($('#tableBase'), $('#tableLive')); T.ready = true; T.setFelt(prefs.felt); }
    box = null; layout(true);
    setTimeout(() => layout(), 320);                 // 手機收鍵盤、工具列縮回去之後再量一次
    if (document.fonts && document.fonts.load) document.fonts.load('700 40px "LXGW WenKai TC"', '該死的賭徒們').then(() => T.repaint()).catch(() => {});
  }
  function leaveTable() { $('#app').classList.remove('on'); $('#lobby').style.display = ''; hideResult(); cur = null; clearSelection(); T.clear(); clearInterval(clockTimer); }
  function clearSelection() { selected = null; readyMode = false; swapPick.clear(); closeChooser(); }
  function reset() { cur = null; $('#app').classList.remove('reveal'); clearSelection(); hideResult(); $('#myHand').replaceChildren(); const m = $('#myMelds'); m.replaceChildren(); m.dataset.sig = ''; $('#hint').replaceChildren(); }

  // 開局動畫用:把手牌照抓到的順序擺上去。list[i] 是空的 = 那一格先留著位置
  function setDealtHand(list, flash) {
    const hand = $('#myHand');
    while (hand.children.length > list.length) hand.lastElementChild.remove();
    list.forEach((t, i) => {
      let e = hand.children[i];
      if (!e || e.dataset.tile !== (t || '')) {
        const n = t ? handTile(t) : el('div', 'tile hole'); if (!t) n.dataset.tile = '';
        if (e) e.replaceWith(n); else hand.appendChild(n);
        e = n;
      }
      e.dataset.key = 'deal' + i;
      e.classList.toggle('flash', !!flash && !!t && MJ.isFlower(t));
    });
  }
  const slotRect = (i, total) => {                   // 第 i 張手牌會擺在哪裡(還沒擺上去也算得出來)
    const b = box, left = b.safeL + b.usable / 2 - (total * b.tw) / 2;
    return { left: left + i * b.tw, top: b.rackTop, width: b.tw, height: b.th };
  };

  function boot() {
    buildActs(); buildMenu(); buildEmotes();
    $('#swapGo').addEventListener('click', () => {
      const tiles = [...swapPick].map((k) => k.slice(0, k.indexOf('#'))); if (tiles.length !== 3) return;
      swapPick.clear(); if (handlers.onSwap) handlers.onSwap(tiles);
    });
    const on = () => { if ($('#app').classList.contains('on')) layout(); };
    window.addEventListener('resize', on); window.addEventListener('orientationchange', () => setTimeout(on, 120));
    if (window.visualViewport) { window.visualViewport.addEventListener('resize', on); window.visualViewport.addEventListener('scroll', on); }
  }
  boot();

  window.MJView = {
    renderView, refresh, toast, playWinAnim, showResult, hideResult, clearSelection, showBubble, tileEl, dieEl, actionFX, shake, endHand, people: () => { if (cur) drawPlates(cur); },
    enterTable, leaveTable, reset, layout, ask, showHelp, setSent, setDealtHand, slotRect, person, drawPlates, drawPill, drawBar, diceWords, prefs, setPref, openingMode, calm, WIND,
    get box() { return box; }, get view() { return cur; },
  };
})();
