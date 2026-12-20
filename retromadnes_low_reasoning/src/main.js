// Retro Madness — точка входа: загрузка, состояние экранов, ввод, игровой цикл.
// Игра полностью статическая: ES-модули + WebGL2 + Canvas 2D + WebAudio.

import { loadAssets } from './assets.js';
import { Renderer } from './gl/renderer.js';
import { Race } from './game/race.js';
import { createMenus } from './ui/menus.js';
import { drawHud } from './ui/hud.js';
import { createAudio } from './audio/index.js';
import {
  CARS, WEAPONS, RULES, MENU_ITEMS, SETTINGS_ROWS, clamp,
} from './data.js';
import {
  loadProfile, saveProfile, resetProgress, addRecord, buyOrEquipWeapon,
} from './profile.js';

const $ = (sel) => document.querySelector(sel);

const viewCanvas = $('#view');
const uiCanvas = $('#ui');
const loaderEl = $('#loader');
const loaderFill = $('#loader-fill');
const loaderMsg = $('#loader-msg');
const errorEl = $('#error');
const errorText = $('#error-text');
const crtEl = $('#crt');
const liveEl = $('#sr-live');
const stageEl = $('#stage');

const S = {
  ready: false,
  screen: 'home', // home | garage | shop | records | settings | help | race | pause | result
  menuIndex: 0,
  garageIndex: 0,
  garageAngle: 0.72,
  shopIndex: 0,
  settingsIndex: 0,
  pauseIndex: 0,
  resultIndex: 0,
  resetConfirm: false,
  flash: null,
  race: null,
  result: null,
  cameraTarget: [0, 0],
  touchMode: false,
  dragging: null,
  releaseAt: 0,
};

let profile = loadProfile();
let assets = null;
let renderer = null;
let menus = null;
let audio = null;
let audioUnlocked = false;
let audioUnlocking = false;
let musicMode = null;
let musicPaused = false;
let uiCtx = null;
let uiScaleX = 1;
let uiScaleY = 1;
let lastTime = 0;
let lastUiTouch = 0;

const keys = Object.create(null);
const touch = { left: false, right: false, brake: false, fire: false };
const touchPointers = new Map();

// ------------------------------------------------------------------ утилиты

function setLoader(ratio, label) {
  if (loaderFill) loaderFill.style.width = `${Math.round(clamp(ratio, 0, 1) * 100)}%`;
  if (label && loaderMsg) loaderMsg.textContent = label;
}

function showError(message) {
  if (loaderEl) loaderEl.classList.add('hidden');
  if (errorEl) errorEl.hidden = false;
  if (errorText) errorText.textContent = message || 'Не удалось запустить игру.';
}

function announce(message) {
  if (liveEl) liveEl.textContent = message;
}

function playSfx(name, opts) {
  if (!audioUnlocked || !audio) return;
  try {
    audio.sfx(name, opts);
  } catch (err) {
    console.warn('SFX error', err);
  }
}

function unlockAudio() {
  if (!audio || audioUnlocked || audioUnlocking) return;
  audioUnlocking = true;
  let p;
  try {
    p = audio.unlock();
  } catch (err) {
    audioUnlocking = false;
    console.warn('Audio unlock failed', err);
    return;
  }
  Promise.resolve(p)
    .then(() => {
      audioUnlocking = false;
      audioUnlocked = true;
      syncMusic();
    })
    .catch((err) => {
      audioUnlocking = false;
      console.warn('Audio unlock failed', err);
    });
}

function syncMusic() {
  if (!audio || !audioUnlocked) return;
  try {
    if (S.screen === 'pause') {
      if (!musicPaused) {
        audio.pauseMusic();
        musicPaused = true;
      }
      return;
    }
    const mode = S.screen === 'race' ? 'race' : 'menu';
    if (mode !== musicMode) {
      audio.playMusic(mode);
      musicMode = mode;
      musicPaused = false;
    } else if (musicPaused) {
      audio.resumeMusic();
      musicPaused = false;
    }
  } catch (err) {
    console.warn('Music error', err);
  }
}

function applyCrt() {
  if (crtEl) crtEl.classList.toggle('off', !profile.crt);
}

function applySettingsAudio() {
  if (!audio) return;
  try {
    audio.setMusicVolume(profile.musicVolume);
    audio.setSfxVolume(profile.sfxVolume);
  } catch (err) {
    console.warn('Audio volume error', err);
  }
}

