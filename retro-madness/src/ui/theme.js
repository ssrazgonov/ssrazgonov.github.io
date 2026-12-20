// Retro Madness — тема меню: палитра, шрифты и помощники Canvas 2D.
// Модуль не знает о состоянии игры: только рисование в виртуальных координатах 426×240.
// Всё, что анимируется, детерминировано по `now` (performance.now()), без таймеров и утечек.

import { COLORS, clamp } from '../data.js';

export const VW = 426;
export const VH = 240;

// Семейства шрифтов из assets/fonts (подключены в styles.css и ui-preview.html).
export const FONTS = {
  display: '"Russo One", "Arial Black", Impact, sans-serif',
  ui: '"Oswald", "Arial Narrow", Arial, sans-serif',
  body: '"Play", "Segoe UI", Arial, sans-serif',
};

export const PALETTE = {
  ...COLORS,
  shadow: '#0a0609',
  inkText: '#2b110b',
  cream: '#ffe5bc',
  creamSoft: '#ecc9a2',
  muted: '#b98f6a',
  mutedDeep: '#8a6550',
  steel: '#d7c2a2',
  steelMid: '#9c7b5e',
  steelDark: '#5b3c35',
  bronze: '#d18a45',
  track: '#2f1c21',
  trackDeep: '#1f1217',
  lime: '#b5e779',
  limeDeep: '#5f8b3c',
  cyan: '#62ffff',
  red: '#ff5931',
  redDeep: '#a82a1d',
  danger: '#ff6a3d',
};

// ---------- Базовые утилиты ----------

export function easeOutCubic(t) {
  t = clamp(t, 0, 1);
  return 1 - Math.pow(1 - t, 3);
}

