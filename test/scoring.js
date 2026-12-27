/* ============================================================
   Scoring tests: one or more hands for every line of the official
   16-tile table (option 見花見字), plus who pays what.
   Run: node test/scoring.js
   ============================================================ */
const assert = require('node:assert/strict');
const MJ = require('../js/engine.js');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const T = (text) => (text.trim() ? text.trim().split(/\s+/) : []);
const chow = (text) => ({ type: 'chow', tiles: T(text), concealed: false });
const pung = (t) => ({ type: 'pung', tiles: [t, t, t], concealed: false });
const kong = (t, subtype) => ({ type: 'kong', subtype, tiles: [t, t, t, t], concealed: subtype === 'an' });

// Seat 1 wins, seat 0 is the dealer, seat 2 pays: no dealer tai unless a case says so.
function score(hand, win, ctx = {}) {
  const base = { seatIndex: 1, dealerIndex: 0, loserIndex: ctx.selfDraw ? null : 2, flowers: [], exposedMelds: [], winTile: win };
  return MJ.scoreWin(T(hand), { ...base, ...ctx });
}
function expectTai(result, expected) {
  assert.ok(result, 'the hand must be a win');
  const got = {};
  for (const b of result.breakdown) got[b.name] = (got[b.name] || 0) + b.tai;
  assert.deepEqual(got, expected);
  assert.equal(result.tai, Object.values(expected).reduce((a, n) => a + n, 0), 'tai is the sum of the breakdown');
}

const PLAIN = 'm1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 s1 s2 s3 z1 z1';   // waits for z1 only

// ---- 莊家 / 連N拉N ------------------------------------------------
test('neither winner nor discarder is the dealer: no dealer tai, whatever the streak', () => {
  const s = score(PLAIN, 'z1', { streak: 5 });
  expectTai(s, { 獨聽: 1, 門清: 1 });
  assert.equal(s.dealerExtra, null);
});
test('連1拉1 makes 3 with 莊家, 連2拉2 makes 5, for a winning and for a paying dealer', () => {
  expectTai(score(PLAIN, 'z1', { seatIndex: 0, streak: 0 }), { 莊家: 1, 獨聽: 1, 門清: 1 });
  expectTai(score(PLAIN, 'z1', { seatIndex: 0, streak: 1 }), { 莊家: 1, 連1拉1: 2, 獨聽: 1, 門清: 1 });
  expectTai(score(PLAIN, 'z1', { loserIndex: 0, streak: 0 }), { 莊家: 1, 獨聽: 1, 門清: 1 });
  expectTai(score(PLAIN, 'z1', { loserIndex: 0, streak: 2 }), { 莊家: 1, 連2拉2: 4, 獨聽: 1, 門清: 1 });
});
test('the streak counts 10 at most', () => {
  expectTai(score(PLAIN, 'z1', { seatIndex: 0, streak: 13 }), { 莊家: 1, 連10拉10: 20, 獨聽: 1, 門清: 1 });
});
test('self-draw of a non-dealer: only the dealer pays the dealer tai', () => {
  const s = score(PLAIN, 'z1', { selfDraw: true, streak: 2 });
  expectTai(s, { 獨聽: 1, 門清自摸: 3 });
  assert.deepEqual(s.dealerExtra, { tai: 5, breakdown: [{ name: '莊家', tai: 1 }, { name: '連2拉2', tai: 4 }] });
});
test('self-draw of the dealer: all three pay it, nothing extra', () => {
  const s = score(PLAIN, 'z1', { selfDraw: true, seatIndex: 0, streak: 2 });
  expectTai(s, { 莊家: 1, 連2拉2: 4, 獨聽: 1, 門清自摸: 3 });
  assert.equal(s.dealerExtra, null);
});
test('dealerTai lists the pair winner / payer', () => {
  assert.deepEqual(MJ.dealerTai({ winner: 1, payer: 2, dealerIndex: 0, streak: 3 }), []);
  assert.deepEqual(MJ.dealerTai({ winner: 1, payer: 0, dealerIndex: 0, streak: 0 }), [{ name: '莊家', tai: 1 }]);
  assert.deepEqual(MJ.dealerTai({ winner: 0, payer: 2, dealerIndex: 0, streak: 3 }), [{ name: '莊家', tai: 1 }, { name: '連3拉3', tai: 6 }]);
});

