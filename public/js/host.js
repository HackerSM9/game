// ============================================================
// Wobble Dash - host.js
// Runs on the BIG SCREEN. Handles:
//   - creating (or reclaiming) a room
//   - showing the QR code, room code and join URL
//   - showing the live player list
//   - the Start button (plus a "Solo tester" option for 1-player tests)
//   - switching from the lobby to the Phaser race when the game starts
//   - showing the results overlay when the round ends
// ============================================================

// If we already had a room before a page refresh, sessionStorage
// keeps { code, hostToken } so we can reclaim it within 60 seconds.
const savedSession = JSON.parse(sessionStorage.getItem("wobbledash_host") || "null");

const socket = io();

// js/game.js (the Phaser scene) registers a handler here for the
// "game:input" messages the server forwards from the phones.
window.__wobbleAttachInput = (handler) => socket.on("game:input", handler);

// ----- Lobby elements -----
const connStatus = document.getElementById("connStatus");
const qrImg = document.getElementById("qrImg");
const roomCodeEl = document.getElementById("roomCode");
const joinUrlEl = document.getElementById("joinUrl");
const playerListEl = document.getElementById("playerList");
const playerCountEl = document.getElementById("playerCount");
const startBtn = document.getElementById("startBtn");
const startHint = document.getElementById("startHint");
const hostError = document.getElementById("hostError");
const lobbyMain = document.getElementById("lobbyMain");
const soloToggle = document.getElementById("soloToggle");

// ----- Game / results elements -----
const gameSection = document.getElementById("gameSection");
const quitGameBtn = document.getElementById("quitGameBtn");
const resultsOverlay = document.getElementById("resultsOverlay");
const resultsTitle = document.getElementById("resultsTitle");
const resultsList = document.getElementById("resultsList");
const playAgainBtn = document.getElementById("playAgainBtn");

let minPlayers = 2; // server tells us the real value
let currentPlayers = [];

// ---------- When the connection opens ----------
socket.on("connect", () => {
  connStatus.textContent = "Connected";
  connStatus.classList.add("ok");

  // If we have a saved session, try to take our room back before playing.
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

// ---------- Game start ----------
// The server echoes game:start to BOTH the big screen and the phones.
// The big screen switches to the Phaser race; the phones switch to controls.
socket.on("game:start", (data) => {
  lobbyMain.classList.add("hidden");
  gameSection.classList.remove("hidden");
  // On status changes (finished etc.), tell the phones so their
  // status line + vibration update.
  WobbleGame.start(data.players || currentPlayers, {
    onStatus: (name, status) => socket.emit("host:playerStatus", { name, status }),
  });
});

startBtn.addEventListener("click", () => {
  // "solo" lets a single tester start the game on their own.
  socket.emit("host:start", { solo: soloToggle.checked });
});

soloToggle.addEventListener("change", () => updateStartButton(currentPlayers));

quitGameBtn.addEventListener("click", () => {
  // Simplest safe reset: reload -> brand-new room for the next party.
  location.reload();
});

playAgainBtn.addEventListener("click", () => {
  location.reload();
});

// ---------- Round finished: show the results overlay ----------
// js/game.js fires this window event when the race ends.
window.addEventListener("wobble:results", (event) => {
  const { results, reason } = event.detail;
  resultsTitle.textContent =
    reason === "time" ? "Time's Up!" : "Round Complete!";
  resultsList.innerHTML = "";
  results.forEach((entry, index) => {
    const li = document.createElement("li");
    if (!entry.finished) li.classList.add("unfinished");
    const medal = ["🥇", "🥈", "🥉"][index] || `${index + 1}.`;
    li.innerHTML =
      `<span class="medal">${medal}</span>` +
      `<span style="color:${entry.colorHex}">⬤</span> ${escapeHtml(entry.name)}` +
      (entry.finished ? "" : " — DNF");
    resultsList.appendChild(li);
  });
  resultsOverlay.classList.remove("hidden");
});

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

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
  const solo = soloToggle.checked;
  const needed = solo ? 1 : minPlayers;
  const allReady = connected.length > 0 && connected.every((p) => p.ready);

  startBtn.disabled = connected.length < needed;
  if (connected.length < needed) {
    startHint.textContent = solo
      ? "Waiting for at least 1 player…"
      : `Need at least ${minPlayers} players to start (you have ${connected.length}).`;
  } else if (solo) {
    startHint.textContent = "Solo test: press Start when ready!";
  } else if (allReady) {
    startHint.textContent = "Everyone is ready! Press Start.";
  } else {
    startHint.textContent = `${connected.length} player(s) ready to roll — press Start (or wait for everyone).`;
  }
}
