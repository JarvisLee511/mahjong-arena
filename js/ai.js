/* ============================================================
   Mahjong Arena — computer players (電腦補位、託管)

   act(game, seat, opts)  輪到自己時做什麼:一定是 game.actActions(seat) 裡的動作。
                          回傳 { type: 'ready' } 時,宣告完要再呼叫一次拿要打的牌;
                          opts.declare === false 就不會宣告聽牌(替真人代打時用)。
   claim(game, seat)      別人打牌時要不要胡/槓/碰/吃:一定合法,或 { type: 'pass' }
   pickSwap(hand, house)  換三張要給出去的三張
   steps(hand, melds, ligu)  離聽牌還差幾步(0 = 聽牌,-1 = 胡了);melds = 已經吃碰槓幾組,ligu = 有開哩咕哩咕

   難度
     easy   菜鳥  知道往聽牌走,但不算進張、常漏吃漏碰、偶爾打錯,不防守
     normal 老手  會算自己的進張,快聽牌才吃碰;有人聽牌而自己還早,就打安全牌
     hard   賭神  每一種打法都算「在別人胡之前先胡」的機會、大概幾台、放槍要賠多少
   開了哩咕哩咕的桌:菜鳥和老手看哪一種胡法比較近;賭神兩種分開算,打比較划算的那一種。

   只用桌上看得到的資訊:自己的牌、四家的牌河、吃碰明槓和花。別人的暗槓當作不知道。
   ============================================================ */
