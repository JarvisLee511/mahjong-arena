/* ============================================================
   牌局存檔 + 換場景。
   每個分頁各存各的,單機和連線也分開放:重新整理會回到同一場,兩個分頁不會互相蓋掉。
     load()         這個分頁自己的牌局(重新整理、被手機收掉又打開)
     loadSolo(cb)   先離開的單機牌局,或是已經關掉的分頁留下的
     loadHost(cb)   已經關掉的分頁留下的連線牌局:房主、已經開打、三小時內
     save(value)    存這個分頁的牌局;接手過的舊存檔這時才刪
     clear(what)    'solo' 或 'online':這個分頁的牌局結束了;給 load… 回傳的存檔:讀不回來,刪掉那一份
     alone()        Promise:複製出來的分頁是 false,不要拿同一份存檔再開一次房
   loadSolo / loadHost 只給「沒有別的分頁開著」的牌局。大多馬上就知道;
   要查一下才知道的先回傳 null,查到了再用 cb 給一次。
   存檔裡有四家手牌,只放在這台裝置,不會送出去。
   ============================================================ */
(function (root) {
  'use strict';

  const KEY = 'mahjong_arena_resume_v2';              // sessionStorage 的那一格(舊版在 localStorage 也用這個名字)
  const BOX = 'mahjong_arena_game/';                  // + 單機或連線 + 分頁編號
  const OPEN = 'mahjong_arena_open/';                 // + 分頁編號:分頁還開著(正常關掉時會拿走)
  const TAB = 'mahjong_arena_tab';
  const HOUR = 60 * 60 * 1000;
  const KEEP = { solo: 30 * 24 * HOUR, online: 24 * HOUR }, HOST_KEEP = 3 * HOUR;
  const QUIET = 90 * 1000;                            // 查不到分頁還在不在時:這麼久沒存過就當作關了
  const LOBBY_COLOR = '#0B0E14';
  const GAME_COLOR = '#3D1311';

  // 瀏覽器封鎖網站資料時,連讀都會丟錯;存不了就算了,牌照打
  const read = (store, key) => { try { return root[store].getItem(key); } catch (e) { return null; } };
  const write = (store, key, text) => { try { root[store].setItem(key, text); return true; } catch (e) { return false; } };
  const drop = (store, key) => { try { root[store].removeItem(key); } catch (e) {} };

  function token() {
    try {
      const bytes = new Uint8Array(16); root.crypto.getRandomValues(bytes);
      return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
    } catch (e) {
      return Date.now().toString(36) + Math.random().toString(36).slice(2);
    }
  }

  // ---------- 這個分頁的編號 --------------------------------------
  // 放兩個地方:換了網址看 sessionStorage,分頁被收掉再回來看 history.state
  function tabId(renew) {
    let state = {}, id = '';
    try { state = root.history.state || {}; } catch (e) {}
    if (!renew) id = read('sessionStorage', TAB) || state.__mahjongArenaTab || '';
    if (!id) id = token();
    write('sessionStorage', TAB, id);
    try { root.history.replaceState(Object.assign({}, state, { __mahjongArenaTab: id }), document.title); } catch (e) {}
    return id;
  }
  let id = tabId(), playing = '', leaving = false;    // playing:這個分頁正在打的是單機還是連線
  const mark = () => (leaving ? drop('localStorage', OPEN + id) : write('localStorage', OPEN + id, '1'));

  // ---------- 有哪些存檔 ------------------------------------------
  function valid(text) {
    try {
      const r = JSON.parse(text);
      return r && r.version === 2 && r.savedAt && Date.now() - r.savedAt <= KEEP[r.kind] ? r : null;
    } catch (e) { return null; }
  }
  function records() {                                // [{ key, rec }],新的在前;過期、讀不懂的順手清掉
    const keys = [], list = [];
    try { for (let i = 0; i < root.localStorage.length; i++) keys.push(root.localStorage.key(i)); } catch (e) {}
    keys.filter((key) => key.startsWith(BOX)).forEach((key) => {
      const rec = valid(read('localStorage', key));
      if (rec) list.push({ key, rec }); else drop('localStorage', key);
    });
    keys.forEach((key) => { if (key.startsWith(OPEN) && !list.some((x) => OPEN + x.rec.tabId === key)) drop('localStorage', key); });
    return list.sort((a, b) => b.rec.savedAt - a.rec.savedAt);
  }
  const old = valid(read('localStorage', KEY));       // 舊版所有分頁共用一格:搬到自己的位置
  if (old && old.tabId) write('localStorage', BOX + old.kind + '/' + old.tabId, JSON.stringify(old));
  drop('localStorage', KEY);

  function load() {
    const mine = records().map((x) => x.rec).filter((r) => r.tabId === id);
    let rec = valid(read('sessionStorage', KEY));
    if (rec && rec.shared && !mine.some((r) => r.kind === rec.kind)) rec = null;      // 關掉又重開的分頁:這場已經在別的分頁接著打了
    rec = rec || mine[0] || null;
    if (mine.length) mark();
    playing = rec && (rec.inTable || rec.kind === 'online') ? rec.kind : '';
    return rec;
  }

  // ---------- 存、刪 ----------------------------------------------
  const offered = { solo: [], online: [] };           // 給出去、還沒接手的舊存檔
  function taken(kind, room) {
    offered[kind] = offered[kind].filter((x) => {
      if (room && x.rec.room !== room) return true;   // 開的是別間房,原來那間先留著
      const now = valid(read('localStorage', x.key));
      if (now && now.savedAt === x.rec.savedAt) drop('localStorage', x.key);
      return false;
    });
  }

  function save(value) {
    if (!value || typeof value !== 'object') return false;
    const kind = value.kind === 'online' ? 'online' : 'solo';
    const rec = Object.assign({}, value, { kind, version: 2, savedAt: Date.now(), tabId: id, shared: true });
    let shared = false, kept = false;
    try {
      shared = write('localStorage', BOX + kind + '/' + id, JSON.stringify(rec));
      kept = write('sessionStorage', KEY, JSON.stringify(Object.assign(rec, { shared })));
    } catch (e) {}
    playing = kind;
    mark();
    if (shared) taken(kind, value.room);
    return shared || kept;
  }

  function clear(what) {
    const rec = what && typeof what === 'object' ? what : null, kind = rec ? rec.kind : what || playing;
    const own = !rec || rec.tabId === id || playing === kind;                          // 別的分頁留下的讀不回來:只刪那一份
    const here = valid(read('sessionStorage', KEY));
    if (!here || (own && here.kind === kind)) drop('sessionStorage', KEY);
    records().forEach((x) => {
      const r = x.rec;
      if (r.kind === kind && (r.tabId === id ? own : rec && r.tabId === rec.tabId && r.savedAt === rec.savedAt)) drop('localStorage', x.key);
    });
    if (own && playing === kind) playing = '';
  }

  // ---------- 別的分頁還開著嗎 ------------------------------------
  // 每個分頁握著一把自己的鎖,關掉或被手機收掉就會自動放開
  const locks = root.navigator && root.navigator.locks;
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const hold = () => new Promise((done) => {
    locks.request(OPEN + id, { ifAvailable: true }, (lock) => { done(!!lock); return lock ? new Promise(() => {}) : null; }).catch(() => done(true));
  });
  const single = (async () => {
    if (!locks) return true;
    for (let i = 0; i < 5; i++) { if (await hold()) return true; await wait(200); }    // 重新整理時,舊的那一頁要一下才放開
    id = tabId(true);                                 // 鎖一直有人拿著:這是複製出來的分頁,換一個編號各存各的
    const rec = valid(read('sessionStorage', KEY));
    if (rec && rec.kind === 'solo' && rec.inTable) save(rec);
    hold();
    return false;
  })();

  function find(kind, test, later) {
    const list = () => records().filter((x) => x.rec.kind === kind && test(x.rec));
    const closed = (x) => x.rec.tabId === id || read('localStorage', OPEN + x.rec.tabId) === null;
    const quiet = (x) => closed(x) || Date.now() - x.rec.savedAt > QUIET;
    const pick = (free) => {
      const found = list().filter(free);
      offered[kind] = found.filter((x) => x.rec.tabId !== id);
      return found.length ? found[0].rec : null;
    };
    const newest = list()[0];
    if (!newest || closed(newest) || !later || !locks) return pick(quiet);
    locks.query().then((all) => {
      const open = new Set((all.held || []).map((lock) => lock.name));
      return pick((x) => closed(x) || !open.has(OPEN + x.rec.tabId));
    }).catch(() => pick(quiet)).then((rec) => { if (rec) later(rec); });
    return null;
  }
  const loadSolo = (later) => find('solo', (r) => !!r.game, later);
  const loadHost = (later) => find('online', (r) => r.role === 'host' && !!r.started && Date.now() - r.savedAt <= HOST_KEEP, later);

  if (root.addEventListener) {
    root.addEventListener('pagehide', () => { leaving = true; mark(); });
    root.addEventListener('pageshow', (e) => { if (e.persisted) { leaving = false; mark(); } });
  }

  // ---------- 大廳 / 牌桌換場景 -----------------------------------
  function setScene(scene) {
    const game = scene === 'game';
    document.documentElement.classList.toggle('game-scene', game);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', game ? GAME_COLOR : LOBBY_COLOR);
  }

  root.MJSession = { load, loadSolo, loadHost, save, clear, alone: () => single, token, setScene };
})(typeof window !== 'undefined' ? window : globalThis);
