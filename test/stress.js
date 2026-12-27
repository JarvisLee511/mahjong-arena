/* ============================================================
   Stress test: thousands of whole hands, checked after every move.
     [1] recognising a win
     [2] a player who claims and kongs at random (reaches every corner)
     [3] the real computer players of all three levels
     [4] the same with 豹子, 骰規, 哩咕哩咕 and 咪幾 switched on
   Run:  node test/stress.js [hands] [seed]      (default 2000, 12345)
   ============================================================ */
const MJ = require('../js/engine.js');
const { Game } = require('../js/game.js');
const AI = require('../js/ai.js');

const N = parseInt(process.argv[2] || '2000', 10);
const SEED = parseInt(process.argv[3] || '12345', 10);
let failures = 0;
function assert(cond, msg) { if (!cond) { failures++; console.error('  ✗ ' + msg); } }
function ok(msg) { console.log('  ✓ ' + msg); }

// ---------------------------------------------------------------
// 1. Win detection
// ---------------------------------------------------------------
console.log('\n[1] 胡牌判定');
const T = (text) => text.trim().split(/\s+/);

assert(MJ.canWin(T('m1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 s1 s2 s3 z1 z1'), 0), '5 順 + 對 應可胡');
assert(MJ.canWin(T('m1 m1 m1 p2 p2 p2 s3 s3 s3 z1 z1 z1 z5 z5 z5 m9 m9'), 0), '5 刻 + 對 應可胡');
assert(MJ.canWin(T('m1 m2 m3 p4 p5 p6 s7 s8 s9 z2 z2'), 2), '2 副露 + 3 順 + 對 應可胡');
assert(!MJ.canWin(T('m1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 s1 s2 s4 z1 z1'), 0), 's1 s2 s4 缺張不應胡');
assert(!MJ.canWin(T('m1 m1 m2 m2 m3 m3 m4 m4 m5 m5 m6 m6 m7 m7 z1 z1 z2'), 0), '七對牌型不應胡(十六張沒有七對)');
assert(!MJ.canWin(T('m1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 s1 s2 s3 z1'), 0), '只有 16 張不應胡');
const waits = (text) => MJ.winningTiles(T(text), []).sort().join(' ');
assert(waits('m1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 s1 s2 s3 z1') === 'z1', '單吊 z1');
assert(waits('m1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 s2 s3 z1 z1') === 's1 s4', '兩面聽 s1 s4');
if (!failures) ok('全部正確');

// ---------------------------------------------------------------
// Checks after every move and at the end of a hand
// ---------------------------------------------------------------
function check(g) {
  const seen = {};
  let total = g.wallCount();
  const count = (t) => { seen[t] = (seen[t] || 0) + 1; };
  for (const p of g.players) {
    total += p.hand.length + p.flowers.length + p.discards.length;
    p.hand.forEach(count); p.flowers.forEach(count); p.discards.forEach(count);
    for (const m of p.melds) { total += m.tiles.length; m.tiles.forEach(count); }
    if (g.phase === 'act') {
      const want = (5 - p.melds.length) * 3 + (p.seat === g.turn ? 2 : 1);
      assert(p.hand.length === want, `手牌數不對 seat ${p.seat}: ${p.hand.length} != ${want} (副露 ${p.melds.length})`);
    }
  }
  for (let i = g.front; i <= g.back; i++) count(g.wall[i]);
  assert(total === 144, `總張數不對: ${total} != 144 (${g.phase})`);
  for (const t in seen) assert(seen[t] <= (t[0] === 'f' ? 1 : 4), `${t} 出現 ${seen[t]} 次`);
}

