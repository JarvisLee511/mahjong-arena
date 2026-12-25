/* ============================================================
   Tests for the computer players: legal, sensible, fast, and the
   three levels really differ.
   Run: node test/ai.js [walls]      (default 120; every wall is played
                                      four times, once per seat)
   ============================================================ */
const assert = require('node:assert/strict');
const MJ = require('../js/engine.js');
const { Game } = require('../js/game.js');
const AI = require('../js/ai.js');

const WALLS = parseInt(process.argv[2] || '120', 10);
const LEVELS = ['easy', 'normal', 'hard'];
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const T = (text) => (text.trim() ? text.trim().split(/\s+/) : []);
const pung = (t) => ({ type: 'pung', tiles: [t, t, t], concealed: false, from: 3 });

// A table with given tiles; everything else is a plain wall.
function rig({ hands = {}, melds = {}, discards = {}, level = 'hard', turn = 0, live = 40 }) {
  const g = new Game({ rng: MJ.makeRng(1), dealerIndex: 0, aiLevel: level });
  const wall = MJ.buildWall().filter((t) => !MJ.isFlower(t));
  const take = (t) => { const i = wall.indexOf(t); assert.ok(i >= 0, 'too many ' + t); wall.splice(i, 1); return t; };
  g.players = [0, 1, 2, 3].map((seat) => ({
    seat, hand: (hands[seat] || []).map(take), flowers: [], _drawn: null,
    melds: (melds[seat] || []).map((m) => ({ ...m, tiles: m.tiles.map(take) })), discards: (discards[seat] || []).map(take),
  }));
  MJ.shuffle(wall, MJ.makeRng(2));
  g.players.forEach((p, s) => {                 // everybody has the right number of tiles
    const want = (5 - p.melds.length) * 3 + (s === turn ? 2 : 1);
    while (p.hand.length < want) p.hand.push(wall.pop());
  });
  g.wall = new Array(144 - wall.length).fill('m1').concat(wall);
  g.front = 144 - wall.length; g.back = g.front + live + g.reserve() - 1;
  Object.assign(g, {
    turn, phase: 'act', result: null, pendingClaims: null, pendingAddKong: null, lastDiscard: null, claimed: true,
    firstGoAround: false, mustDiscardAfterClaim: false, kongPending: false,
    furiten: [false, false, false, false], ready: [null, null, null, null], readyPending: [false, false, false, false],
  });
  return g;
}
const without = (hand, t) => { const h = hand.slice(); h.splice(h.indexOf(t), 1); return h; };
const isLegal = (list, a) => !!a && list.some((x) => x.type === a.type && (x.tile == null || x.tile === a.tile) &&
  (a.type !== 'chow' || x.tiles.join() === a.tiles.join()));

// ---- counting steps ------------------------------------------------
test('steps: 0 is ready, -1 is a win, and one exchange lowers it by exactly one', () => {
  assert.equal(AI.steps(T('m1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 s1 s2 s3 z1 z1'), 0), -1);
  assert.equal(AI.steps(T('m1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 s1 s2 s3 z1'), 0), 0);
  assert.equal(AI.steps(T('m1 m2 m3 p5 p6 z1 z1'), 3), 0);
  const rng = MJ.makeRng(3), tiles = MJ.buildWall().filter((t) => !MJ.isFlower(t));
  for (let n = 0; n < 150; n++) {
    const melds = n % 5, hand = MJ.shuffle(tiles.slice(), rng).slice(0, 16 - 3 * melds), now = AI.steps(hand, melds);
    if (MJ.winningTiles(hand, Array(melds).fill({ tiles: [] })).length) assert.equal(now, 0, hand.join(' '));
    if (now === 0) continue;
    let best = 99;
    for (let i = 0; i < 34; i++) {
      const t = MJ.indexToTile(i);
      if (hand.filter((x) => x === t).length === 4) continue;
      for (const d of new Set(hand)) if (d !== t) best = Math.min(best, AI.steps(without(hand.concat([t]), d), melds));
    }
    assert.equal(best, now - 1, hand.join(' '));
  }
});