function applySettings() {
  applyCrt();
  applySettingsAudio();
}

function setFlash(text, tone = 'info', ms = 1900) {
  S.flash = { text, tone, until: performance.now() + ms };
}

function resizeUi() {
  if (!uiCanvas || !uiCtx) return;
  const rect = stageEl.getBoundingClientRect();
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const w = Math.max(426, Math.round(rect.width * dpr));
  const h = Math.max(240, Math.round(rect.height * dpr));
  if (uiCanvas.width !== w || uiCanvas.height !== h) {
    uiCanvas.width = w;
    uiCanvas.height = h;
  }
  uiScaleX = w / 426;
  uiScaleY = h / 240;
  uiCtx.imageSmoothingEnabled = true;
  uiCtx.imageSmoothingQuality = 'high';
}

function pointerPos(e) {
  const rect = uiCanvas.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * 426,
    y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * 240,
  };
}

function buildView(now) {
  return {
    screen: S.screen,
    profile,
    menuIndex: S.menuIndex,
    garageIndex: S.garageIndex,
    shopIndex: S.shopIndex,
    settingsIndex: S.settingsIndex,
    pauseIndex: S.pauseIndex,
    resultIndex: S.resultIndex,
    result: S.result,
    resetConfirm: S.resetConfirm,
    flash: S.flash,
    now,
    cars: CARS,
    weapons: WEAPONS,
    menuItems: MENU_ITEMS,
    settingsRows: SETTINGS_ROWS,
    trackName: RULES.trackName,
    audioUnlocked,
  };
}

function updateCameraTarget(now) {
  const race = S.race;
  if (!race) {
    S.cameraTarget = [0, 0];
    return;
  }
  const cam = race.camera;
  let sx = 0;
  let sy = 0;
  if (profile.shake && race.shake > 0.002 && S.screen === 'race') {
    const a = race.shake * 0.58;
    const t = now / 1000;
    sx = Math.sin(t * 61) * a + Math.sin(t * 113 + 1.7) * a * 0.38;
    sy = Math.cos(t * 47 + 0.4) * a * 0.7 + Math.sin(t * 89) * a * 0.22;
  }
  S.cameraTarget = [cam[0] + sx, cam[1] + sy];
}

// ------------------------------------------------------------------ переходы и действия

function resetRaceInput() {
  for (const k of Object.keys(keys)) delete keys[k];
  touch.left = touch.right = touch.brake = touch.fire = false;
  touchPointers.clear();
}

function startRace() {
  resetRaceInput();
  S.result = null;
  S.resetConfirm = false;
  S.flash = null;
  S.race = new Race({
    trackPath: assets.trackPath,
    carIndex: clamp(profile.selectedCar, 0, CARS.length - 1),
    weaponIndex: clamp(profile.selectedWeapon, 0, WEAPONS.length - 1),
  });
  S.cameraTarget = [S.race.camera[0], S.race.camera[1]];
  S.screen = 'race';
  S.releaseAt = 0;
  lastTime = performance.now();
  announce(`Заезд начался. Трасса ${RULES.trackName}, ${RULES.laps} круга.`);
  syncMusic();
}

function pauseRace() {
  if (S.screen !== 'race' || !S.race) return;
  resetRaceInput();
  S.screen = 'pause';
  S.pauseIndex = 0;
  updateCameraTarget(performance.now());
  S.cameraTarget = [S.race.camera[0], S.race.camera[1]];
  playSfx('ui_select');
  announce('Пауза.');
  syncMusic();
}

function resumeRace() {
  if (S.screen !== 'pause' || !S.race) return;
  S.screen = 'race';
  S.pauseIndex = 0;
  resetRaceInput();
  lastTime = performance.now();
  playSfx('ui_select');
  announce('Продолжаем.');
  syncMusic();
}

function restartRace() {
  playSfx('ui_select');
  startRace();
  if (audioUnlocked && audio) {
    try {
      audio.stopMusic();
      musicMode = null;
      musicPaused = false;
      audio.playMusic('race');
      musicMode = 'race';
    } catch (err) {
      console.warn('Music restart error', err);
    }
  }
}

