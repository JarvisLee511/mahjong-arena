/* ============================================================
   牌局裡發生的事 → 聲音、大字、角色講話。
   先變成一包資料(fromEvent / fromResult),再演出來(play);
   單機直接演,連線時房主演完把同一包傳給客人,客人照自己的方位演。
     e = { fx:[音效], voice, tile, big, who, text, moods:[[座位,表情,毫秒]], bubbles:[[座位,台詞]] }
   ============================================================ */
(function () {
  'use strict';
  const V = window.MJView, SOUND = window.MJSound, Chars = window.MJChars, MJ = window.MJ;
  const CALL = { pung: ' 碰!', kong: ' 槓!', chow: ' 吃' }, EARLY = { tian: ' 天聽!', di: ' 地聽!' };
  const TALK = { pung: [0.6, 'happy'], kong: [0.7, 'happy'], chow: [0.4, null], ready: [0.8, 'smug'] };

  // people 照座位排;只有電腦角色會講話
  function talk(e, people, seat, ev, prob, mood, ms) {
    if (!people[seat] || !people[seat].ai) return;
    if (mood) (e.moods = e.moods || []).push([seat, mood, ms || 2600]);
    if (Math.random() >= prob) return;
    const text = Chars.line(people[seat].name, ev); if (text) (e.bubbles = e.bubbles || []).push([seat, text]);
  }
  function fromEvent(type, p, people, house) {       // house = 這桌加玩的規則
    const name = people[p.player] ? people[p.player].name : '';
    if (type === 'discard') { const e = { fx: ['discard'], tile: p.tile }; talk(e, people, p.player, 'chatter', 0.07); return e; }
    if (type === 'flower') return { fx: ['flip'] };
    if (type === 'swap') return { fx: ['chow'], text: '換牌完成 · 第 ' + p.round + ' 輪' };
    if (type === 'win') return { fx: ['hu'], voice: p.selfDraw ? 'tsumo' : 'hu' };
    if (!TALK[type]) return null;
    const e = type === 'ready'
      ? { fx: ['tick'], big: 'ready', who: name + (!EARLY[p.kind] ? ' 聽!' : house && house.migi ? ' 咪幾!' : EARLY[p.kind]) }
      : { fx: [type], voice: type, big: type, who: name + CALL[type] };
    talk(e, people, p.player, type, TALK[type][0], TALK[type][1]);
    return e;
  }
  // 一局結束後的反應:電腦贏了嗆聲、放槍跳腳、真人胡了抽一位哀號
  function fromResult(r, people) {
    if (r.type === 'draw') return { fx: ['lose'], voice: 'draw' };
    const e = { fx: ['win'] }, w = r.winners[0].player, bots = [0, 1, 2, 3].filter((p) => people[p].ai && p !== w);
    if (people[w].ai) talk(e, people, w, r.selfDraw ? 'tsumo' : r.loser != null && !people[r.loser].ai ? 'dealInYou' : 'win', 1, 'smug', 4500);
    else if (bots.length) talk(e, people, bots[Math.floor(Math.random() * bots.length)], 'humanWin', 1, 'angry', 4000);
    if (r.loser != null && r.loser !== w && people[w].ai) talk(e, people, r.loser, 'lostBig', 0.8, 'angry', 4500);
    return e;
  }
  function play(e, my) {
    if (!e) return;
    if (e.text) V.toast(e.text);
    if (e.big) V.actionFX(e.big, e.who);
    (e.moods || []).forEach(([seat, kind, ms]) => { Chars.setMood(seat, kind, ms); setTimeout(V.people, ms + 40); });
    if (e.moods) V.people();
    (e.bubbles || []).forEach(([seat, text]) => V.showBubble((seat - my + 4) & 3, text));
    (e.fx || []).forEach((name) => SOUND.fx(name));
    if (e.tile) SOUND.tile(e.tile, MJ.tileName(e.tile));
    if (e.voice) SOUND.voice(e.voice);
  }
  window.MJEffects = { fromEvent, fromResult, play };
})();