// ---- 三元牌 / 風牌 -------------------------------------------------
test('every dragon triplet and every wind triplet is 1, wherever the player sits', () => {
  expectTai(score('m1 m2 m3 m4 m5 m6 p2 p3 p4 s5 s5', 's5', { exposedMelds: [pung('z5'), pung('z4')] }),
    { '三元牌(中)': 1, '風牌(北)': 1, 獨聽: 1 });
  expectTai(score('m1 m2 m3 p2 p3 p4 s5 s5', 's5', { exposedMelds: [pung('z1'), pung('z2'), kong('z6', 'big')] }),
    { '三元牌(發)': 1, 獨聽: 1, '風牌(東)': 1, '風牌(南)': 1, 槓牌: 1 });
});
test('小三元 4 and 大三元 8 replace the single triplets', () => {
  expectTai(score('m1 m2 m3 p2 p3 p4 s4 s5 s6 z7 z7', 's5', { exposedMelds: [pung('z5'), pung('z6')] }), { 小三元: 4, 獨聽: 1 });
  expectTai(score('m1 m2 m3 p2 p3 p4 s5 s5', 's5', { exposedMelds: [pung('z5'), pung('z6'), pung('z7')] }), { 大三元: 8, 獨聽: 1 });
});
const ROUND = { z5: '中圈', z6: '發圈', z7: '白圈' };
test('中 in 中圈, 發 in 發圈, 白 in 白圈: 1 more, as a triplet or a kong, open or concealed', () => {
  const runs = 'm1 m2 m3 m4 m5 m6 p2 p3 p4 ';
  for (const [t, name] of Object.entries(ROUND)) {
    const own = { [`三元牌(${name[0]})`]: 1, [name]: 1 }, at = (...melds) => ({ roundWind: t, exposedMelds: melds });
    expectTai(score(runs + 's5 s5', 's5', at(pung(t), chow('s7 s8 s9'))), { ...own, 獨聽: 1 });
    expectTai(score(runs + 's5 s5', 's5', at(kong(t, 'big'), chow('s7 s8 s9'))), { ...own, 獨聽: 1, 槓牌: 1 });
    expectTai(score(runs + 's5 s5', 's5', at(kong(t, 'add'), chow('s7 s8 s9'))), { ...own, 獨聽: 1, 槓牌: 1 });
    expectTai(score(runs + 's5 s5', 's5', at(kong(t, 'an'), chow('s7 s8 s9'))), { ...own, 獨聽: 1, 暗槓: 2 });
    expectTai(score(runs + `${t} ${t} ${t} s5 s5`, 's5', at(chow('s7 s8 s9'))), { ...own, 獨聽: 1 });         // 手裡的暗刻
    expectTai(score(runs + `${t} ${t} ${t} s5 s5`, t, at(chow('s7 s8 s9'))), own);                         // 胡別人打的那一張
    expectTai(score(runs + `${t} ${t} ${t} s5 s5`, t, { ...at(chow('s7 s8 s9')), selfDraw: true }), { ...own, 自摸: 1 });
    expectTai(score(runs + `s4 s5 s6 ${t} ${t}`, 's5', at(chow('s7 s8 s9'))), { 獨聽: 1 });                  // 只是眼睛
  }
});
test('a dragon in any other round is 1 as always, and a wind in its own round gets nothing extra', () => {
  const hand = 'm1 m2 m3 m4 m5 m6 p2 p3 p4 s5 s5';
  for (const roundWind of [undefined, null, ...MJ.HONORS]) for (const t of MJ.HONORS) {
    const kind = MJ.DRAGON_NAMES[t] ? `三元牌(${MJ.DRAGON_NAMES[t]})` : `風牌(${MJ.WIND_NAMES[t]})`;
    expectTai(score(hand, 's5', { roundWind, exposedMelds: [pung(t), chow('s7 s8 s9')] }), { [kind]: 1, 獨聽: 1, ...(ROUND[t] && t === roundWind ? { [ROUND[t]]: 1 } : {}) });
  }
});
test('小三元 and 大三元 keep the extra one of the round, unless that dragon is only the pair', () => {
  for (const [t, name] of Object.entries(ROUND)) {
    expectTai(score('m1 m2 m3 p2 p3 p4 s5 s5', 's5', { roundWind: t, exposedMelds: [pung('z5'), pung('z6'), pung('z7')] }), { 大三元: 8, [name]: 1, 獨聽: 1 });
    expectTai(score('m1 m2 m3 p2 p3 p4 s4 s5 s6 z7 z7', 's5', { roundWind: t, exposedMelds: [pung('z5'), pung('z6')] }), { 小三元: 4, 獨聽: 1, ...(t === 'z7' ? {} : { [name]: 1 }) });
  }
});
test('小四喜 8 and 大四喜 16 replace the single triplets', () => {
  expectTai(score('m1 m2 m3 p2 p3 p4 z4 z4', 'm2', { exposedMelds: [pung('z1'), pung('z2'), pung('z3')] }), { 小四喜: 8, 獨聽: 1 });
  expectTai(score('m1 m2 m3 p5 p5', 'm2', { exposedMelds: [pung('z1'), pung('z2'), pung('z3'), pung('z4')] }), { 大四喜: 16, 獨聽: 1 });
});