// Детерминированный «шум» 0..1 по индексу — для угольков, бликов и т. п.
export function hash01(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export function roundRectPath(ctx, x, y, w, h, r = 3) {
  const rr = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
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

function lin(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [at, color] of stops) g.addColorStop(at, color);
  return g;
}

function rad(ctx, cx, cy, r0, r1, stops) {
  const g = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
  for (const [at, color] of stops) g.addColorStop(at, color);
  return g;
}

// ---------- Текст ----------

export function setFont(ctx, { size = 10, family = 'ui', weight = 500, italic = false, spacing = 0 } = {}) {
  const fam = FONTS[family] || family;
  ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${fam}`;
  // letterSpacing поддерживается современным Chrome; в старых браузерах просто игнорируется.
  try {
    ctx.letterSpacing = spacing ? `${spacing}px` : '0px';
  } catch {
    /* no-op */
  }
}

export function measureText(ctx, text, opts = {}) {
  ctx.save();
  setFont(ctx, opts);
  const w = ctx.measureText(String(text ?? '')).width;
  ctx.restore();
  return w;
}

const TEXT_BASE = {
  size: 10,
  family: 'ui',
  weight: 500,
  italic: false,
  color: PALETTE.cream,
  align: 'left',
  baseline: 'alphabetic',
  shadow: true,
  shadowColor: 'rgba(8, 4, 7, 0.82)',
  shadowX: 0.85,
  shadowY: 1.05,
  stroke: null,
  strokeWidth: 2,
  alpha: 1,
  spacing: 0,
  maxWidth: null,
  minSize: 5.4,
  glow: null,
  glowBlur: 6,
};

/**
 * Рисует строку с тенью/обводкой/подгонкой по ширине. Возвращает фактическую ширину.
 * `maxWidth` уменьшает кегль (не ниже minSize) и не даёт тексту вылезти за отведённую зону.
 */
export function drawText(ctx, text, x, y, opts = {}) {
  if (text == null || text === '') return 0;
  const o = { ...TEXT_BASE, ...opts };
  const str = String(text);
  ctx.save();
  ctx.globalAlpha *= o.alpha;
  ctx.textAlign = o.align;
  ctx.textBaseline = o.baseline;
  let size = o.size;
  setFont(ctx, { ...o, size });
  let w = ctx.measureText(str).width;
  if (o.maxWidth && w > o.maxWidth) {
    size = Math.max(o.minSize, size * (o.maxWidth / w));
    setFont(ctx, { ...o, size });
    w = ctx.measureText(str).width;
  }
  if (o.stroke) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = o.strokeWidth;
    ctx.strokeStyle = o.stroke;
    ctx.strokeText(str, x, y);
  }
  if (o.shadow) {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.fillStyle = o.shadowColor;
    ctx.fillText(str, x + o.shadowX, y + o.shadowY);
  }
  if (o.glow) {
    ctx.shadowColor = o.glow;
    ctx.shadowBlur = o.glowBlur;
  }
  ctx.fillStyle = o.color;
  ctx.fillText(str, x, y);
  ctx.restore();
  return w;
}

/**
 * Рисует несколько разноцветных сегментов в одну строку (заголовки, награды, цены).
 * segments: [{ text, color?, size?, family?, weight?, italic?, spacing?, glow? }, ...]
 * align: 'left' | 'center' | 'right'. Возвращает суммарную ширину.
 */
export function drawSegments(ctx, segments, x, y, { align = 'left', ...base } = {}) {
  const list = (segments || []).filter((s) => s && s.text != null && s.text !== '');
  if (!list.length) return 0;
  const per = list.map((seg) => ({ ...TEXT_BASE, ...base, ...seg }));
  const widths = list.map((seg, i) => measureText(ctx, seg.text, per[i]));
  const total = widths.reduce((a, b) => a + b, 0);
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  for (let i = 0; i < list.length; i++) {
    drawText(ctx, list[i].text, cx, y, { ...per[i], align: 'left' });
    cx += widths[i];
  }
  return total;
}

export function wrapLines(ctx, text, maxWidth, opts = {}) {
  ctx.save();
  setFont(ctx, opts);
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const probe = line ? `${line} ${word}` : word;
    if (ctx.measureText(probe).width <= maxWidth || !line) {
      line = probe;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  ctx.restore();
  return lines;
}

/**
 * Абзац с переносами и автоподгонкой под maxLines. `top` — верхняя граница текста.
 * Возвращает { lines, size, lineHeight, height }.
 */
export function drawParagraph(ctx, text, x, y, maxWidth, opts = {}) {
  const o = {
    size: 8,
    minSize: 6.4,
    lineHeight: 10,
    maxLines: 2,
    family: 'body',
    weight: 400,
    color: PALETTE.creamSoft,
    align: 'left',
    shadow: false,
    alpha: 1,
    ...opts,
  };
  let size = o.size;
  let lines = wrapLines(ctx, text, maxWidth, { ...o, size });
  while (lines.length > o.maxLines && size > o.minSize) {
    size = Math.max(o.minSize, size - 0.25);
    lines = wrapLines(ctx, text, maxWidth, { ...o, size });
  }
  if (lines.length > o.maxLines) lines = lines.slice(0, o.maxLines);
  const baselineOffset = size * 0.86;
  for (let i = 0; i < lines.length; i++) {
    drawText(ctx, lines[i], x, y + baselineOffset + i * o.lineHeight, {
      ...o,
      size,
      shadow: o.shadow,
      shadowColor: o.shadowColor || 'rgba(6, 3, 6, 0.85)',
      shadowX: o.shadowX ?? 0.7,
      shadowY: o.shadowY ?? 0.9,
    });
  }
  return { lines, size, lineHeight: o.lineHeight, height: lines.length * o.lineHeight };
}

// ---------- Фон, затемнение, угольки ----------

/**
 * Фон меню: 4 тайла bg00..bg11 2×2 (bg<col><row>). Каждый тайл 256×256
 * рассчитан на квадрат 213×120 (как в референсе), поэтому рисуем ровно так.
 */
export function drawBackdrop(ctx, ui) {
  const tiles = [
    ['bg00', 0, 0],
    ['bg01', 0, 120],
    ['bg10', 213, 0],
    ['bg11', 213, 120],
  ];
  let drawn = 0;
  for (const [key, x, y] of tiles) {
    const img = ui?.[key];
    if (img && img.naturalWidth > 0) {
      ctx.drawImage(img, x, y, 213, 120);
      drawn++;
    }
  }
  if (drawn === 0) {
    // Процедурный резерв, если арт ещё не загружен.
    ctx.fillStyle = lin(ctx, 0, 0, 0, 240, [
      [0, '#3a1a26'],
      [0.48, '#5a241c'],
      [0.72, '#26131a'],
      [1, '#120a10'],
    ]);
    ctx.fillRect(0, 0, 426, 240);
    ctx.fillStyle = 'rgba(255,150,60,0.13)';
    ctx.beginPath();
    ctx.arc(340, 190, 130, 0, Math.PI * 2);
    ctx.fill();
  }
  // Тёплый тонирующий слой и виньетка — фон не должен спорить с текстом.
  ctx.fillStyle = lin(ctx, 0, 0, 0, 240, [
    [0, 'rgba(44, 14, 22, 0.12)'],
    [0.55, 'rgba(18, 8, 14, 0.05)'],
    [1, 'rgba(8, 4, 8, 0.34)'],
  ]);
  ctx.fillRect(0, 0, 426, 240);
  const v = ctx.createRadialGradient(213, 112, 86, 213, 112, 288);
  v.addColorStop(0, 'rgba(8, 4, 8, 0)');
  v.addColorStop(0.72, 'rgba(8, 4, 8, 0.20)');
  v.addColorStop(1, 'rgba(6, 3, 7, 0.62)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, 426, 240);
}

/** Затемнение подконтентных экранов: фон остаётся угадываемым, но текст читается. */
export function drawDim(ctx, { top = 0.54, bottom = 0.72, vignette = 0.42 } = {}) {
  ctx.fillStyle = lin(ctx, 0, 0, 0, 240, [
    [0, `rgba(11, 6, 11, ${top})`],
    [0.6, `rgba(9, 5, 10, ${centerAlpha(top, bottom)})`],
    [1, `rgba(7, 4, 8, ${bottom})`],
  ]);
  ctx.fillRect(0, 0, 426, 240);
  if (vignette > 0) {
    const v = ctx.createRadialGradient(213, 116, 74, 213, 116, 292);
    v.addColorStop(0, 'rgba(7, 4, 8, 0)');
    v.addColorStop(0.66, `rgba(7, 4, 8, ${vignette * 0.35})`);
    v.addColorStop(1, `rgba(5, 3, 6, ${vignette})`);
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, 426, 240);
  }
  // Нижняя кромка: приглушаем фоновый арт под подсказками и кнопками,
  // чтобы нарисованные в фоне старые плашки не спорили с интерфейсом.
  const bf = ctx.createLinearGradient(0, 180, 0, 240);
  bf.addColorStop(0, 'rgba(7, 4, 8, 0)');
  bf.addColorStop(0.28, 'rgba(7, 4, 8, 0.62)');
  bf.addColorStop(0.5, 'rgba(7, 4, 8, 0.9)');
  bf.addColorStop(0.72, 'rgba(6, 3, 7, 0.98)');
  bf.addColorStop(1, 'rgba(5, 3, 6, 1)');
  ctx.fillStyle = bf;
  ctx.fillRect(0, 180, 426, 60);
}

function centerAlpha(top, bottom) {
  return top + (bottom - top) * 0.45;
}

/**
 * Угольки/искры, поднимающиеся вверх. Детерминированы по seed и now.
 * Рисуем поверх затемнения, чтобы фон «дышал».
 */
export function drawEmbers(ctx, now, { x0 = 0, y0 = 0, x1 = 426, y1 = 240, count = 16, seed = 1, alpha = 1, scale = 1 } = {}) {
  const t = now * 0.001;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < count; i++) {
    const s1 = hash01(seed * 37.7 + i * 11.31 + 0.7);
    const s2 = hash01(seed * 17.13 + i * 5.93 + 3.3);
    const s3 = hash01(seed * 7.37 + i * 2.91 + 9.1);
    const speed = 0.028 + s2 * 0.055;
    const life = (t * speed + s1) % 1;
    const wob = Math.sin(t * (0.45 + s3 * 0.9) + i * 2.17);
    const x = x0 + (0.06 + 0.88 * s3) * (x1 - x0) + wob * (4 + 7 * s2);
    const y = y1 - life * (y1 - y0);
    const fade = Math.sin(Math.PI * Math.min(1, Math.max(0, life)));
    const a = (0.16 + 0.5 * fade) * alpha;
    const r = (0.55 + 1.25 * s2) * scale;
    ctx.fillStyle =
      i % 3 === 0
        ? `rgba(255, 112, 48, ${a})`
        : i % 3 === 1
          ? `rgba(255, 190, 70, ${a})`
          : `rgba(255, 226, 160, ${a})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    if (i % 5 === 0) {
      // редкие «искры» с крестиком-бликом
      ctx.strokeStyle = `rgba(255, 210, 120, ${a * 0.8})`;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(x - r * 2.4, y);
      ctx.lineTo(x + r * 2.4, y);
      ctx.moveTo(x, y - r * 2.4);
      ctx.lineTo(x, y + r * 2.4);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// ---------- Плашки, кнопки, панели ----------

/**
 * Плашка из plate.png / plate_active.png. Активная — с жёлтыми стрелками;
 * `pulse` (0..1) добавляет пульс свечения и искры у стрелок.
 */
export function drawPlate(ctx, ui, x, y, w, h, { active = false, hover = false, pulse = 0, alpha = 1 } = {}) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  const img = ui?.[active ? 'plate_active' : 'plate'];
  if (img && img.naturalWidth > 0) {
    if (active) {
      ctx.save();
      ctx.shadowColor = hover ? 'rgba(255, 224, 130, 1)' : 'rgba(255, 176, 48, 0.9)';
      ctx.shadowBlur = hover ? 8 + 6 * pulse : 4 + 5 * pulse;
      ctx.drawImage(img, x, y, w, h);
      ctx.restore();
    } else {
      if (hover) {
        ctx.save();
        ctx.shadowColor = 'rgba(255, 190, 80, 0.62)';
        ctx.shadowBlur = 5;
        ctx.drawImage(img, x, y, w, h);
        ctx.restore();
      } else {
        ctx.drawImage(img, x, y, w, h);
      }
    }
  } else {
    // Векторный резерв, если ассеты недоступны.
    roundRectPath(ctx, x + 2.5, y + 1.4, w - 5, h - 2.8, Math.min(4, h * 0.3));
    if (active) {
      ctx.fillStyle = lin(ctx, 0, y, 0, y + h, [
        [0, '#ffe58a'],
        [0.46, '#ffc137'],
        [1, '#cf761d'],
      ]);
    } else {
      ctx.fillStyle = lin(ctx, 0, y, 0, y + h, [
        [0, '#4b302c'],
        [0.5, '#2c1b1c'],
        [1, '#1a1013'],
      ]);
    }
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = active ? 'rgba(255, 244, 200, 0.9)' : 'rgba(255, 180, 100, 0.4)';
    ctx.stroke();
    if (active) {
      drawChevron(ctx, x + 7, y + h / 2, 3.6, -1, '#2b110b', 1.8);
      drawChevron(ctx, x + w - 7, y + h / 2, 3.6, 1, '#2b110b', 1.8);
    }
  }
  if (hover && !active) {
    roundRectPath(ctx, x + 2.4, y + 1.3, w - 4.8, h - 2.6, Math.min(4, h * 0.28));
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = 'rgba(255, 216, 120, 0.78)';
    ctx.stroke();
  }
  if (active) drawArrowPulse(ctx, x, y, w, h, hover ? Math.max(0.8, pulse) : pulse);
  ctx.restore();
}

/** Пульс жёлтых стрелок активной плашки: свечение + искры у наконечников. */
export function drawArrowPulse(ctx, x, y, w, h, pulse = 0.5) {
  const p = clamp(pulse, 0, 1);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const side of [0, 1]) {
    const ax = side === 0 ? x + w * 0.048 : x + w * 0.952;
    const ay = y + h * 0.5;
    const r = Math.max(7, h * 0.62);
    const g = ctx.createRadialGradient(ax, ay, 0, ax, ay, r);
    g.addColorStop(0, `rgba(255, 220, 110, ${0.24 + 0.3 * p})`);
    g.addColorStop(0.5, `rgba(255, 178, 54, ${0.1 + 0.14 * p})`);
    g.addColorStop(1, 'rgba(255, 160, 40, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(ax - r, ay - r, r * 2, r * 2);
    // Маленькая искра у самого наконечника.
    const sx = side === 0 ? x + w * 0.062 : x + w * 0.938;
    const sr = 1.1 + 1.5 * p;
    ctx.strokeStyle = `rgba(255, 240, 190, ${0.35 + 0.55 * p})`;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(sx - sr * 2.1, ay);
    ctx.lineTo(sx + sr * 2.1, ay);
    ctx.moveTo(sx, ay - sr * 2.1);
    ctx.lineTo(sx, ay + sr * 2.1);
    ctx.stroke();
  }
  ctx.restore();
}

/** Текстовые сегменты для плашек: единый помощник для label внутри drawPlate. */
export function plateLabel(ctx, text, x, y, w, h, { active = false, size = 11.5, alpha = 1, hover = false } = {}) {
  drawText(ctx, text, x + w / 2, y + h * 0.665, {
    size,
    family: 'display',
    weight: 400,
    italic: true,
    color: active ? PALETTE.inkText : hover ? PALETTE.goldHot : '#ffd9ad',
    align: 'center',
    shadow: !active,
    shadowColor: 'rgba(8, 4, 6, 0.8)',
    shadowX: 0.8,
    shadowY: 1.1,
    maxWidth: w * 0.76,
    minSize: 7.2,
    spacing: 0.15,
    alpha,
  });
}

/**
 * Кнопка: золотая (plate_active), тёмная (plate), опасная (красная, векторная).
 * selected — выбранный пункт (золотая), hover — подсветка мышью, pulse — пульс стрелок.
 */
export function drawButton(
  ctx,
  ui,
  x,
  y,
  w,
  h,
  label,
  { kind = 'gold', selected = false, hover = false, pulse = 0, size = 10.5, alpha = 1, disabled = false } = {}
) {
  ctx.save();
  ctx.globalAlpha *= alpha * (disabled ? 0.55 : 1);
  const useGold = kind === 'gold' || selected;
  if (kind === 'danger') {
    roundRectPath(ctx, x, y + 1.2, w, h, Math.min(5, h * 0.28));
    ctx.fillStyle = 'rgba(6, 3, 6, 0.72)';
    ctx.fill();
    roundRectPath(ctx, x, y, w, h, Math.min(5, h * 0.28));
    if (hover) {
      ctx.shadowColor = 'rgba(255, 120, 70, 0.75)';
      ctx.shadowBlur = 8;
    }
    ctx.fillStyle = lin(ctx, 0, y, 0, y + h, [
      [0, hover ? '#f06a43' : '#d84b2c'],
      [0.46, '#b0321f'],
      [1, '#6d1c16'],
    ]);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = hover ? 'rgba(255, 236, 190, 0.95)' : 'rgba(255, 190, 110, 0.68)';
    ctx.stroke();
    roundRectPath(ctx, x + 1.3, y + 1.3, w - 2.6, h - 2.6, Math.min(4, h * 0.24));
    ctx.lineWidth = 0.7;
    ctx.strokeStyle = 'rgba(255, 220, 170, 0.16)';
    ctx.stroke();
    // заклёпки
    for (const [rx, ry] of [
      [x + 4.6, y + h / 2],
      [x + w - 4.6, y + h / 2],
    ]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 1.15, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 218, 150, 0.82)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(48, 16, 12, 0.9)';
      ctx.lineWidth = 0.55;
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255, 240, 200, 0.22)';
    ctx.fillRect(x + 8, y + 1.6, w - 16, 1.1);
    drawText(ctx, label, x + w / 2, y + h * 0.665, {
      size,
      family: 'display',
      italic: true,
      color: '#fff1d6',
      align: 'center',
      shadow: true,
      shadowColor: 'rgba(40, 10, 8, 0.85)',
      shadowX: 0.8,
      shadowY: 1.1,
      maxWidth: w * 0.8,
      minSize: 7,
      spacing: 0.15,
    });
  } else {
    drawPlate(ctx, ui, x, y, w, h, { active: useGold, hover, pulse: useGold ? pulse : 0, alpha: 1 });
    drawText(ctx, label, x + w / 2, y + h * 0.665, {
      size,
      family: 'display',
      italic: true,
      color: useGold ? PALETTE.inkText : '#ffe8c4',
      align: 'center',
      shadow: !useGold,
      shadowColor: 'rgba(8, 4, 6, 0.82)',
      shadowX: 0.8,
      shadowY: 1.1,
      maxWidth: w * (useGold ? 0.74 : 0.8),
      minSize: 7,
      spacing: 0.15,
    });
  }
  ctx.restore();
}

/** Тёмная металлическая панель с рамкой, бликом и заклёпками. */
export function drawPanel(
  ctx,
  x,
  y,
  w,
  h,
  {
    r = 4,
    alpha = 1,
    accent = true,
    rivets = true,
    fillTop = 'rgba(26, 14, 22, 0.94)',
    fillBottom = 'rgba(10, 6, 11, 0.96)',
    border = 'rgba(255, 170, 80, 0.36)',
  } = {}
) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  // мягкая тень под панелью
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.62)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 5;
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = 'rgba(8, 4, 8, 0.9)';
  ctx.fill();
  ctx.restore();
  // заливка
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = lin(ctx, 0, y, 0, y + h, [
    [0, fillTop],
    [0.55, 'rgba(17, 9, 15, 0.95)'],
    [1, fillBottom],
  ]);
  ctx.fill();
  // верхний глянец и лёгкая диагональная насечка
  ctx.save();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.clip();
  const gloss = ctx.createLinearGradient(0, y, 0, y + Math.min(34, h * 0.5));
  gloss.addColorStop(0, 'rgba(255, 224, 180, 0.10)');
  gloss.addColorStop(1, 'rgba(255, 224, 180, 0)');
  ctx.fillStyle = gloss;
  ctx.fillRect(x, y, w, Math.min(34, h * 0.5));
  ctx.globalAlpha *= 0.045;
  ctx.strokeStyle = '#ffd9a0';
  ctx.lineWidth = 1;
  for (let i = -h; i < w; i += 9) {
    ctx.beginPath();
    ctx.moveTo(x + i, y + h);
    ctx.lineTo(x + i + h, y);
    ctx.stroke();
  }
  ctx.restore();
  // рамка
  roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r);
  ctx.lineWidth = 1;
  ctx.strokeStyle = border;
  ctx.stroke();
  roundRectPath(ctx, x + 1.7, y + 1.7, w - 3.4, h - 3.4, Math.max(0, r - 1));
  ctx.lineWidth = 0.65;
  ctx.strokeStyle = 'rgba(255, 232, 195, 0.08)';
  ctx.stroke();
  // золотая насечка слева
  if (accent && h > 36) {
    const ag = ctx.createLinearGradient(0, y + 10, 0, y + h - 10);
    ag.addColorStop(0, 'rgba(255, 193, 55, 0)');
    ag.addColorStop(0.25, 'rgba(255, 193, 55, 0.75)');
    ag.addColorStop(0.75, 'rgba(255, 193, 55, 0.75)');
    ag.addColorStop(1, 'rgba(255, 193, 55, 0)');
    ctx.fillStyle = ag;
    ctx.fillRect(x + 1.4, y + 10, 1.8, h - 20);
  }
  // заклёпки по углам
  if (rivets && w > 60 && h > 34) {
    for (const [bx, by] of [
      [x + 6.2, y + 6.2],
      [x + w - 6.2, y + 6.2],
      [x + 6.2, y + h - 6.2],
      [x + w - 6.2, y + h - 6.2],
    ]) {
      ctx.beginPath();
      ctx.arc(bx, by, 1.45, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 208, 140, 0.62)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(bx, by, 1.45, 0, Math.PI * 2);
      ctx.lineWidth = 0.6;
      ctx.strokeStyle = 'rgba(40, 20, 14, 0.85)';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(bx - 0.35, by - 0.35, 0.55, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 248, 225, 0.75)';
      ctx.fill();
    }
  }
  ctx.restore();
}

