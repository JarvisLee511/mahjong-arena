# 牌面來源 / Tile art source

- 作者:**碧海风**(Wikimedia Commons)
- 授權:**CC BY-SA 4.0** <https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hant>
- 出處:Category: SVG Planar illustrations of Mahjong tiles
  <https://commons.wikimedia.org/wiki/Category:SVG_Planar_illustrations_of_Mahjong_tiles>
- 改過的地方:拿掉原圖的黑色外框;牌底、牌邊、牌背由程式另外畫(`js/tiles-art.js`、`js/table3d.js`)。

要用這個資料夾裡的圖:請保留作者和授權,註明有修改,改過的圖也要用同樣的授權(CC BY-SA 4.0)釋出。

檔名對應(原檔名 → 本專案代碼):

| 原檔名 | 代碼 |
|---|---|
| `0101一萬` – `0109九萬` | `m1` – `m9` |
| `0201一餅` – `0209九餅` | `p1` – `p9`(筒) |
| `0301一條` – `0309九條` | `s1` – `s9` |
| `0401東風` `0403南風` `0402西風` `0404北風` | `z1` `z2` `z3` `z4` |
| `0405中` `0406發` `0407白` | `z5` `z6` `z7` |
| `0501春` `0502夏` `0503秋` `0504冬` | `f1` `f2` `f3` `f4` |
| `0505梅` `0506蘭` `0507菊` `0508竹` | `f5` `f6` `f7` `f8` |

下載和去外框的腳本:`assets/download-flat.js`、`assets/remove-frame.js`。