function goHome() {
  S.screen = 'home';
  S.menuIndex = 0;
  S.resetConfirm = false;
  S.flash = null;
  S.race = null;
  S.result = null;
  resetRaceInput();
  playSfx('ui_back');
  announce('Главное меню.');
  syncMusic();
}

function enterGarage() {
  S.garageIndex = clamp(profile.selectedCar, 0, CARS.length - 1);
  S.garageAngle = 0.72;
  S.screen = 'garage';
  S.resetConfirm = false;
  S.flash = null;
  playSfx('ui_select');
  announce('Гараж.');
  syncMusic();
}

function garageStep(delta) {
  S.garageIndex = (S.garageIndex + delta + CARS.length) % CARS.length;
  playSfx('ui_move');
}

function garageChoose() {
  profile.selectedCar = clamp(S.garageIndex, 0, CARS.length - 1);
  saveProfile(profile);
  S.screen = 'home';
  S.menuIndex = 0;
  playSfx('ui_select');
  announce(`Выбрана машина ${CARS[profile.selectedCar].name}.`);
  syncMusic();
}

function enterShop() {
  S.shopIndex = clamp(profile.selectedWeapon, 0, WEAPONS.length - 1);
  S.screen = 'shop';
  S.flash = null;
  S.resetConfirm = false;
  playSfx('ui_select');
  announce('Оружейная.');
  syncMusic();
}

function shopStep(delta) {
  S.shopIndex = (S.shopIndex + delta + WEAPONS.length) % WEAPONS.length;
  S.flash = null;
  playSfx('ui_move');
}

function shopAction() {
  const weapon = WEAPONS[S.shopIndex];
  if (!weapon) return;
  const res = buyOrEquipWeapon(profile, S.shopIndex);
  if (res.ok) {
    saveProfile(profile);
    if (res.reason === 'bought') {
      playSfx('buy');
      setFlash(`КУПЛЕНО: ${weapon.name}`, 'success', 2100);
      announce(`Куплено оружие ${weapon.name}.`);
    } else {
      playSfx('ui_select');
      setFlash(`УСТАНОВЛЕНО: ${weapon.name}`, 'success', 1800);
      announce(`Установлено оружие ${weapon.name}.`);
    }
  } else if (res.reason === 'insufficient') {
    playSfx('error');
    setFlash(`НЕ ХВАТАЕТ $${res.shortfall}`, 'error', 1900);
    announce(`Не хватает ${res.shortfall} долларов.`);
  }
}

function enterScreen(name) {
  S.screen = name;
  S.resetConfirm = false;
  S.flash = null;
  if (name === 'records') announce('Лучшие заезды.');
  if (name === 'help') announce('Управление и правила.');
  if (name === 'settings') {
    S.settingsIndex = 0;
    announce('Настройки.');
  }
  playSfx('ui_select');
  syncMusic();
}

const HOME_ACTIONS = {
  race: () => startRace(),
  garage: () => enterGarage(),
  shop: () => enterShop(),
  records: () => enterScreen('records'),
  settings: () => enterScreen('settings'),
  help: () => enterScreen('help'),
};

function activateHome(index) {
  const item = MENU_ITEMS[index];
  if (!item) return;
  S.menuIndex = index;
  const fn = HOME_ACTIONS[item.id];
  if (fn) fn();
  else playSfx('ui_select');
}

function homeStep(delta) {
  S.menuIndex = (S.menuIndex + delta + MENU_ITEMS.length) % MENU_ITEMS.length;
  playSfx('ui_move');
}

function backToHome() {
  playSfx('ui_back');
  S.screen = 'home';
  S.menuIndex = 0;
  S.resetConfirm = false;
  S.flash = null;
  resetRaceInput();
  announce('Главное меню.');
  syncMusic();
}

function adjustSetting(row, delta) {
  if (row === 0 || row === 1) {
    const key = row === 0 ? 'musicVolume' : 'sfxVolume';
    profile[key] = clamp(Math.round((profile[key] + delta * 0.1) * 100) / 100, 0, 1);
    applySettingsAudio();
    if (row === 1) playSfx('ui_move');
    else playSfx('ui_move');
    saveProfile(profile);
    return;
  }
  if (row === 2 || row === 3) {
    toggleSetting(row === 2 ? 'crt' : 'shake');
  }
}