// ---------- Полосы, переключатели, стрелки, клавиши ----------

/**
 * Шкала: либо сегментная (segments > 0), либо сплошная с насечками (ticks).
 * value01 — 0..1.
 */
export function drawBar(
  ctx,
  x,
  y,
  w,
  h,
  value01,
  { segments = 0, ticks = 0, color = 'gold', track = PALETTE.track, alpha = 1, glow = true } = {}
) {
  const v = clamp(Number.isFinite(value01) ? value01 : 0, 0, 1);
  ctx.save();
  ctx.globalAlpha *= alpha;
  if (segments > 0) {
    const gap = 1.8;
    const sw = (w - gap * (segments - 1)) / segments;
    const filled = Math.round(v * segments);
    for (let i = 0; i < segments; i++) {
      const sx = x + i * (sw + gap);
      roundRectPath(ctx, sx, y, sw, h, 1.2);
      if (i < filled) {
        ctx.fillStyle =
          color === 'lime'
            ? lin(ctx, 0, y, 0, y + h, [
                [0, '#dcf6a8'],
                [0.5, '#b5e779'],
                [1, '#6f9c42'],
              ])
            : lin(ctx, 0, y, 0, y + h, [
                [0, '#ffe38a'],
                [0.48, '#ffc137'],
                [1, '#d17b1f'],
              ]);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 250, 220, 0.4)';
        ctx.fillRect(sx + 0.8, y + 0.9, sw - 1.6, 1);
      } else {
        ctx.fillStyle = track;
        ctx.fill();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
        ctx.fillRect(sx + 0.8, y + 0.9, sw - 1.6, h - 1.8);
      }
    }
    return;
  }
  const r = Math.min(h / 2, 2.6);
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = track;
  ctx.fill();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
  const fw = Math.max(0, w * v);
  if (fw > 1) {
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.clip();
    if (glow) {
      ctx.shadowColor = 'rgba(255, 168, 48, 0.8)';
      ctx.shadowBlur = 4;
    }
    roundRectPath(ctx, x, y, fw, h, r);
    ctx.fillStyle =
      color === 'lime'
        ? lin(ctx, 0, y, 0, y + h, [
            [0, '#e2f9b4'],
            [0.5, '#b5e779'],
            [1, '#6f9c42'],
          ])
        : lin(ctx, 0, y, 0, y + h, [
            [0, '#ffe58c'],
            [0.45, '#ffc137'],
            [1, '#d47d1f'],
          ]);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255, 251, 225, 0.38)';
    ctx.fillRect(x + 1.2, y + 1, Math.max(0, fw - 2.4), 1.15);
    ctx.restore();
  }
  if (ticks > 0) {
    for (let i = 1; i < ticks; i++) {
      ctx.fillStyle = 'rgba(9, 5, 8, 0.66)';
      ctx.fillRect(x + (w * i) / ticks - 0.45, y + 1, 0.9, h - 2);
    }
  }
  roundRectPath(ctx, x, y, w, h, r);
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = 'rgba(255, 208, 145, 0.3)';
  ctx.stroke();
  ctx.restore();
}