(function (root) {
  'use strict';
  const MJ = (typeof require !== 'undefined') ? require('./engine.js') : root.MJ;
  const idx = MJ.tileIndex, tileAt = MJ.indexToTile;

  const LEVELS = {
    easy: { slip: 0.2, claims: 0.45 },              // 每五張錯一張;能吃碰時只有 45% 會發現
    normal: { noise: 0.3, claimWithin: 1, foldFrom: 2 },
    hard: { care: 0.25, look: 5 },
  };

  // ---- 離聽牌還差幾步 ----------------------------------------
  // 把一種花色的牌拆成 b 組(刻子順子 2 分、搭子 1 分),記下最高分:
  //   best[b] = 沒有眼睛,best[6 + b] = 其中一對當眼睛(再加 1 分)
  // 四種花色合起來,差幾步 = 2 × 還缺的組數 − 最高分。
  // 每一種牌型只算一次;more / less 是多一張、少一張之後的牌型。
  const P5 = [1, 5, 25, 125, 625, 3125, 15625, 78125, 390625];
  const FROM = [0, 9, 18, 27];
  const GROUP = Array.from({ length: 34 }, (_, i) => Math.min(3, Math.floor(i / 9)));
  const NEVER = -99;
  let known, blank;                                 // known[1] 有順子(萬筒條),known[0] 沒有(字牌)

  class Pattern {
    constructor(key, runs, best) {
      this.key = key; this.runs = runs; this.best = best;
      this.up = new Array(9).fill(null); this.down = new Array(9).fill(null);
    }
    more(i) { return this.up[i] || (this.up[i] = pattern(this.key + P5[i], this.runs)); }
    less(i) { return this.down[i] || (this.down[i] = pattern(this.key - P5[i], this.runs)); }
  }
  function forget() {
    const empty = new Int8Array(12);
    empty.fill(NEVER, 6);
    known = [new Map(), new Map()];
    blank = [new Pattern(0, 0, empty), new Pattern(0, 1, empty)];
  }
  forget();

  function pattern(key, runs) {
    if (!key) return blank[runs];
    let p = known[runs].get(key);
    if (p) return p;
    let i = 0, k = key;
    while (k % 5 === 0) { k /= 5; i++; }            // 最小的那種牌
    const one = P5[i], n = k % 5;
    const best = pattern(key - one, runs).best.slice();   // 這張孤單
    const use = (left, score) => {
      const rest = pattern(left, runs).best;
      for (let b = 1; b < 6; b++) {
        if (rest[b - 1] + score > best[b]) best[b] = rest[b - 1] + score;
        if (rest[b + 5] + score > best[b + 6]) best[b + 6] = rest[b + 5] + score;
      }
    };
    if (n >= 2) {
      use(key - 2 * one, 1);                        // 對子等碰
      const rest = pattern(key - 2 * one, runs).best;     // 對子當眼睛
      for (let b = 0; b < 6; b++) if (rest[b] + 1 > best[b + 6]) best[b + 6] = rest[b] + 1;
    }
    if (n >= 3) use(key - 3 * one, 2);
    if (runs) {
      const up = Math.floor(k / 5), next = i < 8 && up % 5, far = i < 7 && Math.floor(up / 5) % 5;
      if (next) use(key - one - P5[i + 1], 1);
      if (far) use(key - one - P5[i + 2], 1);
      if (next && far) use(key - one - P5[i + 1] - P5[i + 2], 2);
    }
    p = new Pattern(key, runs, best);
    known[runs].set(key, p);
    return p;
  }

  function join(a, b, out) {
    for (let n = 0; n < 6; n++) {
      let plain = NEVER, eyes = NEVER;
      for (let i = 0; i <= n; i++) {
        const a0 = a[i], a1 = a[i + 6], b0 = b[n - i], b1 = b[n - i + 6];
        if (a0 + b0 > plain) plain = a0 + b0;
        if (a1 + b0 > eyes) eyes = a1 + b0;
        if (a0 + b1 > eyes) eyes = a0 + b1;
      }
      out[n] = plain; out[n + 6] = eyes;
    }
  }
  function top(a, b, need) {
    let v = NEVER;
    for (let i = 0; i <= need; i++) {
      const a0 = a[i], a1 = a[i + 6], b0 = b[need - i], b1 = b[need - i + 6];
      if (a0 + b0 > v) v = a0 + b0;
      if (a1 + b0 > v) v = a1 + b0;
      if (a0 + b1 > v) v = a0 + b1;
    }
    return v;
  }

  // 哩咕哩咕(七個對子加一組刻子,不能吃碰):n[k] = 手上有幾種牌剛好 k 張。
  // 讓張數 v 的那種當刻子,其他的湊對子,看 17 張裡最多已經有幾張
  const PAIRS = 6;                                  // need 填這個 = 只算哩咕哩咕
  let mix = -1;                                     // -1 = 不看;0 = 五組都還在手上時,兩種胡法取比較近的;1 = 同上,但哩咕哩咕不能吃碰,多算一步
  const mixed = (s) => (s > 0 ? s + mix : s);
  function pairSteps(n) {
    const pairs = n[2] + n[3] + 2 * n[4], half = n[1] + n[3];
    let have = 0;
    for (let v = 1; v < 5; v++) {
      if (!n[v]) continue;
      const p = Math.min(7, pairs - (v >> 1));
      have = Math.max(have, Math.min(v, 3) + 2 * p + Math.min(7 - p, half - (v & 1)));
    }
    return 16 - have;
  }

  // 一手牌:load 之後,after(t, ±1) 很快就能回答「多一張 / 少一張 t 差幾步」
  class Shape {
    constructor() {
      this.suit = [null, null, null, null];
      this.rest = [0, 1, 2, 3].map(() => new Int8Array(12));   // 另外三種花色合起來
      this.a = new Int8Array(12); this.b = new Int8Array(12);
      this.c = new Int8Array(34); this.n = new Int8Array(6);
    }
    load(c, need) {
      this.need = need;
      this.pairs = need === PAIRS || (mix >= 0 && need === 5);
      if (this.pairs) {
        this.c.set(c); this.n.fill(0);
        for (let t = 0; t < 34; t++) this.n[c[t]]++;
        if (need === PAIRS) return this.steps = pairSteps(this.n);
      }
      for (let g = 0; g < 4; g++) {
        let key = 0;
        for (let i = g < 3 ? 8 : 6; i >= 0; i--) key = key * 5 + c[FROM[g] + i];
        this.suit[g] = pattern(key, g < 3 ? 1 : 0);
      }
      const [m, p, s, z] = this.suit.map((x) => x.best), r = this.rest;
      join(m, p, this.a); join(s, z, this.b);
      join(p, this.b, r[0]); join(m, this.b, r[1]); join(this.a, z, r[2]); join(this.a, s, r[3]);
      this.steps = 2 * need - top(m, r[0], need);
      if (this.pairs) this.steps = Math.min(this.steps, mixed(pairSteps(this.n)));
      return this.steps;
    }
    after(t, n) {
      let two = 99;
      if (this.pairs) {
        const k = this.n, v = this.c[t];
        k[v]--; k[v + n]++; two = pairSteps(k); k[v + n]--; k[v]++;
        if (this.need === PAIRS) return two;
        two = mixed(two);
      }
      const g = GROUP[t], i = t - FROM[g];
      return Math.min(two, 2 * this.need - top((n > 0 ? this.suit[g].more(i) : this.suit[g].less(i)).best, this.rest[g], this.need));
    }
  }
  const hand0 = new Shape(), hand1 = new Shape(), hand2 = new Shape(), throws = new Shape();

  function counts(tiles) {
    const c = new Int8Array(34);
    for (const t of tiles) if (!MJ.isFlower(t)) c[idx(t)]++;
    return c;
  }
  function steps(hand, melds, ligu) { mix = ligu ? 0 : -1; return hand0.load(counts(hand), 5 - melds); }

  // 旁邊兩張以內有牌,多這一張才可能有用
  function near(c, t) {
    if (c[t]) return true;
    if (t >= 27) return false;
    const i = t % 9;
    return (i > 0 && c[t - 1] > 0) || (i < 8 && c[t + 1] > 0) || (i > 1 && c[t - 2] > 0) || (i < 7 && c[t + 2] > 0);
  }
  function canChow(c, t) {
    if (t >= 27) return false;
    const i = t % 9;
    return (i > 1 && c[t - 1] > 0 && c[t - 2] > 0) || (i > 0 && i < 8 && c[t - 1] > 0 && c[t + 1] > 0) ||
      (i < 7 && c[t + 1] > 0 && c[t + 2] > 0);
  }
  // 進張有幾張(left = 每種牌還有幾張沒看到)
  function useful(c, need, left) {
    const now = hand2.load(c, need);
    let n = 0;
    for (let t = 0; t < 34; t++) if (left[t] > 0 && near(c, t) && hand2.after(t, 1) < now) n += left[t];
    return n;
  }
  // 每一種能打的牌:打掉之後差幾步
  function options(c, need, legal) {
    throws.load(c, need);
    const list = [];
    for (let t = 0; t < 34; t++) if (c[t] && (!legal || legal.has(t))) list.push({ t, steps: throws.after(t, -1) });
    return { min: Math.min(...list.map((o) => o.steps)), list };
  }

  // ---- 桌面上看得到什麼 --------------------------------------
  // 有人宣告聽牌之後,大家打過而他沒胡的牌對他是安全的;記住宣告那時牌河有幾張
  const declaredAt = new WeakMap();
  function safeAgainst(game, p) {
    let seen = declaredAt.get(game);
    if (!seen) declaredAt.set(game, seen = [null, null, null, null]);
    if (!game.ready[p]) { seen[p] = null; return null; }
    if (!seen[p]) seen[p] = game.players.map((q) => q.discards.length);
    const safe = new Uint8Array(34);
    game.players.forEach((q, i) => q.discards.slice(seen[p][i]).forEach((t) => { safe[idx(t)] = 1; }));
    return safe;
  }

  function look(game, seat) {
    const me = game.players[seat], c = counts(me.hand), left = new Int8Array(34).fill(4);
    for (const t of me.hand) if (!MJ.isFlower(t)) left[idx(t)]--;
    const foes = [];
    game.players.forEach((pl, p) => {
      const threw = new Uint8Array(34);
      for (const t of pl.discards) { left[idx(t)]--; threw[idx(t)] = 1; }
      for (const m of pl.melds) if (p === seat || !m.concealed) for (const t of m.tiles) left[idx(t)]--;
      if (p === seat) return;
      foes.push({
        p, threw, open: pl.melds.filter((m) => !m.concealed).length,
        ready: !!game.ready[p], safe: safeAgainst(game, p), flowers: pl.flowers.length,
        dealer: p === game.dealerIndex || seat === game.dealerIndex ? 1 + 2 * (game.streak || 0) : 0,
      });
    });
    let unseen = 0;
    for (let t = 0; t < 34; t++) { if (left[t] < 0) left[t] = 0; unseen += left[t]; }
    return {
      c, left, unseen, foes, me, need: 5 - me.melds.length, live: game.liveWallCount(),
      ligu: !me.melds.length && !!(game.house && game.house.ligu),
      extra: MJ.DRAGON_NAMES[game.roundWind] ? idx(game.roundWind) : -1,       // 中圈的中、發圈的發、白圈的白多 1 台
      dealer: seat === game.dealerIndex ? 1 + 2 * (game.streak || 0) : 0,
    };
  }

  // ---- 賭神:先胡的機會 ----------------------------------------
  // 一張牌多常被打出來(相對於它還沒出現的張數):字牌、么九常打,中張少
  const THROWN = [1.5, 1, 0.65, 0.6, 0.6, 0.6, 0.65, 1, 1.5];
  const thrown = (t) => (t >= 27 ? 1.8 : THROWN[t % 9]);
  // 差 0、1、2… 步時平均有多少進張(已經把吃碰胡算進去)
  const TYPICAL = [17.7, 27.8, 46, 66, 87, 108, 114, 118, 120];
  const TYPICAL_PAIRS = [13.6, 9.6, 15.7, 21.9, 27.4, 32, 34.6, 36, 37];       // 哩咕哩咕:聽牌之前只能靠自己摸

  // 每一輪別人先胡的機會,牌山越短越高;有人宣告聽牌再加
  function race(v) {
    const turns = Math.max(1, Math.ceil(v.live / 4)), end = new Float64Array(turns);
    const ready = v.foes.filter((f) => f.ready).length;
    for (let k = 0; k < turns; k++) {
      const h = 0.3 * (1 - (v.live - 4 * k - 5) / 42);
      end[k] = Math.min(0.6, Math.max(0.01, Math.min(0.3, h)) + 0.1 * ready);
    }
    v.turns = turns; v.end = end; v.memo = new Map(); v.memoPairs = new Map();
    v.stages = stages(v, TYPICAL); v.stagesPairs = v.ligu ? stages(v, TYPICAL_PAIRS) : null;
  }
  const stages = (v, typical) => typical.reduce((all, w, s) => all.concat([stage(v, w, s ? all[s - 1] : null)]), []);
  // 從第 k 輪開始等「進張總共 w 張」的那一步,之後接 next(沒有 = 胡了),最後會胡的機會
  function stage(v, w, next) {
    const come = 1 - Math.exp(-w / v.unseen), out = new Float64Array(v.turns + 1);
    for (let k = v.turns - 1; k >= 0; k--) {
      out[k] = (1 - v.end[k] / 2) * come * (next ? next[k + 1] : 1) + (1 - come) * (1 - v.end[k]) * out[k + 1];
    }
    return out;
  }
  function stageOf(v, w, left, need) {              // left = 這一步之後還差幾步
    const key = Math.round(w * 2) * 10 + left, two = need === PAIRS, memo = two ? v.memoPairs : v.memo;
    let r = memo.get(key);
    if (!r) memo.set(key, r = stage(v, Math.round(w * 2) / 2, left ? (two ? v.stagesPairs : v.stages)[left - 1] : null));
    return r;
  }
  // 這張牌除了自己摸,還可以靠別人打:胡和碰看三家,吃只看上家
  function ways(c, t, now, need) {
    if (now === 0) return 1 + 3 * thrown(t);
    if (need === PAIRS) return 1;                   // 哩咕哩咕不能吃碰
    if (c[t] >= 2) return 1 + 3 * thrown(t);
    return canChow(c, t) ? 1 + thrown(t) : 1;
  }
  function weight(v, c, need) {
    const now = hand2.load(c, need);
    let w = 0;
    for (let t = 0; t < 34; t++) if (v.left[t] > 0 && near(c, t) && hand2.after(t, 1) < now) w += v.left[t] * ways(c, t, now, need);
    return w;
  }

  // 手上是「等牌」的狀態(剛打完),算到下一步為止;差兩步以內時,換到更好聽法的牌也算進去。
  // draw = true:馬上可以摸一張(槓完補牌)
  function chance(v, c, need, draw) {
    const now = hand0.load(c, need), come = [], better = now <= 2;
    const base = better ? weight(v, c, need) : 0;
    let total = 0, own = 0;
    for (let t = 0; t < 34; t++) {
      if (!v.left[t]) continue;
      const closer = near(c, t) && hand0.after(t, 1) < now;
      if (!closer && !(better && near(c, t))) continue;
      const w = v.left[t] * (closer ? ways(c, t, now, need) : 1), goal = closer ? now - 1 : now;
      let next = 0;                                 // 進了這張之後,最好的打法還有多少進張
      if (goal >= 0) {
        c[t]++;
        hand1.load(c, need);
        for (let d = 0; d < 34; d++) {
          if (!c[d] || d === t || hand1.after(d, -1) !== goal) continue;
          c[d]--;
          next = Math.max(next, weight(v, c, need));
          c[d]++;
        }
        c[t]--;
      }
      if (!closer && next <= base * 1.05) continue;   // 換了也沒比較好
      total += w; own += v.left[t];
      come.push({ w, left: v.left[t], after: goal >= 0 ? stageOf(v, next, goal, need) : null });
    }
    if (!come.length) return 0;
    const hit = 1 - Math.exp(-total / v.unseen);
    let p = 0, alive = 1;
    for (let k = 0; k < v.turns; k++) {
      let then = 0;
      for (const x of come) then += x.w * (x.after ? x.after[k + 1] : 1);
      p += alive * (1 - v.end[k] / 2) * hit * then / total;
      alive *= (1 - hit) * (1 - v.end[k]);
    }
    if (!draw) return p;
    let at = 0;
    for (const x of come) at += x.left / v.unseen * (x.after ? x.after[0] : 1);
    return at + (1 - own / v.unseen) * p;
  }

  // ---- 賭神:值多少、有多危險(單位都是「台」,底算 3 台)---------
  const BASE = 3;
  function worth(v, c, melds, need) {
    const two = need === PAIRS;
    let tai = 1 + v.me.flowers.length + v.dealer + (two ? 8 : 0), honors = false;
    for (let t = 27; t < 34; t++) {
      const each = t === v.extra ? 2 : 1;
      if (c[t] >= 3) tai += each;
      else if (c[t] === 2 && v.left[t] > 0) tai += each * (two ? 0.1 : 0.45);
      if (c[t] >= 2) honors = true;
    }
    for (const m of melds) {
      if (MJ.isHonor(m.tiles[0])) { tai += idx(m.tiles[0]) === v.extra ? 2 : 1; honors = true; }
      if (m.type === 'kong') tai += m.concealed ? 2 : 1;
    }
    if (!two && melds.every((m) => m.concealed)) tai += 0.6;  // 還有機會門清(哩咕哩咕不另外算)
    if (!honors && !v.me.flowers.length) tai += 1;            // 無字無花、平胡
    return 1.5 * (BASE + tai);                                // 四分之一是自摸,三家付
  }

  // 還沒宣告的人,看他吃碰幾組、牌山剩多少,猜他是不是已經聽牌
  const READY = [0.3, 0.4, 0.55, 0.75, 1, 1];
  const readyChance = (v, f) => (f.ready ? 1 : f.open >= 4 ? 0.85 : READY[f.open] * Math.max(0, Math.min(1, (60 - v.live) / 48)));
  // 他聽牌的話,聽的剛好是 t 的機會:看得到的牌越多,能組成的聽法越少
  function hits(v, f, t) {
    if (f.safe && f.safe[t]) return 0;
    const u = v.left;
    let l;
    if (t >= 27) l = 0.056 * u[t] * (u[t] - 1) / 6;
    else {
      const i = t % 9, at = (d) => (i + d >= 0 && i + d <= 8 ? u[t + d] : 0);
      l = 0.05 * (at(-1) * at(-2) + at(1) * at(2) + at(-1) * at(1)) / 16 + 0.06 * u[t] / 3;
      const low = i >= 3 && f.threw[t - 3], high = i <= 5 && f.threw[t + 3];
      if (low && high) l *= 0.4; else if (low || high) l *= 0.7;
    }
    return f.threw[t] ? l * 0.07 : l;               // 他自己打過的牌很少會再聽
  }
  function risk(v, t) {
    let deal = 0, cost = 0;
    for (const f of v.foes) {
      const p = readyChance(v, f) * hits(v, f, t);
      deal += p;
      cost += p * (BASE + 4.1 + f.dealer);
    }
    return { deal: Math.min(1, deal), cost };
  }

  // 每張牌打出去的價值 = 之後先胡的機會 × 值多少 − 放槍的代價
  // (代價打折:不放給他,他也可能自摸,一樣要付)
  function bestThrow(v, c, need, melds, legal, claimed) {
    const { min, list } = options(c, need, legal);
    const worry = !claimed && v.foes.some((f) => f.ready || f.open >= 3);
    for (const o of list) {
      o.w = 0;
      if (o.steps > min + (worry ? 1 : 0)) continue;
      c[o.t]--; o.w = weight(v, c, need); c[o.t]++;
    }
    const close = list.filter((o) => o.steps === min).sort((a, b) => b.w - a.w);
    const enough = worry || close.length <= LEVELS.hard.look ? 0 : close[LEVELS.hard.look - 1].w;
    let best = null;
    for (const o of list) {
      if (o.steps > min ? claimed : o.w < enough) continue;   // 吃碰完不可以又退回去
      let p = 0;
      c[o.t]--;
      if (o.steps === min) p = chance(v, c, need);
      else if (o.w) p = stageOf(v, o.w, o.steps, need)[0];
      const r = risk(v, o.t);
      o.value = p * worth(v, c, melds, need) * (1 - r.deal) - LEVELS.hard.care * r.cost;
      c[o.t]++;
      if (!best || o.value > best.value + 1e-9 || (o.value > best.value - 1e-9 && thrown(o.t) > thrown(best.t))) best = o;
    }
    return best;
  }

  const kongMeld = (tile, concealed) => ({ type: 'kong', tiles: [tile], concealed });

  const hard = {
    act(v, acts, legal, claimed) {
      const { c, need } = v, melds = v.me.melds;
      race(v);
      let best = bestThrow(v, c, need, melds, legal, claimed);
      if (v.ligu) {
        const two = bestThrow(v, c, PAIRS, melds, legal, claimed);
        if (two.value > best.value) best = two;
      }
      for (const a of acts) {
        if (a.type !== 'ankong' && a.type !== 'addkong') continue;
        const t = idx(a.tile), four = a.type === 'ankong';
        const after = four ? melds.concat([kongMeld(a.tile, true)])
          : melds.map((m) => (m.type === 'pung' && m.tiles[0] === a.tile ? kongMeld(a.tile, false) : m));
        c[t] -= four ? 4 : 1;
        const value = chance(v, c, need - (four ? 1 : 0), true) * worth(v, c, after) -
          (four ? 0 : LEVELS.hard.care * risk(v, t).cost);    // 加槓可能被搶
        c[t] += four ? 4 : 1;
        if (value >= best.value) return a;
      }
      return best.t;
    },
    claim(v, list, tile, from, seat) {
      const { c, need } = v, melds = v.me.melds, t = idx(tile);
      race(v);
      // 不吃碰的價值:離自己摸牌越近,越接近「馬上摸一張」
      const stay = (way) => {
        const wait = chance(v, c, way), draw = chance(v, c, way, true);
        return worth(v, c, melds, way) * (wait + (draw - wait) * (4 - ((seat - from) & 3)) / 3);
      };
      let value = v.ligu ? Math.max(stay(need), stay(PAIRS)) : stay(need), best = null;
      for (const o of list) {
        let got;
        if (o.type === 'kong') {
          c[t] -= 3;
          // 明槓補進來的牌不能自摸:槓完就聽的話,那一張等於白摸
          got = chance(v, c, need - 1, hand0.load(c, need - 1) > 0) * worth(v, c, melds.concat([kongMeld(tile, false)]));
          c[t] += 3;
        } else {
          const used = usedTiles(o, t);
          used.forEach((i) => c[i]--);
          got = bestThrow(v, c, need - 1, melds.concat([{ type: o.type, tiles: o.tiles || [tile], concealed: false }]), null, true).value;
          used.forEach((i) => c[i]++);
        }
        if (got > value) { value = got; best = o; }
      }
      return best;
    },
  };
  // 吃碰會用掉手上哪兩張
  function usedTiles(o, t) {
    if (o.type === 'pung') return [t, t];
    const two = o.tiles.map(idx);
    two.splice(two.indexOf(t), 1);
    return two;
  }

  // ---- 老手 --------------------------------------------------
  // 只數自己手上的牌,不看牌河裡少了哪些
  function ownLeft(v) {
    const left = new Int8Array(34);
    for (let t = 0; t < 34; t++) left[t] = 4 - v.c[t];
    for (const m of v.me.melds) for (const t of m.tiles) left[idx(t)]--;
    return left;
  }
  // 最安全的一張:他打過的、聽牌後大家打過的 → 字牌 → 么九 → 中張
  function safest(v, legal) {
    let best = null, low = Infinity;
    for (const t of legal) {
      let bad = -0.01 * thrown(t);
      for (const f of v.foes) {
        if (!(f.ready || f.open >= 4) || f.threw[t] || (f.safe && f.safe[t])) continue;
        const i = t % 9;
        bad += t >= 27 ? (v.left[t] >= 2 ? 1.5 : 0.2) : i % 8 === 0 ? 2 : i % 6 === 1 ? 3 : 4;
      }
      if (bad < low) { low = bad; best = t; }
    }
    return best;
  }
  const normal = {
    act(v, acts, legal, claimed) {
      const { c, need } = v, { min, list } = options(c, need, legal);
      if (!claimed && min >= LEVELS.normal.foldFrom && v.foes.some((f) => f.ready || f.open >= 4)) return safest(v, legal);
      for (const a of acts) {                        // 槓了不會變慢就槓
        if (a.type !== 'ankong' && a.type !== 'addkong') continue;
        const t = idx(a.tile), n = a.type === 'ankong' ? 4 : 1;
        c[t] -= n;
        const after = hand2.load(c, need - (n === 4 ? 1 : 0));
        c[t] += n;
        if (after <= min) return a;
      }
      const left = min > 0 ? ownLeft(v) : v.left;    // 聽牌時才去數牌河裡還剩幾張
      let best = null, most = -1;
      for (const o of list) {
        if (o.steps > min) continue;
        c[o.t]--;
        let n = useful(c, need, left) + 0.01 * thrown(o.t);
        c[o.t]++;
        if (min > 0) n *= 1 + LEVELS.normal.noise * (Math.random() - 0.5);
        if (n > most) { most = n; best = o.t; }
      }
      return best;
    },
    claim(v, list, tile) {
      const { c, need } = v, t = idx(tile), now = hand0.load(c, need), left = ownLeft(v);
      const open = v.me.melds.some((m) => !m.concealed);
      if (now >= 3 && v.foes.some((f) => f.ready)) return null;
      let best = null, most = -1;
      for (const o of list) {
        if (o.type === 'kong' || !(open || now <= LEVELS.normal.claimWithin || (o.type === 'pung' && t >= 27))) continue;
        const used = usedTiles(o, t);
        used.forEach((i) => c[i]--);
        const { min, list: after } = options(c, need - 1);
        if (min < now) {
          for (const x of after) {
            if (x.steps > min) continue;
            c[x.t]--;
            const n = useful(c, need - 1, left);
            c[x.t]++;
            if (n > most) { most = n; best = o; }
          }
        }
        used.forEach((i) => c[i]++);
      }
      return best;
    },
  };

  // ---- 菜鳥 --------------------------------------------------
  const easy = {
    act(v, acts, legal, claimed) {
      const { c, need } = v, { min, list } = options(c, need, legal);
      const kong = acts.find((a) => a.type === 'ankong');
      if (kong && min > 0 && Math.random() < 0.5) {
        const t = idx(kong.tile);
        c[t] -= 4;
        const after = hand2.load(c, need - 1);
        c[t] += 4;
        if (after <= min) return kong;
      }
      // 先丟孤單的字牌和么九,對子捨不得拆;聽牌的牌不會拆掉
      const slip = !claimed && min > 0 && Math.random() < LEVELS.easy.slip ? 1 : 0;
      let best = null, low = Infinity;
      for (const o of list) {
        if (o.steps > min + slip) continue;
        const i = o.t % 9;
        let keep = 6 * (c[o.t] - 1) + (o.t >= 27 ? 0 : 3 + (i % 8 === 0 ? 0 : i % 6 === 1 ? 1 : 2)) + 3 * Math.random();
        if (min === 0) {                             // 聽的牌都沒了的打法,最後才考慮
          c[o.t]--;
          if (!useful(c, need, v.left)) keep += 100;
          c[o.t]++;
        }
        if (keep < low) { low = keep; best = o.t; }
      }
      return best;
    },
    claim(v, list, tile) {
      if (Math.random() > LEVELS.easy.claims) return null;
      const { c, need } = v, t = idx(tile), now = hand0.load(c, need);
      return list.find((o) => {
        if (o.type === 'kong') return false;
        const used = usedTiles(o, t);
        used.forEach((i) => c[i]--);
        const { min } = options(c, need - 1);
        used.forEach((i) => c[i]++);
        return min < now;
      }) || null;
    },
  };

  // ---- 對外 --------------------------------------------------
  const BRAIN = { easy, normal, hard };
  const brainOf = (game) => BRAIN[game._aiLevel] || normal;
  const mixFor = (game) => (game.house && game.house.ligu && brainOf(game) !== hard ? 1 : -1);   // 賭神自己分開算
  function tidy() { if (known[1].size > 30000) forget(); }   // 牌型記太多就重來,省記憶體

  // 打出 t 之後聽的牌還剩幾張值不值得宣告:剩 1 張以上菜鳥就喊,其他人要 3 張;天聽、地聽台數高,一定喊
  function wantsReady(game, v, t) {
    mix = v.ligu ? 0 : -1;
    v.c[t]--;
    const ready = hand0.load(v.c, v.need) === 0, n = ready ? useful(v.c, v.need, v.left) : 0;
    v.c[t]++;
    const early = !game.claimed && game.players.reduce((a, p) => a + p.discards.length, 0) < 8;
    return n >= (early || brainOf(game) === easy ? 1 : 3);
  }

  function act(game, seat, opts) {
    const acts = game.actActions(seat);
    const win = acts.find((a) => a.type === 'tsumo');
    if (win || acts.length < 2) return win || acts[0] || null;
    tidy();
    mix = mixFor(game);
    const v = look(game, seat);
    const legal = new Set(acts.filter((a) => a.type === 'discard').map((a) => idx(a.tile)));
    const choice = brainOf(game).act(v, acts, legal, !!game.mustDiscardAfterClaim);
    if (choice && choice.type) return choice;       // 槓
    const ready = acts.find((a) => a.type === 'ready');
    if (ready && !(opts && opts.declare === false) && wantsReady(game, v, choice)) return ready;
    return { type: 'discard', tile: tileAt(choice) };
  }

  function claim(game, seat) {
    const list = game.claimActions(seat);
    const win = list.find((o) => o.type === 'hu');
    if (win || !list.length) return win || { type: 'pass' };
    tidy();
    mix = mixFor(game);
    const { tile, from } = game.pendingClaims;
    return brainOf(game).claim(look(game, seat), list, tile, from, seat) || { type: 'pass' };
  }

  // 換三張:給出去之後離聽牌最近、進張最多的那三張
  function pickSwap(hand, house) {
    mix = house && house.ligu ? 1 : -1;
    const c = counts(hand), left = new Int8Array(34);
    for (let t = 0; t < 34; t++) left[t] = 4 - c[t];
    let best = null, fewest = 99, most = -1;
    for (let i = 0; i < 34; i++) {
      if (!c[i]) continue;
      c[i]--;
      for (let j = i; j < 34; j++) {
        if (!c[j]) continue;
        c[j]--;
        for (let k = j; k < 34; k++) {
          if (!c[k]) continue;
          c[k]--;
          const s = hand0.load(c, 5);
          if (s <= fewest) {
            const n = useful(c, 5, left);
            if (s < fewest || n > most) { fewest = s; most = n; best = [i, j, k]; }
          }
          c[k]++;
        }
        c[j]++;
      }
      c[i]++;
    }
    return best.map(tileAt);
  }

  const AI = { act, claim, pickSwap, steps, LEVELS };
  if (typeof module !== 'undefined' && module.exports) module.exports = AI;
  root.MJAI = AI;
})(typeof window !== 'undefined' ? window : globalThis);