// ---- single decisions ----------------------------------------------
test('a ready hand is kept, with the most winning tiles for 老手 and 賭神', () => {
  const hand = T('m3 m3 m4 m5 p3 p4 p4 p4 p5 p6 p7 p8 s2 s2 s2 s3 s4');     // 3萬 leaves 4筒 2條 5條
  for (const level of LEVELS) {
    for (let k = 0; k < 20; k++) {
      const g = rig({ hands: { 0: hand }, level });
      let a = AI.act(g, 0);
      if (a.type === 'ready') { g.applyAct(0, a); a = AI.act(g, 0); }
      assert.equal(a.type, 'discard');
      const waits = MJ.winningTiles(without(hand, a.tile), []);
      assert.ok(waits.length > 0, level + ' broke the hand with ' + a.tile);
      if (level !== 'easy') assert.equal(a.tile, 'm3', level);
    }
  }
});
test('a declared hand: every level throws the drawn tile and takes the win', () => {
  for (const level of LEVELS) {
    const g = rig({ hands: { 0: T('m1 m2 m3 m4 m5 m6 m7 m8 m9 s1 s2 s3 z1 z1 p5 p6 m5') }, level });
    g.ready[0] = 'ready'; g.players[0]._drawn = 'm5';
    assert.deepEqual(AI.act(g, 0), { type: 'discard', tile: 'm5' });
    g.players[0].hand = T('m1 m2 m3 m4 m5 m6 m7 m8 m9 s1 s2 s3 z1 z1 p5 p6 p7'); g.players[0]._drawn = 'p7';
    assert.equal(AI.act(g, 0).type, 'tsumo');
  }
});
test('聽 is declared first, then the tile that keeps the hand ready; never for somebody who did not ask', () => {
  const hand = T('m1 m2 m3 m4 m5 m6 m7 m8 m9 s1 s2 s3 z1 z1 p5 p6 z4');
  for (const level of LEVELS) {
    const g = rig({ hands: { 0: hand }, level });
    assert.deepEqual(AI.act(g, 0), { type: 'ready' }, level);
    g.applyAct(0, { type: 'ready' });
    assert.deepEqual(AI.act(g, 0), { type: 'discard', tile: 'z4' }, level);
    assert.deepEqual(AI.act(rig({ hands: { 0: hand }, level }), 0, { declare: false }), { type: 'discard', tile: 'z4' }, level);
  }
});
test('no 聽 for a wait that is already used up on the table', () => {
  const hand = T('m1 m2 m3 m4 m5 m6 m7 m8 m9 s1 s2 s3 p1 p2 p3 z4 s9');
  const g = rig({ hands: { 0: hand }, discards: { 1: T('z4 z4 z4 s9'), 2: T('s9 s9') } });
  assert.equal(AI.act(g, 0).type, 'discard');
});
test('no 碰 or 吃 that does not help', () => {
  // 吃 6萬 would only split runs that are complete already: the hand gets no closer
  for (const level of ['easy', 'normal']) {
    const g = rig({ hands: { 0: T('m1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 s1 s2 z1 z1') }, level, turn: 3 });
    g.players[3].hand[0] = 'm6';
    g.phase = 'claim';
    g.pendingClaims = { from: 3, tile: 'm6', options: { 0: [{ type: 'chow', tiles: ['m4', 'm5', 'm6'] }, { type: 'chow', tiles: ['m6', 'm7', 'm8'] }] }, declared: {} };
    for (let k = 0; k < 20; k++) assert.deepEqual(AI.claim(g, 0), { type: 'pass' }, level);
  }
});
test('賭神 folds a hopeless hand against a declared one, but not a good one', () => {
  const foe = T('m2 m3 m4 p2 p3 p4 s6 s7 s8 s3 s4 s5 z2 z2 p6 p7');
  const far = rig({ hands: { 0: T('m1 m1 m9 p1 p9 p9 s1 s1 s9 z1 z3 z4 z5 z5 m5 p5 s5'), 1: foe }, discards: { 1: T('z6 z7 z3'), 2: T('z4') }, live: 14 });
  far.ready[1] = 'ready';
  AI.act(far, 0);                               // sees the declaration
  far.players[2].discards.push('m9');           // thrown after it and not taken: safe
  const tile = AI.act(far, 0).tile;
  assert.ok(['m9', 'z3', 'z4', 'z1'].includes(tile), 'a safe tile, not ' + tile);
  const near = rig({ hands: { 0: T('m1 m2 m3 m4 m5 m6 m7 m8 m9 s1 s2 s3 z1 z1 p5 p6 s5'), 1: foe }, live: 30 });
  near.ready[1] = 'ready';
  assert.equal(AI.act(near, 0, { declare: false }).tile, 's5');
});
test('only what is visible counts: a concealed kong of somebody else changes nothing', () => {
  const hand = T('m1 m2 m3 m4 m5 m6 m7 m8 s1 s2 s3 z1 z1 p5 p6 p8 p9');
  const kong = (t) => [{ type: 'kong', subtype: 'an', tiles: [t, t, t, t], concealed: true }];
  const pick = (t) => AI.act(rig({ hands: { 0: hand }, melds: { 2: kong(t) } }), 0, { declare: false }).tile;
  assert.equal(pick('m9'), pick('s9'));
});
test('換三張: three tiles of the hand, and not the good ones', () => {
  const hand = T('m1 m2 m3 m4 m5 m6 p2 p3 p4 s7 s8 s8 z1 z3 z6 m9'), three = AI.pickSwap(hand);
  assert.equal(three.length, 3);
  let rest = hand.slice();
  for (const t of three) { assert.ok(rest.includes(t)); rest = without(rest, t); }
  assert.deepEqual(rest.slice(0, 9), hand.slice(0, 9), 'the three finished runs stay');
});

