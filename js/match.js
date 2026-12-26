/* ============================================================
   一場牌的帳(分數、莊家、連莊、圈風、戰績)+ 給某個座位看的畫面資料 + 電腦代打。
   單機和連線共用同一套,不碰畫面(node 可以直接測)。
   state = { scores[4], dealerIndex, streak, roundWind, dealerPasses, stats[4], firstHand, east(抓到東風的座位) }
   cfg   = { len:'round'|'game', stake:'底/台' }
   ============================================================ */
(function (root) {
  'use strict';
  const node = typeof require !== 'undefined' && typeof module !== 'undefined';
  const MJ = node ? require('./engine.js') : root.MJ;
  const MAX_STREAK = (node ? require('./game.js') : root.MJGame).MAX_STREAK;

  const target = (cfg) => (cfg.len === 'game' ? 16 : 4);          // 一將換 16 次莊、一圈換 4 次
  const stake = (cfg) => {
    const [base, per] = String(cfg.stake || '30/10').split('/').map(Number);
    return { base: base || 30, per: per || 10 };
  };
  // 換過幾次莊 → 現在是什麼風圈
  const windAt = (passes) => MJ.SEAT_WIND[Math.min(3, Math.floor(passes / 4))];

  function create(dealerIndex, east) {
    return {
      scores: [0, 0, 0, 0], dealerIndex: dealerIndex || 0, streak: 0, roundWind: 'z1', dealerPasses: 0,
      stats: [0, 1, 2, 3].map(() => ({ hu: 0, tsumo: 0, dealIn: 0 })), firstHand: true, east: (east || 0) & 3,
    };
  }
  const over = (state, cfg) => state.dealerPasses >= target(cfg);

  // 一局打完:算錢、決定下一局誰做莊。回傳 { delta, wasDealer, kept }
  function settle(state, result, cfg) {
    const wasDealer = state.dealerIndex, S = stake(cfg);
    let delta = [0, 0, 0, 0], kept = true;                        // 流局 = 莊家連莊(臭莊)
    if (result.type === 'win') {
      delta = MJ.payments(result, { dealerIndex: wasDealer, base: S.base, per: S.per }).delta;
      kept = result.winners.some((w) => w.player === wasDealer);
      result.winners.forEach((w) => { state.stats[w.player].hu++; if (result.selfDraw) state.stats[w.player].tsumo++; });
      if (!result.selfDraw && result.loser != null) state.stats[result.loser].dealIn++;
    }
    delta.forEach((d, p) => { state.scores[p] += d; });
    if (kept && state.streak < MAX_STREAK) state.streak++;
    else { kept = false; state.streak = 0; state.dealerIndex = (wasDealer + 1) & 3; state.dealerPasses++; }
    if (state.dealerPasses < target(cfg)) state.roundWind = windAt(state.dealerPasses);
    state.firstHand = false;
    return { delta, wasDealer, kept };
  }

  const ranking = (state, names) => nicknames(state.stats, state.scores, names).map((q, p) => ({ name: q.name, tag: q.tag, score: state.scores[p] })).sort((a, b) => b.score - a.score);
  function progress(state, cfg) {
    const WIND = { z1: '東', z2: '南', z3: '西', z4: '北' }, n = target(cfg);
    return (cfg.len === 'game' ? '一將' : '一圈') + ' · ' + WIND[state.roundWind] + '風圈 · 換過 ' + Math.min(state.dealerPasses, n) + '/' + n + ' 莊';
  }
  // 存檔讀回來:缺的欄位補上預設值(舊版存檔沒有 stats / firstHand)
  function restore(raw) {
    const s = create(0), r = raw || {};
    if (Array.isArray(r.scores) && r.scores.length === 4) s.scores = r.scores.map((n) => Number(n) || 0);
    s.dealerIndex = (r.dealerIndex | 0) & 3; s.streak = Math.max(0, r.streak | 0); s.dealerPasses = Math.max(0, r.dealerPasses | 0);
    s.roundWind = MJ.SEAT_WIND.includes(r.roundWind) ? r.roundWind : 'z1';
    const stats = r.stats || r.sessionStats;
    if (Array.isArray(stats) && stats.length === 4) s.stats = stats.map((x) => ({ hu: (x && x.hu) | 0, tsumo: (x && x.tsumo) | 0, dealIn: (x && x.dealIn) | 0 }));
    s.firstHand = !!r.firstHand; s.east = (r.east | 0) & 3;
    return s;
  }

  // ---------- 給座位 seat 看的畫面資料 --------------------------
  // 別家的手牌只給張數、暗槓不給牌面;people 照座位排:{ name, bust, away }
  // 牌河、花、吃碰槓都給副本:畫面靠「上一份」和「這一份」的差別演動畫,共用同一個陣列就看不出差別
  const maskMelds = (melds, hide) => melds.map((m) => (hide && m.type === 'kong' && m.subtype === 'an' ? { type: 'kong', subtype: 'an', hidden: true, tiles: [] } : Object.assign({}, m, { tiles: m.tiles.slice() })));
  function view(o) {
    const { G, M, cfg, seat, people } = o, s = G.snapshot(), me = G.players[seat], pc = G.pendingClaims, r = G.result;
    const isOver = G.phase === 'over', mine = G.phase === 'act' && G.turn === seat, end = isOver && over(M, cfg), names = people.map((p) => p.name);
    const asked = G.phase === 'claim' && pc && pc.options[seat];
    const winner = isOver && r.type === 'win' && r.selfDraw && !r.flowerWin ? G.players[r.winners[0].player] : null;
    return {
      mySeat: seat, phase: G.phase, turn: G.turn, dealerIndex: G.dealerIndex, east: M.east, roundWind: G.roundWind, streak: G.streak,
      wall: s.wall, wallLive: s.wallLive, wallOpen: s.wallOpen, wallFront: s.wallFront, wallBack: s.wallBack, dice: s.dice, house: G.house, lastDiscard: s.lastDiscard,
      players: G.players.map((p, i) => ({
        name: names[i], bust: people[i].bust, away: !!people[i].away, score: M.scores[i], handCount: p.hand.length,
        melds: maskMelds(p.melds, i !== seat && !isOver), flowers: p.flowers.slice(), discards: p.discards.slice(), declared: !!G.ready[i],
      })),
      myHand: me.hand.slice(), myDrawn: mine ? me._drawn : null,
      myActions: mine ? G.actActions(seat) : null,
      myClaims: asked && !pc.declared[seat] ? pc.options[seat] : null, claimSubmitted: !!(asked && pc.declared[seat]),
      claimTile: G.phase === 'claim' && pc ? pc.tile : null,
      readyPending: !!G.readyPending[seat], locked: G.ready[seat], furiten: G.furiten[seat],
      readyTiles: mine && !G.ready[seat] ? G.tenpaiKeepingDiscards(seat) : [], readyAs: mine && !G.ready[seat] ? G.readyTier(seat, 1) : null,
      waitsNow: isOver || G.phase === 'swap' ? [] : G.waitsOf(seat),
      noSelfWin: mine && G.noSelfWin && MJ.canWin(me.hand, me.melds.length, G.house.ligu),      // 湊成了,但是明槓補進來的牌不能自摸
      swap: G.phase === 'swap' ? { round: G.swapRound, done: G.swapReady(seat) } : null,
      result: isOver ? r : null, winDrawn: winner ? winner._drawn : null,
      review: isOver ? G.players.map((p, i) => ({ name: names[i], hand: p.hand.slice(), melds: p.melds, flowers: p.flowers })) : null,
      delta: o.last ? o.last.delta : null, wasDealer: o.last ? o.last.wasDealer : null,
      nicks: isOver ? nicknames(M.stats, M.scores, names) : null,
      roundOver: end, ranking: end ? ranking(M, names) : null, progress: progress(M, cfg),
    };
  }
  // 牌風綽號(依累積戰績)
  function nicknames(stats, scores, names) {
    const most = (key) => { let bi = -1, bv = 0; stats.forEach((s, i) => { if (s[key] > bv) { bv = s[key]; bi = i; } }); return bi; };
    const gunner = most('dealIn'), machine = most('tsumo');
    let hi = 0, lo = 0; scores.forEach((s, i) => { if (s > scores[hi]) hi = i; if (s < scores[lo]) lo = i; });
    return names.map((name, i) => ({
      name, tag: i === gunner ? '放槍大戶' : i === machine ? '自摸機器' : i === hi && scores[hi] > 0 ? '好野人' : i === lo && scores[lo] < 0 ? '苦命人' : '穩健派',
    }));
  }

  // ---------- 電腦代打:AI 萬一出錯就打一張合法的牌,牌局不能停住 ------
  const ai = () => root.MJAI;
  // declare:要不要幫他按「聽」。替真人代打時不按,他回來才能自己換牌
  function botAct(G, seat, declare) {
    for (let i = 0; i < 3 && G.phase === 'act' && G.turn === seat; i++) {
      let a;
      try { a = ai().act(G, seat, { declare: !!declare }); G.applyAct(seat, a); } catch (e) {
        const list = G.actActions(seat), drawn = G.players[seat]._drawn;
        a = list.find((x) => x.type === 'discard' && x.tile === drawn) || list.find((x) => x.type === 'discard') || list[0];
        G.applyAct(seat, a);
      }
      if (a.type !== 'ready') return;                             // 宣告聽牌之後,同一回合還要打一張
    }
  }
  function botClaim(G, seat) {
    const pc = G.pendingClaims; if (G.phase !== 'claim' || !pc.options[seat] || pc.declared[seat]) return;
    try { G.declareClaim(seat, ai().claim(G, seat)); } catch (e) { if (G.pendingClaims === pc && !pc.declared[seat]) G.declareClaim(seat, { type: 'pass' }); }
  }
  function botSwap(G, seat) {                                     // 挑三張最沒用的傳出去
    if (G.phase !== 'swap' || G.swapReady(seat)) return;
    const hand = G.players[seat].hand;
    let pick; try { pick = ai().pickSwap(hand, G.house); } catch (e) { pick = hand.slice(0, 3); }
    G.selectSwap(seat, pick);
  }

  const API = { create, restore, settle, over, target, stake, windAt, ranking, progress, view, maskMelds, nicknames, botAct, botClaim, botSwap };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.MJMatch = API;
})(typeof window !== 'undefined' ? window : globalThis);
