/* ============================================================
   Saved games: a game survives being written down and read back,
   the solo game comes back after the tab was closed, and open tabs
   never touch each other's game.
   Run: node test/session.js
   ============================================================ */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const MJ = require('../js/engine.js');
const { Game } = require('../js/game.js');
const Match = require('../js/match.js');

const SOURCE = fs.readFileSync(path.join(__dirname, '../js/session.js'), 'utf8');
const MIN = 60 * 1000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const plain = (value) => JSON.parse(JSON.stringify(value));

// ---------------------------------------------------------------
// 1. A game written down and read back is the same game
// ---------------------------------------------------------------
const copyOf = (game) => Game.fromState(plain(game.exportState()), { rng: MJ.makeRng(9) });
const same = (a, b) => assert.deepEqual(plain(a.exportState()), plain(b.exportState()));

// One legal move that needs no thinking: win, otherwise pass, otherwise throw the last tile.
function move(g) {
  if (g.phase === 'swap') { const p = [0, 1, 2, 3].find((s) => !g.swapReady(s)); g.selectSwap(p, g.players[p].hand.slice(0, 3)); return; }
  if (g.phase === 'claim') {
    const p = Object.keys(g.pendingClaims.options).map(Number).find((s) => !g.pendingClaims.declared[s]);
    const list = g.claimActions(p); g.declareClaim(p, list.find((a) => a.type !== 'chow') || { type: 'pass' }); return;
  }
  const list = g.actActions(g.turn);
  g.applyAct(g.turn, list.find((a) => a.type === 'tsumo') || list.find((a) => /kong/.test(a.type)) || list.filter((a) => a.type === 'discard').pop());
}

test('a game can be saved and continued after every single move', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const g = new Game({ rng: MJ.makeRng(seed), swapMode: seed % 3 === 0 });
    for (let i = 0; g.phase !== 'over'; i++) {
      assert.ok(i < 2000, 'the hand does not end');
      const copy = copyOf(g); same(copy, g);
      move(g); move(copy); same(copy, g);
    }
    same(copyOf(g), g);
  }
});

test('an exchange of three tiles that is half done', () => {
  const g = new Game({ rng: MJ.makeRng(4), swapMode: true });
  [0, 2].forEach((s) => g.selectSwap(s, g.players[s].hand.slice(0, 3)));
  const copy = copyOf(g); same(copy, g);
  [1, 3].forEach((s) => { const three = g.players[s].hand.slice(0, 3); g.selectSwap(s, three); copy.selectSwap(s, three); });
  same(copy, g);
});

test('a kong that is waiting to be robbed still points at the triplet on the table', () => {
  const g = new Game({ rng: MJ.makeRng(5) });
  g.players[0].melds = [{ type: 'pung', tiles: ['m5', 'm5', 'm5'], from: 3 }];
  g.pendingAddKong = { player: 0, tile: 'm5', meld: g.players[0].melds[0] };
  g.phase = 'claim';
  g.pendingClaims = { from: 0, tile: 'm5', options: { 1: [{ type: 'hu' }] }, declared: {} };
  const copy = copyOf(g);
  assert.strictEqual(copy.pendingAddKong.meld, copy.players[0].melds[0]);
  same(copy, g);
});

test('the final ranking carries every nickname, also when two players have the same name', () => {
  const m = Match.create(0); m.scores = [-300, 120, 480, -300]; m.stats[0].dealIn = 3; m.stats[1].tsumo = 2;
  assert.deepEqual(plain(Match.ranking(m, ['甲', '乙', '甲', '丁'])), [
    { name: '甲', tag: '好野人', score: 480 }, { name: '乙', tag: '自摸機器', score: 120 }, { name: '甲', tag: '放槍大戶', score: -300 }, { name: '丁', tag: '穩健派', score: -300 },
  ]);
});

test('a finished hand stays finished and is not paid twice', () => {
  const g = new Game({ rng: MJ.makeRng(6) });
  g.phase = 'over'; g.result = { type: 'draw' }; g._finishHandled = true;
  const copy = copyOf(g);
  assert.equal(copy._finishHandled, true);
  same(copy, g);
});