// ---- 哩咕哩咕 -------------------------------------------------------
const LIGU = { leopard: false, dice: false, ligu: true, migi: false };
const withLigu = (o) => { const g = rig(o); g.house = LIGU; return g; };
test('steps: 哩咕哩咕 counts only when asked, and one exchange lowers it by exactly one', () => {
  const eight = T('p1 p1 p3 p3 p4 p4 p6 p6 p7 p7 s9 s9 z2 z2 z5 z5');
  assert.equal(AI.steps(eight, 0, true), 0); assert.ok(AI.steps(eight, 0) > 0);
  assert.equal(AI.steps(eight.concat(['z5']), 0, true), -1);
  assert.equal(AI.steps(T('p1 p1 p1 p1 p4 p4 p6 p6 p7 p7 s9 s9 z2 z2 z5 z6'), 0, true), 1);      // 四張一樣的當兩對
  assert.equal(AI.steps(T('p1 p1 p3 p3 p4 p4 p6 p6 p7 p7 s9 z2 z5'), 1, true), AI.steps(T('p1 p1 p3 p3 p4 p4 p6 p6 p7 p7 s9 z2 z5'), 1));      // 吃碰過就沒有了
  const rng = MJ.makeRng(5), tiles = MJ.buildWall().filter((t) => !MJ.isFlower(t));
  for (let n = 0; n < 120; n++) {
    const few = MJ.shuffle([...Array(34).keys()], rng).slice(0, 9 + n % 6).map(MJ.indexToTile);
    const hand = MJ.shuffle(tiles.filter((t) => few.includes(t)), rng).slice(0, 16), now = AI.steps(hand, 0, true);
    if (now === 0) continue;
    let best = 99;
    for (let i = 0; i < 34; i++) {
      const t = MJ.indexToTile(i);
      if (hand.filter((x) => x === t).length === 4) continue;
      for (const d of new Set(hand)) if (d !== t) best = Math.min(best, AI.steps(without(hand.concat([t]), d), 0, true));
    }
    assert.equal(best, now - 1, hand.join(' '));
  }
});
test('seven pairs: every level throws a lonely tile, lets the 碰 go, declares and wins', () => {
  const seven = 'p1 p1 p3 p3 p4 p4 p6 p6 s7 s7 s9 s9 z2 z2 ';
  for (const level of LEVELS) for (let k = 0; k < 12; k++) {
    let g = withLigu({ hands: { 0: T(seven + 'm2 z6 m9') }, level });
    assert.ok(['m2', 'z6', 'm9'].includes(AI.act(g, 0).tile), level + ' breaks a pair');
    g = withLigu({ hands: { 0: T(seven + 'm2 z6') }, level, turn: 2 });
    g.players[2].hand[0] = 'p3'; g.phase = 'claim'; g.pendingClaims = { from: 2, tile: 'p3', options: { 0: [{ type: 'pung' }] }, declared: {} };
    assert.deepEqual(AI.claim(g, 0), { type: 'pass' }, level + ' gives the closed hand away');
    g = withLigu({ hands: { 0: T(seven + 'm2 m2 z6') }, level });
    assert.deepEqual(AI.act(g, 0), { type: 'ready' }, level);
    g.applyAct(0, { type: 'ready' }); assert.deepEqual(AI.act(g, 0), { type: 'discard', tile: 'z6' }, level);
    g = withLigu({ hands: { 0: T(seven + 'm2 m2 m2') }, level });
    assert.equal(AI.act(g, 0).type, 'tsumo', level);
  }
});
test('the same hands on a table without the rule: nobody waits for 哩咕哩咕', () => {
  for (const level of LEVELS) {
    const g = rig({ hands: { 0: T('p1 p1 p3 p3 p4 p4 p6 p6 s7 s7 s9 s9 z2 z2 m2 m2 m2') }, level });
    assert.equal(AI.act(g, 0).type, 'discard', level);
  }
});
test('換三張 with 哩咕哩咕: six of the seven pairs stay', () => {
  let rest = T('p1 p1 p3 p3 p4 p4 p6 p6 s7 s7 s9 s9 z2 z2 m2 z6');
  AI.pickSwap(rest, LIGU).forEach((t) => { rest = without(rest, t); });
  assert.equal([...new Set(rest)].filter((t) => rest.filter((x) => x === t).length === 2).length, 6, rest.join(' '));
});