function checkEnd(g, tally) {
  const r = g.result;
  if (r.type === 'draw') {
    tally.draws++; assert(g.wallCount() === g.reserve(), `流局時牌尾剩 ${g.wallCount()} 張,應該是 ${g.reserve()}`); return;
  }
  tally.wins++;
  if (r.winners.length > 1) tally.multi++;
  for (const w of r.winners) {
    if (!r.flowerWin) {                                         // 八仙過海、七搶一靠花牌胡,不看手牌
      const pl = g.players[w.player];
      const hand = r.selfDraw ? pl.hand : pl.hand.concat([r.winTile]), own = g.roundWind;
      assert(MJ.canWin(hand, pl.melds.length, g.house.ligu), `seat ${w.player} 胡牌但牌型不成立`);
      // 中圈的中、發圈的發、白圈的白:有刻子或槓就多 1 台,沒有就不能多
      const has = !!MJ.DRAGON_NAMES[own] && (hand.filter((t) => t === own).length === 3 || pl.melds.some((m) => m.tiles[0] === own));
      const extra = w.breakdown.filter((b) => /^[中發白]圈$/.test(b.name)).map((b) => b.name + b.tai).join();
      assert(extra === (has ? MJ.DRAGON_NAMES[own] + '圈1' : ''), `${own} 圈多算的台不對:${extra || '沒有'}`);
    }
    assert(w.tai === w.breakdown.reduce((a, b) => a + b.tai, 0), '台數和明細對不起來');
    tally.tai += w.tai; tally.hands++; tally.most = Math.max(tally.most, w.tai);
    w.breakdown.forEach((b) => { tally.names[b.name] = (tally.names[b.name] || 0) + 1; });
  }
  const pay = MJ.payments(r, { dealerIndex: g.dealerIndex, base: 30, per: 10 });
  assert(pay.delta.reduce((a, n) => a + n, 0) === 0, '輸贏加起來不是 0');
  assert(r.winners.every((w) => pay.delta[w.player] > 0), '胡的人沒有贏錢');
  assert(pay.lines.length === r.winners.length * (r.selfDraw ? 3 : 1), '付錢的人數不對');
  const same = g.dice[0] === g.dice[1] && g.dice[1] === g.dice[2], once = MJ.payments({ ...r, times: 1 }, { dealerIndex: g.dealerIndex, base: 30, per: 10 });
  assert(pay.delta.every((n, p) => n === once.delta[p] * (same && g.house.leopard ? 3 : 1)), '豹子的倍數不對');
  if (r.times > 1) tally.leopard++;
}

function play(label, hands, make, move) {
  const tally = { wins: 0, draws: 0, multi: 0, tai: 0, hands: 0, most: 0, leopard: 0, names: {} };
  let moves = 0;
  for (let i = 0; i < hands; i++) {
    try {
      const g = make(i);
      for (let guard = 0; g.phase !== 'over'; guard++) {
        if (guard > 2000) throw new Error('這一局停不下來');
        check(g); move(g); moves++;
      }
      check(g); checkEnd(g, tally);
    } catch (e) { failures++; console.error(`  ✗ 第 ${i} 局: ${e.stack.split('\n').slice(0, 3).join(' | ')}`); }
    if (failures > 10) { console.error('  錯誤太多,停止'); process.exit(1); }
  }
  const part = (n) => (n / hands * 100).toFixed(1) + '%';
  console.log(`  ${label}: ${hands} 局 ${moves} 步 | 胡 ${part(tally.wins)} 流局 ${part(tally.draws)} 一炮多響 ${tally.multi} | 平均 ${(tally.tai / Math.max(1, tally.hands)).toFixed(1)} 台,最大 ${tally.most} 台`);
  return tally;
}

// ---------------------------------------------------------------
// 2. Random claims and kongs, with and without 換三張
// ---------------------------------------------------------------
console.log(`\n[2] 亂吃亂碰亂槓 (seed ${SEED})`);
const rng = MJ.makeRng(SEED);

