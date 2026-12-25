/* ============================================================
   連線對戰(房號)。房主的裝置主持整場(host.js),客人只收畫面、送出想做的動作。
   slots[0] 是房主,1–3 是朋友或電腦。抓位之後坐哪裡由 host.js 決定,客人一律看畫面裡的 mySeat。
     房主 → 客人:welcome full moved roster begin seats pick deal view result flash emote host-rejoin beat bye
     客人 → 房主:join rejoin pick act claim swap auto emote beat bye
   手牌和動作在 net.js 加密;客人的公鑰就是他的身分,重新整理之後憑它回到原座位。
   ============================================================ */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const V = window.MJView, Net = window.MJNet, Solo = window.MJSolo, Session = window.MJSession, SOUND = window.MJSound;
  const Opening = window.MJOpening, Effects = window.MJEffects, Chars = window.MJChars, MJ = window.MJ;
  const PROTO = 2, BOTS = ['阿明', '秀蓮', '土豆伯'];
  const BEAT = 4000, LOST = 14000, QUIET = 12000;    // 報平安的間隔、多久沒聽到客人/房主算斷線
  const RETRY = 3500;                                // 動作送出後這麼久沒有新畫面,就重新敲門
  const now = () => performance.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const atTable = () => $('#app').classList.contains('on');
  const nick = () => $('#nameInput').value.trim().slice(0, 8);

  let mode = null, me = null, started = false, pulse = 0;                     // mode:'host' | 'guest';me:自己的鑰匙
  let slots = [], table = null, cfg = null;                                   // 房主
  let slot = null, myName = '', roster = [], status = '', heard = 0, rules = '';          // 客人;rules:房主選的規則
  let last = null, lastSig = '', sentAt = 0, watch = null, knocks = 0, knocking = false, knockTimer = null;

  // ============================================================
  //  等待室
  // ============================================================
  const STATUS = {
    wait: '正在找房主…', seated: '已經入座,等房主開始…', off: '網路斷了,正在重新連線…',
    lost: '找不到房主。請確認房號沒打錯,房主也要停在等待畫面。這裡會一直重試。',
    full: '這個房間已經滿了,或是牌局已經開始。', old: '房主的網頁是舊版。請房主重新整理,再開一次房。',
  };
  const rulesOf = (c) => {
    const house = MJ.houseOf(c.house), extra = MJ.HOUSE.filter((x) => house[x.id]).map((x) => x.name).join('、');
    return (c.rule === 'swap' ? '換三張' : '十六張') + ' · ' + (c.len === 'game' ? '一將' : '一圈') + ' · 底 ' + c.stake.replace('/', '、台 ') + (extra ? '\n加玩 ' + extra : '');
  };
  function renderRoom() {
    let o = $('#room'); if (!o) { o = el('div'); o.id = 'room'; document.body.appendChild(o); }
    o.hidden = false;
    const host = mode === 'host', card = el('div', 'lobby-card room-card'), side = el('div', 'room-side'), list = el('div', 'room-roster');
    side.append(el('h1', 'room-title', '房號'), el('div', 'room-code', Net.code));
    if (host) {
      side.append(el('p', 'room-note', '把房號告訴朋友。空位由電腦補。'), el('p', 'room-note gold', rulesOf(cfg)));
      const share = el('button', 'btn ghost', '分享連結'); share.addEventListener('click', shareLink); side.appendChild(share);
      const go = el('button', 'btn room-start', '開始牌局'); go.addEventListener('click', startMatch); side.appendChild(go);
    } else {
      side.appendChild(el('p', 'room-note' + (/lost|full|old|off/.test(status) ? ' error' : ''), STATUS[status] || ''));
      if (rules && status === 'seated') side.appendChild(el('p', 'room-note gold', rules));
      if (status === 'full') { const again = el('button', 'btn room-start', '再試一次'); again.addEventListener('click', () => { status = 'wait'; renderRoom(); knock(); }); side.appendChild(again); }
    }
    const out = el('button', 'btn ghost', '離開房間'); out.addEventListener('click', () => leave(Solo.toLobby)); side.appendChild(out);
    const seats = host ? faces() : roster, mine = host ? 0 : slot;
    for (const i of [0, 1, 2, 3]) {
      const q = seats[i], row = el('div', 'room-seat' + (q ? '' : ' empty')), face = el('div', 'room-face');
      if (q) face.innerHTML = window.MJBusts.svg(q.bust, 'normal');
      row.append(face, el('span', 'room-name', q ? q.name : '空位(電腦補)'));
      if (i === mine) row.appendChild(el('span', 'room-tag', '你')); else if (!i) row.appendChild(el('span', 'room-tag', '房主'));
      list.appendChild(row);
    }
    card.append(side, list); o.replaceChildren(card);
  }
  async function shareLink() {
    const url = location.origin + location.pathname + '?room=' + Net.code + (Net.usingSupabase ? '' : '&transport=local');
    try {
      if (navigator.share) await navigator.share({ title: '該死的賭徒們', text: '來打麻將,房號 ' + Net.code, url });
      else { await navigator.clipboard.writeText(url); V.toast('連結已複製'); }
    } catch (e) { if (!e || e.name !== 'AbortError') V.toast('沒辦法分享,請直接告訴朋友房號'); }
  }
  function sit() { if (atTable()) return; const o = $('#room'); if (o) o.hidden = true; Solo.enter(); }
  function note(text) { const n = $('#linkNote'); if (n.textContent === text) return; n.textContent = text; n.hidden = !text; }
  function hooks() {
    $('#pillCode').textContent = '房號 ' + Net.code;
    window.__onlineEmote = (text) => { V.showBubble(0, text); if (mode === 'host') speak(0, text); else Net.send('emote', { text }); };
    window.__onlineAuto = (on) => { if (mode === 'guest') Net.send('auto', { on }); else if (table) table.setAuto(0, on); };
    window.__onlineLeave = leave;
    startPulse();
  }

  // ---------- 離開、散場 ----------------------------------------
  const forget = () => { mode = null; pulse++; stopKnock(); clearTimeout(watch); if (table) table.close(); Session.clear('online'); };
  async function leave(toLobby) {
    if (atTable() && !await V.ask('離開牌局?', mode === 'host' ? '你是房主,離開之後這場就結束,其他人也會回到大廳。' : '你的位子會由電腦接手。之後在這台裝置再輸入同一個房號,可以回到原本的座位。', [
      { label: '繼續打', value: 0, cls: 'go' }, { label: '離開', value: 1, cls: 'red' },
    ])) return;
    if (!mode) return;
    forget(); await Promise.race([Net.send('bye', {}), wait(1200)]); toLobby();
  }
  async function ended(title, text) {
    if (!mode) return;
    forget(); Opening.skip(); forgetSeat();
    await V.ask(title, text, [{ label: '回到大廳', value: 1, cls: 'go' }]); Solo.toLobby();
  }

  // ---------- 互相報平安;太久沒聽到對方就當作斷線 ----------------
  function startPulse() {
    const id = ++pulse; let at = now(); heard = at;
    (async function tick() {
      if (id !== pulse) return;
      const slept = now() - at > BEAT + 8000;        // 手機睡著過:大家的時間重新算
      const ok = await Promise.race([Net.send('beat', table && table.ready ? { step: table.step } : {}), wait(5000)]);
      if (id !== pulse) return;
      at = now();
      if (mode === 'host') {
        if (!ok || slept) slots.forEach((q) => { if (q) q.seen = at; });
        if (table) table.hold(!ok);
        note(ok ? '' : '網路斷了,牌局先停住,正在重新連線…');
        if (ok) slots.forEach((q, i) => { if (q && q.remote && !q.ai && !q.away && at - q.seen > LOST) lost(i); });
      } else {
        if (slept) heard = at;
        const quiet = at - heard > QUIET;
        note(!ok ? STATUS.off : quiet ? '房主的連線斷了,等房主回來…' : '');
        const s = !ok ? 'off' : quiet ? 'wait' : 'seated';
        if (!started && slot != null && status !== s) { status = s; renderRoom(); }
        if (quiet && !knocking && slot != null) knock();
      }
      setTimeout(tick, BEAT);
    })();
  }
  // 連線(重新)接上:房主請大家重新報到,客人重新敲門
  Net.onResume = () => {
    if (mode === 'host') { slots.forEach((q) => { if (q) q.seen = now(); }); Net.send('host-rejoin', {}); if (table) table.hold(false); note(''); } else if (mode === 'guest') knock();
  };

  // ============================================================
  //  房主
  // ============================================================
  const faces = () => [0, 1, 2, 3].map((i) => (slots[i] ? { name: slots[i].name, bust: slots[i].bust } : null));
  const shareRoster = () => Net.send('roster', { roster: faces() });
  const tell = (text) => { V.toast(text, 2400); Net.send('flash', { text }); };
  const link = { to: (i, type, data) => { if (slots[i].cid) Net.to(slots[i].cid, type, data); }, all: (type, data) => Net.send(type, data) };
  const saveHost = (state) => { if (mode === 'host') Session.save(Object.assign({ kind: 'online', role: 'host', room: Net.code, me, cfg, started, inTable: started }, state || { people: slots })); };

  function startMatch() {
    if (started) return;
    started = true; let n = 0;
    slots = [0, 1, 2, 3].map((i) => slots[i] || { name: BOTS[n], bust: Chars.bustOf(BOTS[n++], i), ai: true });
    Net.send('begin', { roster: faces() });
    openTable(); table.newMatch();
  }
  function openTable() { table = window.MJHost.create({ people: slots, cfg, link, save: saveHost }); sit(); }

  function hostMsg(type, d, from, pub) {
    d = d || {};
    if (type === 'join' || type === 'rejoin') { seatGuest(d, from, pub); return; }
    const i = slots.findIndex((q, k) => k && q && q.remote && q.cid === from); if (i < 1) return;
    const q = slots[i]; q.seen = now();
    if (type === 'bye') { gone(i); return; }
    if (q.away && !q.ai) { q.away = false; tell(q.name + ' 回來了'); if (table) table.refresh(); }
    if (type === 'emote') { speak(i, d.text); return; }
    if (!table) return;
    if (type === 'pick') table.picked(i, d.index);
    else if (type === 'auto') table.setAuto(i, d.on);
    else if (type === 'act' || type === 'claim' || type === 'swap') table.intent(i, type, d);
  }
  // 有人敲門:認得他的鑰匙就回原座位,不認得的在開打前給空位
  function seatGuest(d, from, pub) {
    const key = pub || String(d.id || '');
    let i = key ? slots.findIndex((q, k) => k && q && q.key === key) : -1;
    if (i < 1 && !started && key && d.v === PROTO) i = [1, 2, 3].find((k) => !slots[k]) || -1;
    if (i < 1) { Net.to(from, 'full', {}); return; }
    const fresh = !slots[i], q = slots[i] = slots[i] || { bust: 'g' + (i + 1), remote: true };
    if (q.cid && q.cid !== from) Net.to(q.cid, 'moved', {});                  // 同一個人換了分頁或裝置
    const name = String(d.name || '').trim().slice(0, 8) || '玩家', back = q.ai || q.away;
    if (fresh) q.name = slots.some((s, k) => s && k !== i && s.name === name) ? name + (i + 1) : name;
    Object.assign(q, { cid: from, key, seen: now(), ai: false, away: false });
    Net.to(from, 'welcome', { v: PROTO, slot: i, started, roster: faces(), rules: rulesOf(cfg) });
    if (fresh || back) shareRoster();
    if (!started) { if (fresh) { renderRoom(); SOUND.fx('tick'); saveHost(); } return; }
    if (back) { tell(q.name + ' 回來了'); table.refresh(); }
    table.resync(i);
  }
  function lost(i) {                                 // 突然沒消息
    if (!started) { gone(i); return; }
    slots[i].away = true; tell(slots[i].name + ' 斷線了,電腦先代打'); table.picked(i, null); table.refresh();
  }
  function gone(i) {                                 // 離開房間
    const q = slots[i];
    if (!started) { slots[i] = null; shareRoster(); renderRoom(); saveHost(); return; }
    if (q.ai) return;
    q.ai = true; q.away = true; tell(q.name + ' 離開了,由電腦接手'); table.picked(i, null); table.refresh();
  }
  function speak(i, text) {                          // 喊話:轉給大家
    text = String(text || '').slice(0, 12); if (!table || !text) return;
    const seat = table.seatOf(i); if (i) V.showBubble((seat - table.seatOf(0) + 4) & 3, text);
    link.all('emote', { seat, text });
  }

  // ============================================================
  //  客人
  // ============================================================
  // 牌局開始後記住自己的座位鑰匙:關掉分頁再輸入同一個房號也回得來
  const SEAT = 'mahjong_arena_seat';
  const keepSeat = () => { try { localStorage.setItem(SEAT, JSON.stringify({ room: Net.code, me, at: Date.now() })); } catch (e) {} };
  const forgetSeat = () => { try { localStorage.removeItem(SEAT); } catch (e) {} };
  const oldSeat = (room) => { try { const s = JSON.parse(localStorage.getItem(SEAT)); return s && s.room === room && Date.now() - s.at < 864e5 ? s.me : null; } catch (e) { return null; } };
  const saveGuest = () => { if (mode === 'guest') Session.save({ kind: 'online', role: 'guest', room: Net.code, me, myName, slot, started, last, inTable: started }); };

  // 敲門:還沒入座是 join,入座過是 rejoin;一直敲到房主回應
  function knock() {
    const id = ++knocks; let n = 0; knocking = true; clearTimeout(knockTimer);
    (async function again() {
      if (id !== knocks) return;
      if (!document.hidden) { n++; await Net.send(slot == null ? 'join' : 'rejoin', { v: PROTO, name: myName, id: me && me.pub }); }
      if (id !== knocks) return;
      if (!started && n === 30) { status = 'lost'; renderRoom(); }
      knockTimer = setTimeout(again, n < 30 ? 800 : 3000);
    })();
  }
  function stopKnock() { knocks++; knocking = false; clearTimeout(knockTimer); }

  function guestMsg(type, d) {
    d = d || {}; heard = now();
    if (type === 'beat') { if (d.step) setTimeout(() => { if (mode && started && !playing && !knocking && (!last || last.step < d.step)) knock(); }, 1200); return; }       // 房主已經走到後面了:漏收畫面,去要一份
    if (type === 'flash') Effects.play(d, last ? last.mySeat : 0);
    else if (type === 'view' || type === 'result') gotView(d);
    else if (type === 'pick') gotPick(d);
    else if (type === 'deal') playDeal(d);
    else if (type === 'seats') playSeats(d);
    else if (type === 'emote') { if (last && d.seat !== last.mySeat) V.showBubble((d.seat - last.mySeat + 4) & 3, String(d.text)); } else if (type === 'roster') { roster = d.roster || []; if (!started) renderRoom(); } else if (type === 'begin') { if (slot != null) begin(); }
    else if (type === 'host-rejoin') knock();
    else if (type === 'bye') ended('房主離開了', '這場牌局結束了。');
    else if (type === 'moved') ended('換到別的地方打了', '你在另一個分頁或裝置回到了這一桌。');
    else if (type === 'full') {
      stopKnock(); status = 'full';
      if (started) ended('回不到原本的座位', '房主已經開了別的牌局,或這一桌已經結束。'); else renderRoom();
    } else if (type === 'welcome') {
      stopKnock(); roster = d.roster || [];
      if (d.v !== PROTO) { status = 'old'; renderRoom(); return; }
      slot = d.slot; status = 'seated'; rules = String(d.rules || '').slice(0, 60);
      if (d.started) { const late = !started; begin(); if (late && !last) V.toast('牌局進行中,下一個畫面就會接上', 2400); } else { started = false; renderRoom(); }
      saveGuest();
    }
  }
  function begin() { if (!started) { started = true; keepSeat(); } sit(); }

  // ---------- 抓位、發牌:跟房主演同一齣 --------------------------
  let scene = 0, picks = {}, asking = {}, noMore = false, playing = false, later = null, cut = null;
  function gotPick(d) { picks[d.person] = d; if (asking[d.person]) { asking[d.person](d); delete asking[d.person]; } }
  function giveUp() { noMore = true; Object.values(asking).forEach((done) => done(null)); asking = {}; }      // 漏收了誰抓哪張:不等了
  function openScene() {                             // 新的一段開始
    begin(); clearTimeout(cut); cut = null; later = null; playing = true; clearTimeout(watch); sentAt = 0; giveUp();
    V.setSent(false); V.hideResult(); V.clearSelection();
    return ++scene;
  }
  const closeScene = () => { playing = false; const v = later; later = null; clearTimeout(cut); cut = null; return v; };
  async function playSeats(d) {
    const id = openScene(); picks = {}; last = null; lastSig = '';
    await Opening.stop(); if (id !== scene) return;
    noMore = false;
    await Opening.seats({
      draw: d.draw, me: d.me, people: d.people, mode: d.mode, skippable: false,
      pick: (person, choose) => {
        const answer = picks[person] ? Promise.resolve(picks[person]) : noMore ? Promise.resolve(null) : new Promise((done) => { asking[person] = done; });
        if (person === d.me && !picks[person] && !noMore) {
          choose().then((index) => { if (id === scene && !picks[person]) Net.send('pick', { index }); });
          answer.then(() => Opening.wake());         // 時間到,房主已經幫我抓了
        }
        return answer;
      },
    });
    if (id !== scene) return;
    const v = closeScene(); if (v) show(v);
  }
  async function playDeal(d) {
    const id = openScene(); last = d.view; lastSig = ''; saveGuest();
    await Opening.stop(); if (id !== scene) return;
    await Opening.deal({ script: d.script, view: d.view, mode: d.mode, ask: false, skippable: false });
    if (id !== scene) return;
    show(closeScene() || d.view);
  }

  // ---------- 畫面、動作 ----------------------------------------
  function gotView(v) {
    begin(); stopKnock();
    if (!playing) { show(v); return; }
    later = v;                                       // 我的動畫比房主慢:趕快收尾
    if (!cut) cut = setTimeout(() => { cut = null; giveUp(); Opening.skip(); }, v.myActions || v.myClaims || v.swap ? 900 : 2500);
  }
  function show(v, quiet) {
    const sig = JSON.stringify(Object.assign({}, v, { timer: 0 })), same = sig === lastSig;
    if (same && sentAt && now() - sentAt < 1500) return;                      // 在我出手之前寄出的舊畫面
    clearTimeout(watch); sentAt = 0; last = v; lastSig = sig; V.setSent(false);
    if (same) return;
    if (v.phase !== 'over') V.hideResult();
    V.renderView(v, handlers); saveGuest();
    if (v.phase === 'over') V.endHand(v, { quiet });
  }
  const handlers = { onAct: (action) => act('act', { action }), onClaim: (action) => act('claim', { action }), onSwap: (tiles) => act('swap', { tiles }) };
  async function act(type, d) {
    const at = sentAt = now(); V.setSent(true);
    const ok = await Net.send(type, Object.assign({ step: last.step }, d));
    if (sentAt !== at) return;                       // 新畫面已經到了
    clearTimeout(watch); watch = setTimeout(knock, ok ? RETRY : 200);
  }

  // ============================================================
  //  大廳的按鈕、重新整理之後接回來
  // ============================================================
  const codeInput = $('#codeInput'), nameInput = $('#nameInput');
  const cleanCode = () => { const c = Net.normalizeRoomCode(codeInput.value).slice(0, 6); if (codeInput.value !== c) codeInput.value = c; return c; };
  codeInput.addEventListener('input', cleanCode);
  codeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#btnJoin').click(); } });
  if (V.prefs.nick) nameInput.value = V.prefs.nick;
  nameInput.addEventListener('change', () => V.setPref('nick', nick()));

  async function connect(btn, word, go) {            // 按鈕先鎖住,連不上就說明原因
    const label = btn.textContent; btn.disabled = true; btn.textContent = word; SOUND.unlock();
    try { await go(); hooks(); return true; } catch (e) {
      mode = null; Net.leave();
      if (await V.ask('連不上', e.message || String(e), [{ label: '先玩單機', value: 1, cls: 'go' }, { label: '關閉', value: 0 }])) $('#btnSolo').click();
      return false;
    } finally { btn.disabled = false; btn.textContent = label; }
  }
  $('#btnCreate').addEventListener('click', async (e) => {
    const ok = await connect(e.currentTarget, '開房中…', async () => {
      me = await Net.identity() || { pub: Session.token() };
      mode = 'host'; started = false; cfg = Object.assign({}, Solo.cfg); slots = [{ name: nick() || '房主', bust: 'g1' }, null, null, null];
      await Net.create(hostMsg);
    });
    if (ok) { renderRoom(); saveHost(); }
  });
  $('#btnJoin').addEventListener('click', async (e) => {
    const room = cleanCode();
    if (room.length !== 6) { V.toast('請輸入完整的 6 碼房號'); codeInput.focus(); return; }
    codeInput.blur();
    const ok = await connect(e.currentTarget, '連線中…', async () => {
      me = await Net.identity(oldSeat(room)) || { pub: Session.token() };
      mode = 'guest'; slot = null; started = false; status = 'wait'; roster = []; myName = nick() || '玩家';
      await Net.join(room, guestMsg);
    });
    if (ok) { renderRoom(); knock(); }
  });

  async function restore(s) {
    me = await Net.identity(s.me) || s.me; mode = s.role; started = !!s.started; cfg = s.cfg;
    if (mode === 'host') {
      slots = [0, 1, 2, 3].map((i) => (s.people[i] ? Object.assign({}, s.people[i], { seen: now(), auto: false }) : null));
      await Promise.all(slots.map((q) => q && q.remote && Net.pairWith(q.cid, q.key).catch(() => {})));
      Net.restore(s.room, 'host', hostMsg); hooks();
      if (started) { openTable(); table.restore(s); } else renderRoom();
    } else {
      myName = s.myName; slot = s.slot; status = 'wait';
      Net.restore(s.room, 'guest', guestMsg); hooks();
      if (!started) { renderRoom(); return; }
      sit(); if (s.last) { show(s.last, true); V.setSent(true); sentAt = 0; }                       // 先看上次的畫面,等房主回應才能動
    }
  }
  window.MJOnline = { get mode() { return mode; }, get table() { return table; }, get last() { return last; } };

  const saved = Session.load();
  if (saved && saved.kind === 'online' && saved.room) {
    // 複製出來的分頁:原來那一頁還在打,不要再開一次同樣的房間
    Session.alone().then((ok) => (ok ? restore(saved) : V.toast('這一桌在另一個分頁打,這裡可以另外開局', 2600))).catch(() => { forget(); Solo.toLobby(); });
  } else {                                           // 朋友傳來的連結:房號先填好
    const room = Net.normalizeRoomCode(new URLSearchParams(location.search).get('room'));
    if (room.length === 6) { $('#joinField').style.display = 'flex'; codeInput.value = room; V.toast('房號已經填好,按「加入」就能入座', 2600); }
    // 房主把網頁關掉了:三小時內回到大廳,可以把同一間房接起來
    const b = $('#btnBackRoom'); let old = null;
    const offer = (rec) => { old = rec; b.textContent = '回到房間 ' + rec.room; b.hidden = false; };
    b.addEventListener('click', async () => {
      SOUND.unlock(); b.disabled = true;
      try { await restore(old); } catch (e) {
        forget(); Session.clear(old);
        await V.ask('這間房讀不回來了', '請重新開一間房。', [{ label: '回到大廳', value: 1, cls: 'go' }]); Solo.toLobby();
      }
    });
    const first = Session.loadHost(offer); if (first) offer(first);
  }
})();