export function drawSwitch(ctx, x, y, on, { hover = false, w = 34, h = 16 } = {}) {
  ctx.save();
  const r = h / 2;
  roundRectPath(ctx, x, y, w, h, r);
  if (on) {
    ctx.save();
    if (hover) {
      ctx.shadowColor = 'rgba(255, 193, 55, 0.8)';
      ctx.shadowBlur = 7;
    }
    ctx.fillStyle = lin(ctx, 0, y, 0, y + h, [
      [0, '#ffe58a'],
      [0.5, '#ffc137'],
      [1, '#c9761c'],
    ]);
    ctx.fill();
    ctx.restore();
  } else {
    ctx.fillStyle = lin(ctx, 0, y, 0, y + h, [
      [0, '#3a252b'],
      [1, '#1a1015'],
    ]);
    ctx.fill();
  }
  roundRectPath(ctx, x, y, w, h, r);
  ctx.lineWidth = 1;
  ctx.strokeStyle = on ? 'rgba(255, 238, 190, 0.8)' : hover ? 'rgba(255, 208, 140, 0.6)' : 'rgba(255, 190, 120, 0.34)';
  ctx.stroke();
  if (on) {
    ctx.fillStyle = 'rgba(255, 250, 220, 0.35)';
    ctx.fillRect(x + 4, y + 1.4, w - 8, 1.1);
  }
  const kx = on ? x + w - r : x + r;
  ctx.beginPath();
  ctx.arc(kx, y + h / 2, r - 2.2, 0, Math.PI * 2);
  ctx.fillStyle = on
    ? lin(ctx, 0, y, 0, y + h, [
        [0, '#fff8e6'],
        [0.55, '#ffe3ab'],
        [1, '#e2a55f'],
      ])
    : lin(ctx, 0, y, 0, y + h, [
        [0, '#dcb797'],
        [1, '#9b7a66'],
      ]);
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(24, 12, 12, 0.8)';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(kx - 1.1, y + h / 2 - 1.3, 1.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 240, 0.45)';
  ctx.fill();
  ctx.restore();
}

