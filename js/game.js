/* ============================================================
   Mahjong Arena — game state machine (Taiwanese 16-tile)
   Drives turn flow so BOTH the AI stress-test and the UI can
   poll legal actions and apply them. Deterministic given a seed.

   Turn model:
     phase 'act'   : current player has drawn; must choose an action
                     (discard / tsumo / ankong / addkong)
     phase 'claim' : someone discarded; other players may claim
                     (hu / pung / kong / chow) — resolved by priority
     phase 'over'  : hand finished (win or draw 流局)

   Sit order is counter-clockwise: seat 0→1→2→3→0 (下家 = +1).

   牌山(跟實體牌桌一樣):四家面前各 18 墩、每墩上下兩張,共 72 墩圍成一圈。
     ring index 從座位 0 的「右手邊第一墩」起,順時針編號:
       座位 0 → 0–17,座位 3 → 18–35,座位 2 → 36–53,座位 1 → 54–71
     莊家擲三顆骰子:從自己開始逆時針數到第 N 家,再從那一家的右手邊
     順時針數 N 墩,下一墩就是開門處(wallOpen)。摸牌順時針往前拿,
     補花/補槓從牌尾(開門處的另一邊)拿。
     this.wall 依「拿牌順序」排:wall[0..1] = 開門那一墩的上、下兩張,依此類推。
   ============================================================ */

