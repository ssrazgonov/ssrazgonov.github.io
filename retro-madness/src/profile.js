// Профиль игрока: деньги, очки, купленное оружие, выбранная машина и рекорды.
// Всё хранится в localStorage; при загрузке данные аккуратно валидируются.

import { CARS, WEAPONS, RULES, clamp } from './data.js';

const STORAGE_KEY = 'retro-madness.profile.v1';

export function createDefaultProfile() {
  return {
    version: 1,
    cash: RULES.startingCash,
    points: 0,
    ownedWeapons: [0],
    selectedWeapon: 0,
    selectedCar: 0,
    records: [],
    musicVolume: 0.7,
    sfxVolume: 0.8,
    crt: true,
    shake: true,
  };
}

function sanitizeRecord(rec) {
  if (!rec || typeof rec !== 'object') return null;
  const car = CARS.find((c) => c.key === rec.carKey);
  const place = clamp(Math.round(Number(rec.place) || 4), 1, RULES.racers);
  const time = Number(rec.time);
  const kills = Math.max(0, Math.round(Number(rec.kills) || 0));
  const score = Math.max(0, Math.round(Number(rec.score) || 0));
  const earned = Math.max(0, Math.round(Number(rec.earned) || 0));
  if (!car || !Number.isFinite(time) || time < 0) return null;
  return {
    carKey: car.key,
    carName: car.name,
    carRu: car.ru,
    place,
    time: Math.round(time * 100) / 100,
    kills,
    score,
    earned,
    date: typeof rec.date === 'string' ? rec.date : new Date().toISOString(),
  };
}

function sanitizeProfile(raw) {
  const def = createDefaultProfile();
  if (!raw || typeof raw !== 'object') return def;

  const owned = new Set([0]);
  if (Array.isArray(raw.ownedWeapons)) {
    for (const idx of raw.ownedWeapons) {
      const n = Number(idx);
      if (Number.isInteger(n) && n >= 0 && n < WEAPONS.length) owned.add(n);
    }
  }
  const ownedWeapons = [...owned].sort((a, b) => a - b);

  let selectedWeapon = Number(raw.selectedWeapon);
  if (!Number.isInteger(selectedWeapon) || !owned.has(selectedWeapon)) selectedWeapon = 0;

  let selectedCar = Number(raw.selectedCar);
  if (!Number.isInteger(selectedCar) || selectedCar < 0 || selectedCar >= CARS.length) selectedCar = 0;

  const records = [];
  if (Array.isArray(raw.records)) {
    for (const item of raw.records) {
      const rec = sanitizeRecord(item);
      if (rec) records.push(rec);
    }
  }
  records.sort((a, b) => b.score - a.score || a.time - b.time);
  records.length = Math.min(records.length, RULES.maxRecords);

  return {
    version: 1,
    cash: Math.max(0, Math.round(Number(raw.cash) || 0)),
    points: Math.max(0, Math.round(Number(raw.points) || 0)),
    ownedWeapons,
    selectedWeapon,
    selectedCar,
    records,
    musicVolume: clamp(Number.isFinite(Number(raw.musicVolume)) ? Number(raw.musicVolume) : def.musicVolume, 0, 1),
    sfxVolume: clamp(Number.isFinite(Number(raw.sfxVolume)) ? Number(raw.sfxVolume) : def.sfxVolume, 0, 1),
    crt: raw.crt !== false,
    shake: raw.shake !== false,
  };
}

export function loadProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultProfile();
    return sanitizeProfile(JSON.parse(raw));
  } catch {
    return createDefaultProfile();
  }
}

export function saveProfile(profile) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
    return true;
  } catch {
    return false;
  }
}

// Сброс прогресса: деньги, очки, оружие, машина и рекорды. Настройки звука/экрана сохраняются.
export function resetProgress(profile) {
  const fresh = createDefaultProfile();
  profile.cash = fresh.cash;
  profile.points = 0;
  profile.ownedWeapons = [0];
  profile.selectedWeapon = 0;
  profile.selectedCar = 0;
  profile.records = [];
  profile.version = 1;
  return profile;
}

export function hasProgress(profile) {
  return (
    profile.cash !== RULES.startingCash ||
    profile.points > 0 ||
    profile.records.length > 0 ||
    profile.ownedWeapons.length > 1 ||
    profile.selectedCar !== 0 ||
    profile.selectedWeapon !== 0
  );
}

// Добавляет результат заезда в таблицу рекордов. Возвращает место в таблице (1..8) или null,
// если результат не попал в топ и таблица уже заполнена.
export function addRecord(profile, record) {
  const rec = sanitizeRecord(record);
  if (!rec) return { rank: null, newRecord: false };
  const all = [...profile.records, rec].sort((a, b) => b.score - a.score || a.time - b.time);
  const rankIndex = all.indexOf(rec);
  const top = all.slice(0, RULES.maxRecords);
  const included = rankIndex >= 0 && rankIndex < RULES.maxRecords;
  profile.records = top;
  return { rank: included ? rankIndex + 1 : null, newRecord: included };
}

// Покупка/экипировка оружия. Возвращает { ok, reason, owned, equipped }.
export function buyOrEquipWeapon(profile, index) {
  const weapon = WEAPONS[index];
  if (!weapon) return { ok: false, reason: 'unknown' };
  const owned = profile.ownedWeapons.includes(index);
  if (owned) {
    profile.selectedWeapon = index;
    return { ok: true, reason: 'equipped', owned: true, equipped: true, price: 0 };
  }
  if (profile.cash < weapon.price) {
    return { ok: false, reason: 'insufficient', shortfall: weapon.price - profile.cash, price: weapon.price };
  }
  profile.cash -= weapon.price;
  profile.ownedWeapons.push(index);
  profile.ownedWeapons.sort((a, b) => a - b);
  profile.selectedWeapon = index;
  return { ok: true, reason: 'bought', owned: true, equipped: true, price: weapon.price };
}