// ---- 暗刻 ----------------------------------------------------------
test('a triplet completed by a discard is not concealed', () => {
  const hand = 'm2 m2 m2 p5 p5 p5 s7 s7 s7 z6 z6 m6 m7 m8 p1 p2 p3';
  expectTai(score(hand, 's7'), { 門清: 1 });                              // 兩副暗刻
  expectTai(score(hand, 's7', { selfDraw: true }), { 三暗刻: 2, 門清自摸: 3 });
  expectTai(score(hand, 'm7'), { 三暗刻: 2, 獨聽: 1, 門清: 1 });
});
test('official example: 3萬 4萬x4 5萬 won with a discarded 4萬 is read as 碰, no 三暗刻', () => {
  const hand = 'm3 m4 m5 m4 m4 m4 p5 p5 s2 s2 s2 s5 s5 s5 s7 s8 s9';
  expectTai(score(hand, 'm4'), { 門清: 1, 無字無花: 2 });
  expectTai(score(hand, 'm4', { selfDraw: true }), { 三暗刻: 2, 門清自摸: 3, 無字無花: 2 });
});
test('四暗刻 5, 五暗刻 8, concealed kongs count', () => {
  expectTai(score('m2 m2 m2 p5 p5 p5 s7 s7 s7 p9 p9 p9 z6 z6 m6 m7 m8', 'm6'), { 四暗刻: 5, 門清: 1 });
  expectTai(score('m2 m2 m2 p5 p5 p5 s7 s7 s7 p9 p9 p9 z6 z6', 'z6', { selfDraw: true, exposedMelds: [kong('s1', 'an')] }),
    { 五暗刻: 8, 碰碰胡: 4, 獨聽: 1, 門清自摸: 3, 暗槓: 2 });
  expectTai(score('m2 m2 m2 p5 p5 p5 s7 s7 s7 p9 p9 p9 z6 z6', 'p9', { exposedMelds: [pung('s1')] }), { 三暗刻: 2, 碰碰胡: 4 });
});

// ---- 全求 / 獨聽 ---------------------------------------------------
test('全求 2 with one tile left, never together with 獨聽', () => {
  const melds = [chow('m1 m2 m3'), chow('m4 m5 m6'), chow('p1 p2 p3'), pung('s4'), kong('s9', 'big')];
  expectTai(score('z1 z1', 'z1', { exposedMelds: melds }), { 全求: 2, 槓牌: 1 });
  expectTai(score('z1 z1', 'z1', { exposedMelds: melds, selfDraw: true }), { 全求: 2, 自摸: 1, 槓牌: 1 });
});
test('a concealed kong is not 全求', () => {
  const melds = [chow('m1 m2 m3'), chow('m4 m5 m6'), chow('p1 p2 p3'), pung('s4'), kong('s9', 'an')];
  expectTai(score('z1 z1', 'z1', { exposedMelds: melds }), { 獨聽: 1, 暗槓: 2 });
});
test('獨聽 needs one single winning tile, not a middle, edge or pair wait as such', () => {
  const melds = [pung('z1')];
  expectTai(score('m2 m3 m4 p1 p2 p3 s4 s5 s6 s6 s7 s8 z5 z5', 'm3', { exposedMelds: melds }), { 獨聽: 1, '風牌(東)': 1 });
  expectTai(score('m1 m2 m3 p1 p2 p3 s4 s5 s6 s6 s7 s8 z5 z5', 'm3', { exposedMelds: melds }), { 獨聽: 1, '風牌(東)': 1 });
  // 2345678 waits for 2, 5 and 8: no 獨聽 although it wins on the pair
  expectTai(score('m2 m3 m4 m5 m5 m6 m7 m8 p2 p3 p4 s2 s3 s4', 'm5', { exposedMelds: melds }), { '風牌(東)': 1 });
  // 4 666 789 waits for 4 and 5: no 獨聽 although 5 is the middle of 4 6
  expectTai(score('m4 m5 m6 m6 m6 m7 m8 m9 p2 p3 p4 s2 s3 s4', 'm5', { exposedMelds: melds }), { '風牌(東)': 1 });
});
test('獨聽 also when the other wait is already used up by the player', () => {
  // 1萬 / 4萬, but all four 1萬 are in the own open kong
  expectTai(score('m2 m3 m4 p1 p2 p3 s4 s5 s6 s7 s8 s9 z5 z5', 'm4', { exposedMelds: [kong('m1', 'big')] }), { 獨聽: 1, 槓牌: 1 });
});

