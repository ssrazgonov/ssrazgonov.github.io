// Retro Madness — данные игры, общие для интерфейса, симуляции и аудио.
// Все названия и баланс собраны в одном месте, чтобы их было удобно править.

export const RULES = {
  trackName: 'ПРОМЗОНА',
  laps: 3,
  racers: 4,
  startingCash: 500,
  hitPoints: 10,
  killPoints: 250,
  killCash: 100,
  placePoints: [1200, 850, 550, 300],
  placeCash: [550, 360, 240, 150],
  maxRecords: 8,
  respawnDelay: 1.7,
  shieldTime: 2.2,
  countdown: 3.2,
  finishDelay: 1.15,
  roadHalfWidth: 5.55,
};

// Модели машин: id модели совпадает с файлом assets/models/<model>.bin
// top — максимальная скорость (ед/с), acc — ускорение, armor — запас прочности,
// grip — боковая цепкость. В HUD скорость переводится в км/ч (v * 3.6).
export const CARS = [
  {
    key: 'raider', model: 'raider', name: 'RAIDER', ru: 'РАЗРУШИТЕЛЬ',
    top: 37, acc: 13, armor: 145, grip: 9,
    desc: 'Сбалансированный боевой внедорожник. Держит удар и не боится тарана.',
  },
  {
    key: 'wolf', model: 'wolf', name: 'WOLF', ru: 'ПЕРЕХВАТЧИК',
    top: 42, acc: 16, armor: 92, grip: 12,
    desc: 'Быстрый и вёрткий. Лёгкая броня — ставка на скорость.',
  },
  {
    key: 'ranger', model: 'ranger', name: 'RANGER', ru: 'ВНЕДОРОЖНИК',
    top: 36, acc: 14, armor: 150, grip: 9,
    desc: 'Надёжный работяга: крепкий кузов и хорошая тяга.',
  },
  {
    key: 'ember', model: 'ember', name: 'EMBER', ru: 'КУПЕ',
    top: 46, acc: 17, armor: 80, grip: 10,
    desc: 'Самый быстрый кузов в промзоне. Броня — почти бумажная.',
  },
  {
    key: 'titan', model: 'titan', name: 'TITAN', ru: 'ТЯГАЧ',
    top: 34, acc: 12, armor: 175, grip: 8,
    desc: 'Тяжёлый тягач. Максимальная броня, минимум манёвра.',
  },
  {
    key: 'havoc', model: 'havoc', name: 'HAVOC', ru: 'ХОТ-РОД',
    top: 44, acc: 18, armor: 98, grip: 11,
    desc: 'Заряженный хот-род: лучший разгон и цепкая управляемость.',
  },
  {
    key: 'riff', model: 'riff', name: 'RIFF', ru: 'ФУРГОН',
    top: 39, acc: 14, armor: 125, grip: 10,
    desc: 'Боевой фургон. Крепкая машина для тех, кто любит шум.',
  },
];

// Оружие. damage — урон одного заряда, cooldown — перезарядка в секундах,
// speed — скорость снаряда вдоль трассы, pellets — число зарядов,
// spread — боковой разброс (ед/с) для веера, kind — тип снаряда.
export const WEAPONS = [
  {
    key: 'mg', name: 'ПУЛЕМЁТ', price: 0, kind: 'bullet',
    damage: 9, cooldown: 0.16, speed: 62, pellets: 1, spread: 0, life: 1.12,
    short: 'Быстрые очереди',
    desc: 'Быстрые очереди. Надёжный темп боя на любой дистанции.',
    stats: { damage: 2, rate: 5, range: 4 },
    action: 'ОГОНЬ',
  },
  {
    key: 'shotgun', name: 'ДРОБОВИК', price: 450, kind: 'pellet',
    damage: 17, cooldown: 0.68, speed: 51, pellets: 3, spread: 7, life: 0.92,
    short: 'Три заряда веером',
    desc: 'Три дробины веером. Разносит цель в упор, но долго перезаряжается.',
    stats: { damage: 4, rate: 2, range: 2 },
    action: 'ОГОНЬ',
  },
  {
    key: 'rocket', name: 'РАКЕТА', price: 950, kind: 'rocket',
    damage: 55, cooldown: 1.28, speed: 47, pellets: 1, spread: 0, life: 1.55,
    splashDamage: 22, splashRadius: 2.6, homing: true,
    short: 'Наводится на цель',
    desc: 'Самонаводящаяся ракета. Взрыв задевает всех, кто оказался рядом.',
    stats: { damage: 5, rate: 1, range: 5 },
    action: 'ПУСК',
  },
  {
    key: 'mines', name: 'МИНЫ', price: 700, kind: 'mine',
    damage: 62, cooldown: 1.15, speed: 0, pellets: 1, spread: 0, life: 8,
    splashDamage: 28, splashRadius: 2.8,
    short: 'Оставляет заряд позади',
    desc: 'Сбрасывает мину за корму. Взрыв задевает всех, кто рядом.',
    stats: { damage: 5, rate: 2, range: 1 },
    action: 'СБРОС',
  },
];

export const MENU_ITEMS = [
  { id: 'race', label: 'БЫСТРАЯ ИГРА' },
  { id: 'garage', label: 'ГАРАЖ' },
  { id: 'shop', label: 'ОРУЖЕЙНАЯ' },
  { id: 'records', label: 'РЕЗУЛЬТАТЫ' },
  { id: 'settings', label: 'НАСТРОЙКИ' },
  { id: 'help', label: 'УПРАВЛЕНИЕ' },
];

export const SETTINGS_ROWS = [
  { key: 'music', label: 'МУЗЫКА' },
  { key: 'sfx', label: 'ЭФФЕКТЫ' },
  { key: 'crt', label: 'CRT-ЭФФЕКТ' },
  { key: 'shake', label: 'ТРЯСКА КАМЕРЫ' },
  { key: 'reset', label: 'СБРОСИТЬ ПРОГРЕСС' },
];

export const COLORS = {
  gold: '#ffc137',
  goldHot: '#ffd765',
  goldDeep: '#c47a1e',
  cream: '#ffe5bc',
  white: '#fff6e8',
  red: '#ff5931',
  redDeep: '#a82a1d',
  lime: '#b5e779',
  cyan: '#62ffff',
  ink: '#160f17',
  inkDeep: '#0e080e',
  panel: '#100814f2',
  panelSoft: '#160f17d9',
  muted: '#b98f6a',
  dark: '#140c12',
};

export function formatTime(sec) {
  if (!Number.isFinite(sec)) return '—';
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(2).padStart(5, '0')}`;
}

export function formatCash(n) {
  return '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

export function wrap(v, n) {
  return ((v % n) + n) % n;
}