function toggleSetting(key) {
  if (key === 'crt') {
    profile.crt = !profile.crt;
    applyCrt();
  } else if (key === 'shake') {
    profile.shake = !profile.shake;
  } else {
    return;
  }
  saveProfile(profile);
  playSfx('ui_select');
}

function activateSettingRow() {
  const row = S.settingsIndex;
  if (row === 2) toggleSetting('crt');
  else if (row === 3) toggleSetting('shake');
  else if (row === 4) {
    S.resetConfirm = true;
    playSfx('ui_select');
  }
}

function settingsNavigate(delta) {
  S.settingsIndex = (S.settingsIndex + delta + SETTINGS_ROWS.length) % SETTINGS_ROWS.length;
  S.resetConfirm = false;
  playSfx('ui_move');
}

function confirmReset() {
  resetProgress(profile);
  saveProfile(profile);
  applySettings();
  S.resetConfirm = false;
  setFlash('ПРОГРЕСС СБРОШЕН', 'success', 2000);
  playSfx('buy');
  announce('Прогресс сброшен.');
}

function cancelReset() {
  S.resetConfirm = false;
  playSfx('ui_back');
}

function pauseStep(delta) {
  S.pauseIndex = (S.pauseIndex + delta + 3) % 3;
  playSfx('ui_move');
}

function activatePause(index = S.pauseIndex) {
  S.pauseIndex = index;
  if (index === 0) resumeRace();
  else if (index === 1) restartRace();
  else if (index === 2) goHome();
}

function resultStep(delta) {
  S.resultIndex = (S.resultIndex + delta + 2) % 2;
  playSfx('ui_move');
}

function activateResult(index = S.resultIndex) {
  S.resultIndex = index;
  if (index === 0) {
    playSfx('ui_select');
    startRace();
  } else {
    goHome();
  }
}

function finishRace() {
  const race = S.race;
  if (!race) return;
  const raw = race.getResult();
  const record = {
    carKey: raw.carKey,
    carName: raw.carName,
    carRu: raw.carRu,
    place: raw.place,
    time: raw.time,
    kills: raw.kills,
    score: raw.points,
    earned: raw.earned,
    date: new Date().toISOString(),
  };
  const { rank, newRecord } = addRecord(profile, record);
  profile.cash += raw.earned;
  profile.points += raw.points;
  saveProfile(profile);
  S.result = { ...raw, newRecord, recordRank: rank };
  S.resultIndex = 0;
  S.screen = 'result';
  S.resetConfirm = false;
  S.flash = null;
  resetRaceInput();
  announce(`Финиш. ${raw.place} место. Начислено ${raw.points} очков и ${raw.earned} долларов.`);
  syncMusic();
}

function handleIntent(intent) {
  if (!intent || !intent.type) return;
  switch (intent.type) {
    case 'home:activate':
      activateHome(intent.index);
      break;
    case 'garage:prev':
      garageStep(-1);
      break;
    case 'garage:next':
      garageStep(1);
      break;
    case 'garage:choose':
      garageChoose();
      break;
    case 'garage:drag':
      // drag обрабатывается в pointer-событиях
      break;
    case 'shop:select':
      if (intent.index !== S.shopIndex) {
        S.shopIndex = clamp(intent.index, 0, WEAPONS.length - 1);
        S.flash = null;
        playSfx('ui_move');
      }
      break;
    case 'shop:action':
      shopAction();
      break;
    case 'settings:step':
      adjustSetting(intent.row, intent.delta);
      break;
    case 'settings:toggle':
      toggleSetting(intent.key);
      break;
    case 'settings:reset':
      S.resetConfirm = true;
      playSfx('ui_select');
      break;
    case 'settings:reset-confirm':
      confirmReset();
      break;
    case 'settings:reset-cancel':
      cancelReset();
      break;
    case 'pause:resume':
      activatePause(0);
      break;
    case 'pause:restart':
      activatePause(1);
      break;
    case 'pause:menu':
      activatePause(2);
      break;
    case 'result:again':
      activateResult(0);
      break;
    case 'result:menu':
      activateResult(1);
      break;
    case 'back':
      if (S.screen === 'pause') resumeRace();
      else if (S.screen === 'result') goHome();
      else if (S.screen === 'settings' && S.resetConfirm) cancelReset();
      else if (S.screen !== 'home' && S.screen !== 'race') backToHome();
      break;
    default:
      break;
  }
}