// ---- whole games ---------------------------------------------------
// One seat of level a against three of level b. The same wall is played four times.
function match(a, b, walls, seed, house) {
  const s = { hands: 0, wins: 0, mine: 0, draws: 0, points: 0, ms: [], broke: 0, back: 0, ligu: 0 };
  Math.random = MJ.makeRng(seed);
  for (let i = 0; i < walls * 4; i++) {
    const me = i & 3, wall = i >> 2;
    const g = new Game({ rng: MJ.makeRng(seed * 100003 + wall), dealerIndex: wall & 3, swapMode: wall % 8 === 7, house });
    const levelOf = (seat) => { g._aiLevel = seat === me ? a : b; };
    const clock = (seat, fn) => {
      const t0 = process.hrtime.bigint(), r = fn();
      if (seat === me) s.ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
      return r;
    };
    const taken = {};
    for (let guard = 0; g.phase !== 'over'; guard++) {
      assert.ok(guard < 2000, 'the hand does not end');
      if (g.phase === 'swap') {
        for (let seat = 0; seat < 4; seat++) if (!g.swapReady(seat)) g.selectSwap(seat, AI.pickSwap(g.players[seat].hand, g.house));
        continue;
      }
      if (g.phase === 'act') {
        const seat = g.turn, acts = g.actActions(seat);
        levelOf(seat);
        const x = clock(seat, () => AI.act(g, seat));
        assert.ok(isLegal(acts, x), `${g._aiLevel}: illegal ${JSON.stringify(x)}`);
        if (x.type === 'discard') {
          const { hand, melds } = g.players[seat];
          if (g._aiLevel !== 'hard' && !g.ready[seat] && acts.some((y) => y.type === 'ready') &&
            !MJ.winningTiles(without(hand, x.tile), melds, g.house.ligu).length) s.broke++;
          if (g.mustDiscardAfterClaim && taken[seat] === x.tile) s.back++;
        }
        g.applyAct(seat, x);
      } else {
        const pc = g.pendingClaims;
        for (const key of Object.keys(pc.options)) {
          if (g.phase !== 'claim') break;
          const seat = +key;
          levelOf(seat);
          const x = clock(seat, () => AI.claim(g, seat));
          assert.ok(x.type === 'pass' || isLegal(pc.options[key], x), `${g._aiLevel}: illegal ${JSON.stringify(x)}`);
          if (x.type !== 'pass') taken[seat] = pc.tile;
          g.declareClaim(seat, x);
        }
      }
    }
    s.hands++;
    if (g.result.type !== 'win') { s.draws++; continue; }
    s.wins++;
    s.mine += g.result.winners.filter((w) => w.player === me).length;
    s.ligu += g.result.winners.filter((w) => w.breakdown.some((x) => x.name === '哩咕哩咕')).length;
    s.points += MJ.payments(g.result, { dealerIndex: g.dealerIndex, base: 30, per: 10 }).delta[me];
  }
  s.ms.sort((x, y) => x - y);
  s.share = s.mine / s.wins;
  console.log(`       ${a} against three ${b}${house ? ', 哩咕哩咕 on (won that way: ' + s.ligu + ')' : ''}: ${(100 * s.share).toFixed(1)}% of the wins, ${(100 * s.draws / s.hands).toFixed(1)}% draws, ` +
    `${(s.points / s.hands).toFixed(1)} points a hand, ${s.hands} hands; a decision of ${a} takes ${s.ms[s.ms.length >> 1].toFixed(2)} ms, 99% under ${s.ms[Math.floor(s.ms.length * 0.99)].toFixed(1)} ms`);
  assert.equal(s.broke, 0, 'no ready hand is broken up');
  assert.equal(s.back, 0, 'no claimed tile is thrown back');
  return s;
}
test('賭神 beats three 老手 (25% would be equal)', () => {
  const s = match('hard', 'normal', WALLS, 1);
  assert.ok(s.share > 0.28, 'share of the wins ' + s.share);
  assert.ok(s.ms[Math.floor(s.ms.length * 0.99)] < 30, 'fast enough');
});
test('老手 beats three 菜鳥', () => assert.ok(match('normal', 'easy', WALLS, 2).share > 0.29));
test('菜鳥 loses against three 老手', () => assert.ok(match('easy', 'normal', WALLS, 3).share < 0.21));
test('with 哩咕哩咕 on: still legal and fast, the order of the levels stays, and it does get won', () => {
  const top = match('hard', 'normal', WALLS, 5, LIGU), low = match('easy', 'easy', WALLS, 6, LIGU);
  assert.ok(top.share > 0.28, 'share of the wins ' + top.share);
  assert.ok(top.ms[Math.floor(top.ms.length * 0.99)] < 30, 'fast enough');
  assert.ok(top.ligu + low.ligu > 0, 'nobody ever made it');
});
test('no table ends in a draw too often', () => {
  for (const level of LEVELS) {
    const s = match(level, level, Math.ceil(WALLS / 2), 4);
    assert.ok(s.draws / s.hands < 0.3, level + ' draws ' + s.draws / s.hands);
  }
});

let failures = 0;
for (const { name, fn } of tests) {
  try { fn(); console.log(`[PASS] ${name}`); } catch (error) {
    failures++;
    console.error(`[FAIL] ${name}`);
    console.error(error.stack || error);
  }
}
console.log(`\n${tests.length - failures}/${tests.length} computer player tests passed.`);
if (failures) process.exitCode = 1;
