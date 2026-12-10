// ============================================================
// Wobble Dash - mini-pad.js
// The "Test Pad" drawer on the BIG SCREEN.
// Lets someone drive a virtual player with a mouse/finger
// directly on the tablet — no phone needed. Great for testing.
// The input never touches the network; it is handed straight
// to the Phaser game via WobbleGame.setPadInput().
// ============================================================

(function () {
  // This is the live input state for the virtual "Pad" player.
  const padInput = { x: 0, y: 0, jump: false, dive: false };

  // Expose it to the game (game.js reads window.__wobblePadInput every frame)
  window.__wobblePadInput = padInput;

  const drawer = document.getElementById("padDrawer");
  const toggleBtn = document.getElementById("padToggleBtn");
  const hideBtn = document.getElementById("padHideBtn");
  const joyZone = document.getElementById("miniJoyZone");
  const joyKnob = document.getElementById("miniJoyKnob");
  const jumpBtn = document.getElementById("miniJumpBtn");
  const diveBtn = document.getElementById("miniDiveBtn");
  if (!drawer || !toggleBtn || !joyZone) return; // page changed? stay quiet

  // Show / hide the drawer
  toggleBtn.addEventListener("click", () => drawer.classList.toggle("hidden"));
  hideBtn.addEventListener("click", () => drawer.classList.add("hidden"));

  // ---------- Mini joystick (same math as the phone controller) ----------
  let joyPointerId = null;

  function vectorFromEvent(event) {
    const rect = joyZone.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    let dx = event.clientX - cx;
    let dy = event.clientY - cy;
    const maxR = (rect.width / 2) * 0.7;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }

    joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;

    let nx = dx / maxR;
    let ny = dy / maxR;
    if (Math.hypot(nx, ny) < 0.18) { nx = 0; ny = 0; }
    return { x: nx, y: ny };
  }

  function onMove(event) {
    const v = vectorFromEvent(event);
    padInput.x = v.x;
    padInput.y = v.y;
  }

  function onEnd(event) {
    if (event.pointerId !== joyPointerId) return;
    joyPointerId = null;
    padInput.x = 0;
    padInput.y = 0;
    joyKnob.style.transform = "translate(0px, 0px)";
  }

  joyZone.addEventListener("pointerdown", (event) => {
    joyPointerId = event.pointerId;
    joyZone.setPointerCapture(event.pointerId);
    onMove(event);
  });
  joyZone.addEventListener("pointermove", (event) => {
    if (event.pointerId !== joyPointerId) return;
    onMove(event);
  });
  joyZone.addEventListener("pointerup", onEnd);
  joyZone.addEventListener("pointercancel", onEnd);
  joyZone.addEventListener("lostpointercapture", onEnd);

  // ---------- Buttons ----------
  function bindHold(button, key) {
    const press = (event) => {
      event.preventDefault();
      padInput[key] = true;
      button.classList.add("pressed");
    };
    const release = () => {
      padInput[key] = false;
      button.classList.remove("pressed");
    };
    button.addEventListener("pointerdown", press);
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("pointerleave", release);
    button.addEventListener("contextmenu", (e) => e.preventDefault());
  }
  bindHold(jumpBtn, "jump");
  bindHold(diveBtn, "dive");
})();
