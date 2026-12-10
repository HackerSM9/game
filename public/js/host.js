// ============================================================
// Wobble Dash - host.js
// Runs on the BIG SCREEN. Handles:
//   - creating (or reclaiming) a room
//   - showing the QR code, room code and join URL
//   - rendering the player grid (real players + local AI bots + test pad)
//   - the Start button (plus "Solo tester" for 1-player tests)
//   - switching between lobby / game / results
//   - copy-invite link, sound toggle, emotes over blobs
// ============================================================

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
const playerGridEl = document.getElementById("playerGrid");
const playerCountBadge = document.getElementById("playerCountBadge");
const startBtn = document.getElementById("startBtn");
const startHint = document.getElementById("startHint");
const hostError = document.getElementById("hostError");
const lobbyMain = document.getElementById("lobbyMain");
const soloToggle = document.getElementById("soloToggle");
const addBotBtn = document.getElementById("addBotBtn");
const clearBotsBtn = document.getElementById("clearBotsBtn");
const padJoinBtn = document.getElementById("padJoinBtn");
const copyCodeBtn2 = document.getElementById("copyCodeBtn2");

// ----- Game / HUD / results elements -----
const hudBar = document.getElementById("hudBar");
const hudRoomCode = document.getElementById("hudRoomCode");
const hudRound = document.getElementById("hudRound");
const gameSection = document.getElementById("gameSection");
const quitGameBtn = document.getElementById("quitGameBtn");
const copyCodeBtn = document.getElementById("copyCodeBtn");
const soundToggleBtn = document.getElementById("soundToggleBtn");
const padToggleBtn = document.getElementById("padToggleBtn");
const resultsOverlay = document.getElementById("resultsOverlay");
const resultsTitle = document.getElementById("resultsTitle");
const resultsList = document.getElementById("resultsList");
const playAgainBtn = document.getElementById("playAgainBtn");

let minPlayers = 2;
let currentPlayers = [];
let currentJoinUrl = "";

// ----- Local actors (client-side only, never sent to the server) -----
// AI bots: dumb racers that run right and hop randomly. Great for testing.
// Test Pad: a virtual player driven by the on-screen mini pad in the corner.
const BOT_COLORS = ["#e17055", "#6c5ce7", "#00b894", "#fdcb6e"];
let bots = []; // { name, colorHex, colorName, isBot }
let padJoined = false;
const padPlayer = { name: "Pad", colorHex: "#ff9f43", colorName: "Test Pad", isPad: true };

const MAX_BOTS = 4;

function localActors() {
  const actors = [...bots];
  if (padJoined) actors.push(padPlayer);
  return actors;
}

// ---------- When the connection opens ----------
socket.on("connect", () => {
  connStatus.textContent = "Connected";
  connStatus.classList.add("ok");

  if (savedSession && savedSession.code && savedSession.hostToken) {
    socket.emit("host:reclaim", savedSession);
  } else {
    socket.emit("host:createRoom");
  }
});

socket.on("disconnect", () => {
  connStatus.textContent = "Reconnecting…";
  connStatus.classList.remove("ok");
});

// ---------- Room created / reclaimed ----------
socket.on("host:roomCreated", (data) => {
  sessionStorage.setItem(
    "wobbledash_host",
    JSON.stringify({ code: data.code, hostToken: data.hostToken })
  );

  minPlayers = data.minPlayers || 2;
  currentJoinUrl = data.joinUrl;
  roomCodeEl.textContent = data.code;
  hudRoomCode.textContent = data.code;
  joinUrlEl.textContent = data.joinUrl;
  qrImg.onload = () => qrImg.classList.add("loaded");
  qrImg.src = data.qrDataUrl;
  if (!data.qrDataUrl) qrImg.classList.remove("loaded");
  hostError.textContent = "";
});

socket.on("host:error", (data) => {
  hostError.textContent = data.message || "Something went wrong.";
});

// ---------- Live player list ----------
socket.on("room:playerList", (data) => {
  currentPlayers = data.players;
  minPlayers = data.minPlayers || minPlayers;
  renderGrid();
  updateStartButton();
});

socket.on("room:hostDisconnected", () => {
  connStatus.textContent = "Reconnecting…";
  connStatus.classList.remove("ok");
});

// ---------- Game start ----------
socket.on("game:start", (data) => {
  lobbyMain.classList.add("hidden");
  hudBar.classList.remove("hidden");
  gameSection.classList.remove("hidden");
  hudRound.textContent = "Round 1 · Obstacle Race";

  // Server players + local bots/pad join the same race
  const roster = [...(data.players || currentPlayers), ...localActors()];

  WobbleGame.start(roster, {
    onStatus: (name, status) => {
      socket.emit("host:playerStatus", { name, status });
      if (status === "finished" && window.SFX) SFX.finish();
    },
    // ~12x/second during the race: lightweight positions for phone mirrors
    onMirror: (frame) => socket.emit("host:mirror", frame),
  });
});

