/* ============================================================
   Claim/action regression tests.
   Run: node test/claims.js
   ============================================================ */
const assert = require('node:assert/strict');

const MJ = require('../js/engine.js');
const { Game, rollDice, diceSum, countSeat, newSeatDraw, pickSeatTile, seatsFromDraw } = require('../js/game.js');
const Match = require('../js/match.js');

function tiles(value) {
  return value.trim() ? value.trim().split(/\s+/) : [];
}

function rigGame({ hands = {}, melds = {}, discards = {}, flowers = {}, turn = 0 } = {}) {
  const game = new Game({ rng: () => 0.5 });
  const wall = MJ.buildWall();

  function reserve(tile) {
    const index = wall.indexOf(tile);
    assert.notEqual(index, -1, `fixture uses too many copies of ${tile}`);
    wall.splice(index, 1);
  }

  game.players = [0, 1, 2, 3].map((seat) => {
    const playerMelds = (melds[seat] || []).map((meld) => ({
      ...meld,
      tiles: meld.tiles.slice(),
    }));
    const player = {
      seat,
      hand: (hands[seat] || []).slice(),
      melds: playerMelds,
      flowers: (flowers[seat] || []).slice(),
      discards: (discards[seat] || []).slice(),
      _drawn: null,
    };
    player.hand.forEach(reserve);
    player.melds.forEach((meld) => meld.tiles.forEach(reserve));
    player.flowers.forEach(reserve);
    player.discards.forEach(reserve);
    return player;
  });

  // Keep flowers away from both draw ends so a replacement draw cannot
  // accidentally turn a focused kong test into an eight-flower win.
  const ordinary = wall.filter((tile) => !MJ.isFlower(tile));
  const looseFlowers = wall.filter(MJ.isFlower);
  const middle = Math.floor(ordinary.length / 2);
  game.wall = ordinary.slice(0, middle).concat(looseFlowers, ordinary.slice(middle));
  game.front = 0;
  game.back = game.wall.length - 1;
  game.wallStartFront = 0;
  game.wallStartBack = 0;
  game.wallStart = game.wall.length;
  game.turn = turn;
  game.phase = 'act';
  game.lastDiscard = null;
  game.pendingClaims = null;
  game.pendingAddKong = null;
  game.mustDiscardAfterClaim = false;
  game.result = null;
  game.firstGoAround = false;
  game.kongPending = false;
  game.furiten = [false, false, false, false];
  game.ready = [null, null, null, null];
  return game;
}

function assertInventory(game, message) {
  let total = game.wallCount();
  const counts = {};
  const count = (tile) => { counts[tile] = (counts[tile] || 0) + 1; };

  for (const player of game.players) {
    total += player.hand.length + player.flowers.length + player.discards.length;
    player.hand.forEach(count);
    player.flowers.forEach(count);
    player.discards.forEach(count);
    for (const meld of player.melds) {
      total += meld.tiles.length;
      meld.tiles.forEach(count);
    }
  }
  for (let index = game.front; index <= game.back; index++) count(game.wall[index]);

  assert.equal(total, 144, `${message}: expected 144 owned tiles, got ${total}`);
  for (const [tile, amount] of Object.entries(counts)) {
    assert.ok(amount <= (MJ.isFlower(tile) ? 1 : 4), `${message}: ${tile} appears ${amount} times`);
  }
}

function snapshot(game) {
  return JSON.stringify(game, (key, value) => (typeof value === 'function' ? undefined : value));
}

function openDiscardClaim(game, from, tile) {
  game.phase = 'act';
  game.lastDiscard = { from, tile };
  game._openClaims(from, tile);
  assert.equal(game.phase, 'claim');
}

