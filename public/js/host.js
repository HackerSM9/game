// ============================================================
// Wobble Dash - host.js
// Runs on the BIG SCREEN. Handles:
//   - creating (or reclaiming) a room
//   - showing the QR code, room code and join URL
//   - showing the live player list
//   - enabling the Start button when enough players join
// ============================================================

// If we already had a room before a page refresh, sessionStorage
// keeps { code, hostToken } so we can reclaim it within 60 seconds.
const savedSession = JSON.parse(sessionStorage.getItem("wobbledash_host") || "null");

const socket = io();

// Grab all the page elements once, up front.
const connStatus = document.getElementById("connStatus");
const qrImg = document.getElementById("qrImg");
const roomCodeEl = document.getElementById("roomCode");
const joinUrlEl = document.getElementById("joinUrl");
const playerListEl = document.getElementById("playerList");
const playerCountEl = document.getElementById("playerCount");
const startBtn = document.getElementById("startBtn");
const startHint = document.getElementById("startHint");
const hostError = document.getElementById("hostError");
const startedOverlay = document.getElementById("startedOverlay");
const backBtn = document.getElementById("backBtn");

let minPlayers = 2; // server tells us the real value
let currentPlayers = [];

// ---------- When the connection opens ----------
socket.on("connect", () => {
  connStatus.textContent = "Connected";
  connStatus.classList.add("ok");

  // If we have a saved session, try to take our room back.
  // Otherwise ask the server for a brand-new room.
  if (savedSession && savedSession.code && savedSession.hostToken) {
    socket.emit("host:reclaim", savedSession);
  } else {
    socket.emit("host:createRoom");
  }
});

socket.on("disconnect", () => {
  connStatus.textContent = "Disconnected";
  connStatus.classList.remove("ok");
});

// ---------- Server replies: room created / reclaimed ----------
socket.on("host:roomCreated", (data) => {
  // Remember the session so a refresh can reclaim the room.
  sessionStorage.setItem(
    "wobbledash_host",
    JSON.stringify({ code: data.code, hostToken: data.hostToken })
  );

  minPlayers = data.minPlayers || 2;
  roomCodeEl.textContent = data.code;
  joinUrlEl.textContent = data.joinUrl;
  qrImg.onload = () => qrImg.classList.add("loaded");
  qrImg.src = data.qrDataUrl;
  if (!data.qrDataUrl) qrImg.classList.remove("loaded");
  hostError.textContent = "";
});

socket.on("host:error", (data) => {
  hostError.textContent = data.message || "Something went wrong.";
});

// ---------- Server replies: live player list ----------
socket.on("room:playerList", (data) => {
  currentPlayers = data.players;
  minPlayers = data.minPlayers || minPlayers;
  renderPlayerList(data.players);
  updateStartButton(data.players);
});

socket.on("room:hostDisconnected", () => {
  connStatus.textContent = "Reconnecting…";
  connStatus.classList.remove("ok");
});

// ---------- Game start (M1: just shows an overlay) ----------
socket.on("game:start", (data) => {
  startedOverlay.classList.remove("hidden");
});

startBtn.addEventListener("click", () => {
  socket.emit("host:start");
});

backBtn.addEventListener("click", () => {
  startedOverlay.classList.add("hidden");
  // The server set state to "playing", so ask for a fresh room next time.
  sessionStorage.removeItem("wobbledash_host");
  location.reload();
});

// ---------- Draw the player list on screen ----------
function renderPlayerList(players) {
  playerListEl.innerHTML = "";

  if (players.length === 0) {
    const li = document.createElement("li");
    li.textContent = "Waiting for players to join…";
    li.style.color = "#aaa";
    playerListEl.appendChild(li);
    playerCountEl.textContent = "0/8";
    return;
  }

  players.forEach((p) => {
    const li = document.createElement("li");

    const dot = document.createElement("span");
    dot.className = "dot";
    dot.style.background = p.colorHex;
    li.appendChild(dot);

    const name = document.createElement("span");
    name.textContent = p.name;
    li.appendChild(name);

    const status = document.createElement("span");
    if (!p.connected) {
      status.className = "offline";
      status.textContent = "Reconnecting…";
    } else if (p.ready) {
      status.className = "ready";
      status.textContent = "Ready ✓";
    } else {
      status.className = "waiting";
      status.textContent = "Not ready";
    }
    li.appendChild(status);

    playerListEl.appendChild(li);
  });

  playerCountEl.textContent = players.length + "/8";
}

// ---------- Enable / disable the Start button ----------
function updateStartButton(players) {
  const connected = players.filter((p) => p.connected);
  const allReady = connected.length > 0 && connected.every((p) => p.ready);

  startBtn.disabled = connected.length < minPlayers;
  if (connected.length < minPlayers) {
    startHint.textContent = `Need at least ${minPlayers} players to start (you have ${connected.length}).`;
  } else if (allReady) {
    startHint.textContent = "Everyone is ready! Press Start.";
  } else {
    startHint.textContent = `${connected.length} player(s) ready to roll — press Start (or wait for everyone).`;
  }
}