export function drawChevron(ctx, cx, cy, size, dir, color, lineWidth = 2) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (dir === 'down') {
    ctx.moveTo(cx - size * 0.62, cy - size * 0.3);
    ctx.lineTo(cx, cy + size * 0.34);
    ctx.lineTo(cx + size * 0.62, cy - size * 0.3);
  } else if (dir === 'up') {
    ctx.moveTo(cx - size * 0.62, cy + size * 0.3);
    ctx.lineTo(cx, cy - size * 0.34);
    ctx.lineTo(cx + size * 0.62, cy + size * 0.3);
  } else {
    const s = dir < 0 ? -1 : 1;
    ctx.moveTo(cx - s * size * 0.36, cy - size * 0.6);
    ctx.lineTo(cx + s * size * 0.36, cy);
    ctx.lineTo(cx - s * size * 0.36, cy + size * 0.6);
  }
  ctx.stroke();
  ctx.restore();
}

/** Квадратная кнопка-стрелка (гараж, слайдеры настроек). */
export function drawChevronButton(
  ctx,
  x,
  y,
  w,
  h,
  dir,
  { hover = false, pulse = 0, size = null, glow = false, r = null } = {}
) {
  ctx.save();
  const radius = r == null ? Math.min(4.4, h * 0.28) : r;
  roundRectPath(ctx, x, y + 1.1, w, h, radius);
  ctx.fillStyle = 'rgba(6, 3, 6, 0.62)';
  ctx.fill();
  roundRectPath(ctx, x, y, w, h, radius);
  if (hover) {
    ctx.shadowColor = 'rgba(255, 190, 80, 0.75)';
    ctx.shadowBlur = 9;
    ctx.fillStyle = lin(ctx, 0, y, 0, y + h, [
      [0, '#ffe88f'],
      [0.48, '#ffc137'],
      [1, '#d07a1e'],
    ]);
  } else {
    if (glow) {
      ctx.shadowColor = 'rgba(255, 180, 70, 0.55)';
      ctx.shadowBlur = 4 + 5 * pulse;
    }
    ctx.fillStyle = lin(ctx, 0, y, 0, y + h, [
      [0, 'rgba(56, 33, 34, 0.96)'],
      [0.55, 'rgba(31, 19, 23, 0.96)'],
      [1, 'rgba(15, 9, 12, 0.96)'],
    ]);
  }
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, radius);
  ctx.lineWidth = 1;
  ctx.strokeStyle = hover ? 'rgba(255, 244, 200, 0.95)' : 'rgba(255, 182, 92, 0.42)';
  ctx.stroke();
  if (!hover) {
    ctx.fillStyle = 'rgba(255, 232, 195, 0.1)';
    ctx.fillRect(x + 2.2, y + 1.4, w - 4.4, 1.1);
  }
  const cs = size == null ? Math.min(w, h) * 0.33 : size;
  drawChevron(ctx, x + w / 2, y + h / 2, cs, dir, hover ? '#33140c' : '#ffc137', Math.max(1.7, cs * 0.34));
  ctx.restore();
}

/** Клавиша-кнопка для экрана «Управление». Возвращает ширину. */
export function drawKeycap(ctx, x, cy, label, { h = 13, size = 7.2, minW = 14, active = false } = {}) {
  ctx.save();
  setFont(ctx, { size, family: 'ui', weight: 700 });
  const tw = ctx.measureText(String(label)).width;
  const w = Math.max(minW, tw + 8);
  const y = cy - h / 2;
  roundRectPath(ctx, x, y + 1.3, w, h, 2.4);
  ctx.fillStyle = 'rgba(5, 3, 5, 0.8)';
  ctx.fill();
  roundRectPath(ctx, x, y, w, h, 2.4);
  ctx.fillStyle = active
    ? lin(ctx, 0, y, 0, y + h, [
        [0, '#ffe88f'],
        [0.5, '#ffc137'],
        [1, '#d07a1e'],
      ])
    : lin(ctx, 0, y, 0, y + h, [
        [0, '#493033'],
        [0.5, '#2a1a1f'],
        [1, '#150d11'],
      ]);
  ctx.fill();
  roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 2.2);
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = active ? 'rgba(60, 24, 10, 0.9)' : 'rgba(255, 190, 110, 0.58)';
  ctx.stroke();
  ctx.fillStyle = active ? 'rgba(255, 250, 220, 0.35)' : 'rgba(255, 235, 200, 0.16)';
  ctx.fillRect(x + 2.2, y + 1.2, w - 4.4, 1);
  drawText(ctx, label, x + w / 2, cy + size * 0.36, {
    size,
    family: 'ui',
    weight: 700,
    color: active ? PALETTE.inkText : '#ffe9c8',
    align: 'center',
    shadow: !active,
    shadowColor: 'rgba(0, 0, 0, 0.78)',
    shadowX: 0.6,
    shadowY: 1,
    spacing: 0.1,
  });
  ctx.restore();
  return w;
}