function addKongFixture() {
  return rigGame({
    hands: {
      0: tiles('m5 m1 m2 m3 p4 p5 p6 s2 s3 s4 z1 z1 z2 z2'),
      1: tiles('p1 p1 p1 p2 p2 p2 p3 p3 p3 s1 s1 s1 m3 m4 p9 p9'),
    },
    melds: {
      0: [{ type: 'pung', tiles: ['m5', 'm5', 'm5'], concealed: false, from: 3 }],
    },
  });
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test('illegal turn actions are rejected without mutation', () => {
  const game = rigGame({
    hands: { 0: tiles('m1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 p4 p5 p6 z1 z2') },
  });
  const before = snapshot(game);

  assert.throws(() => game.applyAct(0, { type: 'tsumo' }), /illegal action/);
  assert.throws(() => game.applyAct(0, { type: 'ankong', tile: 'm1' }), /illegal action/);
  assert.throws(() => game.applyAct(0, { type: 'addkong', tile: 'm1' }), /illegal action/);
  assert.throws(() => game.applyAct(0, { type: 'discard', tile: 'f1' }), /illegal action/);
  assert.throws(() => game.applyAct(1, { type: 'discard', tile: 'm1' }), /not your turn/);

  assert.equal(snapshot(game), before);
  assertInventory(game, 'illegal actions');
});

test('forged claims are rejected and an exact chow is accepted', () => {
  const game = rigGame({
    hands: {
      2: tiles('m3 m4 p1 p2 p4 p5 p7 p8 s1 s2 s4 s5 s7 s8 z1 z2'),
    },
    discards: { 1: ['m5'] },
  });
  openDiscardClaim(game, 1, 'm5');
  assert.deepEqual(game.claimActions(2), [{ type: 'chow', tiles: ['m3', 'm4', 'm5'] }]);

  for (const forged of [
    { type: 'hu' },
    { type: 'pung' },
    { type: 'kong' },
    { type: 'chow', tiles: ['m4', 'm3', 'm5'] },
    { type: 'chow', tiles: ['m3', 'm5', 'm6'] },
  ]) {
    const before = snapshot(game);
    assert.throws(() => game.declareClaim(2, forged), /illegal claim/);
    assert.equal(snapshot(game), before);
  }
  const beforeIneligible = snapshot(game);
  assert.equal(game.declareClaim(0, { type: 'hu' }), false);
  assert.equal(snapshot(game), beforeIneligible);

  assert.equal(game.declareClaim(2, { type: 'chow', tiles: ['m3', 'm4', 'm5'] }), true);
  assert.equal(game.phase, 'act');
  assert.equal(game.turn, 2);
  assertInventory(game, 'accepted chow');
});

test('the tile taken by a chow lies in the middle, own tiles on both sides', () => {
  const cases = { 'm3 m4 m5': 'm4 m3 m5', 'm2 m3 m4': 'm2 m3 m4', 'm1 m2 m3': 'm1 m3 m2' };
  for (const [option, laid] of Object.entries(cases)) {
    const game = rigGame({
      hands: { 2: tiles('m1 m2 m4 m5 p1 p2 p4 p5 p7 p8 s1 s2 s4 s5 z1 z2') },
      discards: { 1: ['m3'] },
    });
    openDiscardClaim(game, 1, 'm3');
    game.declareClaim(2, { type: 'chow', tiles: tiles(option) });
    assert.deepEqual(game.players[2].melds[0].tiles, tiles(laid));
    assertInventory(game, 'chow laid down');
  }
  const score = (laid) => MJ.scoreWin(tiles('m1 m2 m3 m7 m8 m9 p1 p2 p3 p5 p5 s7 s8 s9'), {
    seatIndex: 1, dealerIndex: 0, loserIndex: 2, flowers: [], winTile: 's9',
    exposedMelds: [{ type: 'chow', tiles: tiles(laid), concealed: false }],
  });
  assert.ok(score('m3 m4 m5').tai >= 0);
  assert.deepEqual(score('m4 m3 m5'), score('m3 m4 m5'));
});

test('a picture of the table does not change when the game goes on', () => {
  const people = [0, 1, 2, 3].map((i) => ({ name: 'P' + i, bust: i }));
  const game = rigGame({
    hands: { 2: tiles('m3 m4 p1 p2 p4 p5 p7 p8 s1 s2 s4 s5 s7 s8 z1 z2') },
    melds: { 0: [{ type: 'pung', tiles: tiles('z5 z5 z5'), concealed: false, from: 1 }] },
    discards: { 1: ['m5'] }, flowers: { 3: ['f1'] },
  });
  openDiscardClaim(game, 1, 'm5');
  const picture = Match.view({ G: game, M: Match.create(0, 0), cfg: { len: 'round', stake: '30/10' }, seat: 2, people });
  const before = JSON.stringify(picture);
  game.declareClaim(2, { type: 'chow', tiles: ['m3', 'm4', 'm5'] });
  game.players[3].flowers.push('f2');
  Object.assign(game.players[0].melds[0], { type: 'kong', subtype: 'add' }).tiles.push('z5');
  assert.equal(JSON.stringify(picture), before);
});

test('pung forces a discard even when the remaining hand can self-win', () => {
  const game = rigGame({
    hands: {
      2: tiles('m5 m5 p1 p1 p1 p2 p2 p2 p3 p3 p3 s1 s1 s1 z1 z1'),
    },
    discards: { 1: ['m5'] },
  });
  openDiscardClaim(game, 1, 'm5');
  assert.ok(game.claimActions(2).some((action) => action.type === 'hu'));
  assert.ok(game.claimActions(2).some((action) => action.type === 'pung'));
  game.ready[2] = 'di';

  game.declareClaim(2, { type: 'pung' });
  assert.equal(game.mustDiscardAfterClaim, true);
  assert.equal(game.ready[2], null);
  assert.equal(game.lastDiscard, null);
  assert.ok(game.actActions(2).length > 0);
  assert.ok(game.actActions(2).every((action) => action.type === 'discard'));

  game.applyAct(2, { type: 'discard', tile: 'p1' });
  assert.equal(game.mustDiscardAfterClaim, false);
  assertInventory(game, 'pung then discard');
});

test('chow forces a discard even when a concealed kong is present', () => {
  const game = rigGame({
    hands: {
      2: tiles('m3 m4 p1 p1 p1 p1 p2 p3 p4 s2 s3 s4 z1 z1 z2 z2'),
    },
    discards: { 1: ['m5'] },
  });
  openDiscardClaim(game, 1, 'm5');
  game.ready[2] = 'di';
  game.declareClaim(2, { type: 'chow', tiles: ['m3', 'm4', 'm5'] });

  assert.equal(game.mustDiscardAfterClaim, true);
  assert.equal(game.ready[2], null);
  assert.equal(game.players[2].hand.filter((tile) => tile === 'p1').length, 4);
  assert.ok(game.actActions(2).every((action) => action.type === 'discard'));
  assert.ok(!game.actActions(2).some((action) => action.type === 'ankong'));

  game.applyAct(2, { type: 'discard', tile: 'p1' });
  assert.equal(game.mustDiscardAfterClaim, false);
  assertInventory(game, 'chow then discard');
});

test('passing a rob-kong claim commits the added kong and preserves all tiles', () => {
  const game = addKongFixture();
  assertInventory(game, 'before add-kong');

  game.applyAct(0, { type: 'addkong', tile: 'm5' });
  assert.equal(game.phase, 'claim');
  assert.deepEqual(game.claimActions(1), [{ type: 'hu' }]);
  assert.equal(game.players[0].melds[0].type, 'pung');
  assert.equal(game.players[0].hand.filter((tile) => tile === 'm5').length, 1);
  assertInventory(game, 'pending add-kong');

  game.declareClaim(1, { type: 'pass' });
  const meld = game.players[0].melds[0];
  assert.equal(game.phase, 'act');
  assert.equal(game.pendingClaims, null);
  assert.equal(game.pendingAddKong, null);
  assert.equal(meld.type, 'kong');
  assert.equal(meld.subtype, 'add');
  assert.deepEqual(meld.tiles, ['m5', 'm5', 'm5', 'm5']);
  assert.equal(game.players[0].hand.filter((tile) => tile === 'm5').length, 0);
  assert.equal(game.players[0].hand.length, 14);
  assert.equal(game.furiten[1], true);
  assertInventory(game, 'committed add-kong');
});

test('rob-kong rolls the pending upgrade back and preserves all tiles', () => {
  const game = addKongFixture();
  game.applyAct(0, { type: 'addkong', tile: 'm5' });
  assertInventory(game, 'pending robbed kong');

  game.declareClaim(1, { type: 'hu' });
  const meld = game.players[0].melds[0];
  assert.equal(game.phase, 'over');
  assert.equal(game.pendingClaims, null);
  assert.equal(game.pendingAddKong, null);
  assert.equal(meld.type, 'pung');
  assert.deepEqual(meld.tiles, ['m5', 'm5', 'm5']);
  assert.equal(game.players[0].hand.filter((tile) => tile === 'm5').length, 0);
  assert.equal(game.players[0].discards.at(-1), 'm5');
  assert.equal(game.result.selfDraw, false);
  assert.equal(game.result.loser, 0);
  assert.equal(game.result.winTile, 'm5');
  assert.equal(game.result.winners[0].player, 1);
  assert.ok(game.result.winners[0].breakdown.some((item) => item.name === '搶槓胡'));
  assertInventory(game, 'completed rob-kong');
});

// 座位 0 有三張 m5。from 打出 m5
function bigKongFixture(from, hand0 = 'm5 m5 m5 m1 m2 m3 p4 p5 p6 s2 s3 s4 z1 z1 z1 z2') {
  const game = rigGame({ hands: { 0: tiles(hand0) }, discards: { [from]: ['m5'] } });
  game.phase = 'act'; game.turn = from; game.lastDiscard = { from, tile: 'm5' };
  game._openClaims(from, 'm5');
  assert.equal(game.phase, 'claim');
  return game;
}

test('明槓:上家打的牌只能碰,對家和下家打的才能槓', () => {
  for (const from of [1, 2, 3]) {
    const types = bigKongFixture(from).claimActions(0).map((a) => a.type);
    assert.ok(types.includes('pung'));
    assert.equal(types.includes('kong'), from !== 3, '座位 ' + from + ' 打的牌');
  }
});

test('明槓補進來的牌不能自摸;打出一張之後,別人打的照樣可以胡', () => {
  const game = bigKongFixture(2);
  game.wall[game.back] = 'z2';                       // 補進來剛好湊成
  game.declareClaim(0, { type: 'kong' });
  const hand = game.players[0].hand;
  assert.ok(MJ.canWin(hand, 1), '這手牌是湊成的');
  assert.equal(game.noSelfWin, true);
  assert.ok(!game.actActions(0).some((a) => a.type === 'tsumo'), '不能自摸');
  assert.throws(() => game.applyAct(0, { type: 'tsumo' }), /illegal action/);

  const state = game.exportState();                  // 存檔讀回來也一樣(牌山補滿 144 張才算完整的存檔)
  while (state.wall.length < 144) { state.wall.unshift('m9'); state.front++; state.back++; }
  const copy = Game.fromState(state);
  assert.ok(!copy.actActions(0).some((a) => a.type === 'tsumo'));

  game.applyAct(0, { type: 'discard', tile: 'z2' });
  assert.equal(game.noSelfWin, false);
  assert.equal(game.furiten[0], false, '本來就不能胡,不算過水');
});

test('明槓之後再開暗槓,補進來的牌可以自摸,也算槓上開花', () => {
  const game = bigKongFixture(2, 'm5 m5 m5 m1 m2 m3 p4 p5 p6 s2 s3 z1 z1 z1 z2 z2');
  game.wall[game.back] = 'z1'; game.wall[game.back - 1] = 's4';
  game.declareClaim(0, { type: 'kong' });
  assert.ok(!game.actActions(0).some((a) => a.type === 'tsumo'));
  game.applyAct(0, { type: 'ankong', tile: 'z1' });
  assert.ok(game.actActions(0).some((a) => a.type === 'tsumo'));
  game.applyAct(0, { type: 'tsumo' });
  assert.ok(game.result.winners[0].breakdown.some((item) => item.name === '槓上開花'));
});

test('剩最後一張能摸的牌時不能開槓', () => {
  for (const [live, can] of [[2, true], [1, false]]) {
    const game = bigKongFixture(2);
    game.front = game.back + 1 - game.reserve() - live;
    assert.equal(game.liveWallCount(), live);
    game._openClaims(2, 'm5');
    assert.equal(game.claimActions(0).some((a) => a.type === 'kong'), can);
  }
  const game = rigGame({ hands: { 0: tiles('m5 m5 m5 m5 m1 m2 m3 p4 p5 p6 s2 s3 s4 z1 z1 z2 z3') } });
  assert.ok(game.actActions(0).some((a) => a.type === 'ankong'));
  game.front = game.back + 1 - game.reserve() - 1;
  assert.ok(!game.actActions(0).some((a) => a.type === 'ankong'));
});

test('聽 declaration offers only tenpai-keeping discards then locks the hand', () => {
  const game = rigGame({
    hands: { 0: tiles('m1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 s1 s2 s3 z1 z2') },
  });
  game.players[0]._drawn = 'z2';
  game.claimed = true;   // plain 聽牌 (not 天/地聽)

  const acts = game.actActions(0);
  assert.ok(acts.some((a) => a.type === 'ready'), '聽 should be offered when tenpai-capable');
  assert.ok(!acts.some((a) => a.type === 'tsumo'), 'not a win yet');

  game.applyAct(0, { type: 'ready' });
  assert.equal(game.readyPending[0], true);
  const pending = game.actActions(0);
  const discs = pending.filter((a) => a.type === 'discard').map((a) => a.tile).sort();
  assert.deepEqual(discs, ['z1', 'z2'], 'after 聽 only tenpai-keeping discards are legal');
  assert.ok(!pending.some((a) => a.type === 'ready'), 'cannot re-declare 聽');

  game.applyAct(0, { type: 'discard', tile: 'z2' });
  assert.equal(game.readyPending[0], false);
  assert.equal(game.ready[0], 'ready');
  assertInventory(game, '聽 declared');
});

test('a declared (locked) hand may only discard the drawn tile and cannot claim melds', () => {
  const game = rigGame({
    hands: { 0: tiles('m1 m2 m3 m4 m5 m6 m7 m8 m9 s1 s2 s3 z1 z1 p5 p5') },
    discards: { 1: ['p5'] },
    turn: 0,
  });
  game.ready[0] = 'ready';

  // locked seat drew a fresh tile → only that tile is discardable
  game.players[0].hand.push('s5'); game.players[0]._drawn = 's5';
  const acts = game.actActions(0);
  const discs = acts.filter((a) => a.type === 'discard').map((a) => a.tile);
  assert.deepEqual(discs, ['s5'], 'locked hand discards only the drawn tile');
  assert.ok(!acts.some((a) => a.type === 'ready' || a.type === 'ankong' || a.type === 'addkong'));
  game.players[0].hand.pop(); game.players[0]._drawn = null;

  // locked seat is offered hu but never pung on someone else's discard
  openDiscardClaim(game, 1, 'p5');
  const claim0 = game.claimActions(0);
  assert.ok(claim0.some((o) => o.type === 'hu'), 'ready seat can still 胡');
  assert.ok(!claim0.some((o) => o.type === 'pung'), 'ready seat cannot 碰 (hand is locked)');
  assertInventory(game, 'locked hand claim');
});

const PAIRS = 'p1 p1 p3 p3 p4 p4 p6 p6 p7 p7 s9 s9 z2 z2 z5 z5';      // 八對:開了哩咕哩咕就聽這八種
test('哩咕哩咕: the discard can be taken only when the table plays it, and 碰 stays possible either way', () => {
  for (const on of [false, true]) {
    const game = rigGame({ hands: { 0: tiles(PAIRS) }, discards: { 1: ['z5'] } });
    game.house = MJ.houseOf({ ligu: on });
    assert.deepEqual(game.waitsOf(0), on ? tiles('p1 p3 p4 p6 p7 s9 z2 z5') : []);
    openDiscardClaim(game, 1, 'z5');
    assert.deepEqual(game.claimActions(0).map((o) => o.type), on ? ['hu', 'pung'] : ['pung']);
    if (!on) continue;
    game.declareClaim(0, { type: 'hu' });
    assert.equal(game.result.winners[0].tai, game.result.winners[0].breakdown.reduce((n, b) => n + b.tai, 0));
    assert.ok(game.result.winners[0].breakdown.some((b) => b.name === '哩咕哩咕' && b.tai === 8));
  }
});
test('哩咕哩咕: 自摸, 聽, and 過水 work the same as for any other hand', () => {
  const game = rigGame({ hands: { 0: tiles(PAIRS + ' m1') }, discards: { 1: ['z5'] }, turn: 0 });
  game.house = MJ.houseOf({ ligu: true }); game.players[0]._drawn = 'm1'; game.claimed = true;
  assert.deepEqual(game.tenpaiKeepingDiscards(0), ['m1']);
  assert.ok(game.actActions(0).some((a) => a.type === 'ready'));
  game.applyAct(0, { type: 'discard', tile: 'm1', ready: true });
  assert.equal(game.ready[0], 'ready');
  const pass = rigGame({ hands: { 0: tiles(PAIRS) }, discards: { 1: ['z5'] } });
  pass.house = MJ.houseOf({ ligu: true }); openDiscardClaim(pass, 1, 'z5'); pass.declareClaim(0, { type: 'pass' });
  assert.equal(pass.furiten[0], true, '放棄哩咕哩咕也是過水');
  const own = rigGame({ hands: { 0: tiles(PAIRS + ' z5') }, turn: 0 });
  assert.ok(!own.actActions(0).some((a) => a.type === 'tsumo'));
  own.house = MJ.houseOf({ ligu: true }); own.players[0]._drawn = 'z5';
  assert.ok(own.actActions(0).some((a) => a.type === 'tsumo'));
  own.applyAct(0, { type: 'tsumo' });
  assert.ok(own.result.winners[0].breakdown.some((b) => b.name === '哩咕哩咕'));
});
test('豹子 and 骰規 follow the dice of the hand, for 花胡 as well; the money is three times as much', () => {
  const win = (house, dice) => {
    const game = rigGame({ hands: { 0: tiles('m1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 s1 s2 s3 z1') }, discards: { 1: ['z1'] } });
    game.house = MJ.houseOf(house); game.dice = dice; openDiscardClaim(game, 1, 'z1'); game.declareClaim(0, { type: 'hu' });
    return game.result;
  };
  const pay = (r) => MJ.payments(r, { dealerIndex: 0, base: 30, per: 10 }).delta[0];
  const plain = win({}, [1, 1, 1]), both = win({ leopard: true, dice: true }, [1, 1, 1]), three = win({ leopard: true }, [2, 2, 2]);
  assert.equal(plain.times, 1); assert.equal(both.times, 3); assert.equal(both.winners[0].tai, plain.winners[0].tai + 1);
  assert.equal(pay(three), pay(plain) * 3); assert.equal(pay(both), (pay(plain) + 10) * 3);
  assert.equal(win({ dice: true }, [6, 5, 4]).winners[0].tai, plain.winners[0].tai + 2);

  const flower = rigGame({ flowers: { 0: tiles('f1 f2 f3 f4 f5 f6 f7') } });
  flower.house = MJ.houseOf({ leopard: true, dice: true }); flower.dice = [4, 4, 4]; flower.players[0].flowers.push('f8');
  assert.ok(flower._checkFlowerWin(0)); assert.equal(flower.result.times, 3);
  assert.deepEqual(flower.result.winners[0].breakdown.slice(-1), [{ name: '骰子全紅', tai: 1 }]);
  assert.equal(flower.result.winners[0].tai, 10);                     // 八仙過海 8、莊家 1、全紅 1
});
test('the house rules survive saving; a save from before them plays on without', () => {
  const game = new Game({ rng: MJ.makeRng(3), house: { ligu: true, leopard: true, dice: 'on' } });
  assert.deepEqual(game.house, { leopard: true, dice: false, ligu: true, migi: false });
  const state = game.exportState();
  assert.deepEqual(Game.fromState(state).house, game.house);
  delete state.house;
  assert.deepEqual(Game.fromState(state).house, MJ.houseOf());
  assert.deepEqual(new Game({ rng: MJ.makeRng(3) }).house, MJ.houseOf());
});
test('readyTier tells beforehand what 聽 will be worth', () => {
  const hand = tiles('m1 m2 m3 m4 m5 m6 m7 m8 m9 s1 s2 s3 z1 z1 p5 p6 z4');
  const dealer = rigGame({ hands: { 0: hand } });
  assert.equal(dealer.readyTier(0, 1), 'tian');
  dealer.applyAct(0, { type: 'discard', tile: 'z4', ready: true }); assert.equal(dealer.ready[0], 'tian');
  const early = rigGame({ hands: { 0: hand }, discards: { 1: tiles('z2 z3'), 2: tiles('z2 z3'), 3: ['z2'], 0: tiles('z3 m1') } });
  assert.equal(early.readyTier(0, 1), 'di');                           // 這張是第八張
  early.players[1].discards.push('s9'); assert.equal(early.readyTier(0, 1), 'ready');
  dealer.claimed = true; assert.equal(dealer.readyTier(0, 1), 'ready');
});

test('抓位和起莊完全隨機:坐哪裡、誰當第一個莊家,四個人機率一樣', () => {
  const N = 40000, east = [0, 0, 0, 0], dealer = [0, 0, 0, 0], left = [0, 0, 0, 0];
  for (let i = 0; i < N; i++) {
    const d = newSeatDraw(), free = [0, 1, 2, 3];
    for (const person of d.order) assert.ok(pickSeatTile(d, person, free.splice(Math.floor(Math.random() * free.length), 1)[0]));
    const s = seatsFromDraw(d), first = countSeat(s.eastSeat, diceSum(rollDice()));
    assert.equal(s.personAt[0], 0); east[s.personAt[s.eastSeat]]++; dealer[s.personAt[first]]++; left[s.personAt[1]]++;
  }
  for (let p = 0; p < 4; p++) {
    for (const n of [east[p], dealer[p]]) assert.ok(Math.abs(n / N - 0.25) < 0.015, `第 ${p} 個人 ${(n / N * 100).toFixed(1)}%,應接近 25%`);
    if (p) assert.ok(Math.abs(left[p] / N - 1 / 3) < 0.015, '下家是誰也要平均');
  }
});

test('抓位只收輪到的人、桌上還有的牌', () => {
  const d = newSeatDraw(), [first, second] = d.order;
  for (const bad of [null, undefined, '1', 1.5, -1, 4, NaN]) assert.equal(pickSeatTile(d, first, bad), false);
  assert.equal(pickSeatTile(d, second, 0), false); assert.equal(pickSeatTile(d, first, 2), true); assert.equal(pickSeatTile(d, second, 2), false); assert.equal(pickSeatTile(d, second, 0), true);
});

let failures = 0;
for (const { name, fn } of tests) {
  try {
    fn();
    console.log(`[PASS] ${name}`);
  } catch (error) {
    failures++;
    console.error(`[FAIL] ${name}`);
    console.error(error.stack || error);
  }
}

console.log(`\n${tests.length - failures}/${tests.length} claim regression tests passed.`);
if (failures) process.exitCode = 1;
