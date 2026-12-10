// ============================================================
// Wobble Dash - sfx.js
// Tiny sound-effect synth built on the Web Audio API.
// No audio files, no internet — everything is generated.
// Used by the big screen for jump/bump/countdown/finish sounds.
// ============================================================

window.SFX = (function () {
  let ctx = null;
  let muted = false;

  // Browsers need a user gesture before audio can start —
  // we create the context lazily on the first call.
  function ensureCtx() {
    if (!ctx) {
      try {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
      } catch (e) {
        return null;
      }
    }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }

  // Play one beep: frequency in Hz, duration in seconds,
  // waveform type, and a little frequency sweep for silliness.
  function tone(freq, duration, type, sweepTo, delay) {
    if (muted) return;
    const ac = ensureCtx();
    if (!ac) return;

    const t0 = ac.currentTime + (delay || 0);
    const osc = ac.createOscillator();
    const gain = ac.createGain();

    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, t0);
    if (sweepTo) osc.frequency.exponentialRampToValueAtTime(sweepTo, t0 + duration);

    // Quick attack, exponential fade-out
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.22, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.05);
  }

  return {
    toggleMute() {
      muted = !muted;
      return muted; // true = now muted
    },
    isMuted() {
      return muted;
    },
    // 3-2-1 beep (same each count)
    count() {
      tone(660, 0.12, "square");
    },
    // GO!
    go() {
      tone(880, 0.35, "square", 1320);
    },
    // Jump blip
    jump() {
      tone(520, 0.14, "triangle", 760);
    },
    // Player bump / bonk
    bump() {
      tone(190, 0.16, "sawtooth", 90);
    },
    // Hammer / hazard bonk (crunchier)
    bonk() {
      tone(140, 0.2, "sawtooth", 70);
    },
    // Someone finished the race
    finish() {
      tone(523, 0.12, "square");
      tone(659, 0.12, "square", null, 0.12);
      tone(784, 0.12, "square", null, 0.24);
      tone(1046, 0.3, "square", null, 0.36);
    },
    // Emote pop
    pop() {
      tone(980, 0.06, "triangle", 1400);
    },
    // Emote send confirmation (also used on phones via controller buzz)
    emote() {
      tone(980, 0.06, "triangle", 1400);
    },
    // Winner fanfare (winner screen)
    win() {
      const seq = [523, 587, 659, 784, 880, 1046];
      seq.forEach((f, i) => tone(f, 0.16, "square", null, i * 0.13));
    },
  };
})();
