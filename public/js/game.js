// ============================================================
// Wobble Dash - game.js
// The Phaser 3 obstacle course that runs on the BIG SCREEN.
// Plain English guide:
//   - Phones send "player:input" -> server -> "game:input" -> us.
//   - This file keeps a table of inputs keyed by player name.
//   - Phaser reads that table every frame and moves the characters.
//   - The camera frames the WHOLE group (adaptive zoom + edge arrows).
//   - A tiny "mirror frame" is broadcast ~12x/second so each phone
//     can draw a dim "YOUR VIEW" strip behind its controls.
//   - Characters are original, cute rounded blobs (no copyrighted art).
// ============================================================

window.WobbleGame = (function () {
  // The level is data (public/js/levels.js), shared with the phone mirror.
  const LEVEL = (window.WOBBLE_LEVELS && window.WOBBLE_LEVELS[0]) || {
    worldWidth: 3600, killY: 760, roundSeconds: 60, finishX: 3380,
    grounds: [], stairs: [], mover: null, hammers: [], spin: null,
    checkpoints: [40], name: "Wobble Dash",
  };
  const WORLD_W = LEVEL.worldWidth;
  const WORLD_H = 640; // canvas height
  const ROUND_SECONDS = LEVEL.roundSeconds;
  const KILL_Y = LEVEL.killY;
  const FINISH_X = LEVEL.finishX;

  // Inputs sent by the phones, keyed by lowercase player name.
  const inputs = {};
  const ZERO = { x: 0, y: 0, jump: false, dive: false };
  let sceneRef = null; // the live CourseScene, set in create()

  let hooks = { onStatus: function () {}, onMirror: function () {} };
  let entities = []; // one entry per player
  let finishedOrder = [];
  let phase = "boot"; // boot -> countdown -> racing -> done
  let roundEndsAt = 0;
  let goOverlayTimer = null;
  let lastMirrorEmit = 0;
  let lastArrowUpdate = 0;

  // HUD elements cached on start
  let hudTimer = null;
  let hudQualified = null;
  let countdownOverlay = null;
  let edgeArrowsEl = null;

  // ============================================================
  // PUBLIC ENTRY POINT
  // ============================================================
  function start(players, passedHooks) {
    hooks = passedHooks || { onStatus: function () {}, onMirror: function () {} };

    hudTimer = document.getElementById("hudTimer");
    hudQualified = document.getElementById("hudQualified");
    countdownOverlay = document.getElementById("countdownOverlay");
    edgeArrowsEl = document.getElementById("edgeArrows");
    const hudRound = document.getElementById("hudRound");
    if (hudRound) hudRound.textContent = LEVEL.name;
    if (hudTimer) hudTimer.textContent = String(ROUND_SECONDS);
    if (hudQualified) hudQualified.textContent = `Finished 0/${players.length}`;

    // Listen for the phone inputs the server forwards to us.
    if (typeof window.__wobbleAttachInput === "function") {
      window.__wobbleAttachInput((data) => {
        if (!data || !data.name) return;
        inputs[data.name.toLowerCase()] = {
          x: Number(data.x) || 0,
          y: Number(data.y) || 0,
          jump: !!data.jump,
          dive: !!data.dive,
        };
      });
    }

    const config = {
      type: Phaser.AUTO,
      parent: "gameWrap",
      width: 1280,
      height: WORLD_H,
      backgroundColor: "#79c7e3",
      physics: {
        default: "arcade",
        arcade: { gravity: { y: 1600 }, debug: false },
      },
      scale: {
        mode: Phaser.Scale.FIT,
        parent: "gameWrap",
        width: 1280,
        height: WORLD_H,
        autoCenter: Phaser.Scale.CENTER_HORIZONTALLY,
      },
      scene: [CourseScene],
    };

    window.__wobbleRoster = players;
    // eslint-disable-next-line no-new
    new Phaser.Game(config);
  }

  // Helper for the scene: tell the outside world a player's status changed.
  function sendStatus(name, status) {
    try {
      hooks.onStatus(name, status);
    } catch (e) {
      /* never let a status message break the game */
    }
    const span = document.getElementById("hudQualified");
    if (span && status === "finished") {
      span.textContent = `Finished ${finishedOrder.length}/${entities.length}`;
    }
  }

  // Helper: broadcast a lightweight position snapshot for the phone mirrors.
  function sendMirrorFrame() {
    if (!sceneRef) return;
    const cam = sceneRef.cameras.main;
    const frame = {
      cam: { x: Math.round(cam.scrollX), w: Math.round(1280 / cam.zoom) },
      players: entities.map((e) => ({
        n: e.spec.name,
        c: e.spec.colorHex,
        x: Math.round(e.img.x),
        y: Math.round(e.img.y),
        fin: e.finished ? 1 : 0,
      })),
    };
    try {
      hooks.onMirror(frame);
    } catch (e) {
      /* mirror is optional; never break the game over it */
    }
  }

  // ============================================================
  // THE OBSTACLE RACE SCENE
  // ============================================================
  class CourseScene extends Phaser.Scene {
    constructor() {
      super("course");
      this.hammers = [];
      this.spinBits = [];
      this.spinPivot = { x: 0, y: 0, armLen: 0, speed: 1.6, angle: 0 };
      this.movers = [];
      this.hazardGroup = null;
      this.statics = null;
      this.checkpoints = null;
      this.finishZone = null;
      this.playerGroup = null;
      this.arrowChips = {}; // entity name -> DOM chip
    }

    create() {
      phase = "countdown";
      finishedOrder = [];
      entities = [];
      sceneRef = this;
      this.arrowChips = {};
      lastMirrorEmit = 0;
      lastArrowUpdate = 0;

      this.physics.world.setBounds(0, 0, WORLD_W, WORLD_H + 200);
      this.cameras.main.setBounds(0, 0, WORLD_W, WORLD_H);
      this.cameras.main.setZoom(1);

      this.drawScenery();
      this.buildCourse();
      this.spawnPlayers();
      this.setupCountdown();
    }

    // ---------- Background art: sun, clouds, hills ----------
    drawScenery() {
      this.add.circle(1150, 90, 60, 0xffd93d).setScrollFactor(0.2);

      const cloudSpots = [
        [200, 90, 120], [520, 60, 90], [900, 130, 150],
        [1400, 80, 110], [2000, 120, 140], [2700, 70, 100], [3300, 110, 130],
      ];
      for (const [x, y, w] of cloudSpots) {
        this.add.ellipse(x, y, w, w * 0.42, 0xffffff, 0.85).setScrollFactor(0.4);
      }

      this.add.circle(350, 620, 260, 0x4c9e57).setScrollFactor(0.6);
      this.add.circle(1150, 640, 320, 0x4c9e57).setScrollFactor(0.6);
      this.add.circle(2050, 620, 280, 0x4c9e57).setScrollFactor(0.6);
      this.add.circle(3000, 640, 340, 0x4c9e57).setScrollFactor(0.6);
    }

    // ---------- Generate the cute blob texture for a colour ----------
    makeBlobTexture(key, colorHex) {
      const g = this.make.graphics({ x: 0, y: 0, add: false });
      const size = 80;
      const cx = size / 2;
      const cy = size / 2 + 2;
      const r = 29;
      const baseColor = Phaser.Display.Color.ValueToColor(colorHex).color;
      const dark = darkenHex(baseColor, 0.65);

      g.fillStyle(baseColor, 1);
      g.lineStyle(4, dark, 1);
      g.fillCircle(cx, cy, r);
      g.strokeCircle(cx, cy, r);

      const eyeY = cy - 5;
      g.fillStyle(0xffffff, 1);
      g.fillCircle(cx - 11, eyeY, 7);
      g.fillCircle(cx + 11, eyeY, 7);
      g.fillStyle(0x222222, 1);
      g.fillCircle(cx - 10, eyeY + 1, 3.4);
      g.fillCircle(cx + 12, eyeY + 1, 3.4);

      g.lineStyle(3.5, dark, 1);
      g.beginPath();
      g.arc(cx, cy + 9, 9, Phaser.Math.DegToRad(15), Phaser.Math.DegToRad(165), false);
      g.strokePath();

      g.fillStyle(0xffffff, 0.35);
      g.fillCircle(cx - 17, cy + 6, 3.5);
      g.fillCircle(cx + 17, cy + 6, 3.5);

      g.generateTexture(key, size, size);
      g.destroy();
    }

    // ---------- Helper: static green/dirt platform ----------
    makeStaticRect(key, x, y, w, h, fillTop, fillBottom) {
      const g = this.make.graphics({ x: 0, y: 0, add: false });
      g.fillStyle(fillTop, 1);
      g.fillRect(0, 0, w, h);
      g.fillStyle(fillBottom, 1);
      g.fillRect(0, h - 16, w, 16);
      g.generateTexture(key, w, h);
      g.destroy();
      const img = this.physics.add.staticImage(x, y, key);
      img.refreshBody();
      return img;
    }

    // ---------- The course layout (data-driven from levels.js) ----------
    buildCourse() {
      this.statics = this.physics.add.staticGroup();
      const groundTop = 0x55b85f;
      const groundBottom = 0x7a4b2a;

      // Ground strips from the level data
      LEVEL.grounds.forEach((s, i) => {
        this.statics.add(this.makeStaticRect("ground_" + i, s.x, s.y, s.w, s.h, groundTop, groundBottom));
      });

      // Stair steps
      LEVEL.stairs.forEach((s, i) => {
        this.statics.add(this.makeStaticRect("stair_" + i, s.x, s.y, s.w, s.h, groundTop, groundBottom));
      });

      // ----- Vertical moving platform -----
      if (LEVEL.mover) {
        const m = LEVEL.mover;
        const mg = this.make.graphics({ x: 0, y: 0, add: false });
        mg.fillStyle(0xf5a623, 1);
        mg.fillRoundedRect(0, 0, m.w, m.h, 10);
        mg.generateTexture("moverVert", m.w, m.h);
        mg.destroy();
        const mover = this.physics.add.image(m.x, m.y, "moverVert");
        mover.body.setImmovable(true);
        mover.body.setAllowGravity(false);
        mover.setDepth(2);
        mover.setVelocityY(-m.speed);
        this.movers.push({ img: mover, axis: m.axis, min: m.min, max: m.max, speed: m.speed });
      }

      // ----- Hammers -----
      LEVEL.hammers.forEach((h, i) => {
        this.makeHammer("hammerBall_" + i, "hammerArm_" + i, h.x, h.y, h.arm, h.swingSpeed, h.phase);
      });

      // ----- Spinning bar -----
      if (LEVEL.spin) {
        const s = LEVEL.spin;
        const sg = this.make.graphics({ x: 0, y: 0, add: false });
        sg.fillStyle(0xe74c3c, 1);
        sg.fillRoundedRect(0, 0, s.armLen, 12, 6);
        sg.generateTexture("spinArm", s.armLen, 12);
        sg.destroy();
        this.spinPivot = { x: s.x, y: s.y, armLen: s.armLen, speed: s.speed, angle: 0 };
        this.spinArmA = this.add.image(s.x, s.y, "spinArm").setOrigin(0, 0.5).setDepth(2);
        this.spinArmB = this.add.image(s.x, s.y, "spinArm").setOrigin(0, 0.5).setDepth(2);
        this.add.circle(s.x, s.y, 18, 0xc0392b).setDepth(3);

        const bg = this.make.graphics({ x: 0, y: 0, add: false });
        bg.fillStyle(0xffc46b, 1);
        bg.fillCircle(16, 16, 16);
        bg.generateTexture("hazardBit", 32, 32);
        bg.destroy();
        this.hazardGroup = this.hazardGroup || this.physics.add.group(); // never wipe the hammers' group!
        for (let i = 0; i < 4; i++) {
          const bit = this.physics.add.image(s.x, s.y, "hazardBit");
          bit.body.setCircle(16, 0, 0);
          bit.body.setAllowGravity(false);
          bit.body.setImmovable(true);
          bit.setDepth(3);
          this.spinBits.push(bit);
          this.hazardGroup.add(bit);
        }
      }

      // ----- Checkpoint flags -----
      this.checkpoints = []; // invisible zones, filled here, with static bodies
      LEVEL.checkpoints.forEach((x, i) => {
        const zone = this.add.zone(x + 35, 400, 80, 400);
        this.physics.add.existing(zone, true); // invisible static body
        this.checkpoints.push(zone);
        const pole = this.add.rectangle(x + 10, 480, 6, 160, 0x8e6e3a);
        const flag = this.add.triangle(x + 32, 415, 0, 0, 44, 12, 0, 24, i === 0 ? 0x2ecc71 : 0x3498db);
        pole.setDepth(1);
        flag.setDepth(1);
      });

      // ----- Finish line -----
      const fx = FINISH_X;
      this.add.rectangle(fx - 45, 430, 8, 300, 0xdddddd).setDepth(1);
      this.add.rectangle(fx + 45, 430, 8, 300, 0xdddddd).setDepth(1);
      const banner = this.add.graphics().setDepth(1);
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 6; col++) {
          banner.fillStyle((row + col) % 2 === 0 ? 0x222222 : 0xffffff, 1);
          banner.fillRect(fx - 45 + col * 15, 265 + row * 15, 15, 15);
        }
      }
      const zone = this.add.zone(fx, 480, 110, 380);
      this.finishZone = this.physics.add.existing(zone, true);
    }

    // ---------- Build one swinging hammer ----------
    makeHammer(ballKey, armKey, px, py, armLen, swingSpeed, phaseOffset) {
      const g = this.make.graphics({ x: 0, y: 0, add: false });
      g.fillStyle(0xb8b8b8, 1);
      g.fillRoundedRect(0, 0, armLen, 14, 7);
      g.generateTexture(armKey, armLen, 14);
      g.destroy();

      const bg = this.make.graphics({ x: 0, y: 0, add: false });
      bg.fillStyle(0x4a4a4a, 1);
      bg.fillCircle(30, 30, 28);
      bg.fillStyle(0x777777, 1);
      bg.fillCircle(22, 22, 9);
      bg.generateTexture(ballKey, 60, 60);
      bg.destroy();

      this.add.rectangle(px, py / 2, 10, py, 0x8a8a8a).setDepth(1); // crane pole
      this.add.circle(px, py, 14, 0x8e44ad).setDepth(3); // pivot mount
      const arm = this.add.image(px, py, armKey).setOrigin(0, 0.5).setDepth(2);
      const ball = this.physics.add.image(px, py + armLen, ballKey);
      ball.body.setCircle(28, 2, 2);
      ball.body.setAllowGravity(false);
      ball.body.setImmovable(true);
      ball.setDepth(2);

      if (!this.hazardGroup) this.hazardGroup = this.physics.add.group();
      this.hazardGroup.add(ball);
      this.hammers.push({ px, py, armLen, swingSpeed, phaseOffset, arm, ball });
    }

    // ---------- Create the players from the lobby roster ----------
    spawnPlayers() {
      const roster = window.__wobbleRoster || [];
      this.playerGroup = this.physics.add.group();

      roster.forEach((spec, i) => {
        const key = "blob_" + i;
        this.makeBlobTexture(key, spec.colorHex || "#e74c3c");

        const spawnX = 70 + i * 58;
        const img = this.physics.add.image(spawnX, 470, key);
        img.body.setCircle(28, 12, 12); // 80px texture, body centred on the blob
        img.setBounce(0.12);
        img.setMaxVelocity(720, 1300);
        img.setDepth(5);

        const label = spec.name + (spec.isBot ? " 🤖" : spec.isPad ? " 🎮" : "");
        const nameText = this.add
          .text(spawnX, 420, label, {
            fontFamily: "Verdana, sans-serif",
            fontSize: "15px",
            color: "#ffffff",
            stroke: "#000000",
            strokeThickness: 4,
          })
          .setOrigin(0.5, 1)
          .setDepth(10)
          .setResolution(2);

        const entity = {
          spec,
          img,
          nameText,
          facing: 1,
          stumble: 0,
          invuln: 0,
          hazardCooldown: 0,
          bumpCooldown: 0,
          diveT: 0,
          cp: { x: spawnX, y: 460 },
          jumpBuffer: 0,       // seconds left to consume a buffered jump tap
          coyote: 0,           // seconds left after leaving the ground to still jump
          prevDive: false,
          finished: false,
          finishRank: 0,
          botJumpFrames: 0,    // AI bots: how long the current jump pulse lasts
          botLastJump: 0,      // AI bots: time of the last jump (ms)
          stuckTime: 0,        // AI bots: seconds spent nearly immobile
        };
        img.__entity = entity;
        entities.push(entity);
        this.playerGroup.add(img);
      });

      this.physics.add.collider(this.playerGroup, this.playerGroup, this.onPlayerBump, null, this);
      if (this.statics) this.physics.add.collider(this.playerGroup, this.statics);
      if (this.movers.length) {
        this.physics.add.collider(this.playerGroup, this.movers.map((m) => m.img));
      }
      if (this.hazardGroup) {
        this.physics.add.overlap(this.playerGroup, this.hazardGroup, this.onHazardHit, null, this);
      }
      if (this.checkpoints && this.checkpoints.length) {
        this.physics.add.overlap(this.playerGroup, this.checkpoints, this.onCheckpoint, null, this);
      }
      if (this.finishZone) {
        this.physics.add.overlap(this.playerGroup, this.finishZone, this.onFinish, null, this);
      }
    }

    // ---------- 3 … 2 … 1 … GO ----------
    setupCountdown() {
      let count = 3;
      this.showCountdown(String(count));
      this.time.addEvent({
        delay: 650,
        repeat: 3,
        callback: () => {
          count -= 1;
          if (count > 0) {
            this.showCountdown(String(count));
          } else {
            this.showCountdown("GO!");
            phase = "racing";
            roundEndsAt = this.time.now + ROUND_SECONDS * 1000;
            goOverlayTimer = this.time.delayedCall(650, () => this.hideCountdown());
          }
        },
      });
    }

    showCountdown(text) {
      if (window.SFX) {
        if (text === "GO!") SFX.go();
        else SFX.count();
      }
      if (!countdownOverlay) return;
      countdownOverlay.textContent = text;
      countdownOverlay.classList.remove("hidden");
      countdownOverlay.style.animation = "none";
      void countdownOverlay.offsetWidth;
      countdownOverlay.style.animation = "";
    }

    hideCountdown() {
      if (!countdownOverlay) return;
      countdownOverlay.classList.add("hidden");
    }

    // ---------- Emote bubble above a player's head ----------
    showEmoteBubble(name, emoji) {
      const key = String(name || "").toLowerCase();
      const e = entities.find((en) => en.spec.name.toLowerCase() === key);
      if (!e) return;
      const bubble = this.add
        .text(e.img.x, e.img.y - 66, emoji, { fontSize: "38px" })
        .setOrigin(0.5, 1)
        .setDepth(20);
      this.tweens.add({
        targets: bubble,
        y: bubble.y - 70,
        alpha: 0,
        duration: 1500,
        ease: "Sine.easeOut",
        onComplete: () => bubble.destroy(),
      });
    }

    // ---------- Decide which input each entity uses this frame ----------
    inputFor(e, time, grounded) {
      if (e.spec.isPad) return window.__wobblePadInput || ZERO;

      if (e.spec.isBot) {
        // Dumb-but-lovable AI: run right, hop sometimes, unstick when stuck.
        let jump = false;
        if (e.botJumpFrames > 0) {
          jump = true;
          e.botJumpFrames -= 1;
        } else if (grounded && time - e.botLastJump > 500) {
          const speed = Math.abs(e.img.body.velocity.x);
          const wantsHop = Math.random() < 0.013;
          const stuckHop = speed < 30 && e.stuckTime > 2;
          if (wantsHop || stuckHop) {
            e.botJumpFrames = 2;
            e.botLastJump = time;
            e.stuckTime = 0;
            jump = true;
          }
        }
        if (Math.abs(e.img.body.velocity.x) < 30) e.stuckTime += 1 / 60;
        else e.stuckTime = 0;
        return { x: 1, y: 0, jump, dive: false };
      }

      return inputs[e.spec.name.toLowerCase()] || ZERO;
    }

    // ---------- Player vs player bump ----------
    onPlayerBump(imgA, imgB) {
      const a = imgA.__entity;
      const b = imgB.__entity;
      if (!a || !b) return;
      if (a.bumpCooldown > 0 || b.bumpCooldown > 0) return;

      let dx = a.img.x - b.img.x;
      if (Math.abs(dx) < 4) dx = Math.random() < 0.5 ? -1 : 1;
      const dir = Math.sign(dx);

      a.img.setVelocityX(dir * 300);
      b.img.setVelocityX(-dir * 300);
      a.img.setVelocityY(-330);
      b.img.setVelocityY(-330);

      this.setStumble(a, 0.4);
      this.setStumble(b, 0.4);
      a.bumpCooldown = 0.6;
      b.bumpCooldown = 0.6;
      this.squash(a);
      this.squash(b);
      if (window.SFX) SFX.bump();
    }

    // ---------- Hazard hit (hammer ball or spinning bar bits) ----------
    onHazardHit(playerImg) {
      const e = playerImg.__entity;
      if (!e || e.finished) return;
      if (e.invuln > 0 || e.hazardCooldown > 0) return;

      const vx = e.img.body.velocity.x;
      const dir = Math.abs(vx) > 20 ? Math.sign(vx) : Math.random() < 0.5 ? -1 : 1;

      e.img.setVelocityX(dir * 520);
      e.img.setVelocityY(-430);
      this.setStumble(e, 0.5);
      e.hazardCooldown = 0.8;
      this.squash(e);
      if (window.SFX) SFX.bonk();
    }

    setStumble(e, seconds) {
      e.stumble = Math.max(e.stumble, seconds);
      this.tweens.add({
        targets: e.img,
        angle: { from: -18, to: 18 },
        duration: 90,
        yoyo: true,
        repeat: 2,
        onComplete: () => e.img.setAngle(0),
      });
    }

    squash(e) {
      this.tweens.add({
        targets: e.img,
        scaleY: 0.65,
        scaleX: 1.35,
        duration: 110,
        yoyo: true,
        onComplete: () => e.img.setScale(1, 1),
      });
    }

    // ---------- Checkpoint overlap ----------
    onCheckpoint(playerImg, zone) {
      const e = playerImg.__entity;
      if (!e || e.finished) return;
      e.cp = { x: zone.x, y: 440 };
    }

    // ---------- Finish line overlap ----------
    onFinish(playerImg) {
      const e = playerImg.__entity;
      if (!e || e.finished) return;

      e.finished = true;
      e.finishRank = finishedOrder.length + 1;
      finishedOrder.push(e.spec.name);

      e.img.setVelocity(0, 0);
      e.img.body.setAllowGravity(false);
      e.nameText.setText(`${e.spec.name} ✓`);
      e.nameText.setColor("#2ecc71");

      this.tweens.add({
        targets: e.img,
        y: e.img.y - 40,
        duration: 280,
        yoyo: true,
        ease: "Sine.easeOut",
      });

      sendStatus(e.spec.name, "finished");

      if (finishedOrder.length === entities.length) {
        this.endRound("allFinished");
      }
    }

    // ---------- Round end ----------
    endRound(reason) {
      if (phase === "done") return;
      phase = "done";
      if (goOverlayTimer) goOverlayTimer.remove();

      const finished = entities
        .filter((e) => e.finished)
        .sort((a, b) => a.finishRank - b.finishRank);
      const unfinished = entities
        .filter((e) => !e.finished)
        .sort((a, b) => b.img.x - a.img.x);
      const results = [...finished, ...unfinished].map((e) => ({
        name: e.spec.name,
        colorHex: e.spec.colorHex,
        finished: e.finished,
      }));

      window.dispatchEvent(
        new CustomEvent("wobble:results", { detail: { results, reason } })
      );
    }

    // ============================================================
    // MAIN LOOP
    // ============================================================
    update(time, delta) {
      const dt = Math.min(delta / 1000, 0.05); // clamp huge frame gaps

      // ----- HUD timer -----
      if (phase === "racing") {
        const remainingMs = Math.max(0, roundEndsAt - time);
        const secs = Math.ceil(remainingMs / 1000);
        if (hudTimer) {
          hudTimer.textContent = String(secs);
          hudTimer.classList.toggle("warning", secs <= 10);
        }
        if (remainingMs <= 0) this.endRound("time");
      }

      // ----- Camera: adaptively frame the whole group -----
      // Target = midpoint between front-most and back-most racer,
      // zoom-out as they spread so more of the field stays visible.
      const racers = entities.filter((e) => !e.finished);
      const focus = racers.length > 0 ? racers : entities;
      if (focus.length > 0) {
        let minX = Infinity, maxX = -Infinity;
        for (const e of focus) {
          if (e.img.x < minX) minX = e.img.x;
          if (e.img.x > maxX) maxX = e.img.x;
        }
        const mid = (minX + maxX) / 2;
        const spread = maxX - minX;
        const zoomTarget = Phaser.Math.Clamp(1.06 - spread / 2400, 0.55, 1);

        const cam = this.cameras.main;
        cam.setZoom(cam.zoom + (zoomTarget - cam.zoom) * 0.05);
        const wVis = 1280 / cam.zoom;
        const maxScroll = Math.max(0, WORLD_W - wVis);
        const targetScrollX = Phaser.Math.Clamp(mid - wVis / 2, 0, maxScroll);
        cam.scrollX += (targetScrollX - cam.scrollX) * 0.08;
      }

      // ----- Edge arrows for racers outside the frame (10x/sec) -----
      if (edgeArrowsEl && time - lastArrowUpdate > 100) {
        lastArrowUpdate = time;
        this.updateEdgeArrows();
      }

      // ----- Mirror frames for the phone "YOUR VIEW" (12x/sec) -----
      if ((phase === "racing" || phase === "done") && time - lastMirrorEmit > 80) {
        lastMirrorEmit = time;
        sendMirrorFrame();
      }

      // ----- Animate hazards -----
      this.updateHammers(time);
      this.updateSpinBar(time);
      this.updateMovers();

      // ----- Move each player -----
      for (const e of entities) {
        if (e.invuln > 0) e.invuln -= dt;
        if (e.hazardCooldown > 0) e.hazardCooldown -= dt;
        if (e.bumpCooldown > 0) e.bumpCooldown -= dt;

        if (e.finished) {
          e.img.setVelocityX(0);
          e.nameText.setPosition(e.img.x, e.img.y - 46);
          continue;
        }

        const body = e.img.body;
        const grounded = body.blocked.down || body.touching.down;
        // Horses at the start line wait for GO!
        let input = this.inputFor(e, time, grounded);
        if (phase === "countdown") input = ZERO;

        // Horizontal movement with a "bouncy" ease-in
        let vx = body.velocity.x;
        const MAX_SPEED = 335;
        const ACCEL = 2600;
        const FRICTION = 2200;

        if (e.stumble > 0) {
          e.stumble -= dt;
          vx = vx * (1 - 2.5 * dt); // slide, no control
        } else if (e.diveT > 0) {
          e.diveT -= dt;
          vx = e.facing * 500; // dive lunge
        } else {
          const mx = Math.abs(input.x) > 0.15 ? input.x : 0;
          if (mx !== 0) {
            e.facing = mx > 0 ? 1 : -1;
            vx = approach(vx, mx * MAX_SPEED, ACCEL * dt);
          } else {
            vx = approach(vx, 0, FRICTION * dt);
          }
        }
        e.img.setVelocityX(vx);

        // Jump: input buffering + coyote time.
        const jumpNow = !!input.jump;
        if (jumpNow) e.jumpBuffer = 0.13;
        else e.jumpBuffer = Math.max(0, e.jumpBuffer - dt);
        if (grounded) e.coyote = 0.12;
        else e.coyote = Math.max(0, e.coyote - dt);

        if (phase === "racing" && e.jumpBuffer > 0 && e.coyote > 0 && e.stumble <= 0) {
          e.img.setVelocityY(-840);
          e.jumpBuffer = 0;
          e.coyote = 0;
          this.squash(e);
        }

        // Dive (edge-triggered forward lunge + tiny hop)
        const diveNow = !!input.dive;
        if (phase === "racing" && diveNow && !e.prevDive && e.stumble <= 0) {
          e.diveT = 0.26;
          e.img.setVelocityY(Math.min(body.velocity.y, -160));
          this.squash(e);
        }
        e.prevDive = diveNow;

        // Fell off the world?
        if (e.img.y > KILL_Y) {
          body.reset(e.cp.x, e.cp.y);
          e.img.setVelocity(0, 0);
          e.stumble = 0.5;
          e.invuln = 1.0;
          this.tweens.add({
            targets: e.img,
            alpha: 0.25,
            duration: 90,
            yoyo: true,
            repeat: 3,
            onComplete: () => e.img.setAlpha(1),
          });
        }

        // Deterministic finish: crossing the banner counts
        if (phase !== "done" && !e.finished && e.img.x >= FINISH_X - 34) {
          this.onFinish(e.img);
        }

        // Keep players inside the world horizontally
        if (e.img.x < 14) body.reset(14, e.img.y);
        else if (e.img.x > WORLD_W - 14) body.reset(WORLD_W - 14, e.img.y);

        // Invulnerability shimmer
        e.img.setAlpha(e.invuln > 0 ? (Math.floor(time / 120) % 2 === 0 ? 0.4 : 1) : 1);

        // Name tag follows the head
        e.nameText.setPosition(e.img.x, e.img.y - 46);
      }
    }

    // ---------- Edge arrows: point to racers outside the frame ----------
    updateEdgeArrows() {
      const cam = this.cameras.main;
      const viewLeft = cam.scrollX;
      const viewRight = cam.scrollX + 1280 / cam.zoom;

      const offLeft = [];
      const offRight = [];
      for (const e of entities) {
        if (e.finished) continue;
        if (e.img.x < viewLeft + 20) offLeft.push(e);
        else if (e.img.x > viewRight - 20) offRight.push(e);
      }
      // Front-most first on the right, furthest-back first on the left
      offLeft.sort((a, b) => b.img.x - a.img.x);
      offRight.sort((a, b) => a.img.x - b.img.x);

      const wanted = new Set([...offLeft, ...offRight].map((e) => e.spec.name));

      // Hide chips that aren't needed anymore
      for (const name of Object.keys(this.arrowChips)) {
        if (!wanted.has(name)) {
          this.arrowChips[name].remove();
          delete this.arrowChips[name];
        }
      }

      offLeft.forEach((e, i) => this.placeArrowChip(e, "left", i));
      offRight.forEach((e, i) => this.placeArrowChip(e, "right", i));
    }

    placeArrowChip(e, side, index) {
      let chip = this.arrowChips[e.spec.name];
      if (!chip) {
        chip = document.createElement("div");
        chip.className = "edge-arrow";
        chip.innerHTML =
          `<span class="edge-avatar" style="background:${e.spec.colorHex}">${escapeHtml(e.spec.name.charAt(0).toUpperCase())}</span>` +
          `<span class="edge-name">${escapeHtml(e.spec.name)}</span>` +
          `<span class="edge-dir">${side === "left" ? "◀" : "▶"}</span>`;
        edgeArrowsEl.appendChild(chip);
        this.arrowChips[e.spec.name] = chip;
      }
      chip.classList.toggle("side-left", side === "left");
      chip.classList.toggle("side-right", side === "right");
      // Stack chips vertically so several fit without overlapping
      chip.style.top = 34 + index * 11 + "%";
      chip.querySelector(".edge-dir").textContent = side === "left" ? "◀" : "▶";
    }

    // ---------- Hammer swing ----------
    updateHammers(time) {
      const t = time / 1000;
      for (const h of this.hammers) {
        const swing = Math.sin(t * h.swingSpeed * Math.PI + h.phaseOffset) * 0.85;
        const angle = Math.PI / 2 + swing; // hang down, swing left/right
        const ballX = h.px + Math.cos(angle) * h.armLen;
        const ballY = h.py + Math.sin(angle) * h.armLen;
        h.ball.body.reset(ballX, ballY);
        h.arm.rotation = angle;
      }
    }

    // ---------- Spinning bar ----------
    updateSpinBar(time) {
      if (this.spinBits.length === 0) return;
      const t = (time / 1000) * this.spinPivot.speed;
      this.spinPivot.angle = t;

      this.spinArmA.rotation = t;
      this.spinArmB.rotation = t + Math.PI;

      const offsets = [-0.95, -0.55, 0.55, 0.95];
      for (let i = 0; i < this.spinBits.length; i++) {
        const d = offsets[i] * this.spinPivot.armLen;
        const bx = this.spinPivot.x + Math.cos(t) * d;
        const by = this.spinPivot.y + Math.sin(t) * d;
        this.spinBits[i].body.reset(bx, by);
      }
    }

    // ---------- Moving platforms ----------
    updateMovers() {
      for (const m of this.movers) {
        const b = m.img.body;
        if (m.axis === "y") {
          if (m.img.y <= m.min) b.setVelocityY(Math.abs(m.speed));
          else if (m.img.y >= m.max) b.setVelocityY(-Math.abs(m.speed));
        } else {
          if (m.img.x <= m.min) b.setVelocityX(Math.abs(m.speed));
          else if (m.img.x >= m.max) b.setVelocityX(-Math.abs(m.speed));
        }
      }
    }
  }

  // Move "current" toward "target" by at most "amount"
  function approach(current, target, amount) {
    if (Math.abs(target - current) <= amount) return target;
    return current + Math.sign(target - current) * amount;
  }

  // Multiply an integer RGB color's channels by `factor` (0..1)
  function darkenHex(color, factor) {
    const r = Math.floor(((color >> 16) & 0xff) * factor);
    const g = Math.floor(((color >> 8) & 0xff) * factor);
    const b = Math.floor((color & 0xff) * factor);
    return (r << 16) | (g << 8) | b;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  // Public emote entry: host.js calls this when a phone sends an emote.
  function showEmote(name, emoji) {
    if (sceneRef && sceneRef.showEmoteBubble) sceneRef.showEmoteBubble(name, emoji);
  }

  // What host.js calls:
  return { start, showEmote };
})();
