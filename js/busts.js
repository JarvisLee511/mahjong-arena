/* ============================================================
   牌桌上的人物半身像(原創 SVG,直接用程式畫)。
   MJBusts.svg(id, mood) → SVG 字串
     id   : ming 阿明 · lian 秀蓮 · bo 土豆伯 · g1–g4 真人玩家用
     mood : normal · happy 開心 · angry 生氣 · smug 得意 · think 想牌
   ============================================================ */
(function (root) {
  'use strict';
  const LINE = '#4b2618', HAIRLINE = '#170f0e';
  const p = (d, fill, stroke, w, extra) =>
    `<path d="${d}" fill="${fill || 'none'}"${stroke ? ` stroke="${stroke}" stroke-width="${w || 2.4}" stroke-linecap="round" stroke-linejoin="round"` : ''}${extra ? ' ' + extra : ''}/>`;
  const c = (x, y, r, fill, extra) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"${extra ? ' ' + extra : ''}/>`;
  const el = (x, y, rx, ry, fill, extra) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}"${extra ? ' ' + extra : ''}/>`;

  // ---- 五官 -------------------------------------------------
  const EY = 94, EX = 18;                       // 眼睛高度、離中線的距離
  function eye(side, mood, o) {
    const x = 100 + side * EX, y = EY, iris = o.iris || '#3a1d10';
    const lash = o.lash ? p(`M${x + side * 8.5},${y - 3} l${side * 4.6},-3.6`, null, HAIRLINE, 2.2) + p(`M${x + side * 8},${y} l${side * 4.6},-1.4`, null, HAIRLINE, 1.8) : '';
    if (mood === 'happy') return p(`M${x - 8.5},${y + 2.5} Q${x},${y - 9} ${x + 8.5},${y + 2.5}`, null, HAIRLINE, 3.4) + lash;
    const ry = mood === 'smug' ? 4.6 : mood === 'angry' ? 6.2 : 7.6, dy = mood === 'smug' ? 2.2 : mood === 'angry' ? 1.2 : 0;
    const ix = mood === 'think' ? 3 : mood === 'smug' ? 2.4 : 0, iy = mood === 'think' ? -3.2 : mood === 'smug' ? 0.6 : 0.4;
    const lidIn = mood === 'angry' ? 2.6 : 0;   // 生氣:靠鼻子那端壓低
    const x0 = x - side * 9, x1 = x + side * 9;
    return el(x, y + dy, 8.6, ry, '#fffdf8')
      + c(x + ix, y + dy + iy, mood === 'angry' ? 4 : 4.8, iris) + c(x + ix, y + dy + iy, 2.4, '#120807')
      + c(x + ix + 1.7, y + dy + iy - 1.8, 1.6, '#fff')
      + p(`M${x0},${y + dy + (mood === 'angry' ? lidIn : 1)} Q${x},${y + dy - ry - (mood === 'angry' ? 0 : 2.4)} ${x1},${y + dy - (mood === 'angry' ? 3.4 : 1)}`, null, HAIRLINE, o.lash ? 3.4 : 3)
      + (o.age ? p(`M${x - 7},${y + 10.5} q7,3.4 14,0`, null, 'rgba(120,64,34,.55)', 1.6) : '') + lash;
  }
  function brow(side, mood, o) {
    const x = 100 + side * EX, y = EY - 16, w = o.browW || 4.2, col = o.brow || HAIRLINE;
    const inX = x - side * 9.5, outX = x + side * 10.5;
    let a = 1, m = -4.5, b = 1.5;               // 內端、中間、外端的高度
    if (mood === 'angry') { a = 7; m = -0.5; b = -3.5; }
    else if (mood === 'happy') { a = -3.5; m = -8.5; b = -2; }
    else if (mood === 'smug') { if (side > 0) { a = -4; m = -9.5; b = -3.5; } else { a = 3; m = 0; b = 2; } }
    else if (mood === 'think') { if (side > 0) { a = -2.5; m = -8.5; b = -1; } else { a = 1.5; m = -1; b = 2; } }
    return p(`M${inX},${y + a} Q${x},${y + m} ${outX},${y + b}`, null, col, w);
  }
  function mouth(mood, o) {
    const y = o.mouthY || 121, lip = o.lip;
    if (mood === 'happy') {
      return p(`M85,${y - 4} Q100,${y + 1} 115,${y - 4} Q113,${y + 14} 100,${y + 15} Q87,${y + 14} 85,${y - 4}Z`, '#7a1f1c', lip || LINE, lip ? 3 : 2.2)
        + p(`M88,${y - 2.6} Q100,${y + 1.4} 112,${y - 2.6} L111,${y + 2} Q100,${y + 5} 89,${y + 2}Z`, '#fffdf6')
        + p(`M92,${y + 11.5} Q100,${y + 5.5} 108,${y + 11.5} Q100,${y + 15.5} 92,${y + 11.5}Z`, '#e8706c');
    }
    if (mood === 'angry') {
      return p(`M87,${y + 5} Q100,${y - 4} 113,${y + 5} L111.5,${y + 9.5} Q100,${y + 2.5} 88.5,${y + 9.5}Z`, '#fffdf6', lip || LINE, 2.4)
        + p(`M94,${y + 1.4} v5 M100,${y + 0.2} v5 M106,${y + 1.4} v5`, null, LINE, 1.3);
    }
    if (mood === 'smug') return p(`M89,${y + 2} Q101,${y + 5} 113,${y - 5} q3,-1.6 4,1`, null, lip || LINE, lip ? 4.2 : 3);
    if (mood === 'think') return p(`M92,${y + 1} q4,-3 8,-.4 t8,.2`, null, lip || LINE, lip ? 4 : 3);
    return lip
      ? p(`M89,${y - 1} Q95,${y - 4} 100,${y - 1.6} Q105,${y - 4} 111,${y - 1} Q100,${y + 9} 89,${y - 1}Z`, lip, null) + p(`M90,${y - 0.6} Q100,${y + 2.4} 110,${y - 0.6}`, null, '#7e1420', 1.4)
      : p(`M88,${y - 1.5} Q100,${y + 7} 112,${y - 1.5}`, null, LINE, 3);
  }
  const cross = (x, y, s) => `<g transform="translate(${x},${y}) scale(${s || 1})">` +
    p('M-8,-3 q5,0 5,-5 M3,-8 q0,5 5,5 M8,3 q-5,0 -5,5 M-3,8 q0,-5 -5,-5', null, '#e02a2a', 3.4) + '</g>';

  function head(o) {
    const skin = o.skin || ['#ffd9b0', '#eeb283'], w = o.w || 37, jaw = o.jaw || 24, chin = o.chin || 137;
    const face = `M${100 - w},84 C${100 - w},58 ${100 - w + 14},44 100,44 C${100 + w - 14},44 ${100 + w},58 ${100 + w},84 C${100 + w},104 ${100 + jaw + 6},${chin - 13} ${100 + jaw * 0.55},${chin - 3} Q100,${chin + 3} ${100 - jaw * 0.55},${chin - 3} C${100 - jaw - 6},${chin - 13} ${100 - w},104 ${100 - w},84Z`;
    const ear = (s) => p(`M${100 + s * (w - 2)},86 q${s * 11},-7 ${s * 10},7 q${s * -1},14 ${s * -9},12`, skin[1], LINE, 2.2) + p(`M${100 + s * (w + 2)},91 q${s * 4},-1 ${s * 3},6`, null, 'rgba(140,72,40,.6)', 1.5);
    return ear(-1) + ear(1)
      + p(face, `url(#${o.id}skin)`, LINE, 2.6)
      + p(`M${100 + w * 0.42},50 C${100 + w},62 ${100 + w},104 ${100 + jaw * 0.6},${chin - 4} C${100 + w * 0.7},${chin - 26} ${100 + w * 0.74},76 ${100 + w * 0.42},50Z`, 'rgba(196,104,58,.20)');
  }
  const blush = (k) => el(75, 110, 8, 4.6, `rgba(236,96,82,${k})`) + el(125, 110, 8, 4.6, `rgba(236,96,82,${k})`);
  const defs = (id, skin, more) => `<defs><linearGradient id="${id}skin" x1="0" y1="0" x2=".5" y2="1"><stop offset="0" stop-color="${skin[0]}"/><stop offset="1" stop-color="${skin[1]}"/></linearGradient>${more || ''}</defs>`;
  const grad = (id, a, b, x2, y2) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2 == null ? 0 : x2}" y2="${y2 == null ? 1 : y2}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
  const neck = (id, y) => p(`M84,${y || 122} L83,152 Q100,166 117,152 L116,${y || 122}Z`, `url(#${id}skin)`, LINE, 2.4) + p(`M85,133 Q100,146 115,131 L115.5,139 Q100,152 84.6,140Z`, 'rgba(150,72,38,.35)');
  const face = (mood, o) => eye(-1, mood, o) + eye(1, mood, o) + brow(-1, mood, o) + brow(1, mood, o) + mouth(mood, o);
  const wrap = (inner, id) => `<svg class="bust-svg" viewBox="0 0 200 216" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" data-bust="${id}">${inner}</svg>`;

  // ---- 三位固定角色 -----------------------------------------
  function ming(mood, id) {                     // 阿明:油頭、墨鏡架頭上、花襯衫配皮衣、金鍊子
    const skin = ['#f7cf9f', '#dc9c67'];
    const petal = (x, y, r, col) => [0, 72, 144, 216, 288].map((a) => { const q = a * Math.PI / 180; return c((x + Math.cos(q) * r).toFixed(1), (y + Math.sin(q) * r).toFixed(1), r * 0.72, col); }).join('') + c(x, y, r * 0.5, '#ffd95a');
    return wrap(defs(id, skin, grad(id + 'hair', '#3a3f4c', '#0e0f15') + grad(id + 'coat', '#5b4436', '#1f1512') + grad(id + 'lens', '#7a5cc0', '#241640', 1, 1))
      + p('M100,150 C70,152 34,160 20,182 L10,216 H190 L180,182 C166,160 130,152 100,150Z', `url(#${id}coat)`, '#1b100c', 2.8)
      + p('M72,153 L100,190 L128,153 L138,216 H62Z', '#c4262d', '#6d1015', 2) + petal(84, 186, 6.4, '#fff1d8') + petal(118, 202, 6, '#fff1d8') + petal(114, 172, 4.8, '#fff1d8')
      + neck(id) + p('M80,150 L72,158 L92,184 L100,170 L108,184 L128,158 L120,150 L100,170Z', '#d9343a', '#6d1015', 2)
      + p('M82,158 Q100,184 118,158', null, '#f5c842', 4.2) + p('M82,158 Q100,184 118,158', null, '#a86f12', 1.1, 'stroke-dasharray="1.5 4"') + c(100, 173.5, 5.6, '#f5c842', 'stroke="#a86f12" stroke-width="1.6"')
      + p('M64,155 L44,168 L58,190 L52,216 M136,155 L156,168 L142,190 L148,216', null, '#0f0907', 2.4) + p('M46,170 L56,186 M154,170 L144,186', null, 'rgba(255,220,190,.35)', 2)
      + p('M60,88 C54,54 66,26 100,24 C134,26 146,54 140,88 C137,74 134,68 131,64 L69,64 C66,68 63,74 60,88Z', `url(#${id}hair)`, HAIRLINE, 2.4)
      + head({ id, skin, w: 36, jaw: 26 })
      + p('M63,80 C60,58 68,46 78,42 C92,50 122,50 128,41 C137,48 140,62 137,80 C135,70 132,62 127,57 C110,62 84,60 73,56 C67,62 65,70 63,80Z', `url(#${id}hair)`, HAIRLINE, 2.2)
      + p('M70,52 C70,28 94,16 118,22 C136,28 138,44 130,56 C116,44 88,44 70,52Z', `url(#${id}hair)`, HAIRLINE, 2.4)
      + p('M80,42 C88,28 106,24 122,30 M86,45 C96,34 112,32 127,39', null, 'rgba(190,206,240,.5)', 2.4)
      + p('M68,56 L70,48 Q82,44 95,50 L97,55 Q96,66 82,66 Q70,66 68,56Z M105,55 L107,50 Q120,44 132,48 L133,56 Q131,66 119,66 Q106,66 105,55Z', `url(#${id}lens)`, '#d9b24a', 2.4) + p('M96,53 Q101,50 106,53', null, '#d9b24a', 2.6) + p('M75,52 L82,61 M113,52 L120,61', null, 'rgba(255,255,255,.65)', 2.4)
      + p('M101,99 Q106,109 100,111 Q97,111 95.5,109.5', null, 'rgba(140,70,36,.85)', 2.2)
      + face(mood, { browW: 5.4 })
      + p('M80,126 q3,5 8,7.5 M120,126 q-3,5 -8,7.5 M94,134 q6,1.6 12,0', null, 'rgba(60,40,34,.45)', 2, 'stroke-dasharray="1 2.6"')
      + (mood === 'smug' ? p('M116,117 L137,109', null, '#e9c27c', 2.6) : '') + (mood === 'angry' ? cross(136, 60, 0.95) : '') + (mood === 'happy' ? blush(0.28) : ''), id);
  }

  function lian(mood, id) {                     // 秀蓮:大波浪長髮、耳邊紅花、金耳環、紅洋裝
    const skin = ['#ffe4cb', '#f3bd98'];
    const flower = (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})">` + [0, 72, 144, 216, 288].map((a) => `<path d="M0,0 C-11,-7 -11,-20 0,-22 C11,-20 11,-7 0,0Z" fill="#ee2f4b" stroke="#94102a" stroke-width="1.8" transform="rotate(${a})"/>`).join('') + c(0, 0, 4.4, '#ffd24c') + p('M0,-2 L5,-13', null, '#ffe48a', 2) + '</g>';
    return wrap(defs(id, skin, grad(id + 'hair', '#7b4327', '#321509') + grad(id + 'dress', '#f0384e', '#97101f'))
      + p('M100,20 C58,18 44,52 46,88 C47,112 34,124 34,146 C34,166 46,170 42,190 C52,196 66,190 70,176 L130,176 C134,190 148,196 158,190 C154,170 166,166 166,146 C166,124 153,112 154,88 C156,52 142,18 100,20Z', `url(#${id}hair)`, HAIRLINE, 2.6)
      + p('M100,151 C74,153 44,160 32,180 L22,216 H178 L168,180 C156,160 126,153 100,151Z', `url(#${id}skin)`, LINE, 2.4)
      + p('M44,216 L56,176 Q66,168 72,164 L78,176 Q100,198 122,176 L128,164 Q134,168 144,176 L156,216Z', `url(#${id}dress)`, '#6d0a18', 2.6) + p('M78,176 Q100,198 122,176 M64,196 q8,10 6,20 M136,196 q-8,10 -6,20', null, 'rgba(255,200,196,.55)', 2)
      + neck(id, 124) + p('M80,158 Q100,176 120,158', null, '#f5c842', 2.6) + c(100, 168.4, 3.6, '#fff2c4', 'stroke="#b98618" stroke-width="1.4"')
      + head({ id, skin, w: 34, jaw: 18, chin: 135 })
      + c(63.5, 114, 7.4, 'none', 'stroke="#f5c842" stroke-width="3.2"') + c(136.5, 114, 7.4, 'none', 'stroke="#f5c842" stroke-width="3.2"')
      + p('M100,27 C74,26 58,46 60,84 C62,100 54,112 50,124 C44,96 46,62 58,42 C70,22 90,18 100,20 C124,16 146,34 150,64 C152,92 150,108 148,124 C144,110 137,100 138,84 C139,72 134,60 124,50 C116,62 92,66 72,62 C66,72 64,80 62,88 C60,62 74,32 100,27Z', `url(#${id}hair)`, HAIRLINE, 2.4)
      + p('M72,46 C82,34 100,30 116,36 M60,70 C56,88 52,100 49,112 M141,66 C146,84 147,100 147,112', null, 'rgba(240,176,120,.55)', 2.6)
      + flower(139, 60, 0.86)
      + p('M101,102 Q104,110 99,111.4', null, 'rgba(176,92,64,.85)', 2)
      + face(mood, { lash: true, browW: 3.2, brow: '#4a2413', lip: '#d5203a', iris: '#5a2c12', mouthY: 121 }) + blush(mood === 'happy' ? 0.5 : 0.32)
      + c(114, 113, 1.5, '#54281a') + (mood === 'angry' ? cross(62, 56, 0.9) : ''), id);
  }

  function bo(mood, id) {                       // 土豆伯:光頭、白眉白鬍、吊嘎、毛巾掛脖子
    const skin = ['#f4c596', '#cf8a57'];
    return wrap(defs(id, skin, grad(id + 'white', '#ffffff', '#d8d6cf') + grad(id + 'shirt', '#6f93b8', '#34506e'))
      + p('M100,150 C70,152 36,160 22,184 L14,216 H186 L178,184 C164,160 130,152 100,150Z', `url(#${id}shirt)`, '#1d2f42', 2.8)
      + p('M40,170 V216 M54,164 V216 M146,164 V216 M160,170 V216 M20,194 H60 M140,194 H180', null, 'rgba(232,242,252,.42)', 3)
      + p('M66,154 L76,216 H124 L134,154 Q100,184 66,154Z', `url(#${id}white)`, '#8f8b80', 2.2)
      + neck(id) + p('M70,150 Q84,176 80,216 L62,216 Q60,180 58,158Z M130,150 Q116,176 120,216 L138,216 Q140,180 142,158Z', `url(#${id}white)`, '#8f8b80', 2.2)
      + p('M66,196 L80,194 M65,203 L80,201 M134,196 L120,194 M135,203 L120,201', null, '#d6404c', 2.6)
      + p('M62,92 C50,90 50,74 58,66 C60,78 64,84 66,92Z M138,92 C150,90 150,74 142,66 C140,78 136,84 134,92Z', '#f4f3ee', '#8d897e', 2)
      + head({ id, skin, w: 38, jaw: 27, chin: 138 })
      + p('M60,96 C52,92 52,74 60,68 C61,78 63,86 65,92 M140,96 C148,92 148,74 140,68 C139,78 137,86 135,92', '#f4f3ee', '#8d897e', 2)
      + el(86, 56, 13, 6.5, 'rgba(255,255,255,.42)', 'transform="rotate(-22 86 56)"')
      + p('M82,66 Q100,60 118,66 M86,73.5 Q100,69 114,73.5', null, 'rgba(140,72,38,.5)', 1.8)
      + p('M100,96 Q91,108 95,112 Q100,115 105.5,112 Q109,108 100,96', 'rgba(216,122,80,.55)', LINE, 2)
      + face(mood, { browW: 6.4, brow: '#f6f5f0', age: true, mouthY: 127 }).replace(/stroke="#f6f5f0"/g, 'stroke="#f6f5f0" style="paint-order:stroke;filter:drop-shadow(0 0 .6px #6d685c) drop-shadow(0 .8px .4px #6d685c)"')
      + p(mood === 'happy' ? 'M100,113 C92,113 84,116 78,123 C86,122 94,121 100,119 C106,121 114,122 122,123 C116,116 108,113 100,113Z' : 'M100,113 C90,113 82,118 78,127 C86,125 94,122 100,120 C106,122 114,125 122,127 C118,118 110,113 100,113Z', '#f7f6f1', '#8d897e', 1.8)
      + p('M90,139 Q100,135 110,139 Q108,151 100,153 Q92,151 90,139Z', '#f7f6f1', '#8d897e', 1.8)
      + p('M69,100 q-4,6 -2,13 M131,100 q4,6 2,13', null, 'rgba(140,72,38,.5)', 1.8) + (mood === 'angry' ? cross(134, 52, 0.95) : '') + (mood === 'happy' ? blush(0.3) : ''), id);
  }

  // ---- 真人玩家用的四種造型 -----------------------------------
  function g1(mood, id) {                       // 反戴帽的年輕人
    const skin = ['#ffd9b2', '#e9ab7c'];
    return wrap(defs(id, skin, grad(id + 'hood', '#2fa39a', '#125a58') + grad(id + 'cap', '#ffb02e', '#d8730f'))
      + p('M100,148 C70,150 36,160 22,184 L14,216 H186 L178,184 C164,160 130,150 100,148Z', `url(#${id}hood)`, '#0b3b3a', 2.8)
      + p('M64,154 Q58,176 82,186 L100,190 L118,186 Q142,176 136,154 Q100,186 64,154Z', '#1b7a75', '#0b3b3a', 2.4) + neck(id) + p('M84,184 L82,206 M116,184 L118,206', null, '#f3f1e6', 3)
      + p('M62,92 C58,74 60,60 66,52 L134,52 C140,60 142,74 138,92 C134,82 132,76 130,70 L70,70 C68,76 66,82 62,92Z', '#2b1a14', HAIRLINE, 2)
      + head({ id, skin, w: 35, jaw: 22, chin: 135 })
      + p('M64,84 C62,70 66,62 72,58 L84,70 L90,58 L102,71 L110,58 L120,70 L128,58 C134,62 138,70 136,84 C133,76 131,72 128,69 L72,69 C69,72 67,76 64,84Z', '#2b1a14', HAIRLINE, 1.8)
      + p('M61,62 C62,32 82,22 100,22 C118,22 138,32 139,62 Q100,48 61,62Z', `url(#${id}cap)`, '#7c3c06', 2.6) + p('M62,62 Q100,47 138,62 L137,69 Q100,55 63,69Z', '#fff0cf', '#7c3c06', 2) + p('M82,34 Q90,28 100,28', null, 'rgba(255,255,255,.55)', 3)
      + p('M101,101 Q105,109 99.5,111', null, 'rgba(150,78,44,.85)', 2)
      + face(mood, { browW: 4.2, brow: '#2b1a14' }) + (mood === 'happy' ? blush(0.35) : '') + (mood === 'angry' ? cross(140, 48, 0.9) : ''), id);
  }
  function g2(mood, id) {                       // 短髮眼鏡女生
    const skin = ['#ffe6cf', '#f2bd99'];
    return wrap(defs(id, skin, grad(id + 'hair', '#3f3550', '#17111f') + grad(id + 'knit', '#f7c948', '#c98a16'))
      + p('M100,24 C60,22 50,54 52,86 C53,108 48,120 54,136 C62,142 72,138 74,128 L126,128 C128,138 138,142 146,136 C152,120 147,108 148,86 C150,54 140,22 100,24Z', `url(#${id}hair)`, HAIRLINE, 2.6)
      + p('M100,150 C72,152 42,160 28,184 L20,216 H180 L172,184 C158,160 128,152 100,150Z', `url(#${id}knit)`, '#77500a', 2.8) + p('M76,155 Q100,190 124,155 L128,160 Q100,204 72,160Z', '#fff6e2', '#a78c5c', 2)
      + neck(id, 124) + head({ id, skin, w: 34, jaw: 18, chin: 134 })
      + p('M100,28 C72,28 58,48 60,88 C52,64 60,32 100,26 C140,32 148,64 140,88 C142,68 136,56 130,50 C126,66 110,72 92,70 C80,69 70,66 66,62 C62,72 61,80 60,88 C58,52 74,28 100,28Z', `url(#${id}hair)`, HAIRLINE, 2.2) + p('M74,44 C84,34 104,32 118,38', null, 'rgba(206,190,240,.5)', 2.8)
      + p('M101,103 Q104,110 99,111.4', null, 'rgba(176,92,64,.8)', 2)
      + face(mood, { lash: true, browW: 3, brow: '#2a2038', lip: '#e2566a', iris: '#33251c' }) + blush(0.3)
      + c(82, 95, 13.6, 'rgba(255,255,255,.10)', 'stroke="#c0392b" stroke-width="3"') + c(118, 95, 13.6, 'rgba(255,255,255,.10)', 'stroke="#c0392b" stroke-width="3"') + p('M95.6,94 Q100,90.6 104.4,94 M68.4,93 L62,91 M131.6,93 L138,91', null, '#c0392b', 3)
      + (mood === 'angry' ? cross(142, 54, 0.9) : ''), id);
  }
  function g3(mood, id) {                       // 旁分頭的上班族
    const skin = ['#fbd3a6', '#dd9f6d'];
    return wrap(defs(id, skin, grad(id + 'hair', '#4a4038', '#1d1712') + grad(id + 'suit', '#46566e', '#1c2636'))
      + p('M100,150 C70,152 36,160 22,184 L14,216 H186 L178,184 C164,160 130,152 100,150Z', `url(#${id}suit)`, '#0f1622', 2.8) + p('M72,154 L100,206 L128,154 L132,216 H68Z', '#f7f5ee', '#a9a493', 2)
      + p('M94,170 L106,170 L110,204 L100,214 L90,204Z', '#b3202c', '#5f0c14', 2) + neck(id) + p('M80,150 L70,160 L88,180 L100,168 L112,180 L130,160 L120,150 L100,168Z', '#fffdf6', '#a9a493', 2)
      + p('M66,156 L50,170 L70,196 L84,216 M134,156 L150,170 L130,196 L116,216', null, '#0f1622', 2.6)
      + p('M62,90 C56,64 64,46 74,40 L130,42 C140,52 144,70 138,90 C135,80 133,74 131,70 L69,70 C66,76 64,82 62,90Z', `url(#${id}hair)`, HAIRLINE, 2)
      + head({ id, skin, w: 36, jaw: 25, chin: 137 })
      + p('M63,82 C58,52 74,28 104,28 C130,28 144,48 137,82 C135,72 133,66 130,60 C116,62 96,58 82,46 C78,56 68,64 63,82Z', `url(#${id}hair)`, HAIRLINE, 2.4) + p('M88,40 C100,32 118,34 128,46', null, 'rgba(230,210,180,.42)', 2.8)
      + p('M101,99 Q106,109 100,111 Q97,111 95.5,109.5', null, 'rgba(140,70,36,.8)', 2.2)
      + face(mood, { browW: 4.8, brow: '#2a201a' }) + (mood === 'happy' ? blush(0.28) : '') + (mood === 'angry' ? cross(138, 50, 0.9) : ''), id);
  }
  function g4(mood, id) {                       // 燙捲髮的阿姨
    const skin = ['#ffdcbd', '#eab18a'];
    const curl = (x, y, r) => c(x, y, r, `url(#${id}hair)`, `stroke="${HAIRLINE}" stroke-width="2.2"`);
    const curls = [[52, 74, 15], [50, 96, 14], [56, 116, 12], [148, 74, 15], [150, 96, 14], [144, 116, 12], [62, 50, 16], [138, 50, 16], [80, 34, 17], [120, 34, 17], [100, 28, 17]].map((k) => curl(...k)).join('');
    return wrap(defs(id, skin, grad(id + 'hair', '#a8502b', '#4e1c0d') + grad(id + 'top', '#9a63c9', '#4b2478'))
      + curls + p('M100,150 C72,152 40,160 26,184 L18,216 H182 L174,184 C160,160 128,152 100,150Z', `url(#${id}top)`, '#2c1250', 2.8) + p('M74,155 Q100,192 126,155 L132,162 Q100,206 68,162Z', '#ede0fa', '#6d4b96', 2)
      + neck(id, 124) + [-20, -12, -4, 4, 12, 20].map((dx) => c(100 + dx, 166 - Math.abs(dx) * 0.42, 4, '#fffaf0', 'stroke="#b9a98a" stroke-width="1.2"')).join('')
      + head({ id, skin, w: 36, jaw: 22, chin: 135 }) + c(62, 113, 4.4, '#37b37e', 'stroke="#f5c842" stroke-width="2"') + c(138, 113, 4.4, '#37b37e', 'stroke="#f5c842" stroke-width="2"')
      + curl(74, 52, 13) + curl(92, 46, 13) + curl(111, 47, 13) + curl(128, 54, 12) + p('M70,46 q4,-6 9,-4 M88,40 q5,-5 10,-2 M108,40 q5,-4 10,0', null, 'rgba(255,200,150,.6)', 2.6)
      + p('M101,102 Q105,110 99.5,111.6', null, 'rgba(170,88,56,.8)', 2)
      + face(mood, { lash: true, browW: 3.4, brow: '#5a2814', lip: '#c2314f', iris: '#3c2212' }) + blush(0.36) + (mood === 'angry' ? cross(140, 40, 0.9) : ''), id);
  }

  const DRAW = { ming, lian, bo, g1, g2, g3, g4 };
  let serial = 0;
  root.MJBusts = {
    ids: Object.keys(DRAW),
    moods: ['normal', 'happy', 'angry', 'smug', 'think'],
    svg(id, mood) { return (DRAW[id] || g1)(mood || 'normal', 'b' + (++serial)); },
  };
})(typeof window !== 'undefined' ? window : globalThis);