// ---- 花 / 無字無花 --------------------------------------------------
test('every flower is 1, a full set is 2 more', () => {
  expectTai(score(PLAIN, 'z1', { flowers: T('f1') }), { 獨聽: 1, 門清: 1, 花牌: 1 });
  expectTai(score(PLAIN, 'z1', { flowers: T('f2 f5 f8') }), { 獨聽: 1, 門清: 1, 花牌x3: 3 });
  expectTai(score(PLAIN, 'z1', { flowers: T('f1 f2 f3 f4 f7') }), { 春夏秋冬: 2, 獨聽: 1, 門清: 1, 花牌x5: 5 });
  expectTai(score(PLAIN, 'z1', { flowers: T('f5 f6 f7 f8') }), { 梅蘭竹菊: 2, 獨聽: 1, 門清: 1, 花牌x4: 4 });
});
test('無字無花 2 only without a single honor and a single flower', () => {
  const hand = 'm1 m2 m3 m4 m5 m6 p7 p7 p7 p1 p2 p3 s1 s2 s3 s9 s9';
  expectTai(score(hand, 's9'), { 獨聽: 1, 門清: 1, 無字無花: 2 });
  expectTai(score(hand, 's9', { flowers: T('f3') }), { 獨聽: 1, 門清: 1, 花牌: 1 });
});

// ---- 花色 ----------------------------------------------------------
test('混一色 4, 清一色 8, all honors is 清一色 as well', () => {
  expectTai(score('m1 m2 m3 m4 m5 m6 m7 m8 m9 m2 m3 m4 z1 z1', 'm7', { exposedMelds: [pung('z5')] }), { '三元牌(中)': 1, 混一色: 4, 獨聽: 1 });
  expectTai(score('m1 m2 m3 m4 m5 m6 m7 m8 m9 m1 m1', 'm1', { exposedMelds: [pung('m5'), chow('m7 m8 m9')] }), { 清一色: 8, 無字無花: 2 });
  expectTai(score('z7 z7', 'z7', { exposedMelds: [pung('z1'), pung('z2'), pung('z3'), pung('z4'), pung('z5')] }),
    { 全求: 2, 清一色: 8, 大四喜: 16, 碰碰胡: 4, '三元牌(中)': 1 });
});

// ---- 平胡 / 碰碰胡 --------------------------------------------------
const PING = 'm2 m3 m4 m6 m7 m8 p2 p3 p4 p6 p7 p8 s3 s4 s5 s8 s8';
test('平胡 2: five runs, plain pair, several waits, by a discard, no flower and no honor', () => {
  expectTai(score(PING, 's3'), { 平胡: 2, 門清: 1, 無字無花: 2 });
  // 66 78 waits for 6 and 9: the 6 completes the run, not the pair
  expectTai(score('m2 m3 m4 m6 m7 m8 p2 p3 p4 p6 p7 p8 s6 s6 s6 s7 s8', 's6'), { 平胡: 2, 門清: 1, 無字無花: 2 });
});
test('平胡 is lost with a flower, by self-draw, with one wait, on the pair, or with an honor pair', () => {
  expectTai(score(PING, 's3', { flowers: T('f1') }), { 門清: 1, 花牌: 1 });
  expectTai(score(PING, 's3', { selfDraw: true }), { 門清自摸: 3, 無字無花: 2 });
  expectTai(score(PING, 's4'), { 獨聽: 1, 門清: 1, 無字無花: 2 });
  expectTai(score('m2 m3 m4 m6 m7 m8 p2 p3 p4 p6 p7 p8 s3 s3 s4 s5 s6', 's3'), { 門清: 1, 無字無花: 2 });
  expectTai(score('m2 m3 m4 m6 m7 m8 p2 p3 p4 p6 p7 p8 s3 s4 s5 z3 z3', 's3'), { 門清: 1 });
});
test('碰碰胡 4', () => {
  expectTai(score('m2 m2 m2 p9 p9', 'm2', { exposedMelds: [pung('s1'), pung('s5'), pung('p2'), kong('m8', 'add')] }), { 碰碰胡: 4, 無字無花: 2, 槓牌: 1 });
});

// ---- 天胡 / 地胡 / 聽牌 ----------------------------------------------
test('天胡 24 for the dealer, 地胡 16 for the others, nothing for a win by discard', () => {
  expectTai(score(PLAIN, 'z1', { seatIndex: 0, selfDraw: true, isFirstDraw: true }), { 莊家: 1, 天胡: 24, 門清自摸: 3 });
  expectTai(score(PLAIN, 'z1', { selfDraw: true, isFirstDraw: true }), { 地胡: 16, 獨聽: 1, 門清自摸: 3 });
  expectTai(score(PLAIN, 'z1', { isFirstDraw: true }), { 獨聽: 1, 門清: 1 });
});
test('聽牌 1, 地聽 4, 天聽 8, only one of them', () => {
  expectTai(score(PLAIN, 'z1', { ready: 'ready' }), { 獨聽: 1, 門清: 1, 聽牌: 1 });
  expectTai(score(PLAIN, 'z1', { ready: 'di' }), { 獨聽: 1, 地聽: 4, 門清: 1 });
  expectTai(score(PLAIN, 'z1', { seatIndex: 0, ready: 'tian' }), { 莊家: 1, 獨聽: 1, 天聽: 8, 門清: 1 });
});