// ---------------------------------------------------------------
// 2. A browser with several tabs
// ---------------------------------------------------------------
function browser({ locks = true, blocked = false } = {}) {
  const disk = new Map(), held = new Map();
  const B = { disk, clock: 1_800_000_000_000 };
  const store = (map) => ({
    getItem: (k) => { if (blocked) throw new Error('SecurityError'); return map.has(k) ? map.get(k) : null; },
    setItem: (k, v) => { if (blocked) throw new Error('SecurityError'); if (map === disk && B.full) throw new Error('QuotaExceededError'); map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); }, key: (i) => [...map.keys()][i], get length() { return map.size; },
  });
  // from = what the browser kept of the tab: { session, state }
  B.open = (from = {}) => {
    const page = {}, on = {}, tab = { session: new Map(from.session || []), state: from.state || null };
    const w = {
      localStorage: store(disk), sessionStorage: store(tab.session),
      history: { get state() { return tab.state; }, replaceState(s) { tab.state = plain(s); } },
      crypto: { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a; } },
      addEventListener: (type, fn) => { (on[type] = on[type] || []).push(fn); },
      navigator: locks ? { locks: {
        request: async (name, opts, fn) => {
          if (held.has(name)) return fn(null);
          held.set(name, page);
          try { return await fn({ name }); } finally { if (held.get(name) === page) held.delete(name); }
        },
        query: async () => ({ held: [...held.keys()].map((name) => ({ name })) }),
      } } : {},
    };
    const fire = (type, e = {}) => (on[type] || []).forEach((fn) => fn(e));
    vm.runInNewContext(SOURCE, { window: w, document: { title: '', documentElement: { classList: { toggle() {} } }, querySelector: () => null }, Date: { now: () => B.clock }, setTimeout: (fn, ms) => setTimeout(fn, ms / 20) });
    const gone = () => held.forEach((p, name) => { if (p === page) held.delete(name); });
    const kept = () => ({ session: [...tab.session], state: tab.state });
    return Object.assign(page, {
      S: w.MJSession, kept, fire,
      close() { fire('pagehide'); gone(); return kept(); },                 // closed properly
      kill() { gone(); return kept(); },                                    // the phone took it away without a word
      reload() { return B.open(page.close()); },
      duplicate() { return B.open(kept()); },
    });
  };
  return B;
}
const solo = (n, more) => Object.assign({ kind: 'solo', inTable: true, game: { n }, match: { scores: [n, 0, 0, -n] } }, more);
const host = (room, more) => Object.assign({ kind: 'online', role: 'host', room, started: true, inTable: true, game: { room } }, more);
const guest = (room) => ({ kind: 'online', role: 'guest', room, started: true, inTable: true });
const settle = () => new Promise((r) => setTimeout(r, 15));
// What the lobby gets: at once or a moment later, but never twice.
async function ask(page, what) {
  const got = [], now = page.S[what]((r) => got.push(r));
  await settle();
  assert.ok(got.length + (now ? 1 : 0) <= 1, 'answered twice');
  return now || got[0] || null;
}

test('reload: the same tab gets its own game back', async () => {
  const B = browser(), a = B.open();
  a.S.save(solo(1)); a.S.save(solo(2));
  const again = a.reload();
  assert.equal(again.S.load().game.n, 2);
  assert.equal(await again.S.alone(), true);
});

test('tab closed: a new tab offers the solo game, also days later', async () => {
  const B = browser(), a = B.open();
  a.S.save(solo(7)); a.close(); B.clock += 6 * DAY;
  const b = B.open();
  assert.equal(b.S.load(), null, 'it must not start by itself in another tab');
  assert.equal(b.S.loadSolo().game.n, 7);
  B.clock += 30 * DAY;
  assert.equal(B.open().S.loadSolo(), null, 'after a month it is gone');
  assert.equal(B.disk.size, 0, 'and nothing is left behind');
});

