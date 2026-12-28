// Formula Manager 26 — Hybrid WebRTC P2P + WSS Relay Multiplayer Transport
// Automatic CGNAT / Symmetric NAT / Firewall traversal (PeerJS raw + MQTT-over-WSS fallback)
// Every frame is AES-GCM sealed with keys derived from the room code.

(() => {
  const ICE_OPTS = {
    config: {
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
        { urls: "stun:stun.cloudflare.com:3478" },
        {
          urls: [
            "turn:openrelay.metered.ca:80",
            "turn:openrelay.metered.ca:443",
            "turn:openrelay.metered.ca:443?transport=tcp",
          ],
          username: "openrelayproject",
          credential: "openrelayproject",
        },
      ],
    },
  };

  const WSS_BROKERS = [
    "wss://broker.emqx.io:8084/mqtt",
    "wss://broker.hivemq.com:8884/mqtt",
    "wss://test.mosquitto.org:8081",
  ];

  // Ambiguous chars 0/O/1/I intentionally excluded
  const CODE_CHARS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const CODE_LEN = 10;
  const SID_RE = /^[A-Z0-9]{16}$/;
  const TYPE_RE = /^[A-Z][A-Z0-9_]{1,31}$/;
  const SYS_TYPES = ["HELLO", "HELLO_ACK", "PING", "PONG", "BYE", "FULL"];
  const MIN_FRAME = 29; // 12 IV bytes + 16 tag bytes + payload
  const MAX_FRAME = 131072;
  const MAX_WS_FRAME = 262144;
  const TX_QUEUE_MAX = 64;
  const RX_RATE = 120; // frames per second per path/connection
  const RX_BURST = 240;
  const REPLAY_WINDOW = 1024;
  const REPLAY_SIDS = 32;
  const PENDING_MAX = 4;
  const UNSUPPORTED_MSG = "Red 2J no disponible: abre el juego por HTTPS o desde localhost";

  const state = {
    active: false,
    role: "none", // "none" | "host" | "guest"
    roomCode: "",
    mpMode: "rivals", // "rivals" | "coop"
    connected: false,
    transport: "none", // "none" | "P2P" | "Relay"
    pingMs: 0,
  };

  let peer = null;
  let conn = null; // current data connection (guest: dialed one, host: promoted incoming one)
  let pending = []; // host: incoming connections not promoted yet, [{c, at}]
  let rtcReady = false;
  let lastRtcRxAt = 0;
  let connOpenedAt = 0;
  let lastHealAt = 0; // last RTC self-heal attempt (also the join grace period)
  let redialCount = 0; // RTC_REDIAL is logged for the first 10 redials of a room

  let ws = null;
  let wsReady = false;
  let wsBrokerIdx = 0;
  let wsRetryTimer = null;
  let wsPingTimer = null;
  let lastWsRxAt = 0;
  let wsAttempts = 0; // WS connection attempts since last room start (log throttle)
  let transportPendingFlips = 0; // TRANSPORT_CHANGE skipped since last logged one
  let transportLogAt = 0; // ms timestamp of last logged TRANSPORT_CHANGE

  let heartbeatTimer = null;
  let eventCb = null;
  let cleanRoomCode = "";
  let codeEmitted = false;
  let secrets = null; // {h2g, g2h, topic, peer}
  let gen = 0; // bumped on every room start and stop; stale async work checks it
  let localSid = "";
  let remoteSid = "";
  const leftAt = new Map(); // sid -> when it said BYE
  let lastPairedRxAt = 0;
  let fullSince = 0;
  let lastFullAt = 0;
  let fullEmitted = false;
  let txSeq = 0;
  let txChain = Promise.resolve();
  let txPending = 0;
  const replay = new Map(); // sid -> {max, seen}
  const rejects = {}; // reason -> {n, at}
  const rtcPipes = new WeakMap();

  const enc = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  const dec = typeof TextDecoder !== "undefined" ? new TextDecoder() : null;

  function randomChars(len) {
    const buf = new Uint8Array(len);
    window.crypto.getRandomValues(buf);
    let out = "";
    for (let i = 0; i < len; i++) out += CODE_CHARS[buf[i] & 31];
    return out;
  }

  function genSid() {
    return randomChars(16);
  }

  function normalizeCode(input) {
    let s = String(input || "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
    if (s.length === CODE_LEN + 2 && s.startsWith("FM")) s = s.slice(2);
    if (s.length !== CODE_LEN) return "";
    for (const ch of s) {
      if (CODE_CHARS.indexOf(ch) < 0) return "";
    }
    return s;
  }

  function formatCode(c) {
    return "FM-" + c.slice(0, 5) + "-" + c.slice(5);
  }

  function isSupported() {
    if (typeof window === "undefined") return false;
    const c = window.crypto;
    const hasCrypto = !!(c && c.subtle && typeof c.getRandomValues === "function");
    const hasNet = typeof window.Peer === "function" || typeof window.WebSocket === "function";
    return hasCrypto && typeof TextEncoder !== "undefined" && hasNet;
  }

  function toHex(buf) {
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // PBKDF2 from the room code, then HKDF for the two AES keys and the topic/peer ids.
  async function deriveSecrets(code) {
    const subtle = window.crypto.subtle;
    const base = await subtle.importKey("raw", enc.encode(code), "PBKDF2", false, ["deriveBits"]);
    const master = await subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: enc.encode("fm26/v5/room"), iterations: 300000 },
      base,
      256
    );
    const hk = await subtle.importKey("raw", master, "HKDF", false, ["deriveKey", "deriveBits"]);
    const hkdf = (info) => ({
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(0),
      info: enc.encode(info),
    });
    const aes = { name: "AES-GCM", length: 256 };
    const h2g = await subtle.deriveKey(hkdf("h2g"), hk, aes, false, ["encrypt", "decrypt"]);
    const g2h = await subtle.deriveKey(hkdf("g2h"), hk, aes, false, ["encrypt", "decrypt"]);
    const topic = toHex(await subtle.deriveBits(hkdf("topic"), hk, 128));
    const peerHex = toHex(await subtle.deriveBits(hkdf("peer"), hk, 128));
    return { h2g, g2h, topic, peer: peerHex };
  }

  // Host sends with h2g and reads g2h; guest is the reverse.
  function dirKeys(s, role) {
    const host = role === "host";
    return {
      tx: host ? s.h2g : s.g2h,
      txAad: enc.encode(host ? "fm26/v5|h2g" : "fm26/v5|g2h"),
      rx: host ? s.g2h : s.h2g,
      rxAad: enc.encode(host ? "fm26/v5|g2h" : "fm26/v5|h2g"),
    };
  }

  function sealFrame(obj, key, aad) {
    const iv = new Uint8Array(12);
    window.crypto.getRandomValues(iv);
    const pt = enc.encode(safeJsonStringify(obj));
    return window.crypto.subtle
      .encrypt({ name: "AES-GCM", iv, additionalData: aad, tagLength: 128 }, key, pt)
      .then((ct) => {
        const out = new Uint8Array(12 + ct.byteLength);
        out.set(iv, 0);
        out.set(new Uint8Array(ct), 12);
        return out;
      });
  }

  function toBytes(x) {
    if (!x) return null;
    if (Object.prototype.toString.call(x) === "[object ArrayBuffer]") {
      return new Uint8Array(x.slice(0));
    }
    if (ArrayBuffer.isView(x)) {
      return new Uint8Array(x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength));
    }
    return null;
  }

  function safeJsonStringify(obj) {
    return JSON.stringify(obj, (_k, v) =>
      typeof v === "number" && !Number.isFinite(v) ? null : v
    );
  }

  function sanitizeObject(obj) {
    try {
      return JSON.parse(safeJsonStringify(obj));
    } catch (_) {
      return obj;
    }
  }

  function emit(evt) {
    if (typeof eventCb === "function") {
      try {
        eventCb(evt);
      } catch (_) {}
    }
  }

  // Diagnostics for FMLog. Never include room code, topic, client id, peer id or sid.
  function netLog(kind, data) {
    try {
      if (window.FMLog) window.FMLog.net(kind, data);
    } catch (_) {}
  }

  // First 12 attempts are logged, then one every 20 (offline reconnect loop must not flood the log).
  function wsLog(kind, data) {
    try {
      if (wsAttempts <= 12 || wsAttempts % 20 === 0) netLog(kind, data);
    } catch (_) {}
  }

  // Rejected packets are counted per reason and logged at most once per reason every 10 s.
  function count(reason) {
    const now = Date.now();
    const st = rejects[reason] || (rejects[reason] = { n: 0, at: 0 });
    st.n++;
    if (now - st.at >= 10000) {
      netLog("RX_REJECTED", { reason, count: st.n });
      st.n = 0;
      st.at = now;
    }
  }

  // pingMs comes from P2P replies while the direct channel is alive, otherwise from any reply.
  function updatePing(echoT, now, via) {
    if (!Number.isFinite(echoT)) return;
    const age = now - echoT;
    if (age < 0 || age > 60000) return;
    const rtcAlive = rtcReady && now - lastRtcRxAt < 4500;
    if (via === "P2P" || !rtcAlive) state.pingMs = Math.max(1, age);
  }

  function emitRoomCodeOnce() {
    if (codeEmitted || state.role !== "host" || !state.active) return;
    codeEmitted = true;
    emit({ type: "code", roomCode: state.roomCode });
  }

  // ===== MINIMAL MQTT 3.1.1 OVER WEBSOCKET CODEC =====
  function mqttVarLen(len) {
    const out = [];
    do {
      let b = len % 128;
      len = Math.floor(len / 128);
      if (len > 0) b |= 0x80;
      out.push(b);
    } while (len > 0);
    return out;
  }

  function mqttConnectPkt(clientId) {
    const cid = enc.encode(clientId);
    const varHdr = [0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, 0x02, 0x00, 0x1e];
    const remLen = varHdr.length + 2 + cid.length;
    const vl = mqttVarLen(remLen);
    const pkt = new Uint8Array(1 + vl.length + remLen);
    let o = 0;
    pkt[o++] = 0x10;
    for (let i = 0; i < vl.length; i++) pkt[o++] = vl[i];
    for (let i = 0; i < varHdr.length; i++) pkt[o++] = varHdr[i];
    pkt[o++] = (cid.length >> 8) & 0xff;
    pkt[o++] = cid.length & 0xff;
    pkt.set(cid, o);
    return pkt;
  }

  function mqttSubscribePkt(topic) {
    const tb = enc.encode(topic);
    const remLen = 2 + 2 + tb.length + 1;
    const vl = mqttVarLen(remLen);
    const pkt = new Uint8Array(1 + vl.length + remLen);
    let o = 0;
    pkt[o++] = 0x82;
    for (let i = 0; i < vl.length; i++) pkt[o++] = vl[i];
    pkt[o++] = 0x00;
    pkt[o++] = 0x01;
    pkt[o++] = (tb.length >> 8) & 0xff;
    pkt[o++] = tb.length & 0xff;
    pkt.set(tb, o);
    o += tb.length;
    pkt[o] = 0x00;
    return pkt;
  }

  function mqttPublishPkt(topic, bytes) {
    const tb = enc.encode(topic);
    const remLen = 2 + tb.length + bytes.length;
    const vl = mqttVarLen(remLen);
    const pkt = new Uint8Array(1 + vl.length + remLen);
    let o = 0;
    pkt[o++] = 0x30;
    for (let i = 0; i < vl.length; i++) pkt[o++] = vl[i];
    pkt[o++] = (tb.length >> 8) & 0xff;
    pkt[o++] = tb.length & 0xff;
    pkt.set(tb, o);
    o += tb.length;
    pkt.set(bytes, o);
    return pkt;
  }

  // Topic ids come from the room code via PBKDF2/HKDF; the code itself never appears.
  function subTopic() {
    return `fm26/v5/${secrets.topic}/${state.role === "host" ? "h" : "g"}`;
  }

  function pubTopic() {
    return `fm26/v5/${secrets.topic}/${state.role === "host" ? "g" : "h"}`;
  }

  function closeWsRelay() {
    if (wsRetryTimer) {
      clearTimeout(wsRetryTimer);
      wsRetryTimer = null;
    }
    if (wsPingTimer) {
      clearInterval(wsPingTimer);
      wsPingTimer = null;
    }
    wsReady = false;
    if (ws) {
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
      } catch (_) {}
      ws = null;
    }
  }

  function startWsRelay() {
    if (!state.active || !cleanRoomCode || !secrets || !enc || !dec) return;
    if (typeof window === "undefined" || typeof window.WebSocket !== "function") return;

    closeWsRelay();
    const url = WSS_BROKERS[wsBrokerIdx % WSS_BROKERS.length];
    wsAttempts++;
    let socket;
    try {
      socket = new window.WebSocket(url, "mqtt");
      socket.binaryType = "arraybuffer";
    } catch (_) {
      wsLog("WS_ERROR", { broker: wsBrokerIdx % WSS_BROKERS.length });
      scheduleWsFailover();
      return;
    }
    ws = socket;
    const wsRx = makeRxPipe("Relay");
    wsLog("WS_CONNECTING", { broker: wsBrokerIdx % WSS_BROKERS.length });

    const connectGuard = setTimeout(() => {
      if (ws === socket && !wsReady) {
        wsLog("WS_TIMEOUT", { broker: wsBrokerIdx % WSS_BROKERS.length });
        scheduleWsFailover();
      }
    }, 4200);

    socket.onopen = () => {
      if (ws !== socket || !state.active) return;
      try {
        socket.send(mqttConnectPkt(randomChars(22)));
      } catch (_) {
        clearTimeout(connectGuard);
        scheduleWsFailover();
      }
    };

    socket.onmessage = (ev) => {
      if (ws !== socket || !state.active) return;
      const data = ev.data;
      if (Object.prototype.toString.call(data) !== "[object ArrayBuffer]") return;
      if (data.byteLength > MAX_WS_FRAME) return;
      const buf = new Uint8Array(data);
      let offset = 0;
      while (offset < buf.length) {
        const firstByte = buf[offset];
        const pktType = firstByte >> 4;
        let mult = 1;
        let remLen = 0;
        let idx = offset + 1;
        let b = 0;
        let malformed = false;
        do {
          if (idx >= buf.length) {
            malformed = true;
            break;
          }
          b = buf[idx++];
          remLen += (b & 0x7f) * mult;
          mult *= 128;
        } while ((b & 0x80) !== 0 && mult <= 2097152);
        if (malformed || idx + remLen > buf.length) break;
        const pkt = buf.subarray(idx, idx + remLen);
        offset = idx + remLen;

        if (pktType === 2) {
          // CONNACK
          if (pkt.length >= 2 && pkt[1] === 0) {
            try {
              socket.send(mqttSubscribePkt(subTopic()));
            } catch (_) {}
          } else {
            clearTimeout(connectGuard);
            wsLog("WS_REJECTED", {
              broker: wsBrokerIdx % WSS_BROKERS.length,
              code: pkt.length >= 2 ? pkt[1] : null,
            });
            scheduleWsFailover();
            return;
          }
        } else if (pktType === 9) {
          // SUBACK — return code 0x80 means the subscription was refused
          if (pkt.length < 3 || pkt[2] === 0x80) {
            clearTimeout(connectGuard);
            wsLog("WS_REJECTED", {
              broker: wsBrokerIdx % WSS_BROKERS.length,
              code: pkt.length >= 3 ? pkt[2] : null,
            });
            scheduleWsFailover();
            return;
          }
          // Relay ready!
          clearTimeout(connectGuard);
          wsReady = true;
          wsAttempts = 0;
          netLog("WS_READY", { broker: wsBrokerIdx % WSS_BROKERS.length });
          if (wsPingTimer) clearInterval(wsPingTimer);
          wsPingTimer = setInterval(() => {
            if (ws === socket && wsReady && socket.readyState === 1) {
              try {
                socket.send(new Uint8Array([0xc0, 0x00]));
              } catch (_) {}
            }
          }, 15000);
          emitRoomCodeOnce();
          sendSys("HELLO");
        } else if (pktType === 3) {
          // PUBLISH
          if (pkt.length < 2) continue;
          const qos = (firstByte >> 1) & 0x03;
          const topicLen = (pkt[0] << 8) | pkt[1];
          const bodyStart = 2 + topicLen + (qos > 0 ? 2 : 0);
          if (bodyStart > pkt.length) continue;
          if (dec.decode(pkt.subarray(2, 2 + topicLen)) !== subTopic()) continue;
          wsRx(pkt.slice(bodyStart), null);
        }
      }
    };

    socket.onerror = () => {
      if (ws !== socket) return;
      clearTimeout(connectGuard);
      wsLog("WS_ERROR", { broker: wsBrokerIdx % WSS_BROKERS.length });
    };

    socket.onclose = (ev) => {
      clearTimeout(connectGuard);
      if (ws === socket && state.active) {
        wsLog("WS_CLOSED", { broker: wsBrokerIdx % WSS_BROKERS.length, code: ev ? ev.code : null });
        wsReady = false;
        scheduleWsFailover();
      }
    };
  }

  function scheduleWsFailover() {
    if (!state.active) return;
    closeWsRelay();
    const fromIdx = wsBrokerIdx % WSS_BROKERS.length;
    wsBrokerIdx = (wsBrokerIdx + 1) % WSS_BROKERS.length;
    wsLog("WS_FAILOVER", { from: fromIdx, to: wsBrokerIdx });
    wsRetryTimer = setTimeout(() => {
      if (state.active && !wsReady) startWsRelay();
    }, 900);
  }

  // ===== SEALED TX / RX PIPELINES =====
  function rawRtc(c, frame) {
    if (!c || !c.open) return false;
    try {
      c.send(frame);
      return true;
    } catch (_) {
      return false;
    }
  }

  function rawWs(frame) {
    if (!ws || !wsReady || ws.readyState !== 1) return false;
    try {
      ws.send(mqttPublishPkt(pubTopic(), frame));
      return true;
    } catch (_) {
      return false;
    }
  }

  function rtcHealthy(now) {
    return rtcReady && !!conn && conn.open && (lastRtcRxAt === 0 || now - lastRtcRxAt < 3800);
  }

  // Seal in one promise chain so frames keep their order. seq is already fixed on obj.
  function enqueue(obj, route) {
    const s = secrets;
    if (!s) return;
    const d = dirKeys(s, state.role);
    const g = gen;
    txPending++;
    txChain = txChain.then(async () => {
      try {
        const frame = await sealFrame(obj, d.tx, d.txAad);
        if (g !== gen || !state.active) return;
        if (frame.length > MAX_FRAME) {
          netLog("TX_TOO_BIG", { len: frame.length });
          return;
        }
        route(frame);
      } catch (_) {
        // swallowed: a failed seal must not break the chain
      } finally {
        txPending--;
      }
    });
  }

  // System packet on one path (own seq). Replies pass path, src connection and to.
  function sendSysOn(sys, extra, path, src, to) {
    if (!state.active || !secrets) return;
    const c = path === "P2P" ? src || conn : null;
    if (path === "P2P" ? !(c && c.open) : !wsReady) return;
    const obj = {
      sid: localSid,
      to: to !== undefined ? to : remoteSid || "",
      seq: ++txSeq,
      t: Date.now(),
      sys,
      ...(extra || {}),
    };
    enqueue(obj, path === "P2P" ? (f) => rawRtc(c, f) : (f) => rawWs(f));
  }

  // Broadcast a system packet on every ready path (one seq per path).
  function sendSys(sys) {
    if (conn && conn.open) sendSysOn(sys, {}, "P2P", conn);
    if (wsReady) sendSysOn(sys, {}, "Relay");
  }

  function makeRxPipe(path) {
    let chain = Promise.resolve();
    let tokens = RX_BURST;
    let refillAt = Date.now();
    return (bytes, src) => {
      if (bytes.length < MIN_FRAME || bytes.length > MAX_FRAME) return count("size");
      const now = Date.now();
      tokens = Math.min(RX_BURST, tokens + ((now - refillAt) / 1000) * RX_RATE);
      refillAt = now;
      if (tokens < 1) return count("rate");
      tokens -= 1;
      const g = gen;
      chain = chain.then(() => rxOne(bytes, path, src, g)).catch(() => {});
    };
  }

  function getRtcPipe(c) {
    let p = rtcPipes.get(c);
    if (!p) {
      p = makeRxPipe("P2P");
      rtcPipes.set(c, p);
    }
    return p;
  }

  async function rxOne(bytes, path, src, g) {
    const s = secrets;
    if (!s || g !== gen || !state.active) return;
    const d = dirKeys(s, state.role);
    let pt;
    try {
      pt = await window.crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: d.rxAad, tagLength: 128 },
        d.rx,
        bytes.subarray(12)
      );
    } catch (_) {
      if (g === gen) count("auth");
      return;
    }
    if (g !== gen || !state.active) return;
    let o;
    try {
      o = JSON.parse(dec.decode(pt));
    } catch (_) {
      return count("format");
    }
    if (!validEnvelope(o)) return count("format");
    if (!checkReplay(o.sid, o.seq)) return count("replay");
    handlePacket(o, path, src);
  }

  function validEnvelope(o) {
    if (!o || typeof o !== "object" || Array.isArray(o)) return false;
    if (typeof o.sid !== "string" || !SID_RE.test(o.sid) || o.sid === localSid) return false;
    if (typeof o.to !== "string" || (o.to !== "" && !SID_RE.test(o.to))) return false;
    if (!Number.isSafeInteger(o.seq) || o.seq <= 0) return false;
    if (typeof o.t !== "number" || !Number.isFinite(o.t)) return false;
    if (o.sys !== undefined) return SYS_TYPES.includes(o.sys);
    return !!o.p && typeof o.p === "object" && !Array.isArray(o.p) && TYPE_RE.test(o.p.type);
  }

  // Per-sid sliding window. Memory is only cleared by cleanupAll.
  function checkReplay(sid, seq) {
    let e = replay.get(sid);
    if (!e) {
      e = { max: 0, seen: new Set() };
      replay.set(sid, e);
      if (replay.size > REPLAY_SIDS) {
        for (const k of replay.keys()) {
          if (k !== remoteSid) {
            replay.delete(k);
            break;
          }
        }
      }
    }
    if (seq <= e.max - REPLAY_WINDOW || e.seen.has(seq)) return false;
    e.seen.add(seq);
    if (seq > e.max) {
      e.max = seq;
      for (const x of e.seen) {
        if (x <= e.max - REPLAY_WINDOW) e.seen.delete(x);
      }
    }
    return true;
  }

  // ===== PAIRING & PROTOCOL =====
  function verdict(sid, now) {
    if (sid === remoteSid) return "same";
    const hold = state.role === "host" ? 7000 : 3000;
    if (remoteSid && state.connected && now - lastPairedRxAt < hold) return "busy";
    return "new";
  }

  function promoteConnected(via) {
    if (state.transport !== via) {
      const prevTransport = state.transport;
      transportPendingFlips++;
      const nowT = Date.now();
      if (transportLogAt === 0 || nowT - transportLogAt >= 10000) {
        netLog("TRANSPORT_CHANGE", {
          from: prevTransport,
          to: via,
          flipsSinceLast: transportPendingFlips,
        });
        transportPendingFlips = 0;
        transportLogAt = nowT;
      }
    }
    state.transport = via;
    if (!state.connected) {
      state.connected = true;
      emit({
        type: "connected",
        role: state.role,
        roomCode: state.roomCode,
        transport: state.transport,
      });
    }
  }

  // A packet from a live, not-busy sid proves the peer is alive: adopt the connection if needed.
  function adoptRtc(path, src, now) {
    if (path !== "P2P" || !src) return;
    if (src === conn) {
      if (!rtcReady) {
        rtcReady = true;
        netLog("RTC_OPEN", {});
      }
      return;
    }
    if (!pending.some((e) => e.c === src)) return;
    pending = pending.filter((e) => e.c !== src);
    const old = conn;
    conn = src;
    rtcReady = true;
    connOpenedAt = now;
    netLog("RTC_OPEN", {});
    closeQuiet(old);
  }

  function pair(sid, path, now, src) {
    lastPairedRxAt = now;
    if (path === "P2P") lastRtcRxAt = now;
    else lastWsRxAt = now;
    fullSince = 0;
    lastFullAt = 0;
    const changed = remoteSid !== sid;
    if (changed) {
      if (remoteSid) netLog("NEW_REMOTE_SESSION", {});
      remoteSid = sid;
    }
    const wasConn = state.connected;
    const rtcAlive = rtcReady && now - lastRtcRxAt < 4500;
    promoteConnected(rtcAlive ? "P2P" : path);
    if (changed) {
      sendSysOn("PING", {}, path, src, sid);
      if (wasConn) {
        emit({
          type: "connected",
          role: state.role,
          roomCode: state.roomCode,
          transport: state.transport,
          reconnected: true,
        });
      }
    }
  }

  function handlePacket(o, path, src) {
    const now = Date.now();
    const toMe = o.to === localSid;

    if (o.sys !== "BYE" && now - (leftAt.get(o.sid) || 0) < 5000) return count("left");

    if (o.sys === "HELLO") {
      if (verdict(o.sid, now) === "busy") {
        count("seat");
        if (state.role === "host") sendSysOn("FULL", {}, path, src, o.sid);
        return;
      }
      if (toMe) {
        adoptRtc(path, src, now);
        pair(o.sid, path, now, src);
      }
      sendSysOn("HELLO_ACK", { echoT: o.t }, path, src, o.sid);
      return;
    }

    if (!toMe) return count("not_for_me");

    if (o.sys === "FULL") {
      if (state.role !== "guest") return count("seat");
      if (state.connected) {
        state.connected = false;
        state.transport = "none";
        remoteSid = "";
        emit({ type: "disconnected", role: state.role });
      }
      if (!fullSince || now - lastFullAt > 5000) {
        fullSince = now;
        fullEmitted = false;
        emit({ type: "full_wait" });
      }
      lastFullAt = now;
      if (!fullEmitted && now - fullSince > 9000) {
        fullEmitted = true;
        emit({ type: "full" });
      }
      return;
    }

    if (o.sys === "BYE") {
      if (o.sid !== remoteSid) return;
      const wasConn = state.connected;
      netLog("PEER_BYE", { wasConnected: wasConn });
      leftAt.set(o.sid, now);
      state.connected = false;
      state.transport = "none";
      remoteSid = "";
      lastPairedRxAt = 0;
      if (wasConn) emit({ type: "disconnected", role: state.role });
      return;
    }

    if (verdict(o.sid, now) === "busy") {
      count("seat");
      if (state.role === "host") sendSysOn("FULL", {}, path, src, o.sid);
      return;
    }

    adoptRtc(path, src, now);
    pair(o.sid, path, now, src);

    if (o.sys === "HELLO_ACK") {
      updatePing(o.echoT, now, path);
    } else if (o.sys === "PING") {
      sendSysOn("PONG", { echoT: o.t }, path, src, o.sid);
    } else if (o.sys === "PONG") {
      updatePing(o.echoT, now, path);
    } else if (!o.sys) {
      emit({ type: "data", payload: o.p });
    }
  }

  let parting = null;

  function prepareParting() {
    if (!secrets || !state.connected) return;
    const d = dirKeys(secrets, state.role);
    const g = gen;
    const obj = { sid: localSid, to: remoteSid || "", seq: ++txSeq, t: Date.now(), sys: "BYE" };
    sealFrame(obj, d.tx, d.txAad).then((frame) => {
      if (g === gen) parting = frame;
    }).catch(() => {});
  }

  function sendParting() {
    if (!state.active || !parting) return;
    if (conn && conn.open) rawRtc(conn, parting);
    rawWs(parting);
    parting = null;
  }
  if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("pagehide", sendParting);

  function startHeartbeatLoop() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      if (!state.active) return;
      const now = Date.now();
      selfHealRtc(now);
      prunePending(now);
      if (!state.connected) {
        sendSys("HELLO");
      } else {
        // A guest whose dialed conn is open but not yet accepted sends HELLO on it
        if (conn && conn.open) sendSysOn(rtcReady ? "PING" : "HELLO", {}, "P2P", conn);
        if (wsReady) sendSysOn("PING", {}, "Relay");
        prepareParting();
        const lastAnyRx = Math.max(lastRtcRxAt, lastWsRxAt);
        if (lastAnyRx > 0 && now - lastAnyRx > 12000) {
          netLog("HEARTBEAT_TIMEOUT", { silentMs: now - lastAnyRx });
          state.connected = false;
          state.transport = "none";
          emit({ type: "disconnected", role: state.role });
        }
      }
    }, 1200);
  }

  // ===== PEERJS WEBRTC TRANSPORT =====
  function hostPeerId() {
    return "fm26-" + secrets.peer;
  }

  function noteRedial(kind) {
    redialCount++;
    if (redialCount <= 10) netLog("RTC_REDIAL", {});
    lastHealAt = Date.now();
    return kind;
  }

  function closeQuiet(c) {
    if (!c) return;
    try {
      c.close();
    } catch (_) {}
  }

  function isCurrentConn(c) {
    return c === conn || pending.some((e) => e.c === c);
  }

  function prunePending(now) {
    const keep = [];
    for (const e of pending) {
      if (now - e.at > 15000) closeQuiet(e.c);
      else keep.push(e);
    }
    pending = keep;
  }

  function dropConn() {
    const old = conn;
    conn = null;
    rtcReady = false;
    closeQuiet(old);
  }

  // Checked from the heartbeat loop, at most every 6-15 s while a room is active.
  function selfHealRtc(now) {
    if (!state.active || state.role === "none" || !secrets) return;
    // Leave slow ICE negotiations time to finish while the relay already carries the room
    if (now - lastHealAt < (state.connected ? 15000 : 6000)) return;

    if (state.role === "host") {
      if (!peer || peer.destroyed) {
        noteRedial("host-recreate");
        createHostPeer();
      } else if (peer.disconnected) {
        noteRedial("host-reconnect");
        try {
          peer.reconnect();
        } catch (_) {}
      }
      return;
    }

    // Guest
    const since = Math.max(lastRtcRxAt, connOpenedAt);
    const silent = since > 0 && now - since > 10000;
    if (conn && conn.open && !silent) return;
    if (!peer || peer.destroyed) {
      noteRedial("guest-recreate");
      createGuestPeer();
    } else if (peer.disconnected) {
      noteRedial("guest-reconnect");
      try {
        peer.reconnect();
      } catch (_) {}
    } else {
      noteRedial("guest-connect");
      connectGuestConn();
    }
  }

  function createHostPeer() {
    const hasPeer = typeof window !== "undefined" && typeof window.Peer === "function";
    if (!hasPeer || !secrets || !state.active || state.role !== "host") return;
    if (peer) {
      try {
        peer.destroy();
      } catch (_) {}
    }
    let p;
    try {
      p = new window.Peer(hostPeerId(), ICE_OPTS);
    } catch (_) {
      return;
    }
    peer = p;
    p.on("open", () => {
      if (p !== peer) return;
      netLog("RTC_SIGNALING_READY", { role: state.role });
      emitRoomCodeOnce();
    });
    p.on("connection", (incoming) => {
      if (p !== peer || !state.active) return;
      const ser = incoming.serialization;
      if (ser !== undefined && ser !== "raw") {
        closeQuiet(incoming);
        return;
      }
      if (pending.length >= PENDING_MAX) {
        closeQuiet(incoming);
        return;
      }
      netLog("RTC_INCOMING", {});
      pending.push({ c: incoming, at: Date.now() });
      bindConnEvents(incoming);
    });
    p.on("error", (err) => {
      if (p !== peer) return;
      netLog("PEER_ERROR", { type: err && err.type });
      if (err && err.type === "unavailable-id" && state.active) {
        // Same id still held elsewhere: drop this peer, the heartbeat recreates it.
        try {
          p.destroy();
        } catch (_) {}
      }
      if (!wsReady && !state.connected) {
        emit({
          type: "error",
          message:
            ((err && (err.message || err.type)) || "Aviso PeerJS") + " (usando Relay WSS de respaldo)",
        });
      }
    });
  }

  function connectGuestConn() {
    if (!peer || peer.destroyed || !state.active || !secrets) return;
    dropConn();
    try {
      const c = peer.connect(hostPeerId(), { reliable: true, serialization: "raw" });
      if (c) {
        conn = c;
        bindConnEvents(c);
      }
    } catch (_) {}
  }

  function createGuestPeer() {
    const hasPeer = typeof window !== "undefined" && typeof window.Peer === "function";
    if (!hasPeer || !secrets || !state.active || state.role !== "guest") return;
    let p;
    try {
      p = new window.Peer(undefined, ICE_OPTS);
    } catch (_) {
      return;
    }
    peer = p;
    p.on("open", () => {
      if (!state.active || p !== peer) return;
      netLog("RTC_SIGNALING_READY", { role: state.role });
      connectGuestConn();
    });
    p.on("error", (err) => {
      if (p !== peer) return;
      netLog("PEER_ERROR", { type: err && err.type });
      if (!wsReady && !state.connected) {
        emit({
          type: "error",
          message:
            ((err && (err.message || err.type)) || "Aviso PeerJS") + " (conectando vía Relay WSS...)",
        });
      }
    });
  }

  function cleanupAll() {
    lastHealAt = Date.now();
    redialCount = 0;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    closeWsRelay();
    rtcReady = false;
    const oldConn = conn;
    const oldPeer = peer;
    const oldPending = pending;
    conn = null;
    peer = null;
    pending = [];
    closeQuiet(oldConn);
    oldPending.forEach((e) => closeQuiet(e.c));
    try {
      if (oldPeer) oldPeer.destroy();
    } catch (_) {}
    secrets = null;
    lastRtcRxAt = 0;
    lastWsRxAt = 0;
    connOpenedAt = 0;
    wsAttempts = 0;
    transportPendingFlips = 0;
    transportLogAt = 0;
    remoteSid = "";
    lastPairedRxAt = 0;
    fullSince = 0;
    lastFullAt = 0;
    fullEmitted = false;
    txSeq = 0;
    codeEmitted = false;
    replay.clear();
    leftAt.clear();
    parting = null;
  }

  function bindConnEvents(c) {
    let opened = false;
    const handleOpen = () => {
      if (opened || !isCurrentConn(c)) return;
      opened = true;
      if (c === conn) connOpenedAt = Date.now();
      sendSysOn("HELLO", {}, "P2P", c);
    };

    c.on("open", handleOpen);
    if (c.open) handleOpen();

    c.on("data", (payload) => {
      if (!isCurrentConn(c)) return;
      const bytes = toBytes(payload);
      if (!bytes) return count("format");
      getRtcPipe(c)(bytes, c);
    });

    c.on("close", () => {
      if (c !== conn) {
        pending = pending.filter((e) => e.c !== c);
        return;
      }
      conn = null;
      rtcReady = false;
      // Only mark disconnected if WSS Relay isn't actively carrying the session
      const wsAlive = wsReady && Date.now() - lastWsRxAt < 5000;
      netLog("RTC_CLOSED", { relayAlive: wsAlive });
      if (wsAlive) {
        state.transport = "Relay";
      } else if (state.connected) {
        state.connected = false;
        state.transport = "none";
        emit({ type: "disconnected", role: state.role });
      }
    });

    c.on("error", (err) => {
      if (!isCurrentConn(c)) return;
      netLog("RTC_ERROR", { type: err && err.type });
      // Non-fatal if WSS Relay is available; only surface error if neither transport is ready
      if (!wsReady && !state.connected) {
        emit({
          type: "error",
          message: (err && (err.message || err.type)) || "Aviso P2P: intentando vía Relay...",
        });
      }
    });
  }

  // ===== DERIVATION GATE =====
  // Keys are async; the room state is already active. Store secrets only if still the same room.
  function beginKeys(myGen, code, after) {
    deriveSecrets(code).then(
      (s) => {
        if (myGen !== gen || !state.active) return;
        secrets = s;
        after();
      },
      () => {
        if (myGen === gen && state.active) {
          emit({ type: "error", message: "No se pudo preparar el cifrado de la sala. Intenta de nuevo." });
        }
      }
    );
  }

  function setMpMode(mode) {
    state.mpMode = mode === "coop" ? "coop" : "rivals";
    return getState();
  }

  function getState() {
    const lastRx = Math.max(lastRtcRxAt, lastWsRxAt);
    return { ...state, lastRxAgoMs: lastRx > 0 ? Date.now() - lastRx : null };
  }

  function hostRoom(mpMode, onEvent, opts) {
    eventCb = typeof onEvent === "function" ? onEvent : null;
    if (!isSupported()) {
      emit({ type: "error", message: UNSUPPORTED_MSG });
      return getState();
    }
    const hasPeer = typeof window.Peer === "function";

    cleanupAll();
    state.mpMode = mpMode === "coop" ? "coop" : "rivals";
    const reuse = normalizeCode(opts && opts.code);
    cleanRoomCode = reuse || genCode();
    localSid = genSid();
    const myGen = ++gen;

    state.active = true;
    state.role = "host";
    state.roomCode = formatCode(cleanRoomCode);
    state.connected = false;
    state.transport = "none";
    state.pingMs = 0;

    startHeartbeatLoop();
    beginKeys(myGen, cleanRoomCode, () => {
      startWsRelay();
      if (hasPeer) createHostPeer();
    });

    // Fallback: ensure room code displays within 700ms even if signaling server is slow
    setTimeout(() => {
      if (state.active && state.role === "host") emitRoomCodeOnce();
    }, 700);

    return getState();
  }

  function genCode() {
    return randomChars(CODE_LEN);
  }

  function joinRoom(inputCode, onEvent) {
    eventCb = typeof onEvent === "function" ? onEvent : null;
    if (!isSupported()) {
      emit({ type: "error", message: UNSUPPORTED_MSG });
      return getState();
    }
    const hasPeer = typeof window.Peer === "function";

    const cleanCode = normalizeCode(inputCode);
    if (!cleanCode) {
      emit({
        type: "error",
        message: "Código inválido. Debe tener 10 caracteres (ej. FM-7K2QM-X9RTB).",
      });
      return getState();
    }

    cleanupAll();
    cleanRoomCode = cleanCode;
    localSid = genSid();
    const myGen = ++gen;

    state.active = true;
    state.role = "guest";
    state.roomCode = formatCode(cleanCode);
    state.connected = false;
    state.transport = "none";
    state.pingMs = 0;

    startHeartbeatLoop();
    beginKeys(myGen, cleanCode, () => {
      startWsRelay();
      if (hasPeer) createGuestPeer();
    });

    return getState();
  }

  function sendRtcNow(frame) {
    return !!conn && rtcReady && rawRtc(conn, frame);
  }

  function send(payload) {
    if (!state.active || !payload || !secrets) return false;
    const cleanPayload = sanitizeObject(payload);
    const isHighFreq = cleanPayload.type === "STATE_SNAP";
    if (isHighFreq && txPending > TX_QUEUE_MAX) return false;
    if (!(conn && conn.open && rtcReady) && !wsReady) return false;

    const obj = {
      sid: localSid,
      to: remoteSid || "",
      seq: ++txSeq,
      t: Date.now(),
      p: cleanPayload,
    };

    // Path choice happens at transmit time. Telemetry goes over the fastest healthy link.
    const route = isHighFreq
      ? (frame) => {
          if (rtcHealthy(Date.now()) && sendRtcNow(frame)) return;
          rawWs(frame);
        }
      : (frame) => {
          sendRtcNow(frame);
          rawWs(frame);
        };
    enqueue(obj, route);
    return true;
  }

  function disconnect() {
    // Capture everything BYE needs, then detach so the room can be reopened right away
    let bye = null;
    if (state.active && secrets) {
      const d = dirKeys(secrets, state.role);
      const mkBye = () => ({
        sid: localSid,
        to: remoteSid || "",
        seq: ++txSeq,
        t: Date.now(),
        sys: "BYE",
      });
      bye = {
        key: d.tx,
        aad: d.txAad,
        rtc: conn ? { c: conn, obj: mkBye() } : null,
        ws: wsReady && ws && ws.readyState === 1 ? { sock: ws, topic: pubTopic(), obj: mkBye() } : null,
      };
    }
    const captured = {
      sock: ws,
      conn,
      peer,
      pending: pending.map((e) => e.c),
    };

    gen++;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (wsRetryTimer) {
      clearTimeout(wsRetryTimer);
      wsRetryTimer = null;
    }
    if (wsPingTimer) {
      clearInterval(wsPingTimer);
      wsPingTimer = null;
    }
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
    }
    ws = null;
    wsReady = false;
    conn = null;
    peer = null;
    pending = [];
    rtcReady = false;
    secrets = null;
    parting = null;
    eventCb = null;
    cleanRoomCode = "";
    remoteSid = "";
    lastPairedRxAt = 0;
    fullSince = 0;
    lastFullAt = 0;
    codeEmitted = false;
    lastRtcRxAt = 0;
    lastWsRxAt = 0;
    connOpenedAt = 0;

    state.active = false;
    state.role = "none";
    state.roomCode = "";
    state.connected = false;
    state.transport = "none";
    state.pingMs = 0;

    if (bye) {
      (async () => {
        try {
          if (bye.rtc && bye.rtc.c && bye.rtc.c.open) {
            const f = await sealFrame(bye.rtc.obj, bye.key, bye.aad);
            if (bye.rtc.c.open) bye.rtc.c.send(f);
          }
        } catch (_) {}
        try {
          if (bye.ws) {
            const f = await sealFrame(bye.ws.obj, bye.key, bye.aad);
            bye.ws.sock.send(mqttPublishPkt(bye.ws.topic, f));
          }
        } catch (_) {}
      })();
    }
    setTimeout(() => {
      try {
        if (captured.sock) captured.sock.close();
      } catch (_) {}
      closeQuiet(captured.conn);
      captured.pending.forEach(closeQuiet);
      try {
        if (captured.peer) captured.peer.destroy();
      } catch (_) {}
    }, 200);

    return getState();
  }

  if (typeof window !== "undefined") {
    window.FMNet2P = {
      setMpMode,
      getState,
      hostRoom,
      joinRoom,
      send,
      disconnect,
      isSupported,
      normalizeCode,
      formatCode,
      CODE_LEN,
    };
  }
})();