/** Полоса «опасной» жёлто-чёрной разметки. */
export function drawHazard(ctx, x, y, w, h, { alpha = 0.6, step = 5, colorA = '#ffc137', colorB = '#1a1014' } = {}) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = colorB;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = colorA;
  const period = step * 2;
  for (let i = -h; i < w + h; i += period) {
    ctx.beginPath();
    ctx.moveTo(x + i, y + h);
    ctx.lineTo(x + i + h, y);
    ctx.lineTo(x + i + h + step, y);
    ctx.lineTo(x + i + step, y + h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Логотип с мягким свечением; при отсутствии картинки — текстовая заглушка. */
export function drawLogo(ctx, ui, x, y, w, h, now = 0, { glow = true, alpha = 1 } = {}) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  const img = ui?.logo;
  const pulse = 0.5 + 0.5 * Math.sin(now * 0.0022);
  if (glow) {
    const g = ctx.createRadialGradient(x + w / 2, y + h * 0.52, 2, x + w / 2, y + h * 0.52, w * 0.72);
    g.addColorStop(0, `rgba(255, 132, 48, ${0.2 + 0.1 * pulse})`);
    g.addColorStop(0.55, 'rgba(255, 90, 40, 0.08)');
    g.addColorStop(1, 'rgba(255, 90, 40, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - w * 0.3, y - h * 0.25, w * 1.6, h * 1.5);
  }
  if (img && img.naturalWidth > 0) {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.drawImage(img, x, y, w, h);
    ctx.restore();
  } else {
    drawText(ctx, 'RETRO', x + w / 2, y + h * 0.44, {
      size: w * 0.24,
      family: 'display',
      italic: true,
      color: PALETTE.cream,
      align: 'center',
      stroke: '#2a0e0b',
      strokeWidth: 2.4,
    });
    drawText(ctx, 'MADNESS', x + w / 2, y + h * 0.72, {
      size: w * 0.19,
      family: 'display',
      italic: true,
      color: PALETTE.red,
      align: 'center',
      stroke: '#2a0e0b',
      strokeWidth: 2.2,
    });
  }
  ctx.restore();
}

// ---------- Иконки оружия (вектор, рисуются кодом) ----------

function iconShape(ctx, pts, fill, stroke = '#1c1215', lw = 1.3) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }
}

function iconRect(ctx, x, y, w, h, r, fill, stroke = '#1c1215', lw = 1.2) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

/**
 * Рисует иконку оружия в локальных координатах (центр 0,0; поле примерно 68×44).
 * Вызывается из drawWeaponBadge; экспортируется для тестов/превью.
 */