// ------------------------------------------------------------------ ввод с клавиатуры

function isKey(...codes) {
  return codes.some((c) => keys[c]);
}

function activateCurrent() {
  switch (S.screen) {
    case 'home':
      activateHome(S.menuIndex);
      break;
    case 'garage':
      garageChoose();
      break;
    case 'shop':
      shopAction();
      break;
    case 'records':
    case 'help':
      backToHome();
      break;
    case 'settings':
      if (S.resetConfirm) confirmReset();
      else activateSettingRow();
      break;
    case 'pause':
      activatePause(S.pauseIndex);
      break;
    case 'result':
      activateResult(S.resultIndex);
      break;
    default:
      break;
  }
}

function onKeyDown(e) {
  if (!S.ready) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const code = e.code;
  const gameKeys = [
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD',
    'Space', 'KeyX', 'Enter', 'Escape', 'KeyP', 'Backspace', 'KeyY', 'KeyN',
  ];
  const isGame = gameKeys.includes(code);
  if (isGame) e.preventDefault();
  unlockAudio();
  keys[code] = true;
  if (e.repeat) return;

  const screen = S.screen;

  if (screen === 'race') {
    if (code === 'Escape' || code === 'KeyP') pauseRace();
    return;
  }

  if (screen === 'pause') {
    if (code === 'Escape' || code === 'KeyP' || code === 'Backspace') resumeRace();
    else if (code === 'ArrowUp' || code === 'KeyW' || code === 'ArrowLeft' || code === 'KeyA') pauseStep(-1);
    else if (code === 'ArrowDown' || code === 'KeyS' || code === 'ArrowRight' || code === 'KeyD') pauseStep(1);
    else if (code === 'Enter' || code === 'Space') activatePause(S.pauseIndex);
    return;
  }

  if (screen === 'result') {
    if (code === 'Escape' || code === 'Backspace') {
      goHome();
      return;
    }
    if (code === 'ArrowLeft' || code === 'KeyA' || code === 'ArrowUp' || code === 'KeyW') resultStep(-1);
    else if (code === 'ArrowRight' || code === 'KeyD' || code === 'ArrowDown' || code === 'KeyS') resultStep(1);
    else if (code === 'Enter' || code === 'Space') activateResult(S.resultIndex);
    return;
  }

  if (screen === 'garage') {
    // A/D — обзор (удержание), стрелки — выбор машины.
    if (code === 'ArrowLeft' || code === 'ArrowUp') garageStep(-1);
    else if (code === 'ArrowRight' || code === 'ArrowDown') garageStep(1);
    else if (code === 'Enter' || code === 'Space') garageChoose();
    else if (code === 'Escape' || code === 'Backspace') backToHome();
    return;
  }

  if (screen === 'home') {
    if (code === 'ArrowUp' || code === 'KeyW' || code === 'ArrowLeft' || code === 'KeyA') homeStep(-1);
    else if (code === 'ArrowDown' || code === 'KeyS' || code === 'ArrowRight' || code === 'KeyD') homeStep(1);
    else if (code === 'Enter' || code === 'Space') activateHome(S.menuIndex);
    return;
  }

  if (screen === 'shop') {
    if (code === 'ArrowUp' || code === 'KeyW' || code === 'ArrowLeft' || code === 'KeyA') shopStep(-1);
    else if (code === 'ArrowDown' || code === 'KeyS' || code === 'ArrowRight' || code === 'KeyD') shopStep(1);
    else if (code === 'Enter' || code === 'Space') shopAction();
    else if (code === 'Escape' || code === 'Backspace') backToHome();
    return;
  }

  if (screen === 'records' || screen === 'help') {
    if (code === 'Escape' || code === 'Backspace' || code === 'Enter' || code === 'Space') backToHome();
    return;
  }

  if (screen === 'settings') {
    if (S.resetConfirm) {
      if (code === 'Enter' || code === 'KeyY' || code === 'Space') confirmReset();
      else if (code === 'Escape' || code === 'KeyN' || code === 'Backspace') cancelReset();
      return;
    }
    if (code === 'ArrowUp' || code === 'KeyW') settingsNavigate(-1);
    else if (code === 'ArrowDown' || code === 'KeyS') settingsNavigate(1);
    else if (code === 'ArrowLeft' || code === 'KeyA') adjustSetting(S.settingsIndex, -1);
    else if (code === 'ArrowRight' || code === 'KeyD') adjustSetting(S.settingsIndex, 1);
    else if (code === 'Enter' || code === 'Space') activateSettingRow();
    else if (code === 'Escape' || code === 'Backspace') backToHome();
  }
}