// ---- 怎麼胡的 ------------------------------------------------------
test('自摸 1 with an open hand, 門清 1 by a discard, 門清自摸 3', () => {
  const open = 'm1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 z1 z1';
  expectTai(score(open, 'm9', { selfDraw: true, exposedMelds: [chow('s1 s2 s3')] }), { 自摸: 1 });
  expectTai(score(open, 'm9', { exposedMelds: [chow('s1 s2 s3')] }), {});
});
test('海底撈月 only for the player who draws the last tile', () => {
  expectTai(score(PLAIN, 'z1', { selfDraw: true, byLastTile: true }), { 獨聽: 1, 門清自摸: 3, 海底撈月: 1 });
  expectTai(score(PLAIN, 'z1', { byLastTile: true }), { 獨聽: 1, 門清: 1 });
});
test('槓上開花 1 and 搶槓胡 1', () => {
  expectTai(score(PLAIN, 'z1', { selfDraw: true, byKongDraw: true }), { 獨聽: 1, 門清自摸: 3, 槓上開花: 1 });
  expectTai(score(PLAIN, 'z1', { byRobKong: true }), { 獨聽: 1, 門清: 1, 搶槓胡: 1 });
});
test('明槓 and 加槓 1 each, 暗槓 2 each', () => {
  const hand = 'm1 m2 m3 p1 p2 p3 z1 z1';
  expectTai(score(hand, 'm1', { exposedMelds: [kong('s2', 'big'), kong('s5', 'add'), kong('p8', 'an')] }), { 槓牌x2: 2, 暗槓: 2 });
  expectTai(score('m1 m2 m3 m4 m5 m6 p1 p2 p3 z1 z1', 'm1', { exposedMelds: [kong('s2', 'an'), kong('p8', 'an')] }), { 門清: 1, 暗槓x2: 4 });
});
test('what the official table does not have is gone', () => {
  const names = MJ.TAI_TABLE.map((x) => x.name);
  for (const gone of ['人胡', '河底撈魚', '無花', '字一色', '單吊', '嵌張', '邊張', '不求人']) assert.ok(!names.includes(gone), gone);
});

// ---- 花胡 ----------------------------------------------------------
test('八仙過海 8 and 七搶一 8, with the dealer tai', () => {
  const eight = MJ.scoreFlowerWin('八仙過海', { seatIndex: 1, dealerIndex: 0, loserIndex: null, streak: 1 });
  expectTai(eight, { 八仙過海: 8 });
  assert.equal(eight.dealerExtra.tai, 3);
  const own = MJ.scoreFlowerWin('八仙過海', { seatIndex: 0, dealerIndex: 0, loserIndex: null, streak: 1 });
  expectTai(own, { 莊家: 1, 連1拉1: 2, 八仙過海: 8 });
  assert.equal(own.dealerExtra, null);
  const seven = MJ.scoreFlowerWin('七搶一', { seatIndex: 1, dealerIndex: 0, loserIndex: 0, streak: 0 });
  expectTai(seven, { 莊家: 1, 七搶一: 8 });
  assert.equal(seven.dealerExtra, null);
});

// ---- 誰付多少 ------------------------------------------------------
const pay = (result, dealerIndex) => MJ.payments(result, { dealerIndex, base: 30, per: 10 });
test('payments: a self-draw is paid by three, the dealer pays his extra', () => {
  const w = { player: 1, ...score(PLAIN, 'z1', { selfDraw: true, streak: 2 }) };   // 4 tai, dealer + 5
  const p = pay({ type: 'win', selfDraw: true, winners: [w], loser: null }, 0);
  assert.deepEqual(p.delta, [-120, 260, -70, -70]);
  assert.deepEqual(p.lines, [
    { from: 0, to: 1, tai: 9, points: 120 }, { from: 2, to: 1, tai: 4, points: 70 }, { from: 3, to: 1, tai: 4, points: 70 },
  ]);
});
test('payments: the discarder pays every winner, each with his own tai', () => {
  const a = { player: 0, ...score(PLAIN, 'z1', { seatIndex: 0, streak: 1 }) };     // dealer: 5 tai
  const b = { player: 1, ...score(PLAIN, 'z1', { streak: 1 }) };                   // 2 tai
  const p = pay({ type: 'win', selfDraw: false, winners: [a, b], loser: 2 }, 0);
  assert.deepEqual(p.delta, [80, 50, -130, 0]);
  assert.equal(p.lines.length, 2);
});
test('payments: flower wins and draws', () => {
  const eight = { player: 3, ...MJ.scoreFlowerWin('八仙過海', { seatIndex: 3, dealerIndex: 0, loserIndex: null, streak: 0 }) };
  assert.deepEqual(pay({ type: 'win', selfDraw: true, winners: [eight], loser: null, winTile: null }, 0).delta, [-120, -110, -110, 340]);
  const seven = { player: 3, ...MJ.scoreFlowerWin('七搶一', { seatIndex: 3, dealerIndex: 0, loserIndex: 1, streak: 0 }) };
  assert.deepEqual(pay({ type: 'win', selfDraw: false, winners: [seven], loser: 1, winTile: null }, 0).delta, [0, -110, 0, 110]);
  assert.deepEqual(pay({ type: 'draw' }, 0), { delta: [0, 0, 0, 0], lines: [] });
  assert.deepEqual(pay(null, 0), { delta: [0, 0, 0, 0], lines: [] });
});