test('phone killed the tab without a word: the game is offered as well', async () => {
  const B = browser(), a = B.open();
  a.S.save(solo(3)); a.kill(); B.clock += 2000;
  const b = B.open();
  assert.equal(b.S.loadSolo(), null, 'nobody can know that yet');
  assert.equal((await ask(b, 'loadSolo')).game.n, 3);
  const old = browser({ locks: false }), c = old.open();
  c.S.save(solo(4)); c.kill(); old.clock += 2 * MIN;
  assert.equal((await ask(old.open(), 'loadSolo')).game.n, 4, 'old browser: after a quiet while');
});

test('a tab that is still open keeps its game to itself', async () => {
  const B = browser(), a = B.open(), b = B.open();
  await settle();
  a.S.save(solo(1)); B.clock += 10 * MIN;
  assert.equal(b.S.load(), null);
  assert.equal(await ask(b, 'loadSolo'), null);
  b.S.save(solo(50)); a.S.save(solo(2)); b.S.save(solo(51));
  assert.equal(a.reload().S.load().game.n, 2);
  assert.equal(b.reload().S.load().game.n, 51);
  const old = browser({ locks: false }), c = old.open(), d = old.open();
  c.S.save(solo(1)); old.clock += MIN;
  assert.equal(await ask(d, 'loadSolo'), null, 'old browser: saved a minute ago');
});

test('continuing or starting anew removes the old game, looking at it does not', async () => {
  const B = browser(), a = B.open();
  a.S.save(solo(1)); const kept = a.close();
  B.open().S.loadSolo(); const c = B.open();
  assert.equal(c.S.loadSolo().game.n, 1, 'still there after somebody only looked');
  c.S.save(solo(2)); c.S.clear('solo');
  assert.equal(await ask(B.open(), 'loadSolo'), null);
  assert.equal(B.open(kept).S.load(), null, 'a tab that is opened again does not bring the old game back');
});

test('two old games: the newest is offered, the older one goes with it', async () => {
  const B = browser(), a = B.open(), b = B.open();
  a.S.save(solo(1)); B.clock += MIN; b.S.save(solo(2)); a.close(); b.close();
  const c = B.open();
  assert.equal((await ask(c, 'loadSolo')).game.n, 2);
  c.S.save(solo(3)); c.S.clear('solo'); c.close();
  assert.equal(await ask(B.open(), 'loadSolo'), null);
});

test('a game that was left before the tiles were dealt is not offered', async () => {
  const B = browser(), a = B.open();
  a.S.save(solo(1, { game: null })); a.close();
  assert.equal(await ask(B.open(), 'loadSolo'), null);
});

test('left on purpose: the same tab offers it, an online game does not delete it', async () => {
  const B = browser(), a = B.open();
  a.S.save(solo(5, { inTable: false, paused: true }));
  const b = a.reload();
  assert.equal(b.S.load().paused, true);
  assert.equal(b.S.loadSolo().game.n, 5);
  b.S.clear('online');                                    // joined a room, nobody answered, left again
  assert.equal(b.S.loadSolo().game.n, 5);
  b.S.save(guest('ABC234')); b.S.save(guest('ABC234'));
  const c = b.reload();
  assert.equal(c.S.load().room, 'ABC234', 'the online game comes first');
  c.S.clear('online');
  const d = c.reload();
  assert.equal(d.S.load().game.n, 5);
  assert.equal(d.S.loadSolo().game.n, 5);
});

test('a saved game that cannot be read is removed alone', async () => {
  const B = browser(), a = B.open(), b = B.open();
  a.S.save(solo(1, { inTable: false, paused: true })); B.clock += MIN;
  b.S.save(solo(2)); b.close();
  const c = a.reload();
  c.S.load();
  const bad = c.S.loadSolo();
  assert.equal(bad.game.n, 2);
  c.S.clear(bad);
  assert.equal(c.S.loadSolo().game.n, 1, 'the other one is still there');
  c.S.clear(c.S.loadSolo());
  assert.equal(c.S.loadSolo(), null);
  assert.equal(c.reload().S.load(), null);
});