function lonely(hand) {                                          // 最沒有朋友的那張
  let worst = null, least = Infinity;
  for (const t of hand) {
    const has = (d) => MJ.isSuited(t) && hand.includes(t[0] + (+t[1] + d));
    const n = hand.filter((x) => x === t).length * 2 + (has(-1) || has(1) ? 2 : 0) + (has(-2) || has(2) ? 1 : 0);
    if (n < least) { least = n; worst = t; }
  }
  return worst;
}
function wild(g) {
  if (g.phase === 'swap') { [0, 1, 2, 3].forEach((p) => { if (!g.swapReady(p)) g.selectSwap(p, g.players[p].hand.slice(0, 3)); }); return; }
  if (g.phase === 'act') {
    const acts = g.actActions(g.turn), find = (re) => acts.find((a) => re.test(a.type));
    const special = find(/tsumo/) || (rng() < 0.5 && find(/kong/)) || (rng() < 0.3 && find(/^ready$/));
    const tiles = acts.filter((a) => a.type === 'discard').map((a) => a.tile);
    g.applyAct(g.turn, special || { type: 'discard', tile: lonely(tiles) });
    return;
  }
  const { options } = g.pendingClaims;
  for (const p of Object.keys(options).map(Number)) {
    const list = options[p], take = list.find((o) => o.type === 'hu') || (rng() < 0.35 && list.find((o) => o.type !== 'hu'));
    g.declareClaim(p, take || { type: 'pass' });
  }
}
const names = play('亂打', N, (i) => new Game({ rng, dealerIndex: i & 3, roundWind: MJ.HONORS[(i >> 2) % 7], streak: i % 5, swapMode: i % 3 === 0 }), wild).names;
const known = new Set(MJ.TAI_TABLE.map((row) => row.name));
Object.keys(names).forEach((name) => {
  const plain = name.replace(/x\d+$/, '').replace(/^連\d+拉\d+$/, '連N拉N').replace(/^[中發白]圈$/, '中發白圈');
  assert([...known].some((k) => k === plain || k.includes(plain) || plain.includes(k.replace(/\(.*$/, ''))), `台數表沒有「${name}」`);
});
if (N >= 1000) for (const k of ['中圈', '發圈', '白圈']) assert(names[k] > 0, k + '多算的 1 台一次都沒出現');
console.log('  台型:', Object.entries(names).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${k} ${v}`).join('  '));

// ---------------------------------------------------------------
// 3. The computer players
// ---------------------------------------------------------------
console.log('\n[3] 電腦對打');
function computer(g) {
  if (g.phase === 'swap') { [0, 1, 2, 3].forEach((p) => { if (!g.swapReady(p)) g.selectSwap(p, AI.pickSwap(g.players[p].hand, g.house)); }); return; }
  if (g.phase === 'act') { g.applyAct(g.turn, AI.act(g, g.turn)); return; }
  Object.keys(g.pendingClaims.options).map(Number).forEach((p) => { if (g.phase === 'claim') g.declareClaim(p, AI.claim(g, p)); });
}
for (const [level, name, share] of [['easy', '菜鳥', 0.2], ['normal', '老手', 0.2], ['hard', '賭神', 0.1]]) {
  play(name, Math.max(3, Math.round(N * share)),
    (i) => new Game({ rng, dealerIndex: i & 3, roundWind: MJ.HONORS[i % 7], streak: i % 3, aiLevel: level, swapMode: i % 4 === 0 }), computer);
}

// ---------------------------------------------------------------
// 4. The house rules
// ---------------------------------------------------------------
console.log('\n[4] 豹子、骰規、哩咕哩咕、咪幾都打開');
const house = { leopard: true, dice: true, ligu: true, migi: true };
function pairs(g) {                                              // 只留對子、不吃碰:常常做成哩咕哩咕
  if (g.phase !== 'act') { if (g.phase === 'claim') collect(g); else wild(g); return; }
  const acts = g.actActions(g.turn), special = acts.find((a) => a.type === 'tsumo') || acts.find((a) => a.type === 'ready');
  if (special) { g.applyAct(g.turn, special); return; }
  const hand = g.players[g.turn].hand, count = (t) => hand.filter((x) => x === t).length, list = acts.filter((a) => a.type === 'discard');
  g.applyAct(g.turn, list.sort((a, b) => count(a.tile) % 2 === count(b.tile) % 2 ? count(a.tile) - count(b.tile) : count(b.tile) % 2 - count(a.tile) % 2)[0]);
}
function collect(g) {
  const { options } = g.pendingClaims;
  for (const p of Object.keys(options).map(Number)) if (g.phase === 'claim') g.declareClaim(p, options[p].find((o) => o.type === 'hu') || { type: 'pass' });
}
const make = (level) => (i) => new Game({ rng, dealerIndex: i & 3, roundWind: MJ.HONORS[i % 7], streak: i % 3, aiLevel: level, swapMode: i % 4 === 0, house });
const all = {};
const add = (t) => { Object.entries(t.names).forEach(([k, n]) => { all[k] = (all[k] || 0) + n; }); all.豹子 = (all.豹子 || 0) + t.leopard; };
add(play('亂打', Math.round(N / 2), make('normal'), wild));
add(play('只湊對子', Math.round(N / 2), make('normal'), pairs));
for (const [level, name, share] of [['easy', '菜鳥', 0.2], ['normal', '老手', 0.2], ['hard', '賭神', 0.05]]) add(play(name, Math.max(3, Math.round(N * share)), make(level), computer));
console.log('  出現次數:', ['哩咕哩咕', '咪幾', '骰子全紅', '骰子順子', '豹子'].map((k) => k + ' ' + (all[k] || 0)).join('  '));
if (N >= 1000) for (const k of ['哩咕哩咕', '咪幾', '骰子全紅', '骰子順子', '豹子']) assert(all[k] > 0, k + ' 一次都沒出現');
assert(!all.天聽 && !all.地聽, '開了咪幾,就不會再有天聽、地聽');

console.log(failures ? `\n❌ 有 ${failures} 項失敗` : '\n✅ 全部通過');
process.exit(failures ? 1 : 0);
