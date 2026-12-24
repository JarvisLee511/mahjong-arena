/* net.js 的測試:兩位客人和房主都在同一個頻道上,手牌只有本人解得開。
   用真的 WebCrypto,頻道換成記憶體裡的廣播。執行:node test/net.js */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const SRC = fs.readFileSync(path.join(__dirname, '../js/net.js'), 'utf8');

const rooms = new Map(), raw = [];                   // 頻道名 → 裡面的人;raw = 旁人看得到的每一則
class Channel {
  constructor(name) { this.name = name; if (!rooms.has(name)) rooms.set(name, new Set()); rooms.get(name).add(this); }
  postMessage(m) { const text = JSON.stringify(m); raw.push(text); for (const c of rooms.get(this.name)) if (c !== this) setTimeout(() => c.onmessage && c.onmessage({ data: JSON.parse(text) }), 1); }
  close() { rooms.get(this.name).delete(this); }
}
function open(id) {                                  // 一個分頁
  const got = [], box = {
    crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, URLSearchParams, btoa, atob, setTimeout, clearTimeout, AbortController, console,
    location: { hostname: 'localhost', search: '?transport=local' }, BroadcastChannel: Channel,
  };
  box.globalThis = box; vm.createContext(box); vm.runInContext(SRC, box);
  const net = box.MJNet;
  return { id, net, got, on: (type, data, from, pub) => got.push({ type, data, from, pub }), last: (type) => got.filter((m) => m.type === type).pop() };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b, why) => assert.equal(JSON.stringify(a), JSON.stringify(b), why);      // 不同分頁的陣列不是同一種,比內容就好

(async () => {
  const host = open('host'), a = open('a'), b = open('b');
  const code = await host.net.create(host.on); await a.net.join(code, a.on); await b.net.join(code, b.on);
  assert.ok(host.net.secure); assert.match(code, /^[A-Z2-9]{6}$/);
  await a.net.send('join', { name: '甲' }); await b.net.send('join', { name: '乙' }); await wait(60);
  const [ja, jb] = host.got.filter((m) => m.type === 'join'); assert.ok(ja.pub && jb.pub && ja.pub !== jb.pub);
  await host.net.to(ja.from, 'welcome', { slot: 1 }); await host.net.to(jb.from, 'welcome', { slot: 2 }); await wait(60);
  assert.equal(a.last('welcome').data.slot, 1); assert.equal(b.last('welcome').data.slot, 2);
  console.log('[PASS] 加入時互相交換公鑰');

  raw.length = 0; const hand = ['m1', 'p5', 'z7'];
  await host.net.to(ja.from, 'view', { myHand: hand }); await a.net.send('act', { action: { type: 'discard', tile: 'z7' } }); await wait(60);
  same(a.last('view').data.myHand, hand); assert.equal(b.last('view'), undefined); assert.equal(host.last('act').data.action.tile, 'z7');
  assert.ok(raw.length === 2 && raw.every((t) => !/myHand|discard|"z7"|"type"/.test(t)), '頻道上不能看到內容');
  console.log('[PASS] 手牌和出牌加密,旁人只看到亂碼');

  const order = []; for (let i = 0; i < 30; i++) { host.net.to(ja.from, 'view', { n: i }); host.net.send('flash', { n: i }); order.push(i); }
  await wait(200); const seen = a.got.filter((m) => m.type === 'view' || m.type === 'flash').slice(-60);
  same(seen.filter((m) => m.type === 'view').map((m) => m.data.n), order); assert.ok(seen.every((m, k) => m.data.n === k >> 1), '加密的和沒加密的順序要跟送出時一樣');
  console.log('[PASS] 混著送 60 則,順序不亂');

  const evil = open('evil'), room = new Channel('mj_room_' + code); await evil.net.identity();
  const before = a.got.length;
  room.postMessage({ id: 'x-1', type: 'view', from: 'evil', to: null, payload: { myHand: [] } });                       // 沒加密的畫面
  room.postMessage({ id: 'x-2', type: 'host-rejoin', from: 'evil', to: null, payload: {}, pub: ja.pub });               // 假裝是房主
  room.postMessage({ id: 'x-3', type: 'bye', from: 'evil', to: null, payload: {} }); await wait(60);
  assert.equal(a.got.length, before); console.log('[PASS] 不收沒加密的畫面,也不聽假房主的');

  const saved = await a.net.identity(), a2 = open('a2'); a.net.leave();
  await a2.net.identity(saved); await a2.net.restore(code, 'guest', a2.on); await a2.net.send('rejoin', {}); await wait(60);
  const re = host.last('rejoin'); assert.equal(re.pub, ja.pub); await host.net.to(re.from, 'welcome', { slot: 1 }); await host.net.to(re.from, 'view', { myHand: hand }); await wait(60);
  same(a2.last('view').data.myHand, hand); console.log('[PASS] 重新整理後,同一把鑰匙就是同一個人');

  await assert.rejects(() => a2.net.join('AB12', () => {}), /6 碼/); console.log('[PASS] 房號不到 6 碼會說明原因');
  process.exit(0);
})().catch((e) => { console.error('[FAIL]', e); process.exit(1); });
