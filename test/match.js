/* ============================================================
   一場打多久:一圈、一雀(東南西北四圈)、一雀加中發白圈(七圈)。
   執行:node test/match.js
   ============================================================ */
'use strict';
const assert = require('node:assert/strict');
const MJ = require('../js/engine.js');
const { Game, MAX_STREAK } = require('../js/game.js');
const AI = require('../js/ai.js');
const Match = require('../js/match.js');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const plain = (v) => JSON.parse(JSON.stringify(v));
const ORDER = ['東風圈', '南風圈', '西風圈', '北風圈', '中圈', '發圈', '白圈'];
const WANT = { round: ORDER.slice(0, 1), game: ORDER.slice(0, 4), dragon: ORDER };
const cfgOf = (len) => ({ len, stake: '30/10' });

// 一局的結果:winner 胡了別人的牌,winner 是空的就是流局
const ended = (winner) => (winner == null ? { type: 'draw' } : { type: 'win', selfDraw: false, loser: (winner + 1) & 3, winTile: 'm1', winners: [{ player: winner, tai: 2, breakdown: [] }] });
// 打一整場,回傳每一局是哪一圈、誰做莊。next(state) 給這一局的結果
function whole(len, first, next) {
  const cfg = cfgOf(len), m = Match.create(first, 0), hands = [];
  while (!Match.over(m, cfg)) {
    assert.ok(hands.length < 5000, '這一場停不下來');
    hands.push({ round: Match.ROUNDS[m.roundWind], dealer: m.dealerIndex, streak: m.streak });
    Match.settle(m, next(m), cfg);
  }
  return { m, cfg, hands };
}
const changes = (list) => list.filter((x, i) => x !== list[i - 1]);

test('都不連莊:一圈 4 局、一雀 16 局、加中發白圈 28 局,每一圈四個人各做一次莊', () => {
  for (const len of Object.keys(WANT)) for (let first = 0; first < 4; first++) {
    const { m, hands } = whole(len, first, (s) => ended((s.dealerIndex + 1) & 3));
    assert.equal(hands.length, WANT[len].length * 4); assert.equal(hands.length, Match.LENGTHS[len].passes);
    WANT[len].forEach((name, k) => {
      const four = hands.slice(k * 4, k * 4 + 4);
      assert.deepEqual(four.map((h) => h.round), Array(4).fill(name));
      assert.deepEqual(four.map((h) => h.dealer), [0, 1, 2, 3].map((n) => (first + n) & 3), '從起莊的人開始輪');
    });
    assert.equal(Match.ROUNDS[m.roundWind], WANT[len].at(-1), '打完了還是停在最後一圈');
  }
});

test('有連莊、有流局:圈照順序走,不會跳過也不會回頭,連莊的時候不換圈', () => {
  const rng = MJ.makeRng(20);
  for (let i = 0; i < 1500; i++) {
    const len = ['round', 'game', 'dragon'][i % 3], keep = rng();                    // 每一場連莊的機會都不一樣
    const { m, hands } = whole(len, i & 3, (s) => (rng() < 0.12 ? ended(null) : ended(rng() < keep * 0.8 ? s.dealerIndex : (s.dealerIndex + 1 + Math.floor(rng() * 3)) & 3)));
    assert.deepEqual(changes(hands.map((h) => h.round)), WANT[len]);
    assert.ok(hands.length >= Match.LENGTHS[len].passes); assert.ok(hands.every((h) => h.streak <= MAX_STREAK));
    hands.forEach((h, k) => { if (h.streak) { assert.equal(h.round, hands[k - 1].round); assert.equal(h.dealer, hands[k - 1].dealer); } });
    assert.equal(m.scores.reduce((a, b) => a + b, 0), 0);
  }
});

test('結算上寫的進度:名稱、下一局是哪一圈、換過幾次莊', () => {
  const at = (len, passes) => { const m = Match.create(0, 0), cfg = cfgOf(len); for (let i = 0; i < passes; i++) Match.settle(m, ended((m.dealerIndex + 1) & 3), cfg); return Match.progress(m, cfg); };
  assert.equal(at('round', 3), '一圈 · 東風圈 · 換過 3/4 莊');
  assert.equal(at('game', 15), '一雀 · 北風圈 · 換過 15/16 莊');
  assert.equal(at('dragon', 15), '一雀加中發白圈 · 北風圈 · 換過 15/28 莊');
  assert.equal(at('dragon', 16), '一雀加中發白圈 · 中圈 · 換過 16/28 莊');
  assert.equal(at('dragon', 20), '一雀加中發白圈 · 發圈 · 換過 20/28 莊');
  assert.equal(at('dragon', 28), '一雀加中發白圈 · 白圈 · 換過 28/28 莊');
});

