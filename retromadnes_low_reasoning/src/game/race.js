// Симуляция заезда Retro Madness: аркадная гонка по трассе + бой между машинами.
// Мир живёт в координатах трассы (d — вдоль осевой, x — поперёк), как в Rock n' Roll Racing.
// Здесь нет DOM и WebGL — только детерминированная логика, события для звука и данные для HUD.

import { CARS, WEAPONS, RULES, clamp } from '../data.js';

const AI_WEAPONS = [0, 1, 2]; // пулемёт, дробовик, ракета
const AI_LANES = [-0.9, 0.9, 0.5];
const START_GRID = [
  { d: -1.7, x: -2.45 }, // AI 0 — передний ряд слева
  { d: -1.7, x: 2.45 },  // AI 1 — передний ряд справа
  { d: -5.9, x: -2.45 }, // игрок — второй ряд слева
  { d: -5.9, x: 2.45 },  // AI 2 — второй ряд справа
];

export class Race {
  constructor({ trackPath, carIndex = 0, weaponIndex = 0 }) {
    this.track = trackPath;
    this.L = trackPath.length;
    this.laps = RULES.laps;
    this.finishD = this.laps * this.L;
    this.carIndex = carIndex;
    this.weaponIndex = weaponIndex;
    this.racers = [];
    this.shots = [];
    this.fx = [];
    this.notices = [];
    this.popups = [];
    this.events = [];
    this.phase = 'countdown';
    this.countdown = RULES.countdown;
    this.elapsed = 0;
    this.finishTimer = 0;
    this.done = false;
    this.lastShown = 0;
    this.shake = 0;
    this.damageFlash = 0;
    this.hitMarker = 0;
    this.camera = [0, 0];
    this._nextId = 1;
    this._setup();
  }

  _setup() {
    const { track } = this;
    const playerCar = clamp(this.carIndex, 0, CARS.length - 1);
    const playerWeapon = clamp(this.weaponIndex, 0, WEAPONS.length - 1);
    const list = [];
    // Игрок + три соперника. Соперники получают разные машины и оружие.
    for (let slot = 0; slot < 4; slot++) {
      const isPlayer = slot === 2; // слот 2 — игрок (второй ряд слева)
      const carIndex = isPlayer ? playerCar : (playerCar + 2 * (slot === 0 ? 1 : slot === 1 ? 2 : 3)) % CARS.length;
      const weaponIndex = isPlayer ? playerWeapon : AI_WEAPONS[slot === 0 ? 0 : slot === 1 ? 1 : 2];
      const car = CARS[carIndex];
      const weapon = WEAPONS[weaponIndex];
      const grid = START_GRID[slot];
      list.push({
        id: this._nextId++,
        slot,
        isPlayer,
        aiIndex: isPlayer ? -1 : slot === 0 ? 0 : slot === 1 ? 1 : 2,
        carIndex,
        car,
        weaponIndex,
        weapon,
        d: grid.d,
        x: grid.x,
        v: 0,
        vx: 0,
        hp: car.armor,
        maxHp: car.armor,
        dead: 0,
        deadTimer: 0,
        shield: 0,
        hurt: 0,
        fireCooldown: isPlayer ? 0 : 1.15 + slot * 0.32,
        finished: false,
        finishTime: null,
        kills: 0,
        deaths: 0,
        hits: 0,
        score: 0,
        cash: 0,
        lowHpWarned: false,
        lastHitBy: null,
        _aiTarget: isPlayer ? 0 : 0,
      });
    }
    this.racers = list;
    this.player = list.find((r) => r.isPlayer);
    this.playerId = this.player.id;
    this._updateCamera(0, true);
  }

  // ------------------------------------------------------------------ события
  _sfx(name, extra = {}) {
    this.events.push({ type: 'sfx', name, ...extra });
  }

  _notice(text, { tone = 'gold', big = true, ttl = 2.0 } = {}) {
    this.notices.push({ id: this._nextId++, text, tone, big, ttl, ttlMax: ttl });
    this.notices = this.notices.slice(-6);
  }

