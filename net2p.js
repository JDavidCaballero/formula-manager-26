// Formula Manager 26 — WebRTC P2P Multiplayer Wrapper (PeerJS)

(() => {
  const ICE_OPTS = {
    config: {
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
      ],
    },
  };

  // Ambiguous chars 0/O/1/I intentionally excluded
  const CODE_CHARS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

  const state = {
    active: false,
    role: "none", // "none" | "host" | "guest"
    roomCode: "",
    mpMode: "rivals", // "rivals" | "coop"
    connected: false,
  };

  let peer = null;
  let conn = null;
  let eventCb = null;

  function genCode() {
    let out = "";
    for (let i = 0; i < 4; i++) {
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

  function emit(evt) {
    if (typeof eventCb === "function") {
      try {
        eventCb(evt);
      } catch (_) {}
    }
  }

  function cleanupPeer() {
    try {
      if (conn) conn.close();
    } catch (_) {}
    try {
      if (peer) peer.destroy();
    } catch (_) {}
    conn = null;
    peer = null;
  }

  function setMpMode(mode) {
    state.mpMode = mode === "coop" ? "coop" : "rivals";
    return getState();
  }

  function getState() {
    return { ...state };
  }

  function bindConnEvents(dataConn, role) {
    let opened = false;
    const handleOpen = () => {
      if (opened) return;
      opened = true;
      state.connected = true;
      emit({ type: "connected", role, roomCode: state.roomCode });
    };

    dataConn.on("open", handleOpen);
    if (dataConn.open) handleOpen();

    dataConn.on("data", (payload) => {
      emit({ type: "data", payload });
    });

    dataConn.on("close", () => {
      const wasConnected = state.connected;
      state.connected = false;
      if (conn === dataConn) conn = null;
      if (wasConnected) {
        emit({ type: "disconnected", role });
      }
    });

    dataConn.on("error", (err) => {
      emit({
        type: "error",
        message: (err && (err.message || err.type)) || "Error de conexión P2P",
      });
    });
  }

  function hostRoom(mpMode, onEvent) {
    eventCb = typeof onEvent === "function" ? onEvent : null;
    if (typeof window === "undefined" || typeof window.Peer !== "function") {
      emit({ type: "error", message: "PeerJS no disponible" });
      return getState();
    }

    cleanupPeer();
    state.mpMode = mpMode === "coop" ? "coop" : "rivals";
    const code = genCode();
    const peerId = "fm26-p2p-" + code;

    state.active = true;
    state.role = "host";
    state.roomCode = "FM-" + code;
    state.connected = false;

    try {
      peer = new window.Peer(peerId, ICE_OPTS);
    } catch (err) {
      state.active = false;
      state.role = "none";
      state.roomCode = "";
      emit({ type: "error", message: (err && err.message) || "No se pudo crear la sala PeerJS" });
      return getState();
    }

    peer.on("open", () => {
      emit({ type: "code", roomCode: state.roomCode, peerId });
    });

    peer.on("connection", (incoming) => {
      if (conn && conn !== incoming) {
        try {
          conn.close();
        } catch (_) {}
      }
      conn = incoming;
      bindConnEvents(conn, "host");
    });

    peer.on("error", (err) => {
      emit({
        type: "error",
        message: (err && (err.message || err.type)) || "Error en servidor de señalización",
      });
    });

    return getState();
  }

  function joinRoom(inputCode, onEvent) {
    eventCb = typeof onEvent === "function" ? onEvent : null;
    if (typeof window === "undefined" || typeof window.Peer !== "function") {
      emit({ type: "error", message: "PeerJS no disponible" });
      return getState();
    }

    const cleanCode = normalizeJoinCode(inputCode);
    if (cleanCode.length !== 4) {
      emit({ type: "error", message: "Código inválido. Ingresa 4 caracteres (ej. FM-48K2)." });
      return getState();
    }

    cleanupPeer();
    const targetPeerId = "fm26-p2p-" + cleanCode;

    state.active = true;
    state.role = "guest";
    state.roomCode = "FM-" + cleanCode;
    state.connected = false;

    try {
      peer = new window.Peer(undefined, ICE_OPTS);
    } catch (err) {
      state.active = false;
      state.role = "none";
      state.roomCode = "";
      emit({ type: "error", message: (err && err.message) || "No se pudo iniciar PeerJS" });
      return getState();
    }

    peer.on("open", () => {
      try {
        conn = peer.connect(targetPeerId, { reliable: true });
        if (conn) {
          bindConnEvents(conn, "guest");
        } else {
          emit({ type: "error", message: "No se pudo conectar con la sala " + state.roomCode });
        }
      } catch (err) {
        emit({ type: "error", message: (err && err.message) || "Error al conectar con el Host" });
      }
    });

    peer.on("error", (err) => {
      emit({
        type: "error",
        message: (err && (err.message || err.type)) || "Error al conectar con la sala",
      });
    });

    return getState();
  }

  function send(payload) {
    if (!conn || !conn.open) return false;
    try {
      conn.send(payload);
      return true;
    } catch (_) {
      return false;
    }
  }

  function disconnect() {
    cleanupPeer();
    eventCb = null;
    state.active = false;
    state.role = "none";
    state.roomCode = "";
    state.connected = false;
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
