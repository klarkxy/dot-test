/*
 * Neon Breakout - pure deterministic game engine.
 * No DOM, no timers, no randomness: identical inputs always produce identical states.
 * Works in the browser (window.NeonBreakout) and in Node.js (module.exports).
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.NeonBreakout = api;
  } else if (root && typeof root === 'object') {
    root.NeonBreakout = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var STATUS = Object.freeze({
    SERVE: 'serve',         // ball resting on paddle, waiting for launch
    PLAYING: 'playing',
    PAUSED: 'paused',
    LEVEL_CLEAR: 'levelclear',
    GAME_OVER: 'gameover',
    VICTORY: 'victory'
  });

  // Color tiers indexed by remaining hit points (1..3).
  var TIERS = Object.freeze({
    1: { color: '#00f5ff', glow: '#00c8ff', points: 10 },
    2: { color: '#ff2bd6', glow: '#ff00aa', points: 20 },
    3: { color: '#ffe600', glow: '#ffb300', points: 40 }
  });

  var DEFAULTS = Object.freeze({
    width: 800,
    height: 600,
    paddleWidth: 120,
    paddleHeight: 14,
    paddleBottomOffset: 40,
    paddleSpeed: 720,          // px / s
    ballRadius: 8,
    ballSpeed: 400,            // px / s at level 1
    ballSpeedPerLevel: 40,
    ballSpeedUpPerHit: 4,      // px / s gained per brick hit
    ballMaxSpeed: 820,
    maxBounceAngle: Math.PI / 3, // 60 degrees from vertical at paddle edge
    lives: 3,
    maxLevel: 5,
    brickCols: 10,
    brickRows: 6,
    brickHeight: 22,
    brickGap: 6,
    brickTop: 70,
    brickSide: 30,
    levelClearBonus: 250,      // * level
    lifeBonus: 100             // per remaining life on level clear
  });

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function mergeConfig(opts) {
    var cfg = {};
    var k;
    for (k in DEFAULTS) cfg[k] = DEFAULTS[k];
    if (opts) for (k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) cfg[k] = opts[k];
    return cfg;
  }

  // ---- Level layouts -------------------------------------------------------

  // Returns true if a brick exists at (row, col) for the given level.
  function layoutHas(level, row, col, rows, cols) {
    var pattern = (level - 1) % 5;
    var mid = (cols - 1) / 2;
    switch (pattern) {
      case 0: return true;                                   // full wall
      case 1: return (row + col) % 2 === 0 || row === 0;     // checkerboard with roof
      case 2: return Math.abs(col - mid) <= row + 0.5;       // pyramid
      case 3: return col % 3 !== 1 || row % 2 === 0;         // pillars
      default: return Math.abs(col - mid) >= (rows - 1 - row) * 0.5 || row === rows - 1; // V / fortress
    }
  }

  function brickHp(level, row, rows) {
    // Top rows are tougher; difficulty rises with level.
    var fromBottom = rows - 1 - row;
    return clamp(1 + Math.floor((fromBottom + (level - 1)) / 2), 1, 3);
  }

  function buildBricks(level, cfg) {
    var c = mergeConfig(cfg);
    var bricks = [];
    var usable = c.width - c.brickSide * 2;
    var w = (usable - c.brickGap * (c.brickCols - 1)) / c.brickCols;
    for (var r = 0; r < c.brickRows; r++) {
      for (var col = 0; col < c.brickCols; col++) {
        if (!layoutHas(level, r, col, c.brickRows, c.brickCols)) continue;
        var hp = brickHp(level, r, c.brickRows);
        bricks.push({
          id: r * c.brickCols + col,
          row: r,
          col: col,
          x: c.brickSide + col * (w + c.brickGap),
          y: c.brickTop + r * (c.brickHeight + c.brickGap),
          w: w,
          h: c.brickHeight,
          hp: hp,
          maxHp: hp,
          alive: true
        });
      }
    }
    return bricks;
  }

  // ---- State construction ---------------------------------------------------

  function levelBallSpeed(cfg, level) {
    return Math.min(cfg.ballMaxSpeed, cfg.ballSpeed + cfg.ballSpeedPerLevel * (level - 1));
  }

  function placeBallOnPaddle(state) {
    var p = state.paddle, b = state.ball;
    b.x = p.x + p.w / 2;
    b.y = p.y - b.r - 0.5;
    b.vx = 0;
    b.vy = 0;
    b.speed = levelBallSpeed(state.config, state.level);
  }

  function setupLevel(state, level) {
    var cfg = state.config;
    state.level = level;
    state.bricks = buildBricks(level, cfg);
    state.paddle.x = (cfg.width - state.paddle.w) / 2;
    state.combo = 0;
    state.status = STATUS.SERVE;
    placeBallOnPaddle(state);
  }

  function createGame(opts) {
    var cfg = mergeConfig(opts);
    var state = {
      config: cfg,
      width: cfg.width,
      height: cfg.height,
      paddle: {
        x: (cfg.width - cfg.paddleWidth) / 2,
        y: cfg.height - cfg.paddleBottomOffset,
        w: cfg.paddleWidth,
        h: cfg.paddleHeight,
        speed: cfg.paddleSpeed
      },
      ball: { x: 0, y: 0, vx: 0, vy: 0, r: cfg.ballRadius, speed: cfg.ballSpeed },
      bricks: [],
      score: 0,
      highScore: (opts && opts.highScore) || 0,
      lives: cfg.lives,
      level: 1,
      combo: 0,
      maxCombo: 0,
      bricksDestroyed: 0,
      status: STATUS.SERVE,
      prevStatus: null,
      time: 0,
      events: []
    };
    setupLevel(state, (opts && opts.startLevel) || 1);
    return state;
  }

  // ---- Actions ----------------------------------------------------------------

  function emit(state, ev) { state.events.push(ev); }

  function launch(state) {
    if (state.status !== STATUS.SERVE) return false;
    var b = state.ball, p = state.paddle;
    // Launch angle depends deterministically on paddle position: slight tilt toward center.
    var offset = clamp(((p.x + p.w / 2) - state.width / 2) / (state.width / 2), -1, 1);
    var angle = -offset * 0.35 + 0.12; // radians from vertical, never perfectly vertical
    b.vx = b.speed * Math.sin(angle);
    b.vy = -b.speed * Math.cos(angle);
    state.status = STATUS.PLAYING;
    emit(state, { type: 'launch' });
    return true;
  }

  function togglePause(state) {
    if (state.status === STATUS.PAUSED) {
      state.status = state.prevStatus || STATUS.PLAYING;
      state.prevStatus = null;
      return false;
    }
    if (state.status === STATUS.PLAYING || state.status === STATUS.SERVE) {
      state.prevStatus = state.status;
      state.status = STATUS.PAUSED;
      return true;
    }
    return false;
  }

  function updateHighScore(state) {
    if (state.score > state.highScore) state.highScore = state.score;
  }

  function nextLevel(state) {
    if (state.status !== STATUS.LEVEL_CLEAR) return false;
    setupLevel(state, state.level + 1);
    return true;
  }

  function restart(state) {
    updateHighScore(state);
    var cfg = state.config;
    state.score = 0;
    state.lives = cfg.lives;
    state.maxCombo = 0;
    state.bricksDestroyed = 0;
    state.time = 0;
    state.prevStatus = null;
    state.events = [];
    state.paddle.w = cfg.paddleWidth;
    setupLevel(state, 1);
    return state;
  }

  // ---- Paddle -------------------------------------------------------------------

  function movePaddle(state, dt, input) {
    var p = state.paddle;
    if (input) {
      if (typeof input.pointerX === 'number' && isFinite(input.pointerX)) {
        var target = input.pointerX - p.w / 2;
        var maxStep = p.speed * 2 * dt; // pointer is fast but still bounded
        p.x += clamp(target - p.x, -maxStep, maxStep);
      } else {
        var dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
        p.x += dir * p.speed * dt;
      }
    }
    p.x = clamp(p.x, 0, state.width - p.w);
  }

  // ---- Collision helpers ----------------------------------------------------------

  // Circle vs axis-aligned box overlap test.
  function circleRectOverlap(cx, cy, r, rx, ry, rw, rh) {
    var nx = clamp(cx, rx, rx + rw);
    var ny = clamp(cy, ry, ry + rh);
    var dx = cx - nx, dy = cy - ny;
    return dx * dx + dy * dy <= r * r;
  }

  // Pure AABB vs AABB.
  function aabbOverlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  // Computes paddle deflection: returns {vx, vy} with given speed based on hit offset.
  function paddleBounce(ballX, paddle, speed, maxAngle) {
    var center = paddle.x + paddle.w / 2;
    var offset = clamp((ballX - center) / (paddle.w / 2), -1, 1);
    var angle = offset * maxAngle;
    return { vx: speed * Math.sin(angle), vy: -Math.abs(speed * Math.cos(angle)), offset: offset, angle: angle };
  }

  function collideWalls(state) {
    var b = state.ball;
    var hit = false;
    if (b.x - b.r < 0) { b.x = b.r; b.vx = Math.abs(b.vx); hit = true; }
    else if (b.x + b.r > state.width) { b.x = state.width - b.r; b.vx = -Math.abs(b.vx); hit = true; }
    if (b.y - b.r < 0) { b.y = b.r; b.vy = Math.abs(b.vy); hit = true; }
    if (hit) emit(state, { type: 'wall', x: b.x, y: b.y });
    return hit;
  }

  function collidePaddle(state) {
    var b = state.ball, p = state.paddle;
    if (b.vy <= 0) return false;
    if (!circleRectOverlap(b.x, b.y, b.r, p.x, p.y, p.w, p.h)) return false;
    // Only bounce if the ball is coming from above the paddle's mid-line.
    if (b.y > p.y + p.h / 2) return false;
    var v = paddleBounce(b.x, p, b.speed, state.config.maxBounceAngle);
    b.vx = v.vx;
    b.vy = v.vy;
    b.y = p.y - b.r - 0.01;
    state.combo = 0;
    emit(state, { type: 'paddle', x: b.x, y: b.y, offset: v.offset });
    return true;
  }

  function hitBrick(state, brick) {
    var cfg = state.config;
    var tier = TIERS[brick.hp] || TIERS[1];
    brick.hp -= 1;
    state.combo += 1;
    if (state.combo > state.maxCombo) state.maxCombo = state.combo;
    // Combo multiplier: each consecutive brick hit without touching the paddle adds +1x.
    var gained = tier.points * state.combo;
    if (brick.hp <= 0) {
      brick.alive = false;
      state.bricksDestroyed += 1;
      gained += 5 * state.combo; // destruction bonus
      emit(state, { type: 'brickDestroyed', x: brick.x + brick.w / 2, y: brick.y + brick.h / 2, color: tier.color, points: gained, combo: state.combo });
    } else {
      emit(state, { type: 'brickHit', x: brick.x + brick.w / 2, y: brick.y + brick.h / 2, color: tier.color, points: gained, combo: state.combo });
    }
    state.score += gained;
    updateHighScore(state);
    var b = state.ball;
    b.speed = Math.min(cfg.ballMaxSpeed, b.speed + cfg.ballSpeedUpPerHit);
    var len = Math.sqrt(b.vx * b.vx + b.vy * b.vy) || 1;
    b.vx = b.vx / len * b.speed;
    b.vy = b.vy / len * b.speed;
    return gained;
  }

  function collideBricks(state) {
    var b = state.ball;
    var best = null, bestDist = Infinity;
    for (var i = 0; i < state.bricks.length; i++) {
      var br = state.bricks[i];
      if (!br.alive) continue;
      if (!circleRectOverlap(b.x, b.y, b.r, br.x, br.y, br.w, br.h)) continue;
      var dx = b.x - (br.x + br.w / 2), dy = b.y - (br.y + br.h / 2);
      var d = dx * dx + dy * dy;
      if (d < bestDist) { bestDist = d; best = br; }
    }
    if (!best) return null;
    // Resolve along the axis of minimum penetration (ball treated as its bounding box).
    var overlapLeft = (b.x + b.r) - best.x;
    var overlapRight = (best.x + best.w) - (b.x - b.r);
    var overlapTop = (b.y + b.r) - best.y;
    var overlapBottom = (best.y + best.h) - (b.y - b.r);
    var minX = Math.min(overlapLeft, overlapRight);
    var minY = Math.min(overlapTop, overlapBottom);
    if (minX < minY) {
      if (overlapLeft < overlapRight) { b.x = best.x - b.r; b.vx = -Math.abs(b.vx); }
      else { b.x = best.x + best.w + b.r; b.vx = Math.abs(b.vx); }
    } else {
      if (overlapTop < overlapBottom) { b.y = best.y - b.r; b.vy = -Math.abs(b.vy); }
      else { b.y = best.y + best.h + b.r; b.vy = Math.abs(b.vy); }
    }
    hitBrick(state, best);
    return best;
  }

  function remainingBricks(state) {
    var n = 0;
    for (var i = 0; i < state.bricks.length; i++) if (state.bricks[i].alive) n++;
    return n;
  }

  function loseLife(state) {
    state.lives -= 1;
    state.combo = 0;
    emit(state, { type: 'lifeLost', lives: state.lives });
    if (state.lives <= 0) {
      state.lives = 0;
      state.status = STATUS.GAME_OVER;
      updateHighScore(state);
      emit(state, { type: 'gameOver', score: state.score });
    } else {
      state.status = STATUS.SERVE;
      placeBallOnPaddle(state);
    }
  }

  function clearLevel(state) {
    var cfg = state.config;
    var bonus = cfg.levelClearBonus * state.level + cfg.lifeBonus * state.lives;
    state.score += bonus;
    updateHighScore(state);
    state.combo = 0;
    if (state.level >= cfg.maxLevel) {
      state.status = STATUS.VICTORY;
      emit(state, { type: 'victory', bonus: bonus, score: state.score });
    } else {
      state.status = STATUS.LEVEL_CLEAR;
      emit(state, { type: 'levelClear', level: state.level, bonus: bonus });
    }
  }

  // ---- Main step ------------------------------------------------------------------

  /**
   * Advance the simulation by dt seconds.
   * input: { left, right, pointerX, launch }
   * Returns the list of events emitted during this step.
   */
  function step(state, dt, input) {
    state.events = [];
    if (!(dt > 0)) return state.events;
    dt = Math.min(dt, 0.05); // guard against huge frame gaps (tab switch)
    if (state.status === STATUS.PAUSED || state.status === STATUS.GAME_OVER ||
        state.status === STATUS.VICTORY || state.status === STATUS.LEVEL_CLEAR) {
      return state.events;
    }
    state.time += dt;
    movePaddle(state, dt, input);

    if (state.status === STATUS.SERVE) {
      placeBallOnPaddle(state);
      if (input && input.launch) launch(state);
      return state.events;
    }

    var b = state.ball;
    // Sub-step so the ball never travels more than half its radius per iteration (no tunnelling).
    var dist = b.speed * dt;
    var steps = Math.max(1, Math.ceil(dist / (b.r * 0.5)));
    var h = dt / steps;
    for (var i = 0; i < steps; i++) {
      b.x += b.vx * h;
      b.y += b.vy * h;
      collideWalls(state);
      collidePaddle(state);
      if (collideBricks(state) && remainingBricks(state) === 0) {
        clearLevel(state);
        return state.events;
      }
      if (b.y - b.r > state.height) {
        loseLife(state);
        return state.events;
      }
    }
    return state.events;
  }

  return {
    VERSION: '1.0.0',
    STATUS: STATUS,
    TIERS: TIERS,
    DEFAULTS: DEFAULTS,
    createGame: createGame,
    buildBricks: buildBricks,
    step: step,
    launch: launch,
    togglePause: togglePause,
    nextLevel: nextLevel,
    restart: restart,
    remainingBricks: remainingBricks,
    paddleBounce: paddleBounce,
    circleRectOverlap: circleRectOverlap,
    aabbOverlap: aabbOverlap,
    collideWalls: collideWalls,
    collidePaddle: collidePaddle,
    collideBricks: collideBricks,
    hitBrick: hitBrick,
    loseLife: loseLife,
    clamp: clamp
  };
});
