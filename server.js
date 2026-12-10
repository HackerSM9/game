// ============================================================
// Wobble Dash - server.js
// ------------------------------------------------------------
// This file is the "post office" for the game.
// It does NOT run the game logic. It only:
//   1. Creates rooms (with a 4-letter code)
//   2. Relays messages between the big screen (host) and phones
//   3. Keeps track of who is in each room (name + color)
//   4. Lets a disconnected player reclaim their character
//      if they rejoin with the same name within 60 seconds
//
// Run with:  npm start
// Then open: http://<your-laptop-IP>:3000/host.html
// ============================================================

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const QRCode = require("qrcode");
const os = require("os");
const crypto = require("crypto");
const path = require("path");

// ---------- Settings ----------
const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 8; // room supports 2 to 8 players
const MIN_PLAYERS = 2; // need at least 2 to start
const RECLAIM_WINDOW_MS = 60 * 1000; // 60 seconds to reclaim a character

// 8 bright, easy-to-tell-apart colors. Each player gets one automatically.
const COLORS = [
  { name: "Ruby Red", hex: "#e74c3c" },
  { name: "Sky Blue", hex: "#3498db" },
  { name: "Lime Green", hex: "#2ecc71" },
  { name: "Sunny Yellow", hex: "#f1c40f" },
  { name: "Grape Purple", hex: "#9b59b6" },
  { name: "Tangerine", hex: "#e67e22" },
  { name: "Bubblegum Pink", hex: "#fd79a8" },
  { name: "Ocean Teal", hex: "#00cec9" },
];

// Letters that are easy to read on a phone. No I, O, 0, 1 (easy to confuse).
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";

// ---------- Find this computer's Wi-Fi IP ----------
// The QR code must point to this IP so phones on the same Wi-Fi can reach us.
// We prefer 192.168.x.x (most home routers), then 10.x, then 172.16-31.x.
function getLanIp() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === "IPv4" && !net.internal) {
        let score = 3;
        if (net.address.startsWith("192.168.")) score = 0;
        else if (net.address.startsWith("10.")) score = 1;
        else if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(net.address)) score = 2;
        candidates.push({ address: net.address, score });
      }
    }
  }
  candidates.sort((a, b) => a.score - b.score);
  return candidates.length > 0 ? candidates[0].address : "localhost";
}

const LAN_IP = getLanIp();
// ---------- Public URL (for internet hosting) ----------
// Locally, the QR points at http://<LAN-IP>:<PORT> like before.
// When the game is deployed to a public host, set the PUBLIC_URL
// environment variable (e.g. PUBLIC_URL=https://wobble-dash.onrender.com)
// and the QR / join links will point there instead.
const PUBLIC_URL = (process.env.PUBLIC_URL || "").replace(/\/+$/, "");
const JOIN_BASE = PUBLIC_URL || `http://${LAN_IP}:${PORT}`;

// ---------- Room helpers ----------
function makeRoomCode() {
  // Make a 4-letter code that is not already in use.
  while (true) {
    let code = "";
    for (let i = 0; i < 4; i++) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
}

function makeToken() {
  // A secret token so only the real host screen can reclaim a room.
  return crypto.randomBytes(8).toString("hex");
}

function publicPlayerList(room) {
  // Only send the fields the screens need. Never send socket IDs to other players.
  return Array.from(room.players.values()).map((p) => ({
    name: p.name,
    colorName: p.color.name,
    colorHex: p.color.hex,
    ready: p.ready,
    connected: p.connected,
  }));
}

function broadcastPlayerList(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return;
  io.to("room:" + roomCode).emit("room:playerList", {
    code: roomCode,
    players: publicPlayerList(room),
    connectedCount: Array.from(room.players.values()).filter((p) => p.connected)
      .length,
    maxPlayers: MAX_PLAYERS,
    minPlayers: MIN_PLAYERS,
  });
}

function pickFreeColor(room) {
  // Give the player the first color nobody else is using (even if disconnected).
  const used = new Set(Array.from(room.players.values()).map((p) => p.color.hex));
  for (const c of COLORS) {
    if (!used.has(c.hex)) return c;
  }
  return null; // room is full
}

// Clamp a joystick axis to [-1, 1]. Nonsense values become 0.
function clampAxis(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-1, Math.min(1, n));
}

