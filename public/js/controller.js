// ============================================================
// Wobble Dash - controller.js
// Runs on the PHONE. In M1 this handles:
//   - joining a room (code + name)
//   - showing your assigned name/colour
//   - the Ready button
//   - auto-rejoin after a connection drop
// M2 adds the joystick + jump input sending.
// ============================================================

const socket = io();

// ----- Page elements -----
const joinScreen = document.getElementById("joinScreen");
const lobbyScreen = document.getElementById("lobbyScreen");
const gameScreen = document.getElementById("gameScreen");

const joinForm = document.getElementById("joinForm");
const roomInput = document.getElementById("roomInput");
const nameInput = document.getElementById("nameInput");
const joinError = document.getElementById("joinError");

const playerDot = document.getElementById("playerDot");
const playerName = document.getElementById("playerName");
const playerColor = document.getElementById("playerColor");
const lobbyStatus = document.getElementById("lobbyStatus");
const readyBtn = document.getElementById("readyBtn");
const hostGone = document.getElementById("hostGone");

const gamePlayerName = document.getElementById("gamePlayerName");
const gameStatus = document.getElementById("gameStatus");
const reconnectNote = document.getElementById("reconnectNote");

// Remember what we joined as, so we can auto-rejoin after a drop.
let myPlayer = null; // { name, colorName, colorHex, room }
let ready = false;

// Prefill the room code from the QR link (?room=ABCD)
const urlParams = new URLSearchParams(window.location.search);
const roomFromUrl = urlParams.get("room");
if (roomFromUrl) roomInput.value = roomFromUrl.toUpperCase().slice(0, 4);

// ----- Try to keep the phone screen awake -----
// Works on Android Chrome and some iOS versions. Harmless if unsupported.
async function keepScreenAwake() {
  try {
    if ("wakeLock" in navigator) {
      await navigator.wakeLock.request("screen");
    }
  } catch (e) {
    // Not supported or denied — that's fine, the game still works.
    console.log("Wake lock not available:", e.message);
  }
}

// ----- Join form submit -----
joinForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const code = roomInput.value.trim().toUpperCase();
  const name = nameInput.value.trim();
  joinError.textContent = "";
  socket.emit("player:join", { code, name });
});

// Server accepted our join
socket.on("player:joined", (data) => {
  myPlayer = { ...data.player, room: data.code };

  // Fill in the lobby card
  playerDot.style.background = myPlayer.colorHex;
  playerName.textContent = myPlayer.name;
  playerColor.textContent = myPlayer.colorName;
  ready = false;
  updateReadyButton();

  // Swap screens: join -> lobby
  joinScreen.classList.add("hidden");
  lobbyScreen.classList.remove("hidden");

  keepScreenAwake();
});

socket.on("player:error", (data) => {
  joinError.textContent = data.message || "Could not join. Try again.";
  reconnectNote.classList.add("hidden");
});

// ----- Ready button -----
readyBtn.addEventListener("click", () => {
  ready = !ready;
  socket.emit("player:setReady", { ready });
  updateReadyButton();
  // Short buzz so the tap feels good (Android; iPhone ignores this silently)
  if (ready && navigator.vibrate) navigator.vibrate(30);
});

function updateReadyButton() {
  if (ready) {
    readyBtn.textContent = "Ready! ✓";
    readyBtn.classList.remove("readyOff");
    readyBtn.classList.add("readyOn");
    lobbyStatus.textContent = "Waiting for the host to start…";
  } else {
    readyBtn.textContent = "I'm Ready!";
    readyBtn.classList.remove("readyOn");
    readyBtn.classList.add("readyOff");
    lobbyStatus.textContent = "Press Ready when you are!";
  }
}

// ----- Host went away / came back -----
socket.on("room:hostDisconnected", () => {
  hostGone.classList.remove("hidden");
});

// ----- Game started: switch to the game screen -----
socket.on("game:start", (data) => {
  lobbyScreen.classList.add("hidden");
  gameScreen.classList.remove("hidden");
  if (myPlayer) gamePlayerName.textContent = myPlayer.name;
  gameStatus.textContent = "Racing";
  hostGone.classList.add("hidden");

  // Short buzz to signal the race!
  if (navigator.vibrate) navigator.vibrate([60, 80, 60]);
});

// ----- Reconnect handling -----
// If the connection drops, show the note and auto-rejoin with the
// same name/room when we come back. The server gives us our character back.
socket.on("disconnect", () => {
  if (myPlayer) reconnectNote.classList.remove("hidden");
});

socket.on("connect", () => {
  reconnectNote.classList.add("hidden");
  if (myPlayer) {
    // Ask for our character back (server reclaims within 60 seconds)
    socket.emit("player:join", { code: myPlayer.room, name: myPlayer.name });
  }
});
