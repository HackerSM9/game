// ============================================================
// Wobble Dash - controller.js
// Runs on the PHONE. Handles:
//   - joining a room (code + name)               [M1]
//   - showing your assigned name/colour           [M1]
//   - the Ready button                            [M1]
//   - auto-rejoin after a connection drop         [M1]
//   - virtual joystick + JUMP/DIVE buttons        [M2]
//   - sending input ~25x/second                   [M2]
//   - vibration + keep-awake + status updates     [M2]
// ============================================================

const socket = io();

// ----- Page elements: join + lobby -----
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

// ----- Page elements: in-game -----
const gamePlayerName = document.getElementById("gamePlayerName");
const gameStatus = document.getElementById("gameStatus");
const reconnectNote = document.getElementById("reconnectNote");
const joyZone = document.getElementById("joyZone");
const joyBase = joyZone.querySelector(".joyBase");
const joyStick = document.getElementById("joyStick");
const jumpBtn = document.getElementById("jumpBtn");
const diveBtn = document.getElementById("diveBtn");

// Remember what we joined as, so we can auto-rejoin after a drop.
let myPlayer = null; // { name, colorName, colorHex, room }
let ready = false;
let inGame = false;

// Prefill the room code from the QR link (?room=ABCD)
const urlParams = new URLSearchParams(window.location.search);
const roomFromUrl = urlParams.get("room");
if (roomFromUrl) roomInput.value = roomFromUrl.toUpperCase().slice(0, 4);

// ----- The input state we send 25 times per second -----
const inputState = { x: 0, y: 0, jump: false, dive: false };

// ============================================================
// SCREEN WAKE LOCK — try hard to keep the phone awake
// ============================================================
let wakeLock = null;
async function keepScreenAwake() {
  try {
    if ("wakeLock" in navigator) {
      if (wakeLock) return; // already held
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => {
        wakeLock = null;
      });
    }
  } catch (e) {
    // Not supported or denied — fine, the game still works.
    console.log("Wake lock not available:", e.message);
  }
}
// Browsers release the wake lock when the tab is hidden — re-grab it on return.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") keepScreenAwake();
});

// Shortcut: buzz the phone (Android only; iPhone ignores this silently)
function buzz(pattern) {
  if (navigator.vibrate) navigator.vibrate(pattern);
}

// ============================================================
// JOIN FLOW
// ============================================================
joinForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const code = roomInput.value.trim().toUpperCase();
  const name = nameInput.value.trim();
  joinError.textContent = "";
  buzz(15);
  socket.emit("player:join", { code, name });
  keepScreenAwake();
});

socket.on("player:joined", (data) => {
  myPlayer = { ...data.player, room: data.code };

  playerDot.style.background = myPlayer.colorHex;
  playerName.textContent = myPlayer.name;
  playerColor.textContent = myPlayer.colorName;
  ready = false;
  updateReadyButton();

  joinScreen.classList.add("hidden");
  lobbyScreen.classList.remove("hidden");

  keepScreenAwake();
});

socket.on("player:error", (data) => {
  joinError.textContent = data.message || "Could not join. Try again.";
  reconnectNote.classList.add("hidden");
});

