/* ============================================================
   Mahjong Arena — Taiwanese 16-tile engine (pure logic)
   Works in browser (window.MJ) and Node (module.exports).

   Tile encoding (string):
     m1..m9  萬 (characters)
     p1..p9  筒 (dots)
     s1..s9  條 (bamboo)
     z1..z7  字: 東南西北 中發白  (z1 東 z2 南 z3 西 z4 北 z5 中 z6 發 z7 白)
     f1..f8  花: 春夏秋冬(1-4) 梅蘭菊竹(5-8,照牌面圖)

   Hand size: 16 concealed; dealer draws to 17 to start.
   A win = 5 melds (sets of 3) + 1 pair = 17 tiles.
   House rule 哩咕哩咕: 7 pairs + 1 triplet, all concealed, wins too.
   ============================================================ */

(function (root) {
  'use strict';

  // ---- tile universe ---------------------------------------
  const SUITS = ['m', 'p', 's'];
  const HONORS = ['z1', 'z2', 'z3', 'z4', 'z5', 'z6', 'z7'];
  const FLOWERS = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8'];

  const WIND_NAMES = { z1: '東', z2: '南', z3: '西', z4: '北' };
  const DRAGON_NAMES = { z5: '中', z6: '發', z7: '白' };

  // seat index 0/1/2/3 → seat wind tile
  const SEAT_WIND = ['z1', 'z2', 'z3', 'z4']; // 東南西北

  function tileName(t) {
    if (!t) return '';
    const s = t[0], n = t[1];
    if (s === 'm') return n + '萬';
    if (s === 'p') return n + '筒';
    if (s === 's') return n + '條';
    if (s === 'z') return { 1: '東', 2: '南', 3: '西', 4: '北', 5: '中', 6: '發', 7: '白' }[n];
    if (s === 'f') return { 1: '春', 2: '夏', 3: '秋', 4: '冬', 5: '梅', 6: '蘭', 7: '菊', 8: '竹' }[n];
    return t;
  }

  const isSuited = (t) => t && SUITS.includes(t[0]);
  const isHonor = (t) => t && t[0] === 'z';
  const isFlower = (t) => t && t[0] === 'f';
  const suitOf = (t) => t[0];
  const numOf = (t) => +t[1];

  // build the full 144-tile wall
  function buildWall() {
    const w = [];
    for (const s of SUITS) for (let n = 1; n <= 9; n++) for (let k = 0; k < 4; k++) w.push(s + n);
    for (const z of HONORS) for (let k = 0; k < 4; k++) w.push(z);
    for (const f of FLOWERS) w.push(f); // one each
    return w;
  }

  // Fisher–Yates using an injectable RNG (for reproducible stress tests)
  function shuffle(arr, rng) {
    rng = rng || Math.random;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  // seeded RNG (mulberry32) so stress tests are reproducible
  function makeRng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---- counts helpers --------------------------------------
  // index: m1..m9=0..8, p=9..17, s=18..26, z1..z7=27..33
  function tileIndex(t) {
    const s = t[0], n = +t[1];
    if (s === 'm') return n - 1;
    if (s === 'p') return 9 + n - 1;
    if (s === 's') return 18 + n - 1;
    if (s === 'z') return 27 + n - 1;
    return -1; // flowers excluded from melds
  }
  function indexToTile(i) {
    if (i < 9) return 'm' + (i + 1);
    if (i < 18) return 'p' + (i - 9 + 1);
    if (i < 27) return 's' + (i - 18 + 1);
    return 'z' + (i - 27 + 1);
  }
  function toCounts(tiles) {
    const c = new Array(34).fill(0);
    for (const t of tiles) { const i = tileIndex(t); if (i >= 0) c[i]++; }
    return c;
  }

  // ---- win decomposition -----------------------------------
  // Enumerate every way `counts` (concealed tiles) splits into
  // `needMelds` melds (pung/chow) + exactly one pair.
  // Returns array of decompositions; each = { melds:[{type,tiles}], pair:tile }.
  function enumerate(counts, needMelds) {
    const results = [];

    function firstNonZero(c) {
      for (let i = 0; i < 34; i++) if (c[i] > 0) return i;
      return -1;
    }

    // decompose remaining into exactly `melds` melds, no pair left
    function melds(c, need, acc) {
      if (need === 0) {
        for (let i = 0; i < 34; i++) if (c[i] !== 0) return;
        results.push(acc.slice());
        return;
      }
      const i = firstNonZero(c);
      if (i < 0) return;
      // triplet
      if (c[i] >= 3) {
        c[i] -= 3;
        acc.push({ type: 'pung', tiles: [indexToTile(i), indexToTile(i), indexToTile(i)] });
        melds(c, need - 1, acc);
        acc.pop();
        c[i] += 3;
      }
      // sequence (only suited, i not honor, and not crossing suit/9-boundary)
      if (i < 27) {
        const n = i % 9;
        if (n <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
          c[i]--; c[i + 1]--; c[i + 2]--;
          acc.push({ type: 'chow', tiles: [indexToTile(i), indexToTile(i + 1), indexToTile(i + 2)] });
          melds(c, need - 1, acc);
          acc.pop();
          c[i]++; c[i + 1]++; c[i + 2]++;
        }
      }
    }

    // try each tile as the pair
    for (let p = 0; p < 34; p++) {
      if (counts[p] >= 2) {
        counts[p] -= 2;
        const before = results.length;
        melds(counts, needMelds, []);
        // tag pair onto each new decomposition
        for (let k = before; k < results.length; k++) {
          results[k] = { melds: results[k], pair: indexToTile(p) };
        }
        counts[p] += 2;
      }
    }
    return results;
  }

  // Can the concealed tiles + given number of exposed melds form a win?
  // concealed: array of tile strings (no flowers). exposedMeldCount: 0..4
  function decompositions(concealed, exposedMeldCount) {
    const need = 5 - exposedMeldCount;
    if (concealed.length !== need * 3 + 2) return [];
    return enumerate(toCounts(concealed), need);
  }
  // 只問「胡不胡得了」時不必把每一種拆法都列出來。
  // c[lo..] 能不能剛好拆成刻子和順子:從最小的牌看起,順子要湊幾副只看剩下張數除以 3 的餘數。
  function onlyMelds(c, lo, len) {
    let a = 0, b = 0;                       // 從前一張、前兩張開始的順子各有幾副
    for (let i = lo; i < lo + len; i++) {
      const left = c[i] - a - b;
      if (left < 0) return false;
      const start = left % 3;
      if (start && len !== 9) return false; // 字牌沒有順子
      b = a; a = start;
    }
    return a === 0 && b === 0;
  }
  const GROUPS = [[0, 9], [9, 9], [18, 9], [27, 7]];
  function winsWith(c) {
    let eyes = -1;                          // 眼睛在哪一種花色(張數除以 3 餘 2 的那一種)
    for (let g = 0; g < 4; g++) {
      const lo = GROUPS[g][0], len = GROUPS[g][1];
      let n = 0;
      for (let i = lo; i < lo + len; i++) n += c[i];
      if (n % 3 === 1) return false;
      if (n % 3 === 2) { if (eyes >= 0) return false; eyes = g; }
      else if (!onlyMelds(c, lo, len)) return false;
    }
    if (eyes < 0) return false;
    const lo = GROUPS[eyes][0], len = GROUPS[eyes][1];
    for (let i = lo; i < lo + len; i++) {
      if (c[i] < 2) continue;
      c[i] -= 2;
      const ok = onlyMelds(c, lo, len);
      c[i] += 2;
      if (ok) return true;
    }
    return false;
  }
  // 哩咕哩咕:七個對子加一組刻子,全部在手上。四張一樣的當兩對
  function isLigu(c) {
    let n = 0, triplets = 0;
    for (let i = 0; i < 34; i++) {
      n += c[i];
      if (c[i] === 3) triplets++; else if (c[i] === 1) return false;
    }
    return n === 17 && triplets === 1;
  }
  // ligu = 這桌有開哩咕哩咕
  function canWin(concealed, exposedMeldCount, ligu) {
    if (concealed.length !== (5 - exposedMeldCount) * 3 + 2) return false;
    const c = toCounts(concealed);
    return winsWith(c) || (!!ligu && !exposedMeldCount && isLigu(c));
  }

  // Given a hand (concealed tiles) + exposed melds, list which tiles,
  // if drawn/claimed, complete a win. (聽牌 / waits)
  function winningTiles(concealed, exposedMelds, ligu) {
    if (concealed.length !== (5 - exposedMelds.length) * 3 + 1) return [];
    const c = toCounts(concealed), used = c.slice(), waits = [], pairs = !!ligu && !exposedMelds.length;
    for (const m of exposedMelds) for (const t of m.tiles) used[tileIndex(t)]++;
    for (let i = 0; i < 34; i++) {
      if (used[i] >= 4) continue;           // 四張都在自己這裡,聽不到了
      c[i]++;
      if (winsWith(c) || (pairs && isLigu(c))) waits.push(indexToTile(i));
      c[i]--;
    }
    return waits;
  }
  const isTenpai = (concealed, exposedMelds, ligu) => winningTiles(concealed, exposedMelds, ligu).length > 0;

  // =====================================================================
  //  加玩的規則:開桌的人自己開關,預設都不開
  //    house = { leopard 豹子, dice 骰規, ligu 哩咕哩咕, migi 咪幾 }
  // =====================================================================
  const HOUSE = [
    { id: 'leopard', name: '豹子', note: '開門的三顆骰子擲出一樣的點數,這一局輸贏乘 3,底和台一起乘。' },
    { id: 'dice', name: '骰規', note: '開門擲出全紅(都是 1 或 4)加 1 台,順子(像 2、3、4)加 2 台,誰胡都加。' },
    { id: 'ligu', name: '哩咕哩咕', note: '七個對子加一組刻子也能胡,8 台。不能吃碰槓,四張一樣可以當兩對。' },
    { id: 'migi', name: '咪幾', note: '兩圈內(桌上八張以內)四家都沒吃碰就聽牌,8 台。不開是天聽 8、地聽 4 台。' },
  ];
  // 存檔、連線送來的資料:只認得這四個開關
  function houseOf(x) {
    const h = {};
    for (const r of HOUSE) h[r.id] = !!(x && x[r.id] === true);
    return h;
  }
  // 開門的三顆骰子算什麼。1-1-1 和 4-4-4 是豹子也是全紅:先加台,再乘 3
  function diceRule(dice, house) {
    const h = house || {}, d = (Array.isArray(dice) ? dice : []).slice().sort((a, b) => a - b), out = { times: 1, items: [] };
    if (d.length !== 3) return out;
    if (h.leopard && d[0] === d[2]) out.times = 3;
    if (h.dice && d.every((n) => n === 1 || n === 4)) out.items.push({ name: '骰子全紅', tai: 1 });
    if (h.dice && d[1] === d[0] + 1 && d[2] === d[1] + 1) out.items.push({ name: '骰子順子', tai: 2 });
    return out;
  }

  // =====================================================================
  //  台數 — 明星三缺一官方十六張台數表,並勾選「見花見字」
  //
  //  scoreWin(concealed, ctx) → { tai, breakdown, decomposition, dealerExtra }
  //    concealed   胡牌後的手牌(含胡的那張,不含吃碰槓)
  //    tai / breakdown   每一家付錢的人都要付的台數。胡牌者或放槍者是莊家時,
  //                      已經包含「莊家」和「連N拉N」。
  //    dealerExtra       閒家自摸時莊家要多付的 { tai, breakdown },其他情況是 null。
  //
  //  ctx: {
  //    seatIndex, dealerIndex, streak(連莊數), roundWind(現在是哪一圈,只有中、發、白圈會影響台數),
  //    loserIndex(放槍的人;自摸時 null),
  //    selfDraw, winTile, flowers:[tiles], exposedMelds:[{type,subtype,tiles,concealed}],
  //    isFirstDraw(配牌後第一次摸牌 → 天胡 / 地胡),
  //    byRobKong(搶槓胡), byKongDraw(加槓、暗槓、花牌補進來的那張),
  //    byLastTile(海底最後一張), ready('tian' | 'di' | 'ready' | null),
  //    house(加玩的規則), dice(開門的三顆骰子)
  //  }
  // =====================================================================
  const MAX_STREAK = 10;

  // 給說明畫面用,順序照官方台數表;七搶一是本桌自己加的規則,最後幾條要開桌時打開才算
  const TAI_TABLE = [
    { name: '莊家', tai: 1, note: '莊家胡牌,或胡的是莊家的牌。閒家自摸時只有莊家那一份多付。' },
    { name: '連N拉N', tai: 2, note: '每連莊一次加 2 台,和莊家同時算:連1拉1 共 3 台、連2拉2 共 5 台,最多算到連10拉10。' },
    { name: '三元牌', tai: 1, note: '中、發、白的刻子,一組 1 台。' },
    { name: '中發白圈', tai: 1, note: '打中圈的時候有中的刻子或槓,多 1 台。發圈的發、白圈的白也一樣,大三元、小三元照加。' },
    { name: '三暗刻', tai: 2, note: '三副自己摸到的刻子。胡別人打的牌湊成的那一副不算。' },
    { name: '四暗刻', tai: 5, note: '四副自己摸到的刻子。' },
    { name: '五暗刻', tai: 8, note: '五副自己摸到的刻子。' },
    { name: '全求', tai: 2, note: '吃、碰、明槓到手裡只剩一張,單吊胡牌。不再算獨聽。' },
    { name: '春夏秋冬', tai: 2, note: '湊滿春、夏、秋、冬四張花。' },
    { name: '梅蘭竹菊', tai: 2, note: '湊滿梅、蘭、竹、菊四張花。' },
    { name: '混一色', tai: 4, note: '一種花色加上字牌。' },
    { name: '清一色', tai: 8, note: '整副都是同一種花色,或整副都是字牌。' },
    { name: '大三元', tai: 8, note: '中、發、白三組刻子。不再算三元牌。' },
    { name: '小三元', tai: 4, note: '中、發、白其中兩組刻子,另一種當眼睛。不再算三元牌。' },
    { name: '大四喜', tai: 16, note: '東、南、西、北四組刻子。不再算風牌。' },
    { name: '小四喜', tai: 8, note: '東、南、西、北其中三組刻子,另一種當眼睛。不再算風牌。' },
    { name: '八仙過海', tai: 8, note: '自己拿到全部八張花,立刻胡牌,三家都要付。' },
    { name: '平胡', tai: 2, note: '五副順子,眼睛不是字牌,沒有花也沒有字。自摸、獨聽、胡在眼睛都不算。' },
    { name: '碰碰胡', tai: 4, note: '五副都是刻子或槓,沒有順子。' },
    { name: '地胡', tai: 16, note: '閒家配牌後第一次摸牌就自摸。' },
    { name: '天胡', tai: 24, note: '莊家配完牌、還沒打出第一張就已經胡牌。' },
    { name: '獨聽', tai: 1, note: '只聽一種牌。' },
    { name: '地聽', tai: 4, note: '打出來的牌還在八張以內、四家都沒有吃碰時就宣告聽牌。不再算聽牌,過水就失效。' },
    { name: '天聽', tai: 8, note: '莊家打出第一張牌就宣告聽牌。不再算聽牌,過水就失效。' },
    { name: '自摸', tai: 1, note: '自己摸到胡的那張牌。' },
    { name: '門清', tai: 1, note: '沒有吃、碰、明槓,胡別人打的牌。' },
    { name: '門清自摸', tai: 3, note: '沒有吃、碰、明槓又自摸。已經包含門清和自摸。' },
    { name: '風牌', tai: 1, note: '見字算台:東、南、西、北的刻子,一組 1 台,不看圈風和門風。' },
    { name: '花牌', tai: 1, note: '見花算台:一張 1 台,不看方位。' },
    { name: '海底撈月', tai: 1, note: '摸最後一張牌自摸。' },
    { name: '槓上開花', tai: 1, note: '加槓、暗槓或摸到花之後,用補進來的那張牌自摸。' },
    { name: '聽牌', tai: 1, note: '有宣告聽牌再胡。' },
    { name: '搶槓胡', tai: 1, note: '別人加槓的那張剛好是你要胡的牌,算加槓的人放槍。' },
    { name: '無字無花', tai: 2, note: '整副沒有字牌,也沒有花牌。' },
    { name: '槓牌', tai: 1, note: '明槓或加槓,一組 1 台。' },
    { name: '暗槓', tai: 2, note: '暗槓一組 2 台,不再算槓牌。' },
    { name: '七搶一', tai: 8, note: '本桌規則:手上有七張花,別人摸到第八張時直接胡他。' },
    { name: '哩咕哩咕', tai: 8, house: 'ligu', note: '七個對子加一組刻子,沒有吃碰槓,四張一樣可以當兩對。門清不另外算,自摸、獨聽、字牌刻子、混一色照加。' },
    { name: '咪幾', tai: 8, house: 'migi', note: '兩圈內(桌上打出八張以內)、四家都還沒有吃、碰、明槓,就宣告聽牌。取代天聽和地聽,過水就失效。' },
    { name: '骰子全紅', tai: 1, house: 'dice', note: '開門的三顆骰子都是 1 或 4。' },
    { name: '骰子順子', tai: 2, house: 'dice', note: '開門的三顆骰子連號,像 2、3、4。' },
  ];

  function scoreWin(concealed, ctx) {
    ctx = ctx || {};
    const exposed = ctx.exposedMelds || [], ligu = !!(ctx.house && ctx.house.ligu);
    const decs = decompositions(concealed, exposed.length);
    if (ligu && !exposed.length && isLigu(toCounts(concealed))) decs.push(pairsOf(concealed));
    if (!decs.length) return null;

    // 胡之前聽幾種牌(莊家天胡沒有「聽」的階段,不算獨聽)
    let singleWait = false;
    const at = ctx.winTile ? concealed.indexOf(ctx.winTile) : -1;
    if (at >= 0 && !isHeavenly(ctx)) {
      const before = concealed.slice();
      before.splice(at, 1);
      singleWait = winningTiles(before, exposed, ligu).length === 1;
    }

    let best = null;
    for (const dec of decs) {
      const s = scoreDecomposition(dec, exposed, ctx, singleWait);
      if (!best || s.tai > best.tai) best = s;
    }
    return withDealer(best, ctx);
  }

  // 哩咕哩咕的拆法:一組刻子和七個對子
  function pairsOf(concealed) {
    const c = toCounts(concealed), pairs = [], melds = [];
    for (let i = 0; i < 34; i++) {
      const t = indexToTile(i);
      if (c[i] === 3) melds.push({ type: 'pung', tiles: [t, t, t] });
      else for (let k = 0; k < c[i]; k += 2) pairs.push(t);
    }
    return { ligu: true, melds, pair: null, pairs };
  }

  // 花胡:'八仙過海'(自己湊滿八張花)或 '七搶一'(搶別人摸到的第八張)
  function scoreFlowerWin(name, ctx) {
    const s = { tai: 8, breakdown: [{ name, tai: 8 }], decomposition: null };
    return withDealer(s, Object.assign({}, ctx, { selfDraw: name === '八仙過海' }));
  }

  const isHeavenly = (ctx) => !!(ctx.isFirstDraw && ctx.selfDraw && (ctx.seatIndex || 0) === ctx.dealerIndex);

  function scoreDecomposition(dec, exposed, ctx, singleWait) {
    const bd = [];
    const add = (name, tai) => { if (tai) bd.push({ name, tai }); };
    const many = (name, n, each) => add(n > 1 ? name + 'x' + n : name, n * each);
    const selfDraw = !!ctx.selfDraw;
    const winTile = ctx.winTile || null;
    const flowers = ctx.flowers || [], migi = !!(ctx.house && ctx.house.migi);
    const pair = dec.pair;

    const pungs = [], chows = [];
    let big = 0, small = 0, ownTriplets = 0;     // 槓牌 / 暗槓 / 暗刻
    for (const m of exposed) {
      if (m.type === 'chow') { chows.push(m); continue; }
      pungs.push(m);
      if (m.type === 'kong') { if (m.subtype === 'an') small++; else big++; }
      if (m.concealed) ownTriplets++;
    }
    for (const m of dec.melds) {
      if (m.type === 'chow') { chows.push(m); continue; }
      pungs.push(m);
      // 胡別人打的牌時,能當成碰的就當成碰:那一副不是暗刻
      if (selfDraw || m.tiles[0] !== winTile) ownTriplets++;
    }
    const closed = exposed.every((m) => m.concealed);   // 暗槓不影響門清
    const allTiles = dec.ligu ? dec.pairs.slice() : [pair];
    for (const m of pungs) allTiles.push(m.tiles[0]);
    for (const m of chows) allTiles.push(m.tiles[0]);
    const suits = new Set(allTiles.filter(isSuited).map(suitOf));
    const honors = allTiles.some(isHonor);

    const dragons = pungs.filter((m) => DRAGON_NAMES[m.tiles[0]]);
    const winds = pungs.filter((m) => WIND_NAMES[m.tiles[0]]);
    const bigDragons = dragons.length === 3, smallDragons = dragons.length === 2 && !!DRAGON_NAMES[pair];
    const bigWinds = winds.length === 4, smallWinds = winds.length === 3 && !!WIND_NAMES[pair];

    // 以下順序照官方台數表
    if (!bigDragons && !smallDragons) for (const m of dragons) add('三元牌(' + DRAGON_NAMES[m.tiles[0]] + ')', 1);
    // 中圈的中、發圈的發、白圈的白多 1 台(只當眼睛不算)。東南西北圈沒有這一條
    if (dragons.some((m) => m.tiles[0] === ctx.roundWind)) add(DRAGON_NAMES[ctx.roundWind] + '圈', 1);
    if (ownTriplets === 3) add('三暗刻', 2);
    else if (ownTriplets === 4) add('四暗刻', 5);
    else if (ownTriplets === 5) add('五暗刻', 8);
    const lastOne = exposed.length === 5 && exposed.every((m) => !m.concealed);
    if (lastOne) add('全求', 2);
    if (flowers.filter((f) => +f[1] <= 4).length === 4) add('春夏秋冬', 2);
    if (flowers.filter((f) => +f[1] >= 5).length === 4) add('梅蘭竹菊', 2);
    if (suits.size === 1 && honors) add('混一色', 4);
    if (suits.size + (honors ? 1 : 0) === 1) add('清一色', 8);
    if (bigDragons) add('大三元', 8);
    if (smallDragons) add('小三元', 4);
    if (bigWinds) add('大四喜', 16);
    if (smallWinds) add('小四喜', 8);
    if (chows.length === 5 && !selfDraw && !honors && !flowers.length && !singleWait &&
        dec.melds.some((m) => m.tiles.includes(winTile))) add('平胡', 2);
    if (pungs.length === 5) add('碰碰胡', 4);
    if (dec.ligu) add('哩咕哩咕', 8);
    if (ctx.isFirstDraw && selfDraw) {
      if (isHeavenly(ctx)) add('天胡', 24); else add('地胡', 16);
    }
    if (singleWait && !lastOne) add('獨聽', 1);
    if (migi && (ctx.ready === 'di' || ctx.ready === 'tian')) add('咪幾', 8);
    else if (ctx.ready === 'di') add('地聽', 4);
    else if (ctx.ready === 'tian') add('天聽', 8);
    if (dec.ligu) add('自摸', selfDraw ? 1 : 0);      // 一定門清,門清不另外算
    else if (selfDraw && closed) add('門清自摸', 3);
    else if (selfDraw) add('自摸', 1);
    else if (closed) add('門清', 1);
    if (!bigWinds && !smallWinds) for (const m of winds) add('風牌(' + WIND_NAMES[m.tiles[0]] + ')', 1);
    many('花牌', flowers.length, 1);
    if (ctx.byLastTile && selfDraw) add('海底撈月', 1);
    if (ctx.byKongDraw && selfDraw) add('槓上開花', 1);
    if (ctx.ready === 'ready') add('聽牌', 1);
    if (ctx.byRobKong) add('搶槓胡', 1);
    if (!honors && !flowers.length) add('無字無花', 2);
    many('槓牌', big, 1);
    many('暗槓', small, 2);

    return { tai: sumTai(bd), breakdown: bd, decomposition: dec };
  }

  const sumTai = (list) => list.reduce((a, x) => a + x.tai, 0);

  // 莊家和連莊只算在莊家的輸贏上:winner 或 payer 是莊家才有
  function dealerTai(o) {
    const list = [];
    if (o.dealerIndex == null || (o.winner !== o.dealerIndex && o.payer !== o.dealerIndex)) return list;
    list.push({ name: '莊家', tai: 1 });
    const n = Math.min(MAX_STREAK, Math.max(0, Math.floor(+o.streak || 0)));
    if (n) list.push({ name: '連' + n + '拉' + n, tai: 2 * n });
    return list;
  }

  function withDealer(s, ctx) {
    const winner = ctx.seatIndex || 0, dealerIndex = ctx.dealerIndex, streak = ctx.streak;
    const drawn = ctx.selfDraw || ctx.loserIndex == null;
    const everybody = dealerTai({ winner, payer: drawn ? null : ctx.loserIndex, dealerIndex, streak });
    const extra = ctx.selfDraw && dealerIndex != null && winner !== dealerIndex
      ? dealerTai({ winner, payer: dealerIndex, dealerIndex, streak }) : null;
    const breakdown = everybody.concat(s.breakdown, diceRule(ctx.dice, ctx.house).items);
    return {
      tai: sumTai(breakdown), breakdown, decomposition: s.decomposition,
      dealerExtra: extra ? { tai: sumTai(extra), breakdown: extra } : null,
    };
  }

  // 一局的輸贏:result 是 game.result(一家胡、一炮多響、花胡、流局都可以)
  //   points = (base + tai × per) × result.times(豹子是 3);自摸三家付,放槍由放槍的人付給每一個胡的人
  function payments(result, opts) {
    const { dealerIndex = null, base = 0, per = 0 } = opts || {};
    const delta = [0, 0, 0, 0], lines = [];
    if (!result || result.type !== 'win') return { delta, lines };
    for (const w of result.winners || []) {
      const drawn = result.loser == null;
      for (let from = 0; from < 4; from++) {
        if (from === w.player || (!drawn && from !== result.loser)) continue;
        const extra = drawn && from === dealerIndex && w.dealerExtra ? w.dealerExtra.tai : 0;
        const tai = w.tai + extra, points = (base + tai * per) * (result.times || 1);
        delta[from] -= points;
        delta[w.player] += points;
        lines.push({ from, to: w.player, tai, points });
      }
    }
    return { delta, lines };
  }

  // ---- exports ---------------------------------------------
  const MJ = {
    SUITS, HONORS, FLOWERS, SEAT_WIND, WIND_NAMES, DRAGON_NAMES,
    tileName, isSuited, isHonor, isFlower, suitOf, numOf,
    buildWall, shuffle, makeRng,
    tileIndex, indexToTile, toCounts,
    enumerate, decompositions, canWin, winningTiles, isTenpai,
    scoreWin, scoreFlowerWin, dealerTai, payments, TAI_TABLE,
    HOUSE, houseOf, diceRule,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = MJ;
  root.MJ = MJ;
})(typeof window !== 'undefined' ? window : globalThis);
