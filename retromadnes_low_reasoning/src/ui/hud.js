// HUD заезда и 2D-эффекты поверх 3D-сцены. Рисуется в виртуальных координатах 426×240.
// Здесь же — мини-карта, полоски здоровья, снаряды, взрывы, отсчёт и уведомления.

import { CARS, RULES, formatTime, clamp } from '../data.js';
import { isoScreen, buildMinimap } from '../game/track.js';

const GOLD = '#ffc137';
const GOLD_HOT = '#ffd765';
const CREAM = '#ffe5bc';
const WHITE = '#fff6e8';
const RED = '#ff5931';
const LIME = '#b5e779';
const CYAN = '#62ffff';
const INK = '#150c13';
const MUTED = '#d2a57a';

const FONT_DISPLAY = '"Russo One", "Arial Black", Impact, sans-serif';
const FONT_UI = '"Oswald", "Arial Narrow", Arial, sans-serif';

const mapCache = new WeakMap();
const topCache = new WeakMap();

function carTop(assets, carIndex) {
  let arr = topCache.get(assets);
  if (!arr) {
    arr = CARS.map((car) => {
      const meta = assets.models[car.model]?.meta;
      if (!meta) return 3;
      const [lo, hi] = meta.bounds;
      const scale = Math.min(1.13, 5.3 / (hi[1] - lo[1]));
      return (hi[2] - lo[2]) * scale;
    });
    topCache.set(assets, arr);
  }
  return arr[carIndex] || 3;
}

function getMap(track) {
  let m = mapCache.get(track);
  if (!m) {
    m = buildMinimap(track.points, 68, 56, 2);
    mapCache.set(track, m);
  }
  return m;
}