  _popup(text, wx, wy, { color = 'gold', wz = 2.2, ttl = 0.95 } = {}) {
    this.popups.push({ text, wx, wy, wz, color, ttl, ttlMax: ttl });
    this.popups = this.popups.slice(-10);
  }

  _fx(kind, d, x, { z = 1.2, ttl = 0.3, size = 1 } = {}) {
    this.fx.push({ kind, d, x, z, ttl, ttlMax: ttl, size, seed: this._nextId++ });
  }

  _addShake(amount) {
    this.shake = Math.max(this.shake, clamp(amount, 0, 1));
  }

  takeEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }

  // ------------------------------------------------------------------ порядок/места
  getOrder() {
    return [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.d - a.d;
    });
  }

  getPlace(racer = this.player) {
    return this.getOrder().indexOf(racer) + 1;
  }

  getLap(racer = this.player) {
    if (racer.finished) return this.laps;
    return clamp(Math.floor(Math.max(0, racer.d) / this.L) + 1, 1, this.laps);
  }

  get hudTime() {
    return this.player.finished ? this.player.finishTime : this.elapsed;
  }

  // Ближайший противник впереди для самонаводящейся ракеты.
  findTargetAhead(owner, fromD, maxGap = 44) {
    let best = null;
    let bestGap = Infinity;
    for (const r of this.racers) {
      if (r === owner || r.dead > 0 || r.finished) continue;
      const g = this.track.gap(fromD, r.d);
      if (g > 1.2 && g < maxGap && g < bestGap) {
        bestGap = g;
        best = r;
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ ввод и шаг
  tick(dt, input = {}) {
    if (this.done) return;
    const total = Math.min(0.08, Math.max(0, dt));
    if (total <= 0) return;
    const steps = Math.max(1, Math.ceil(total / (1 / 120)));
    const h = total / steps;
    for (let i = 0; i < steps; i++) {
      this._step(h, input);
      if (this.done) break;
    }
  }

  _step(dt, input) {
    if (this.phase === 'finished') return;
    // Таймеры эффектов и тряски идут всегда.
    this.shake = Math.max(0, this.shake - dt * 2.1);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.5);
    this.hitMarker = Math.max(0, this.hitMarker - dt * 4.2);
    this._updateFx(dt);

    if (this.phase === 'countdown') {
      this.countdown -= dt;
      const shown = Math.max(0, Math.min(3, Math.ceil(this.countdown)));
      if (shown > 0 && shown !== this.lastShown) {
        this.lastShown = shown;
        this._sfx('countdown', { n: shown });
      }
      if (this.countdown <= 0) {
        this.countdown = 0;
        this.phase = 'racing';
        this.elapsed = 0;
        this._sfx('go');
      }
      this._updateCamera(dt);
      return;
    }

    // racing / finishing
    this.elapsed += dt;

    for (const p of this.racers) {
      p.hurt = Math.max(0, p.hurt - dt);
      p.shield = Math.max(0, p.shield - dt);
      p.fireCooldown = Math.max(0, p.fireCooldown - dt);

      if (p.dead > 0) {
        p.dead -= dt;
        p.deadTimer = Math.max(0, p.dead);
        if (p.dead <= 0) {
          p.dead = 0;
          p.deadTimer = 0;
          p.hp = p.maxHp;
          p.shield = RULES.shieldTime;
          p.x = 0;
          p.vx = 0;
          p.v = 0;
          p.hurt = 0;
          p.lowHpWarned = false;
          p.fireCooldown = 0.55;
          this._fx('shield', p.d, p.x, { z: 1.3, ttl: 0.55, size: 1.6 });
          this._sfx('respawn', { byPlayer: p.isPlayer });
          if (p.isPlayer) {
            this._notice('В БОЙ! ЩИТ 2.2 С', { tone: 'cyan', big: true, ttl: 1.35 });
          }
        }
        continue;
      }

      if (p.finished) continue;

      if (p.isPlayer) {
        this._drivePlayer(p, dt, input);
      } else {
        this._driveAI(p, dt);
      }

      // Автоматическая стрельба по удержанию/решению ИИ.
      if (p.fireCooldown <= 0 && this.phase !== 'finished') {
        if (p.isPlayer) {
          if (input.fire) this._fire(p, null, 0);
        } else {
          this._aiFire(p);
        }
      }

      // Финиш.
      if (p.d >= this.finishD) {
        p.d = this.finishD;
        p.finished = true;
        p.finishTime = this.elapsed;
        p.v = 0;
        p.vx = 0;
        p.fireCooldown = 1;
        if (p.isPlayer) {
          this.phase = 'finishing';
          this.finishTimer = RULES.finishDelay;
          this._sfx('finish');
          this._addShake(0.25);
        }
      }
    }

    this._collideCars();
    this._updateShots(dt);
    this._updateCamera(dt);

    if (this.phase === 'finishing') {
      this.finishTimer -= dt;
      if (this.finishTimer <= 0) {
        this.finishTimer = 0;
        this.phase = 'finished';
        this.done = true;
      }
    }
  }

  // ------------------------------------------------------------------ физика игрока
  _drivePlayer(p, dt, input) {
    const curve = this.track.curve(p.d);
    const steer = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const gas = input.gas ? 1 : 0;
    const brake = input.brake ? 1 : 0;
    this._physics(p, dt, steer, gas, brake, curve, p.car.top);
  }

  _physics(p, dt, steer, gas, brake, curve, top) {
    p.v += dt * (gas * p.car.acc - 3 - brake * 27);
    p.v = clamp(p.v, 0, top);
    const drift = p.v * p.v * curve * 0.138;
    const targetVx = steer * Math.min(p.car.grip, p.v * 0.8) + drift;
    p.vx += (targetVx - p.vx) * Math.min(1, dt * 6);
    p.x += p.vx * dt;
    // Отбойник.
    const lim = RULES.roadHalfWidth;
    if (Math.abs(p.x) > lim) {
      const s = Math.sign(p.x) || 1;
      p.x = s * lim;
      if (p.vx * s > 0) {
        p.vx *= -0.42;
        p.v *= 0.8;
        if ((p._wallAt ?? -9) + 0.24 < this.elapsed) {
          p._wallAt = this.elapsed;
          this._fx('spark', p.d + 0.5, p.x, { z: 0.8, ttl: 0.28, size: 1.1 });
          this._sfx('bump', { byPlayer: p.isPlayer, hard: true });
          if (p.isPlayer) this._addShake(0.24);
        }
      }
    }
    p.d += p.v * dt;
  }

  // ------------------------------------------------------------------ ИИ
  _driveAI(p, dt) {
    const track = this.track;
    const id = p.aiIndex;
    const curve = track.curve(p.d);
    const drift = p.v * p.v * curve * 0.138;
    let target = -clamp(curve * 48, -3.2, 3.2) + AI_LANES[id] + Math.sin(this.elapsed * 0.82 + id * 2.1 + p.id) * 0.75;

    // Объезд машин впереди.
    let nearestAhead = null;
    let nearestGap = Infinity;
    for (const o of this.racers) {
      if (o === p || o.dead > 0 || o.finished) continue;
      const g = track.gap(p.d, o.d);
      if (g > 0.5 && g < 10 && Math.abs(o.x - p.x) < 2.3 && g < nearestGap) {
        nearestGap = g;
        nearestAhead = o;
      }
    }
    if (nearestAhead) {
      const side = p.x >= nearestAhead.x ? 1 : -1;
      target = nearestAhead.x + side * 2.4;
      // если впереди стена — уходим в центр
      if (Math.abs(target) > 4.1) target = nearestAhead.x - side * 2.2;
    }

    // Объезд мин.
    for (const shot of this.shots) {
      if (shot.kind !== 'mine') continue;
      const g = track.gap(p.d, shot.d);
      if (g > 0.5 && g < 18 && Math.abs(shot.x - p.x) < 2.3) {
        target = shot.x > 0 ? shot.x - 2.6 : shot.x + 2.6;
        break;
      }
    }

    target = clamp(target, -4.3, 4.3);
    p._aiTarget = target;

    const steerIn = (target - p.x) * 1.95 - drift * 0.72 - p.vx * 0.35;
    const steer = clamp(steerIn / Math.max(3.0, p.car.grip * 0.78), -1, 1);

    // Скорость: соперники держат темп, тормозят в поворотах и слегка подыгрывают игроку.
    const base = 31.4 + (p.car.top - 34) * 0.62 + id * 0.6;
    const rubber = clamp((this.player.d - p.d) * 0.09, -4.6, 5.4);
    const top = clamp(base - Math.abs(curve) * 64 + rubber, 13.5, 45.5);

    this._physics(p, dt, steer, 1, 0, curve, top);
  }

  _aiFire(p) {
    const w = p.weapon;
    let target = null;
    let bestGap = Infinity;
    const maxGap = w.kind === 'rocket' ? 42 : w.kind === 'pellet' ? 23 : 34;
    for (const o of this.racers) {
      if (o === p || o.dead > 0 || o.finished) continue;
      const g = this.track.gap(p.d, o.d);
      if (g < 4.5 || g > maxGap) continue;
      const lateral = Math.abs(o.x - p.x);
      const limit = w.kind === 'rocket' ? 5.2 : w.kind === 'pellet' ? 3.2 : 2.5;
      if (lateral > limit) continue;
      if (g < bestGap) {
        bestGap = g;
        target = o;
      }
    }
    if (!target) return;

    let aimDx = 0;
    if (w.kind === 'bullet' || w.kind === 'pellet') {
      const relative = Math.max(18, w.speed * (w.kind === 'pellet' ? 1 : 1) + p.v * 0.65 - target.v);
      const lead = (bestGap / relative) * 0.6;
      const aimX = target.x + target.vx * lead;
      aimDx = clamp((aimX - p.x) * 5.2, -7.5, 7.5);
    }
    this._fire(p, target, aimDx);
  }

  // ------------------------------------------------------------------ выстрелы
  _fire(p, homingTarget, aimDx = 0) {
    const w = p.weapon;
    p.fireCooldown = w.cooldown * (p.isPlayer ? 1 : 1.85);
    const ownerId = p.id;
    const isMine = w.kind === 'mine';
    const muzzleD = p.d + (isMine ? -2.5 : 2.35);
    const muzzleX = p.x;

    if (isMine) {
      this.shots.push({
        id: this._nextId++,
        kind: 'mine',
        ownerId,
        ownerIsPlayer: p.isPlayer,
        d: clamp(p.d - 2.6, -9999, 1e9),
        x: p.x,
        v: 0,
        dx: 0,
        life: w.life,
        age: 0,
        armed: 0.12,
        damage: w.damage,
        splashDamage: w.splashDamage || 0,
        splashRadius: w.splashRadius || 0,
        radius: 1.5,
        weaponIndex: p.weaponIndex,
      });
      this._fx('muzzle', muzzleD, muzzleX, { z: 0.7, ttl: 0.18, size: 0.8 });
      this._sfx('mine_drop', { byPlayer: p.isPlayer });
      return;
    }

    let targetId = null;
    if (w.homing) {
      const t = homingTarget || this.findTargetAhead(p, p.d, 46);
      if (t) targetId = t.id;
    }

    const count = w.pellets || 1;
    const baseV = w.speed + p.v * (w.kind === 'rocket' ? 0.55 : 0.65);
    for (let i = 0; i < count; i++) {
      const spreadDx = count > 1 ? (i - (count - 1) / 2) * w.spread : 0;
      this.shots.push({
        id: this._nextId++,
        kind: w.kind,
        ownerId,
        ownerIsPlayer: p.isPlayer,
        d: muzzleD,
        x: muzzleX + (count > 1 ? (i - (count - 1) / 2) * 0.16 : 0),
        v: baseV,
        dx: spreadDx + aimDx,
        life: w.life,
        age: 0,
        armed: 0,
        damage: w.damage,
        splashDamage: w.splashDamage || 0,
        splashRadius: w.splashRadius || 0,
        radius: w.kind === 'rocket' ? 2.2 : 1.5,
        homing: !!w.homing,
        targetId,
        weaponIndex: p.weaponIndex,
      });
    }
    this._fx('muzzle', muzzleD, muzzleX, { z: 1.15, ttl: 0.11, size: w.kind === 'rocket' ? 1.5 : 0.9 });
    const sfxName = w.kind === 'rocket' ? 'shoot_rocket' : w.kind === 'pellet' ? 'shoot_shotgun' : 'shoot_mg';
    this._sfx(sfxName, { byPlayer: p.isPlayer });
  }

  _updateShots(dt) {
    const track = this.track;
    const alive = [];
    const lim = RULES.roadHalfWidth + 2.2;

    for (const s of this.shots) {
      s.age += dt;
      s.life -= dt;
      if (s.life <= 0) continue;

      if (s.kind === 'mine') {
        s.armed = Math.max(0, s.armed - dt);
        if (s.armed <= 0) {
          let trigger = null;
          for (const r of this.racers) {
            if (r.id === s.ownerId || r.dead > 0 || r.finished) continue;
            if (Math.abs(track.gap(s.d, r.d)) < 2.15 && Math.abs(r.x - s.x) < 1.55) {
              trigger = r;
              break;
            }
          }
          if (trigger) {
            this._explode(s, trigger);
            continue;
          }
        }
        alive.push(s);
        continue;
      }

      // Ракета подруливает к цели.
      if (s.kind === 'rocket') {
        let target = null;
        if (s.targetId != null) {
          target = this.racers.find((r) => r.id === s.targetId && r.dead <= 0 && !r.finished && track.gap(s.d, r.d) > -2) || null;
        }
        if (!target) {
          // перехват ближайшей цели впереди
          let bestGap = 46;
          for (const r of this.racers) {
            if (r.id === s.ownerId || r.dead > 0 || r.finished) continue;
            const g = track.gap(s.d, r.d);
            if (g > 1.5 && g < bestGap) {
              bestGap = g;
              target = r;
            }
          }
          if (target) s.targetId = target.id;
        }
        if (target) {
          const desired = clamp((target.x - s.x) * 4.4 + target.vx * 0.12, -9.5, 9.5);
          s.dx += (desired - s.dx) * Math.min(1, dt * 7);
        } else {
          s.dx *= Math.max(0, 1 - dt * 3);
        }
      }

      s.d += s.v * dt;
      s.x += s.dx * dt;

      if (!s.homing && Math.abs(s.x) > lim) continue;

      // Попадание.
      let hit = null;
      for (const r of this.racers) {
        if (r.id === s.ownerId || r.dead > 0 || r.finished) continue;
        const g = track.gap(s.d, r.d);
        const xLimit = s.kind === 'rocket' ? 1.75 : 1.42;
        if (Math.abs(g) < 2.15 && Math.abs(s.x - r.x) < xLimit) {
          hit = r;
          break;
        }
      }
      if (hit) {
        if (s.kind === 'rocket') {
          this._explode(s, hit);
        } else {
          this._impact(s, hit);
        }
        continue;
      }
      alive.push(s);
    }
    this.shots = alive;
  }

  _impact(shot, target) {
    const owner = this.racers.find((r) => r.id === shot.ownerId) || null;
    if (target.shield > 0) {
      this._shieldBlock(target, shot.d, shot.x);
      return;
    }
    this._fx('hit', target.d, target.x, { z: 1.15, ttl: 0.24, size: shot.kind === 'pellet' ? 0.9 : 1.0 });
    this._sfx('hit', { byPlayer: !!owner?.isPlayer, targetPlayer: target.isPlayer });
    this._applyDamage(target, shot.damage, owner, { explosion: false });
  }

  _explode(shot, primary) {
    const owner = this.racers.find((r) => r.id === shot.ownerId) || null;
    const d = shot.kind === 'mine' ? shot.d : primary ? primary.d : shot.d;
    const x = shot.kind === 'mine' ? shot.x : primary ? primary.x : shot.x;
    this._fx('explosion', d, x, { z: 1.15, ttl: 0.62, size: shot.kind === 'mine' ? 1.35 : 1.2 });
    this._sfx('explosion', { byPlayer: !!owner?.isPlayer });
    this._addShakeFor(d, x, shot.kind === 'mine' ? 0.85 : 0.62);

    const hitSet = new Set();
    if (primary) {
      if (primary.shield > 0) this._shieldBlock(primary, d, x);
      else this._applyDamage(primary, shot.damage, owner, { explosion: true });
      hitSet.add(primary.id);
    }
    // Осколки/взрывная волна.
    if (shot.splashDamage > 0) {
      for (const r of this.racers) {
        if (r === owner || hitSet.has(r.id) || r.dead > 0 || r.finished) continue;
        const g = this.track.gap(d, r.d);
        const dist = Math.hypot(g, r.x - x);
        if (dist > shot.splashRadius) continue;
        if (r.shield > 0) {
          this._shieldBlock(r, d, x);
          continue;
        }
        hitSet.add(r.id);
        this._applyDamage(r, shot.splashDamage, owner, { explosion: true });
      }
    }
  }

  _shieldBlock(target, d, x) {
    this._fx('shield', target.d, target.x, { z: 1.3, ttl: 0.34, size: 1.25 });
    this._sfx('shield_hit', { targetPlayer: target.isPlayer, byPlayer: false });
    if (target.isPlayer) this._addShake(0.14);
  }

  _applyDamage(target, amount, attacker, opts = {}) {
    if (!target || target.dead > 0 || target.finished) return;
    if (target.shield > 0) {
      this._shieldBlock(target, target.d, target.x);
      return;
    }
    const dmg = Math.max(0, Math.round(amount));
    target.hp = Math.max(0, target.hp - dmg);
    target.hurt = 0.18;
    target.v *= 0.96;
    if (attacker && attacker !== target) {
      attacker.score += RULES.hitPoints;
      attacker.hits += 1;
      target.lastHitBy = attacker.id;
      if (attacker.isPlayer) {
        this.hitMarker = 0.14;
        const [wx, wy] = this.track.loc(target.d, target.x);
        this._popup('+' + RULES.hitPoints, wx, wy, { color: 'gold', wz: 2.4, ttl: 0.6 });
      }
    }
    if (target.isPlayer) {
      this.damageFlash = Math.min(1, this.damageFlash + 0.34);
      this._addShake(0.22);
    }
    if (target.hp <= 0) {
      this._kill(target, attacker, { noFx: !!opts.explosion });
    } else if (target.isPlayer && !target.lowHpWarned && target.hp <= target.maxHp * 0.28) {
      target.lowHpWarned = true;
      this._sfx('low_hp');
    }
  }

  _kill(target, attacker, { noFx = false } = {}) {
    if (target.dead > 0) return;
    target.hp = 0;
    target.dead = RULES.respawnDelay;
    target.deadTimer = RULES.respawnDelay;
    target.v = 0;
    target.vx = 0;
    target.shield = 0;
    target.hurt = 0;
    target.finished = false;
    target.deaths += 1;
    if (attacker && attacker !== target) {
      attacker.kills += 1;
      attacker.score += RULES.killPoints;
      attacker.cash += RULES.killCash;
      target.lastHitBy = attacker.id;
    }
    if (!noFx) {
      this._fx('explosion', target.d, target.x, { z: 1.25, ttl: 0.72, size: 1.55 });
      this._sfx('explosion', { byPlayer: !!attacker?.isPlayer });
      this._addShakeFor(target.d, target.x, 0.8);
    }

    const [wx, wy] = this.track.loc(target.d, target.x);
    if (attacker?.isPlayer) {
      this._popup(`+${RULES.killPoints}  +$${RULES.killCash}`, wx, wy, { color: 'goldHot', wz: 2.6, ttl: 1.15 });
      this._notice(`+${RULES.killPoints}  УНИЧТОЖЕН ${target.car.name}`, { tone: 'gold', big: true, ttl: 2.1 });
      this._addShake(0.35);
    } else if (target.isPlayer) {
      const who = attacker ? attacker.car.name : 'ПРОМЗОНА';
      this._notice(`ВЫ УНИЧТОЖЕНЫ`, { tone: 'red', big: true, ttl: 2.0 });
      this._notice(`${who} → ВЫ`, { tone: 'muted', big: false, ttl: 1.8 });
      this.damageFlash = 1;
      this._addShake(0.9);
    } else if (attacker) {
      this._notice(`${attacker.car.name} → ${target.car.name}`, { tone: 'muted', big: false, ttl: 1.6 });
    }
  }

  _addShakeFor(d, x, power) {
    const p = this.player;
    const dist = Math.hypot(this.track.gap(p.d, d), p.x - x);
    if (dist < 18) this._addShake(power * (1 - dist / 18) + 0.08);
  }

  // ------------------------------------------------------------------ столкновения машин
  _collideCars() {
    const rs = this.racers;
    for (let i = 0; i < rs.length; i++) {
      for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i];
        const b = rs[j];
        if (a.dead > 0 || b.dead > 0 || a.finished || b.finished) continue;
        const gap = this.track.gap(a.d, b.d);
        if (Math.abs(gap) < 3.9 && Math.abs(a.x - b.x) < 2.25) {
          const side = Math.sign(a.x - b.x) || (i % 2 ? 1 : -1);
          const lim = RULES.roadHalfWidth;
          a.x = clamp(a.x + side * 0.2, -lim, lim);
          b.x = clamp(b.x - side * 0.2, -lim, lim);
          a.vx += side * 6;
          b.vx -= side * 6;
          const rear = gap > 0 ? a : b;
          rear.v *= 0.94;
          if ((this._bumpAt ?? -9) + 0.22 < this.elapsed) {
            this._bumpAt = this.elapsed;
            this._fx('spark', (a.d + b.d) / 2, (a.x + b.x) / 2, { z: 0.9, ttl: 0.22, size: 0.9 });
            this._sfx('bump', { byPlayer: a.isPlayer || b.isPlayer });
            if (a.isPlayer || b.isPlayer) this._addShake(0.22);
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------ эффекты и камера
  _updateFx(dt) {
    for (const f of this.fx) f.ttl -= dt;
    this.fx = this.fx.filter((f) => f.ttl > 0);
    for (const p of this.popups) p.ttl -= dt;
    this.popups = this.popups.filter((p) => p.ttl > 0);
    for (const n of this.notices) n.ttl -= dt;
    this.notices = this.notices.filter((n) => n.ttl > 0);
  }

  _updateCamera(dt, snap = false) {
    const p = this.player;
    const ahead = p.finished ? 3.2 : Math.min(5.6, 2.2 + p.v * 0.11);
    const [tx, ty] = this.track.loc(p.d + ahead, p.x * 0.42);
    if (snap || dt <= 0) {
      this.camera[0] = tx;
      this.camera[1] = ty;
    } else {
      const k = 1 - Math.exp(-dt * 5.6);
      this.camera[0] += (tx - this.camera[0]) * k;
      this.camera[1] += (ty - this.camera[1]) * k;
    }
  }

  getLockTarget() {
    if (this.player.weapon.kind !== 'rocket') return null;
    return this.findTargetAhead(this.player, this.player.d, 46);
  }

  getResult() {
    const order = this.getOrder();
    const place = order.indexOf(this.player) + 1;
    const player = this.player;
    const baseCash = RULES.placeCash[place - 1] || 0;
    const placePoints = RULES.placePoints[place - 1] || 0;
    const killCash = player.kills * RULES.killCash;
    const combatScore = player.score;
    const points = combatScore + placePoints;
    const earned = baseCash + killCash;
    return {
      place,
      totalRacers: this.racers.length,
      time: player.finishTime ?? this.elapsed,
      kills: player.kills,
      deaths: player.deaths,
      hits: player.hits,
      combatScore,
      placePoints,
      baseCash,
      killCash,
      points,
      earned,
      lapCount: this.laps,
      carKey: player.car.key,
      carName: player.car.name,
      carRu: player.car.ru,
      weaponKey: player.weapon.key,
      weaponName: player.weapon.name,
      standings: order.map((r, i) => {
        const place = i + 1;
        const pPlace = RULES.placePoints[place - 1] || 0;
        return {
          carKey: r.car.key,
          name: r.car.name,
          carName: r.car.name,
          ru: r.car.ru,
          carRu: r.car.ru,
          place,
          finishTime: r.finished ? r.finishTime : null,
          time: r.finished ? r.finishTime : null,
          kills: r.kills,
          score: r.score,
          points: r.score + pPlace,
          placePoints: pPlace,
          isPlayer: r.isPlayer,
          finished: r.finished,
          progress: clamp(r.d / this.finishD, 0, 1),
        };
      }),
    };
  }
}
