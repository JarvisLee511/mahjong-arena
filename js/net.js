/* ============================================================
   Mahjong Arena — networking transport.
   Supabase Realtime broadcast (4-player room) with a
   BroadcastChannel fallback (same browser, multi-tab) so the
   whole online flow is testable before keys are set.

   Message shape: { type, from(clientId), to(optional clientId), payload }
   Broadcast reaches everyone on the channel; clients filter by `to`.

   頻道上的每個人都收得到所有訊息,所以手牌和出牌要加密:
     客人加入時附上自己的公鑰,房主回 welcome 時附上房主的公鑰,
     兩邊各自算出同一把 AES 鑰匙(ECDH P-256),之後的私人訊息只有對方打得開。
     客人的公鑰也是他的身分:重新整理之後憑同一把鑰匙回到原座位。
   ============================================================ */
(function (root) {
  'use strict';

  // Explicit developer-only fallback. The old ?local=1 URL was too easy to
  // share with a friend, which silently put each device in a different room.
  const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
  const FORCE_LOCAL = typeof location !== 'undefined' && LOCAL_HOSTS.has(location.hostname) &&
    new URLSearchParams(location.search).get('transport') === 'local';
  const CONFIG = FORCE_LOCAL ? { url: '', anonKey: '' } : {
    // reuse the same Supabase project as Sudoku Arena (realtime needs no tables)
    url: 'https://yiplqvtyshkzjeysnzfe.supabase.co',
    anonKey: 'sb_publishable_UbOcYXLiPzceoElNSxkPGQ_qsVU9qPG',
  };
  const isSupa = () => !!(CONFIG.url && CONFIG.anonKey);
  const SUPABASE_MODULES = [
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/+esm',   // 固定版本,才不會哪天自己換成改過的
    'https://esm.sh/@supabase/supabase-js@2.118.0',
  ];
  const ROOM_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

  const clientId = Math.random().toString(36).slice(2, 10);
  let role = null, code = null, channel = null, supa = null;
  let onMsg = null, reconnecting = null, messageSeq = 0, resumeTimer = null, reconnectTimer = null;
  let reconnectAttempts = 0, onResume = null;
  const seenMessages = new Set(), seenOrder = [];

  // ---------- 加密 --------------------------------------------
  const subtle = root.crypto && root.crypto.subtle;      // 只有 https / localhost 才有
  const HELLO = new Set(['join', 'rejoin', 'welcome', 'host-rejoin']);                       // 附上自己的公鑰
  const OPEN = new Set([...HELLO, 'full', 'moved', 'roster', 'begin', 'bye', 'beat', 'emote', 'flash', 'pick']);   // 大家本來就看得到的
  const EC = { name: 'ECDH', namedCurve: 'P-256' };
  const b64 = (buf) => { let t = ''; new Uint8Array(buf).forEach((n) => { t += String.fromCharCode(n); }); return btoa(t); };
  const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  let mine = null, myPub = null, mineSaved = null, hostCid = null, hostPub = null, inbox = Promise.resolve(), outbox = Promise.resolve();
  const keys = new Map();                                // 對方的 clientId → 共用的 AES 鑰匙
  // 拿回上次的鑰匙(同一場牌重新整理時),沒有就做一把新的。回傳可以存起來的樣子
  async function identity(saved) {
    if (!subtle) return null;
    try {
      if (saved && saved.priv && saved.pub) {
        mine = await subtle.importKey('jwk', saved.priv, EC, false, ['deriveKey']); myPub = saved.pub; mineSaved = saved; return saved;
      }
    } catch (e) { /* 存的鑰匙壞了:下面重做 */ }
    if (mine) return mineSaved;
    const pair = await subtle.generateKey(EC, true, ['deriveKey']);
    mine = pair.privateKey; myPub = b64(await subtle.exportKey('raw', pair.publicKey));
    mineSaved = { pub: myPub, priv: await subtle.exportKey('jwk', pair.privateKey) };
    return mineSaved;
  }
  async function pairWith(cid, pub) {
    if (!subtle || !pub || !cid) return;
    await identity();
    const other = await subtle.importKey('raw', unb64(pub), EC, false, []);
    keys.set(cid, await subtle.deriveKey({ name: 'ECDH', public: other }, mine, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']));
  }
  async function seal(key, value) {
    const iv = root.crypto.getRandomValues(new Uint8Array(12));
    return { iv: b64(iv), data: b64(await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(value)))) };
  }
  async function unseal(key, box) {
    return JSON.parse(new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.data))));
  }

  function normalizeRoomCode(value) {
    let text = String(value == null ? '' : value);
    try { text = text.normalize('NFKC'); } catch (e) {}
    return [...text.toUpperCase()].filter((char) => ROOM_CHARS.includes(char)).join('');
  }

  function genCode() {
    let s = ''; for (let i = 0; i < 6; i++) s += ROOM_CHARS[(Math.random() * ROOM_CHARS.length) | 0];
    return s;
  }

  function handle(msg) {
    if (!msg || msg.from === clientId) return;         // ignore self echo
    if (msg.to && msg.to !== clientId) return;         // not addressed to us
    if (msg.id) {
      if (seenMessages.has(msg.id)) return;
      seenMessages.add(msg.id); seenOrder.push(msg.id);
      if (seenOrder.length > 256) seenMessages.delete(seenOrder.shift());
    }
    // 解密要時間:一則一則排隊,順序才不會亂
    inbox = inbox.then(() => open(msg)).catch(() => {});
  }
  async function open(msg) {
    let { type, payload } = msg;
    if (msg.box) {
      const key = keys.get(msg.from); if (!key) return;                 // 還沒交換鑰匙:對方會再來敲門
      ({ type, payload } = await unseal(key, msg.box));
    } else if (subtle && !OPEN.has(type)) return;                       // 該加密的沒加密:不收
    if (role === 'guest') {
      if (type === 'join' || type === 'rejoin') return;                 // 別的客人在敲門
      if (HELLO.has(type)) {
        if (hostPub && msg.pub !== hostPub) return;                     // 有人假裝是房主
        hostCid = msg.from; if (msg.pub) { hostPub = msg.pub; await pairWith(msg.from, msg.pub); }
      } else if (hostCid && msg.from !== hostCid) return;               // 只聽房主的
    } else if (role === 'host' && HELLO.has(type) && msg.pub) await pairWith(msg.from, msg.pub);
    if (onMsg) onMsg(type, payload, msg.from, msg.pub);
  }

  async function deliver(msg) {
    if (!channel) return false;
    try {
      if (isSupa()) {
        const status = await channel.send({ type: 'broadcast', event: 'm', payload: msg }, { timeout: 1500 });
        return status === 'ok';
      }
      channel.postMessage(msg);
      return true;
    } catch (e) { return false; }
  }

  async function pack(type, payload, to) {
    if (!to && role === 'guest' && hostCid && !OPEN.has(type)) to = hostCid;
    const msg = { id: clientId + '-' + (++messageSeq), from: clientId, to: to || null };
    if (OPEN.has(type)) { Object.assign(msg, { type, payload }); if (HELLO.has(type)) { await identity(); msg.pub = myPub; } }
    else if (!subtle) Object.assign(msg, { type, payload });            // 沒有加密功能的環境(http 測試)
    else { const key = to && keys.get(to); if (!key) return null; msg.box = await seal(key, { type, payload }); }
    return msg;
  }
  // 加密要時間:照呼叫的順序一則一則包好,才不會後講的先到。回傳有沒有送出去
  function send(type, payload, to) {
    const packed = outbox.then(() => pack(type, payload, to)).catch(() => null);
    outbox = packed;
    return packed.then((msg) => (msg ? post(msg) : false));
  }
  async function post(msg) {
    if (isSupa() && (!channel || channel.state !== 'joined') && !(await ensureConnected())) return false;
    if (!channel) return false;
    if (await deliver(msg)) return true;
    // A server acknowledgement can time out during a mobile network handoff.
    // Retrying the same id is safe because receivers de-duplicate it.
    await new Promise((resolve) => setTimeout(resolve, 160));
    if (isSupa() && channel && channel.state !== 'joined' && !(await ensureConnected())) return false;
    return deliver(msg);
  }

  async function loadSupabase() {
    if (supa) return supa;
    let lastError = null;
    for (const source of SUPABASE_MODULES) {
      try {
        const mod = await import(source);
        const createClient = mod.createClient || (mod.default && mod.default.createClient);
        if (!createClient) throw new Error('createClient unavailable');
        supa = createClient(CONFIG.url, CONFIG.anonKey);
        return supa;
      } catch (e) { lastError = e; }
    }
    const error = new Error('連線元件載入失敗，請切換網路後再試');
    error.cause = lastError;
    throw error;
  }

  async function openChannel(room) {
    if (isSupa()) {
      await loadSupabase();
      if (channel) {
        const oldChannel = channel; channel = null;
        try { await supa.removeChannel(oldChannel); } catch (e) {}
      }
      const ch = supa.channel('mahjong-' + room, { config: { broadcast: { self: false, ack: true } } });
      ch.on('broadcast', { event: 'm' }, ({ payload }) => handle(payload));
      channel = ch;
      try {
        await new Promise((resolve, reject) => {
          const to = setTimeout(() => reject(new Error('連線逾時(realtime 無回應)')), 12000);
          ch.subscribe((status, err) => {
            if (status === 'SUBSCRIBED') { clearTimeout(to); resolve(); }
            else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
              clearTimeout(to); reject(err || new Error(status));
              if (channel === ch && role) scheduleReconnect();
            }
          });
        });
      } catch (e) {
        if (channel === ch) channel = null;
        try { await supa.removeChannel(ch); } catch (removeError) {}
        throw e;
      }
    } else {
      try { if (channel) channel.close(); } catch (e) {}
      channel = new BroadcastChannel('mj_room_' + room);
      channel.onmessage = (e) => handle(e.data);
    }
  }

  // 連不上的時候分清楚是哪一種,才知道該怎麼辦
  async function diagnose(error) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return new Error('這台裝置現在沒有網路。');
    if (/連線元件/.test(error && error.message)) return error;
    try {
      const stop = new AbortController(), t = setTimeout(() => stop.abort(), 5000);
      await fetch(CONFIG.url + '/auth/v1/health', { headers: { apikey: CONFIG.anonKey }, signal: stop.signal }); clearTimeout(t);
    } catch (e) { return new Error('連線主機沒有回應。免費主機閒置 7 天會自動暫停,要請站主到 Supabase 後台按 Resume,大約 15 分鐘後恢復。單機可以正常玩。'); }
    return new Error('連線主機有回應,但房間開不起來。請稍等一下再試一次。');
  }

  async function ensureConnected(force) {
    if (!code) return false;
    if (!isSupa() && !force) return !!channel;
    if (isSupa() && !force && channel && channel.state === 'joined') return true;
    if (reconnecting) return reconnecting;
    reconnecting = (async () => {
      try {
        await openChannel(code);
        return true;
      } catch (e) { return false; }
      finally { reconnecting = null; }
    })();
    return reconnecting;
  }
  async function resumeConnection() {
    // Re-open even when the client still reports "joined": mobile browsers can
    // preserve that stale state after suspending the WebSocket in background.
    if (!role || !code) return false;
    if (!(await ensureConnected(true))) {
      scheduleReconnect(Math.min(10000, 600 * Math.pow(2, Math.min(reconnectAttempts++, 4))));
      return false;
    }
    reconnectAttempts = 0;
    if (onResume) onResume();
    return true;
  }
  function scheduleReconnect(delay = 600) {
    if (!role || !code) return;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (role && code) resumeConnection();
    }, delay);
  }
  function scheduleResume() {
    if (!role || !code) return;
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      resumeTimer = null;
      if (role && code) resumeConnection();
    }, 120);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleResume(); });
    window.addEventListener('online', scheduleResume);
    window.addEventListener('focus', () => { if (isSupa() && channel && channel.state !== 'joined') scheduleResume(); });
    window.addEventListener('pageshow', scheduleResume);
  }

  const MJNet = {
    clientId,
    get role() { return role; },
    get code() { return code; },
    get usingSupabase() { return isSupa(); },
    normalizeRoomCode,
    get secure() { return !!subtle; },
    identity, pairWith,
    set onResume(fn) { onResume = fn; },
    async create(handler) {
      role = 'host'; onMsg = handler; code = genCode();
      try { await identity(); await openChannel(code); } catch (e) { throw await diagnose(e); }
      return code;
    },
    async join(room, handler) {
      role = 'guest'; onMsg = handler; code = normalizeRoomCode(room); hostCid = null; hostPub = null;
      if (code.length !== 6) throw new Error('房號必須是 6 碼');
      try { await identity(); await openChannel(code); } catch (e) { throw await diagnose(e); }
      return code;
    },
    // 重新整理之後回到原本的房間。連上(以後每次重連也是)會呼叫 onResume,連不上會自己一直重試
    restore(room, savedRole, handler) {
      const normalized = normalizeRoomCode(room);
      if (normalized.length !== 6 || !['host', 'guest'].includes(savedRole)) throw new Error('invalid saved room');
      role = savedRole; onMsg = handler; code = normalized;
      return resumeConnection();
    },
    send,
    resume: resumeConnection,
    to(cid, type, payload) { return send(type, payload, cid); },
    leave() {
      role = null; code = null; onMsg = null; hostCid = null; hostPub = null; keys.clear();
      reconnectAttempts = 0;
      clearTimeout(resumeTimer); clearTimeout(reconnectTimer);
      try { if (isSupa() && channel) supa.removeChannel(channel); else if (channel) channel.close(); } catch (e) {}
      channel = null;
    },
  };
  root.MJNet = MJNet;
})(typeof window !== 'undefined' ? window : globalThis);