function onKeyUp(e) {
  delete keys[e.code];
}

function pauseIfNeeded() {
  if (S.screen === 'race') pauseRace();
  else resetRaceInput();
}

// ------------------------------------------------------------------ ввод указателем

function setCursor(mode) {
  if (uiCanvas) uiCanvas.style.cursor = mode || 'default';
}

function updateHover(x, y) {
  if (S.screen === 'race') {
    if (x >= 382 && y <= 31) setCursor('pointer');
    else if (S.touchMode) setCursor('default');
    else setCursor('default');
    return;
  }
  if (!menus) return;
  let cursor = menus.pointerMove(x, y);
  if (S.dragging) cursor = 'grabbing';
  setCursor(cursor || 'default');
}

function onPointerDown(e) {
  if (!S.ready) return;
  e.preventDefault();
  unlockAudio();
  try {
    uiCanvas.focus({ preventScroll: true });
  } catch {
    /* ignore */
  }
  try {
    uiCanvas.setPointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
  if (e.pointerType === 'touch') {
    S.touchMode = true;
    lastUiTouch = performance.now();
  }
  const { x, y } = pointerPos(e);

  if (S.screen === 'race') {
    if (x >= 382 && y <= 31) {
      pauseRace();
      return;
    }
    // На тач-устройствах — экранные кнопки (координаты совпадают с HUD).
    if (S.touchMode) handleTouchStart(e, x, y);
    return;
  }

  if (S.screen === 'pause') {
    const intent = menus ? menus.pointerDown(x, y) : null;
    if (intent) handleIntent(intent);
    return;
  }

  if (!menus) return;
  const intent = menus.pointerDown(x, y);
  if (intent && intent.type === 'garage:drag') {
    S.dragging = { pointerId: e.pointerId, x, angle: S.garageAngle };
    setCursor('grabbing');
    return;
  }
  if (intent) handleIntent(intent);
}

function onPointerMove(e) {
  if (!S.ready) return;
  const { x, y } = pointerPos(e);
  if (S.dragging && S.dragging.pointerId === e.pointerId && S.screen === 'garage') {
    S.garageAngle = S.dragging.angle + (S.dragging.x - x) * 0.016;
    updateHover(x, y);
    return;
  }
  if (S.screen === 'race') {
    if (S.touchMode && touchPointers.size) updateTouchMove(e, x, y);
    updateHover(x, y);
    return;
  }
  updateHover(x, y);
}

function onPointerUp(e) {
  if (S.dragging && S.dragging.pointerId === e.pointerId) {
    S.dragging = null;
  }
  if (touchPointers.has(e.pointerId)) {
    releaseTouch(e.pointerId);
  }
  if (S.ready) {
    try {
      const { x, y } = pointerPos(e);
      updateHover(x, y);
    } catch {
      /* ignore */
    }
  }
}

// Простой тач-контроль: левая половина — руль, правая — тормоз/огонь, газ автоматический.
const TOUCH_PADS = [
  { id: 'left', x: 6, y: 194, w: 54, h: 42 },
  { id: 'right', x: 64, y: 194, w: 54, h: 42 },
  { id: 'brake', x: 302, y: 194, w: 50, h: 42 },
  { id: 'fire', x: 356, y: 194, w: 64, h: 42 },
];

function touchPadAt(x, y) {
  return TOUCH_PADS.find((p) => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) || null;
}

function handleTouchStart(e, x, y) {
  const pad = touchPadAt(x, y);
  if (!pad) return;
  const current = touchPointers.get(e.pointerId);
  if (current && current !== pad.id) touch[current] = false;
  touchPointers.set(e.pointerId, pad.id);
  touch[pad.id] = true;
  e.preventDefault();
}

function updateTouchMove(e, x, y) {
  const pad = touchPadAt(x, y);
  const current = touchPointers.get(e.pointerId);
  if (pad && pad.id !== current) {
    if (current) touch[current] = false;
    touchPointers.set(e.pointerId, pad.id);
    touch[pad.id] = true;
  } else if (!pad && current) {
    touch[current] = false;
    touchPointers.set(e.pointerId, null);
  }
}

function releaseTouch(pointerId) {
  const ctrl = touchPointers.get(pointerId);
  if (ctrl) touch[ctrl] = false;
  touchPointers.delete(pointerId);
}

function onPointerCancel(e) {
  if (S.dragging && S.dragging.pointerId === e.pointerId) S.dragging = null;
  releaseTouch(e.pointerId);
}

// ------------------------------------------------------------------ игровой цикл

function raceInput() {
  return {
    gas: isKey('ArrowUp', 'KeyW') || (S.touchMode && S.screen === 'race' && !touch.brake),
    brake: isKey('ArrowDown', 'KeyS') || touch.brake,
    left: isKey('ArrowLeft', 'KeyA') || touch.left,
    right: isKey('ArrowRight', 'KeyD') || touch.right,
    fire: isKey('Space', 'KeyX') || touch.fire,
  };
}

function drainRaceEvents(race) {
  const evs = race.takeEvents();
  for (const ev of evs) {
    if (ev.type === 'sfx' && ev.name) {
      if (audioUnlocked && audio) {
        try {
          audio.sfx(ev.name, ev);
        } catch (err) {
          console.warn('Race sfx error', err);
        }
      }
    }
  }
}

function update(dt, now) {
  if (S.flash && S.flash.until + 500 < now) S.flash = null;

  if (S.screen === 'race' && S.race) {
    const race = S.race;
    if (race.phase !== 'finished') {
      race.tick(dt, raceInput());
      drainRaceEvents(race);
    }
    if (race.done) {
      finishRace();
      return;
    }
    updateCameraTarget(now);
    if (audioUnlocked && audio && audio.setEngine) {
      const active = race.phase !== 'countdown' && race.player.dead <= 0 && race.player.finished !== true;
      try {
        audio.setEngine(active, clamp(race.player.v / Math.max(1, race.player.car.top), 0, 1));
      } catch {
        /* ignore */
      }
    }
    return;
  }

  if (S.screen === 'garage') {
    const dir = (isKey('KeyD') ? 1 : 0) - (isKey('KeyA') ? 1 : 0);
    if (dir !== 0) S.garageAngle += dt * dir * 2.7;
    if (audioUnlocked && audio && audio.setEngine) {
      try {
        audio.setEngine(false, 0);
      } catch {
        /* ignore */
      }
    }
    return;
  }

  if (audioUnlocked && audio && audio.setEngine) {
    try {
      audio.setEngine(false, 0);
    } catch {
      /* ignore */
    }
  }
}

function renderUi(now) {
  if (!uiCtx) return;
  uiCtx.setTransform(1, 0, 0, 1, 0, 0);
  uiCtx.clearRect(0, 0, uiCanvas.width, uiCanvas.height);
  uiCtx.setTransform(uiScaleX, 0, 0, uiScaleY, 0, 0);
  uiCtx.imageSmoothingEnabled = true;
  uiCtx.imageSmoothingQuality = 'high';

  if (S.screen === 'race' && S.race) {
    drawHud(uiCtx, {
      race: S.race,
      assets,
      profile,
      now,
      camera: S.cameraTarget,
      touchMode: S.touchMode,
      touch,
    });
    return;
  }

  if (menus) {
    menus.render(uiCtx, buildView(now), now);
  }
}

function render(now) {
  if (!renderer || !assets) return;
  if (S.screen === 'garage') {
    renderer.renderGarage({ carIndex: S.garageIndex, angle: S.garageAngle, time: now / 1000 });
  } else if (S.screen === 'race' || S.screen === 'pause') {
    if (S.race) {
      renderer.renderRace({
        trackPath: assets.trackPath,
        racers: S.race.racers,
        target: S.cameraTarget,
        time: now / 1000,
      });
    }
  }
  renderUi(now);
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.08, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  try {
    update(dt, now);
    render(now);
  } catch (err) {
    console.error('Game loop error', err);
    // Не роняем цикл из-за одиночной ошибки отрисовки; показываем сообщение один раз.
    if (!frame._warned) {
      frame._warned = true;
      announce('Произошла ошибка отрисовки. Подробности в консоли.');
    }
  }
}

// ------------------------------------------------------------------ события

function bindEvents() {
  window.addEventListener('keydown', onKeyDown, { passive: false });
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', pauseIfNeeded);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pauseIfNeeded();
      if (audio && audioUnlocked) {
        try {
          audio.stopEngine?.();
        } catch {
          /* ignore */
        }
      }
    }
  });
  window.addEventListener('resize', resizeUi);
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(resizeUi);
    ro.observe(stageEl);
  }
  uiCanvas.addEventListener('pointerdown', onPointerDown, { passive: false });
  uiCanvas.addEventListener('pointermove', onPointerMove, { passive: true });
  uiCanvas.addEventListener('pointerup', onPointerUp);
  uiCanvas.addEventListener('pointercancel', onPointerCancel);
  uiCanvas.addEventListener('pointerleave', () => {
    if (!S.dragging && S.screen !== 'race') {
      setCursor('default');
      if (menus) menus.pointerMove(-999, -999);
    }
  });
  stageEl.addEventListener('contextmenu', (e) => e.preventDefault());
  if (window.matchMedia) {
    const mq = window.matchMedia('(pointer: coarse)');
    S.touchMode = !!mq.matches;
  }
  const reload = $('#error-reload');
  if (reload) reload.addEventListener('click', () => location.reload());
}