// ============================================================
// READY BUTTON
// ============================================================
readyBtn.addEventListener("click", () => {
  ready = !ready;
  socket.emit("player:setReady", { ready });
  updateReadyButton();
  if (ready) buzz(30);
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

// ============================================================
// HOST WENT AWAY
// ============================================================
socket.on("room:hostDisconnected", () => {
  hostGone.classList.remove("hidden");
});

// ============================================================
// GAME START
// ============================================================
socket.on("game:start", () => {
  inGame = true;
  lobbyScreen.classList.add("hidden");
  gameScreen.classList.remove("hidden");
  if (myPlayer) gamePlayerName.textContent = myPlayer.name;
  setStatus("racing");
  hostGone.classList.add("hidden");
  buzz([60, 80, 60]);
  keepScreenAwake();
  // Size the "YOUR VIEW" mirror canvas now that it's on screen
  requestAnimationFrame(resizeMirror);

  // Best effort: ask the phone to lock landscape (ignored on most browsers
  // unless the page is fullscreen — that's fine, the CSS already handles it).
  try {
    if (screen.orientation && screen.orientation.lock) {
      screen.orientation.lock("landscape").catch(() => {});
    }
  } catch (e) {
    /* not supported — no problem */
  }
});

// The host (big screen) tells us our status changed:
// racing / finished / qualified / eliminated / spectating
socket.on("game:status", (data) => {
  if (!myPlayer || !data || data.name !== myPlayer.name) return;
  setStatus(data.status);
  if (data.status === "qualified") buzz([40, 60, 40, 60, 120]);
  else if (data.status === "eliminated") buzz([200]);
  else if (data.status === "finished") buzz([40, 60, 120]);
});

function setStatus(status) {
  const map = {
    racing: ["Racing", "statusRacing"],
    finished: ["Finished!", "statusFinished"],
    qualified: ["Qualified ✓", "statusQualified"],
    eliminated: ["Eliminated", "statusEliminated"],
    spectating: ["Spectating", "statusSpectating"],
  };
  const [text, cls] = map[status] || map.racing;
  gameStatus.textContent = text;
  gameStatus.className = cls;
}

// ============================================================
// JOYSTICK (left thumb) — Pointer Events work for touch + mouse
// ============================================================
let joyPointerId = null;

function joyVectorFromEvent(event) {
  const rect = joyBase.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;

  let dx = event.clientX - cx;
  let dy = event.clientY - cy;

  // Clamp the stick to the base circle
  const maxR = (rect.width / 2) * 0.72;
  const dist = Math.hypot(dx, dy);
  if (dist > maxR) {
    dx = (dx / dist) * maxR;
    dy = (dy / dist) * maxR;
  }

  // Move the visual stick
  joyStick.style.transform = `translate(${dx}px, ${dy}px)`;

  // Normalize to [-1, 1] with a small dead zone in the middle
  let nx = dx / maxR;
  let ny = dy / maxR;
  if (Math.hypot(nx, ny) < 0.18) {
    nx = 0;
    ny = 0;
  }
  return { x: nx, y: ny };
}

function joyUpdate(event) {
  const v = joyVectorFromEvent(event);
  inputState.x = v.x;
  inputState.y = v.y;
}

function joyEnd(event) {
  if (event.pointerId !== joyPointerId) return;
  joyPointerId = null;
  inputState.x = 0;
  inputState.y = 0;
  joyStick.style.transform = "translate(0px, 0px)";
}

joyZone.addEventListener("pointerdown", (event) => {
  joyPointerId = event.pointerId;
  joyZone.setPointerCapture(event.pointerId);
  joyUpdate(event);
});
joyZone.addEventListener("pointermove", (event) => {
  if (event.pointerId !== joyPointerId) return;
  joyUpdate(event);
});
joyZone.addEventListener("pointerup", joyEnd);
joyZone.addEventListener("pointercancel", joyEnd);
joyZone.addEventListener("lostpointercapture", joyEnd);

// ============================================================
// BUTTONS (right thumb)
// ============================================================
function bindHoldButton(button, key) {
  const press = (event) => {
    event.preventDefault();
    inputState[key] = true;
    if (key === "jump") buzz(20); // little tap buzz when you jump
    button.classList.add("pressed");
  };
  const release = () => {
    inputState[key] = false;
    button.classList.remove("pressed");
  };
  button.addEventListener("pointerdown", press);
  button.addEventListener("pointerup", release);
  button.addEventListener("pointercancel", release);
  button.addEventListener("pointerleave", release);
  button.addEventListener("contextmenu", (e) => e.preventDefault());
}
bindHoldButton(jumpBtn, "jump");
bindHoldButton(diveBtn, "dive");

// ============================================================
// EMOTES — burst an emoji over your blob on the big screen
// ============================================================
document.querySelectorAll(".emoteBtn").forEach((button) => {
  button.addEventListener("click", () => {
    const emoji = button.getAttribute("data-emoji");
    socket.emit("player:emote", { emoji });
    buzz(15);
  });
});

// ============================================================
// SEND INPUT ~25 TIMES PER SECOND (not on every touch event)
// ============================================================
setInterval(() => {
  if (!inGame) return;
  socket.emit("player:input", inputState);
}, 40);

// ============================================================
// RECONNECT HANDLING
// ============================================================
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

// Stop the page itself from scrolling/zooming on the game screen
// (belt and braces — CSS touch-action already does most of this).
gameScreen.addEventListener(
  "touchmove",
  (e) => e.preventDefault(),
  { passive: false }
);
// iOS pinch-zoom gesture event
document.addEventListener("gesturestart", (e) => e.preventDefault());

// ============================================================
// "YOUR VIEW" — dim side-scrolling mirror behind the controls
// The big screen sends ~12 tiny position snapshots/sec. We draw
// a stripped-down silhouette of the course centered on YOU —
// no physics here, just circles and platforms. Cheap and safe.
// ============================================================
const mirrorCanvas = document.getElementById("mirrorCanvas");
const offscreenChip = document.getElementById("offscreenChip");
const MIRROR_LEVEL = (window.WOBBLE_LEVELS && window.WOBBLE_LEVELS[0]) || null;
const MIRROR_WORLD_W = MIRROR_LEVEL ? MIRROR_LEVEL.worldWidth : 3600;
const MIRROR_VIEW_W = 1050; // how many world pixels we show around you
let mirrorFrame = null;

function mirrorClamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function resizeMirror() {
  if (!mirrorCanvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  mirrorCanvas.width = Math.max(1, Math.floor(mirrorCanvas.clientWidth * dpr));
  mirrorCanvas.height = Math.max(1, Math.floor(mirrorCanvas.clientHeight * dpr));
  drawMirror();
}
window.addEventListener("resize", resizeMirror);

socket.on("game:mirror", (frame) => {
  mirrorFrame = frame;
  drawMirror();

  // Pulsing chip when YOU are outside the TV frame (and not finished)
  if (offscreenChip && myPlayer && frame && frame.cam) {
    const me = (frame.players || []).find((p) => p.n === myPlayer.name);
    if (me) {
      const off = me.x < frame.cam.x - 30 || me.x > frame.cam.x + frame.cam.w + 30;
      offscreenChip.classList.toggle("hidden", !off || !!me.fin);
    }
  }
});

function myMirrorName() {
  return myPlayer ? myPlayer.name : null;
}

function drawMirror() {
  if (!mirrorCanvas) return;
  const ctx = mirrorCanvas.getContext("2d");
  if (!ctx) return;
  const W = mirrorCanvas.width;
  const H = mirrorCanvas.height;

  // Night-ballroom sky
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, "#1b1544");
  grad.addColorStop(0.65, "#241d52");
  grad.addColorStop(1, "#141033");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  if (!MIRROR_LEVEL) return;

  const meName = myMirrorName();
  const me = mirrorFrame
    ? (mirrorFrame.players || []).find((p) => p.n === meName)
    : null;
  const center = me ? me.x : 0;
  const left = mirrorClamp(center - MIRROR_VIEW_W / 2, 0, Math.max(0, MIRROR_WORLD_W - MIRROR_VIEW_W));

  drawMirrorWorld(ctx, W, H, left, MIRROR_VIEW_W);

  if (!mirrorFrame) return;

  const scale = W / MIRROR_VIEW_W;
  const yOf = (y) => (y / 760) * H;
  for (const p of mirrorFrame.players) {
    const x = (p.x - left) * scale;
    if (x < -20 || x > W + 20) continue;
    const y = yOf(p.y);
    const isMe = p.n === meName;

    ctx.beginPath();
    ctx.arc(x, y, isMe ? 11 : 8, 0, Math.PI * 2);
    ctx.fillStyle = p.c || "#ffffff";
    ctx.fill();
    if (isMe) {
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.fillStyle = "#fde047";
      ctx.font = `900 ${Math.max(12, Math.floor(H * 0.028))}px sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText("YOU", x, y - 20);
    } else if (p.fin) {
      ctx.fillStyle = "#4ade80";
      ctx.font = `900 ${Math.max(12, Math.floor(H * 0.028))}px sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText("✓", x, y - 18);
    }
  }
}

function drawMirrorWorld(ctx, W, H, left, viewW) {
  const scale = W / viewW;
  const yOf = (y) => (y / 760) * H;

  // Ground strips (dark silhouette with a lit top edge)
  for (const g of MIRROR_LEVEL.grounds) {
    const x = (g.x - g.w / 2 - left) * scale;
    const y = yOf(g.y - g.h / 2);
    ctx.fillStyle = "#2f8f4e";
    ctx.fillRect(x, y, g.w * scale, H - y);
    ctx.fillStyle = "#3fd06e";
    ctx.fillRect(x, y, g.w * scale, Math.max(3, H * 0.008));
  }

  // Stairs
  for (const s of MIRROR_LEVEL.stairs) {
    const x = (s.x - s.w / 2 - left) * scale;
    const y = yOf(s.y - s.h / 2);
    ctx.fillStyle = "#3aa75e";
    ctx.fillRect(x, y, s.w * scale, Math.max(4, H * 0.012));
  }

  // Finish banner: pole + two-row checkerboard
  const fx = (MIRROR_LEVEL.finishX - left) * scale;
  if (fx > -30 && fx < W + 30) {
    const top = yOf(200);
    ctx.fillStyle = "#e2e8f0";
    ctx.fillRect(fx - 2, top, 4, H - top);
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 6; col++) {
        ctx.fillStyle = (row + col) % 2 === 0 ? "#111111" : "#f8fafc";
        ctx.fillRect(fx - 27 + col * 9, top + row * 8, 9, 8);
      }
    }
  }
}
