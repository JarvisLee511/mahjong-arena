/* ============================================================
   Mahjong Arena — tile faces.
   Planar tile art from Wikimedia Commons, category "SVG Planar
   illustrations of Mahjong tiles", by 碧海风, CC BY-SA 4.0,
   modified (outer frame removed). See assets/mjtiles/SOURCE.md.
   Stored locally as assets/mjtiles/<code>.svg (code = m1..s9/z1..z7/f1..f8).
   ============================================================ */
(function (root) {
  'use strict';
  const A = 'assets/mjtiles/';
  const V = '?f=8';   // bump when tile art changes, to bust the browser cache
  const url = (t) => `${A}${t}.svg${V}`;
  function face(t) {
    return `<img class="tface-sym" src="${url(t)}" alt="" draggable="false">`;
  }
  const MJArt = { face, url };
  if (typeof module !== 'undefined' && module.exports) module.exports = MJArt;
  root.MJArt = MJArt;
})(typeof window !== 'undefined' ? window : globalThis);
