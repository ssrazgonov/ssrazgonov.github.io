// Retro Madness — экраны меню (Canvas 2D, виртуальные координаты 426×240).
// Публичный API строго по docs/CONTRACT.md (раздел 3):
//   createMenus({ assets, fontsReady }) -> { render(ctx, view, now), pointerMove(x,y), pointerDown(x,y), reset() }
// Модуль только рисует и сообщает intents; состояние, звук и переходы — на стороне main.js.

import { CARS, WEAPONS, RULES, MENU_ITEMS, SETTINGS_ROWS, formatTime, formatCash, clamp } from '../data.js';
import * as T from './theme.js';

const W = 426;
const H = 240;
const TITLE_H = 27;
const { PALETTE: C, drawText, drawSegments, drawParagraph } = T;

const PAD2 = (n) => String(n).padStart(2, '0');

function formatNumber(n) {
  const v = Math.round(Number(n) || 0);
  return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function normalizeWeaponIconKey(key) {
  return key === 'mg' || key === 'shotgun' || key === 'rocket' || key === 'mines' ? key : 'mg';
}

// =====================================================================================
// createMenus
// =====================================================================================

export function createMenus({ assets, fontsReady } = {}) {
  // assets — результат loadAssets(): { ui: { bg00..bg11, logo, plate, plate_active }, ... }.
  // Допускаем и просто карту изображений (на случай иного способа интеграции).
  const images = () => assets?.ui || assets || {};
  let fontsFlag = fontsReady; // шрифты подключаются снаружи; при отсутствии используем fallback-стек

  let regions = [];
  let hoverId = null;
  let screenSince = null;
  let lastScreen = null;
  let confirmSince = null;
  let lastConfirm = false;
  let flashSince = 0;
  let lastFlashKey = '';

  // ---------- Регионы и курсор ----------

  function addRegion(id, x, y, w, h, intent = null, opts = {}) {
    regions.push({
      id,
      x,
      y,
      w,
      h,
      intent,
      intentAt: opts.intentAt || null,
      cursor: opts.cursor || (intent || opts.intentAt ? 'pointer' : 'default'),
      hover: opts.hover !== false,
    });
  }

  function hitRegion(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    for (let i = regions.length - 1; i >= 0; i--) {
      const r = regions[i];
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r;
    }
    return null;
  }

  function pointerMove(x, y) {
    const r = hitRegion(x, y);
    hoverId = r && r.hover !== false ? r.id : null;
    return r ? r.cursor : 'default';
  }

  function pointerDown(x, y) {
    const r = hitRegion(x, y);
    hoverId = r && r.hover !== false ? r.id : null;
    if (!r) return null;
    if (r.intentAt) return r.intentAt(x, y) || null;
    return r.intent || null;
  }

  function reset() {
    regions = [];
    hoverId = null;
    screenSince = null;
    lastScreen = null;
    confirmSince = null;
    lastConfirm = false;
    flashSince = 0;
    lastFlashKey = '';
  }

  // ---------- Общие элементы ----------

  const isHover = (id) => hoverId === id;
  const rowHover = (prefix) => typeof hoverId === 'string' && hoverId.startsWith(prefix);

  function pulseWave(now, speed = 0.005, phase = 0) {
    return 0.5 + 0.5 * Math.sin(now * speed + phase);
  }

  /** Титлбар подэкранов: 27px, золотая линия, «‹ НАЗАД», заголовок, деньги. */
  function drawTitlebar(ctx, { title, cash, back = true, now = 0 }) {
    // фон полосы
    const g = ctx.createLinearGradient(0, 0, 0, TITLE_H);
    g.addColorStop(0, '#1d121b');
    g.addColorStop(0.56, '#140d14');
    g.addColorStop(1, '#0e090f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, TITLE_H);
    // тёплая диагональная насечка
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, TITLE_H);
    ctx.clip();
    ctx.globalAlpha *= 0.055;
    ctx.strokeStyle = '#ffd9a0';
    ctx.lineWidth = 1;
    for (let i = -TITLE_H; i < W; i += 11) {
      ctx.beginPath();
      ctx.moveTo(i, TITLE_H);
      ctx.lineTo(i + TITLE_H, 0);
      ctx.stroke();
    }
    ctx.restore();
    // мягкое тёплое пятно за заголовком
    const rg = ctx.createRadialGradient(213, 14, 2, 213, 14, 120);
    rg.addColorStop(0, 'rgba(255, 150, 70, 0.13)');
    rg.addColorStop(1, 'rgba(255, 150, 70, 0)');
    ctx.fillStyle = rg;
    ctx.fillRect(80, 0, 266, TITLE_H);
    // верхний блик и золотая линия
    ctx.fillStyle = 'rgba(255, 232, 195, 0.07)';
    ctx.fillRect(0, 0, W, 1);
    ctx.save();
    ctx.shadowColor = 'rgba(255, 180, 60, 0.6)';
    ctx.shadowBlur = 5;
    ctx.fillStyle = C.gold;
    ctx.fillRect(0, TITLE_H - 1.1, W, 1.1);
    ctx.restore();
    ctx.fillStyle = 'rgba(255, 245, 215, 0.35)';
    ctx.fillRect(0, TITLE_H - 1.1, W, 0.45);

    if (back) {
      const hov = isHover('back');
      if (hov) {
        T.roundRectPath(ctx, 4, 3.5, 68, 20, 3);
        ctx.fillStyle = 'rgba(255, 193, 55, 0.14)';
        ctx.fill();
        T.roundRectPath(ctx, 4.5, 4, 67, 19, 2.6);
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = 'rgba(255, 193, 55, 0.55)';
        ctx.stroke();
      }
      T.drawChevron(ctx, 12.5, 13.6, 4.1, -1, hov ? C.goldHot : C.gold, 2.1);
      drawText(ctx, 'НАЗАД', 20, 17.4, {
        size: 10.6,
        family: 'display',
        italic: true,
        color: hov ? C.goldHot : C.gold,
        shadow: true,
        glow: hov ? 'rgba(255, 180, 60, 0.7)' : null,
        glowBlur: 6,
        spacing: 0.35,
      });
    }

    // заголовок: строка или сегменты
    const segs = Array.isArray(title) ? title : [{ text: title || '' }];
    const titleOpts = {
      size: 15.2,
      family: 'display',
      italic: true,
      color: C.white,
      spacing: 0.25,
      shadow: true,
      shadowColor: 'rgba(6, 3, 6, 0.9)',
      shadowX: 1,
      shadowY: 1.2,
    };
    const merged = segs.map((s) => ({ ...titleOpts, ...s }));
    let tw = 0;
    for (const s of merged) tw += T.measureText(ctx, s.text, s);
    // красные насечки-«кавычки» по бокам заголовка
    const x0 = 213 - tw / 2;
    ctx.save();
    ctx.fillStyle = C.red;
    ctx.globalAlpha *= 0.9;
    for (const [bx, dir] of [
      [x0 - 9, 1],
      [x0 + tw + 5, -1],
    ]) {
      ctx.beginPath();
      ctx.moveTo(bx, 9.5);
      ctx.lineTo(bx + 2.6 * dir, 9.5);
      ctx.lineTo(bx + 2.6 * dir - 2.1 * dir, 17.5);
      ctx.lineTo(bx - 2.1 * dir, 17.5);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    drawSegments(ctx, merged, 213, 18.5, { align: 'center' });

    // деньги
    drawText(ctx, formatCash(cash), 417, 18.2, {
      size: 12.6,
      family: 'display',
      italic: true,
      color: C.gold,
      align: 'right',
      shadow: true,
      shadowColor: 'rgba(6, 3, 6, 0.9)',
      shadowX: 1,
      shadowY: 1.1,
      maxWidth: 74,
      minSize: 8.5,
      glow: 'rgba(255, 170, 50, 0.35)',
      glowBlur: 6,
    });
  }

  /** Тост-сообщение из view.flash. y — верхняя граница плашки. */
  function drawFlash(ctx, view, now, y) {
    const flash = view.flash;
    if (!flash || !flash.text) return;
    const until = Number.isFinite(flash.until) ? flash.until : Infinity;
    if (now > until) return;
    const key = `${flash.tone || 'info'}|${flash.text}|${flash.until}`;
    if (key !== lastFlashKey) {
      lastFlashKey = key;
      flashSince = now;
    }
    let a = clamp((now - flashSince) / 130, 0, 1);
    if (Number.isFinite(until)) a *= clamp((until - now) / 220, 0, 1);
    if (a <= 0.01) return;

    const tone = flash.tone || 'info';
    const edge = tone === 'error' ? C.red : tone === 'success' ? C.lime : C.gold;
    const icon = tone === 'error' ? '!' : tone === 'success' ? '✓' : 'i';
    const o = {
      size: 9.6,
      family: 'display',
      italic: true,
      weight: 400,
      spacing: 0.3,
    };
    const tw = Math.min(300, T.measureText(ctx, flash.text, o));
    const w = Math.min(340, tw + 42);
    const h = 21;
    const x = 213 - w / 2;
    ctx.save();
    ctx.globalAlpha *= a;
    ctx.translate(0, (1 - a) * 4);
    // тень и плашка
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    T.roundRectPath(ctx, x, y, w, h, 4);
    ctx.fillStyle = 'rgba(13, 8, 12, 0.96)';
    ctx.fill();
    ctx.restore();
    T.roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 4);
    ctx.fillStyle = 'rgba(16, 9, 14, 0.97)';
    ctx.fill();
    ctx.save();
    T.roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 4);
    ctx.clip();
    ctx.fillStyle = edge;
    ctx.globalAlpha *= 0.9;
    ctx.fillRect(x, y, 3.2, h);
    const gl = ctx.createLinearGradient(x, y, x + w, y);
    gl.addColorStop(0, 'rgba(255, 210, 150, 0.12)');
    gl.addColorStop(0.35, 'rgba(255, 210, 150, 0)');
    ctx.fillStyle = gl;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
    T.roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 4);
    ctx.lineWidth = 1;
    ctx.strokeStyle = tone === 'error' ? 'rgba(255, 120, 80, 0.85)' : tone === 'success' ? 'rgba(181, 231, 121, 0.8)' : 'rgba(255, 193, 55, 0.8)';
    ctx.stroke();
    // иконка
    const ix = x + 16;
    const iy = y + h / 2;
    ctx.beginPath();
    ctx.arc(ix, iy, 6.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(8, 5, 8, 0.85)';
    ctx.fill();
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = edge;
    ctx.stroke();
    if (icon === '✓') {
      ctx.strokeStyle = edge;
      ctx.lineWidth = 1.7;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(ix - 2.7, iy + 0.2);
      ctx.lineTo(ix - 0.8, iy + 2.1);
      ctx.lineTo(ix + 3, iy - 2.2);
      ctx.stroke();
    } else {
      drawText(ctx, icon, ix, iy + 2.8, {
        size: icon === '!' ? 9 : 8.4,
        family: 'display',
        color: edge,
        align: 'center',
        shadow: false,
      });
    }
    drawText(ctx, flash.text, x + 29, y + 14.1, {
      ...o,
      color: C.white,
      align: 'left',
      shadow: true,
      maxWidth: w - 38,
      minSize: 7,
    });
    ctx.restore();
  }

  // ---------- HOME ----------

  function drawHome(ctx, view, now, open) {
    const profile = view.profile || {};
    T.drawBackdrop(ctx, images());
    T.drawEmbers(ctx, now, { x0: 160, y0: 24, x1: 426, y1: 212, count: 20, seed: 3.1, alpha: 0.95 });

    const selected = clamp(Math.round(Number(view.menuIndex) || 0), 0, MENU_ITEMS.length - 1);
    const pulse = pulseWave(now, 0.0052, -0.7);

    // Тёмный «док» под меню: перекрывает старую нарисованную колонку фонового арта.
    ctx.save();
    ctx.globalAlpha *= open;
    ctx.translate(0, (1 - open) * 6);
    T.drawPanel(ctx, 22, 91, 142, 122, {
      r: 4,
      accent: true,
      rivets: false,
      fillTop: 'rgba(25, 14, 20, 0.965)',
      fillBottom: 'rgba(10, 6, 11, 0.975)',
      border: 'rgba(255, 170, 80, 0.28)',
    });
    // лёгкая «опасная» кромка сверху дока
    T.drawHazard(ctx, 30, 93.2, 126, 2.2, { alpha: 0.4, step: 4.2 });
    // заклёпки дока
    for (const [bx, by] of [
      [27.2, 96.4],
      [158.8, 96.4],
      [27.2, 208.6],
      [158.8, 208.6],
    ]) {
      ctx.beginPath();
      ctx.arc(bx, by, 1.35, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 208, 140, 0.55)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(40, 20, 14, 0.85)';
      ctx.lineWidth = 0.55;
      ctx.stroke();
    }
    for (let i = 0; i < MENU_ITEMS.length; i++) {
      const id = `home:${i}`;
      const active = i === selected;
      const hover = isHover(id);
      const x = 25;
      const y = 94 + i * 19.2;
      const w = 136;
      const h = 20;
      T.drawPlate(ctx, images(), x, y, w, h, { active, hover, pulse: active ? pulse : 0 });
      T.plateLabel(ctx, MENU_ITEMS[i].label, x, y, w, h, {
        active,
        hover: hover && !active,
        size: 11.4,
      });
      addRegion(id, x - 1, y - 1, w + 2, h + 1.4, { type: 'home:activate', index: i });
    }
    ctx.restore();

    // Нижняя строка статуса.
    ctx.save();
    ctx.globalAlpha *= open;
    ctx.translate(0, (1 - open) * 12);
    const barY = 211;
    ctx.fillStyle = 'rgba(8, 4, 8, 0.55)';
    ctx.fillRect(0, barY - 1.6, W, 2.2);
    const bg = ctx.createLinearGradient(0, barY, 0, H);
    bg.addColorStop(0, 'rgba(27, 15, 23, 0.98)');
    bg.addColorStop(0.55, 'rgba(17, 10, 16, 0.98)');
    bg.addColorStop(1, 'rgba(9, 5, 10, 0.99)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, barY, W, H - barY);
    // верхняя золотая кромка
    ctx.save();
    ctx.shadowColor = 'rgba(255, 180, 60, 0.65)';
    ctx.shadowBlur = 5;
    ctx.fillStyle = C.gold;
    ctx.fillRect(0, barY, W, 1.1);
    ctx.restore();
    // диагональная насечка и опасная полоска слева
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, barY + 1, W, H - barY - 1);
    ctx.clip();
    ctx.globalAlpha *= 0.05;
    ctx.strokeStyle = '#ffd9a0';
    ctx.lineWidth = 1;
    for (let i = -H; i < W; i += 10) {
      ctx.beginPath();
      ctx.moveTo(i, H);
      ctx.lineTo(i + H, barY);
      ctx.stroke();
    }
    ctx.restore();
    T.drawHazard(ctx, 0, barY + 2.2, 3.4, H - barY - 2.2, { alpha: 0.72, step: 4.4 });

    const car = CARS[clamp(Math.round(Number(profile.selectedCar) || 0), 0, CARS.length - 1)];
    const weapon = WEAPONS[clamp(Math.round(Number(profile.selectedWeapon) || 0), 0, WEAPONS.length - 1)];
    const cols = [
      { x: 12, label: 'МАШИНА', value: car ? car.name : '—', color: C.gold, size: 12.2, maxW: 76 },
      { x: 98, label: 'ОРУЖИЕ', value: weapon ? weapon.name : '—', color: C.cream, size: 11.2, maxW: 86 },
      { x: 190, label: 'БАЛАНС', value: formatCash(profile.cash), color: C.gold, size: 12.2, maxW: 62 },
      { x: 258, label: 'ОЧКИ', value: formatNumber(profile.points), color: C.white, size: 12.2, maxW: 82 },
    ];
    for (const col of cols) {
      drawText(ctx, col.label, col.x, barY + 10.8, {
        size: 6.2,
        family: 'ui',
        weight: 600,
        color: '#c59a72',
        spacing: 0.9,
        shadow: false,
      });
      drawText(ctx, col.value, col.x, barY + 23.8, {
        size: col.size,
        family: 'display',
        italic: true,
        color: col.color,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.8)',
        shadowX: 0.8,
        shadowY: 1,
        maxWidth: col.maxW,
        minSize: 7.6,
        spacing: 0.2,
      });
    }
    for (const sx of [88, 180, 251]) {
      ctx.fillStyle = 'rgba(255, 205, 145, 0.16)';
      ctx.fillRect(sx, barY + 6.5, 1, 18);
    }
    // Кнопка «СТАРТ» — дублирует выбранный пункт «БЫСТРАЯ ИГРА».
    const startHover = isHover('home:start');
    T.drawButton(ctx, images(), 344, barY + 4.5, 74, 22, 'СТАРТ', {
      kind: 'gold',
      hover: startHover,
      pulse,
      size: 10.4,
    });
    addRegion('home:start', 342, barY + 2.5, 78, 26, { type: 'home:activate', index: 0 });
    ctx.restore();
  }

  // ---------- GARAGE ----------

  function drawGarage(ctx, view, now, open) {
    const profile = view.profile || {};
    const cars = CARS;
    const idx = clamp(Math.round(Number(view.garageIndex) || 0), 0, cars.length - 1);
    const car = cars[idx];
    const pulse = pulseWave(now, 0.0046, -0.6);

    // Клик по 3D-сцене (не по кнопкам) — сигнал для вращения/осмотра.
    addRegion('garage:drag', 0, TITLE_H, W, 168 - TITLE_H, { type: 'garage:drag' }, { cursor: 'grab', hover: false });

    drawTitlebar(ctx, {
      title: [
        { text: 'ГАРАЖ', color: C.white },
        { text: `   ${PAD2(idx + 1)} / ${PAD2(cars.length)}`, color: C.goldHot, size: 14.4 },
      ],
      cash: profile.cash,
      back: true,
      now,
    });
    addRegion('back', 0, 0, 72, TITLE_H, { type: 'back' });

    // Стрелки по бокам.
    ctx.save();
    ctx.globalAlpha *= open;
    const drift = Math.sin(now * 0.0036) * 1.3;
    const axL = 6 - drift;
    const axR = 388 + drift;
    const ay = 86;
    const aw = 32;
    const ah = 50;
    const hoverPrev = isHover('garage:prev');
    const hoverNext = isHover('garage:next');
    T.drawChevronButton(ctx, axL, ay, aw, ah, -1, { hover: hoverPrev, pulse, size: 9.4, glow: true, r: 5 });
    T.drawChevronButton(ctx, axR, ay, aw, ah, 1, { hover: hoverNext, pulse, size: 9.4, glow: true, r: 5 });
    // маленькие подписи под стрелками
    drawText(ctx, '←', axL + aw / 2, ay + ah + 11, {
      size: 7.2,
      family: 'ui',
      weight: 600,
      color: 'rgba(255, 222, 180, 0.72)',
      align: 'center',
      shadow: true,
      shadowColor: 'rgba(0,0,0,.8)',
      shadowX: 0.6,
      shadowY: 0.9,
    });
    drawText(ctx, '→', axR + aw / 2, ay + ah + 11, {
      size: 7.2,
      family: 'ui',
      weight: 600,
      color: 'rgba(255, 222, 180, 0.72)',
      align: 'center',
      shadow: true,
      shadowColor: 'rgba(0,0,0,.8)',
      shadowX: 0.6,
      shadowY: 0.9,
    });
    addRegion('garage:prev', 2, 81, 40, 68, { type: 'garage:prev' });
    addRegion('garage:next', 384, 81, 40, 68, { type: 'garage:next' });
    ctx.restore();

    // Нижняя панель: имя, описание, шкалы, «ВЫБРАТЬ», подсказка.
    ctx.save();
    ctx.globalAlpha *= open;
    ctx.translate(0, (1 - open) * 10);

    const panelY = 168;
    // мягкая тень над панелью, чтобы она отделялась от 3D-сцены
    const sh = ctx.createLinearGradient(0, panelY - 14, 0, panelY);
    sh.addColorStop(0, 'rgba(6, 3, 7, 0)');
    sh.addColorStop(1, 'rgba(6, 3, 7, 0.72)');
    ctx.fillStyle = sh;
    ctx.fillRect(0, panelY - 14, W, 14);
    const pg = ctx.createLinearGradient(0, panelY, 0, H);
    pg.addColorStop(0, 'rgba(24, 13, 20, 0.965)');
    pg.addColorStop(0.5, 'rgba(15, 9, 14, 0.975)');
    pg.addColorStop(1, 'rgba(8, 5, 9, 0.99)');
    ctx.fillStyle = pg;
    ctx.fillRect(0, panelY, W, H - panelY);
    // насечка и золотая кромка
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, panelY + 1, W, H - panelY - 1);
    ctx.clip();
    ctx.globalAlpha *= 0.05;
    ctx.strokeStyle = '#ffd9a0';
    ctx.lineWidth = 1;
    for (let i = -H; i < W; i += 11) {
      ctx.beginPath();
      ctx.moveTo(i, H);
      ctx.lineTo(i + H, panelY);
      ctx.stroke();
    }
    ctx.restore();
    ctx.save();
    ctx.shadowColor = 'rgba(255, 180, 60, 0.6)';
    ctx.shadowBlur = 5;
    ctx.fillStyle = C.gold;
    ctx.fillRect(0, panelY, W, 1.15);
    ctx.restore();
    T.drawHazard(ctx, 0, panelY + 1.2, 3.4, H - panelY - 1.2, { alpha: 0.7, step: 4.4 });

    // Левая колонка: имя, русское название, описание.
    drawText(ctx, car.name, 12, 188, {
      size: 18.4,
      family: 'display',
      italic: true,
      color: C.gold,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.85)',
      shadowX: 1,
      shadowY: 1.2,
      maxWidth: 144,
      minSize: 12,
      glow: 'rgba(255, 160, 50, 0.3)',
      glowBlur: 7,
      spacing: 0.2,
    });
    drawText(ctx, car.ru, 13, 201, {
      size: 8.6,
      family: 'display',
      italic: true,
      color: '#ffe9c8',
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.82)',
      shadowX: 0.7,
      shadowY: 0.9,
      maxWidth: 142,
      spacing: 1.05,
    });
    drawParagraph(ctx, car.desc, 12, 207.5, 146, {
      size: 7.5,
      minSize: 6.3,
      lineHeight: 9.5,
      maxLines: 2,
      family: 'body',
      color: '#edcfae',
      weight: 400,
      shadow: true,
      shadowColor: 'rgba(6, 3, 6, 0.85)',
      shadowX: 0.6,
      shadowY: 0.8,
    });

    // Разделители.
    for (const sx of [162, 294]) {
      const dg = ctx.createLinearGradient(0, 175, 0, 234);
      dg.addColorStop(0, 'rgba(255, 200, 140, 0)');
      dg.addColorStop(0.2, 'rgba(255, 200, 140, 0.22)');
      dg.addColorStop(0.8, 'rgba(255, 200, 140, 0.22)');
      dg.addColorStop(1, 'rgba(255, 200, 140, 0)');
      ctx.fillStyle = dg;
      ctx.fillRect(sx, 175, 1, 59);
    }

    // Шкалы.
    const stats = [
      { label: 'СКОРОСТЬ', value: car.top / 46 },
      { label: 'РАЗГОН', value: car.acc / 18 },
      { label: 'БРОНЯ', value: car.armor / 175 },
    ];
    for (let i = 0; i < stats.length; i++) {
      const base = 188 + i * 13;
      drawText(ctx, stats[i].label, 170, base, {
        size: 8.3,
        family: 'display',
        italic: true,
        color: '#ffe5c2',
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.82)',
        shadowX: 0.65,
        shadowY: 0.9,
        spacing: 0.3,
        maxWidth: 44,
        minSize: 6.6,
      });
      T.drawBar(ctx, 218, base - 5.5, 72, 6.6, stats[i].value, { ticks: 4, glow: true });
    }

    // Кнопка «ВЫБРАТЬ».
    const chooseHover = isHover('garage:choose');
    T.drawButton(ctx, images(), 302, 180, 108, 28, 'ВЫБРАТЬ', {
      kind: 'gold',
      hover: chooseHover,
      pulse,
      size: 11.4,
    });
    addRegion('garage:choose', 298, 177, 116, 34, { type: 'garage:choose' });
    drawText(ctx, '← → ВЫБОР  •  A / D ОБЗОР', 356, 227, {
      size: 7.2,
      family: 'ui',
      weight: 600,
      color: '#d9b28c',
      align: 'center',
      spacing: 0.45,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.82)',
      shadowX: 0.55,
      shadowY: 0.8,
      maxWidth: 118,
      minSize: 6.2,
    });
    ctx.restore();
  }

  // ---------- SHOP ----------

  function drawShop(ctx, view, now, open) {
    const profile = view.profile || {};
    const idx = clamp(Math.round(Number(view.shopIndex) || 0), 0, WEAPONS.length - 1);
    const weapon = WEAPONS[idx];
    const owned = Array.isArray(profile.ownedWeapons) && profile.ownedWeapons.includes(idx);
    const installed = Number(profile.selectedWeapon) === idx;
    const pulse = pulseWave(now, 0.005, -0.8);

    T.drawBackdrop(ctx, images());
    T.drawDim(ctx, { top: 0.56, bottom: 0.74 });
    // Левая колонка темнее: фоновые плашки не должны просвечивать сквозь арсенал.
    const shade = ctx.createLinearGradient(0, 0, 204, 0);
    shade.addColorStop(0, 'rgba(8, 4, 8, 0.96)');
    shade.addColorStop(0.7, 'rgba(8, 4, 8, 0.9)');
    shade.addColorStop(1, 'rgba(8, 4, 8, 0)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 28, 204, 212);
    T.drawEmbers(ctx, now, { x0: 60, y0: 28, x1: 426, y1: 236, count: 14, seed: 7.4, alpha: 0.5 });

    drawTitlebar(ctx, { title: 'ОРУЖЕЙНАЯ', cash: profile.cash, back: true, now });
    addRegion('back', 0, 0, 72, TITLE_H, { type: 'back' });

    ctx.save();
    ctx.globalAlpha *= open;
    ctx.translate(0, (1 - open) * 6);

    // Левая колонка: арсенал.
    drawText(ctx, 'АРСЕНАЛ', 14, 45, {
      size: 11.6,
      family: 'display',
      italic: true,
      color: C.goldHot,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.82)',
      shadowX: 0.8,
      shadowY: 1,
      glow: 'rgba(255, 160, 50, 0.3)',
      glowBlur: 6,
      spacing: 0.4,
    });
    const ul = ctx.createLinearGradient(14, 0, 86, 0);
    ul.addColorStop(0, 'rgba(255, 193, 55, 0.85)');
    ul.addColorStop(0.7, 'rgba(255, 193, 55, 0.32)');
    ul.addColorStop(1, 'rgba(255, 193, 55, 0)');
    ctx.fillStyle = ul;
    ctx.fillRect(14, 48.6, 72, 1.2);
    drawText(ctx, `0${WEAPONS.length} СТВОЛА`, 175, 45, {
      size: 6.8,
      family: 'ui',
      weight: 600,
      color: C.muted,
      align: 'right',
      spacing: 0.7,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.75)',
      shadowX: 0.5,
      shadowY: 0.8,
    });

    for (let i = 0; i < WEAPONS.length; i++) {
      const id = `shop:${i}`;
      const active = i === idx;
      const hover = isHover(id);
      const x = 11;
      const y = 56 + i * 32;
      const w = 164;
      const h = 28;
      T.drawPlate(ctx, images(), x, y, w, h, { active, hover, pulse: active ? pulse : 0 });
      T.plateLabel(ctx, WEAPONS[i].name, x, y, w, h, {
        active,
        hover: hover && !active,
        size: 11.4,
      });
      // мини-номер ствола слева от названия
      drawText(ctx, PAD2(i + 1), x + 24, y + 15.4, {
        size: 6.4,
        family: 'ui',
        weight: 700,
        color: active ? 'rgba(56, 24, 10, 0.78)' : 'rgba(255, 220, 180, 0.55)',
        shadow: !active,
        shadowColor: 'rgba(0, 0, 0, 0.7)',
        shadowX: 0.5,
        shadowY: 0.8,
        spacing: 0.3,
      });
      addRegion(id, x, y, w, h + 2.5, { type: 'shop:select', index: i });
    }
    // Подпись под списком.
    drawText(ctx, 'ВЫБОР СТВОЛА — КЛИК ИЛИ ← →', 14, 194, {
      size: 6.6,
      family: 'ui',
      weight: 600,
      color: 'rgba(210, 170, 132, 0.82)',
      spacing: 0.55,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.75)',
      shadowX: 0.5,
      shadowY: 0.8,
    });
    // декоративная насечка под подписью
    T.drawHazard(ctx, 14, 199, 162, 1.8, { alpha: 0.32, step: 4.2 });

    // Правая панель: оружие.
    T.drawPanel(ctx, 181, 36, 233, 161, { r: 4, accent: true, rivets: true });

    T.drawWeaponBadge(ctx, normalizeWeaponIconKey(weapon.key), 193, 45, 62, 50, now);

    drawText(ctx, weapon.name, 264, 62, {
      size: 16.5,
      family: 'display',
      italic: true,
      color: C.gold,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.86)',
      shadowX: 1,
      shadowY: 1.2,
      maxWidth: 140,
      minSize: 11,
      glow: 'rgba(255, 160, 50, 0.32)',
      glowBlur: 7,
      spacing: 0.2,
    });
    drawText(ctx, weapon.short, 264, 77, {
      size: 9.2,
      family: 'body',
      color: '#f2d6b4',
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.82)',
      shadowX: 0.6,
      shadowY: 0.9,
      maxWidth: 138,
      minSize: 7.2,
    });

    // Строка статуса/цены.
    if (installed) {
      drawText(ctx, 'УСТАНОВЛЕНО', 264, 90.5, {
        size: 8.6,
        family: 'ui',
        weight: 700,
        color: C.lime,
        spacing: 0.8,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.82)',
        shadowX: 0.6,
        shadowY: 0.9,
      });
    } else if (owned) {
      drawSegments(
        ctx,
        [
          { text: 'КУПЛЕНО', family: 'ui', weight: 700, size: 8.6, color: '#ffe0a8', spacing: 0.8 },
          { text: '  •  ГОТОВО К УСТАНОВКЕ', family: 'ui', weight: 600, size: 6.6, color: C.muted, spacing: 0.55 },
        ],
        264,
        90.5,
        { align: 'left' }
      );
    } else {
      drawSegments(
        ctx,
        [
          { text: 'ЦЕНА  ', family: 'ui', weight: 600, size: 7, color: C.muted, spacing: 0.8 },
          { text: formatCash(weapon.price), family: 'display', italic: true, size: 10.6, color: C.goldHot, spacing: 0.2 },
        ],
        264,
        90.8,
        { align: 'left' }
      );
    }

    // Описание.
    drawParagraph(ctx, weapon.desc, 193, 101, 212, {
      size: 8.4,
      minSize: 7,
      lineHeight: 10.4,
      maxLines: 2,
      family: 'body',
      color: '#f1d4b2',
      weight: 400,
      shadow: true,
      shadowColor: 'rgba(6, 3, 6, 0.82)',
      shadowX: 0.55,
      shadowY: 0.8,
    });

    // Разделитель.
    const sep = ctx.createLinearGradient(193, 0, 403, 0);
    sep.addColorStop(0, 'rgba(255, 193, 55, 0)');
    sep.addColorStop(0.18, 'rgba(255, 193, 55, 0.42)');
    sep.addColorStop(0.82, 'rgba(255, 193, 55, 0.42)');
    sep.addColorStop(1, 'rgba(255, 193, 55, 0)');
    ctx.fillStyle = sep;
    ctx.fillRect(193, 127, 210, 1);

    // Характеристики.
    const statRows = [
      { label: 'УРОН', bar: weapon.stats.damage / 5, value: weapon.pellets > 1 ? `${weapon.damage} × ${weapon.pellets}` : String(weapon.damage) },
      { label: 'ПЕРЕЗАРЯДКА', bar: weapon.stats.rate / 5, value: `${weapon.cooldown.toFixed(2)} С` },
      { label: 'ДАЛЬНОСТЬ', bar: weapon.stats.range / 5, value: `${weapon.stats.range} / 5` },
    ];
    for (let i = 0; i < statRows.length; i++) {
      const base = 139.5 + i * 12;
      const row = statRows[i];
      drawText(ctx, row.label, 193, base, {
        size: 7.8,
        family: 'display',
        italic: true,
        color: '#ffe5c2',
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.82)',
        shadowX: 0.6,
        shadowY: 0.9,
        spacing: 0.35,
        maxWidth: 72,
        minSize: 6.4,
      });
      T.drawBar(ctx, 270, base - 5.1, 80, 6.2, row.bar, { segments: 5 });
      drawText(ctx, row.value, 403, base + 0.4, {
        size: 9.2,
        family: 'ui',
        weight: 700,
        color: C.cream,
        align: 'right',
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.82)',
        shadowX: 0.6,
        shadowY: 0.9,
        spacing: 0.25,
      });
    }

    // Кнопка действия.
    const actionHover = isHover('shop:action');
    let actionLabel;
    if (installed) actionLabel = 'УСТАНОВЛЕНО';
    else if (owned) actionLabel = 'УСТАНОВИТЬ';
    else actionLabel = `КУПИТЬ   ${formatCash(weapon.price)}`;
    T.drawButton(ctx, images(), 193, 170, 210, 25, actionLabel, {
      kind: 'gold',
      hover: actionHover,
      pulse,
      size: 11,
    });
    addRegion('shop:action', 189, 167, 218, 31, { type: 'shop:action' });

    ctx.restore();

    // Подсказка внизу.
    drawText(ctx, '← →  ОСМОТР     ENTER / КЛИК — КУПИТЬ / УСТАНОВИТЬ', 213, 230, {
      size: 7.6,
      family: 'ui',
      weight: 600,
      color: '#d9b28c',
      align: 'center',
      spacing: 0.55,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.85)',
      shadowX: 0.6,
      shadowY: 0.9,
      maxWidth: 380,
      minSize: 6.4,
    });

    drawFlash(ctx, view, now, 200);
  }

  // ---------- RECORDS ----------

  function drawRecords(ctx, view, now, open) {
    const profile = view.profile || {};
    const allRecords = Array.isArray(profile.records) ? profile.records : [];
    const records = allRecords.slice(0, RULES.maxRecords);
    const pulse = pulseWave(now, 0.005, -0.7);

    T.drawBackdrop(ctx, images());
    T.drawDim(ctx, { top: 0.6, bottom: 0.78 });
    T.drawEmbers(ctx, now, { x0: 60, y0: 30, x1: 426, y1: 236, count: 14, seed: 9.2, alpha: 0.45 });

    drawTitlebar(ctx, { title: 'ЛУЧШИЕ ЗАЕЗДЫ', cash: profile.cash, back: true, now });
    addRegion('back', 0, 0, 72, TITLE_H, { type: 'back' });

    ctx.save();
    ctx.globalAlpha *= open;
    ctx.translate(0, (1 - open) * 6);

    T.drawPanel(ctx, 14, 34, 398, 164, { r: 4, accent: true, rivets: true });

    // Шапка таблицы.
    const cols = [
      { key: 'num', x: 28, title: '№', align: 'left' },
      { key: 'car', x: 56, title: 'МАШИНА', align: 'left' },
      { key: 'place', x: 172, title: 'МЕСТО', align: 'left' },
      { key: 'time', x: 214, title: 'ВРЕМЯ', align: 'left' },
      { key: 'kills', x: 284, title: 'ФРАГИ', align: 'left' },
      { key: 'score', x: 398, title: 'ОЧКИ', align: 'right' },
    ];
    for (const col of cols) {
      drawText(ctx, col.title, col.x, 49, {
        size: 7.2,
        family: 'ui',
        weight: 700,
        color: C.gold,
        align: col.align,
        spacing: 0.85,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.8)',
        shadowX: 0.5,
        shadowY: 0.8,
      });
    }
    const hg = ctx.createLinearGradient(24, 0, 402, 0);
    hg.addColorStop(0, 'rgba(255, 193, 55, 0)');
    hg.addColorStop(0.12, 'rgba(255, 193, 55, 0.55)');
    hg.addColorStop(0.88, 'rgba(255, 193, 55, 0.55)');
    hg.addColorStop(1, 'rgba(255, 193, 55, 0)');
    ctx.fillStyle = hg;
    ctx.fillRect(24, 55, 378, 1);

    if (records.length === 0) {
      // Пустое состояние: логотип + призыв.
      T.drawLogo(ctx, images(), 176, 60, 74, 74, now, { glow: true });
      drawText(ctx, 'ФИНИШИРУЙ В ПЕРВОЙ ГОНКЕ', 213, 151, {
        size: 13,
        family: 'display',
        italic: true,
        color: C.goldHot,
        align: 'center',
        spacing: 0.35,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.85)',
        shadowX: 0.9,
        shadowY: 1.1,
        glow: 'rgba(255, 150, 50, 0.35)',
        glowBlur: 7,
        maxWidth: 340,
      });
      drawText(ctx, 'ЛУЧШИЕ 8 ЗАЕЗДОВ ПОЯВЯТСЯ ЗДЕСЬ', 213, 166, {
        size: 7.4,
        family: 'ui',
        weight: 600,
        color: '#d7ad84',
        align: 'center',
        spacing: 1.1,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.8)',
        shadowX: 0.5,
        shadowY: 0.8,
      });
    } else {
      const baseY = 68;
      const pitch = 16.2;
      for (let i = 0; i < records.length; i++) {
        const rec = records[i] || {};
        const baseline = baseY + i * pitch;
        const car = CARS.find((c) => c.key === rec.carKey);
        const carName = String(rec.carName || (car && car.name) || '—').toUpperCase();
        const place = clamp(Math.round(Number(rec.place) || 4), 1, 4);
        const kills = Math.max(0, Math.round(Number(rec.kills) || 0));
        const score = Math.max(0, Math.round(Number(rec.score) || 0));
        const top = i === 0;

        // подсветка строк
        if (top) {
          T.roundRectPath(ctx, 22, baseline - 11.4, 382, 16, 3);
          const rowG = ctx.createLinearGradient(22, 0, 404, 0);
          rowG.addColorStop(0, 'rgba(255, 193, 55, 0.17)');
          rowG.addColorStop(0.55, 'rgba(255, 193, 55, 0.07)');
          rowG.addColorStop(1, 'rgba(255, 193, 55, 0.015)');
          ctx.fillStyle = rowG;
          ctx.fill();
          ctx.fillStyle = C.gold;
          ctx.fillRect(23, baseline - 9.6, 2, 12.4);
        } else if (i % 2 === 0) {
          ctx.fillStyle = 'rgba(255, 240, 215, 0.028)';
          ctx.fillRect(24, baseline - 11.2, 378, 15.6);
        }

        const placeColors = [C.goldHot, '#f3ddc0', '#e3a35f', '#b98f6a'];
        const placeColor = placeColors[place - 1] || C.cream;

        drawText(ctx, String(i + 1), 28, baseline, {
          size: 9.6,
          family: 'ui',
          weight: 700,
          color: top ? C.goldHot : C.muted,
          shadow: true,
          shadowColor: 'rgba(0, 0, 0, 0.82)',
          shadowX: 0.6,
          shadowY: 0.9,
        });
        drawText(ctx, carName, 56, baseline, {
          size: 10.4,
          family: 'display',
          italic: true,
          color: top ? C.goldHot : C.white,
          shadow: true,
          shadowColor: 'rgba(0, 0, 0, 0.85)',
          shadowX: 0.75,
          shadowY: 1,
          maxWidth: 104,
          minSize: 8,
          spacing: 0.2,
        });
        drawText(ctx, String(place), 172, baseline, {
          size: 10,
          family: 'display',
          italic: true,
          color: placeColor,
          shadow: true,
          shadowColor: 'rgba(0, 0, 0, 0.82)',
          shadowX: 0.65,
          shadowY: 0.9,
        });
        drawText(ctx, formatTime(rec.time), 214, baseline, {
          size: 9.7,
          family: 'ui',
          weight: 600,
          color: top ? C.cream : '#f2d8b8',
          shadow: true,
          shadowColor: 'rgba(0, 0, 0, 0.82)',
          shadowX: 0.6,
          shadowY: 0.9,
          spacing: 0.35,
        });
        drawText(ctx, String(kills), 284, baseline, {
          size: 9.7,
          family: 'ui',
          weight: 700,
          color: '#f2d8b8',
          shadow: true,
          shadowColor: 'rgba(0, 0, 0, 0.82)',
          shadowX: 0.6,
          shadowY: 0.9,
        });
        drawText(ctx, formatNumber(score), 398, baseline, {
          size: 10,
          family: 'ui',
          weight: 700,
          color: top ? C.goldHot : C.cream,
          align: 'right',
          shadow: true,
          shadowColor: 'rgba(0, 0, 0, 0.82)',
          shadowX: 0.65,
          shadowY: 0.9,
          spacing: 0.35,
        });
        if (i < records.length - 1) {
          ctx.fillStyle = 'rgba(255, 220, 170, 0.075)';
          ctx.fillRect(24, baseline + 4.6, 378, 0.8);
        }
      }
      // Свободные слоты топ-8: тонкие линии и прочерк, чтобы таблица выглядела цельной.
      for (let i = records.length; i < RULES.maxRecords; i++) {
        const baseline = baseY + i * pitch;
        drawText(ctx, '—', 56, baseline, {
          size: 9,
          family: 'ui',
          weight: 600,
          color: 'rgba(185, 143, 106, 0.4)',
          shadow: false,
        });
        ctx.fillStyle = 'rgba(255, 220, 170, 0.05)';
        ctx.fillRect(24, baseline + 4.6, 378, 0.8);
      }
    }
    ctx.restore();

    // Нижняя строка: счётчик, кнопка «НАЗАД», подсказка.
    const backHover = isHover('back');
    drawText(ctx, `ЛУЧШИХ ЗАЕЗДОВ: ${records.length} / ${RULES.maxRecords}`, 16, 222, {
      size: 7.1,
      family: 'ui',
      weight: 600,
      color: '#d0a67e',
      spacing: 0.65,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.82)',
      shadowX: 0.5,
      shadowY: 0.8,
    });
    T.drawButton(ctx, images(), 150, 206, 126, 24, 'НАЗАД', {
      kind: 'gold',
      hover: backHover,
      pulse: pulseWave(now, 0.005, -0.5),
      size: 10.8,
    });
    addRegion('back', 146, 203, 134, 30, { type: 'back' });
    drawText(ctx, 'ESC — НАЗАД', 410, 222, {
      size: 7.1,
      family: 'ui',
      weight: 600,
      color: '#d0a67e',
      align: 'right',
      spacing: 0.65,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.82)',
      shadowX: 0.5,
      shadowY: 0.8,
    });

    drawFlash(ctx, view, now, 178);
  }

  // ---------- SETTINGS ----------

  function drawSettings(ctx, view, now, open) {
    const profile = view.profile || {};
    const selected = clamp(Math.round(Number(view.settingsIndex) || 0), 0, SETTINGS_ROWS.length - 1);
    const music = clamp(Number.isFinite(Number(profile.musicVolume)) ? Number(profile.musicVolume) : 0.68, 0, 1);
    const sfx = clamp(Number.isFinite(Number(profile.sfxVolume)) ? Number(profile.sfxVolume) : 0.82, 0, 1);
    const records = Array.isArray(profile.records) ? profile.records : [];

    T.drawBackdrop(ctx, images());
    T.drawDim(ctx, { top: 0.6, bottom: 0.78 });
    T.drawEmbers(ctx, now, { x0: 40, y0: 28, x1: 426, y1: 236, count: 14, seed: 11.7, alpha: 0.45 });

    drawTitlebar(ctx, { title: 'НАСТРОЙКИ', cash: profile.cash, back: true, now });
    addRegion('back', 0, 0, 72, TITLE_H, { type: 'back' });

    ctx.save();
    ctx.globalAlpha *= open;
    ctx.translate(0, (1 - open) * 6);

    // Бренд-карточка слева: логотип и сводка профиля.
    T.drawPanel(ctx, 14, 36, 122, 162, {
      r: 4,
      accent: false,
      rivets: true,
      fillTop: 'rgba(23, 13, 19, 0.9)',
      fillBottom: 'rgba(10, 6, 11, 0.94)',
      border: 'rgba(255, 170, 80, 0.26)',
    });
    T.drawLogo(ctx, images(), 23, 42, 104, 104, now, { glow: true });
    const cap = (text, y) =>
      drawText(ctx, text, 75, y, {
        size: 7.1,
        family: 'ui',
        weight: 600,
        color: '#cfa67f',
        align: 'center',
        spacing: 0.85,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.85)',
        shadowX: 0.5,
        shadowY: 0.8,
        maxWidth: 110,
        minSize: 5.8,
      });
    const capLine = ctx.createLinearGradient(40, 0, 110, 0);
    capLine.addColorStop(0, 'rgba(255, 193, 55, 0)');
    capLine.addColorStop(0.5, 'rgba(255, 193, 55, 0.5)');
    capLine.addColorStop(1, 'rgba(255, 193, 55, 0)');
    ctx.fillStyle = capLine;
    ctx.fillRect(40, 155, 70, 1);
    cap('ПРОМЗОНА  •  3 КРУГА', 166);
    cap(`ОЧКОВ: ${formatNumber(profile.points)}`, 177);
    cap(`ЗАЕЗДОВ В ТОП-8: ${records.length} / ${RULES.maxRecords}`, 188);

    // Панель строк настроек.
    T.drawPanel(ctx, 138, 36, 278, 162, { r: 4, accent: true, rivets: true });

    const rowX = 146;
    const rowW = 262;
    const rowH = 27;
    const rowBase = 43;
    const rowStep = 30;
    const hasConfirm = !!view.resetConfirm;

    for (let i = 0; i < SETTINGS_ROWS.length; i++) {
      const row = SETTINGS_ROWS[i];
      const rowY = rowBase + i * rowStep;
      const cy = rowY + rowH / 2;
      const prefix = `settings:${i}:`;
      const isSel = selected === i;
      const isHov = rowHover(prefix);
      const labelColor = isSel ? C.goldHot : isHov ? '#fff1d6' : C.cream;

      // подсветка строки
      if (isSel || isHov) {
        T.roundRectPath(ctx, rowX, rowY, rowW, rowH, 3);
        const rg = ctx.createLinearGradient(rowX, 0, rowX + rowW, 0);
        rg.addColorStop(0, `rgba(255, 193, 55, ${isSel ? 0.15 : 0.075})`);
        rg.addColorStop(0.6, `rgba(255, 193, 55, ${isSel ? 0.045 : 0.02})`);
        rg.addColorStop(1, 'rgba(255, 193, 55, 0)');
        ctx.fillStyle = rg;
        ctx.fill();
        if (isSel) {
          ctx.fillStyle = C.gold;
          ctx.fillRect(rowX + 1.2, rowY + 5, 2, rowH - 10);
        }
      }

      drawText(ctx, row.label, 158, cy + 3.2, {
        size: 9.4,
        family: 'display',
        italic: true,
        color: labelColor,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.84)',
        shadowX: 0.75,
        shadowY: 1,
        spacing: 0.25,
        maxWidth: 130,
        minSize: 7.4,
      });

      if (i === 0 || i === 1) {
        const value = i === 0 ? music : sfx;
        const pct = Math.round(value * 100);
        const trackX = 303;
        const trackW = 52;
        const trackY = cy - 3.2;
        const knobX = trackX + trackW * clamp(value, 0, 1);
        // регион-подсветка строки (под контролами)
        addRegion(`${prefix}row`, rowX, rowY, rowW, rowH, null, { cursor: 'default' });
        // стрелки
        T.drawChevronButton(ctx, 282, cy - 9, 16, 18, -1, {
          hover: isHover(`${prefix}dec`),
          r: 3.2,
          size: 4.4,
        });
        T.drawChevronButton(ctx, 360, cy - 9, 16, 18, 1, {
          hover: isHover(`${prefix}inc`),
          r: 3.2,
          size: 4.4,
        });
        addRegion(`${prefix}dec`, 280, cy - 10.5, 18, 21, { type: 'settings:step', row: i, delta: -1 });
        addRegion(`${prefix}inc`, 358, cy - 10.5, 18, 21, { type: 'settings:step', row: i, delta: 1 });
        // шкала
        T.drawBar(ctx, trackX, trackY, trackW, 6.4, value, { ticks: 4, glow: true });
        // ползунок
        ctx.save();
        ctx.beginPath();
        ctx.arc(knobX, cy, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(8, 5, 8, 0.76)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(knobX, cy, 3.5, 0, Math.PI * 2);
        const kg = ctx.createLinearGradient(0, cy - 3.5, 0, cy + 3.5);
        kg.addColorStop(0, '#fff8e6');
        kg.addColorStop(0.5, '#ffd876');
        kg.addColorStop(1, '#c9842b');
        ctx.fillStyle = kg;
        ctx.fill();
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = 'rgba(46, 20, 10, 0.9)';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(knobX - 1, cy - 1.2, 1.1, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 245, 0.7)';
        ctx.fill();
        ctx.restore();
        addRegion(`${prefix}track`, trackX - 1, cy - 8.5, trackW + 2, 17, null, {
          intentAt: (px) => ({ type: 'settings:step', row: i, delta: px < knobX ? -1 : 1 }),
          cursor: 'pointer',
        });
        // значение
        drawText(ctx, `${pct}%`, 402, cy + 3.4, {
          size: 10.5,
          family: 'ui',
          weight: 700,
          color: isSel ? C.goldHot : '#ffe5bc',
          align: 'right',
          shadow: true,
          shadowColor: 'rgba(0, 0, 0, 0.85)',
          shadowX: 0.65,
          shadowY: 0.9,
          spacing: 0.25,
        });
      } else if (i === 2 || i === 3) {
        const key = i === 2 ? 'crt' : 'shake';
        const on = key === 'crt' ? !!profile.crt : !!profile.shake;
        T.drawSwitch(ctx, 346, cy - 8, on, { hover: isHov, w: 34, h: 16 });
        drawText(ctx, on ? 'ВКЛ' : 'ВЫКЛ', 402, cy + 3.2, {
          size: 8.7,
          family: 'ui',
          weight: 700,
          color: on ? C.lime : '#a17e68',
          align: 'right',
          shadow: true,
          shadowColor: 'rgba(0, 0, 0, 0.85)',
          shadowX: 0.6,
          shadowY: 0.9,
          spacing: 0.5,
        });
        addRegion(`${prefix}toggle`, rowX, rowY, rowW, rowH, { type: 'settings:toggle', key });
      } else {
        // Сброс прогресса.
        addRegion(`${prefix}row`, rowX, rowY, rowW, rowH, null, { cursor: 'default' });
        const resetHover = isHover(`${prefix}reset`);
        T.drawButton(ctx, images(), 334, cy - 11, 68, 22, 'СБРОСИТЬ', {
          kind: 'danger',
          hover: resetHover,
          size: 8.2,
        });
        addRegion(`${prefix}reset`, 330, cy - 14, 76, 28, { type: 'settings:reset' });
      }
    }

    // Подсказка внизу.
    drawText(ctx, '← →  ИЗМЕНИТЬ     ENTER / КЛИК — ПЕРЕКЛЮЧИТЬ', 213, 229, {
      size: 7.8,
      family: 'ui',
      weight: 600,
      color: '#d9b28c',
      align: 'center',
      spacing: 0.55,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.85)',
      shadowX: 0.6,
      shadowY: 0.9,
      maxWidth: 380,
      minSize: 6.4,
    });

    ctx.restore();

    if (hasConfirm) {
      drawResetConfirm(ctx, view, now);
    }

    drawFlash(ctx, view, now, 200);
  }

  function drawResetConfirm(ctx, view, now) {
    // Модалка перекрывает всё: регионы экрана настроек больше не активны.
    regions = [];
    const e = confirmSince == null ? 1 : T.easeOutCubic(clamp((now - confirmSince) / 190, 0, 1));
    const cx = 213;
    const cy = 123;

    // затемнение
    ctx.save();
    ctx.globalAlpha *= 0.8 * e;
    ctx.fillStyle = 'rgba(6, 4, 8, 0.86)';
    ctx.fillRect(0, 0, W, H);
    const vg = ctx.createRadialGradient(cx, cy, 40, cx, cy, 260);
    vg.addColorStop(0, 'rgba(8, 5, 9, 0)');
    vg.addColorStop(1, 'rgba(4, 2, 5, 0.75)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    // регион-подложка: клик мимо окна = отмена
    addRegion('modal:overlay', 0, 0, W, H, { type: 'settings:reset-cancel' }, { cursor: 'default', hover: false });

    ctx.save();
    ctx.globalAlpha *= e;
    ctx.translate(cx, cy);
    ctx.scale(0.96 + 0.04 * e, 0.96 + 0.04 * e);
    ctx.translate(-cx, -cy);

    const x = 83;
    const y = 62;
    const w = 260;
    const h = 122;
    T.drawPanel(ctx, x, y, w, h, { r: 5, accent: false, rivets: true, border: 'rgba(255, 150, 90, 0.55)' });
    // красная опасная кромка сверху
    T.drawHazard(ctx, x + 12, y + 2.4, w - 24, 2.6, { alpha: 0.72, step: 4.4, colorA: '#ff6a3d' });

    drawText(ctx, 'СБРОСИТЬ ПРОГРЕСС?', cx, 88, {
      size: 13.4,
      family: 'display',
      italic: true,
      color: C.goldHot,
      align: 'center',
      spacing: 0.35,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.9)',
      shadowX: 1,
      shadowY: 1.2,
      glow: 'rgba(255, 130, 50, 0.35)',
      glowBlur: 7,
      maxWidth: 230,
      minSize: 9.5,
    });

    drawParagraph(
      ctx,
      'Деньги, очки, оружие, машины и рекорды будут удалены. Настройки звука и экрана останутся.',
      cx,
      98,
      232,
      {
        size: 8.1,
        minSize: 7,
        lineHeight: 10.6,
        maxLines: 2,
        family: 'body',
        color: '#f0d2b0',
        align: 'center',
        shadow: false,
      }
    );

    const cancelHover = isHover('modal:cancel');
    const confirmHover = isHover('modal:confirm');
    T.drawButton(ctx, images(), 98, 136, 108, 28, 'ОТМЕНА', {
      kind: 'dark',
      hover: cancelHover,
      size: 10,
    });
    T.drawButton(ctx, images(), 220, 136, 108, 28, 'СБРОСИТЬ', {
      kind: 'danger',
      hover: confirmHover,
      size: 10,
    });
    addRegion('modal:cancel', 94, 132, 116, 36, { type: 'settings:reset-cancel' });
    addRegion('modal:confirm', 216, 132, 116, 36, { type: 'settings:reset-confirm' });
    ctx.restore();
  }

  // ---------- HELP ----------

  function drawHelp(ctx, view, now, open) {
    const profile = view.profile || {};
    const pulse = pulseWave(now, 0.005, -0.7);

    T.drawBackdrop(ctx, images());
    T.drawDim(ctx, { top: 0.61, bottom: 0.79 });
    T.drawEmbers(ctx, now, { x0: 40, y0: 30, x1: 426, y1: 236, count: 14, seed: 13.3, alpha: 0.45 });

    drawTitlebar(ctx, { title: 'КАК ИГРАТЬ', cash: profile.cash, back: true, now });
    addRegion('back', 0, 0, 72, TITLE_H, { type: 'back' });

    ctx.save();
    ctx.globalAlpha *= open;
    ctx.translate(0, (1 - open) * 6);

    // Формат заезда.
    drawSegments(
      ctx,
      [
        { text: 'ПРОМЗОНА', color: C.goldHot },
        { text: '  /  ', color: C.red },
        { text: '3 КРУГА', color: C.goldHot },
        { text: '  /  ', color: C.red },
        { text: '4 МАШИНЫ', color: C.goldHot },
        { text: '  /  ', color: C.red },
        { text: '4 СТВОЛА', color: C.goldHot },
      ],
      213,
      44,
      {
        align: 'center',
        size: 11.3,
        family: 'display',
        italic: true,
        spacing: 0.25,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.88)',
        shadowX: 0.9,
        shadowY: 1.1,
        glow: 'rgba(255, 140, 50, 0.32)',
        glowBlur: 6,
      }
    );

    // Левая панель — управление.
    T.drawPanel(ctx, 14, 52, 196, 146, { r: 4, accent: true, rivets: true });
    drawText(ctx, 'УПРАВЛЕНИЕ', 26, 67, {
      size: 9.6,
      family: 'display',
      italic: true,
      color: C.goldHot,
      spacing: 0.45,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.85)',
      shadowX: 0.7,
      shadowY: 0.9,
    });
    const hl = ctx.createLinearGradient(26, 0, 199, 0);
    hl.addColorStop(0, 'rgba(255, 193, 55, 0.6)');
    hl.addColorStop(1, 'rgba(255, 193, 55, 0)');
    ctx.fillStyle = hl;
    ctx.fillRect(26, 72, 173, 1);

    const controlRows = [
      { keys: ['W', '↑'], label: 'ГАЗ' },
      { keys: ['S', '↓'], label: 'ТОРМОЗ' },
      { keys: ['A', 'D', '←', '→'], label: 'РУЛЬ' },
      { keys: ['ПРОБЕЛ', 'X'], label: 'ОГОНЬ' },
      { keys: ['ESC', 'P'], label: 'ПАУЗА' },
      { keys: ['ENTER', 'КЛИК'], label: 'ВЫБОР' },
    ];
    for (let i = 0; i < controlRows.length; i++) {
      const cy = 87 + i * 17;
      let kx = 26;
      for (const key of controlRows[i].keys) {
        const kw = T.drawKeycap(ctx, kx, cy, key, { h: 13, size: 7.2 });
        kx += kw + 2.6;
      }
      drawText(ctx, controlRows[i].label, 106, cy + 3, {
        size: 8.2,
        family: 'ui',
        weight: 600,
        color: '#ffe8c8',
        spacing: 0.55,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.82)',
        shadowX: 0.55,
        shadowY: 0.8,
      });
    }
    // маленькая сноска под управлением
    drawText(ctx, 'A / D В ГАРАЖЕ — ОБЗОР МАШИНЫ', 26, 191, {
      size: 6.4,
      family: 'ui',
      weight: 600,
      color: 'rgba(200, 160, 122, 0.9)',
      spacing: 0.55,
      shadow: false,
    });

    // Правая панель — правила и начисления.
    T.drawPanel(ctx, 218, 52, 194, 146, { r: 4, accent: true, rivets: true });
    drawText(ctx, 'ПРАВИЛА И НАЧИСЛЕНИЯ', 228, 67, {
      size: 9.6,
      family: 'display',
      italic: true,
      color: C.goldHot,
      spacing: 0.4,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.85)',
      shadowX: 0.7,
      shadowY: 0.9,
      maxWidth: 174,
      minSize: 8,
    });
    const hr = ctx.createLinearGradient(228, 0, 402, 0);
    hr.addColorStop(0, 'rgba(255, 193, 55, 0.6)');
    hr.addColorStop(1, 'rgba(255, 193, 55, 0)');
    ctx.fillStyle = hr;
    ctx.fillRect(228, 72, 174, 1);

    // Таблица наград за место.
    drawText(ctx, 'МЕСТО', 228, 85, {
      size: 6.7,
      family: 'ui',
      weight: 700,
      color: '#cda47c',
      spacing: 0.75,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.8)',
      shadowX: 0.5,
      shadowY: 0.8,
    });
    drawText(ctx, 'ОЧКИ', 332, 85, {
      size: 6.7,
      family: 'ui',
      weight: 700,
      color: '#cda47c',
      spacing: 0.75,
      align: 'right',
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.8)',
      shadowX: 0.5,
      shadowY: 0.8,
    });
    drawText(ctx, 'ДЕНЬГИ', 402, 85, {
      size: 6.7,
      family: 'ui',
      weight: 700,
      color: '#cda47c',
      spacing: 0.75,
      align: 'right',
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.8)',
      shadowX: 0.5,
      shadowY: 0.8,
    });
    for (let i = 0; i < RULES.racers; i++) {
      const base = 98 + i * 11;
      const top = i === 0;
      if (top) {
        T.roundRectPath(ctx, 224, base - 8.6, 180, 11.6, 2.5);
        ctx.fillStyle = 'rgba(255, 193, 55, 0.1)';
        ctx.fill();
      }
      drawText(ctx, `${i + 1} МЕСТО`, 228, base, {
        size: 8.2,
        family: 'ui',
        weight: 600,
        color: top ? C.goldHot : '#f2d8b8',
        spacing: 0.35,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.82)',
        shadowX: 0.55,
        shadowY: 0.8,
      });
      drawText(ctx, formatNumber(RULES.placePoints[i]), 332, base, {
        size: 8.3,
        family: 'ui',
        weight: 700,
        color: top ? C.goldHot : C.cream,
        align: 'right',
        spacing: 0.3,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.82)',
        shadowX: 0.55,
        shadowY: 0.8,
      });
      drawText(ctx, formatCash(RULES.placeCash[i]), 402, base, {
        size: 8.3,
        family: 'ui',
        weight: 700,
        color: top ? C.goldHot : C.cream,
        align: 'right',
        spacing: 0.3,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.82)',
        shadowX: 0.55,
        shadowY: 0.8,
      });
    }
    ctx.fillStyle = 'rgba(255, 205, 145, 0.18)';
    ctx.fillRect(228, 138, 174, 1);

    const bullets = [
      { label: 'ФРАГ', rest: `: +${RULES.killPoints} ОЧКОВ, +${formatCash(RULES.killCash)}` },
      { label: 'ПОПАДАНИЕ', rest: ': +10 ОЧКОВ' },
      { label: 'ЩИТ ПОСЛЕ ВЗРЫВА', rest: `: ${RULES.shieldTime} С` },
      { label: 'ВОЗВРАТ В ГОНКУ', rest: `: ${RULES.respawnDelay} С` },
    ];
    for (let i = 0; i < bullets.length; i++) {
      const base = 150 + i * 12;
      ctx.save();
      ctx.translate(231.5, base - 2.6);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = C.gold;
      ctx.fillRect(-1.8, -1.8, 3.6, 3.6);
      ctx.restore();
      drawSegments(
        ctx,
        [
          { text: bullets[i].label, family: 'body', weight: 700, size: 7.5, color: C.goldHot, spacing: 0.2 },
          { text: bullets[i].rest, family: 'body', weight: 400, size: 7.5, color: '#f2d8b8', spacing: 0.1 },
        ],
        238,
        base,
        { align: 'left' }
      );
    }
    ctx.restore();

    // Кнопка и подписи.
    const backHover = isHover('back');
    T.drawButton(ctx, images(), 150, 206, 126, 24, 'НАЗАД', {
      kind: 'gold',
      hover: backHover,
      pulse,
      size: 10.8,
    });
    addRegion('back', 146, 203, 134, 30, { type: 'back' });
    drawText(ctx, 'ДЕРЖИ ТРАЕКТОРИЮ', 16, 222, {
      size: 7.1,
      family: 'ui',
      weight: 600,
      color: '#d0a67e',
      spacing: 0.65,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.82)',
      shadowX: 0.5,
      shadowY: 0.8,
    });
    drawText(ctx, 'ESC — НАЗАД', 410, 222, {
      size: 7.1,
      family: 'ui',
      weight: 600,
      color: '#d0a67e',
      align: 'right',
      spacing: 0.65,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.82)',
      shadowX: 0.5,
      shadowY: 0.8,
    });

    drawFlash(ctx, view, now, 178);
  }

  // ---------- PAUSE ----------

  function drawPause(ctx, view, now, open) {
    const idx = clamp(Math.round(Number(view.pauseIndex) || 0), 0, 2);
    const pulse = pulseWave(now, 0.0048, -0.7);
    const items = [
      { id: 'pause:resume', label: 'ПРОДОЛЖИТЬ', intent: { type: 'pause:resume' } },
      { id: 'pause:restart', label: 'ЗАНОВО', intent: { type: 'pause:restart' } },
      { id: 'pause:menu', label: 'В МЕНЮ', intent: { type: 'pause:menu' } },
    ];

    // Только лёгкое затемнение поверх замороженной 3D-сцены (фон не рисуем):
    // трасса и машины должны читаться за панелью, как в референсе.
    ctx.fillStyle = `rgba(7, 4, 9, ${0.41 * (0.55 + 0.45 * open)})`;
    ctx.fillRect(0, 0, W, H);
    const vg = ctx.createRadialGradient(213, 116, 38, 213, 116, 276);
    vg.addColorStop(0, 'rgba(40, 16, 22, 0.14)');
    vg.addColorStop(0.5, 'rgba(10, 6, 11, 0.1)');
    vg.addColorStop(1, 'rgba(4, 2, 5, 0.62)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    // лёгкая тёмная подложка под панелью, чтобы она не терялась на яркой сцене
    const pg = ctx.createRadialGradient(213, 126, 58, 213, 126, 208);
    pg.addColorStop(0, 'rgba(5, 3, 6, 0.42)');
    pg.addColorStop(0.7, 'rgba(5, 3, 6, 0.18)');
    pg.addColorStop(1, 'rgba(5, 3, 6, 0)');
    ctx.fillStyle = pg;
    ctx.fillRect(0, 0, W, H);
    T.drawEmbers(ctx, now, { x0: 40, y0: 16, x1: 426, y1: 232, count: 10, seed: 17.9, alpha: 0.32 * open });

    ctx.save();
    ctx.globalAlpha *= open;
    ctx.translate(213, 124);
    ctx.scale(0.965 + 0.035 * open, 0.965 + 0.035 * open);
    ctx.translate(-213, -124);

    T.drawPanel(ctx, 104, 42, 218, 166, { r: 5, accent: true, rivets: true });

    // Заголовок «ПАУЗА» с опасными насечками по бокам.
    T.drawHazard(ctx, 128, 67, 28, 4.2, { alpha: 0.72, step: 4.4 });
    T.drawHazard(ctx, 270, 67, 28, 4.2, { alpha: 0.72, step: 4.4 });
    drawText(ctx, 'ПАУЗА', 213, 79, {
      size: 25,
      family: 'display',
      italic: true,
      color: C.goldHot,
      align: 'center',
      stroke: '#2a0f0b',
      strokeWidth: 3.2,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.9)',
      shadowX: 1.2,
      shadowY: 1.6,
      glow: 'rgba(255, 150, 50, 0.42)',
      glowBlur: 10,
      spacing: 1.1,
    });
    drawText(ctx, 'ЗАЕЗД ПРИОСТАНОВЛЕН', 213, 93, {
      size: 7.3,
      family: 'ui',
      weight: 600,
      color: '#d2a97f',
      align: 'center',
      spacing: 1.4,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.82)',
      shadowX: 0.55,
      shadowY: 0.8,
    });

    for (let i = 0; i < items.length; i++) {
      const y = 102 + i * 35;
      const active = idx === i;
      const hover = isHover(items[i].id);
      T.drawButton(ctx, images(), 130, y, 166, 29, items[i].label, {
        kind: 'dark',
        selected: active,
        hover,
        pulse: active ? pulse : 0,
        size: 11.4,
      });
      addRegion(items[i].id, 126, y - 3, 174, 35, items[i].intent);
    }
    ctx.restore();

    drawText(ctx, 'ESC — ПРОДОЛЖИТЬ   •   ENTER — ВЫБОР', 213, 229, {
      size: 7.6,
      family: 'ui',
      weight: 600,
      color: '#d9b28c',
      align: 'center',
      spacing: 0.6,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.85)',
      shadowX: 0.6,
      shadowY: 0.9,
    });

    drawFlash(ctx, view, now, 18);
  }

  // ---------- RESULT ----------

  function drawResult(ctx, view, now, open) {
    const profile = view.profile || {};
    const result = view.result || {};
    const place = clamp(Math.round(Number(result.place) || 1), 1, RULES.racers);
    const standings = Array.isArray(result.standings)
      ? [...result.standings].sort((a, b) => (Number(a.place) || 99) - (Number(b.place) || 99))
      : [];
    const playerRow = standings.find((s) => s && s.isPlayer) || null;
    const kills = Number.isFinite(Number(result.kills))
      ? Math.max(0, Math.round(Number(result.kills)))
      : playerRow && Number.isFinite(Number(playerRow.kills))
        ? Math.max(0, Math.round(Number(playerRow.kills)))
        : 0;
    const earned = Number.isFinite(Number(result.earned))
      ? Math.round(Number(result.earned))
      : (RULES.placeCash[place - 1] || 0) + kills * RULES.killCash;
    const points = Number.isFinite(Number(result.points))
      ? Math.round(Number(result.points))
      : (RULES.placePoints[place - 1] || 0) + kills * RULES.killPoints;
    const time = Number.isFinite(Number(result.time))
      ? Number(result.time)
      : playerRow && Number.isFinite(Number(playerRow.finishTime))
        ? Number(playerRow.finishTime)
        : NaN;
    const pulse = pulseWave(now, 0.005, -0.8);
    const idx = clamp(Math.round(Number(view.resultIndex) || 0), 0, 1);

    T.drawBackdrop(ctx, images());
    T.drawDim(ctx, { top: 0.6, bottom: 0.8 });
    T.drawEmbers(ctx, now, { x0: 40, y0: 28, x1: 426, y1: 236, count: 14, seed: 19.3, alpha: 0.42 });

    drawTitlebar(ctx, {
      title: [
        { text: 'ФИНИШ', color: C.white },
        { text: '  /  ', color: C.red },
        { text: `${place} МЕСТО`, color: C.goldHot },
      ],
      cash: profile.cash,
      back: false,
      now,
    });

    ctx.save();
    ctx.globalAlpha *= open;
    ctx.translate(0, (1 - open) * 6);

    // Верхняя строка: трасса, время, бейдж нового рекорда.
    drawSegments(
      ctx,
      [
        { text: 'ПРОМЗОНА', family: 'display', italic: true, size: 10.6, color: C.gold, spacing: 0.3 },
        { text: '   •   ', family: 'ui', weight: 700, size: 8, color: C.red, spacing: 0.2 },
        { text: 'ВРЕМЯ  ', family: 'ui', weight: 600, size: 6.8, color: C.muted, spacing: 0.7 },
        { text: formatTime(time), family: 'ui', weight: 700, size: 10.4, color: C.cream, spacing: 0.35 },
      ],
      26,
      46,
      {
        align: 'left',
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.85)',
        shadowX: 0.75,
        shadowY: 1,
      }
    );

    if (result.newRecord) {
      drawRecordBadge(ctx, 302, 34.5, 100, 19, now, pulse);
    }

    // Таблица участников.
    T.drawPanel(ctx, 22, 56, 382, 94, { r: 4, accent: true, rivets: true });
    const headerCols = [
      { text: 'МЕСТО', x: 36, align: 'left' },
      { text: 'МАШИНА', x: 76, align: 'left' },
      { text: 'ВРЕМЯ', x: 234, align: 'left' },
      { text: 'ФРАГИ', x: 302, align: 'left' },
      { text: 'ОЧКИ', x: 394, align: 'right' },
    ];
    for (const hcol of headerCols) {
      drawText(ctx, hcol.text, hcol.x, 72, {
        size: 7.1,
        family: 'ui',
        weight: 700,
        color: C.gold,
        align: hcol.align,
        spacing: 0.85,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.82)',
        shadowX: 0.5,
        shadowY: 0.8,
      });
    }
    const hg = ctx.createLinearGradient(32, 0, 396, 0);
    hg.addColorStop(0, 'rgba(255, 193, 55, 0)');
    hg.addColorStop(0.12, 'rgba(255, 193, 55, 0.55)');
    hg.addColorStop(0.88, 'rgba(255, 193, 55, 0.55)');
    hg.addColorStop(1, 'rgba(255, 193, 55, 0)');
    ctx.fillStyle = hg;
    ctx.fillRect(32, 77.6, 364, 1);

    const rowBase = 90;
    const rowPitch = 17.5;
    const placeColors = [C.goldHot, '#f3ddc0', '#e3a35f', '#b98f6a'];
    for (let i = 0; i < RULES.racers; i++) {
      const s = standings[i] || null;
      const base = rowBase + i * rowPitch;
      const sPlace = clamp(Math.round(Number(s && s.place) || i + 1), 1, RULES.racers);
      const isPlayer = !!(s && s.isPlayer);
      const car = s ? CARS.find((c) => c.key === s.carKey) : null;
      const sName = String((s && s.name) || (car && car.name) || '—').toUpperCase();
      let sTime = s && Number(s.finishTime);
      if (isPlayer && !(sTime > 0) && time > 0) sTime = time;
      const hasTime = Number.isFinite(sTime) && sTime > 0;
      const sKills = s && Number.isFinite(Number(s.kills)) ? Math.max(0, Math.round(Number(s.kills))) : 0;
      // Движок кладёт в standings.points сумму боевых очков и очков за место.
      // Если поля нет (старый/упрощённый view) — считаем по месту.
      const sPoints =
        s && Number.isFinite(Number(s.points)) ? Math.round(Number(s.points)) : RULES.placePoints[sPlace - 1] || 0;

      if (isPlayer) {
        T.roundRectPath(ctx, 28, base - 11.6, 370, 16.4, 3);
        const rowG = ctx.createLinearGradient(28, 0, 398, 0);
        rowG.addColorStop(0, 'rgba(255, 193, 55, 0.18)');
        rowG.addColorStop(0.55, 'rgba(255, 193, 55, 0.075)');
        rowG.addColorStop(1, 'rgba(255, 193, 55, 0.02)');
        ctx.fillStyle = rowG;
        ctx.fill();
        ctx.fillStyle = C.gold;
        ctx.fillRect(29, base - 9.8, 2, 12.8);
      } else if (i % 2 === 1) {
        ctx.fillStyle = 'rgba(255, 240, 215, 0.028)';
        ctx.fillRect(30, base - 11.2, 366, 15.6);
      }

      drawText(ctx, String(sPlace), 36, base, {
        size: 11,
        family: 'display',
        italic: true,
        color: placeColors[sPlace - 1] || C.cream,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.85)',
        shadowX: 0.7,
        shadowY: 0.95,
      });
      const nameW = drawText(ctx, sName, 76, base, {
        size: 10.5,
        family: 'display',
        italic: true,
        color: isPlayer ? C.goldHot : C.white,
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.85)',
        shadowX: 0.75,
        shadowY: 1,
        maxWidth: 128,
        minSize: 8,
        spacing: 0.2,
      });
      if (isPlayer) {
        T.roundRectPath(ctx, 76 + nameW + 6, base - 7.8, 18, 9.6, 2);
        ctx.fillStyle = 'rgba(255, 89, 49, 0.9)';
        ctx.fill();
        drawText(ctx, 'ВЫ', 76 + nameW + 15, base - 0.6, {
          size: 5.6,
          family: 'display',
          color: '#fff6e8',
          align: 'center',
          shadow: false,
          spacing: 0.4,
        });
      }
      drawText(ctx, hasTime ? formatTime(sTime) : 'В ГОНКЕ', 234, base, {
        size: 9.5,
        family: 'ui',
        weight: 600,
        color: isPlayer ? C.cream : '#f2d8b8',
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.82)',
        shadowX: 0.6,
        shadowY: 0.9,
        spacing: 0.35,
      });
      drawText(ctx, String(sKills), 302, base, {
        size: 9.5,
        family: 'ui',
        weight: 700,
        color: '#f2d8b8',
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.82)',
        shadowX: 0.6,
        shadowY: 0.9,
      });
      drawText(ctx, formatNumber(sPoints), 394, base, {
        size: 9.8,
        family: 'ui',
        weight: 700,
        color: isPlayer ? C.goldHot : C.cream,
        align: 'right',
        shadow: true,
        shadowColor: 'rgba(0, 0, 0, 0.82)',
        shadowX: 0.65,
        shadowY: 0.9,
        spacing: 0.35,
      });
      if (i < RULES.racers - 1) {
        ctx.fillStyle = 'rgba(255, 220, 170, 0.075)';
        ctx.fillRect(32, base + 4.9, 364, 0.8);
      }
    }

    // Полоса награды.
    T.drawPanel(ctx, 22, 156, 382, 30, {
      r: 3.5,
      accent: true,
      rivets: false,
      fillTop: 'rgba(31, 17, 23, 0.92)',
      fillBottom: 'rgba(12, 7, 12, 0.95)',
      border: 'rgba(255, 180, 90, 0.34)',
    });
    drawText(ctx, 'НАГРАДА', 34, 174, {
      size: 7.4,
      family: 'ui',
      weight: 700,
      color: '#cda47c',
      spacing: 0.9,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.82)',
      shadowX: 0.5,
      shadowY: 0.8,
    });
    const rewardW = drawSegments(
      ctx,
      [
        { text: `+${formatNumber(points)}`, family: 'display', italic: true, size: 14.2, color: C.lime, spacing: 0.2 },
        { text: ' ОЧКОВ', family: 'display', italic: true, size: 10.4, color: C.lime, spacing: 0.25 },
      ],
      94,
      176,
      { align: 'left', shadow: true, shadowColor: 'rgba(0, 0, 0, 0.85)', shadowX: 0.8, shadowY: 1.1 }
    );
    drawSegments(
      ctx,
      [
        { text: `+${formatCash(earned)}`, family: 'display', italic: true, size: 15.2, color: C.goldHot, spacing: 0.2 },
        { text: ' НАЛИЧНЫМИ', family: 'display', italic: true, size: 9.4, color: '#ffdca6', spacing: 0.25 },
      ],
      94 + rewardW + 22,
      176,
      { align: 'left', shadow: true, shadowColor: 'rgba(0, 0, 0, 0.85)', shadowX: 0.8, shadowY: 1.1 }
    );
    drawText(ctx, `ФРАГИ: ${kills}`, 394, 174, {
      size: 8.2,
      family: 'ui',
      weight: 700,
      color: '#ffe5bc',
      align: 'right',
      spacing: 0.5,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.82)',
      shadowX: 0.55,
      shadowY: 0.8,
    });

    // Кнопки.
    const againHover = isHover('result:again');
    const menuHover = isHover('result:menu');
    T.drawButton(ctx, images(), 63, 192, 140, 27, 'ЕЩЁ ЗАЕЗД', {
      kind: 'dark',
      selected: idx === 0,
      hover: againHover,
      pulse: idx === 0 ? pulse : 0,
      size: 11.2,
    });
    T.drawButton(ctx, images(), 223, 192, 140, 27, 'В МЕНЮ', {
      kind: 'dark',
      selected: idx === 1,
      hover: menuHover,
      pulse: idx === 1 ? pulse : 0,
      size: 11.2,
    });
    addRegion('result:again', 59, 189, 148, 33, { type: 'result:again' });
    addRegion('result:menu', 219, 189, 148, 33, { type: 'result:menu' });
    ctx.restore();

    drawText(ctx, 'ENTER / КЛИК — ВЫБОР', 213, 230, {
      size: 7.5,
      family: 'ui',
      weight: 600,
      color: '#d9b28c',
      align: 'center',
      spacing: 0.6,
      shadow: true,
      shadowColor: 'rgba(0, 0, 0, 0.85)',
      shadowX: 0.6,
      shadowY: 0.9,
    });

    drawFlash(ctx, view, now, 160);
  }

  function drawRecordBadge(ctx, x, y, w, h, now, pulse) {
    ctx.save();
    ctx.shadowColor = `rgba(255, 180, 60, ${0.45 + 0.35 * pulse})`;
    ctx.shadowBlur = 7 + 5 * pulse;
    T.roundRectPath(ctx, x, y, w, h, 4);
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#ffe98f');
    g.addColorStop(0.45, '#ffc137');
    g.addColorStop(1, '#dd8420');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    T.roundRectPath(ctx, x + 0.6, y + 0.6, w - 1.2, h - 1.2, 3.6);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = 'rgba(120, 34, 18, 0.85)';
    ctx.stroke();
    T.roundRectPath(ctx, x + 1.6, y + 1.5, w - 3.2, h - 3.2, 3);
    ctx.lineWidth = 0.7;
    ctx.strokeStyle = 'rgba(255, 250, 220, 0.55)';
    ctx.stroke();
    // звёздочка
    const sx = x + 12.5;
    const sy = y + h / 2;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(-0.2);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 5.2 : 2.2;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#5a1a10';
    ctx.fill();
    ctx.restore();
    drawText(ctx, 'НОВЫЙ РЕКОРД', x + 23, y + h * 0.68, {
      size: 8.1,
      family: 'display',
      italic: true,
      color: '#33120c',
      spacing: 0.35,
      shadow: false,
      maxWidth: w - 28,
      minSize: 6.6,
    });
    ctx.restore();
  }

  // ---------- render ----------

  function render(ctx, view, nowArg) {
    const now = Number.isFinite(nowArg) ? nowArg : typeof performance !== 'undefined' ? performance.now() : 0;
    const v = view || {};
    const screen = v.screen || 'home';

    if (screen !== lastScreen) {
      lastScreen = screen;
      screenSince = now;
      hoverId = null;
    }
    if (screenSince == null) screenSince = now;

    if (v.resetConfirm) {
      if (!lastConfirm) {
        lastConfirm = true;
        confirmSince = now;
      }
    } else {
      lastConfirm = false;
      confirmSince = null;
    }

    const open = T.easeOutCubic(clamp((now - screenSince) / 260, 0, 1));
    regions = [];

    ctx.save();
    try {
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
      ctx.lineWidth = 1;
      ctx.lineJoin = 'miter';
      ctx.lineCap = 'butt';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';

      switch (screen) {
        case 'garage':
          drawGarage(ctx, v, now, open);
          break;
        case 'shop':
          drawShop(ctx, v, now, open);
          break;
        case 'records':
          drawRecords(ctx, v, now, open);
          break;
        case 'settings':
          drawSettings(ctx, v, now, open);
          break;
        case 'help':
          drawHelp(ctx, v, now, open);
          break;
        case 'pause':
          drawPause(ctx, v, now, open);
          break;
        case 'result':
          drawResult(ctx, v, now, open);
          break;
        case 'home':
        default:
          drawHome(ctx, v, now, open);
          break;
      }
    } finally {
      ctx.restore();
    }
  }

  // fontsReady может быть промисом или флагом — на отрисовку это не влияет,
  // но сохраняем ссылку, чтобы не терять контрактный аргумент.
  void fontsFlag;

  return { render, pointerMove, pointerDown, reset };
}

export default createMenus;