// ---------- Express + Socket.IO setup ----------
const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Serve everything in /public (host.html, controller.html, css, js)
app.use(express.static(path.join(__dirname, "public")));

// Opening http://<IP>:3000/ shows the landing page (Host or Controller choice).
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// Tiny health check (useful for testing: curl http://<IP>:3000/api/health)
app.get("/api/health", (req, res) => {
  res.json({ ok: true, ip: LAN_IP, port: PORT, rooms: rooms.size, publicUrl: PUBLIC_URL || null });
});

// rooms: Map of roomCode -> room object
// room = { code, hostToken, hostSocketId, state, players: Map(socketId -> player), timers }
const rooms = new Map();

// Build the "join info" (URL + QR image) for a room code.
// Centralized so both room creation and room reclaim use the same base URL.
async function buildRoomCreated(code, hostToken) {
  const joinUrl = `${JOIN_BASE}/controller.html?room=${code}`;
  let qrDataUrl = "";
  try {
    qrDataUrl = await QRCode.toDataURL(joinUrl, { width: 260, margin: 1 });
  } catch (e) {
    console.error("QR error:", e.message);
  }
  return {
    code,
    joinUrl,
    qrDataUrl,
    lanIp: LAN_IP,
    port: PORT,
    hostToken,
    maxPlayers: MAX_PLAYERS,
    minPlayers: MIN_PLAYERS,
  };
}

// ---------- Socket.IO: the message handling ----------
// Create a brand-new room for this host socket and send the details.
// Used both for "host pressed refresh with no saved room" and as the
// safety net when a saved room has expired or the server restarted.
async function createRoomForHost(socket) {
  const code = makeRoomCode();
  const hostToken = makeToken();
  const room = {
    code,
    hostToken,
    hostSocketId: socket.id,
    state: "lobby", // "lobby" for now; M3/M4 will add "playing"
    players: new Map(),
    hostTimer: null,
  };
  rooms.set(code, room);
  socket.join("room:" + code);
  socket.data.role = "host";
  socket.data.roomCode = code;

  socket.emit("host:roomCreated", await buildRoomCreated(code, room.hostToken));
  broadcastPlayerList(code);
  console.log(`Room ${code} created. Join URL: ${JOIN_BASE}/controller.html?room=${code}`);
}

