// Математика трассы. Машины живут в «координатах трассы»: d — пройденный путь
// вдоль осевой линии, x — боковое смещение (положительное — вправо).
// Мир — обычная плоскость XY (Z вверх), поэтому все объекты легко проецировать
// ортографической изометрической камерой, как в Rock n' Roll Racing.

export const ISO = {
  offset: [9.6, -12.8, 20],
  zoom: 8.1,
  halfW: 213,
  halfH: 120,
  // Базис камеры (совпадает с lookAt в рендерере)
  right: [0.8, 0.6, 0],
  up: [-0.46822, 0.6243, 0.6243],
  forward: [-0.37458, 0.49944, -0.78037],
};

const { atan2, sin, cos, hypot } = Math;

export class TrackPath {
  constructor(route) {
    if (!Array.isArray(route) || route.length < 3) throw new Error('Маршрут трассы слишком короткий');
    this.points = route.map(([x, y]) => [Number(x), Number(y)]);
    this.n = this.points.length;
    this.dist = new Array(this.n + 1);
    this.dist[0] = 0;
    for (let i = 0; i < this.n; i++) {
      const a = this.points[i];
      const b = this.points[(i + 1) % this.n];
      this.dist[i + 1] = this.dist[i] + hypot(b[0] - a[0], b[1] - a[1]);
    }
    this.length = this.dist[this.n];
  }

  wrap(d) {
    const L = this.length;
    return ((d % L) + L) % L;
  }

  gap(a, b) {
    const L = this.length;
    return ((((b - a + L / 2) % L) + L) % L) - L / 2;
  }

  center(d) {
    const L = this.length;
    let s = ((d % L) + L) % L;
    // бинарный поиск сегмента
    let lo = 0;
    let hi = this.n;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.dist[mid] <= s) lo = mid;
      else hi = mid;
    }
    const i = lo;
    const a = this.points[i];
    const b = this.points[(i + 1) % this.n];
    const seg = this.dist[i + 1] - this.dist[i] || 1e-9;
    const f = (s - this.dist[i]) / seg;
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }

  // Направление движения (радианы) со сглаживанием на ±2.2 единицы.
  heading(d) {
    const [ax, ay] = this.center(d - 2.2);
    const [bx, by] = this.center(d + 2.2);
    return atan2(by - ay, bx - ax);
  }

  // Кривизна: положительная — поворот влево (против часовой), отрицательная — вправо.
  curve(d) {
    return sin(this.heading(d + 7) - this.heading(d)) / 7;
  }

  // Мировая точка на трассе: d + боковое смещение x.
  loc(d, x = 0) {
    const [ax, ay] = this.center(d);
    const r = this.heading(d);
    return [ax + x * sin(r), ay - x * cos(r)];
  }

  // Обратная проекция: мировая точка -> (d, x) (нужна для мин и эффектов).
  locate(x, y) {
    let best = 0;
    let bestD = 1e9;
    for (let i = 0; i < this.n; i++) {
      const a = this.points[i];
      const b = this.points[(i + 1) % this.n];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy || 1e-9;
      let t = ((x - a[0]) * dx + (y - a[1]) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const px = a[0] + dx * t;
      const py = a[1] + dy * t;
      const dd = (px - x) * (px - x) + (py - y) * (py - y);
      if (dd < bestD) {
        bestD = dd;
        best = this.dist[i] + (this.dist[i + 1] - this.dist[i]) * t;
      }
    }
    const r = this.heading(best);
    const [cx, cy] = this.center(best);
    const lateral = (x - cx) * sin(r) - (y - cy) * cos(r);
    return { d: best, x: lateral, dist: Math.sqrt(bestD) };
  }
}

// Перевод мировой точки в виртуальные пиксели UI (426×240) для текущей цели камеры.
export function isoScreen(x, y, z, target, out = [0, 0]) {
  const dx = x - target[0];
  const dy = y - target[1];
  const zz = (z || 0) - (target[2] || 0);
  out[0] = ISO.halfW + ISO.zoom * (ISO.right[0] * dx + ISO.right[1] * dy);
  out[1] =
    ISO.halfH -
    ISO.zoom * (ISO.up[0] * dx + ISO.up[1] * dy + ISO.up[2] * zz);
  return out;
}

// Точка на трассе в экранных координатах (для HUD/эффектов).
export function trackScreen(track, d, x, z, target, out = [0, 0]) {
  const [wx, wy] = track.loc(d, x);
  return isoScreen(wx, wy, z, target, out);
}

// Нормализация маршрута в прямоугольник миникарты.
export function buildMinimap(route, width, height, pad = 4) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of route) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const w = maxX - minX || 1;
  const h = maxY - minY || 1;
  const scale = Math.min((width - pad * 2) / w, (height - pad * 2) / h);
  const offX = (width - w * scale) / 2;
  const offY = (height - h * scale) / 2;
  return {
    w: width,
    h: height,
    scale,
    minX,
    maxX,
    minY,
    maxY,
    toMap(x, y) {
      return [offX + (x - minX) * scale, offY + (maxY - y) * scale];
    },
  };
}