test('host of a running online game: offered for three hours, only when the tab is gone', async () => {
  const B = browser(), a = B.open();
  await settle();
  a.S.save(host('KKK777')); B.clock += 5 * MIN;
  assert.equal(await ask(B.open(), 'loadHost'), null, 'the tab is still open');
  a.kill();
  const b = B.open();
  assert.equal((await ask(b, 'loadHost')).room, 'KKK777');
  assert.equal(await ask(b, 'loadSolo'), null, 'it is not a solo game');
  b.S.save(host('ZZZ222', { started: false })); b.S.clear('online'); b.close();
  assert.equal((await ask(B.open(), 'loadHost')).room, 'KKK777', 'another room does not remove it');
  B.clock += 3 * HOUR;
  assert.equal(await ask(B.open(), 'loadHost'), null);
});

test('waiting rooms and guests are not offered to other tabs', async () => {
  const B = browser(), a = B.open(), b = B.open();
  a.S.save(host('AAA222', { started: false })); b.S.save(guest('AAA222')); a.close(); b.close();
  assert.equal(await ask(B.open(), 'loadHost'), null);
});

test('a host that comes back in a new tab takes the room along', async () => {
  const B = browser(), a = B.open();
  a.S.save(host('KKK777')); const kept = a.close();
  const b = B.open(); b.S.loadHost(); b.S.save(host('KKK777'));
  assert.equal(B.open(kept).S.load(), null, 'the reopened old tab must not host the room a second time');
  assert.equal(b.reload().S.load().room, 'KKK777');
});

test('duplicated tab: it says so, and both go on separately', async () => {
  const B = browser(), a = B.open();
  await settle();
  a.S.save(solo(1));
  const b = a.duplicate();
  assert.equal(b.S.load().game.n, 1);
  assert.equal(await b.S.alone(), false);
  assert.equal(await a.S.alone(), true);
  b.S.save(solo(20)); a.S.save(solo(2));
  assert.equal(a.reload().S.load().game.n, 2);
  assert.equal(b.reload().S.load().game.n, 20);
});

test('saved games of the previous version are still found', async () => {
  const record = (more) => JSON.stringify(Object.assign({ kind: 'solo', inTable: true, game: { n: 9 }, scores: [1, 2, 3, 4], version: 2, savedAt: 1_800_000_000_000 - HOUR, tabId: 'old-tab' }, more));
  const B = browser(); B.disk.set('mahjong_arena_resume_v2', record());
  assert.equal(B.open({ state: { __mahjongArenaTab: 'old-tab' } }).S.load().game.n, 9, 'same tab');
  const C = browser(); C.disk.set('mahjong_arena_resume_v2', record());
  const c = C.open();
  assert.equal(c.S.load(), null);
  assert.equal((await ask(c, 'loadSolo')).game.n, 9, 'another tab');
  c.S.save(solo(10)); c.S.clear('solo');
  assert.equal(await ask(C.open(), 'loadSolo'), null);
});

test('storage full or blocked: no crash, the game goes on', async () => {
  const B = browser(), a = B.open(); B.full = true;
  assert.equal(a.S.save(solo(1)), true, 'the tab itself still remembers');
  assert.equal(a.reload().S.load().game.n, 1);
  const C = browser({ blocked: true }), c = C.open();
  assert.equal(c.S.save(solo(1)), false);
  assert.equal(c.S.load(), null); assert.equal(c.S.loadSolo(), null); c.S.clear('solo'); c.S.clear();
  assert.match(c.S.token(), /^[0-9a-f]{32}$/);
});

(async () => {
  let failures = 0;
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`[PASS] ${name}`); } catch (error) {
      failures++;
      console.error(`[FAIL] ${name}`);
      console.error(error.stack || error);
    }
  }
  console.log(`\n${tests.length - failures}/${tests.length} saved game tests passed.`);
  process.exit(failures ? 1 : 0);
})();
