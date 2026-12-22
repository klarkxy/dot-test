#!/usr/bin/env node
/* Neon Breakout engine unit tests. Run: node games/neon-breakout/engine.test.js */
'use strict';
const assert = require('assert');
const path = require('path');
const N = require(path.join(__dirname, 'engine.js'));
const S = N.STATUS;

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  \u2713 ' + name); }
  catch (e) { failed++; console.log('  \u2717 ' + name + '\n      ' + (e && e.stack || e)); }
}
function near(a, b, eps, msg) { assert.ok(Math.abs(a - b) <= (eps || 1e-6), (msg || '') + ' expected ' + b + ' got ' + a); }

// Helper: playing state with an empty field (optionally custom bricks).
function playing(bricks) {
  const g = N.createGame();
  g.bricks = bricks || [];
  g.status = S.PLAYING;
  return g;
}
function brick(x, y, hp, w, h) {
  return { id: x * 1000 + y, row: 0, col: 0, x, y, w: w || 60, h: h || 20, hp: hp || 1, maxHp: hp || 1, alive: true };
}
function setBall(g, x, y, vx, vy) {
  const b = g.ball; b.x = x; b.y = y; b.vx = vx; b.vy = vy; b.speed = Math.hypot(vx, vy);
}

console.log('Neon Breakout engine tests');

console.log('\n[module & setup]');
test('exports a complete API', () => {
  ['createGame', 'step', 'launch', 'togglePause', 'nextLevel', 'restart', 'paddleBounce', 'buildBricks', 'circleRectOverlap', 'aabbOverlap']
    .forEach(k => assert.strictEqual(typeof N[k], 'function', k));
  assert.strictEqual(N.STATUS.PLAYING, 'playing');
});
test('createGame initial state', () => {
  const g = N.createGame();
  assert.strictEqual(g.status, S.SERVE);
  assert.strictEqual(g.lives, 3);
  assert.strictEqual(g.score, 0);
  assert.strictEqual(g.level, 1);
  assert.strictEqual(g.bricks.length, 60);
  near(g.ball.x, g.paddle.x + g.paddle.w / 2);
  assert.ok(g.ball.y < g.paddle.y);
});
test('brick grid has multi-hit color tiers and stays in bounds', () => {
  const g = N.createGame();
  const hps = new Set(g.bricks.map(b => b.hp));
  assert.ok(hps.has(1) && hps.has(2) && hps.has(3), 'tiers: ' + [...hps]);
  g.bricks.forEach(b => {
    assert.ok(N.TIERS[b.hp], 'tier exists');
    assert.ok(b.x >= 0 && b.x + b.w <= g.width && b.y >= 0 && b.y + b.h < g.paddle.y);
  });
  // top rows are at least as tough as bottom rows
  const top = g.bricks.find(b => b.row === 0), bottom = g.bricks.find(b => b.row === 5);
  assert.ok(top.hp >= bottom.hp);
});
test('bricks never overlap each other (AABB)', () => {
  for (let lvl = 1; lvl <= 5; lvl++) {
    const bs = N.buildBricks(lvl);
    assert.ok(bs.length > 0, 'level ' + lvl + ' has bricks');
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++)
      assert.ok(!N.aabbOverlap(bs[i], bs[j]));
  }
});
test('ball follows paddle while serving and launches upward', () => {
  const g = N.createGame();
  N.step(g, 0.1, { right: true });
  near(g.ball.x, g.paddle.x + g.paddle.w / 2);
  const ev = N.step(g, 1 / 60, { launch: true });
  assert.strictEqual(g.status, S.PLAYING);
  assert.ok(g.ball.vy < 0, 'moving up');
  near(Math.hypot(g.ball.vx, g.ball.vy), g.ball.speed, 1e-6);
  assert.ok(ev.some(e => e.type === 'launch'));
});