test('存檔再讀回來:不管打到哪一圈,接下去都一樣', () => {
  for (const len of Object.keys(WANT)) {
    const cfg = cfgOf(len), rng = MJ.makeRng(3); let a = Match.create(2, 1);
    while (!Match.over(a, cfg)) {
      const b = Match.restore(plain(a)); assert.deepEqual(plain(b), plain(a));
      const r = ended(rng() < 0.3 ? a.dealerIndex : (a.dealerIndex + 1) & 3);
      Match.settle(a, r, cfg); Match.settle(b, plain(r), cfg); assert.deepEqual(plain(b), plain(a)); a = b;
    }
  }
  assert.equal(Match.restore({ roundWind: 'm5' }).roundWind, 'z1', '看不懂的圈當作東風圈');
  assert.equal(Match.lengthOf({}).name, '一圈'); assert.equal(Match.lengthOf({ len: '沒看過' }).name, '一圈', '看不懂的長度當作一圈');
});

test('同一副牌在七圈的台數:只有中圈的中、發圈的發、白圈的白多 1 台,其他都一樣', () => {
  const at = (dragon, roundWind) => plain(MJ.scoreWin(['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p7', 'p8', 'p9', dragon, dragon, dragon, 'z1', 'z1', 'z1', 's2', 's2'],
    { selfDraw: false, winTile: 's2', seatIndex: 1, dealerIndex: 0, roundWind, flowers: ['f1'] }));
  for (const dragon of ['z5', 'z6', 'z7']) {
    const usual = at(dragon, 'z1');
    for (const name of ['風牌(東)', '三元牌(' + MJ.DRAGON_NAMES[dragon] + ')']) assert.ok(usual.breakdown.some((b) => b.name === name && b.tai === 1), name + '要算 1 台');
    for (const [round, name] of Object.entries(Match.ROUNDS)) {
      const s = at(dragon, round);
      if (round !== dragon) { assert.deepEqual(s, usual, name + '不應該多算'); continue; }
      assert.equal(s.tai, usual.tai + 1); assert.deepEqual(s.breakdown.filter((b) => b.name === name), [{ name, tai: 1 }]);      // 明細寫的就是這一圈的名字
      assert.deepEqual(s.breakdown.filter((b) => b.name !== name), usual.breakdown);
    }
  }
});

// 電腦打電腦,真的打完一整場。每一局都看畫面資料寫的是哪一圈、有沒有提早散場
test('四個電腦真的打完一雀加中發白圈', () => {
  const rng = MJ.makeRng(77), cfg = cfgOf('dragon'), people = ['甲', '乙', '丙', '丁'].map((name) => ({ name, bust: 'g1' }));
  const m = Match.create(1, 0), seen = [];
  for (let hands = 0; !Match.over(m, cfg); hands++) {
    assert.ok(hands < 400, '這一場停不下來');
    let g = new Game({ rng, dealerIndex: m.dealerIndex, roundWind: m.roundWind, streak: m.streak, aiLevel: 'easy', allowMultiHu: true });
    if (hands % 5 === 0) g = Game.fromState(plain(g.exportState()), { rng });       // 重新整理
    const look = () => Match.view({ G: g, M: m, cfg, seat: hands & 3, people, last: null });
    assert.equal(look().roundWind, m.roundWind); assert.equal(g.roundWind, m.roundWind); seen.push(Match.ROUNDS[look().roundWind]);
    for (let n = 0; g.phase !== 'over'; n++) {
      assert.ok(n < 2000, '這一局停不下來');
      if (g.phase === 'act') g.applyAct(g.turn, AI.act(g, g.turn)); else Object.keys(g.pendingClaims.options).map(Number).forEach((p) => { if (g.phase === 'claim') g.declareClaim(p, AI.claim(g, p)); });
    }
    Match.settle(m, g.result, cfg);
    const v = look(); assert.equal(v.roundOver, m.dealerPasses === 28); assert.equal(!!v.ranking, v.roundOver); assert.equal(v.progress, Match.progress(m, cfg));
  }
  assert.deepEqual(changes(seen), ORDER); assert.equal(m.scores.reduce((a, b) => a + b, 0), 0); assert.ok(seen.length >= 28);
  console.log('       打了 ' + seen.length + ' 局:' + ORDER.map((n) => n + ' ' + seen.filter((x) => x === n).length).join('、'));
});

let bad = 0;
for (const { name, fn } of tests) { try { fn(); console.log('[PASS] ' + name); } catch (e) { bad++; console.error('[FAIL] ' + name + '\n' + (e.stack || e)); } }
console.log('\n' + (tests.length - bad) + '/' + tests.length + ' 項通過');
process.exitCode = bad ? 1 : 0;
