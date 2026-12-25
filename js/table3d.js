/* ============================================================
   牌桌 — 用 canvas 畫一張有透視的麻將桌。
   桌面、四面牌山、別家立著的手牌、吃碰槓、牌河、骰子都在這裡畫;
   自己的手牌、按鈕、名牌是 DOM(ui.js),疊在上面。

   世界座標:x 向右、y 向上、z 往對家方向(離鏡頭越遠越大)。
   位置 pos:0 自己(下) 1 下家(右) 2 對家(上) 3 上家(左)。
   一張牌的姿勢 pose = { x, y, z, yaw, tilt, w, l, t }:
     yaw  = 牌主人的方向(pos × 90°)
     tilt = 0 正面朝上躺著 · 90 立著(正面朝主人) · 180 蓋著
   ============================================================ */
(function (root) {
  'use strict';
  const SIDE = 18, RING = 72;
  const RAD = Math.PI / 180;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const EASE = {
    linear: (t) => t,
    out: (t) => 1 - Math.pow(1 - t, 3),
    in: (t) => t * t,
    inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  };

  const FELTS = {                       // 桌布:中央色 / 外圈色 / 印花色
    red: { name: '棗紅', mid: '#a3423a', edge: '#5c1a18', print: 'rgba(255,214,170,.16)' },
    green: { name: '墨綠', mid: '#2c8061', edge: '#0f3d2f', print: 'rgba(214,255,226,.15)' },
    blue: { name: '寶藍', mid: '#2c6fa8', edge: '#0f2f55', print: 'rgba(214,236,255,.16)' },
  };
  const BLUE = [43, 142, 214], IVORY = [250, 247, 236];

  // ============================================================
  //  鏡頭:一點透視。近端 z=0 的比例是 S0(每單位幾 px),越遠越小
  // ============================================================
  const cam = { w: 0, h: 0, dpr: 1, cx: 0, hy: 0, S0: 1, B: 1, H: 1 };
  const scaleAt = (z) => cam.S0 * cam.B / (cam.B + z);
  function project(x, y, z) {
    const s = scaleAt(z);
    return [cam.cx + x * s, cam.hy + (cam.H - y) * s, s];
  }
  function unproject(sx, sy, y) {
    const s = (sy - cam.hy) / (cam.H - (y || 0));
    return [(sx - cam.cx) / s, y || 0, cam.S0 * cam.B / s - cam.B];
  }
  const zOfY = (sy, y) => unproject(cam.cx, sy, y)[2];

  let base = null, live = null, bctx = null, lctx = null, cache = null, cctx = null;
  let felt = 'red';
  let anchors = { rackTop: 0, bandTop: 0, w: 0, h: 0, safeL: 0, safeR: 0 };
  let geo = null;

  function fit() {
    if (!base) return;
    const w = anchors.w || root.innerWidth, h = anchors.h || root.innerHeight;
    const dpr = clamp(root.devicePixelRatio || 1, 1, 3);
    Object.assign(cam, { w, h, dpr });
    for (const c of [base, live, cache]) {
      const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
      if (c.style) { c.style.width = w + 'px'; c.style.height = h + 'px'; }
    }
    const usable = Math.max(200, w - anchors.safeL - anchors.safeR);
    const aspect = usable / h;
    const W = clamp(13.2 + aspect * 5.9, 20.6, 26.4);      // 桌寬(單位=一張牌的寬)
    const rackTop = anchors.rackTop || h * 0.76;
    const bandTop = anchors.bandTop || rackTop - h * 0.12;
    const yFar = clamp(h * 0.225, 62, 230);
    const E = rackTop - yFar;
    const ratio = 0.57;                                     // 桌子遠端寬 / 近端寬
    const D = 15;                                           // 桌深
    cam.cx = anchors.safeL + usable / 2;
    cam.S0 = usable * 1.07 / W;
    cam.B = D * ratio / (1 - ratio);
    cam.H = E / (cam.S0 * (1 - ratio));
    cam.hy = yFar - cam.H * scaleAt(D);
    geo = layoutGeo({ W, D, E, yFar, rackTop, bandTop, usable, left: anchors.safeL });
    paintTable();
    buildSprites();
    dirty = true;
    kick();
  }

  // ---- 各區的位置:先決定畫面上的高度,再換算回桌面的 z ------------
  function layoutGeo(g) {
    const hw = g.W / 2, y = (f) => g.yFar + g.E * f;
    const band = (y0, y1) => {                    // 畫面上 y0–y1 這一帶 → 桌面 z 中心與長度
      const far = zOfY(y0), near = zOfY(y1);
      return { z: (far + near) / 2, l: far - near };
    };
    const sAt = (sy) => scaleAt(zOfY(sy));
    const bottom = clamp((g.bandTop - 3 - g.yFar) / g.E, 0.55, 0.93);   // 牌只排到操作列上緣
    const o = Object.assign(g, {
      hw, y, band,
      tt: 0.32, wallW: 0.62, wallT: 0.29, wallL: 0.84,                   // 牌河牌厚、牌山
      xHand: hw - 0.74, xMeld: hw - 2.08, xWall: hw - 3.5, xRiver: hw - 4.12,
      sideY0: 0.045, sideY1: bottom,
      topHandZ: zOfY(y(0.046)), topWallZ: zOfY(y(0.138)), botWallZ: zOfY((g.bandTop + g.rackTop) / 2 + 4),
    });

    // 兩側牌河:一直行放幾張、放幾行,看高度夠不夠
    const sA = 0.15, sB = bottom - 0.012, sideL = 1.26;
    const mid = sAt(y((sA + sB) / 2)) * sideL, room = g.E * (sB - sA);
    const cells = clamp(Math.floor(room / (mid * 0.5)), 6, 10);
    o.sideL = sideL;
    o.sideCols = cells >= 9 ? 2 : 3;
    o.sideBand = [y(sA), y(sB)];
    o.cells = cells;
    o.sideCells = sideCellsOf(o, cells);

    // 上下牌河:剩下的寬度排得下幾張、兩排還三排
    const inner = o.xRiver - o.sideCols * sideL - 0.12;
    const y0 = y(0.195), y1 = y(bottom - 0.018), gap = clamp(g.E * 0.105, 18, 84);
    const topH = (y1 - y0 - gap) * 0.45, botH = (y1 - y0 - gap) * 0.55;
    const s0 = sAt(y0 + topH / 2), s1 = sAt(y1 - botH / 2);
    const rows = topH / (0.9 * s0 * 0.86) >= 3 ? 3 : 2;
    const perRow = rows === 3 ? clamp(Math.floor(2 * inner / 0.94), 6, 8) : clamp(Math.round(2 * inner / 0.92), 8, 10);
    const tw = Math.min(0.98, 2 * inner / perRow);
    const rowTop = Math.min(topH / rows, tw * s0 * 1.14), rowBot = Math.min(botH / rows, tw * s1 * 1.14);
    const cT = y0 + topH, cB = y1 - botH;                                 // 第 0 排都靠桌心
    Object.assign(o, { rows, perRow, tw });
    o.topRows = Array.from({ length: rows }, (_, i) => band(cT - rowTop * (i + 1), cT - rowTop * i));
    o.botRows = Array.from({ length: rows }, (_, i) => band(cB + rowBot * i, cB + rowBot * (i + 1)));
    o.printBand = [cT + o.tt * sAt(cT) + 1.5, cB - 1.5];                  // 上面那排牌的厚度會蓋到一點,往下讓
    o.center = zOfY((cT + cB) / 2);
    return o;
  }
  // 越近的格子越高,看起來才是同一種大小
  function sideCellsOf(o, n) {
    const [a, b] = o.sideBand, ys = [0];
    for (let i = 0; i < n; i++) ys.push(ys[i] + lerp(0.82, 1.18, n > 1 ? i / (n - 1) : 0));
    return Array.from({ length: n }, (_, i) => o.band(lerp(a, b, ys[i] / ys[n]), lerp(a, b, ys[i + 1] / ys[n])));
  }

  // ============================================================
  //  靜態桌面(只在尺寸或桌布改變時重畫)
  // ============================================================
  function poly(ctx, pts) {
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
  }
  function paintTable() {
    const ctx = bctx, g = geo;
    ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
    ctx.clearRect(0, 0, cam.w, cam.h);
    const zNear = -cam.B * 0.42, rim = 0.95, up = 0.42;
    const P = (x, y, z) => project(x, y, z);
    const outer = [P(-g.hw - rim, up, zNear), P(-g.hw - rim, up, g.D + rim * 0.9), P(g.hw + rim, up, g.D + rim * 0.9), P(g.hw + rim, up, zNear)];
    const inner = [P(-g.hw, 0, zNear), P(-g.hw, 0, g.D), P(g.hw, 0, g.D), P(g.hw, 0, zNear)];
    const lip = [P(-g.hw, up, zNear), P(-g.hw, up, g.D), P(g.hw, up, g.D), P(g.hw, up, zNear)];

    // 桌子落在地上的影子
    ctx.save();
    ctx.shadowColor = 'rgba(20,8,0,.55)'; ctx.shadowBlur = 26; ctx.shadowOffsetY = 10 * cam.dpr;
    poly(ctx, outer); ctx.fillStyle = '#3a1c0c'; ctx.fill();
    ctx.restore();

    // 木框
    const wood = ctx.createLinearGradient(0, outer[1][1], 0, cam.h);
    wood.addColorStop(0, '#d79a55'); wood.addColorStop(0.12, '#a9672c'); wood.addColorStop(1, '#6a3511');
    poly(ctx, outer); ctx.fillStyle = wood; ctx.fill();
    // 木紋:沿著框的方向幾條淡線
    ctx.save(); poly(ctx, outer); ctx.clip();
    ctx.lineWidth = 0.7;
    for (let i = 1; i < 7; i++) {
      const k = i / 7, r = rim * k;
      ctx.strokeStyle = i % 2 ? 'rgba(70,30,6,.28)' : 'rgba(255,214,150,.20)';
      const a = P(-g.hw - r, up, zNear), b = P(-g.hw - r, up, g.D + r * 0.9), c = P(g.hw + r, up, g.D + r * 0.9), d = P(g.hw + r, up, zNear);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.stroke();
    }
    ctx.restore();
    ctx.lineJoin = 'round';
    poly(ctx, outer); ctx.strokeStyle = 'rgba(255,226,170,.55)'; ctx.lineWidth = 1.1; ctx.stroke();

    // 桌布
    const F = FELTS[felt] || FELTS.red;
    const mid = P(0, 0, g.D * 0.42);
    const fg = ctx.createRadialGradient(mid[0], mid[1], 10, mid[0], mid[1], g.usable * 0.62);
    fg.addColorStop(0, F.mid); fg.addColorStop(1, F.edge);
    poly(ctx, lip); ctx.fillStyle = 'rgba(30,10,4,.85)'; ctx.fill();   // 框的內側陰影面
    poly(ctx, inner); ctx.fillStyle = fg; ctx.fill();
    ctx.save(); poly(ctx, inner); ctx.clip();
    weave(ctx, inner);
    printFelt(ctx, F);
    // 框投在桌布上的影子
    ctx.lineWidth = 9; ctx.strokeStyle = 'rgba(0,0,0,.20)'; poly(ctx, inner); ctx.stroke();
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.22)'; poly(ctx, inner); ctx.stroke();
    ctx.restore();
    // 金色內框線
    poly(ctx, lip); ctx.strokeStyle = 'rgba(240,196,98,.85)'; ctx.lineWidth = 1.3; ctx.stroke();

    // 遠端兩角的銅包角:外緣貼著木框,內緣是一道弧
    for (const side of [-1, 1]) {
      const X = (k) => side * (g.hw + k), Z = (k) => g.D + k * 0.9;
      const outerA = P(X(-1.15), up, Z(rim)), corner = P(X(rim), up, Z(rim)), outerB = P(X(rim), up, Z(-1.9));
      const innerB = P(X(0.03), up, Z(-1.75)), pit = P(X(0), up, Z(0)), innerA = P(X(-1.05), up, Z(0.03));
      const gg = ctx.createLinearGradient(corner[0], corner[1], pit[0], pit[1] + 14);
      gg.addColorStop(0, '#f6dc8e'); gg.addColorStop(0.5, '#c8922f'); gg.addColorStop(1, '#7d500f');
      ctx.beginPath();
      ctx.moveTo(outerA[0], outerA[1]); ctx.lineTo(corner[0], corner[1]); ctx.lineTo(outerB[0], outerB[1]);
      ctx.quadraticCurveTo(lerp(outerB[0], innerB[0], 0.6), lerp(outerB[1], innerB[1], 0.6) - 3, innerB[0], innerB[1]);
      ctx.lineTo(pit[0], pit[1]); ctx.lineTo(innerA[0], innerA[1]);
      ctx.quadraticCurveTo(lerp(outerA[0], innerA[0], 0.5), lerp(outerA[1], innerA[1], 0.5), outerA[0], outerA[1]);
      ctx.closePath(); ctx.fillStyle = gg; ctx.fill();
      ctx.strokeStyle = 'rgba(74,42,6,.75)'; ctx.lineWidth = 0.9; ctx.stroke();
      const a1 = P(X(-0.8), up, Z(rim * 0.72)), c1 = P(X(rim * 0.72), up, Z(rim * 0.72)), b1 = P(X(rim * 0.72), up, Z(-1.5));
      ctx.beginPath(); ctx.moveTo(a1[0], a1[1]); ctx.lineTo(c1[0], c1[1]); ctx.lineTo(b1[0], b1[1]);
      ctx.strokeStyle = 'rgba(255,246,208,.6)'; ctx.lineWidth = 0.9; ctx.stroke();
    }
  }
  // 絨布的細紋:固定亂數,重畫時長得一樣
  function weave(ctx, inner) {
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const y0 = inner[1][1], y1 = cam.h;
    ctx.fillStyle = 'rgba(255,255,255,.035)';
    for (let i = 0; i < 900; i++) ctx.fillRect(rnd() * cam.w, y0 + rnd() * (y1 - y0), 1.4, 0.7);
    ctx.fillStyle = 'rgba(0,0,0,.05)';
    for (let i = 0; i < 900; i++) ctx.fillRect(rnd() * cam.w, y0 + rnd() * (y1 - y0), 1.4, 0.7);
  }
  // 桌布中央的印花:一圈回紋 + 店名(逐列貼上去,才有透視)
  function printFelt(ctx, F) {
    const zc = geo.center, ring = (r, fn) => {
      ctx.beginPath();
      for (let i = 0; i <= 96; i++) {
        const q = i / 96 * Math.PI * 2, k = fn ? fn(i) : 0, p = project(Math.cos(q) * (r + k), 0, zc + Math.sin(q) * (r + k));
        if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]);
      }
      ctx.stroke();
    };
    ctx.strokeStyle = F.print; ctx.lineJoin = 'miter';
    ctx.lineWidth = 1.6; ring(4.7); ring(3.9);
    ctx.lineWidth = 1; ring(4.3, (i) => (i % 4 < 2 ? 0.2 : -0.2));
    const [y0, y1] = geo.printBand, S = 4;
    const src = document.createElement('canvas'); src.width = 640; src.height = 110;
    const c = src.getContext('2d');
    c.font = '700 84px "LXGW WenKai TC","Microsoft JhengHei",sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = F.print; c.fillText('該死的賭徒們', 320, 58);
    const zf = zOfY(y0), zn = zOfY(y1), half = 3.2;
    const n = Math.max(8, Math.round((y1 - y0) * S / 2));
    for (let i = 0; i < n; i++) {
      const sy = lerp(y0, y1, i / n), z = zOfY(sy), v = (zf - z) / (zf - zn), s = scaleAt(z);
      ctx.drawImage(src, 0, v * 110, 640, 110 / n + 0.5, cam.cx - half * s, sy, half * 2 * s, (y1 - y0) / n + 0.3);
    }
  }

  // ============================================================
  //  牌面圖:SVG 先轉成點陣圖,畫的時候才快、縮小才清楚
  // ============================================================
  const CODES = [];
  for (const s of 'mps') for (let n = 1; n <= 9; n++) CODES.push(s + n);
  for (let n = 1; n <= 7; n++) CODES.push('z' + n);
  for (let n = 1; n <= 8; n++) CODES.push('f' + n);
  const images = {}, sprites = {};
  let spriteW = 0;
  function loadImages() {
    CODES.forEach((code) => {
      const img = new Image();
      img.onload = () => { images[code] = img; sprites[code] = null; rasterize(code); dirty = true; kick(); };
      img.src = root.MJArt.url(code);
    });
  }
  function buildSprites() {
    const want = Math.ceil(cam.S0 * 1.15 * cam.dpr);
    if (Math.abs(want - spriteW) < 6) return;
    spriteW = want;
    CODES.forEach((code) => { sprites[code] = null; rasterize(code); });
  }
  function rasterize(code) {
    if (!images[code] || !spriteW) return;
    const c = document.createElement('canvas');
    c.width = spriteW; c.height = Math.round(spriteW * 1.43);
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(images[code], 0, 0, c.width, c.height);
    sprites[code] = c;
  }

  // ============================================================
  //  畫一張牌
  // ============================================================
  const css = (c, k) => 'rgb(' + Math.round(clamp(c[0] * k, 0, 255)) + ',' + Math.round(clamp(c[1] * k, 0, 255)) + ',' + Math.round(clamp(c[2] * k, 0, 255)) + ')';
  const shadeCache = new Map();
  function paint(color, shade) {
    const key = (color === BLUE ? 1000 : 0) + Math.round(shade * 100);
    let v = shadeCache.get(key);
    if (!v) { v = css(color, shade); shadeCache.set(key, v); }
    return v;
  }
  function roundPoly(ctx, a, b, c, d, r) {
    // 四邊形,四角小圓角
    const pts = [a, b, c, d];
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const p0 = pts[(i + 3) & 3], p1 = pts[i], p2 = pts[(i + 1) & 3];
      const d1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1, d2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) || 1;
      const k1 = Math.min(0.45, r / d1), k2 = Math.min(0.45, r / d2);
      const ax = lerp(p1[0], p0[0], k1), ay = lerp(p1[1], p0[1], k1);
      const bx = lerp(p1[0], p2[0], k2), by = lerp(p1[1], p2[1], k2);
      if (i) ctx.lineTo(ax, ay); else ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo(p1[0], p1[1], bx, by);
    }
    ctx.closePath();
  }

  function basis(pose) {
    const a = pose.yaw * RAD, k = pose.tilt * RAD;
    const f = [-Math.sin(a), 0, Math.cos(a)], u = [Math.cos(a), 0, Math.sin(a)];
    const ck = Math.cos(k), sk = Math.sin(k);
    return { u, v: [ck * f[0], sk, ck * f[2]], n: [-sk * f[0], ck, -sk * f[2]] };
  }

  function drawTile(ctx, o, pose) {
    const { u, v, n } = basis(pose);
    const hu = pose.w / 2, hv = pose.l / 2, hn = pose.t / 2;
    const cx = pose.x, cy = pose.y, cz = pose.z;
    const pt = (a, b, c) => project(
      cx + u[0] * a + v[0] * b + n[0] * c,
      cy + u[1] * a + v[1] * b + n[1] * c,
      cz + u[2] * a + v[2] * b + n[2] * c);
    const seen = (N, h) => {                       // 這一面朝不朝鏡頭
      const px = cx + N[0] * h, py = cy + N[1] * h, pz = cz + N[2] * h;
      return N[0] * -px + N[1] * (cam.H - py) + N[2] * (-cam.B - pz) > 0;
    };
    const light = (N) => 0.80 + 0.20 * Math.max(0, N[1]) + 0.07 * Math.max(0, -N[2]) - 0.05 * Math.abs(N[0]);
    const neg = (N) => [-N[0], -N[1], -N[2]];
    const seam = -hn + pose.t * 0.42;              // 藍背 / 象牙面 的分界
    const px = scaleAt(cz) * pose.w, r = clamp(px * 0.10, 0.8, 5);
    const line = 'rgba(12,42,70,.42)';
    ctx.lineWidth = clamp(px * 0.018, 0.4, 1.1);

    const sideFace = (N, h, along) => {
      if (!seen(N, h)) return;
      const k = light(N);
      const at = along === 'u'
        ? (b, c) => pt(h * Math.sign(N[0] * u[0] + N[1] * u[1] + N[2] * u[2]), b, c)
        : (b, c) => pt(b, h * Math.sign(N[0] * v[0] + N[1] * v[1] + N[2] * v[2]), c);
      const e = along === 'u' ? hv : hu;
      roundPoly(ctx, at(-e, -hn), at(e, -hn), at(e, hn), at(-e, hn), r * 0.7);
      ctx.fillStyle = paint(IVORY, k * 0.97); ctx.fill(); ctx.strokeStyle = line; ctx.stroke();
      roundPoly(ctx, at(-e, -hn), at(e, -hn), at(e, seam), at(-e, seam), r * 0.5);
      ctx.fillStyle = paint(BLUE, k); ctx.fill();
    };
    sideFace(u, hu, 'u'); sideFace(neg(u), hu, 'u');
    sideFace(v, hv, 'v'); sideFace(neg(v), hv, 'v');

    if (seen(n, hn)) {                             // 正面
      const a = pt(-hu, hv, hn), b = pt(hu, hv, hn), c = pt(hu, -hv, hn), d = pt(-hu, -hv, hn);
      const k = light(n) + 0.02;
      roundPoly(ctx, a, b, c, d, r);
      ctx.fillStyle = paint(IVORY, k); ctx.fill(); ctx.strokeStyle = line; ctx.stroke();
      const img = o.face && sprites[o.face];
      if (img) {
        const m = 0.075;                           // 牌面留邊
        const ux = ((b[0] - a[0]) + (c[0] - d[0])) / 2, uy = ((b[1] - a[1]) + (c[1] - d[1])) / 2;
        const vx = ((d[0] - a[0]) + (c[0] - b[0])) / 2, vy = ((d[1] - a[1]) + (c[1] - b[1])) / 2;
        const mx = (a[0] + b[0] + c[0] + d[0]) / 4, my = (a[1] + b[1] + c[1] + d[1]) / 4;
        ctx.save();
        ctx.transform(ux / img.width, uy / img.width, vx / img.height, vy / img.height, mx - (ux + vx) / 2, my - (uy + vy) / 2);
        ctx.drawImage(img, img.width * m, img.height * m, img.width * (1 - 2 * m), img.height * (1 - 2 * m));
        ctx.restore();
      }
      if (o.glow) {
        roundPoly(ctx, a, b, c, d, r);
        ctx.save();
        ctx.lineWidth = clamp(px * 0.09, 1.6, 4); ctx.strokeStyle = '#ffd24c';
        ctx.shadowColor = 'rgba(255,196,40,.95)'; ctx.shadowBlur = 9 * cam.dpr; ctx.stroke();
        ctx.restore();
      }
    } else if (seen(neg(n), hn)) {                 // 牌背
      const a = pt(-hu, hv, -hn), b = pt(hu, hv, -hn), c = pt(hu, -hv, -hn), d = pt(-hu, -hv, -hn);
      const k = light(neg(n));
      roundPoly(ctx, a, b, c, d, r);
      ctx.fillStyle = o.lit ? '#ffd766' : paint(BLUE, k * 1.06); ctx.fill(); ctx.strokeStyle = line; ctx.stroke();
      // 一道高光,看起來是光滑的牌背
      const hi = (p, q, t) => [lerp(p[0], q[0], t), lerp(p[1], q[1], t)];
      const top = a[1] < d[1] ? [a, b, c, d] : [d, c, b, a];
      ctx.beginPath();
      const s1 = hi(top[0], top[1], 0.12), s2 = hi(top[0], top[1], 0.88);
      const e1 = hi(hi(top[0], top[1], 0.12), hi(top[3], top[2], 0.12), 0.16), e2 = hi(hi(top[0], top[1], 0.88), hi(top[3], top[2], 0.88), 0.16);
      ctx.moveTo((s1[0] + e1[0]) / 2, (s1[1] + e1[1]) / 2); ctx.lineTo((s2[0] + e2[0]) / 2, (s2[1] + e2[1]) / 2);
      ctx.strokeStyle = 'rgba(255,255,255,.38)'; ctx.lineWidth = clamp(px * 0.05, 0.6, 2.4); ctx.lineCap = 'round'; ctx.stroke();
    }
  }

  // 影子:牌在桌面上的投影,往右下偏一點
  function drawShadow(ctx, pose, strength) {
    const { u, v, n } = basis(pose);
    const ext = (k) => Math.abs(u[k]) * pose.w / 2 + Math.abs(v[k]) * pose.l / 2 + Math.abs(n[k]) * pose.t / 2;
    const ex = ext(0), ez = ext(2), h = Math.max(0, pose.y - ext(1));
    const g = 0.07 + h * 0.10, dx = 0.10 + h * 0.18, dz = -0.12 - h * 0.12;
    const a = (strength || 0.24) / (1 + h * 0.5);
    const p = (sx, sz) => project(pose.x + dx + sx * (ex + g), 0, pose.z + dz + sz * (ez + g));
    roundPoly(ctx, p(-1, 1), p(1, 1), p(1, -1), p(-1, -1), 4);
    ctx.fillStyle = 'rgba(0,0,0,' + a.toFixed(3) + ')'; ctx.fill();
  }

  // ============================================================
  //  骰子
  // ============================================================
  const PIPS = {
    1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]],
    4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
    6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
  };
  // 骰面:±X ±Y ±Z,對面相加 = 7
  const DIE_FACES = [[[0, 1, 0], 1], [[0, -1, 0], 6], [[1, 0, 0], 2], [[-1, 0, 0], 5], [[0, 0, 1], 3], [[0, 0, -1], 4]];
  const mul = (m, v) => [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  const mat = (a, b) => {
    const r = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]);
    return r;
  };
  const rot = (axis, t) => {
    const c = Math.cos(t), s = Math.sin(t);
    if (axis === 0) return [1, 0, 0, 0, c, -s, 0, s, c];
    if (axis === 1) return [c, 0, s, 0, 1, 0, -s, 0, c];
    return [c, -s, 0, s, c, 0, 0, 0, 1];
  };
  // 把點數 n 轉到上面
  const UP = {
    1: rot(0, 0), 6: rot(0, Math.PI), 2: rot(2, Math.PI / 2), 5: rot(2, -Math.PI / 2), 3: rot(0, -Math.PI / 2), 4: rot(0, Math.PI / 2),
  };
  function drawDie(ctx, d) {
    const h = d.size / 2;
    const corner = (N, A, B, a, b) => project(d.x + (N[0] + A[0] * a + B[0] * b) * h, d.y + (N[1] + A[1] * a + B[1] * b) * h, d.z + (N[2] + A[2] * a + B[2] * b) * h);
    for (const [axis, pips] of DIE_FACES) {
      const N = mul(d.m, axis);
      const px = d.x + N[0] * h, py = d.y + N[1] * h, pz = d.z + N[2] * h;
      if (N[0] * -px + N[1] * (cam.H - py) + N[2] * (-cam.B - pz) <= 0) continue;
      const t1 = axis[0] ? [0, 1, 0] : [1, 0, 0];
      const A = mul(d.m, t1);
      const B = [N[1] * A[2] - N[2] * A[1], N[2] * A[0] - N[0] * A[2], N[0] * A[1] - N[1] * A[0]];
      const k = 0.82 + 0.18 * Math.max(0, N[1]) - 0.06 * Math.abs(N[0]);
      const s = scaleAt(d.z) * d.size;
      roundPoly(ctx, corner(N, A, B, -1, -1), corner(N, A, B, 1, -1), corner(N, A, B, 1, 1), corner(N, A, B, -1, 1), s * 0.14);
      ctx.fillStyle = css([255, 253, 246], k); ctx.fill();
      ctx.strokeStyle = 'rgba(60,40,20,.35)'; ctx.lineWidth = 0.7; ctx.stroke();
      const red = pips === 1 || pips === 4, rad = pips === 1 ? 0.34 : 0.19;
      ctx.fillStyle = red ? '#d3202c' : '#1b2a55';
      for (const [a, b] of PIPS[pips]) {
        ctx.beginPath();
        for (let i = 0; i < 12; i++) {
          const q = i / 12 * Math.PI * 2;
          const p = corner(N, A, B, a * 0.5 + Math.cos(q) * rad, b * 0.5 + Math.sin(q) * rad);
          if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]);
        }
        ctx.closePath(); ctx.fill();
      }
    }
  }
  const spin = (ax, ang) => {                        // 繞任意軸轉
    const [x, y, z] = ax, c = Math.cos(ang), n = Math.sin(ang), k = 1 - c;
    return [c + x * x * k, x * y * k - z * n, x * z * k + y * n, y * x * k + z * n, c + y * y * k, y * z * k - x * n, z * x * k - y * n, z * y * k + x * n, c + z * z * k];
  };
  // fromPos = 誰丟的(螢幕方位)。回傳 Promise,停穩時完成
  function throwDice(values, fromPos, opt) {
    opt = opt || {};
    const g = geo, rnd = Math.random, size = opt.size || 0.98, zc = opt.z == null ? g.center : opt.z;
    const start = [[0, -1.5], [g.hw - 1.6, zc], [0, g.D - 0.6], [-(g.hw - 1.6), zc]][fromPos || 0];
    const spots = [[-1.35, 0.35], [0.1, -0.75], [1.4, 0.45]];
    return new Promise((resolve) => {
      let left = values.length;
      dice = values.map((v, i) => {
        const ex = spots[i][0] + (rnd() - 0.5) * 0.5, ez = zc + spots[i][1] * 1.5 + (rnd() - 0.5) * 0.5;
        const sx = start[0] + (rnd() - 0.5) * 1.2, sz = start[1] + (rnd() - 0.5) * 1.2;
        const dx = ex - sx, dz = ez - sz, len = Math.hypot(dx, dz) || 1;
        const axis = [dz / len, 0, -dx / len], end = mat(rot(1, rnd() * 6.28), UP[v]);
        const total = (2.2 + rnd() * 0.8) * Math.PI * 2, t0 = clock + i * 55, dur = 1050 + i * 130 + rnd() * 90;
        const d = { x: sx, y: size / 2, z: sz, size, m: end, v, hits: 0 };
        d.land = () => {
          d.x = ex; d.y = size / 2; d.z = ez; d.m = end; d.tick = null; d.land = null;
          if (--left === 0) resolve();
        };
        d.tick = (now) => {
          const t = clamp((now - t0) / dur, 0, 1), e = 1 - Math.pow(1 - t, 2.1);
          if (t >= 1) { d.land(); return false; }
          d.x = lerp(sx, ex, e); d.z = lerp(sz, ez, e);
          const hop = Math.abs(Math.cos(t * Math.PI * 2.5));
          d.y = size / 2 + hop * Math.pow(1 - t, 1.5) * 2.3;
          const beat = Math.floor(t * 2.5 + 0.5);
          if (beat > d.hits) { d.hits = beat; if (opt.onBounce) opt.onBounce(i, beat); }
          d.m = mat(spin(axis, -total * (1 - e)), end);
          return true;
        };
        return d;
      });
      kick();
    });
  }
  function shadowDie(ctx, d) {
    const p = project(d.x + 0.12, 0, d.z - 0.1), s = p[2] * d.size * 0.62, hgt = Math.max(0, d.y - d.size / 2);
    ctx.beginPath(); ctx.ellipse(p[0], p[1], s * (1 + hgt * 0.25), s * 0.45 * (1 + hgt * 0.25), 0, 0, 7);
    ctx.fillStyle = 'rgba(0,0,0,' + (0.32 / (1 + hgt)).toFixed(3) + ')'; ctx.fill();
  }

  // ============================================================
  //  場景:key → { face, pose, tw, hide, glow }
  // ============================================================
  const tiles = new Map();
  let dice = [];
  let clock = 0, speed = 1, last = 0, running = false, dirty = true, hiddenTimer = null;
  const waits = [];

  function set(key, face, pose, extra) {
    const o = Object.assign({ face: face || null, pose, tw: null, hide: false, glow: false }, extra);
    tiles.set(key, o); dirty = true; return o;
  }
  // 從 from 移到 opt.to(或 o.pose);delay 之前停在 from(wait:false = 先不顯示)。
  // opt.next = 接著的下一段 { to, dur, delay, … };opt.done = 整段走完
  function tween(o, from, opt) {
    opt = opt || {};
    if (opt.to) o.pose = opt.to;
    if (opt.face !== undefined) o.face = opt.face;
    o.tw = {
      from: from || o.pose, to: o.pose, t0: clock + (opt.delay || 0), dur: Math.max(1, opt.dur == null ? 240 : opt.dur),
      arc: opt.arc || 0, ease: EASE[opt.ease || 'inOut'], wait: opt.wait !== false, next: opt.next || null, done: opt.done || null,
      start: opt.start || null,
    };
    dirty = true; kick();
    return o;
  }
  function endTween(o) {
    const tw = o.tw; o.tw = null; dirty = true;
    if (tw.next) tween(o, o.pose, tw.next);
    if (tw.done) tw.done(o);
  }
  // 臨時的牌(飛到定位就消失,由 DOM 或桌上原本那張接手)
  let temp = 0;
  function fly(face, from, legs) {
    const key = 'tmp' + (++temp), o = set(key, face, from, {});
    const chain = legs.slice(), last = chain[chain.length - 1];
    const done = last.done;
    last.done = () => { tiles.delete(key); dirty = true; if (done) done(); };
    for (let i = chain.length - 2; i >= 0; i--) chain[i].next = chain[i + 1];
    tween(o, from, chain[0]);
    return o;
  }
  // 全部直接到終點:下一個畫面提早來、或按了跳過
  function settle() {
    for (let guard = 0; guard < 12; guard++) {
      const moving = [...tiles.values()].filter((o) => o.tw);
      if (!moving.length) break;
      moving.forEach((o) => { if (o.tw) { if (o.tw.start) { o.tw.start(); o.tw.start = null; } endTween(o); } });
    }
    dice.forEach((d) => { if (d.land) d.land(); });
    dirty = true;
    const list = waits.splice(0); list.forEach((w) => w.res());
    kick();
  }
  const mix = (a, b, t) => {
    let dy = b.yaw - a.yaw; dy -= Math.round(dy / 360) * 360;
    return {
      x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), yaw: a.yaw + dy * t, tilt: lerp(a.tilt, b.tilt, t),
      w: lerp(a.w, b.w, t), l: lerp(a.l, b.l, t), t: lerp(a.t, b.t, t),
    };
  };
  function wait(ms) {
    return new Promise((res) => { waits.push({ at: clock + ms, res }); kick(); });
  }
  const drawOrder = (a, b) => (b.p.z - a.p.z) || (a.p.y - b.p.y) || (Math.abs(b.p.x) - Math.abs(a.p.x));

  function rebuildCache() {
    const list = [];
    for (const o of tiles.values()) {
      if (o.hide) continue;
      if (o.tw) { if (!o.tw.on && o.tw.wait) list.push({ o, p: o.tw.from }); continue; }
      list.push({ o, p: o.pose });
    }
    list.sort(drawOrder);
    cctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
    cctx.clearRect(0, 0, cam.w, cam.h);
    list.forEach((e) => drawShadow(cctx, e.p));
    list.forEach((e) => drawTile(cctx, e.o, e.p));
    dirty = false;
  }
  function frame() {
    const moving = []; let active = false;
    for (const o of [...tiles.values()]) {
      const tw = o.tw; if (!tw) continue;
      if (clock >= tw.t0 + tw.dur) {
        if (tw.start) { tw.start(); tw.start = null; }
        endTween(o); active = true; continue;
      }
      active = true;
      if (clock < tw.t0) continue;
      if (!tw.on) { tw.on = true; dirty = true; if (tw.start) { tw.start(); tw.start = null; } }
      const k = clamp((clock - tw.t0) / tw.dur, 0, 1), e = tw.ease(k), p = mix(tw.from, tw.to, e);
      p.y += Math.sin(Math.PI * k) * tw.arc;
      if (!o.hide) moving.push({ o, p });
    }
    for (const d of dice) if (d.tick) { if (d.tick(clock)) active = true; else d.tick = null; }
    if (dirty) rebuildCache();
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, live.width, live.height);
    lctx.drawImage(cache, 0, 0);
    lctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
    moving.sort(drawOrder);
    moving.forEach((e) => drawShadow(lctx, e.p, 0.2));
    if (dice.length) {
      const ds = dice.slice().sort((a, b) => b.z - a.z);
      ds.forEach((d) => shadowDie(lctx, d)); ds.forEach((d) => drawDie(lctx, d));
    }
    moving.forEach((e) => drawTile(lctx, e.o, e.p));
    for (let i = waits.length - 1; i >= 0; i--) if (clock >= waits[i].at) { const w = waits.splice(i, 1)[0]; w.res(); }
    return active || waits.length > 0;
  }
  // 時鐘:畫面看得到時跟著 rAF 走;分頁在背景時改用計時器,牌局才不會停住
  function step(ts) {
    const dt = last ? Math.min(ts - last, document.hidden ? 5000 : 60) : 16;
    last = ts;
    clock += dt * speed;
    if (frame()) schedule(); else { running = false; last = 0; }
  }
  function schedule() {
    if (document.hidden) hiddenTimer = setTimeout(() => step(performance.now()), 200);
    else requestAnimationFrame(step);
  }
  function kick() {
    if (!live || running) return;
    running = true; last = 0; schedule();
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => { if (running && document.hidden && !hiddenTimer) { hiddenTimer = setTimeout(() => step(performance.now()), 200); } });
  }

  // ============================================================
  //  各種牌的位置
  // ============================================================
  // 牌山:ring index k(順時針,從座位 0 的右手邊第一墩起)、layer 0 下 1 上
  function wallPose(mySeat, k, layer, gap) {
    const g = geo, seat = (4 - Math.floor(k / SIDE)) & 3, i = k % SIDE, pos = (seat - mySeat + 4) & 3;
    const y = g.wallT * (layer + 0.5) + layer * 0.02, common = { y, tilt: 180, t: g.wallT };
    const half = (SIDE - 1) / 2, shift = gap || 0;
    if (pos === 0) return Object.assign(common, { x: (half - i) * g.wallW - shift, z: g.botWallZ, yaw: 0, w: g.wallW * 0.98, l: g.wallL });
    if (pos === 2) return Object.assign(common, { x: (i - half) * g.wallW + shift, z: g.topWallZ, yaw: 180, w: g.wallW * 0.98, l: g.wallL * 1.15 });
    const z0 = zOfY(g.y(g.sideY1 - 0.01)), z1 = zOfY(g.y(0.095)), dz = (z1 - z0) / SIDE;
    const z = pos === 3 ? z0 + (i + 0.5) * dz + shift : z1 - (i + 0.5) * dz - shift;
    return Object.assign(common, { x: (pos === 1 ? 1 : -1) * g.xWall, z, yaw: pos * 90, w: dz * 0.98, l: g.wallL * 0.9 });
  }

  // 每一家面前擺了什麼:side = { n 立著幾張, drawn 最後一張是不是剛摸的, m 幾組吃碰槓, f 幾張花 }
  // 對家(上)那一排:左邊立著的手牌,再來吃碰槓,最右邊是花
  function topRow(side) {
    const g = geo, hw = 0.98, mw = 1.12, gapM = 0.28, gapD = 0.35, gap = 0.5;
    const handLen = side.n * hw + (side.drawn ? gapD : 0);
    const meldLen = side.m ? gap + side.m * (3 * mw + gapM) : 0;
    const len = handLen + meldLen + (side.f ? gap - (side.m ? gapM : 0) + side.f * mw : 0);
    const k = Math.min(1, 2 * (g.hw - 1.6) / len), x0 = -len * k / 2;
    return { k, hw, mw, gapM, gapD, x0, meldX: x0 + (handLen + gap) * k, flowerX: x0 + (len - side.f * mw) * k };
  }
  function handPose(pos, i, side) {
    const g = geo, t = 0.5, h = 1.36, { n, drawn } = side;
    if (pos === 2) {
      const r = topRow(side);
      // 剛摸的牌在他的右手邊(我們的左邊),隔開一點
      const off = drawn ? (i === n - 1 ? 0.5 : i + 1 + 0.5) * r.hw + (i === n - 1 ? 0 : r.gapD) : (i + 0.5) * r.hw;
      return { x: r.x0 + off * r.k, y: h / 2, z: g.topHandZ, yaw: 180, tilt: 90, w: r.hw * r.k, l: h, t };
    }
    const s = sideRail(side);
    const slot = drawn && i === n - 1 ? null : i;
    // 手牌從遠端排過來;剛摸的牌放在他的右手邊(下家=遠端,上家=近端)
    let z;
    const base0 = pos === 1 && drawn ? s.gap + s.dz : 0;
    if (slot == null) z = pos === 1 ? s.zFar - s.dz * 0.5 : s.zFar - s.dz * (n - 0.5) - s.gap;
    else z = s.zFar - base0 - s.dz * (slot + 0.5);
    return { x: (pos === 1 ? 1 : -1) * g.xHand, y: h * 0.47, z, yaw: pos * 90, tilt: 90, w: s.dz * 0.97, l: h * 0.94, t };
  }
  // 兩側有兩行:外面那行手牌在遠端、吃碰槓在近端(離我們近、看得清楚);
  // 裡面那行(手牌前面)從近端排起,先放外面放不下的吃碰槓,再放花
  function sideRail(side) {
    const g = geo, top = g.y(g.sideY0), bottom = g.y(g.sideY1), { n, m, f, drawn } = side;
    const minHand = Math.max(n, 17 - 3 * m) * g.E * 0.031;                  // 立牌最少要的高度(照剛摸牌時的張數算,摸打之間才不會跳)
    const roomA = bottom - top - minHand - 4, roomB = bottom - top - g.E * 0.048, gapF = 4;     // 裡面那行的遠端讓開對家的牌
    const full = Math.min(g.E * 0.079, 1.3 * scaleAt(zOfY(g.y(0.5))) * 0.6);                    // 一張側躺的牌在畫面上的高度
    // 幾組放外面、幾組放裡面:挑牌可以畫最大的那一種
    let inA = 0, need = 0;
    for (let a = m; a >= 0; a--) {
      const b = m - a, needA = a ? (roomA / a - 3) / 3 : full, needB = b || f ? (roomB - b * 3 - (b && f ? gapF : 0)) / (b * 3 + f) : full;
      const size = Math.min(full, needA, needB);
      if (size > need + 0.01) { inA = a; need = size; }
    }
    const meldH = need * 3 + 3;                                             // 一組的高度
    const zFar = zOfY(top), gap = 0.25;
    const handBottom = bottom - inA * meldH - (inA ? 3 : 0);
    const span = zFar - zOfY(Math.max(top + minHand, handBottom)) - (drawn ? gap : 0);
    return { zFar, dz: Math.min(span / Math.max(1, n), 0.92), gap, inA, meldH, need, bottom, flowerY: bottom - (m - inA) * meldH - (m - inA ? gapF : 0) };
  }
  // 兩側躺著的一張牌:畫面上從 y1 往遠端佔 need 高
  function sideFlat(pos, y1, need, x, y) {
    const b = geo.band(y1 - need, y1);
    return { x: (pos === 1 ? 1 : -1) * x, y, z: b.z, yaw: pos * 90, tilt: 0, w: b.l * 0.98, l: 1.3, t: geo.tt };
  }
  function meldPose(pos, mi, ti, side, kong4) {
    const g = geo, t = g.tt, y = t / 2 + (kong4 ? t : 0);
    if (pos === 2) {
      const r = topRow(side);
      const x = r.meldX + (mi * (3 * r.mw + r.gapM) + (ti + 0.5) * r.mw) * r.k;
      return { x, y: y + 0.52 + (kong4 ? 0.1 : 0), z: g.topHandZ + 0.2 - (kong4 ? 0.25 : 0), yaw: 0, tilt: 38, w: r.mw * r.k * 0.98, l: 1.5 * r.k + 0.1, t };
    }
    const s = sideRail(side);
    const lane = mi < s.inA ? 0 : 1, row = lane ? mi - s.inA : mi;
    const a = pos === 1 ? ti : 2 - ti;                                      // 牌序:照主人的左到右
    return sideFlat(pos, s.bottom - row * s.meldH - a * s.need, s.need, lane ? g.xMeld : g.xHand, y);
  }
  // 花:亮開來擺在每個人面前,挨著他的吃碰槓。自己的在手牌左前方,從自己這面牌山的左端往左排(離上家的牌遠一點,才不會看錯是誰的)
  function flowerPose(pos, i, side) {
    const g = geo, t = g.tt, y = t / 2;
    if (pos === 0) {
      const y1 = g.rackTop - (g.rackTop - g.bandTop) * 0.14, sc = scaleAt(zOfY(y1));             // 手牌上緣留一點空
      const b = g.band(g.bandTop + t * sc, y1), high = y1 - g.bandTop - t * sc;
      const x0 = (g.left + 12 - cam.cx) / sc, x1 = -(SIDE / 2) * g.wallW - 0.4;                 // 螢幕左邊界、牌山的左端
      const w = Math.min(1.12, high / (1.06 * scaleAt(b.z)), (x1 - x0) / side.f);
      return { x: x1 - (i + 0.5) * w, y, z: b.z, yaw: 0, tilt: 0, w: w * 0.98, l: b.l, t };
    }
    if (pos === 2) {
      const r = topRow(side);
      return { x: r.flowerX + (i + 0.5) * r.mw * r.k, y: y + 0.52, z: g.topHandZ + 0.2, yaw: 0, tilt: 38, w: r.mw * r.k * 0.98, l: 1.5 * r.k + 0.1, t };
    }
    const s = sideRail(side);
    return sideFlat(pos, s.flowerY - i * s.need, s.need, g.xMeld, y);
  }
  // 自己的花在畫面上的右緣(提示文字排在它右邊)
  function flowersEnd() {
    const p = flowerPose(0, 0, { f: 1 });
    return project(p.x + p.w / 2, 0, p.z + p.l / 2)[0];
  }
  function riverPose(pos, i, count) {
    const g = geo, t = g.tt, y = t / 2;
    if (pos === 0 || pos === 2) {
      const cap = g.perRow * g.rows, per = count > cap ? Math.ceil(count / g.rows) : g.perRow;
      const row = Math.min(g.rows - 1, Math.floor(i / per)), col = i - row * per;
      const w = g.tw * g.perRow / Math.max(per, g.perRow), b = (pos === 0 ? g.botRows : g.topRows)[row];
      const s = pos === 0 ? 1 : -1;
      // 對家的牌也轉正給我們看,但從他的左手邊(我們的右邊)開始排
      return { x: s * (col - (per - 1) / 2) * w, y, z: b.z, yaw: 0, tilt: 0, w: w * 0.98, l: b.l * 0.985, t };
    }
    const cols = g.sideCols, n = Math.max(g.cells, Math.ceil(count / cols));
    const list = n === g.cells ? g.sideCells : sideCellsOf(g, n);
    const col = Math.floor(i / n), row = i % n;
    const cell = list[pos === 1 ? n - 1 - row : row];                       // 從主人的左手邊開始
    const x = g.xRiver - g.sideL * (cols - 1 - col + 0.5) - 0.02;            // 第 0 行靠桌心
    return { x: (pos === 1 ? 1 : -1) * x, y, z: cell.z, yaw: pos * 90, tilt: 0, w: cell.l * 0.98, l: g.sideL * 0.98, t };
  }
  // 畫面上某個 DOM 元素(自己的手牌)的位置 → 一張立牌的姿勢
  function screenPose(rect, tilt, yaw) {
    const cx = rect.left + rect.width / 2, bottom = rect.top + rect.height;
    const p = unproject(cx, bottom, 0), s = scaleAt(p[2]);
    const w = rect.width / s, l = rect.height / s;
    return { x: p[0], y: l / 2, z: p[2], yaw: yaw || 0, tilt: tilt == null ? 90 : tilt, w, l, t: Math.min(0.5, w * 0.4) };
  }

  // ============================================================
  //  把一個 view 變成整桌的牌
  // ============================================================
  // 攤牌時的位置:兩側分兩行(從近端排起),對家一整排
  function openPose(pos, i, total) {
    const g = geo, t = g.tt;
    if (pos === 2) {
      const w = Math.min(1.12, 2 * (g.hw - 1.6) / total);
      return { x: (i - (total - 1) / 2) * w, y: 0.68, z: g.topHandZ + 0.2, yaw: 0, tilt: 38, w: w * 0.98, l: 1.6 * Math.min(1, w + 0.1), t };
    }
    const top = g.y(g.sideY0 + 0.03), bottom = g.y(g.sideY1), rows = Math.max(9, Math.ceil(total / 2));
    const need = (bottom - top) / rows, lane = Math.floor(i / rows), row = i % rows;
    const b = g.band(bottom - (row + 1) * need, bottom - row * need);
    return { x: (pos === 1 ? 1 : -1) * (lane ? g.xMeld : g.xHand), y: t / 2, z: b.z, yaw: pos * 90, tilt: 0, w: b.l * 0.98, l: 1.3, t };
  }
  const wallKey = (open, n) => {                     // 第 n 張要拿的牌在哪一墩、上層還是下層
    const s = n >> 1;
    return 'w' + ((open + s) % RING) + ':' + (n & 1 ? 0 : 1);
  };
  // 牌尾先拿上面那張,再拿下面那張
  const tailIndex = (b) => { const s = RING - 1 - (b >> 1); return 2 * s + (b & 1); };

  function layoutView(v) {
    const out = new Map(), my = v.mySeat || 0;
    const put = (key, face, pose, extra) => out.set(key, Object.assign({ face, pose }, extra));
    const front = v.wallFront || 0, back = v.wallBack || 0, open = v.wallOpen || 0;
    const gone = new Set();
    for (let n = 0; n < front; n++) gone.add(wallKey(open, n));
    for (let b = 0; b < back; b++) gone.add(wallKey(open, tailIndex(b)));
    for (let k = 0; k < RING; k++) for (let layer = 0; layer < 2; layer++) {
      const key = 'w' + k + ':' + layer;
      if (!gone.has(key)) put(key, null, wallPose(my, k, layer));
    }
    for (let p = 0; p < 4; p++) {
      const pos = (p - my + 4) & 3, pl = v.players[p];
      const melds = pl.melds || [], flowers = pl.flowers || [], n = pl.handCount || 0;
      const side = { n, drawn: n % 3 === 2, m: melds.length, f: flowers.length };
      const shown = v.reveal && v.reveal[p];
      if (pos !== 0 && shown) {                      // 攤牌:吃碰槓、手牌、胡的那張,最後是花
        const hand = shown.hand || [];
        const total = melds.length * 3 + hand.length + (shown.win ? 1 : 0);
        const gapF = pos === 2 && side.f ? 0.45 : 0, all = total + gapF + side.f;
        let i = 0;
        // 兩側從近端排起:下家的左手邊在近端,上家的左手邊在遠端
        const at = (k) => openPose(pos, pos === 3 ? total - 1 - k : k, all);
        melds.forEach((m, mi) => {
          const list = m.tiles && m.tiles.length ? m.tiles : [null, null, null, null];
          list.forEach((t, ti) => {
            const base = i + (ti === 3 ? 1 : ti), pose = at(base);
            if (ti === 3) { pose.y += pose.t; if (pos === 2) { pose.y += 0.1; pose.z -= 0.25; } }
            put('m' + pos + ':' + mi + ':' + ti, t, pose);
          });
          i += 3;
        });
        hand.forEach((t, k) => put('h' + pos + ':' + k, t, at(i + k)));
        i += hand.length;
        if (shown.win) put('h' + pos + ':win', shown.win, at(i), { glow: true });
        flowers.forEach((t, k) => put('f' + pos + ':' + k, t, openPose(pos, total + gapF + k, all)));
      } else if (pos !== 0) {
        for (let i = 0; i < n; i++) put('h' + pos + ':' + i, null, handPose(pos, i, side));
        melds.forEach((m, mi) => {
          const list = m.hidden ? [null, null, null, null] : m.tiles;
          list.forEach((t, ti) => {
            const top = ti === 3, pose = meldPose(pos, mi, top ? 1 : ti, side, top);
            if (m.hidden) pose.tilt = pos === 2 ? 180 + 38 : 180;
            put('m' + pos + ':' + mi + ':' + ti, t, pose);
          });
        });
      }
      if (!(pos && shown)) flowers.forEach((t, i) => put('f' + pos + ':' + i, t, flowerPose(pos, i, side)));
      const river = pl.discards || [];
      river.forEach((t, i) => {
        const isLast = v.lastDiscard && !v.lastDiscard.robKong && v.lastDiscard.from === p && i === river.length - 1;
        put('r' + pos + ':' + i, t, riverPose(pos, i, river.length), { glow: !!isLast });
      });
    }
    return out;
  }

  let view = null;
  // 直接換成這個畫面,不演動畫
  function show(v) {
    view = v;
    settleSilently();
    tiles.clear();
    if (!geo) return;
    for (const [key, e] of layoutView(v)) set(key, e.face, e.pose, { glow: !!e.glow });
    dirty = true; kick();
  }
  function settleSilently() { for (const o of tiles.values()) o.tw = null; }

  // ============================================================
  //  前後兩個畫面差在哪裡 → 該演什麼
  // ============================================================
  function changes(a, b) {
    if (a.wallOpen !== b.wallOpen || a.reveal || b.reveal) return null;
    const front = b.wallFront - a.wallFront, back = b.wallBack - a.wallBack;
    if (front < 0 || back < 0 || front > 1 || back > 8) return null;
    const e = { discard: null, meld: null, taken: null, draw: null };
    for (let p = 0; p < 4; p++) {
      const A = a.players[p], B = b.players[p], dd = B.discards.length - A.discards.length;
      if (dd > 1 || dd < -1) return null;
      if (dd === 1) { if (e.discard) return null; e.discard = { p, tile: B.discards[B.discards.length - 1] }; }
      if (dd === -1) e.taken = { p, tile: A.discards[A.discards.length - 1] };
      const dm = B.melds.length - A.melds.length;
      if (dm > 1 || dm < 0) return null;
      if (dm === 1) e.meld = { p, mi: B.melds.length - 1, add: false };
      else for (let i = 0; i < B.melds.length; i++) if (B.melds[i].type !== A.melds[i].type) e.meld = { p, mi: i, add: true };
      const flowers = (B.flowers || []).slice((A.flowers || []).length);
      if (flowers.length && (front || back)) e.draw = { p, flowers, front, back };
    }
    if (!e.draw && (front || back)) e.draw = { p: b.turn, flowers: [], front, back };
    if (e.draw && e.draw.front + e.draw.back > e.draw.flowers.length + 1) return null;
    return e;
  }

  /* 演出前後兩個畫面的差別。回傳各段的時間(毫秒),DOM 的牌照這個時間現身:
       { act 打牌或吃碰槓落定, draw 摸到的牌到手, total }
     rects:{ from 自己打出去那張原本在畫面的位置, drawn 自己摸到的牌, meld 自己新的一組 } */
  function update(v, rects) {
    rects = rects || {};
    const prev = view;
    const none = { act: 0, draw: 0, total: 0 };
    if (!prev || !geo || prev.mySeat !== v.mySeat) { show(v); return none; }
    settle();
    const e = changes(prev, v);
    if (!e) { show(v); return none; }
    const old = new Map([...tiles].map(([k, o]) => [k, { pose: o.pose, face: o.face }]));
    const next = layoutView(v), my = v.mySeat || 0, posOf = (p) => (p - my + 4) & 3;
    const time = { act: 0, draw: 0, total: 0 };
    let t = 0;
    view = v;
    tiles.clear();
    for (const [key, n] of next) {
      const o = set(key, n.face, n.pose, { glow: !!n.glow }), was = old.get(key);
      if (was && far(was.pose, n.pose)) tween(o, was.pose, { dur: 170 });
    }
    const appear = (o, delay) => { o.glow = false; return delay; };

    if (e.discard) {                                 // 手牌 → 牌河
      const pos = posOf(e.discard.p), key = 'r' + pos + ':' + (v.players[e.discard.p].discards.length - 1);
      const o = tiles.get(key), glow = o.glow;
      let from;
      if (pos === 0) from = rects.from ? screenPose(rects.from, 90, 0) : Object.assign({}, o.pose, { z: o.pose.z - 5 });
      else {
        const count = prev.players[e.discard.p].handCount, slot = count % 3 === 2 && Math.random() < 0.45 ? count - 1 : Math.floor(Math.random() * Math.max(1, count - 1));
        from = (old.get('h' + pos + ':' + slot) || { pose: o.pose }).pose;
        // 打掉中間的牌:剛摸的那張補進空位
        const last = old.get('h' + pos + ':' + (count - 1)), filled = tiles.get('h' + pos + ':' + slot);
        if (last && filled && slot !== count - 1) tween(filled, last.pose, { dur: 240, delay: 150, arc: 0.7 });
      }
      appear(o, 0);
      tween(o, from, { dur: 250, arc: 0.9, ease: 'out', done: () => { o.glow = glow; } });
      t = 260;
    }
    if (e.meld) {                                    // 吃碰槓:桌上那張 + 手上的牌
      const m = v.players[e.meld.p].melds[e.meld.mi], pos = posOf(e.meld.p);
      const claimed = e.taken ? old.get('r' + posOf(e.taken.p) + ':' + (prev.players[e.taken.p].discards.length - 1)) : null;
      if (pos === 0) {
        if (claimed && rects.meld) fly(e.taken.tile, claimed.pose, [{ to: screenPose(rects.meld, 90, 0), dur: 280, arc: 1.2 }]);
      } else {
        const hand = [...old].filter(([k]) => k.startsWith('h' + pos + ':')).map(([, x]) => x.pose);
        const list = m.hidden ? [null, null, null, null] : m.tiles;
        let used = false, take = 0;
        list.forEach((tile, ti) => {
          const o = tiles.get('m' + pos + ':' + e.meld.mi + ':' + ti);
          if (e.meld.add && ti < 3) return;
          let from;
          if (claimed && !used && tile === e.taken.tile) { used = true; from = claimed.pose; }
          else from = hand[Math.max(0, hand.length - 1 - (take++ * 2) % Math.max(1, hand.length))] || o.pose;
          tween(o, from, { dur: 300, arc: 1.1 });
        });
      }
      t = Math.max(t, 320);
    }
    time.act = t;
    if (e.draw) {                                    // 摸牌;摸到花就亮出來、再從牌尾補
      const pos = posOf(e.draw.p), pl = v.players[e.draw.p], count = e.draw.front + e.draw.back;
      const slot = pos === 0 ? null : tiles.get('h' + pos + ':' + (pl.handCount - 1));
      const target = pos === 0 ? (rects.drawn ? screenPose(rects.drawn, 90, 0) : null) : slot && slot.pose;
      const gone = pl.handCount % 3 !== 2;           // 花胡:最後一張沒有進手牌
      const had = pl.flowers.length - e.draw.flowers.length;
      let back = prev.wallBack, landed = 0;
      for (let i = 0; i < count; i++) {
        const key = i === 0 && e.draw.front ? wallKey(v.wallOpen, prev.wallFront) : wallKey(v.wallOpen, tailIndex(back++));
        const src = (old.get(key) || {}).pose || wallPose(my, 0, 0), flower = e.draw.flowers[i];
        if (flower) {
          const show1 = frontOf(pos), place = tiles.get('f' + pos + ':' + (had + i));
          place.hide = true;                         // 飛的那張到了才現身
          fly(null, src, [
            { to: Object.assign({}, show1, { tilt: 180 }), dur: 210, delay: t, arc: 1 },
            { to: show1, face: flower, dur: 150, arc: 0.7 },
            { to: place.pose, dur: 230, delay: 170, arc: 0.6, done: () => { place.hide = false; } },
          ]);
          landed = t + 760; t += 580;                // 這張還在飛,下一張就可以拿了
        } else if (target && !gone) {
          if (pos === 0) fly(v.myDrawn || null, src, [{ to: target, dur: 240, delay: t, arc: 1.4 }]);
          else tween(slot, src, { dur: 240, delay: t, arc: 1.4 });
          t += 240;
        }
      }
      time.draw = t; t = Math.max(t, landed);
    }
    time.total = Math.max(t, 180);
    kick();
    return time;
  }
  const far = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) > 0.02 || a.tilt !== b.tilt || Math.abs(a.w - b.w) > 0.01;
  // 每一家面前、牌河外側的空位:亮花、翻風牌都放這裡
  function frontOf(pos) {
    const g = geo, l = 1.75, w = 1.3;
    if (pos === 0) return { x: 0, y: 0.7, z: g.botRows[g.botRows.length - 1].z, yaw: 0, tilt: 30, w, l, t: 0.34 };
    if (pos === 2) return { x: 0, y: 0.7, z: g.topRows[g.topRows.length - 1].z, yaw: 0, tilt: 30, w, l, t: 0.34 };
    const z = g.center;
    return { x: (pos === 1 ? 1 : -1) * (g.xRiver - 1), y: 0.7, z, yaw: 0, tilt: 30, w, l, t: 0.34 };
  }

  const API = {
    init(baseCanvas, liveCanvas) {
      base = baseCanvas; live = liveCanvas;
      bctx = base.getContext('2d'); lctx = live.getContext('2d');
      cache = document.createElement('canvas'); cctx = cache.getContext('2d');
      loadImages();
    },
    layout(a) { Object.assign(anchors, a); fit(); if (view) show(view); },
    setFelt(name) { if (FELTS[name]) { felt = name; if (geo) paintTable(); } },
    clear() { view = null; settleSilently(); tiles.clear(); dice = []; dirty = true; kick(); },
    repaint() { if (geo) paintTable(); },
    felts: FELTS,
    show, update, wait, settle, throwDice, project, unproject, screenPose, layoutView,
    get geo() { return geo; }, get cam() { return cam; }, get tiles() { return tiles; }, get view() { return view; },
    get clock() { return clock; }, set speed(v) { speed = v; }, get speed() { return speed; },
    set, tween, fly, kick, wallPose, handPose, meldPose, riverPose, flowerPose, flowersEnd, frontOf, wallKey, tailIndex, EASE,
    set dice(d) { dice = d; kick(); }, get dice() { return dice; },
    redraw() { dirty = true; kick(); },
    _debug: { frame, rebuildCache, changes },
  };
  root.MJTable = API;
})(typeof window !== 'undefined' ? window : globalThis);