// ---- 加玩的規則 ----------------------------------------------------
const LIGU = { house: { ligu: true } };
test('哩咕哩咕: the waits of three published examples, and nothing at all when the rule is off', () => {
  const waits = (text, on) => MJ.winningTiles(T(text), [], on).sort().join(' ');
  const one = 'p2 p2 p4 p4 p9 p9 s3 s3 s7 s7 s7 m1 z1 z1 z1 z1';        // 四張東當兩對:單釣 1萬
  const two = 'p3 p3 p3 p7 p7 s1 s1 s6 s6 s7 s7 m5 m5 m5 z6 z6';        // 聽二洞:3筒、5萬
  const all = 'p1 p1 p3 p3 p4 p4 p6 p6 p7 p7 p9 p9 z2 z2 z5 z5';        // 聽八洞
  assert.equal(waits(one, true), 'm1');
  assert.equal(waits(two, true), 'm5 p3');
  assert.equal(waits(all, true), 'p1 p3 p4 p6 p7 p9 z2 z5');
  for (const hand of [one, two, all]) assert.equal(waits(hand), '', hand);
  assert.equal(score(all + ' z5', 'z5'), null);
  assert.equal(MJ.canWin(T(all + ' z5'), 0), false);
});
test('哩咕哩咕 8: no 門清 on top, but 獨聽, 自摸, the honor triplet and the colours count', () => {
  expectTai(score('p2 p2 p4 p4 p9 p9 s3 s3 s7 s7 s7 m1 m1 z1 z1 z1 z1', 'm1', LIGU), { 哩咕哩咕: 8, 獨聽: 1 });
  expectTai(score('p3 p3 p3 p3 p7 p7 s1 s1 s6 s6 s7 s7 m5 m5 m5 z6 z6', 'p3', LIGU), { 哩咕哩咕: 8 });
  const mixed = 'p1 p1 p3 p3 p4 p4 p6 p6 p7 p7 p9 p9 z2 z2 z5 z5 ';
  expectTai(score(mixed + 'z5', 'z5', LIGU), { '三元牌(中)': 1, 混一色: 4, 哩咕哩咕: 8 });
  expectTai(score(mixed + 'z2', 'z2', { ...LIGU, selfDraw: true }), { 混一色: 4, 哩咕哩咕: 8, 自摸: 1, '風牌(南)': 1 });
  expectTai(score(mixed + 'p1', 'p1', { ...LIGU, flowers: T('f1 f6'), ready: 'ready' }), { 混一色: 4, 哩咕哩咕: 8, 花牌x2: 2, 聽牌: 1 });
  expectTai(score('p1 p1 p3 p3 p4 p4 p5 p5 p6 p6 p7 p7 p8 p8 p8 p9 p9', 'p8', LIGU), { 清一色: 8, 哩咕哩咕: 8, 無字無花: 2 });
  expectTai(score('z1 z1 z1 z1 z2 z2 z3 z3 z4 z4 z5 z5 z6 z6 z7 z7 z7', 'z7', LIGU), { '三元牌(白)': 1, 清一色: 8, 哩咕哩咕: 8 });
});
test('哩咕哩咕 in 中圈: the triplet of 中 is 1 more, four 中 as two pairs are not', () => {
  const at = { ...LIGU, roundWind: 'z5' };
  expectTai(score('p1 p1 p3 p3 p4 p4 p6 p6 p7 p7 p9 p9 z2 z2 z5 z5 z5', 'z5', at), { '三元牌(中)': 1, 中圈: 1, 混一色: 4, 哩咕哩咕: 8 });
  expectTai(score('p1 p1 p3 p3 p4 p4 p6 p6 p7 p7 z5 z5 z5 z5 z2 z2 z2', 'z2', at), { 混一色: 4, 哩咕哩咕: 8, '風牌(南)': 1 });
});
test('哩咕哩咕 needs the whole hand concealed, seven pairs and exactly one triplet', () => {
  assert.equal(MJ.canWin(T('p1 p1 p3 p3 p4 p4 p6 p6 p7 p7 p9 p9 z2 z2'), 1, true), false);            // 碰過或暗槓過
  assert.equal(MJ.canWin(T('p1 p1 p3 p3 p4 p4 p6 p6 p7 p7 p9 p9 z2 z2 z5 z5 z6'), 0, true), false);    // 八對加一張孤單的
  assert.equal(MJ.canWin(T('p1 p1 p1 p4 p4 p4 p7 p7 p7 z2 z2 z5 z5 z6 z6 z7 z7'), 0, true), false);   // 三組刻子四個對子
  assert.equal(MJ.canWin(T('p1 p1 p1 p1 p4 p4 p4 p4 p7 p7 p7 p7 z2 z2 z5 z5 z5'), 0, true), true);
});
test('a hand that can be read both ways takes the better one', () => {
  const hand = 'm1 m1 m2 m2 m3 m3 p4 p4 p5 p5 p6 p6 s7 s7 s7 z1 z1';
  expectTai(score(hand, 'z1'), { 獨聽: 1, 門清: 1 });
  expectTai(score(hand, 'z1', LIGU), { 哩咕哩咕: 8, 獨聽: 1 });
  expectTai(score(PLAIN, 'z1', LIGU), { 獨聽: 1, 門清: 1 });           // 一般的胡法照舊
});
test('咪幾: 天聽 and 地聽 are one thing worth 8; a plain 聽 stays 1', () => {
  const migi = { house: { migi: true } };
  expectTai(score(PLAIN, 'z1', { ...migi, ready: 'di' }), { 獨聽: 1, 咪幾: 8, 門清: 1 });
  expectTai(score(PLAIN, 'z1', { ...migi, seatIndex: 0, ready: 'tian' }), { 莊家: 1, 獨聽: 1, 咪幾: 8, 門清: 1 });
  expectTai(score(PLAIN, 'z1', { ...migi, ready: 'ready' }), { 獨聽: 1, 門清: 1, 聽牌: 1 });
});
test('the opening dice: 豹子 x3, all red +1, a run +2, each only with its own switch', () => {
  const rule = (dice, ...on) => { const r = MJ.diceRule(dice, Object.fromEntries(on.map((k) => [k, true]))); return [r.times, ...r.items.map((x) => x.name + x.tai)].join(' '); };
  assert.equal(rule([5, 5, 5], 'leopard'), '3');
  assert.equal(rule([5, 5, 5], 'dice'), '1');
  assert.equal(rule([1, 1, 1], 'leopard', 'dice'), '3 骰子全紅1');
  assert.equal(rule([4, 4, 4], 'leopard'), '3');
  assert.equal(rule([4, 1, 4], 'dice'), '1 骰子全紅1');
  assert.equal(rule([4, 1, 4], 'leopard'), '1');
  assert.equal(rule([4, 2, 3], 'dice'), '1 骰子順子2');
  assert.equal(rule([6, 4, 5], 'leopard', 'dice'), '1 骰子順子2');
  for (const dice of [[1, 2, 4], [6, 1, 2], [2, 2, 3], [], null, undefined, 'x']) assert.equal(rule(dice, 'leopard', 'dice'), '1', String(dice));
  assert.deepEqual(MJ.diceRule([1, 1, 1], undefined), { times: 1, items: [] });
  let leopard = 0, red = 0, run = 0;                                  // 216 種:6 個豹子、8 個全紅、24 個順子
  for (let n = 0; n < 216; n++) { const r = MJ.diceRule([1 + n % 6, 1 + Math.floor(n / 6) % 6, 1 + Math.floor(n / 36)], { leopard: true, dice: true }); leopard += r.times === 3; red += r.items.some((x) => x.tai === 1); run += r.items.some((x) => x.tai === 2); }
  assert.deepEqual([leopard, red, run], [6, 8, 24]);
});
test('dice tai go to every winner; 豹子 multiplies base and tai together', () => {
  const house = { leopard: true, dice: true };
  const s = score(PLAIN, 'z1', { house, dice: [1, 1, 1] });
  expectTai(s, { 獨聽: 1, 門清: 1, 骰子全紅: 1 });
  expectTai(score(PLAIN, 'z1', { house, dice: [3, 4, 2] }), { 獨聽: 1, 門清: 1, 骰子順子: 2 });
  assert.deepEqual(pay({ type: 'win', winners: [{ player: 1, ...s }], loser: 2, times: 3 }, 0).delta, [0, 180, -180, 0]);       // (30 + 3 × 10) × 3
  const self = { player: 1, ...score(PLAIN, 'z1', { selfDraw: true, streak: 2 }) };                                          // 4 台,莊家多 5 台
  assert.deepEqual(pay({ type: 'win', selfDraw: true, winners: [self], loser: null, times: 3 }, 0).delta, [-360, 780, -210, -210]);
  assert.deepEqual(pay({ type: 'draw', times: 3 }, 0).delta, [0, 0, 0, 0]);
});
test('houseOf keeps only the four switches, and only a real true', () => {
  assert.deepEqual(MJ.houseOf(null), { leopard: false, dice: false, ligu: false, migi: false });
  assert.deepEqual(MJ.houseOf({ leopard: true, dice: 1, ligu: 'yes', other: true, migi: true }), { leopard: true, dice: false, ligu: false, migi: true });
  assert.deepEqual(MJ.HOUSE.map((x) => x.id), Object.keys(MJ.houseOf()));
  for (const x of MJ.HOUSE) assert.ok(x.name && x.note);
});

