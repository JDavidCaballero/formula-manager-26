// Formula Manager 26 — Hybrid WebRTC P2P + WSS Relay Multiplayer Transport
// Automatic CGNAT / Symmetric NAT / Firewall traversal (PeerJS JSON + MQTT-over-WSS fallback)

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
  let conn = null;
  let rtcReady = false;
  let lastRtcRxAt = 0;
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
  let localSid = "";
  let remoteSid = "";
  let txSeq = 0;
  const seenKeys = [];
  const seenSet = new Set();

  const enc = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  const dec = typeof TextDecoder !== "undefined" ? new TextDecoder() : null;

  function genCode(len = 4) {
    let out = "";
    for (let i = 0; i < len; i++) {
      out += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    return out;
  }

  function normalizeJoinCode(inputCode) {
    return String(inputCode || "")
      .trim()
      .replace(/\s+/g, "")
      .toUpperCase()
      .replace(/^FM-?/i, "")
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 4);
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

  // pingMs comes from P2P replies while the direct channel is alive, otherwise from any reply.
  function updatePing(echoT, now, via) {
    if (!echoT) return;
    const rtcAlive = rtcReady && now - lastRtcRxAt < 4500;
    if (via === "P2P" || !rtcAlive) state.pingMs = Math.max(1, now - echoT);
  }

  function emitRoomCodeOnce() {
    if (codeEmitted || state.role !== "host" || !state.active) return;
    codeEmitted = true;
    emit({
      type: "code",
      roomCode: state.roomCode,
      peerId: "fm26-p2p-" + cleanRoomCode,
    });
  }

  function markSeen(sid, seq) {
    if (!sid || !seq) return false;
    const key = sid + ":" + seq;
    if (seenSet.has(key)) return true;
    seenSet.add(key);
    seenKeys.push(key);
    if (seenKeys.length > 600) {
      const oldest = seenKeys.shift();
      seenSet.delete(oldest);
    }
    return false;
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

  function mqttPublishPkt(topic, jsonStr) {
    const tb = enc.encode(topic);
    const mb = enc.encode(jsonStr);
    const remLen = 2 + tb.length + mb.length;
    const vl = mqttVarLen(remLen);
    const pkt = new Uint8Array(1 + vl.length + remLen);
    let o = 0;
    pkt[o++] = 0x30;
    for (let i = 0; i < vl.length; i++) pkt[o++] = vl[i];
    pkt[o++] = (tb.length >> 8) & 0xff;
    pkt[o++] = tb.length & 0xff;
    pkt.set(tb, o);
    o += tb.length;
    pkt.set(mb, o);
    return pkt;
  }

  function getSubTopic() {
    return `fm26/v4/${cleanRoomCode}/${state.role === "host" ? "to_host" : "to_guest"}`;
  }

  function getPubTopic() {
    return `fm26/v4/${cleanRoomCode}/${state.role === "host" ? "to_guest" : "to_host"}`;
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
    if (!state.active || !cleanRoomCode || !enc || !dec) return;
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
        const cid = `fm26_${cleanRoomCode}_${state.role}_${localSid}`;
        socket.send(mqttConnectPkt(cid));
      } catch (_) {
        clearTimeout(connectGuard);
        scheduleWsFailover();
      }
    };

    socket.onmessage = (ev) => {
      if (ws !== socket || !state.active || !ev.data) return;
      const buf = new Uint8Array(ev.data);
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
              socket.send(mqttSubscribePkt(getSubTopic()));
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
          // SUBACK — Relay ready!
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
          sendSysPacket("HELLO");
        } else if (pktType === 3) {
          // PUBLISH
          if (pkt.length < 2) continue;
          const qos = (firstByte >> 1) & 0x03;
          const topicLen = (pkt[0] << 8) | pkt[1];
          const bodyStart = 2 + topicLen + (qos > 0 ? 2 : 0);
          if (bodyStart > pkt.length) continue;
          try {
            const rawJson = dec.decode(pkt.subarray(bodyStart));
            const env = JSON.parse(rawJson);
            handleIncomingEnvelope(env, "Relay");
          } catch (_) {
            netLog("PARSE_ERROR", { len: pkt.length });
          }
        }
      }
    };

    socket.onerror = () => {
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

  // ===== TRANSPORT DISPATCH & HEARTBEAT =====
  function sendOverRtc(env) {
    if (!conn || !conn.open || !rtcReady) return false;
    try {
      conn.send(env);
      return true;
    } catch (_) {
      return false;
    }
  }

  function sendOverWs(env) {
    if (!ws || !wsReady || ws.readyState !== 1) return false;
    try {
      const jsonStr = safeJsonStringify(env);
      ws.send(mqttPublishPkt(getPubTopic(), jsonStr));
      return true;
    } catch (_) {
      return false;
    }
  }

  function sendSysPacket(sysType, extra) {
    if (!state.active) return;
    const env = {
      _fm: 1,
      sid: localSid,
      sys: sysType,
      t: Date.now(),
      ...(extra || {}),
    };
    sendOverRtc(env);
    sendOverWs(env);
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

  function handleIncomingEnvelope(raw, via) {
    if (!raw || typeof raw !== "object") return;
    const now = Date.now();
    if (via === "P2P") lastRtcRxAt = now;
    if (via === "Relay") lastWsRxAt = now;

    // Backwards-compatible unwrap if raw payload came directly
    if (!raw._fm) {
      promoteConnected(via);
      emit({ type: "data", payload: raw });
      return;
    }

    if (raw.sid && raw.sid === localSid) return;
    const isNewRemoteSession = !!(raw.sid && remoteSid && remoteSid !== raw.sid);
    if (isNewRemoteSession) netLog("NEW_REMOTE_SESSION", {});
    if (raw.sid && remoteSid !== raw.sid) {
      remoteSid = raw.sid;
    }

    if (raw.sys) {
      if (raw.sys === "HELLO") {
        sendSysPacket("HELLO_ACK", { echoT: raw.t || now });
        const wasAlreadyConn = state.connected;
        promoteConnected(via);
        if (wasAlreadyConn && isNewRemoteSession) {
          emit({
            type: "connected",
            role: state.role,
            roomCode: state.roomCode,
            transport: state.transport,
            reconnected: true,
          });
        }
      } else if (raw.sys === "HELLO_ACK") {
        updatePing(raw.echoT, now, via);
        promoteConnected(via);
      } else if (raw.sys === "PING") {
        sendSysPacket("PONG", { echoT: raw.t || now });
        promoteConnected(via);
      } else if (raw.sys === "PONG") {
        updatePing(raw.echoT, now, via);
        // Prefer P2P badge whenever direct WebRTC is alive
        const rtcAlive = rtcReady && now - lastRtcRxAt < 4500;
        promoteConnected(rtcAlive ? "P2P" : via);
      } else if (raw.sys === "BYE") {
        const wasConn = state.connected;
        netLog("PEER_BYE", { wasConnected: wasConn });
        state.connected = false;
        state.transport = "none";
        if (wasConn) emit({ type: "disconnected", role: state.role });
      }
      return;
    }

    if (raw.seq && markSeen(raw.sid || "peer", raw.seq)) {
      return; // Deduplicate dual-path packet
    }

    const rtcAlive = rtcReady && now - lastRtcRxAt < 4500;
    promoteConnected(rtcAlive ? "P2P" : via);
    if (raw.p && typeof raw.p === "object") {
      emit({ type: "data", payload: raw.p });
    }
  }

  function startHeartbeatLoop() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      if (!state.active) return;
      const now = Date.now();
      selfHealRtc(now);
      if (!state.connected) {
        sendSysPacket("HELLO");
      } else {
        sendSysPacket("PING");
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
  function noteRedial(kind) {
    redialCount++;
    if (redialCount <= 10) netLog("RTC_REDIAL", {});
    lastHealAt = Date.now();
    return kind;
  }

  function dropConn() {
    const old = conn;
    conn = null;
    rtcReady = false;
    if (old) {
      try {
        old.close();
      } catch (_) {}
    }
  }

  // Checked from the heartbeat loop, at most every 6-15 s while a room is active.
  function selfHealRtc(now) {
    if (!state.active || state.role === "none") return;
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
    const silent = lastRtcRxAt > 0 && now - lastRtcRxAt > 10000;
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
    if (!hasPeer || !state.active || state.role !== "host") return;
    const peerId = "fm26-p2p-" + cleanRoomCode;
    if (peer) {
      try {
        peer.destroy();
      } catch (_) {}
    }
    let p;
    try {
      p = new window.Peer(peerId, ICE_OPTS);
    } catch (_) {
      return;
    }
    peer = p;
    p.on("open", () => {
      netLog("RTC_SIGNALING_READY", { role: state.role });
      emitRoomCodeOnce();
    });
    p.on("connection", (incoming) => {
      if (p !== peer) return;
      netLog("RTC_INCOMING", {});
      if (conn && conn !== incoming) {
        try {
          conn.close();
        } catch (_) {}
      }
      conn = incoming;
      bindConnEvents(conn);
    });
    p.on("error", (err) => {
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
    if (!peer || peer.destroyed || !state.active) return;
    const targetPeerId = "fm26-p2p-" + cleanRoomCode;
    dropConn();
    try {
      const c = peer.connect(targetPeerId, { reliable: true, serialization: "json" });
      if (c) {
        conn = c;
        bindConnEvents(c);
      }
    } catch (_) {}
  }

  function createGuestPeer() {
    const hasPeer = typeof window !== "undefined" && typeof window.Peer === "function";
    if (!hasPeer || !state.active || state.role !== "guest") return;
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
    try {
      if (conn) conn.close();
    } catch (_) {}
    try {
      if (peer) peer.destroy();
    } catch (_) {}
    conn = null;
    peer = null;
    lastRtcRxAt = 0;
    lastWsRxAt = 0;
    wsAttempts = 0;
    transportPendingFlips = 0;
    transportLogAt = 0;
    remoteSid = "";
    txSeq = 0;
    codeEmitted = false;
    seenKeys.length = 0;
    seenSet.clear();
  }

  function bindConnEvents(dataConn) {
    let opened = false;
    const handleOpen = () => {
      if (opened) return;
      opened = true;
      rtcReady = true;
      netLog("RTC_OPEN", {});
      lastRtcRxAt = Date.now();
      sendSysPacket("HELLO");
      promoteConnected("P2P");
    };

    dataConn.on("open", handleOpen);
    if (dataConn.open) handleOpen();

    dataConn.on("data", (payload) => {
      handleIncomingEnvelope(payload, "P2P");
    });

    dataConn.on("close", () => {
      if (conn === dataConn) {
        conn = null;
        rtcReady = false;
      }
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

    dataConn.on("error", (err) => {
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
    const hasPeer = typeof window !== "undefined" && typeof window.Peer === "function";
    const hasWs = typeof window !== "undefined" && typeof window.WebSocket === "function";
    if (!hasPeer && !hasWs) {
      emit({ type: "error", message: "Red 2J no disponible en este navegador" });
      return getState();
    }

    cleanupAll();
    state.mpMode = mpMode === "coop" ? "coop" : "rivals";
    const reuse = normalizeJoinCode(opts && opts.code);
    const reusable = reuse.length === 4 && reuse.split("").every((ch) => CODE_CHARS.includes(ch));
    cleanRoomCode = reusable ? reuse : genCode(4);
    localSid = "H" + genCode(5);

    state.active = true;
    state.role = "host";
    state.roomCode = "FM-" + cleanRoomCode;
    state.connected = false;
    state.transport = "none";
    state.pingMs = 0;

    startWsRelay();
    startHeartbeatLoop();

    if (hasPeer) createHostPeer();

    // Fallback: ensure room code displays within 700ms even if signaling server is slow
    setTimeout(() => {
      if (state.active && state.role === "host") emitRoomCodeOnce();
    }, 700);

    return getState();
  }

  function joinRoom(inputCode, onEvent) {
    eventCb = typeof onEvent === "function" ? onEvent : null;
    const hasPeer = typeof window !== "undefined" && typeof window.Peer === "function";
    const hasWs = typeof window !== "undefined" && typeof window.WebSocket === "function";
    if (!hasPeer && !hasWs) {
      emit({ type: "error", message: "Red 2J no disponible en este navegador" });
      return getState();
    }

    const cleanCode = normalizeJoinCode(inputCode);
    if (cleanCode.length !== 4) {
      emit({ type: "error", message: "Código inválido. Ingresa 4 caracteres (ej. FM-48K2)." });
      return getState();
    }

    cleanupAll();
    cleanRoomCode = cleanCode;
    localSid = "G" + genCode(5);

    state.active = true;
    state.role = "guest";
    state.roomCode = "FM-" + cleanCode;
    state.connected = false;
    state.transport = "none";
    state.pingMs = 0;

    startWsRelay();
    startHeartbeatLoop();

    if (hasPeer) createGuestPeer();

    return getState();
  }

  function send(payload) {
    if (!state.active || !payload) return false;
    const cleanPayload = sanitizeObject(payload);
    const env = {
      _fm: 1,
      sid: localSid,
      seq: ++txSeq,
      p: cleanPayload,
    };

    const isHighFreq = cleanPayload.type === "STATE_SNAP";
    const now = Date.now();
    const rtcHealthy = rtcReady && conn && conn.open && (lastRtcRxAt === 0 || now - lastRtcRxAt < 3800);

    if (isHighFreq) {
      // Send high-frequency telemetry over fastest healthy link; fallback seamlessly to WSS Relay
      if (rtcHealthy && sendOverRtc(env)) return true;
      return sendOverWs(env);
    }

    // Critical control packets (RACE_START_SYNC, QUALY, PLAYER_CMD, WELCOME, FINISH) go over BOTH active paths (deduplicated on rx)
    const sentRtc = sendOverRtc(env);
    const sentWs = sendOverWs(env);
    return sentRtc || sentWs;
  }

  function disconnect() {
    if (state.active) {
      sendSysPacket("BYE");
    }
    cleanupAll();
    eventCb = null;
    cleanRoomCode = "";
    state.active = false;
    state.role = "none";
    state.roomCode = "";
    state.connected = false;
    state.transport = "none";
    state.pingMs = 0;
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
    };
  }
})();