console.log('\n[paddle movement]');
test('keyboard moves paddle by speed*dt and clamps to field', () => {
  const g = N.createGame();
  const x0 = g.paddle.x;
  N.step(g, 0.01, { right: true });
  near(g.paddle.x, x0 + g.paddle.speed * 0.01);
  for (let i = 0; i < 200; i++) N.step(g, 0.05, { left: true });
  assert.strictEqual(g.paddle.x, 0);
  for (let i = 0; i < 200; i++) N.step(g, 0.05, { right: true });
  assert.strictEqual(g.paddle.x, g.width - g.paddle.w);
});
test('pointer moves paddle center toward pointer', () => {
  const g = N.createGame();
  for (let i = 0; i < 60; i++) N.step(g, 1 / 60, { pointerX: 200 });
  near(g.paddle.x + g.paddle.w / 2, 200, 1e-6);
});

console.log('\n[wall bounce]');
test('ball bounces off left wall', () => {
  const g = playing(); setBall(g, 10, 300, -300, -100);
  const ev = N.step(g, 1 / 60);
  assert.ok(g.ball.vx > 0); assert.ok(g.ball.x >= g.ball.r);
  assert.ok(ev.some(e => e.type === 'wall'));
});
test('ball bounces off right wall', () => {
  const g = playing(); setBall(g, g.width - 10, 300, 300, -100);
  N.step(g, 1 / 60);
  assert.ok(g.ball.vx < 0); assert.ok(g.ball.x <= g.width - g.ball.r);
});
test('ball bounces off ceiling and preserves speed', () => {
  const g = playing(); setBall(g, 400, 10, 100, -300);
  const sp = g.ball.speed;
  N.step(g, 1 / 60);
  assert.ok(g.ball.vy > 0); assert.ok(g.ball.y >= g.ball.r);
  near(Math.hypot(g.ball.vx, g.ball.vy), sp, 1e-9);
});
test('corner bounce flips both axes', () => {
  const g = playing(); setBall(g, 9, 9, -200, -200);
  N.step(g, 1 / 60);
  assert.ok(g.ball.vx > 0 && g.ball.vy > 0);
});

console.log('\n[paddle deflection]');
test('center hit goes straight up', () => {
  const p = { x: 100, y: 500, w: 100, h: 10 };
  const v = N.paddleBounce(150, p, 400, Math.PI / 3);
  near(v.vx, 0); near(v.vy, -400);
});
test('edge hits deflect at max angle, symmetric', () => {
  const p = { x: 100, y: 500, w: 100, h: 10 };
  const r = N.paddleBounce(200, p, 400, Math.PI / 3);
  const l = N.paddleBounce(100, p, 400, Math.PI / 3);
  near(r.angle, Math.PI / 3); near(l.angle, -Math.PI / 3);
  near(r.vx, 400 * Math.sin(Math.PI / 3)); near(l.vx, -r.vx); near(r.vy, l.vy);
  assert.ok(r.vy < 0);
});
test('deflection angle is proportional to offset and clamped', () => {
  const p = { x: 0, y: 500, w: 100, h: 10 };
  near(N.paddleBounce(75, p, 400, Math.PI / 3).angle, Math.PI / 6);
  near(N.paddleBounce(999, p, 400, Math.PI / 3).angle, Math.PI / 3);
});
test('ball falling on right half of paddle bounces up and right, resets combo', () => {
  const g = playing();
  g.combo = 4;
  const p = g.paddle;
  setBall(g, p.x + p.w * 0.75, p.y - g.ball.r - 2, 0, 400);
  const ev = N.step(g, 1 / 60);
  assert.ok(g.ball.vy < 0, 'up');
  assert.ok(g.ball.vx > 0, 'right');
  assert.ok(g.ball.y < p.y);
  assert.strictEqual(g.combo, 0);
  assert.ok(ev.some(e => e.type === 'paddle'));
});