// ---- 說明表 --------------------------------------------------------
test('TAI_TABLE: every line has a name, a number and a note; every scored name is in it', () => {
  const table = new Map(MJ.TAI_TABLE.map((x) => [x.name, x.tai]));
  assert.equal(table.size, MJ.TAI_TABLE.length, 'names are unique');
  for (const x of MJ.TAI_TABLE) assert.ok(x.name && Number.isInteger(x.tai) && x.note, x.name);

  // random winning hands: names and values must agree with the table, money must add up to zero
  const rng = MJ.makeRng(2024), pick = (n) => Math.floor(rng() * n);
  const all = [...'mps'].flatMap((s) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => s + n)).concat(MJ.HONORS);
  let hands = 0, extra = 0;
  while (hands < 4000) {
    const left = {}; all.forEach((t) => { left[t] = 4; });
    const take = (list) => { const c = {}; list.forEach((t) => { c[t] = (c[t] || 0) + 1; }); if (Object.keys(c).some((t) => c[t] > left[t])) return false; list.forEach((t) => left[t]--); return true; };
    const pool = rng() < 0.3 ? all.filter((t) => t[0] === 'm' || t[0] === 'z') : all;
    const melds = [];
    while (melds.length < 5) {
      const t = pool[pick(pool.length)], r = rng();
      const list = r < 0.45 && MJ.isSuited(t) && +t[1] <= 7 ? [t, t[0] + (+t[1] + 1), t[0] + (+t[1] + 2)] : r < 0.9 ? [t, t, t] : [t, t, t, t];
      if (take(list)) melds.push(list);
    }
    const eye = pool[pick(pool.length)];
    if (!take([eye, eye])) continue;
    const open = pick(6), exposed = [], hand = [eye, eye];
    melds.forEach((list, i) => {
      if (list.length === 4) exposed.push(kong(list[0], ['an', 'big', 'add'][pick(3)]));
      else if (i < open) exposed.push({ type: list[0] === list[1] ? 'pung' : 'chow', tiles: list, concealed: false });
      else hand.push(...list);
    });
    const selfDraw = rng() < 0.4, seatIndex = pick(4), dealerIndex = pick(4), streak = pick(3);
    const loserIndex = selfDraw ? null : (seatIndex + 1 + pick(3)) & 3;
    const roundWind = MJ.HONORS[pick(7)];
    const s = MJ.scoreWin(hand, {
      seatIndex, dealerIndex, streak, loserIndex, roundWind, selfDraw, winTile: hand[pick(hand.length)], exposedMelds: exposed,
      flowers: MJ.FLOWERS.filter(() => rng() < 0.3), ready: [null, null, 'ready', 'di'][pick(4)],
      house: { dice: hands % 2 === 0, migi: hands % 3 === 0, ligu: hands % 5 === 0 }, dice: [1 + pick(6), 1 + pick(6), 1 + pick(6)],
    });
    hands++;
    for (const b of s.breakdown) {
      const m = /^(.*?)(?:\((.)\)|x(\d))?$/.exec(b.name), n = +(m[3] || 1);
      const name = m[1].replace(/^連(\d+)拉\1$/, '連N拉N').replace(/^[中發白]圈$/, '中發白圈'), times = name === '連N拉N' ? streak : n;
      assert.ok(table.has(name), 'not in the table: ' + b.name);
      assert.equal(b.tai, table.get(name) * times, b.name);
    }
    assert.equal(s.tai, s.breakdown.reduce((a, b) => a + b.tai, 0));
    const own = ROUND[roundWind] && melds.some((list) => list[0] === roundWind) ? [ROUND[roundWind]] : [];
    assert.deepEqual(s.breakdown.map((b) => b.name).filter((name) => Object.values(ROUND).includes(name)), own); extra += own.length;
    const p = pay({ type: 'win', selfDraw, winners: [{ player: seatIndex, ...s }], loser: loserIndex }, dealerIndex);
    assert.equal(p.delta.reduce((a, n) => a + n, 0), 0);
    assert.equal(p.lines.length, selfDraw ? 3 : 1);
  }
  assert.ok(extra > 50, 'too few hands with the dragon of the round: ' + extra);
});

let failures = 0;
for (const { name, fn } of tests) {
  try { fn(); console.log(`[PASS] ${name}`); } catch (error) {
    failures++;
    console.error(`[FAIL] ${name}`);
    console.error(error.message || error);
  }
}
console.log(`\n${tests.length - failures}/${tests.length} scoring tests passed.`);
if (failures) process.exitCode = 1;
