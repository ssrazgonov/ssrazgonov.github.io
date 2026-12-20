import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { TrackPath } from '../src/game/track.js';
import { Race } from '../src/game/race.js';
import { CARS, WEAPONS, RULES } from '../src/data.js';
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const route = JSON.parse(fs.readFileSync(here('../source/blender/track_route.json'), 'utf8'));
const track = new TrackPath(route);
let passed = 0;
function ok(name, fn) { try { fn(); passed++; console.log('OK', name); } catch(e) { console.log('FAIL', name, e.message); process.exitCode = 1; } }
function makeRace(car=0, weapon=0) {
  const r = new Race({ trackPath: track, carIndex: car, weaponIndex: weapon });
  r.phase='racing'; r.countdown=0; r.elapsed=0;
  for (const q of r.racers) { q.fireCooldown = 0; q.x = 0; }
  return r;
}
function tick(r, seconds, input={}) { const dt=1/120; for(let t=0;t<seconds;t+=dt) r.tick(dt, input); }

ok('mine drops and triggers on pursuing car', () => {
  const r = makeRace(0, 3);
  r.player.d = 100; r.player.x = 0; r.player.v = 25;
  r.shots = [];
  r._fire(r.player, null, 0);
  assert.equal(r.shots.length, 1);
  const mine = r.shots[0];
  assert.equal(mine.kind, 'mine');
  const ai = r.racers[0];
  ai.d = mine.d - 4; ai.x = mine.x; ai.v = 30;
  r.player.d = 100; r.player.v = 0; // keep player clear
  for (const q of r.racers) if (q !== r.player && q !== ai) { q.d = 50; }
  let hit=false;
  const dt=1/120;
  for (let i=0;i<120 && !hit;i++) { r.tick(dt, {gas:false}); if (ai.hp < ai.maxHp || ai.dead>0) hit=true; }
  assert.ok(hit, 'AI should hit mine');
  assert.ok(ai.hp <= ai.maxHp - 55, `expected mine damage, hp=${ai.hp}`);
  assert.equal(r.getOrder().includes(ai), true);
});

ok('bullet hit awards +10 and kill awards +250/+$100', () => {
  const r = makeRace(0, 0);
  r.player.d = 100; r.player.x = 0; r.player.v = 20;
  const ai = r.racers[0];
  ai.d = 108; ai.x = 0; ai.hp = 9; ai.v = 20;
  r.racers[1].d = 40; r.racers[3].d = 40;
  r._fire(r.player, null, 0);
  tick(r, 0.3, {gas:true});
  assert.equal(ai.hp, 0, 'AI should die from 9 dmg');
  assert.equal(ai.dead > 0, true);
  assert.equal(r.player.kills, 1);
  assert.equal(r.player.score, 250 + RULES.hitPoints);
  assert.equal(r.player.cash, RULES.killCash);
  assert.ok(r.notices.some(n => n.text.includes('УНИЧТОЖЕН')));
});

ok('shield blocks damage and is consumed', () => {
  const r = makeRace(0, 0);
  const ai = r.racers[0];
  ai.d = 110; ai.x = 0; ai.hp = 100; ai.shield = 2;
  r.player.d = 100; r.player.v = 20;
  r._fire(r.player, null, 0);
  tick(r, 0.3, {gas:true});
  assert.equal(ai.hp, 100);
  assert.equal(r.player.kills, 0);
  assert.equal(r.player.score, 0);
});

ok('rocket splash damages nearby racers', () => {
  const r = makeRace(0, 2);
  r.player.d = 100; r.player.x = 0; r.player.v = 15;
  const t1 = r.racers[0]; const t2 = r.racers[1];
  t1.d = 115; t1.x = 0; t1.hp = 200; t1.maxHp = 200; t1.v = 0;
  t2.d = 115; t2.x = 2; t2.hp = 200; t2.maxHp = 200; t2.v = 0;
  r.racers[3].d = 30;
  // Проверяем непосредственно взрыв: прямое попадание + осколки рядом.
  r._explode({ kind: 'rocket', ownerId: r.player.id, damage: 55, splashDamage: 22, splashRadius: 2.6 }, t1);
  assert.equal(t1.hp, 145, `t1 hp=${t1.hp}`);
  assert.equal(t2.hp, 178, `t2 hp=${t2.hp}`);
  assert.equal(r.player.score, 20);
});

ok('player death triggers respawn with shield', () => {
  const r = makeRace(0, 0);
  r.player.d = 120; r.player.x = 0; r.player.v = 20; r.player.hp = 10;
  r._applyDamage(r.player, 999, r.racers[0], {});
  assert.equal(r.player.dead > 0, true);
  assert.equal(r.player.hp, 0);
  tick(r, RULES.respawnDelay + 0.2, {gas:false});
  assert.equal(r.player.dead, 0);
  assert.equal(r.player.hp, r.player.maxHp);
  assert.ok(r.player.shield > 0);
});

ok('finish gives place points and earned cash', () => {
  const r = makeRace(0, 0);
  r.player.d = r.finishD - 2; r.player.x = 0; r.player.v = 35; r.player.kills = 2; r.player.score = 500 + 250*2;
  tick(r, 2.0, {gas:true});
  assert.equal(r.done, true);
  const res = r.getResult();
  assert.equal(res.place, 1);
  assert.equal(res.points, r.player.score + RULES.placePoints[0]);
  assert.equal(res.earned, RULES.placeCash[0] + 2*RULES.killCash);
  assert.equal(res.standings[0].isPlayer, true);
  assert.ok(typeof res.standings[0].points === 'number');
  assert.ok(res.standings.every(s => s.name && s.points !== undefined));
  assert.equal(res.standings.length, 4);
});

ok('AI can finish before player and is ranked ahead', () => {
  const r = makeRace(0, 0);
  const ai = r.racers[0];
  ai.d = r.finishD - 1; ai.v = 35; ai.x = 0;
  r.player.d = -5; r.player.v = 0;
  r.racers[1].d = 50; r.racers[3].d = 40;
  for (let i=0;i<600 && !ai.finished;i++) r.tick(1/120,{});
  assert.ok(ai.finished);
  assert.ok(ai.finishTime > 0);
  r.player.d = r.finishD - 0.2; r.player.v = 40;
  tick(r, RULES.finishDelay + 0.8, {gas:true});
  assert.equal(r.done, true);
  const res = r.getResult();
  assert.equal(res.place, 2);
  assert.equal(res.standings[0].name, ai.car.name);
  assert.ok(res.standings[0].finishTime > 0);
});

ok('track route is closed and ~329 units', () => {
  assert.ok(Math.abs(track.length - 329.31) < 0.1);
  assert.ok(track.gap(track.length - 1, 0) > 0);
});
console.log(`\n${passed} tests passed`);

