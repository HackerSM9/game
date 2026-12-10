// ============================================================
// Wobble Dash - levels.js
// Level data for the game, shared by:
//   - public/js/game.js       (the Phaser race on the big screen)
//   - public/js/controller.js (the dim "YOUR VIEW" phone mirror)
// Add new levels by appending to WOBBLE_LEVELS.
// All units are pixels. x grows to the RIGHT, y grows DOWNWARD.
// ============================================================

window.WOBBLE_LEVELS = [
  {
    name: "Round 1 · Obstacle Race",
    worldWidth: 3600,
    killY: 760,
    roundSeconds: 60,

    // Static ground strips: y is the CENTER, h is the height.
    // The walkable surface is (y - h/2). Pits are the gaps between strips.
    grounds: [
      { x: 330,  y: 610, w: 660, h: 100 },  // start platform
      { x: 1190, y: 610, w: 740, h: 100 },  // hammer alley
      { x: 2090, y: 610, w: 620, h: 100 },  // spinning bar zone
      { x: 3180, y: 610, w: 840, h: 100 },  // finish floor
    ],
    // Stair steps up to the finish floor
    stairs: [
      { x: 2465, y: 470, w: 130, h: 26 },
      { x: 2625, y: 385, w: 130, h: 26 },
    ],

    // Vertical moving platform over the g2 → g3 gap
    mover: { x: 1670, y: 460, w: 130, h: 24, axis: "y", min: 330, max: 520, speed: 150 },

    // Swinging hammers: pivot (x, y), arm length, swing speed, phase offset
    hammers: [
      { x: 1030, y: 400, arm: 150, swingSpeed: 0.9, phase: 0.0 },
      { x: 1385, y: 405, arm: 160, swingSpeed: 1.1, phase: 1.7 },
    ],

    // Spinning bar: pivot (x, y), arm length, spin speed (rad/s)
    spin: { x: 2095, y: 430, armLen: 125, speed: 1.7 },

    // Checkpoint zone centers (respawn x positions, roughly)
    checkpoints: [40, 900, 1830, 2820],

    // Finish banner x (trigger line) and its visual poles
    finishX: 3380,
  },
];
