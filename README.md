# 該死的賭徒們 · Damn Gamblers 🀄

瀏覽器裡的**台灣十六張麻將**。從抓位、擲骰、砌牌、開門到抓牌補花,照真的牌桌流程來。可以單機打三位電腦,也可以開房間,用 6 碼房號跟朋友打。

**🌐 線上玩:<https://jarvislee511.github.io/mahjong-arena/>**(手機請橫拿)

> Taiwanese 16-tile Mahjong in the browser. The whole table ritual is simulated: drawing seats, dice, building and breaking the wall, dealing in fours, flowers. Play against three computer players, or share a 6-character room code and play with friends (hands are end-to-end encrypted). Vanilla JS and canvas, fully static, no build step.

![打到一半的牌桌](docs/table.webp)

## 一場牌怎麼開始

1. **抓位**:四張風牌蓋著洗,擲骰決定誰先抓。抓到東風的坐東位,其他人照東南西北逆時針坐。
2. **起莊**:東位的人擲三顆骰子,從自己開始逆時針數,數到誰誰就是第一個莊家。
3. **砌牌**:四家各 18 墩、每墩兩張,一共 144 張。
4. **開門**:照骰子的點數決定從哪一家、哪一墩開始拿。
5. **抓牌**:莊家先拿,每次兩墩四張,拿四輪;莊家再多拿一張。
6. **補花**:從莊家開始輪流,花牌攤在自己面前的桌上,再從牌尾補牌。補完理牌、莊家先打。

![砌好牌、擲骰起莊](docs/opening.webp)

開局動畫可以選完整、快速或關閉(牌桌左上角的選單)。

## 規則

台數照明星三缺一的十六張台數表(見花見字都算台),另外保留「七搶一」。完整的表和這桌的規則在遊戲裡的「玩法」。重點:

- 牌尾留 16 張不摸,每開一槓再多留一張。
- 上家打的牌不能明槓;明槓補進來的牌不能自摸。
- 過水、一炮多響、連莊最多連十、流局莊家連莊。
- 「聽」要自己宣告,宣告之後手牌鎖住。天聽、地聽另外算台。
- 可以選換三張、三種底和台,以及打多久:一圈、一雀(東南西北四圈)、一雀加中發白圈(北風圈打完接著打中圈、發圈、白圈,一共七圈;中圈的中、發圈的發、白圈的白,刻子或槓多算 1 台)。

大廳的「加玩」有四條規則可以一條一條打開,預設都不開,連線的時候照房主選的:

| 規則 | 打開之後 |
|---|---|
| 豹子 | 開門的三顆骰子一樣,這一局輸贏乘 3(底和台一起乘) |
| 骰規 | 開門擲出全紅(都是 1 或 4)加 1 台,順子加 2 台 |
| 哩咕哩咕 | 七個對子加一組刻子也能胡,8 台;不能吃碰槓,四張一樣可以當兩對 |
| 咪幾 | 兩圈內(桌上打出八張以內)、四家都沒有吃碰就聽牌,算 8 台(不開是天聽 8 台、地聽 4 台) |

## 電腦玩家

三個等級:菜鳥、老手、賭神。只用桌上看得到的資訊,不偷看別人的牌。賭神會估算每一種打法的胡牌機會、台數和放槍的代價。有開哩咕哩咕的桌,三個等級都會往這種牌型打。

## 連線

- 房主的裝置主持整場牌局,其他人只收到自己看得到的畫面。中間經過 Supabase Realtime 廣播,不需要資料表。
- 手牌和動作用 WebCrypto(ECDH + AES-GCM)加密,每位朋友一把鑰匙,頻道上的其他人只看得到亂碼。
- 重新整理、手機睡著、網路斷掉都接得回來;離開的人由電腦接手。
- 測試時在網址加 `?transport=local`,同一個瀏覽器開好幾個分頁就能連線。

## 程式

| 檔案 | 做什麼 |
|---|---|
| `js/engine.js` | 牌、胡牌判定、聽牌、台數、算錢 |
| `js/game.js` | 一局的流程:抓位、開門、摸打、吃碰槓胡 |
| `js/match.js` | 一場的帳:分數、莊家、連莊、圈風 |
| `js/ai.js` | 電腦玩家 |
| `js/host.js` | 牌局主控,單機和連線共用 |
| `js/solo.js` `js/online.js` `js/net.js` | 大廳和單機、房間、加密和連線 |
| `js/table3d.js` `js/opening.js` `js/ui.js` `js/effects.js` | 牌桌、開局動畫、手牌和按鈕、表情和喊聲 |
| `js/session.js` | 存檔:每個分頁各存各的,關掉網頁也能接著打 |

測試(不用安裝套件):`npm test`,或是單獨跑 `test/` 裡的檔案。

## 素材 / Credits

- **牌面**:碧海风 / Wikimedia Commons,[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hant),經修改。對應表見 `assets/mjtiles/SOURCE.md`。
- **音樂**:"Hitman" — Kevin MacLeod(incompetech.com);中國風 — PeriTune。皆 CC BY 4.0,見 `assets/music/README.md`。
- **語音**:`assets/audio/`,自錄。
- 人物和牌桌的圖是這個專案自己畫的,沒有使用其他麻將遊戲的素材。