io.on("connection", (socket) => {
  console.log("A screen connected:", socket.id);

  // ---- HOST: create a new room ----
  socket.on("host:createRoom", () => createRoomForHost(socket));

  // ---- HOST: reclaim a room after a refresh ----
  // The host page saves {code, hostToken} in sessionStorage, so a refresh
  // can take the room back within the 60-second window.
  socket.on("host:reclaim", async ({ code, hostToken } = {}) => {
    const room = rooms.get((code || "").toUpperCase());
    if (!room || room.hostToken !== hostToken) {
      // The saved room is gone (server restarted or 60s passed with the
      // host away). Never leave the screen stuck on "----" — make a
      // fresh room immediately.
      socket.emit("host:error", {
        message: "Previous room had expired — made you a fresh room.",
      });
      await createRoomForHost(socket);
      return;
    }
    if (room.hostTimer) clearTimeout(room.hostTimer);
    room.hostSocketId = socket.id;
    socket.join("room:" + room.code);
    socket.data.role = "host";
    socket.data.roomCode = room.code;

    socket.emit("host:roomCreated", await buildRoomCreated(room.code, room.hostToken));
    broadcastPlayerList(room.code);
    console.log(`Room ${room.code} reclaimed by host ${socket.id}`);
  });

  // ---- PLAYER: join a room ----
  socket.on("player:join", ({ code, name } = {}) => {
    const roomCode = (code || "").toUpperCase().trim();
    const cleanName = (name || "").trim().slice(0, 12);
    const room = rooms.get(roomCode);

    if (!room) {
      socket.emit("player:error", { message: "Room not found. Check the code." });
      return;
    }
    if (!cleanName) {
      socket.emit("player:error", { message: "Please enter a name." });
      return;
    }

    // Reclaim: same name (case-insensitive) from a disconnected player.
    for (const p of room.players.values()) {
      if (!p.connected && p.name.toLowerCase() === cleanName.toLowerCase()) {
        if (p.timer) clearTimeout(p.timer);
        room.players.delete(p.socketId);
        p.socketId = socket.id;
        p.connected = true;
        p.ready = false;
        room.players.set(socket.id, p);
        socket.join("room:" + roomCode);
        socket.data.role = "player";
        socket.data.roomCode = roomCode;
        socket.emit("player:joined", {
          code: roomCode,
          player: { name: p.name, colorName: p.color.name, colorHex: p.color.hex },
        });
        broadcastPlayerList(roomCode);
        console.log(`${p.name} reclaimed their character in room ${roomCode}`);
        return;
      }
    }

    // Name already taken by someone still connected?
    for (const p of room.players.values()) {
      if (p.connected && p.name.toLowerCase() === cleanName.toLowerCase()) {
        socket.emit("player:error", { message: "That name is taken. Pick another." });
        return;
      }
    }

    // Room full?
    if (room.players.size >= MAX_PLAYERS) {
      socket.emit("player:error", { message: "This room is full (8 players)." });
      return;
    }

    const color = pickFreeColor(room);
    if (!color) {
      socket.emit("player:error", { message: "This room is full (8 players)." });
      return;
    }

    const player = {
      socketId: socket.id,
      name: cleanName,
      color,
      ready: false,
      connected: true,
      timer: null,
    };
    room.players.set(socket.id, player);
    socket.join("room:" + roomCode);
    socket.data.role = "player";
    socket.data.roomCode = roomCode;

    socket.emit("player:joined", {
      code: roomCode,
      player: { name: player.name, colorName: color.name, colorHex: color.hex },
    });
    broadcastPlayerList(roomCode);
    console.log(`${player.name} joined room ${roomCode} as ${color.name}`);
  });

  // ---- PLAYER: toggle Ready ----
  socket.on("player:setReady", ({ ready } = {}) => {
    const roomCode = socket.data.roomCode;
    const room = rooms.get(roomCode);
    if (!room) return;
    const player = room.players.get(socket.id);
    if (!player) return;
    player.ready = !!ready;
    broadcastPlayerList(roomCode);
  });

  // ---- HOST: start the game ----
  // In M1 this just told everyone "game starting".
  // Now it launches the Phaser race on the big screen.
  // "solo" lets ONE player start for testing (skip the 2-player rule).
  socket.on("host:start", ({ solo } = {}) => {
    const roomCode = socket.data.roomCode;
    const room = rooms.get(roomCode);
    if (!room || room.hostSocketId !== socket.id) return;
    const connected = Array.from(room.players.values()).filter((p) => p.connected);
    const soloOk = solo === true && connected.length >= 1;
    if (connected.length < MIN_PLAYERS && !soloOk) {
      socket.emit("host:error", {
        message: `Need at least ${MIN_PLAYERS} players to start (tick “Solo tester” for a 1-player test).`,
      });
      return;
    }
    room.state = "playing";
    io.to("room:" + roomCode).emit("game:start", {
      code: roomCode,
      players: publicPlayerList(room),
      solo: soloOk,
    });
    console.log(`Room ${roomCode}: game starting with ${connected.length} player(s)${soloOk ? " (solo tester)" : ""}`);
  });

  // ---- PLAYER: relay joystick input to the big screen ----
  // Phones send ~25 messages/second with {x, y, jump, dive}.
  // The server sanitizes and forwards them to the host, nothing else.
  socket.on("player:input", (data = {}) => {
    const roomCode = socket.data.roomCode;
    const room = rooms.get(roomCode);
    if (!room) return;
    const player = room.players.get(socket.id);
    if (!player) return;
    const hostId = room.hostSocketId;
    if (!hostId) return;
    io.to(hostId).emit("game:input", {
      name: player.name,
      x: clampAxis(data.x),
      y: clampAxis(data.y),
      jump: !!data.jump,
      dive: !!data.dive,
    });
  });

  // ---- HOST: push a status change (Racing / Finished / Eliminated) to phones ----
  socket.on("host:playerStatus", ({ name, status } = {}) => {
    const roomCode = socket.data.roomCode;
    const room = rooms.get(roomCode);
    if (!room || room.hostSocketId !== socket.id) return;
    if (typeof name !== "string" || typeof status !== "string") return;
    socket.to("room:" + roomCode).emit("game:status", {
      name: name.slice(0, 12),
      status: status.slice(0, 20),
    });
  });

  // ---- HOST: mirror frame (positions) for the phone "YOUR VIEW" strips ----
  // The host sends a tiny snapshot ~12x/second. We sanitize and relay it
  // to the phones only — never back to the host.
  socket.on("host:mirror", (frame = {}) => {
    const roomCode = socket.data.roomCode;
    const room = rooms.get(roomCode);
    if (!room || room.hostSocketId !== socket.id) return;
    if (!Array.isArray(frame.players)) return;

    const players = frame.players.slice(0, 12).map((p) => ({
      n: String(p.n || "").slice(0, 12),
      c: String(p.c || "#ffffff").slice(0, 9),
      x: Number(p.x) || 0,
      y: Number(p.y) || 0,
      fin: p.fin ? 1 : 0,
    }));
    const cam = {
      x: Number(frame.cam && frame.cam.x) || 0,
      w: Number(frame.cam && frame.cam.w) || 1280,
    };
    socket.to("room:" + roomCode).emit("game:mirror", { cam, players });
  });

  // ---- PLAYER: send an emote (🎉 etc.) — big screen shows it over the blob ----
  const EMOTES = new Set(["🎉", "😱", "👏", "😂", "❤️", "😡", "🤯", "🐔"]);
  socket.on("player:emote", ({ emoji } = {}) => {
    const roomCode = socket.data.roomCode;
    const room = rooms.get(roomCode);
    if (!room) return;
    const player = room.players.get(socket.id);
    if (!player) return;
    if (!EMOTES.has(emoji)) return; // only known emotes fly across the room
    const hostId = room.hostSocketId;
    if (hostId) io.to(hostId).emit("game:emote", { name: player.name, emoji });
  });

  // ---- DISCONNECT: keep the slot for 60 seconds ----
  socket.on("disconnect", () => {
    const roomCode = socket.data.roomCode;
    const room = rooms.get(roomCode);
    if (!room) return;

    if (socket.data.role === "host") {
      room.hostSocketId = null;
      io.to("room:" + roomCode).emit("room:hostDisconnected", { code: roomCode });
      console.log(`Host of room ${roomCode} disconnected (60s to reclaim)`);
      room.hostTimer = setTimeout(() => {
        rooms.delete(roomCode);
        console.log(`Room ${roomCode} expired (host never returned)`);
      }, RECLAIM_WINDOW_MS);
    }

    if (socket.data.role === "player") {
      const player = room.players.get(socket.id);
      if (!player) return;
      player.connected = false;
      player.ready = false;
      broadcastPlayerList(roomCode);
      console.log(`${player.name} disconnected from room ${roomCode} (60s to reclaim)`);
      player.timer = setTimeout(() => {
        room.players.delete(socket.id);
        broadcastPlayerList(roomCode);
        console.log(`${player.name} removed from room ${roomCode} (timeout)`);
      }, RECLAIM_WINDOW_MS);
    }
  });
});

// ---------- Start the server ----------
server.listen(PORT, "0.0.0.0", () => {
  console.log("========================================");
  console.log("  Wobble Dash server is running!");
  if (PUBLIC_URL) {
    console.log("  Public URL:  " + PUBLIC_URL);
    console.log("  Big screen:  " + PUBLIC_URL + "/");
    console.log("  (QR codes point at the public URL)");
  } else {
    console.log("  Local play — big screen:  http://" + LAN_IP + ":" + PORT + "/host.html");
    console.log("  (Set PUBLIC_URL=https://your-app.onrender.com to host on the internet)");
  }
  console.log("  Phones must be able to reach this server.");
  console.log("  If the local IP looks wrong, find yours with:");
  console.log("   Windows: ipconfig |  Mac: ifconfig |  Linux: hostname -I");
  console.log("========================================");
});