(function (root) {
  'use strict';
  const MJ = (typeof require !== 'undefined') ? require('./engine.js') : root.MJ;

  const NEXT = (i) => (i + 1) & 3;
  const SIDE = 18;                 // 每家 18 墩
  const RING = 72;                 // 四家共 72 墩
  const MAX_STREAK = 10;           // 連莊上限:連十之後莊家再胡也要下莊

  // ---- 骰子與開門 ------------------------------------------
  function rollDice(rng) {
    const r = rng || Math.random;
    return [0, 1, 2].map(() => 1 + Math.min(5, Math.floor(r() * 6)));
  }
  const diceSum = (dice) => dice.reduce((a, b) => a + b, 0);
  // 從 seat 自己當 1,逆時針數到 n 的那一家
  const countSeat = (seat, n) => (seat + n - 1) & 3;
  const ringStart = (seat) => ((4 - seat) & 3) * SIDE;
  // firstHand=起莊那一把:同一次擲骰決定莊家,也直接開莊家自己面前的牌
  function openingOf(dealer, dice, firstHand) {
    const sum = diceSum(dice);
    const owner = firstHand ? dealer : countSeat(dealer, sum);
    return { sum, owner, open: (ringStart(owner) + sum) % RING };
  }

  // ---- 抓位 ------------------------------------------------
  // people:0..3 四個人(0 = 自己 / 房主)。四人先亂坐,隨機一人擲三顆骰子,
  // 從他開始逆時針數,數到的位子是東風位,坐在那裡的人先抽,之後逆時針輪流抽。
  function newSeatDraw(rng) {
    const r = rng || Math.random;
    const others = MJ.shuffle([1, 2, 3], r);
    const at = [0].concat(others);               // at[實體位置] = 人
    const thrower = Math.min(3, Math.floor(r() * 4));   // 實體位置
    const dice = rollDice(r);
    const east = countSeat(thrower, diceSum(dice));     // 實體位置:東風位
    return {
      at, thrower, dice, east,
      order: [0, 1, 2, 3].map((k) => at[(east + k) & 3]),
      tiles: MJ.shuffle(['z1', 'z2', 'z3', 'z4'], r),   // 桌上蓋著的四張
      picks: {},                                        // 人 → 第幾張
    };
  }
  const seatDrawNext = (d) => d.order.find((person) => d.picks[person] == null);
  function pickSeatTile(d, person, index) {
    if (seatDrawNext(d) !== person || !Number.isInteger(index) || index < 0 || index > 3) return false;
    if (Object.keys(d.picks).some((k) => d.picks[k] === index)) return false;
    d.picks[person] = index;
    return true;
  }
  // 抽完 → 每個人的新座位。人 0 永遠是座位 0,其他人照抽到的風逆時針坐。
  function seatsFromDraw(d) {
    const wind = [0, 1, 2, 3].map((person) => +d.tiles[d.picks[person]][1] - 1);
    const seatOf = wind.map((w) => (w - wind[0] + 4) & 3);
    const personAt = [0, 1, 2, 3].map((seat) => seatOf.indexOf(seat));
    return { wind, seatOf, personAt, eastSeat: seatOf[wind.indexOf(0)] };
  }

  function sortHand(h) {
    const order = (t) => ({ m: 0, p: 1, s: 2, z: 3, f: 4 }[t[0]]) * 10 + (+t[1]);
    return h.sort((a, b) => order(a) - order(b));
  }

  class Game {
    constructor(opts = {}) {
      this.rng = opts.rng || Math.random;
      this.dealerIndex = opts.dealerIndex ?? 0;
      this.roundWind = opts.roundWind || 'z1';
      this.streak = opts.streak || 0;        // 連莊數
      this.allowMultiHu = opts.allowMultiHu ?? true; // 一炮多響
      this.swapMode = opts.swapMode || false;        // 換三張(美麻)
      this.house = MJ.houseOf(opts.house);           // 加玩的規則:豹子、骰規、哩咕哩咕、咪幾
      this.deadWall = opts.deadWall ?? 16;           // 牌尾留 16 張不摸;每開一槓再多留一張
      this.dice = Array.isArray(opts.dice) && opts.dice.length === 3 ? opts.dice.slice() : rollDice(this.rng);
      this.firstHand = !!opts.firstHand;             // 起莊那一把(開莊家自己面前的牌)
      this.onEvent = opts.onEvent || null;
      this._aiLevel = opts.aiLevel || 'normal';
      this.reset();
    }

    _emit(type, payload) { if (this.onEvent) this.onEvent(type, payload); }

    reset() {
      const opening = openingOf(this.dealerIndex, this.dice, this.firstHand);
      this.wallOwner = opening.owner;                // 在誰面前開門
      this.wallOpen = opening.open;                  // 開門處 = 第一墩要拿的牌
      this.wall = MJ.shuffle(MJ.buildWall(), this.rng);
      this.front = 0;
      this.back = this.wall.length - 1;
      this.kongCount = 0;                            // 本局開過幾槓(流局要多留幾張)
      this.claimed = false;                          // 有沒有人吃/碰/明槓過(天聽、地聽用)
      this.dealLog = [];                             // 發牌過程,給畫面重演用
      this.players = [0, 1, 2, 3].map((i) => ({
        seat: i, hand: [], melds: [], flowers: [], discards: [],
      }));
      this.turn = this.dealerIndex;
      this.phase = 'act';
      this.lastDiscard = null;      // { tile, from }
      this.pendingClaims = null;
      this.pendingAddKong = null;
      this.mustDiscardAfterClaim = false;
      this.result = null;
      this.log = [];
      this.firstGoAround = true;    // for 天/地/人胡
      this.kongPending = false;     // next draw is a replacement (槓上開花)
      this.noSelfWin = false;       // 明槓補進來的牌不能自摸,打出一張(或再開暗槓、加槓)才解
      this.furiten = [false, false, false, false];   // 過水:放棄可胡後不能胡別人打的,打出一張不是在聽的牌才解
      this.ready = [null, null, null, null];          // 已宣告聽牌(鎖手):'tian'|'di'|'ready'
      this.readyPending = [false, false, false, false]; // 剛按「聽」、還沒打出宣告牌
      this._deal();
    }

    // draw from front (normal) or back (replacement)。
    // 留牌:牌尾 16 張 + 每槓一張不能摸 → null=流局
    _draw(fromBack) {
      if (this.wallCount() <= this.reserve()) return null; // 流局
      return fromBack ? this.wall[this.back--] : this.wall[this.front++];
    }
    reserve() { return this.deadWall + this.kongCount; }
    wallCount() { return Math.max(0, this.back - this.front + 1); }
    liveWallCount() { return Math.max(0, this.wallCount() - this.reserve()); }
    canKong() { return this.liveWallCount() > 1; }     // 補一張、牌尾再多留一張:剩最後一張能摸的牌就不能槓

    // 抓牌:莊家先,逆時針輪,每次兩墩(4 張),四輪 = 每家 16 張;
    // 莊家再摸一張「門牌」;接著從莊家開始輪流補花,補進來又是花的,等下一輪再補。
    _deal() {
      const order = [0, 1, 2, 3].map((k) => (this.dealerIndex + k) & 3);
      for (let round = 0; round < 4; round++) {
        for (const p of order) {
          const block = [];
          for (let k = 0; k < 4; k++) block.push(this._draw(false));
          this.players[p].hand.push(...block);
          this.dealLog.push({ t: 'block', p, tiles: block });
        }
      }
      if (this.swapMode) {
        // 換三張:先補花,讓四家各挑 3 張互傳(兩輪、都傳下家),莊家才摸門牌開打
        if (this._dealFlowers(order)) return;
        this.players.forEach((pl) => sortHand(pl.hand));
        this.phase = 'swap'; this.swapRound = 1; this.swapSel = {};
        return;
      }
      const dealer = this.players[this.dealerIndex];
      const door = this._draw(false);
      dealer.hand.push(door);
      dealer._drawn = door;
      this.dealLog.push({ t: 'door', p: this.dealerIndex, tiles: [door] });
      if (this._dealFlowers(order)) return;
      this.players.forEach((pl) => sortHand(pl.hand));
      this.phase = 'act';
    }

    // 開局輪流補花。回傳 true = 有人直接花胡(八仙過海 / 七搶一),這局結束
    _dealFlowers(order) {
      for (let again = true; again;) {
        again = false;
        for (const p of order) {
          const pl = this.players[p];
          const flowers = pl.hand.filter(MJ.isFlower);
          if (!flowers.length) continue;
          again = true;
          pl.hand = pl.hand.filter((t) => !MJ.isFlower(t));
          const step = { t: 'flower', p, flowers: [], tiles: [] };
          this.dealLog.push(step);
          for (const f of flowers) {
            pl.flowers.push(f);
            step.flowers.push(f);
            if (this._checkFlowerWin(p)) return true;
          }
          for (let k = 0; k < flowers.length; k++) {
            const t = this._draw(true);
            pl.hand.push(t);
            step.tiles.push(t);
            if (p === this.dealerIndex && !this.swapMode) pl._drawn = t;
          }
        }
      }
      return false;
    }

    // p 剛亮出一張花:自己集滿 8 張=八仙過海;別家已有 7 張=七搶一(p 放銃)
    _checkFlowerWin(p) {
      if (this.players[p].flowers.length === 8) { this._flowerWin(p, 'baxian', null); return true; }
      const robber = this.players.findIndex((q, i) => i !== p && q.flowers.length === 7);
      if (robber >= 0) { this._flowerWin(robber, 'qiqiang', p); return true; }
      return false;
    }

    // ---- 換三張 (swap phase) ---------------------------------
    // seat commits exactly 3 tiles to pass to 下家; when all 4 in, resolve.
    selectSwap(seat, tiles) {
      if (this.phase !== 'swap' || this.swapSel[seat]) return;
      if (!Array.isArray(tiles) || tiles.length !== 3) return;
      const check = this.players[seat].hand.slice();
      for (const t of tiles) { const i = check.indexOf(t); if (i < 0) return; check.splice(i, 1); }
      this.swapSel[seat] = tiles.slice();
      if ([0, 1, 2, 3].every((s) => this.swapSel[s])) this._executeSwap();
    }
    swapReady(seat) { return !!this.swapSel[seat]; }

    _executeSwap() {
      const passing = {};
      for (let s = 0; s < 4; s++) {
        passing[s] = this.swapSel[s];
        for (const t of passing[s]) this.players[s].hand.splice(this.players[s].hand.indexOf(t), 1);
      }
      for (let s = 0; s < 4; s++) { const dest = (s + 1) & 3; passing[s].forEach((t) => this.players[dest].hand.push(t)); }
      for (let s = 0; s < 4; s++) sortHand(this.players[s].hand);
      this.swapSel = {};
      this._emit('swap', { round: this.swapRound });
      if (this.swapRound < 2) this.swapRound++;
      else this._drawForTurn(false);   // 兩輪換完 → 莊家起手摸牌,phase 'act'
    }

    // current player draws (front unless replacement), auto-replacing flowers
    _drawForTurn(fromBack) {
      const pl = this.players[this.turn];
      const t = this._draw(fromBack);
      if (t == null) { this._drawGame(); return; }
      if (MJ.isFlower(t)) {
        pl.flowers.push(t);
        this._emit('flower', { player: this.turn, tile: t });
        if (this._checkFlowerWin(this.turn)) return;
        this.kongPending = true;   // 補花也是從牌尾補:補進來就胡,官方一樣算槓上開花
        this._drawForTurn(true);
        return;
      }
      pl.hand.push(t);
      pl._drawn = t;
      this.mustDiscardAfterClaim = false;
      sortHand(pl.hand);
      this.phase = 'act';
      this._emit('draw', { player: this.turn, fromBack: !!fromBack });
    }

    // 開槓:牌尾先多留一張,再從牌尾補一張(canKong 保證還有得補)
    _drawAfterKong() {
      this.kongCount++;
      this.kongPending = true;
      this._drawForTurn(true);
    }

    // ---- concealed-part helpers for a player -----------------
    _concealed(p) { return this.players[p].hand; }
    _exposedCount(p) { return this.players[p].melds.length; }
    _wins(pl, tile) { return MJ.canWin(tile ? pl.hand.concat([tile]) : pl.hand, pl.melds.length, this.house.ligu); }
    _waits(hand, pl) { return MJ.winningTiles(hand, pl.melds, this.house.ligu); }

    // 打掉哪些手牌之後「仍然聽牌」— 供「聽」宣告與聽牌提示使用
    tenpaiKeepingDiscards(p) {
      const pl = this.players[p];
      const out = [];
      for (const t of new Set(pl.hand)) {
        const rest = pl.hand.slice(); rest.splice(rest.indexOf(t), 1);
        if (this._waits(rest, pl).length) out.push(t);
      }
      return out;
    }
    // 聽牌台種。more = 宣告牌還沒打出去就先問(1),已經在牌河裡(0)
    // 官方:天聽=莊家打出第一張就聽;地聽=海底打進八張以內、四家都沒吃碰時聽
    readyTier(p, more = 0) {
      if (this.claimed) return 'ready';
      if (p === this.dealerIndex && this.players[p].discards.length + more === 1) return 'tian';
      const thrown = this.players.reduce((n, pl) => n + pl.discards.length, more);
      return thrown <= 8 ? 'di' : 'ready';
    }

    // 目前手牌(不含剛摸的那張)在等哪些牌
    waitsOf(p) {
      const pl = this.players[p];
      const need = 16 - pl.melds.length * 3;
      const hand = pl.hand.slice();
      if (hand.length === need + 1 && pl._drawn != null) hand.splice(hand.lastIndexOf(pl._drawn), 1);
      return hand.length === need ? this._waits(hand, pl) : [];
    }

    // ---------- actions available in phase 'act' --------------
    actActions(p = this.turn) {
      if (this.phase !== 'act' || p !== this.turn) return [];
      const pl = this.players[p];
      const acts = [];
      const canWin = !this.noSelfWin && this._wins(pl);
      // 已宣告聽牌 → 鎖手:只能自摸或打出「摸到的那張」,不能換牌
      if (this.ready[p]) {
        if (canWin) acts.push({ type: 'tsumo' });
        if (pl._drawn != null) acts.push({ type: 'discard', tile: pl._drawn });
        return acts;
      }
      // 剛按「聽」尚未打出 → 只能自摸或打出「打完仍聽牌」的牌
      if (this.readyPending[p]) {
        if (canWin) acts.push({ type: 'tsumo' });
        this.tenpaiKeepingDiscards(p).forEach((t) => acts.push({ type: 'discard', tile: t }));
        return acts;
      }
      // 一般回合:任意打牌
      for (const t of new Set(pl.hand)) acts.push({ type: 'discard', tile: t });
      if (this.mustDiscardAfterClaim) return acts;
      if (canWin) acts.push({ type: 'tsumo' });
      if (this.canKong()) {
        const cnt = {};
        for (const t of pl.hand) cnt[t] = (cnt[t] || 0) + 1;
        for (const t in cnt) if (cnt[t] === 4) acts.push({ type: 'ankong', tile: t });
        for (const m of pl.melds) {
          if (m.type === 'pung' && pl.hand.includes(m.tiles[0])) acts.push({ type: 'addkong', tile: m.tiles[0] });
        }
      }
      // 可宣告聽牌(有某張打出後仍聽牌,且尚未聽)
      if (this.tenpaiKeepingDiscards(p).length) acts.push({ type: 'ready' });
      return acts;
    }

    applyAct(p, action) {
      if (this.phase !== 'act' || p !== this.turn) throw new Error('not your turn');
      if (!action || typeof action.type !== 'string') throw new Error('invalid action');
      // 「聽」連同要打的牌一起送:先宣告,再打出那張(打完要真的有聽才算數)
      if (action.type === 'discard' && action.ready && !this.ready[p] && !this.readyPending[p]) {
        if (!this.actActions(p).some((a) => a.type === 'ready') || !this.tenpaiKeepingDiscards(p).includes(action.tile)) throw new Error('illegal action');
        this.readyPending[p] = true;
      }
      const allowed = this.actActions(p).find((candidate) => (
        candidate.type === action.type &&
        (candidate.tile == null || candidate.tile === action.tile)
      ));
      if (!allowed) throw new Error('illegal action');
      action = allowed;
      const pl = this.players[p];
      if (action.type === 'discard') {
        const idx = pl.hand.indexOf(action.tile);
        if (idx < 0) throw new Error('no such tile');
        const passedTsumo = !this.mustDiscardAfterClaim && !this.noSelfWin && this._wins(pl);
        pl.hand.splice(idx, 1);
        pl._drawn = null;
        // 過水(官方):放棄可以胡的機會後不能胡別人打的牌,直到打出一張「不是自己在聽的牌」
        if (passedTsumo) this._passWin(p);
        if (this.furiten[p] && !this._waits(pl.hand, pl).includes(action.tile)) this.furiten[p] = false;
        this.mustDiscardAfterClaim = false;
        this.lastDiscard = { tile: action.tile, from: p };
        pl.discards.push(action.tile);
        this.kongPending = false; this.noSelfWin = false;
        // 剛按「聽」→ 這張是宣告牌,鎖定聽牌台種(天聽/地聽/一般聽牌)
        if (this.readyPending[p]) {
          this.readyPending[p] = false;
          this.ready[p] = this.readyTier(p);
          this._emit('ready', { player: p, kind: this.ready[p] });
        }
        this._emit('discard', { player: p, tile: action.tile });
        this._openClaims(p, action.tile);
        return;
      }
      if (action.type === 'ready') {
        // 宣告聽牌:停留在同一家的 act,接著只能打出「保持聽牌」的牌完成宣告
        this.readyPending[p] = true;
        return;
      }
      if (action.type === 'tsumo') {
        this._win([p], true);
        return;
      }
      if (action.type === 'ankong') {
        this.ready[p] = null; this.noSelfWin = false;
        for (let k = 0; k < 4; k++) pl.hand.splice(pl.hand.indexOf(action.tile), 1);
        pl.melds.push({ type: 'kong', subtype: 'an', tiles: Array(4).fill(action.tile), concealed: true });
        this._emit('kong', { player: p, subtype: 'an', tile: action.tile });
        this._drawAfterKong();
        return;
      }
      if (action.type === 'addkong') {
        this.ready[p] = null; this.noSelfWin = false;
        // robbable: give others a 搶槓 chance before completing
        const m = pl.melds.find((x) => x.type === 'pung' && x.tiles[0] === action.tile);
        this.pendingAddKong = { player: p, tile: action.tile, meld: m };
        this.lastDiscard = { tile: action.tile, from: p, robKong: true };
        this._openClaims(p, action.tile, true);
        return;
      }
      throw new Error('unknown action');
    }

    // ---------- claims after a discard (phase 'claim') --------
    _openClaims(from, tile, robKong = false) {
      const options = {};
      let any = false;
      for (let d = 1; d <= 3; d++) {
        const p = (from + d) & 3;
        const pl = this.players[p];
        const list = [];
        // 胡 (ron) — 搶槓 only allows hu;過水中不能放槍胡
        if (!this.furiten[p] && this._wins(pl, tile)) list.push({ type: 'hu' });
        // 已宣告聽牌者鎖手,只能胡,不能吃碰槓
        if (!robKong && !this.ready[p]) {
          const same = pl.hand.filter((t) => t === tile).length;
          if (same >= 2) list.push({ type: 'pung' });
          if (same >= 3 && d > 1 && this.canKong()) list.push({ type: 'kong' });   // 明槓:上家打的牌不能槓,只能碰
          // 吃 — only from 上家 (the player just before p, i.e. from === prev of p)
          if (((from + 1) & 3) === p && MJ.isSuited(tile)) {
            for (const seq of chowOptions(pl.hand, tile)) list.push({ type: 'chow', tiles: seq });
          }
        }
        if (list.length) { options[p] = list; any = true; }
      }
      if (!any) {
        if (robKong) { this._afterKongNoRob(from); return; } // complete the 加槓
        this._advanceAfterDiscard(from);
        return;
      }
      this.phase = 'claim';
      this.pendingClaims = { from, tile, robKong, options, declared: {} };
    }

    claimActions(p) {
      if (this.phase !== 'claim' || !this.pendingClaims) return [];
      return this.pendingClaims.options[p] || [];
    }

    // each eligible player declares a choice (or {type:'pass'}); when all in, resolve
    declareClaim(p, action) {
      if (this.phase !== 'claim') throw new Error('no claim open');
      const options = this.pendingClaims.options[p];
      if (!options || this.pendingClaims.declared[p]) return false;
      const requested = action || { type: 'pass' };
      let choice = null;
      if (requested.type === 'pass') {
        choice = { type: 'pass' };
      } else {
        choice = options.find((option) => (
          option.type === requested.type &&
          (option.type !== 'chow' || (
            Array.isArray(requested.tiles) &&
            option.tiles.length === requested.tiles.length &&
            option.tiles.every((tile, index) => tile === requested.tiles[index])
          ))
        ));
      }
      if (!choice) throw new Error('illegal claim');
      this.pendingClaims.declared[p] = choice;
      const eligible = Object.keys(this.pendingClaims.options);
      if (eligible.every((k) => this.pendingClaims.declared[k])) this._resolveClaims();
      return true;
    }

    _resolveClaims() {
      const pc = this.pendingClaims;
      const decl = pc.declared;
      const from = pc.from, tile = pc.tile;
      // 過水:可以胡卻沒有胡的家 → 進入過水
      for (const k of Object.keys(pc.options)) {
        if (pc.options[k].some((o) => o.type === 'hu') && decl[k] && decl[k].type !== 'hu') this._passWin(+k);
      }
      // priority: hu > kong/pung > chow;胡家依離放槍者的近到遠排序(一炮一響取最近)
      const winners = Object.keys(decl).filter((k) => decl[k].type === 'hu').map(Number)
        .sort((a, b) => (((a - from) + 4) & 3) - (((b - from) + 4) & 3));
      if (winners.length) {
        this.pendingClaims = null;
        if (pc.robKong) {
          const robbed = this.pendingAddKong;
          if (robbed) {
            const robbedPlayer = this.players[robbed.player];
            robbedPlayer.hand.splice(robbedPlayer.hand.indexOf(robbed.tile), 1);
            robbedPlayer.discards.push(robbed.tile);
          }
          this.pendingAddKong = null;
        }
        const list = this.allowMultiHu ? winners : [winners[0]];
        this._win(list, false, tile, from, pc.robKong);
        return;
      }
      if (pc.robKong) { // nobody robbed → complete the 加槓
        this.pendingClaims = null;
        this._afterKongNoRob(from);
        return;
      }
      const sameTileClaim = Object.keys(decl)
        .filter((k) => decl[k].type === 'kong' || decl[k].type === 'pung')
        .map(Number)
        .sort((a, b) => (((a - from) + 4) & 3) - (((b - from) + 4) & 3))[0];
      const chow = Object.keys(decl).find((k) => decl[k].type === 'chow');
      this.pendingClaims = null;
      if (sameTileClaim != null && decl[sameTileClaim].type === 'kong') return this._doKongClaim(sameTileClaim, tile, from);
      if (sameTileClaim != null) return this._doPung(sameTileClaim, tile, from);
      if (chow != null) return this._doChow(+chow, decl[chow].tiles, tile, from);
      this._advanceAfterDiscard(from);
    }

    // 放棄胡牌:進入過水;天聽/地聽不得過水,放棄後只剩一般聽牌
    _passWin(p) {
      this.furiten[p] = true;
      if (this.ready[p]) this.ready[p] = 'ready';
    }

    _removeFromHand(pl, tile, n) { for (let k = 0; k < n; k++) pl.hand.splice(pl.hand.indexOf(tile), 1); }

    // the claimed tile leaves the discarder's river and becomes part of the meld
    _takeDiscard(from) {
      this.players[from].discards.pop();
      this.lastDiscard = null;
    }

    _doPung(p, tile, from) {
      const pl = this.players[p];
      this._takeDiscard(from);
      this._removeFromHand(pl, tile, 2);
      pl.melds.push({ type: 'pung', tiles: [tile, tile, tile], concealed: false, from });
      this.turn = p; this.phase = 'act';
      pl._drawn = null;
      this.mustDiscardAfterClaim = true;
      this.ready[p] = null;
      this.firstGoAround = false; this.claimed = true;
      this._emit('pung', { player: p, from, tile });
      // pung → must discard (no draw)
    }
    _doKongClaim(p, tile, from) { // 明槓
      const pl = this.players[p];
      this._takeDiscard(from);
      this._removeFromHand(pl, tile, 3);
      pl.melds.push({ type: 'kong', subtype: 'big', tiles: Array(4).fill(tile), concealed: false, from });
      this.turn = p;
      this.firstGoAround = false; this.claimed = true;
      this.ready[p] = null;
      this._emit('kong', { player: p, from, tile, subtype: 'big' });
      this.noSelfWin = true;
      this._drawAfterKong(); // draw replacement then act
    }
    _doChow(p, seq, tile, from) {
      const pl = this.players[p];
      this._takeDiscard(from);
      for (const t of seq) if (t !== tile) this._removeFromHand(pl, t, 1);
      pl.melds.push({ type: 'chow', tiles: laidChow(seq, tile), concealed: false, from });
      this.turn = p; this.phase = 'act';
      pl._drawn = null;
      this.mustDiscardAfterClaim = true;
      this.ready[p] = null;
      this.firstGoAround = false; this.claimed = true;
      this._emit('chow', { player: p, from, tile, tiles: seq });
    }
    _afterKongNoRob(p) {
      if (this.pendingAddKong && this.pendingAddKong.player === p) {
        const pending = this.pendingAddKong;
        const player = this.players[p];
        player.hand.splice(player.hand.indexOf(pending.tile), 1);
        pending.meld.type = 'kong';
        pending.meld.subtype = 'add';
        pending.meld.tiles = Array(4).fill(pending.tile);
        pending.meld.concealed = false;
        this.pendingAddKong = null;
        this._emit('kong', { player: p, tile: pending.tile, subtype: 'add' });
      }
      this.lastDiscard = null;
      this.turn = p;
      this._drawAfterKong();
    }

    _advanceAfterDiscard(from) {
      this.firstGoAround = this.firstGoAround && (((from + 1) & 3) !== this.dealerIndex ? true : false);
      // (天/地/人胡 only valid on the very first uninterrupted go-around)
      if (this.liveWallCount() <= 0) { this._drawGame(); return; }
      this.turn = NEXT(from);
      this._drawForTurn(false);
    }

    // 花牌大胡:八仙過海(自己集滿 8 花,三家付)/ 七搶一(搶別人摸到的第 8 花,那家付)
    _flowerWin(p, kind, from) {
      const pl = this.players[p];
      const self = (kind === 'baxian');
      const loser = self ? null : from;
      const breakdown = [{ name: self ? '八仙過海' : '七搶一', tai: 8 }];
      const dealerItems = (payer) => MJ.dealerTai({ winner: p, payer, dealerIndex: this.dealerIndex, streak: this.streak });
      const total = (items) => items.reduce((n, x) => n + x.tai, 0);
      let dealerExtra = null;
      if (self && p !== this.dealerIndex) {
        const extra = dealerItems(this.dealerIndex);
        dealerExtra = { tai: total(extra), breakdown: extra };
      } else breakdown.push(...dealerItems(self ? NEXT(p) : from));
      const rule = MJ.diceRule(this.dice, this.house);
      breakdown.push(...rule.items);
      this.phase = 'over';
      this.result = {
        type: 'win', selfDraw: self,
        winners: [{ player: p, tai: total(breakdown), breakdown, dealerExtra }],
        loser, winTile: null, flowerWin: kind, times: rule.times,
      };
      this._emit('win', this.result);
    }

    // ---------- endings ---------------------------------------
    _win(winners, selfDraw, winTile, from, robKong) {
      const scores = winners.map((p) => {
        const pl = this.players[p];
        const concealed = selfDraw ? pl.hand.slice() : pl.hand.concat([winTile]);
        const ctx = {
          seatIndex: p, dealerIndex: this.dealerIndex, roundWind: this.roundWind,
          loserIndex: selfDraw ? null : from,
          selfDraw, byRobKong: !!robKong, byKongDraw: this.kongPending && selfDraw,
          byLastTile: selfDraw && this.liveWallCount() <= 0,   // 摸走最後一張能摸的牌=海底撈月
          flowers: pl.flowers, exposedMelds: pl.melds,
          winTile: selfDraw ? pl._drawn : winTile,
          isFirstDraw: this.firstGoAround, streak: this.streak,
          ready: this.ready[p],   // 天聽/地聽
          house: this.house, dice: this.dice,
        };
        const s = MJ.scoreWin(concealed, ctx) || { tai: 0, breakdown: [], dealerExtra: null };
        return { player: p, ...s };
      });
      this.phase = 'over';
      this.result = {
        type: 'win', selfDraw, winners: scores, loser: selfDraw ? null : from, winTile,
        times: MJ.diceRule(this.dice, this.house).times,      // 豹子:這一局輸贏乘 3
      };
      this._emit('win', this.result);
    }
    _drawGame() {
      this.phase = 'over';
      this.result = { type: 'draw' }; // 流局
    }

    exportState() {
      const pendingAddKong = this.pendingAddKong ? {
        player: this.pendingAddKong.player,
        tile: this.pendingAddKong.tile,
        meldIndex: this.players[this.pendingAddKong.player].melds.indexOf(this.pendingAddKong.meld),
      } : null;
      return JSON.parse(JSON.stringify({
        version: 2,
        dealerIndex: this.dealerIndex,
        roundWind: this.roundWind,
        streak: this.streak,
        allowMultiHu: this.allowMultiHu,
        swapMode: this.swapMode,
        house: this.house,
        deadWall: this.deadWall,
        kongCount: this.kongCount,
        claimed: this.claimed,
        dice: this.dice,
        firstHand: this.firstHand,
        wallOwner: this.wallOwner,
        wallOpen: this.wallOpen,
        aiLevel: this._aiLevel,
        wall: this.wall,
        front: this.front,
        back: this.back,
        players: this.players,
        turn: this.turn,
        phase: this.phase,
        lastDiscard: this.lastDiscard,
        pendingClaims: this.pendingClaims,
        pendingAddKong,
        mustDiscardAfterClaim: this.mustDiscardAfterClaim,
        result: this.result,
        log: this.log,
        firstGoAround: this.firstGoAround,
        kongPending: this.kongPending,
        noSelfWin: this.noSelfWin,
        furiten: this.furiten,
        ready: this.ready,
        readyPending: this.readyPending,
        swapRound: this.swapRound,
        swapSel: this.swapSel || {},
        finishHandled: !!this._finishHandled,
      }));
    }

    static fromState(raw, opts = {}) {
      const state = JSON.parse(JSON.stringify(raw || null));
      if (!state || ![1, 2].includes(state.version) || !Array.isArray(state.wall) || state.wall.length !== 144 ||
          !Array.isArray(state.players) || state.players.length !== 4 ||
          !['act', 'claim', 'swap', 'over'].includes(state.phase)) {
        throw new Error('invalid saved game');
      }
      const game = Object.create(Game.prototype);
      game.rng = opts.rng || Math.random;
      game.onEvent = opts.onEvent || null;
      game.dealerIndex = state.dealerIndex;
      game.roundWind = state.roundWind;
      game.streak = state.streak;
      game.allowMultiHu = state.allowMultiHu !== false;
      game.swapMode = !!state.swapMode;
      game.house = MJ.houseOf(state.house);          // 以前的存檔沒有這一欄:照原本的規則打完
      game.deadWall = Number.isFinite(state.deadWall) ? state.deadWall : 16;
      // version 1(舊存檔)沒有骰子與開門位置:補上預設值,牌局照樣接得回來
      game.kongCount = Number.isFinite(state.kongCount) ? state.kongCount
        : state.players.reduce((n, pl) => n + pl.melds.filter((m) => m.type === 'kong').length, 0);
      game.claimed = state.claimed != null ? !!state.claimed
        : state.players.some((pl) => pl.melds.some((m) => m.from != null));
      game.dice = Array.isArray(state.dice) ? state.dice : [1, 1, 1];
      game.firstHand = !!state.firstHand;
      const opening = openingOf(state.dealerIndex, game.dice, game.firstHand);
      game.wallOwner = Number.isInteger(state.wallOwner) ? state.wallOwner : opening.owner;
      game.wallOpen = Number.isInteger(state.wallOpen) ? state.wallOpen : opening.open;
      game.dealLog = [];
      game._aiLevel = state.aiLevel || 'normal';
      game.wall = state.wall;
      game.front = state.front;
      game.back = state.back;
      game.players = state.players;
      game.turn = state.turn;
      game.phase = state.phase;
      game.lastDiscard = state.lastDiscard || null;
      game.pendingClaims = state.pendingClaims || null;
      game.mustDiscardAfterClaim = !!state.mustDiscardAfterClaim;
      game.result = state.result || null;
      game.log = state.log || [];
      game.firstGoAround = !!state.firstGoAround;
      game.kongPending = !!state.kongPending;
      game.noSelfWin = !!state.noSelfWin;
      game.furiten = state.furiten || [false, false, false, false];
      game.ready = state.ready || [null, null, null, null];
      game.readyPending = state.readyPending || [false, false, false, false];
      game.swapRound = state.swapRound;
      game.swapSel = state.swapSel || {};
      game._finishHandled = !!state.finishHandled;
      game.pendingAddKong = null;
      if (state.pendingAddKong) {
        const player = game.players[state.pendingAddKong.player];
        const meld = player && player.melds[state.pendingAddKong.meldIndex];
        if (!meld) throw new Error('invalid saved kong');
        game.pendingAddKong = { player: state.pendingAddKong.player, tile: state.pendingAddKong.tile, meld };
      }
      return game;
    }

    // snapshot for UI / networking (host-authoritative)
    snapshot() {
      return {
        phase: this.phase, turn: this.turn, dealerIndex: this.dealerIndex,
        swapRound: this.swapRound,
        roundWind: this.roundWind, wall: this.wallCount(),
        wallLive: this.liveWallCount(),   // 還能摸幾張(扣掉牌尾要留的),UI 顯示用
        wallOpen: this.wallOpen,          // 開門處(ring index)
        wallFront: this.front,            // 從牌頭拿走幾張
        wallBack: this.wall.length - 1 - this.back,   // 從牌尾拿走幾張(補花、補槓)
        dice: this.dice.slice(),
        lastDiscard: this.lastDiscard, result: this.result,
        players: this.players.map((p) => ({
          seat: p.seat, melds: p.melds, flowers: p.flowers,
          discards: p.discards, handCount: p.hand.length,
        })),
      };
    }
  }

  // 吃 combinations for `tile` using tiles in hand
  function chowOptions(hand, tile) {
    if (!MJ.isSuited(tile)) return [];
    const s = MJ.suitOf(tile), n = MJ.numOf(tile);
    const has = (k) => hand.includes(s + k);
    const out = [];
    if (n - 2 >= 1 && has(n - 1) && has(n - 2)) out.push([s + (n - 2), s + (n - 1), tile]);
    if (n - 1 >= 1 && n + 1 <= 9 && has(n - 1) && has(n + 1)) out.push([s + (n - 1), tile, s + (n + 1)]);
    if (n + 2 <= 9 && has(n + 1) && has(n + 2)) out.push([tile, s + (n + 1), s + (n + 2)]);
    return out;
  }
  // 吃來的那張放中間,自己的兩張放兩邊:4、5 吃 3 → 4 3 5
  function laidChow(seq, tile) {
    const own = seq.filter((t) => t !== tile);
    return [own[0], tile, own[1]];
  }

  const API = {
    Game, sortHand, chowOptions, laidChow, NEXT, SIDE, RING, MAX_STREAK,
    rollDice, diceSum, countSeat, ringStart, openingOf,
    newSeatDraw, seatDrawNext, pickSeatTile, seatsFromDraw,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.MJGame = API;
})(typeof window !== 'undefined' ? window : globalThis);