// ------------------------------------------------------------------ запуск

async function boot() {
  uiCtx = uiCanvas.getContext('2d', { alpha: true });
  if (!uiCtx) throw new Error('Canvas 2D недоступен.');
  resizeUi();
  bindEvents();
  applyCrt();

  setLoader(0.02, 'ЗАГРУЗКА ШРИФТОВ…');
  try {
    assets = await loadAssets({
      onProgress: (ratio, label) => {
        setLoader(0.04 + ratio * 0.76, label);
      },
    });
  } catch (err) {
    console.error(err);
    showError('Не удалось загрузить ресурсы игры. Проверьте, что файлы assets/ на месте, и обновите страницу.');
    return;
  }

  setLoader(0.82, 'ЗАГРУЗКА МУЗЫКИ…');
  try {
    audio = await createAudio({ basePath: './assets/music/' });
  } catch (err) {
    console.warn('Аудио недоступно, игра продолжится без звука.', err);
    audio = null;
  }
  applySettingsAudio();

  setLoader(0.94, 'СБОРКА СЦЕНЫ…');
  try {
    renderer = new Renderer(viewCanvas, assets);
  } catch (err) {
    console.error(err);
    showError(err.message || 'WebGL 2 недоступен. Обновите браузер или включите аппаратное ускорение.');
    return;
  }

  try {
    menus = createMenus({ assets, fontsReady: true });
  } catch (err) {
    console.error(err);
    showError('Не удалось инициализировать интерфейс игры.');
    return;
  }

  S.garageIndex = profile.selectedCar;
  S.shopIndex = profile.selectedWeapon;
  S.cameraTarget = [0, 0];

  setLoader(1, 'ГОТОВО');
  if (loaderEl) loaderEl.classList.add('ready');
  await new Promise((r) => setTimeout(r, 260));
  if (loaderEl) loaderEl.classList.add('hidden');

  S.ready = true;
  lastTime = performance.now();

  // Отладочный доступ для автотестов и тонкой настройки.
  window.__RM__ = {
    state: S,
    profile,
    assets,
    renderer,
    menus,
    get audio() { return audio; },
    get race() { return S.race; },
    actions: {
      startRace,
      pauseRace,
      resumeRace,
      restartRace,
      goHome,
      enterGarage,
      enterShop,
      enterScreen,
      activateHome,
      garageStep,
      garageChoose,
      shopStep,
      shopAction,
      activatePause,
      activateResult,
      handleIntent,
      pauseStep,
      resultStep,
      settingsNavigate,
      adjustSetting,
      toggleSetting,
      activateSettingRow,
      confirmReset,
      cancelReset,
      finishRace,
      setFlash,
    },
    unlockAudio,
  };

  announce('Retro Madness. Главное меню.');
  requestAnimationFrame(frame);
}

boot().catch((err) => {
  console.error('Boot error', err);
  showError(err?.message || 'Неизвестная ошибка запуска.');
});
