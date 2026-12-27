/* ============================================================
   大廳 + 單機(你和三位電腦)。牌局本身由 host.js 主持。
   ============================================================ */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const V = window.MJView, SOUND = window.MJSound, Session = window.MJSession, Chars = window.MJChars, MJ = window.MJ, LENGTHS = window.MJMatch.LENGTHS;

  const PEOPLE = ['你', '阿明', '秀蓮', '土豆伯'];
  const cfg = Object.assign({ rule: 'std', lvl: 'normal', len: 'round', stake: '30/10' }, V.prefs.table);      // 大廳選的;開桌時複製一份,打到完都不變
  cfg.house = MJ.houseOf(cfg.house);
  let table = null, tableCfg = null, leaving = false;

  // ---------- 單機牌局 ------------------------------------------
  const newPeople = () => PEOPLE.map((name, i) => ({ name, bust: Chars.bustOf(name, i), ai: i > 0 }));
  function save(state, paused) {
    if (!leaving || paused) Session.save(Object.assign({ kind: 'solo', inTable: !paused, paused: !!paused, cfg: tableCfg }, state));
  }
  // 打牌的時候螢幕不要自己關掉;切出去再回來要重新申請一次
  let awake = null;
  async function stayAwake() {
    if (!navigator.wakeLock || document.hidden || (awake && !awake.released)) return;
    try { awake = await navigator.wakeLock.request('screen'); } catch (e) {}
  }
  // 從大廳走到牌桌(連線也用)
  function enter() {
    if (window.__lobbyFX) window.__lobbyFX.stop();
    Session.setScene('game'); V.enterTable(); stayAwake();
    if ($('#btnMusic').dataset.on !== '0') SOUND.bgmStart('game'); else SOUND.bgmStop();
  }
  function open(people, rules) { if (table) table.close(); tableCfg = rules; table = window.MJHost.create({ people, cfg: rules, save }); }
  function startSolo() { open(newPeople(), Object.assign({}, cfg)); enter(); table.newMatch(); }
  function resume(saved) {                           // 接著打:從存檔回到牌桌
    try {
      const people = Array.isArray(saved.people) && saved.people.length === 4 ? saved.people.map((q) => Object.assign({}, q, { auto: false })) : newPeople();
      // 舊版存檔沒有 match:分數、莊家直接放在外面
      const state = saved.match ? saved : Object.assign({}, saved, { match: { scores: saved.scores, dealerIndex: saved.dealerIndex, streak: saved.streak, roundWind: saved.roundWind, dealerPasses: saved.dealerPasses, sessionStats: saved.sessionStats } });
      open(people, Object.assign({}, cfg, { house: null }, saved.cfg)); enter(); table.restore(state);       // 舊存檔沒有加玩的規則:照原本的打完
      return true;
    } catch (e) { if (table) table.close(); table = null; V.leaveTable(); Session.setScene('lobby'); Session.clear(saved); return false; }
  }

  // ---------- 託管、離開 ----------------------------------------
  $('#btnAuto').addEventListener('click', (e) => {
    const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
    if (window.__onlineAuto) window.__onlineAuto(on); else if (table) table.setAuto(0, on);
  });
  function toLobby() { leaving = true; Session.setScene('lobby'); if (window.MJNet) window.MJNet.leave(); location.reload(); }
  async function leaveGame() {
    if (window.__onlineLeave) { window.__onlineLeave(toLobby); return; }
    if (!table || !table.game) { Session.clear('solo'); toLobby(); return; }
    const pick = table.done ? 'end' : await V.ask('離開牌局?', '先離開的話,牌局會留在這台裝置上,回到大廳可以接著打。', [
      { label: '繼續打', value: null, cls: 'go' }, { label: '先離開,下次接著打', value: 'pause' }, { label: '結束這場', value: 'end', cls: 'red' },
    ]);
    if (!pick) return;
    leaving = true; const state = table.state(); table.close();
    if (pick === 'pause') save(state, true); else Session.clear('solo');
    toLobby();
  }
  window.MJLeaveGame = leaveGame;
  $('#btnLeave').addEventListener('click', () => { $('#menuPanel').classList.remove('on'); leaveGame(); });

  // ============================================================
  //  大廳
  // ============================================================
  const explain = (text) => { $('#lobbyHint').textContent = text; };
  function seg(id, key, about) {                     // about:選了之後在下面說明
    const wrap = $('#' + id), mark = () => [...wrap.children].forEach((b) => { const on = b.dataset[key] === cfg[key]; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    if (![...wrap.children].some((b) => b.dataset[key] === cfg[key])) cfg[key] = wrap.children[0].dataset[key];
    wrap.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; cfg[key] = b.dataset[key]; V.setPref('table', Object.assign({}, cfg)); mark(); if (about) explain(about(cfg[key])); });
    mark();
  }
  seg('ruleSeg', 'rule'); seg('lvlSeg', 'lvl'); seg('lenSeg', 'len', (id) => LENGTHS[id].name + ':' + LENGTHS[id].note); seg('stakeSeg', 'stake');
  // 加玩的規則:一條一條開關,按了就在下面說明
  (function () {
    const wrap = $('#houseSeg'), mark = () => wrap.querySelectorAll('button').forEach((b) => { const on = cfg.house[b.dataset.house]; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const rule = MJ.HOUSE.find((x) => x.id === b.dataset.house), on = !cfg.house[rule.id];
      cfg.house = Object.assign({}, cfg.house, { [rule.id]: on });
      V.setPref('table', Object.assign({}, cfg)); mark();
      explain((on ? '開了「' : '關掉「') + rule.name + '」:' + rule.note);
    });
    mark();
  })();
  $('#btnJoinToggle').addEventListener('click', () => { const f = $('#joinField'); f.style.display = f.style.display === 'none' ? 'flex' : 'none'; if (f.style.display === 'flex') $('#codeInput').focus(); });
  $('#btnSolo').addEventListener('click', async () => {
    SOUND.unlock();
    if (!$('#btnContinue').hidden) {
      const go = await V.ask('開新的一場?', '上次還沒打完的牌局會被蓋掉。', [{ label: '開新的一場', value: 1, cls: 'go' }, { label: '取消', value: null }]);
      if (!go) return;
    }
    startSolo();
  });

  // 大廳音樂:手機要先碰一下畫面才能出聲
  const btnMusic = $('#btnMusic'), scene = () => ($('#app').classList.contains('on') ? 'game' : 'lobby');
  document.addEventListener('pointerdown', (e) => {
    if (e.target === btnMusic || btnMusic.dataset.on === '0') return;
    SOUND.unlock(); if (!e.target.closest('#btnSolo,#btnContinue')) SOUND.bgmStart(scene());
  }, { once: true });
  btnMusic.addEventListener('click', () => {
    const on = btnMusic.dataset.on === '0';
    btnMusic.dataset.on = on ? '1' : '0'; btnMusic.textContent = on ? '♪' : '×'; btnMusic.setAttribute('aria-label', on ? '大廳音樂:開' : '大廳音樂:關');
    if (on) { SOUND.unlock(); SOUND.bgmStart(scene()); } else SOUND.bgmStop();
  });

  // 大廳背景:落下的金幣
  function initLobbyFX() {
    const cv = $('#coinCanvas'), ctx = cv.getContext('2d'), dpr = Math.min(window.devicePixelRatio || 1, 2);
    let W = 0, H = 0, coins = [], raf = 0, running = true, tick = 0;
    const resize = () => { W = cv.width = cv.offsetWidth * dpr; H = cv.height = cv.offsetHeight * dpr; };
    resize(); window.addEventListener('resize', resize);
    const spawn = (prefill) => {
      const r = (7 + Math.random() * 11) * dpr;
      coins.push({ x: Math.random() * W, y: prefill ? Math.random() * H : -r * 2, r, vy: (0.5 + Math.random() * 1.3) * dpr, spin: Math.random() * 6.28, vs: 0.02 + Math.random() * 0.06, sway: (0.2 + Math.random() * 0.6) * dpr, phase: Math.random() * 6.28, a: 0.55 + Math.random() * 0.4 });
    };
    for (let i = 0; i < 34; i++) spawn(true);
    const drawCoin = (c) => {
      const w = Math.max(c.r * 0.14, Math.abs(Math.cos(c.spin)) * c.r);
      ctx.save(); ctx.translate(c.x, c.y); ctx.globalAlpha = c.a;
      const g = ctx.createRadialGradient(-w * 0.3, -c.r * 0.3, c.r * 0.1, 0, 0, c.r);
      g.addColorStop(0, '#fff6cf'); g.addColorStop(0.5, '#e7c451'); g.addColorStop(1, '#9c7a1e');
      ctx.beginPath(); ctx.ellipse(0, 0, w, c.r, 0, 0, 6.283); ctx.fillStyle = g; ctx.fill();
      ctx.lineWidth = Math.max(1, c.r * 0.12); ctx.strokeStyle = 'rgba(120,90,20,.75)'; ctx.stroke();
      ctx.beginPath(); ctx.ellipse(0, 0, w * 0.58, c.r * 0.58, 0, 0, 6.283); ctx.lineWidth = Math.max(1, c.r * 0.08); ctx.strokeStyle = 'rgba(255,242,190,.5)'; ctx.stroke();
      ctx.restore();
    };
    const loop = () => {
      if (!running) return;
      ctx.clearRect(0, 0, W, H); tick++;
      if (coins.length < 60 && tick % 4 === 0) spawn();
      for (const c of coins) { c.y += c.vy; c.spin += c.vs; c.x += Math.sin(tick * 0.01 + c.phase) * c.sway; drawCoin(c); }
      coins = coins.filter((c) => c.y < H + c.r * 2);
      if (!V.calm.matches) raf = requestAnimationFrame(loop);
    };
    loop();
    return { stop() { running = false; cancelAnimationFrame(raf); ctx.clearRect(0, 0, W, H); } };
  }
  window.__lobbyFX = initLobbyFX();

  const keep = () => { if (table && !leaving) save(table.state()); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) keep(); else if ($('#app').classList.contains('on')) stayAwake(); });
  window.addEventListener('pagehide', keep);

  window.MJSolo = { cfg, enter, toLobby, get table() { return table; }, get game() { return table && table.game; }, get match() { return table && table.match; } };

  // 重新整理或切回來:牌局還在就直接回到牌桌;主動離開過的,大廳會多一顆「繼續」
  const saved = Session.load();
  if (saved && saved.kind === 'solo' && saved.inTable) { if (!resume(saved)) V.toast('上次的牌局讀不回來,請重新開始'); }
  if (!table) {
    const b = $('#btnContinue'); let old = null;
    const offer = (rec) => { old = rec; b.hidden = false; };
    b.addEventListener('click', () => { SOUND.unlock(); if (!resume(old)) { b.hidden = true; V.toast('上次的牌局讀不回來,請重新開始'); } });
    const first = Session.loadSolo(offer); if (first) offer(first);
  }
})();
