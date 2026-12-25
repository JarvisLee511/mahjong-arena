/* ============================================================
   開桌的人:牌局的主控。單機 = 只有自己和三位電腦;連線 = 房主這台裝置。
   管整個流程:抓位 → 起莊 → 開局動畫 → 輪流打牌、問吃碰槓胡 → 結算 → 下一局。
   people[i] = { name, bust, ai 電腦, remote 在別台裝置, away 斷線, auto 託管 }(第 0 個是這台裝置的人)
   link      = { to(第幾個人, 種類, 資料), all(種類, 資料) };單機沒有 link
   有別的真人在場才計時,時間到由電腦代打;單機可以慢慢想。開局動畫的長短照這台裝置的設定,大家才會同步。
   ============================================================ */
(function () {
  'use strict';
  const GM = window.MJGame, Match = window.MJMatch, V = window.MJView, T = window.MJTable;
  const Opening = window.MJOpening, Effects = window.MJEffects;
  const LIMIT = { act: 25000, claim: 10000, swap: 30000, pick: 12000 };
  const NUDGE = 2500;                                // 等人的時候,隔這麼久把畫面重送一次(手機可能漏收)
  const now = () => performance.now();

  function create(o) {
    const people = o.people, cfg = o.cfg, link = o.link || null;
    let order = [0, 1, 2, 3];                        // 座位 → 第幾個人(抓位之後會換)
    let M = null, G = null, last = null;             // 一場的帳、這一局、這一局的輸贏
    let run = 0, step = 0, ready = false, closed = false;    // run 換了,舊的計時器就作廢
    let timer = null, hurry = null, waitKey = '', deadline = 0, extra = 0, remotePick = null, early = {}, held = false;

    const who = (seat) => people[order[seat]], seated = () => order.map((i) => people[i]);
    const isBot = (seat) => { const q = who(seat); return !!(q.ai || q.away || q.auto); };
    const botAct = (seat) => { const q = who(seat); Match.botAct(G, seat, q.ai && !q.remote); };        // 真的電腦才會按「聽」;替人代打不按
    const timed = () => people.some((q) => q.remote && !q.ai);
    const fast = () => !timed() && !!people[0].auto;
    const later = (fn, ms) => { const id = run; setTimeout(() => { if (id === run && !closed && !held) fn(); }, ms); };
    // 電腦想牌的時間:有快有慢,平均約 1.25 秒(留給報牌語音講完)
    const pace = () => (fast() ? 170 : 950 + Math.random() * 600);
    let playing = 0;                                 // 桌上這一步要演多久
    const after = (ms) => (fast() ? ms : Math.max(ms, playing + 300));       // 連摸兩張花演得比較久:演完才出牌
    const send = (i, type, data) => { if (link && people[i].remote && !people[i].ai) link.to(i, type, data); };
    const emit = (e) => { if (!e) return; Effects.play(e, order.indexOf(0)); if (link) link.all('flash', e); };

    // ---------- 畫面 --------------------------------------------
    const waiting = (seat) => (G.phase === 'act' ? G.turn === seat : G.phase === 'claim' ? !!(G.pendingClaims.options[seat] && !G.pendingClaims.declared[seat]) : G.phase === 'swap' && !G.swapReady(seat));
    function viewOf(seat) {
      const v = Match.view({ G, M, cfg, seat, people: seated(), last });
      v.step = step; v.auto = !!who(seat).auto;
      if (!ready) { v.myActions = null; v.myClaims = null; v.readyTiles = []; v.hold = timed(); } else if (timed() && !isBot(seat) && waiting(seat)) { v.timer = Math.max(1, deadline - now()); v.timerKey = waitKey + '/' + extra; }
      return v;
    }
    const drawMine = (opts) => V.renderView(viewOf(order.indexOf(0)), handlers, opts);
    const resync = (i) => { if (i && G) send(i, G.phase === 'over' ? 'result' : 'view', viewOf(order.indexOf(i))); else if (!i && G) drawMine(); };
    function push() { playing = drawMine() || 0; for (let i = 1; i < 4; i++) resync(i); save(); }
    const save = () => { if (o.save && !closed) o.save(state()); };
    const state = () => ({ people: people.map((q) => Object.assign({}, q)), order, match: M, last, step, game: G && G.exportState() });

    // ---------- 收動作 ------------------------------------------
    const handlers = {
      onAct: (action) => intent(0, 'act', { action }), onClaim: (action) => intent(0, 'claim', { action }), onSwap: (tiles) => intent(0, 'swap', { tiles }),
    };
    // 舊畫面送來的、不合規則的都不收,把最新的畫面再送一次
    function intent(i, kind, d) {
      const seat = order.indexOf(i);
      if (closed || !G) return;
      if (!ready || held || !d || G.phase !== kind || (d.step != null && d.step !== step)) { resync(i); return; }
      const phase = G.phase, round = G.swapRound, claims = G.pendingClaims;
      try {
        if (kind === 'act') { if (G.turn !== seat) throw new Error('not your turn'); G.applyAct(seat, d.action); } else if (kind === 'claim') { if (!G.declareClaim(seat, d.action)) throw new Error('not asked'); } else { if (G.swapReady(seat)) throw new Error('already sent'); G.selectSwap(seat, d.tiles); }
      } catch (e) { resync(i); return; }
      if (kind === 'act' || G.phase !== phase || G.swapRound !== round || G.pendingClaims !== claims) step++;
      advance();
    }

    // ---------- 輪流打牌 ----------------------------------------
    function advance() {
      clearTimeout(timer); clearTimeout(hurry);
      if (closed || held || !G) return;
      if (G.phase === 'over') { finish(false); return; }
      const seats = [0, 1, 2, 3], mark = () => G.phase + ':' + step + ':' + (G.swapRound || 0), before = mark();
      if (G.phase === 'swap') seats.filter(isBot).forEach((s) => Match.botSwap(G, s));
      const asked = G.phase === 'claim' ? Object.keys(G.pendingClaims.options).map(Number) : [];
      const humans = asked.filter((s) => !isBot(s));
      if (humans.length) asked.filter(isBot).forEach((s) => Match.botClaim(G, s));
      if (mark() !== before) { step++; advance(); return; }                    // 電腦都決定完,已經進到下一步
      if (waitKey !== before) { waitKey = before; deadline = now() + LIMIT[G.phase]; }
      push();
      if (G.phase === 'claim') {
        if (humans.length) { waitFor(() => { seats.forEach((s) => { if (G.phase === 'claim') Match.botClaim(G, s); }); }); return; }
        later(() => { asked.forEach((s) => Match.botClaim(G, s)); step++; advance(); }, fast() ? 120 : 620);     // 只有電腦要:先讓大家看清楚打了什麼
        return;
      }
      if (G.phase === 'swap') { waitFor(() => { const r = G.swapRound; seats.forEach((s) => { if (G.phase === 'swap' && G.swapRound === r) Match.botSwap(G, s); }); }); return; }
      const seat = G.turn, at = step, play = () => { if (step !== at) return; botAct(seat); step++; advance(); };
      if (isBot(seat)) { later(play, after(pace())); return; }
      // 聽牌之後手牌鎖住:摸到不是要的牌就自動打掉
      if (G.ready[seat] && !G.actActions(seat).some((a) => a.type === 'tsumo')) { later(play, after(1000)); return; }
      waitFor(() => botAct(seat));
      if (!timed()) armHurry();
    }
    // 等真人決定。每隔一陣子重送畫面,時間到由電腦代打
    function waitFor(instead) {
      if (!timed()) return;
      const id = run, at = step, phase = G.phase;
      const next = () => { const ms = Math.max(40, Math.min(NUDGE, deadline - now())), due = now() + ms; timer = setTimeout(() => tick(due), ms); };
      const tick = (due) => {
        if (id !== run || closed || held || step !== at || G.phase !== phase) return;
        const slept = now() - due; if (slept > 3000) { deadline += slept; extra++; }      // 手機睡著的時間不算
        if (now() >= deadline) { instead(); step++; advance(); return; }
        [0, 1, 2, 3].forEach((s) => { if (order[s] && waiting(s)) resync(order[s]); });
        next();
      };
      next();
    }
    function armHurry() {                            // 單機:太久沒出牌,電腦會催你
      const id = run;
      hurry = setTimeout(() => {
        if (id !== run || closed || G.phase !== 'act' || who(G.turn).ai) return;
        const seat = 1 + Math.floor(Math.random() * 3), text = window.MJChars.line(who(seat).name, 'hurry');
        emit({ fx: ['tick'], moods: [[seat, 'think', 2600]], bubbles: text ? [[seat, text]] : [] }); armHurry();
      }, 14000);
    }

    // ---------- 一局結束 ----------------------------------------
    function finish(quiet) {
      const fresh = !G._finishHandled;
      if (fresh) { G._finishHandled = true; last = Match.settle(M, G.result, cfg); step++; V.clearSelection(); }
      push();
      if (fresh) emit(Effects.fromResult(G.result, seated()));
      V.endHand(viewOf(order.indexOf(0)), { quiet: quiet || !fresh, fast: fast(), onAgain: () => { if (!closed) (Match.over(M, cfg) ? newMatch() : startHand()); } });
    }

    // ---------- 開局 --------------------------------------------
    async function newMatch() {                      // 抓位 → 東位擲骰起莊
      const id = ++run; clearTimeout(timer); clearTimeout(hurry); ready = false; G = null; last = null; early = {}; save();
      const draw = GM.newSeatDraw(), show = { at: draw.at, thrower: draw.thrower, dice: draw.dice, east: draw.east, order: draw.order };
      const faces = people.map((q) => ({ name: q.name, bust: q.bust }));
      const mode = V.openingMode();
      for (let i = 1; i < 4; i++) send(i, 'seats', { draw: show, people: faces, me: i, mode });
      await Opening.stop();
      await Opening.seats({
        draw: show, me: 0, people: faces, mode, skippable: !timed(),
        pick: async (i, choose) => {
          const free = [0, 1, 2, 3].filter((k) => !Object.values(draw.picks).includes(k)), any = () => free[Math.floor(Math.random() * free.length)];
          let index = any();
          if (i === 0 && !people[0].auto) index = await choose();
          else if (people[i].remote && !people[i].ai && !people[i].away) index = await waitPick(i);
          if (!GM.pickSeatTile(draw, i, index)) { index = any(); GM.pickSeatTile(draw, i, index); }
          const r = { index, tile: draw.tiles[index] };
          if (link) link.all('pick', Object.assign({ person: i }, r));
          return r;
        },
      });
      if (id !== run || closed) return;
      const s = GM.seatsFromDraw(draw), dice = GM.rollDice();
      order = s.personAt; M = Match.create(GM.countSeat(s.eastSeat, GM.diceSum(dice)), s.eastSeat);
      startHand({ dice, thrower: s.eastSeat });
    }
    const waitPick = (i) => new Promise((resolve) => {
      if (early[i] != null) { resolve(early[i]); return; }
      const id = setTimeout(() => done(null), LIMIT.pick), done = (index) => { clearTimeout(id); remotePick = null; resolve(index); };
      remotePick = { i, done };
    });
    async function startHand(first) {
      const id = ++run; clearTimeout(timer); clearTimeout(hurry); last = null; ready = false; step++;
      V.hideResult(); V.clearSelection();
      G = new GM.Game({
        dealerIndex: M.dealerIndex, roundWind: M.roundWind, streak: M.streak, aiLevel: cfg.lvl, swapMode: cfg.rule === 'swap', allowMultiHu: true, house: cfg.house,
        dice: first ? first.dice : undefined, firstHand: !!first,
      });
      const thrower = first ? first.thrower : M.dealerIndex, mine = order.indexOf(0), mode = V.openingMode();
      for (let i = 1; i < 4; i++) { const seat = order.indexOf(i); send(i, 'deal', { script: Opening.scriptOf(G, seat, thrower), view: viewOf(seat), mode }); }
      save();                                        // 動畫演到一半重新整理,也能從發完牌接著打
      await Opening.stop();
      await Opening.deal({ script: Opening.scriptOf(G, mine, thrower), view: viewOf(mine), mode, ask: !timed() && !people[0].auto, skippable: !timed() });
      if (id !== run || closed) return;
      G.onEvent = (type, p) => emit(Effects.fromEvent(type, p, seated(), G.house));
      ready = true; T.speed = fast() ? 5 : 1;
      if (G.phase === 'over') G.onEvent('win', G.result);    // 發牌時就花胡
      advance();
    }

    // ---------- 給外面用 ----------------------------------------
    return {
      newMatch, intent, resync,
      picked(i, index) { if (remotePick && remotePick.i === i) remotePick.done(index); else if (index != null) early[i] = index; },      // 朋友的畫面比我快:先記著,輪到他再用
      // 有人斷線、回來、離開、開關託管:重新決定現在等誰
      refresh() { if (!G || !ready || closed || held) return; if (G.phase === 'over') { push(); return; } run++; advance(); },
      // 房主自己斷線:牌局先停住,連回來再繼續(時間重新算)
      hold(on) { if (held === !!on) return; held = !!on; clearTimeout(timer); clearTimeout(hurry); if (!held) { waitKey = ''; extra++; this.refresh(); } },
      setAuto(i, on) { people[i].auto = !!on; if (!Opening.busy) T.speed = fast() ? 5 : 1; this.refresh(); },
      restore(s) {
        order = Array.isArray(s.order) ? s.order : [0, 1, 2, 3]; step = (s.step | 0) + 1; last = s.last || null;
        if (!s.match || !s.game) { newMatch(); return; }
        M = Match.restore(s.match); G = GM.Game.fromState(s.game, { onEvent: (type, p) => emit(Effects.fromEvent(type, p, seated(), G.house)) });
        ready = true; run++;
        if (G.phase === 'over') finish(true); else advance();
      },
      close() { closed = true; run++; clearTimeout(timer); clearTimeout(hurry); Opening.skip(); },
      state, seatOf: (i) => order.indexOf(i),
      get game() { return G; }, get match() { return M; }, get ready() { return ready; }, get step() { return step; }, get done() { return !!(G && G.phase === 'over' && Match.over(M, cfg)); },
    };
  }

  window.MJHost = { create, LIMIT, NUDGE };
})();