console.log('\n[bricks, score & combo]');
test('single-hit brick is destroyed and scores', () => {
  const b = brick(370, 200, 1);
  const g = playing([b, brick(10, 10, 1)]);
  setBall(g, 400, 230, 0, -300);
  const ev = N.step(g, 1 / 30);
  assert.strictEqual(b.alive, false);
  assert.strictEqual(g.ball.vy > 0, true, 'bounced down');
  assert.strictEqual(g.score, 10 * 1 + 5 * 1);
  assert.strictEqual(g.combo, 1);
  assert.strictEqual(g.bricksDestroyed, 1);
  assert.ok(ev.some(e => e.type === 'brickDestroyed'));
  assert.strictEqual(N.remainingBricks(g), 1);
});
test('multi-hit brick loses hp per hit and changes tier', () => {
  const b = brick(370, 200, 3);
  const g = playing([b, brick(10, 10, 1)]);
  N.hitBrick(g, b);
  assert.strictEqual(b.hp, 2); assert.strictEqual(b.alive, true);
  assert.strictEqual(g.score, 40);
  N.hitBrick(g, b);
  assert.strictEqual(b.hp, 1); assert.strictEqual(g.score, 40 + 20 * 2);
  N.hitBrick(g, b);
  assert.strictEqual(b.alive, false);
  assert.strictEqual(g.score, 40 + 40 + (10 * 3 + 5 * 3));
  assert.strictEqual(g.maxCombo, 3);
});
test('combo multiplies consecutive hits and paddle resets it', () => {
  const g = playing([brick(0, 0, 1), brick(100, 0, 1), brick(200, 0, 1), brick(300, 0, 1)]);
  N.hitBrick(g, g.bricks[0]);
  N.hitBrick(g, g.bricks[1]);
  assert.strictEqual(g.score, 15 + 30);
  const p = g.paddle;
  setBall(g, p.x + p.w / 2, p.y - g.ball.r - 1, 0, 300);
  N.step(g, 1 / 60);
  assert.strictEqual(g.combo, 0);
  N.hitBrick(g, g.bricks[2]);
  assert.strictEqual(g.score, 45 + 15);
});
test('side hit reflects horizontally', () => {
  const b = brick(400, 200, 1, 60, 60);
  const g = playing([b, brick(10, 10, 1)]);
  setBall(g, 385, 230, 300, 0.0001);
  N.step(g, 1 / 30);
  assert.strictEqual(b.alive, false);
  assert.ok(g.ball.vx < 0);
});
test('fast ball does not tunnel through thin brick', () => {
  const b = brick(370, 200, 1, 60, 4);
  const g = playing([b, brick(10, 10, 1)]);
  // travels 40px in one 50ms frame, crossing the 4px brick (would tunnel without sub-steps)
  setBall(g, 400, 232, 0, -800);
  N.step(g, 0.05);
  assert.strictEqual(b.alive, false);
  assert.ok(g.ball.vy > 0 && g.ball.y > b.y + b.h, 'reflected below brick');
});
test('ball speeds up slightly on brick hits but is capped', () => {
  const g = playing([brick(0, 0, 3)]);
  setBall(g, 400, 300, 0, -400);
  N.hitBrick(g, g.bricks[0]);
  near(g.ball.speed, 404); near(Math.hypot(g.ball.vx, g.ball.vy), 404, 1e-9);
  g.ball.speed = g.config.ballMaxSpeed;
  N.hitBrick(g, g.bricks[0]);
  assert.strictEqual(g.ball.speed, g.config.ballMaxSpeed);
});
test('high score tracks score', () => {
  const g = playing([brick(0, 0, 3)]);
  N.hitBrick(g, g.bricks[0]);
  assert.strictEqual(g.highScore, g.score);
});

console.log('\n[lives & game over]');
test('ball falling past bottom loses a life and returns to serve', () => {
  const g = playing([brick(0, 0, 1)]);
  g.paddle.x = 0;
  setBall(g, 700, g.height + 5, 0, 300);
  const ev = N.step(g, 1 / 60);
  assert.strictEqual(g.lives, 2);
  assert.strictEqual(g.status, S.SERVE);
  assert.strictEqual(g.combo, 0);
  near(g.ball.x, g.paddle.x + g.paddle.w / 2);
  assert.ok(ev.some(e => e.type === 'lifeLost'));
});
test('losing all lives ends the game and freezes simulation', () => {
  const g = playing([brick(0, 0, 1)]);
  g.score = 123;
  for (let i = 0; i < 3; i++) {
    g.status = S.PLAYING;
    g.paddle.x = 0;
    setBall(g, 700, g.height + 5, 0, 300);
    N.step(g, 1 / 60);
  }
  assert.strictEqual(g.lives, 0);
  assert.strictEqual(g.status, S.GAME_OVER);
  assert.strictEqual(g.highScore, 123);
  const snap = JSON.stringify(g.ball);
  N.step(g, 1 / 60, { right: true, launch: true });
  assert.strictEqual(JSON.stringify(g.ball), snap);
  assert.strictEqual(g.status, S.GAME_OVER);
});