function text(ctx, str, x, y, opts = {}) {
  const {
    font = FONT_UI,
    size = 10,
    weight = 700,
    italic = true,
    color = CREAM,
    align = 'left',
    baseline = 'alphabetic',
    stroke = null,
    strokeWidth = 2.5,
    alpha = 1,
    shadow = true,
    maxWidth,
  } = opts;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${font}`;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeWidth;
    if (shadow) {
      ctx.strokeText(str, x + 1, y + 1.5, maxWidth);
    }
    ctx.strokeText(str, x, y, maxWidth);
  } else if (shadow) {
    ctx.fillStyle = 'rgba(8,4,8,0.8)';
    ctx.fillText(str, x + 1, y + 1.5, maxWidth);
  }
  ctx.fillStyle = color;
  ctx.fillText(str, x, y, maxWidth);
  ctx.restore();
}

function fillRoundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function cutPanel(ctx, x, y, w, h, cut = 4) {
  ctx.beginPath();
  ctx.moveTo(x + cut, y);
  ctx.lineTo(x + w - cut, y);
  ctx.lineTo(x + w, y + cut);
  ctx.lineTo(x + w, y + h - cut);
  ctx.lineTo(x + w - cut, y + h);
  ctx.lineTo(x + cut, y + h);
  ctx.lineTo(x, y + h - cut);
  ctx.lineTo(x, y + cut);
  ctx.closePath();
}

function pixel(ctx, x, y, w, h, color, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x - w / 2), Math.round(y - h / 2), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  ctx.globalAlpha = 1;
}

function rnd(seed, n) {
  const x = Math.sin(seed * 91.7 + n * 37.31 + 1.7) * 43758.5453;
  return x - Math.floor(x);
}

function drawWorldFx(ctx, race, camera, now) {
  const track = race.track;
  const proj = (d, x, z) => {
    const [wx, wy] = track.loc(d, x);
    return isoScreen(wx, wy, z, camera);
  };

  // Мины рисуем под снарядами.
  for (const s of race.shots) {
    if (s.kind !== 'mine') continue;
    const [x, y] = proj(s.d, s.x, 0.42);
    const pulse = 0.5 + 0.5 * Math.sin(now / 115 + s.id);
    const blink = s.armed > 0 ? 1 : 0.55 + 0.45 * pulse;
    ctx.save();
    ctx.globalAlpha = 0.34;
    ctx.strokeStyle = RED;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(x, y + 2, 5 + pulse * 2.2, 2.8 + pulse, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    pixel(ctx, x - 2, y, 4, 4, '#2a0d10', 1);
    pixel(ctx, x - 1, y - 1, 3, 3, s.armed > 0 ? '#ffd765' : '#ff5931', blink);
    pixel(ctx, x, y - 2, 2, 2, '#fff0c0', 0.9);
    ctx.restore();
  }

  // Пули, дробь, ракеты.
  for (const s of race.shots) {
    if (s.kind === 'mine') continue;
    const z = s.kind === 'rocket' ? 1.32 : 1.12;
    const [x, y] = proj(s.d, s.x, z);
    if (s.kind === 'rocket') {
      const [tx, ty] = proj(s.d - 1.15, s.x - s.dx * 0.03, z - 0.05);
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = '#ffb03a';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = '#fff0c0';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo((x + tx) / 2, (y + ty) / 2);
      ctx.stroke();
      ctx.restore();
      pixel(ctx, x + 1, y, 6, 6, '#2b1114', 1);
      pixel(ctx, x, y - 1, 4, 4, s.ownerIsPlayer ? GOLD_HOT : '#ff7040', 1);
      pixel(ctx, x, y - 1, 2, 2, WHITE, 0.95);
      continue;
    }
    const col = s.ownerIsPlayer ? '#ffe28a' : '#ff7350';
    const core = s.ownerIsPlayer ? '#fff7d6' : '#ffe0c0';
    const size = s.kind === 'pellet' ? 2 : 3;
    if (s.kind === 'pellet') {
      pixel(ctx, x + 2, y + 1, size + 4, size + 4, '#2a0e12', 0.85);
      pixel(ctx, x, y, size + 1, size + 1, col, 0.95);
      pixel(ctx, x, y, 1.5, 1.5, core, 0.95);
    } else {
      ctx.save();
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      pixel(ctx, x + 1, y + 1, 6, 6, '#2a0e12', 0.9);
      pixel(ctx, x, y, 4, 4, col, 1);
      pixel(ctx, x - 0.5, y - 0.5, 2, 2, core, 1);
    }
  }

  // Взрывы, попадания, искры, щиты, вспышки выстрелов.
  for (const f of race.fx) {
    const t = clamp(1 - f.ttl / f.ttlMax, 0, 1);
    const [x, y] = proj(f.d, f.x, f.z);
    if (f.kind === 'explosion') {
      const size = f.size || 1;
      const ease = 1 - (1 - t) * (1 - t);
      // дым
      for (let i = 0; i < 7; i++) {
        const a = rnd(f.seed, i) * Math.PI * 2;
        const r = (6 + ease * 24 * size) * (0.35 + rnd(f.seed, i + 20) * 0.7);
        const px = x + Math.cos(a) * r;
        const py = y - 4 + Math.sin(a) * r * 0.55 - ease * 14 - i;
        const s = (5 + rnd(f.seed, i + 40) * 6) * (0.6 + ease * 1.1) * size;
        ctx.globalAlpha = (1 - t) * 0.42;
        ctx.fillStyle = i % 2 ? '#2a1c1e' : '#3a2420';
        ctx.beginPath();
        ctx.arc(px, py, s, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      // кольцо
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.75;
      ctx.strokeStyle = '#ffd765';
      ctx.lineWidth = 2.5 * (1 - t) + 0.7;
      ctx.beginPath();
      ctx.ellipse(x, y, (4 + ease * 23 * size), (2.4 + ease * 12 * size), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      // огненные пиксели
      const cols = ['#fff6d0', '#ffd765', '#ffb02e', '#ff7a2a', '#ff4a26'];
      for (let i = 0; i < 18; i++) {
        const a = rnd(f.seed, i + 3) * Math.PI * 2;
        const r = ease * 26 * size * (0.25 + rnd(f.seed, i + 60) * 0.85);
        const px = x + Math.cos(a) * r;
        const py = y - 3 + Math.sin(a) * r * 0.62 - ease * 10 * rnd(f.seed, i + 80);
        const s = (2 + rnd(f.seed, i + 90) * 5) * (1 - t * 0.55) * size;
        pixel(ctx, px, py, s, s, cols[i % cols.length], (1 - t * 0.8) * 0.95);
      }
      // ядро
      if (t < 0.5) {
        const s = (12 - t * 16) * size;
        pixel(ctx, x, y - 2, s, s * 0.7, '#fff8dd', 1 - t * 1.5);
      }
      continue;
    }
    if (f.kind === 'hit') {
      const r = 3 + t * 8;
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.strokeStyle = '#ffe28a';
      ctx.lineWidth = 1.6;
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2 + Math.PI / 4;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * r * 0.45, y + Math.sin(a) * r * 0.45);
        ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        ctx.stroke();
      }
      ctx.restore();
      for (let i = 0; i < 5; i++) {
        const a = rnd(f.seed, i) * Math.PI * 2;
        const rr = t * 12;
        pixel(ctx, x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.7, 3 - t * 1.6, 3 - t * 1.6, i % 2 ? '#ffd765' : '#fff4c8', 1 - t);
      }
      continue;
    }
    if (f.kind === 'spark') {
      for (let i = 0; i < 7; i++) {
        const a = rnd(f.seed, i) * Math.PI * 2;
        const rr = (4 + t * 16 * (0.5 + rnd(f.seed, i + 10))) * (f.size || 1);
        pixel(ctx, x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.7 - t * 6, 2.5 - t, 2.5 - t, i % 3 ? '#ffb340' : '#fff0c0', 1 - t * 0.7);
      }
      continue;
    }
    if (f.kind === 'shield') {
      const r = 9 + t * 14 * (f.size || 1);
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.9;
      ctx.strokeStyle = CYAN;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 0.58, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = (1 - t) * 0.35;
      ctx.fillStyle = CYAN;
      ctx.fill();
      ctx.restore();
      continue;
    }
    if (f.kind === 'muzzle') {
      const s = (8 + t * 9) * (f.size || 1);
      pixel(ctx, x, y, s, s, '#fff5d0', (1 - t) * 0.95);
      pixel(ctx, x, y, s * 1.8, s * 0.45, '#ffc137', (1 - t) * 0.8);
      pixel(ctx, x, y, s * 0.45, s * 1.8, '#ffc137', (1 - t) * 0.8);
    }
  }
}

function drawPopups(ctx, race, camera) {
  for (const p of race.popups) {
    const [sx, sy] = isoScreen(p.wx, p.wy, p.wz, camera);
    const rise = (1 - p.ttl / p.ttlMax) * 20;
    const alpha = clamp(p.ttl / 0.3, 0, 1);
    text(ctx, p.text, sx, sy - rise, {
      font: FONT_UI,
      size: 9.5,
      weight: 700,
      italic: true,
      color: p.color === 'red' ? '#ff8a65' : p.color === 'goldHot' ? GOLD_HOT : GOLD,
      align: 'center',
      stroke: '#1a0b0d',
      strokeWidth: 3,
      alpha,
      shadow: false,
    });
  }
}

function drawCarBars(ctx, race, assets, camera, now) {
  // На стартовой решётке имена и полоски только мешают отсчёту — показываем их после «СТАРТ!».
  if (race.phase === 'countdown') return;
  const track = race.track;
  const lock = race.getLockTarget();
  const labels = [];

  for (const r of race.racers) {
    if (r.dead > 0 || r.finished) continue;
    const top = carTop(assets, r.carIndex);
    const [wx, wy] = track.loc(r.d, r.x);
    const base = isoScreen(wx, wy, 0.12, camera);

    // Аура щита.
    if (r.shield > 0) {
      const pulse = 0.5 + 0.5 * Math.sin(now / 90 + r.id);
      ctx.save();
      ctx.globalAlpha = 0.36 + pulse * 0.24;
      ctx.strokeStyle = CYAN;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(base[0], base[1] + 1, 15, 7.5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = CYAN;
      ctx.fill();
      ctx.restore();
    }

    const [sx, sy] = isoScreen(wx, wy, top + 0.55, camera);
    const w = 32;
    const h = 5;
    const x = Math.round(sx - w / 2);
    const y = Math.round(sy);

    // Маркер игрока.
    if (r.isPlayer) {
      ctx.fillStyle = '#1a0b0d';
      ctx.beginPath();
      ctx.moveTo(sx - 6, y - 9);
      ctx.lineTo(sx + 6, y - 9);
      ctx.lineTo(sx, y - 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = GOLD;
      ctx.beginPath();
      ctx.moveTo(sx - 4.5, y - 8.2);
      ctx.lineTo(sx + 4.5, y - 8.2);
      ctx.lineTo(sx, y - 3);
      ctx.closePath();
      ctx.fill();
    }
    labels.push({
      name: r.car.name,
      x: sx,
      y: r.isPlayer ? y - 11 : y - 7,
      isPlayer: r.isPlayer,
    });

    // фон и рамка
    ctx.fillStyle = 'rgba(14,8,13,0.82)';
    ctx.fillRect(x - 1.5, y - 1.5, w + 3, h + 3);
    ctx.fillStyle = r.isPlayer ? '#33200f' : '#2a1518';
    ctx.fillRect(x, y, w, h);

    const ratio = clamp(r.hp / r.maxHp, 0, 1);
    let col;
    let glow = false;
    if (r.shield > 0) {
      col = CYAN;
      glow = true;
    } else if (r.isPlayer) {
      col = ratio < 0.3 ? RED : LIME;
      glow = ratio < 0.3;
    } else {
      col = '#ff6a3d';
    }
    if (r.hurt > 0) col = '#fff2cf';
    ctx.fillStyle = col;
    ctx.fillRect(x, y, Math.max(0, Math.round(w * ratio)), h);
    // блик и деления
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(x, y, Math.max(0, Math.round(w * ratio)), 1);
    ctx.fillStyle = 'rgba(10,5,9,0.5)';
    for (let i = 1; i < 4; i++) ctx.fillRect(x + Math.round(w * i / 4), y, 1, h);
    if (glow) {
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.25 * Math.sin(now / 120);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.strokeRect(x - 2.5, y - 2.5, w + 5, h + 5);
      ctx.restore();
    }
  }

  // Имена машин: игрок всегда, соперники — только если подпись не налезает на соседнюю.
  labels.sort((a, b) => Number(b.isPlayer) - Number(a.isPlayer));
  const placed = [];
  for (const l of labels) {
    let clash = false;
    for (const p of placed) {
      if (Math.abs(l.x - p.x) < 27 && Math.abs(l.y - p.y) < 8.5) {
        clash = true;
        break;
      }
    }
    if (clash && !l.isPlayer) continue;
    placed.push(l);
    text(ctx, l.name, l.x, l.y, {
      font: FONT_UI,
      size: l.isPlayer ? 6.5 : 6,
      weight: l.isPlayer ? 700 : 600,
      italic: true,
      color: l.isPlayer ? GOLD_HOT : '#efc9a3',
      align: 'center',
      stroke: '#1a0b0d',
      strokeWidth: l.isPlayer ? 2.2 : 2,
      shadow: false,
    });
  }

  // Прицел захвата для ракеты.
  if (lock && !lock.dead && !lock.finished) {
    const top = carTop(assets, lock.carIndex);
    const [wx, wy] = track.loc(lock.d, lock.x);
    const [sx, sy] = isoScreen(wx, wy, top * 0.55, camera);
    const pulse = 0.5 + 0.5 * Math.sin(now / 100);
    const rw = 17 + pulse * 2.5;
    const rh = 12 + pulse * 1.5;
    ctx.save();
    ctx.strokeStyle = GOLD;
    ctx.globalAlpha = 0.92;
    ctx.lineWidth = 2;
    ctx.lineCap = 'square';
    const corner = 5;
    for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ctx.beginPath();
      ctx.moveTo(sx + dx * rw, sy + dy * rh - dy * corner);
      ctx.lineTo(sx + dx * rw, sy + dy * rh);
      ctx.lineTo(sx + dx * rw - dx * corner, sy + dy * rh);
      ctx.stroke();
    }
    // центральная точка
    ctx.globalAlpha = 0.65 + pulse * 0.3;
    ctx.strokeStyle = '#ffe9b0';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(sx, sy, 8 + pulse * 1.2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    text(ctx, 'ЗАХВАТ', sx, sy - rh - 4, {
      font: FONT_UI, size: 6.5, weight: 700, italic: true, color: GOLD,
      align: 'center', stroke: '#190a0d', strokeWidth: 2, shadow: false, alpha: 0.9,
    });
  }
}

function drawTopBar(ctx, race, now) {
  const h = 27;
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(25,14,22,0.97)');
  grad.addColorStop(0.7, 'rgba(17,10,17,0.94)');
  grad.addColorStop(1, 'rgba(14,8,13,0.9)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 426, h);
  ctx.fillStyle = 'rgba(255,193,55,0.78)';
  ctx.fillRect(0, h - 1, 426, 1);
  ctx.fillStyle = 'rgba(255,89,49,0.35)';
  ctx.fillRect(0, h - 2, 426, 1);

  const player = race.player;
  const place = race.getPlace();
  const lap = race.getLap();
  const timeStr = formatTime(race.hudTime);
  const loot = player.cash || 0;

  const stats = [
    { label: 'КРУГ', value: `${lap}/${race.laps}`, x: 11, color: CREAM },
    { label: 'МЕСТО', value: `${place}/${race.racers.length}`, x: 68, color: place === 1 ? GOLD_HOT : CREAM },
    { label: 'ВРЕМЯ', value: timeStr, x: 124, color: CREAM },
    { label: 'ОЧКИ', value: String(player.score), x: 197, color: GOLD },
    { label: 'ДОБЫЧА', value: `+$${loot}`, x: 252, color: LIME },
  ];
  for (const s of stats) {
    text(ctx, s.label, s.x, 10, {
      font: FONT_UI, size: 6.5, weight: 600, italic: true,
      color: MUTED, stroke: 'rgba(10,5,8,0.85)', strokeWidth: 2, shadow: false,
    });
    text(ctx, s.value, s.x, 21.5, {
      font: FONT_UI, size: 12.5, weight: 700, italic: true,
      color: s.color, stroke: '#150b0f', strokeWidth: 2.6, shadow: false,
    });
  }
  // тонкие разделители
  ctx.fillStyle = 'rgba(210,165,122,0.17)';
  for (const x of [61, 117, 190, 245]) {
    ctx.fillRect(x, 5, 1, 18);
  }

  // Кнопка паузы.
  const px = 392;
  const py = 3.5;
  fillRoundRect(ctx, px, py, 28, 20, 4);
  ctx.fillStyle = 'rgba(35,21,25,0.96)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,193,55,0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = GOLD;
  ctx.fillRect(px + 9.5, py + 5, 3, 10);
  ctx.fillRect(px + 15.5, py + 5, 3, 10);
  const pulse = 0.5 + 0.5 * Math.sin(now / 400);
  ctx.fillStyle = `rgba(255,255,255,${0.14 + pulse * 0.1})`;
  ctx.fillRect(px + 6, py + 3, 16, 1);
}

function drawMinimap(ctx, race) {
  const x = 344;
  const y = 31;
  const w = 78;
  const h = 66;
  ctx.save();
  ctx.fillStyle = 'rgba(12,7,13,0.86)';
  cutPanel(ctx, x, y, w, h, 5);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,193,55,0.38)';
  ctx.lineWidth = 1;
  ctx.stroke();
  // уголки
  ctx.strokeStyle = 'rgba(255,193,55,0.85)';
  ctx.lineWidth = 1.5;
  const corners = [
    [x + 1, y + 1, 1, 1],
    [x + w - 1, y + 1, -1, 1],
    [x + w - 1, y + h - 1, -1, -1],
    [x + 1, y + h - 1, 1, -1],
  ];
  for (const [cx, cy, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + sx * 6, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + sy * 5);
    ctx.stroke();
  }
  ctx.restore();

  const map = getMap(race.track);
  const ox = x + 5;
  const oy = y + 5 + 1;
  const route = race.track.points;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // тёмная подложка маршрута
  ctx.beginPath();
  for (let i = 0; i < route.length; i++) {
    const [mx, my] = map.toMap(route[i][0], route[i][1]);
    if (i === 0) ctx.moveTo(ox + mx, oy + my);
    else ctx.lineTo(ox + mx, oy + my);
  }
  ctx.closePath();
  ctx.strokeStyle = 'rgba(8,4,8,0.9)';
  ctx.lineWidth = 4.6;
  ctx.stroke();
  ctx.strokeStyle = '#d9b489';
  ctx.lineWidth = 2.1;
  ctx.stroke();
  // старт/финиш
  const [s0x, s0y] = map.toMap(route[0][0], route[0][1]);
  ctx.fillStyle = GOLD;
  ctx.fillRect(ox + s0x - 1.5, oy + s0y - 3.5, 3, 7);
  // машины
  const ordered = [...race.racers].sort((a, b) => (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0));
  for (const r of ordered) {
    let d = race.track.wrap(r.d);
    const [cx, cy] = race.track.center(d);
    const [mx, my] = map.toMap(cx, cy);
    const px = ox + mx;
    const py = oy + my;
    if (r.dead > 0) {
      ctx.globalAlpha = 0.4;
      ctx.fillStyle = '#8b7377';
      ctx.fillRect(Math.round(px) - 2, Math.round(py) - 2, 4, 4);
      ctx.globalAlpha = 1;
      continue;
    }
    const sz = r.isPlayer ? 5 : 4;
    ctx.fillStyle = '#160b10';
    ctx.fillRect(Math.round(px - sz / 2) - 1, Math.round(py - sz / 2) - 1, sz + 2, sz + 2);
    ctx.fillStyle = r.isPlayer ? GOLD_HOT : r.finished ? '#b98f6a' : RED;
    ctx.fillRect(Math.round(px - sz / 2), Math.round(py - sz / 2), sz, sz);
    if (r.isPlayer) {
      ctx.fillStyle = '#fff4d0';
      ctx.fillRect(Math.round(px - 1), Math.round(py - 1), 2, 2);
    }
  }
  ctx.restore();
}

function drawBottomPanel(ctx, race, now, touchMode = false) {
  const p = race.player;
  const x = touchMode ? 92 : 82;
  const y = touchMode ? 152 : 204;
  const w = touchMode ? 242 : 262;
  const h = 34;
  const xL = x + 12;
  const xR = x + w - 10;
  const xC = x + w / 2;
  const hpW = touchMode ? 94 : 104;
  const rowY = y + 13;
  const lblY = y + 21.5;
  const barY = y + 23.5;

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = 'rgba(16,9,16,0.92)';
  cutPanel(ctx, x, y, w, h, 5);
  ctx.fill();
  ctx.restore();

  ctx.save();
  cutPanel(ctx, x, y, w, h, 5);
  ctx.strokeStyle = 'rgba(255,193,55,0.34)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,193,55,0.75)';
  ctx.fillRect(x + 8, y, 28, 1.5);
  ctx.fillRect(x + w - 36, y, 28, 1.5);
  ctx.restore();

  // Верхняя строка: скорость, оружие, фраги.
  const speed = Math.round(p.v * 3.6);
  const speedColor = p.dead > 0 ? '#8a6c68' : CREAM;
  text(ctx, String(speed), xL, rowY, {
    font: FONT_UI, size: 14, weight: 700, italic: true, color: speedColor,
    stroke: '#150b0f', strokeWidth: 2.6, shadow: false,
  });
  ctx.save();
  ctx.font = `italic 700 14px ${FONT_UI}`;
  const speedW = ctx.measureText(String(speed)).width;
  ctx.restore();
  text(ctx, 'КМ/Ч', xL + speedW + 3, rowY - 0.5, {
    font: FONT_UI, size: 7, weight: 600, italic: true, color: MUTED, shadow: false,
  });

  text(ctx, p.weapon.name, xC, rowY, {
    font: FONT_UI, size: touchMode ? 10 : 11, weight: 700, italic: true, color: GOLD,
    align: 'center', stroke: '#150b0f', strokeWidth: 2.6, shadow: false,
  });

  text(ctx, `×${p.kills}`, xR, rowY, {
    font: FONT_UI, size: 12.5, weight: 700, italic: true, color: p.kills > 0 ? CREAM : MUTED,
    align: 'right', stroke: '#150b0f', strokeWidth: 2.6, shadow: false,
  });

  // Подписи и бары.
  text(ctx, 'БРОНЯ', xL, lblY, {
    font: FONT_UI, size: 6.2, weight: 600, italic: true, color: MUTED, shadow: false,
  });
  if (p.shield > 0 && p.dead <= 0) {
    text(ctx, `ЩИТ ${p.shield.toFixed(1)}`, xL + 33, lblY, {
      font: FONT_UI, size: 6.2, weight: 700, italic: true, color: CYAN, shadow: false,
    });
  }
  text(ctx, 'ЗАРЯД', xC + 1, lblY, {
    font: FONT_UI, size: 6.2, weight: 600, italic: true, color: MUTED, shadow: false,
  });

  // HP бар.
  const bx = xL;
  const by = barY;
  const bw = hpW;
  const bh = 5.5;
  ctx.fillStyle = 'rgba(8,4,8,0.85)';
  ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
  ctx.fillStyle = '#33201e';
  ctx.fillRect(bx, by, bw, bh);
  const ratio = clamp(p.hp / p.maxHp, 0, 1);
  let hpCol = ratio < 0.3 ? RED : LIME;
  if (p.shield > 0) hpCol = CYAN;
  if (p.dead > 0) hpCol = '#6e4a45';
  ctx.fillStyle = hpCol;
  ctx.fillRect(bx, by, Math.round(bw * ratio), bh);
  ctx.fillStyle = 'rgba(255,255,255,0.26)';
  ctx.fillRect(bx, by, Math.round(bw * ratio), 1);
  ctx.fillStyle = 'rgba(10,5,9,0.55)';
  for (let i = 1; i < 5; i++) ctx.fillRect(bx + Math.round(bw * i / 5), by, 1, bh);

  // Заряд/перезарядка.
  const cx = xC + 1;
  const cw = xR - cx;
  ctx.fillStyle = 'rgba(8,4,8,0.85)';
  ctx.fillRect(cx - 1, by - 1, cw + 2, bh + 2);
  ctx.fillStyle = '#3a2a1b';
  ctx.fillRect(cx, by, cw, bh);
  const cd = p.weapon.cooldown || 0.2;
  let ready = p.dead > 0 || p.finished ? 0 : clamp(1 - p.fireCooldown / cd, 0, 1);
  ctx.fillStyle = ready >= 0.999 ? GOLD_HOT : GOLD;
  ctx.fillRect(cx, by, Math.round(cw * ready), bh);
  ctx.fillStyle = 'rgba(255,255,255,0.26)';
  ctx.fillRect(cx, by, Math.round(cw * ready), 1);
  if (ready >= 0.999 && p.dead <= 0 && p.finished !== true) {
    const pulse = 0.35 + 0.25 * Math.sin(now / 130);
    ctx.save();
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = GOLD_HOT;
    ctx.lineWidth = 1;
    ctx.strokeRect(cx - 2.2, by - 2.2, cw + 4.4, bh + 4.4);
    ctx.restore();
  }
}

// Экранные кнопки для тач-устройств. Координаты совпадают с TOUCH_PADS в main.js.
function drawTouchControls(ctx, now, touch) {
  const pads = [
    { id: 'left', x: 6, y: 194, w: 54, h: 42, label: '◀', size: 19 },
    { id: 'right', x: 64, y: 194, w: 54, h: 42, label: '▶', size: 19 },
    { id: 'brake', x: 302, y: 194, w: 50, h: 42, label: 'ТОРМОЗ', size: 7.2 },
    { id: 'fire', x: 356, y: 194, w: 64, h: 42, label: 'ОГОНЬ', size: 9.2 },
  ];
  const t = touch || {};
  for (const p of pads) {
    const active = !!t[p.id];
    ctx.save();
    fillRoundRect(ctx, p.x, p.y, p.w, p.h, 8);
    ctx.fillStyle = active ? 'rgba(255, 112, 38, 0.88)' : 'rgba(15, 9, 15, 0.78)';
    ctx.fill();
    ctx.strokeStyle = active ? GOLD_HOT : 'rgba(255, 193, 55, 0.52)';
    ctx.lineWidth = active ? 2 : 1.2;
    ctx.stroke();
    if (active) {
      ctx.strokeStyle = 'rgba(255, 240, 190, 0.7)';
      ctx.lineWidth = 1;
      fillRoundRect(ctx, p.x + 3, p.y + 3, p.w - 6, p.h - 6, 6);
      ctx.stroke();
    }
    ctx.restore();
    const isArrow = p.label === '◀' || p.label === '▶';
    text(ctx, p.label, p.x + p.w / 2, p.y + p.h / 2 + (isArrow ? 0.5 : 0.5), {
      font: FONT_UI, size: p.size, weight: 700, italic: !isArrow,
      color: active ? '#fff6e8' : isArrow ? GOLD_HOT : CREAM,
      align: 'center', baseline: 'middle', stroke: '#1a0b0d', strokeWidth: isArrow ? 2.6 : 2.2, shadow: false,
    });
  }
  // Подсказка про автоматический газ (в зазоре между панелью и кнопками).
  text(ctx, 'ГАЗ АВТО', 213, 192, {
    font: FONT_UI, size: 6, weight: 600, italic: true, color: MUTED,
    align: 'center', stroke: 'rgba(13,7,11,0.85)', strokeWidth: 1.8, shadow: false,
  });
  void now;
}

function drawNotices(ctx, race, now) {
  const big = race.notices.filter((n) => n.big).slice(-2).reverse();
  const small = race.notices.filter((n) => !n.big).slice(-3).reverse();

  // Мелкая лента событий сверху слева.
  small.forEach((n, i) => {
    const alpha = clamp(n.ttl / 0.25, 0, 1);
    const col = n.tone === 'red' ? '#ff8a63' : n.tone === 'cyan' ? CYAN : MUTED;
    text(ctx, n.text, 10, 38 + i * 11, {
      font: FONT_UI, size: 7.5, weight: 600, italic: true, color: col,
      alpha: alpha * 0.92, stroke: 'rgba(13,7,11,0.9)', strokeWidth: 2, shadow: false,
    });
  });

  // Крупные уведомления по центру.
  big.forEach((n, i) => {
    const alpha = clamp(n.ttl / 0.28, 0, 1);
    const col = n.tone === 'red' ? '#ff6a45' : n.tone === 'cyan' ? CYAN : n.tone === 'lime' ? LIME : GOLD_HOT;
    const y = 47 + i * 17;
    ctx.save();
    ctx.globalAlpha = alpha * 0.5;
    const g = ctx.createLinearGradient(0, y - 12, 0, y + 6);
    g.addColorStop(0, 'rgba(12,7,12,0)');
    g.addColorStop(0.5, 'rgba(12,7,12,0.72)');
    g.addColorStop(1, 'rgba(12,7,12,0)');
    ctx.fillStyle = g;
    ctx.fillRect(60, y - 12, 306, 19);
    ctx.restore();
    text(ctx, n.text, 213, y, {
      font: FONT_DISPLAY, size: 11.5, weight: 400, italic: false, color: col,
      align: 'center', stroke: '#1a0b0d', strokeWidth: 3.6, alpha,
      shadow: false,
    });
  });
  void now;
}

function drawCenterOverlays(ctx, race, now, cam, touchMode = false) {
  const p = race.player;
  const cx = 213;

  if (race.phase === 'countdown') {
    const shown = Math.max(1, Math.min(3, Math.ceil(race.countdown)));
    const frac = race.countdown - Math.floor(race.countdown);
    const pop = 0.86 + 0.14 * (1 - Math.min(1, frac * 2.2));
    ctx.save();
    // лёгкое затемнение для читаемости
    const g = ctx.createRadialGradient(cx, 108, 20, cx, 108, 170);
    g.addColorStop(0, 'rgba(10,5,10,0.34)');
    g.addColorStop(0.65, 'rgba(10,5,10,0.16)');
    g.addColorStop(1, 'rgba(10,5,10,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 26, 426, 190);
    ctx.restore();

    text(ctx, 'ПРИГОТОВЬСЯ', cx, 66, {
      font: FONT_UI, size: 8.5, weight: 700, italic: true, color: GOLD,
      align: 'center', stroke: '#180a0c', strokeWidth: 2.6, shadow: false,
    });

    ctx.save();
    ctx.translate(cx, 114);
    ctx.scale(pop, pop);
    const grad = ctx.createLinearGradient(0, -38, 0, 22);
    grad.addColorStop(0, '#fff5c5');
    grad.addColorStop(0.46, '#ffd765');
    grad.addColorStop(1, '#ff9a24');
    ctx.font = `400 62px ${FONT_DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1c0b0d';
    ctx.lineWidth = 7;
    ctx.strokeText(String(shown), 2, 4);
    ctx.strokeStyle = '#3d160f';
    ctx.lineWidth = 3;
    ctx.strokeText(String(shown), 2, 4);
    ctx.fillStyle = grad;
    ctx.fillText(String(shown), 0, 0);
    ctx.restore();

    // Подсказка по управлению.
    const hintAlpha = clamp((race.countdown - 0.35) * 3, 0, 1);
    ctx.save();
    ctx.globalAlpha = hintAlpha;
    const hg = ctx.createLinearGradient(0, 158, 0, 202);
    hg.addColorStop(0, 'rgba(11,6,11,0)');
    hg.addColorStop(0.35, 'rgba(11,6,11,0.58)');
    hg.addColorStop(0.8, 'rgba(11,6,11,0.58)');
    hg.addColorStop(1, 'rgba(11,6,11,0)');
    ctx.fillStyle = hg;
    ctx.fillRect(0, 158, 426, 46);
    ctx.restore();

    if (touchMode) {
      text(ctx, 'ГАЗ АВТОМАТИЧЕСКИ  •  СЛЕВА — РУЛЬ  •  СПРАВА — ТОРМОЗ И ОГОНЬ', cx, 146, {
        font: FONT_UI, size: 8.2, weight: 700, italic: true, color: CREAM,
        align: 'center', stroke: '#160a0c', strokeWidth: 2.8, alpha: hintAlpha, shadow: false,
      });
    } else {
      text(ctx, 'W / ↑ — ГАЗ     A D / ← → — РУЛЬ     ПРОБЕЛ — ОГОНЬ', cx, 179, {
        font: FONT_UI, size: 9.5, weight: 700, italic: true, color: CREAM,
        align: 'center', stroke: '#160a0c', strokeWidth: 3, alpha: hintAlpha, shadow: false,
      });
      text(ctx, 'ESC — ПАУЗА   •   ПРОМЗОНА   •   3 КРУГА   •   4 МАШИНЫ', cx, 193, {
        font: FONT_UI, size: 7.5, weight: 600, italic: true, color: MUTED,
        align: 'center', stroke: '#160a0c', strokeWidth: 2.4, alpha: hintAlpha, shadow: false,
      });
    }
    return;
  }

  if (race.phase === 'racing' && race.elapsed < 0.9) {
    const a = clamp(1 - race.elapsed / 0.9, 0, 1);
    const pop = 1 + (1 - Math.min(1, race.elapsed / 0.22)) * 0.35;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(cx, 110);
    ctx.scale(pop, pop);
    const grad = ctx.createLinearGradient(0, -22, 0, 16);
    grad.addColorStop(0, '#fff9d8');
    grad.addColorStop(0.5, '#ffd765');
    grad.addColorStop(1, '#ff9a24');
    ctx.font = `400 38px ${FONT_DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1c0b0d';
    ctx.lineWidth = 6;
    ctx.strokeText('СТАРТ!', 2, 4);
    ctx.fillStyle = grad;
    ctx.fillText('СТАРТ!', 0, 0);
    ctx.restore();
    return;
  }

  if (race.phase === 'finishing') {
    const place = race.getPlace();
    const t = clamp(1 - race.finishTimer / RULES.finishDelay, 0, 1);
    const pop = 0.9 + 0.1 * Math.min(1, t * 5);
    ctx.save();
    ctx.globalAlpha = 0.92;
    const g = ctx.createRadialGradient(cx, 108, 10, cx, 108, 180);
    g.addColorStop(0, 'rgba(10,5,10,0.52)');
    g.addColorStop(0.7, 'rgba(10,5,10,0.22)');
    g.addColorStop(1, 'rgba(10,5,10,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 27, 426, 180);
    ctx.restore();

    ctx.save();
    ctx.translate(cx, 104);
    ctx.scale(pop, pop);
    const grad = ctx.createLinearGradient(0, -28, 0, 20);
    grad.addColorStop(0, '#fff7cf');
    grad.addColorStop(0.48, '#ffd765');
    grad.addColorStop(1, '#ff9a24');
    ctx.font = `400 40px ${FONT_DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1c0b0d';
    ctx.lineWidth = 7;
    ctx.strokeText('ФИНИШ!', 2, 4);
    ctx.fillStyle = grad;
    ctx.fillText('ФИНИШ!', 0, 0);
    ctx.restore();

    text(ctx, `${place} МЕСТО`, cx, 146, {
      font: FONT_UI, size: 16, weight: 700, italic: true,
      color: place === 1 ? GOLD_HOT : CREAM, align: 'center', stroke: '#1a0b0d', strokeWidth: 3.4,
    });
    text(ctx, formatTime(race.hudTime), cx, 162, {
      font: FONT_UI, size: 9.5, weight: 600, italic: true, color: MUTED, align: 'center',
      stroke: '#1a0b0d', strokeWidth: 2.4,
    });
    return;
  }

  if (p.dead > 0) {
    ctx.save();
    ctx.globalAlpha = 0.65;
    const g = ctx.createLinearGradient(0, 92, 0, 134);
    g.addColorStop(0, 'rgba(12,6,10,0)');
    g.addColorStop(0.5, 'rgba(12,6,10,0.82)');
    g.addColorStop(1, 'rgba(12,6,10,0)');
    ctx.fillStyle = g;
    ctx.fillRect(90, 92, 246, 44);
    ctx.restore();
    text(ctx, `ВОЗВРАТ  ${p.dead.toFixed(1)}`, cx, 113, {
      font: FONT_DISPLAY, size: 17, weight: 400, italic: false, color: RED,
      align: 'center', stroke: '#170a0c', strokeWidth: 4,
    });
    text(ctx, 'МАШИНА ВОССТАНАВЛИВАЕТСЯ', cx, 128, {
      font: FONT_UI, size: 7.5, weight: 600, italic: true, color: MUTED,
      align: 'center', stroke: '#170a0c', strokeWidth: 2.2, shadow: false,
    });
  }
}

/**
 * Отрисовать HUD заезда.
 * @param {CanvasRenderingContext2D} ctx — уже в координатах 426×240
 * @param {object} opts { race, assets, profile, now, camera, touchMode }
 */
export function drawHud(ctx, { race, assets, profile, now, camera, touchMode = false, touch = null }) {
  const cam = camera || race.camera;

  // Красная виньетка урона / низкого здоровья.
  const p = race.player;
  const ratio = p.hp / p.maxHp;
  let vig = race.damageFlash * 0.58;
  if (p.dead <= 0 && ratio < 0.3) {
    vig = Math.max(vig, 0.14 + 0.08 * Math.sin(now / 115));
  }
  if (vig > 0.01) {
    const g = ctx.createRadialGradient(213, 120, 62, 213, 120, 265);
    g.addColorStop(0, 'rgba(255,60,25,0)');
    g.addColorStop(0.62, `rgba(255,60,25,${(vig * 0.32).toFixed(3)})`);
    g.addColorStop(1, `rgba(190,18,8,${vig.toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 426, 240);
  }

  drawWorldFx(ctx, race, cam, now);
  drawPopups(ctx, race, cam);
  drawCarBars(ctx, race, assets, cam, now);
  drawTopBar(ctx, race, now);
  drawMinimap(ctx, race);
  drawBottomPanel(ctx, race, now, touchMode);
  if (touchMode) drawTouchControls(ctx, now, touch);
  drawNotices(ctx, race, now);
  drawCenterOverlays(ctx, race, now, cam, touchMode);
}

export { GOLD, CREAM, RED, LIME, CYAN, MUTED, FONT_DISPLAY, FONT_UI };