export function drawWeaponIcon(ctx, key, now = 0) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (key === 'shotgun') {
    ctx.save();
    ctx.rotate(-0.14);
    // приклад
    iconShape(
      ctx,
      [
        [-34, 3],
        [-20, -6],
        [-12, -3.5],
        [-12, 4.5],
        [-28, 11],
        [-34, 10],
      ],
      lin(ctx, -34, 0, -14, 8, [
        [0, '#d18a4a'],
        [0.45, '#a2602f'],
        [1, '#65391f'],
      ])
    );
    iconRect(ctx, -35, 2.4, 3, 9, 1.2, '#2b1e21', '#1c1215', 1);
    ctx.strokeStyle = 'rgba(70, 32, 14, 0.55)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-31, 6);
    ctx.lineTo(-16, 0);
    ctx.moveTo(-30, 9);
    ctx.lineTo(-17, 4);
    ctx.stroke();
    // колодка
    iconRect(
      ctx,
      -14,
      -6.5,
      13,
      13,
      2,
      lin(ctx, 0, -7, 0, 7, [
        [0, '#b09a84'],
        [0.4, '#6f5b55'],
        [1, '#372b30'],
      ])
    );
    // два ствола
    for (const by of [-5.6, -0.6]) {
      iconRect(
        ctx,
        -3,
        by,
        31,
        5,
        1.4,
        lin(ctx, 0, by, 0, by + 5, [
          [0, '#d9c7b0'],
          [0.35, '#8f7a6c'],
          [1, '#3b3034'],
        ])
      );
      ctx.strokeStyle = 'rgba(255, 240, 210, 0.45)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(0, by + 1);
      ctx.lineTo(26, by + 1);
      ctx.stroke();
    }
    // дульный срез
    iconRect(
      ctx,
      27,
      -6.6,
      5.5,
      12.2,
      1.5,
      lin(ctx, 0, -7, 0, 6, [
        [0, '#ffd765'],
        [0.5, '#d18a2a'],
        [1, '#7b4a1c'],
      ])
    );
    for (const my of [-3.1, 1.9]) {
      ctx.beginPath();
      ctx.ellipse(30.2, my, 1.1, 1.7, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#150d10';
      ctx.fill();
    }
    // цевьё
    iconRect(
      ctx,
      6,
      1,
      15,
      7,
      2.4,
      lin(ctx, 0, 1, 0, 8, [
        [0, '#d38c4c'],
        [0.5, '#9a5a2c'],
        [1, '#5d351c'],
      ])
    );
    ctx.strokeStyle = 'rgba(60, 28, 14, 0.65)';
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(9 + i * 3.4, 2.2);
      ctx.lineTo(9 + i * 3.4, 6.8);
      ctx.stroke();
    }
    // спусковая скоба
    ctx.strokeStyle = '#2a1d20';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(-4, 7.2, 3.6, 0.15, Math.PI * 0.95);
    ctx.stroke();
    // патрон на прикладе
    iconRect(
      ctx,
      -25,
      -5.4,
      5.4,
      10.5,
      2,
      lin(ctx, -25, 0, -19.6, 0, [
        [0, '#ff7b4a'],
        [0.5, '#d43a26'],
        [1, '#8c1f18'],
      ])
    );
    iconRect(ctx, -25, 1.2, 5.4, 3.8, 1.2, '#ffcf5c', '#4a2a12', 0.7);
    ctx.restore();
  } else if (key === 'rocket') {
    ctx.save();
    ctx.rotate(-0.16);
    // пламя (анимированное)
    const flick = 0.5 + 0.5 * Math.sin(now * 0.011);
    const fl = 6 + 3 * flick;
    iconShape(
      ctx,
      [
        [-27, -3.3],
        [-27 - fl, 0],
        [-27, 3.3],
        [-24, 1.6],
        [-24, -1.6],
      ],
      lin(ctx, -27 - fl, 0, -25, 0, [
        [0, 'rgba(255, 94, 40, 0)'],
        [0.45, '#ff5931'],
        [1, '#ffd765'],
      ]),
      null
    );
    iconShape(
      ctx,
      [
        [-27, -1.7],
        [-27 - fl * 0.6, 0],
        [-27, 1.7],
      ],
      '#ffe28a',
      null
    );
    // задний срез
    iconRect(ctx, -29, -9, 4, 14, 1.5, '#2d2226');
    // труба
    iconRect(
      ctx,
      -26,
      -8.5,
      34,
      12,
      2.8,
      lin(ctx, 0, -9, 0, 4, [
        [0, '#a8906f'],
        [0.4, '#6f5c46'],
        [1, '#352c25'],
      ])
    );
    for (const bx of [-22, -3.2]) {
      iconRect(
        ctx,
        bx,
        -8.8,
        4.6,
        12.6,
        1.6,
        lin(ctx, 0, -9, 0, 4, [
          [0, '#ffe38a'],
          [0.5, '#ffc137'],
          [1, '#b96c1a'],
        ])
      );
    }
    // передний срез
    iconRect(ctx, 7, -10, 4.2, 15, 1.6, '#2d2226');
    // боеголовка
    iconShape(
      ctx,
      [
        [10, -8],
        [20, -6],
        [27.5, -1.8],
        [27.5, 1.8],
        [20, 5.4],
        [10, 7],
      ],
      lin(ctx, 10, -8, 10, 7, [
        [0, '#ff9a55'],
        [0.4, '#ff5931'],
        [1, '#a5241b'],
      ])
    );
    iconShape(
      ctx,
      [
        [21, -4.6],
        [28, -1.6],
        [28, 1.6],
        [21, 3.6],
      ],
      lin(ctx, 21, -4, 21, 4, [
        [0, '#ffe38a'],
        [0.5, '#ffc137'],
        [1, '#c47a1e'],
      ])
    );
    ctx.strokeStyle = 'rgba(255, 240, 205, 0.5)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-24, -6);
    ctx.lineTo(-3, -6);
    ctx.stroke();
    // прицел
    iconRect(ctx, -15, -13, 10, 4.4, 1.3, '#382a2d');
    ctx.fillStyle = '#ffd765';
    ctx.fillRect(-7.5, -12.4, 2.2, 3);
    // рукоять
    iconRect(
      ctx,
      -11,
      3,
      5,
      12,
      1.8,
      lin(ctx, 0, 3, 0, 15, [
        [0, '#5a3a30'],
        [1, '#2b1c1d'],
      ])
    );
    ctx.strokeStyle = '#2a1d20';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(-6.5, 10, 4.2, 0.05, Math.PI * 0.85);
    ctx.stroke();
    ctx.restore();
  } else if (key === 'mines') {
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.006);
    // шипы
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.15;
      const bx = Math.cos(a) * 17;
      const by = 2 + Math.sin(a) * 10;
      const tx = Math.cos(a) * 32;
      const ty = 2 + Math.sin(a) * 19;
      const nx = Math.cos(a + Math.PI / 2);
      const ny = Math.sin(a + Math.PI / 2);
      iconShape(
        ctx,
        [
          [bx + nx * 3.6, by + ny * 2.6],
          [tx, ty],
          [bx - nx * 3.6, by - ny * 2.6],
        ],
        lin(ctx, tx, ty, bx, by, [
          [0, '#e8d2ae'],
          [0.4, '#8a6f5b'],
          [1, '#3a2c2e'],
        ]),
        '#1c1215',
        1.1
      );
    }
    // корпус
    ctx.beginPath();
    ctx.ellipse(0, 2, 20, 12.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = rad(ctx, -6, -2, 2, 24, [
      [0, '#b49a78'],
      [0.45, '#6b5750'],
      [1, '#2e2428'],
    ]);
    ctx.fill();
    ctx.strokeStyle = '#1c1215';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // предупреждающий обод
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, 2, 16.8, 9.8, 0, 0, Math.PI * 2);
    ctx.clip();
    for (let i = 0; i < 12; i++) {
      const a0 = (i / 12) * Math.PI * 2;
      ctx.beginPath();
      ctx.ellipse(0, 2, 15.2, 8.6, 0, a0, a0 + Math.PI / 12);
      ctx.strokeStyle = i % 2 ? '#ffc137' : '#1a1014';
      ctx.lineWidth = 2.6;
      ctx.stroke();
    }
    ctx.restore();
    // нажимная пластина
    ctx.beginPath();
    ctx.ellipse(0, 2, 11.6, 6.8, 0, 0, Math.PI * 2);
    ctx.fillStyle = rad(ctx, -3, 0, 1, 13, [
      [0, '#ff9a55'],
      [0.45, '#ff5931'],
      [1, '#8e211a'],
    ]);
    ctx.fill();
    ctx.strokeStyle = '#1c1215';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 245, 210, 0.55)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.ellipse(0, 2, 8.6, 4.8, 0, Math.PI * 1.05, Math.PI * 1.75);
    ctx.stroke();
    // центральный грибок
    ctx.beginPath();
    ctx.arc(0, 2, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = lin(ctx, 0, -1, 0, 4, [
      [0, '#fff0b0'],
      [0.5, '#ffc137'],
      [1, '#b96c1a'],
    ]);
    ctx.fill();
    ctx.strokeStyle = '#2a180f';
    ctx.lineWidth = 0.9;
    ctx.stroke();
    // заклёпки
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.4;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * 15.2, 2 + Math.sin(a) * 8.8, 1.05, 0, Math.PI * 2);
      ctx.fillStyle = '#ffe1a0';
      ctx.fill();
      ctx.strokeStyle = '#3a2418';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }
    // антенна с мигающим светодиодом
    ctx.strokeStyle = '#1c1215';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(9, -8);
    ctx.lineTo(14, -13);
    ctx.stroke();
    ctx.strokeStyle = '#b98a55';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(9, -8);
    ctx.lineTo(14, -13);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(15, -14, 4, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 110, 60, ${0.25 + 0.4 * pulse})`;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(15, -14, 2.1, 0, Math.PI * 2);
    ctx.fillStyle = '#ff5931';
    ctx.fill();
    ctx.strokeStyle = '#2a1310';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(14.3, -14.7, 0.7, 0, Math.PI * 2);
    ctx.fillStyle = '#fff0d0';
    ctx.fill();
  } else {
    // Пулемёт (и ключ по умолчанию)
    ctx.save();
    ctx.rotate(-0.09);
    // приклад
    iconShape(
      ctx,
      [
        [-33, 2.5],
        [-22, -3],
        [-21, 7],
        [-30, 11.5],
        [-34, 10],
      ],
      lin(ctx, -34, 0, -20, 10, [
        [0, '#c17a3f'],
        [0.5, '#95552b'],
        [1, '#5e3420'],
      ])
    );
    ctx.strokeStyle = 'rgba(60, 28, 14, 0.55)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-31, 6);
    ctx.lineTo(-23, 2.5);
    ctx.moveTo(-31, 8.5);
    ctx.lineTo(-24, 5.5);
    ctx.stroke();
    // ствольная коробка
    iconRect(
      ctx,
      -23,
      -5.5,
      31,
      11,
      2.2,
      lin(ctx, 0, -6, 0, 6, [
        [0, '#b7a089'],
        [0.35, '#7d675c'],
        [1, '#3c3034'],
      ]),
      '#1c1215',
      1.3
    );
    iconRect(ctx, -18, -8, 24, 3.2, 1.2, '#392b2f', '#1c1215', 1);
    for (const rx of [-17, -10, -3]) {
      ctx.beginPath();
      ctx.arc(rx, -0.5, 1.1, 0, Math.PI * 2);
      ctx.fillStyle = '#ffcf76';
      ctx.fill();
      ctx.strokeStyle = '#3a2418';
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }
    // кожух ствола
    iconRect(
      ctx,
      7,
      -4.5,
      15,
      7,
      1.4,
      lin(ctx, 0, -5, 0, 3, [
        [0, '#8d7868'],
        [0.5, '#5b4a48'],
        [1, '#2c2226'],
      ])
    );
    for (let i = 0; i < 3; i++) {
      iconRect(ctx, 10.5 + i * 3.6, -2.9, 2.2, 3.8, 1, '#1d1216', null, 0);
    }
    // ствол
    iconRect(
      ctx,
      21,
      -2.2,
      9,
      3.2,
      1,
      lin(ctx, 0, -3, 0, 2, [
        [0, '#d8c4ac'],
        [1, '#5c4a48'],
      ]),
      '#1c1215',
      1
    );
    // дульный тормоз
    iconRect(
      ctx,
      29,
      -3.6,
      4.4,
      6,
      1.1,
      lin(ctx, 0, -4, 0, 3, [
        [0, '#ffe38a'],
        [0.5, '#ffc137'],
        [1, '#b96c1a'],
      ])
    );
    // передняя рукоять
    iconRect(ctx, 16, 2, 3.8, 7.5, 1.5, '#3b2b2e');
    // короб с лентой
    iconRect(
      ctx,
      -17,
      5.2,
      14,
      11.5,
      2,
      lin(ctx, 0, 5, 0, 17, [
        [0, '#8b8244'],
        [0.45, '#5d5a31'],
        [1, '#33321d'],
      ]),
      '#1c1215',
      1.3
    );
    for (let i = 0; i < 3; i++) {
      const bx = -15 + i * 4.2;
      iconRect(
        ctx,
        bx,
        2.2,
        2.4,
        5,
        1.1,
        lin(ctx, 0, 2, 0, 7, [
          [0, '#fff0b0'],
          [0.5, '#ffd05a'],
          [1, '#b97a22'],
        ]),
        '#3a2418',
        0.7
      );
    }
    ctx.strokeStyle = 'rgba(255, 240, 205, 0.45)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-20, -4.3);
    ctx.lineTo(4, -4.3);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

/** Рамка-бейдж с иконкой оружия для экрана «Оружейная». */
export function drawWeaponBadge(ctx, key, x, y, w, h, now = 0) {
  ctx.save();
  const pulse = 0.5 + 0.5 * Math.sin(now * 0.0024);
  roundRectPath(ctx, x, y + 1.4, w, h, 4);
  ctx.fillStyle = 'rgba(5, 3, 6, 0.6)';
  ctx.fill();
  roundRectPath(ctx, x, y, w, h, 4);
  ctx.fillStyle = lin(ctx, 0, y, 0, y + h, [
    [0, '#301c1e'],
    [0.55, '#1c1115'],
    [1, '#0e080b'],
  ]);
  ctx.fill();
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 4);
  ctx.clip();
  const rg = ctx.createRadialGradient(x + w / 2, y + h * 0.52, 2, x + w / 2, y + h * 0.52, w * 0.64);
  rg.addColorStop(0, `rgba(255, 152, 60, ${0.24 + 0.08 * pulse})`);
  rg.addColorStop(0.55, 'rgba(255, 90, 40, 0.09)');
  rg.addColorStop(1, 'rgba(255, 90, 40, 0)');
  ctx.fillStyle = rg;
  ctx.fillRect(x, y, w, h);
  // диагональная насечка
  ctx.globalAlpha *= 0.09;
  ctx.strokeStyle = '#ffd9a0';
  ctx.lineWidth = 1;
  for (let i = -h; i < w; i += 8) {
    ctx.beginPath();
    ctx.moveTo(x + i, y + h);
    ctx.lineTo(x + i + h, y);
    ctx.stroke();
  }
  ctx.globalAlpha /= 0.09;
  // предупреждающая полоса снизу
  drawHazard(ctx, x, y + h - 5, w, 5, { alpha: 0.62, step: 4.5 });
  ctx.restore();
  roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 4);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 186, 98, 0.62)';
  ctx.stroke();
  roundRectPath(ctx, x + 1.6, y + 1.6, w - 3.2, h - 3.2, 3);
  ctx.lineWidth = 0.65;
  ctx.strokeStyle = 'rgba(255, 236, 200, 0.12)';
  ctx.stroke();
  // заклёпки в верхних углах
  for (const [bx, by] of [
    [x + 4.6, y + 4.6],
    [x + w - 4.6, y + 4.6],
  ]) {
    ctx.beginPath();
    ctx.arc(bx, by, 1.15, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 214, 150, 0.75)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(40, 20, 14, 0.85)';
    ctx.lineWidth = 0.55;
    ctx.stroke();
  }
  // сама иконка
  const scale = Math.min((w - 10) / 68, (h - 10) / 44);
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2 - 2);
  ctx.scale(scale, scale);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 2;
  drawWeaponIcon(ctx, key, now);
  ctx.restore();
  ctx.restore();
}