startBtn.addEventListener("click", () => {
  if (window.SFX) SFX.go();
  socket.emit("host:start", { solo: soloToggle.checked });
});

soloToggle.addEventListener("change", updateStartButton);

quitGameBtn.addEventListener("click", () => {
  location.href = "/"; // back to the landing page
});

playAgainBtn.addEventListener("click", () => {
  location.href = "/host.html"; // fresh room for the next party
});

// ---------- Emotes flying from phones ----------
socket.on("game:emote", (data) => {
  if (!data) return;
  if (window.SFX) SFX.pop();
  if (window.WobbleGame && WobbleGame.showEmote) {
    WobbleGame.showEmote(data.name, data.emoji);
  }
});

// ---------- Copy invite link ----------
function copyInvite(btn) {
  if (!currentJoinUrl) return;
  const done = () => {
    btn.textContent = "✓ Copied!";
    btn.classList.add("copied");
    setTimeout(() => {
      btn.textContent = btn === copyCodeBtn ? "📋" : "📋 Copy join link";
      btn.classList.remove("copied");
    }, 1600);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(currentJoinUrl).then(done).catch(done);
  } else {
    // Fallback for plain HTTP on LAN (clipboard API needs HTTPS or localhost)
    const ta = document.createElement("textarea");
    ta.value = currentJoinUrl;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) { /* old browser */ }
    ta.remove();
    done();
  }
}
copyCodeBtn.addEventListener("click", () => copyInvite(copyCodeBtn));
copyCodeBtn2.addEventListener("click", () => copyInvite(copyCodeBtn2));

// ---------- Sound toggle ----------
soundToggleBtn.addEventListener("click", () => {
  const muted = window.SFX ? SFX.toggleMute() : false;
  soundToggleBtn.textContent = muted ? "🔇" : "🔊";
});

// ---------- AI bots + test pad ----------
addBotBtn.addEventListener("click", () => {
  if (bots.length >= MAX_BOTS) return;
  const n = bots.length + 1;
  bots.push({
    name: "Bot-" + n,
    colorHex: BOT_COLORS[(n - 1) % BOT_COLORS.length],
    colorName: "AI Bot",
    isBot: true,
  });
  renderGrid();
});

clearBotsBtn.addEventListener("click", () => {
  bots = [];
  renderGrid();
});

padJoinBtn.addEventListener("click", () => {
  padJoined = !padJoined;
  padJoinBtn.textContent = padJoined ? "❌ Remove Test Pad" : "🎮 Join Test Pad";
  renderGrid();
});

// ---------- Results overlay ----------
window.addEventListener("wobble:results", (event) => {
  const { results, reason } = event.detail;
  if (window.SFX) SFX.win();
  resultsTitle.textContent = reason === "time" ? "Time's Up!" : "Round Complete!";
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
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

// ---------- Render the player grid ----------
function renderGrid() {
  playerGridEl.innerHTML = "";

  // Server-connected players
  currentPlayers.forEach((p) => {
    playerGridEl.appendChild(makeCard({
      name: p.name,
      colorHex: p.colorHex,
      tag: !p.connected ? ["tag-offline", "Reconnecting…"]
           : p.ready ? ["tag-ready", "Ready ✓"]
           : ["tag-waiting", "Waiting"],
      offline: !p.connected,
      avatar: (p.name || "?").trim().charAt(0).toUpperCase(),
    }));
  });

  // Local AI bots
  bots.forEach((b) => {
    playerGridEl.appendChild(makeCard({
      name: b.name, colorHex: b.colorHex,
      tag: ["tag-bot", "AI Bot 🤖"], avatar: "🤖",
    }));
  });

  // Local test pad
  if (padJoined) {
    playerGridEl.appendChild(makeCard({
      name: padPlayer.name, colorHex: padPlayer.colorHex,
      tag: ["tag-pad", "Test Pad 🎮"], avatar: "🎮",
    }));
  }

  if (currentPlayers.length === 0 && bots.length === 0 && !padJoined) {
    const empty = document.createElement("div");
    empty.className = "empty-grid";
    empty.textContent = "Waiting for beans to join…";
    playerGridEl.appendChild(empty);
  }

  playerCountBadge.textContent = currentPlayers.length + "/8";
}

function makeCard({ name, colorHex, tag, offline, avatar }) {
  const card = document.createElement("div");
  card.className = "player-card";

  const av = document.createElement("div");
  av.className = "avatar" + (offline ? " offline" : "");
  av.style.background = colorHex;
  av.textContent = avatar;
  card.appendChild(av);

  const nm = document.createElement("div");
  nm.className = "pname";
  nm.textContent = name;
  card.appendChild(nm);

  const tg = document.createElement("div");
  tg.className = "tag " + tag[0];
  tg.textContent = tag[1];
  card.appendChild(tg);

  return card;
}

// ---------- Enable / disable the Start button ----------
function updateStartButton() {
  const connected = currentPlayers.filter((p) => p.connected);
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
    startHint.textContent = `${connected.length} player(s) — press Start (or wait for everyone).`;
  }
}