console.log('\n[level progression]');
test('destroying last brick clears level with bonus', () => {
  const b = brick(370, 200, 1);
  const g = playing([b]);
  setBall(g, 400, 230, 0, -300);
  const ev = N.step(g, 1 / 30);
  assert.strictEqual(g.status, S.LEVEL_CLEAR);
  assert.strictEqual(g.score, 15 + 250 * 1 + 100 * 3);
  assert.ok(ev.some(e => e.type === 'levelClear'));
});
test('nextLevel builds new layout, faster ball, serve state', () => {
  const g = playing([brick(370, 200, 1)]);
  N.hitBrick(g, g.bricks[0]);
  g.status = S.LEVEL_CLEAR;
  assert.strictEqual(N.nextLevel(g), true);
  assert.strictEqual(g.level, 2);
  assert.strictEqual(g.status, S.SERVE);
  assert.ok(g.bricks.length > 0 && g.bricks.every(b => b.alive));
  assert.strictEqual(g.ball.speed, g.config.ballSpeed + g.config.ballSpeedPerLevel);
  assert.strictEqual(N.nextLevel(g), false, 'only allowed from LEVEL_CLEAR');
});
test('clearing the final level is victory', () => {
  const g = N.createGame({ startLevel: 5 });
  g.bricks = [brick(370, 200, 1)];
  g.status = S.PLAYING;
  setBall(g, 400, 230, 0, -300);
  N.step(g, 1 / 30);
  assert.strictEqual(g.status, S.VICTORY);
});

console.log('\n[pause & restart]');
test('pause freezes and resumes to previous status', () => {
  const g = playing([brick(0, 0, 1)]);
  setBall(g, 400, 300, 100, -100);
  assert.strictEqual(N.togglePause(g), true);
  assert.strictEqual(g.status, S.PAUSED);
  N.step(g, 0.05, { right: true });
  assert.strictEqual(g.ball.x, 400);
  N.togglePause(g);
  assert.strictEqual(g.status, S.PLAYING);
  N.step(g, 0.01);
  assert.ok(g.ball.x > 400);
});
test('restart resets score/lives/level but keeps high score', () => {
  const g = N.createGame({ startLevel: 3 });
  g.score = 999; g.lives = 0; g.status = S.GAME_OVER; g.maxCombo = 7;
  N.restart(g);
  assert.strictEqual(g.score, 0);
  assert.strictEqual(g.lives, 3);
  assert.strictEqual(g.level, 1);
  assert.strictEqual(g.status, S.SERVE);
  assert.strictEqual(g.maxCombo, 0);
  assert.strictEqual(g.highScore, 999);
  assert.strictEqual(g.bricks.length, 60);
});

console.log('\n[determinism & robustness]');
function simulate(frames) {
  const g = N.createGame();
  for (let i = 0; i < frames; i++) {
    if (g.status === S.LEVEL_CLEAR) N.nextLevel(g);
    if (g.status === S.GAME_OVER || g.status === S.VICTORY) break;
    // simple autopilot: track the ball with a slight offset to create angles
    N.step(g, 1 / 60, { pointerX: g.ball.x + ((i >> 7) % 2 ? 20 : -20), launch: true });
  }
  return g;
}
test('identical inputs produce identical states', () => {
  const a = simulate(3000), b = simulate(3000);
  assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
});
test('long autopilot run stays finite, in bounds and scores', () => {
  const g = simulate(6000);
  assert.ok(Number.isFinite(g.ball.x) && Number.isFinite(g.ball.y));
  assert.ok(g.ball.x >= g.ball.r - 1e-9 && g.ball.x <= g.width - g.ball.r + 1e-9);
  assert.ok(g.score > 0, 'score ' + g.score);
  assert.ok(g.bricksDestroyed > 0);
});
test('zero / negative / NaN dt is a no-op', () => {
  const g = playing([brick(0, 0, 1)]); setBall(g, 400, 300, 100, -100);
  N.step(g, 0); N.step(g, -1); N.step(g, NaN);
  assert.strictEqual(g.ball.x, 400);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
