// Retro Madness — движок звуковой подсистемы.
//
// • Загружает и парсит Poet.mid / RedSector.mid (SMF) через src/audio/midi.js.
// • Лениво создаёт AudioContext и граф WebAudio (unlock из жеста пользователя).
// • Lookahead-планировщик (окно 250 мс, тик 30 мс) с циклом, паузой/возобновлением,
//   кроссфейдом при смене трека и «догоном» после скрытой вкладки.
// • Раздельные шины музыки и SFX, мастер-компрессор + мягкий лимитер.
// • SFX, низкий гул двигателя (setEngine), диагностика и офлайн-рендер для тестов.
//
// Публичный фасад — src/audio/index.js (createAudio). Здесь же — внутренний debug-API
// (не перечисляемый __debug), используемый audio-test.html и тестами.

import { parseMidi } from './midi.js';
import { clamp, createSynthKit, makeFilter } from './dsp.js';
import {
  buildMasterChain, createGeneration, scheduleGenerationEvent,
  teardownGeneration, lowerBound, delayTimeForSong, MASTER_SETTINGS, FX_SETTINGS,
} from './graph.js';
import { playSfx, hasSfx, SFX_NAMES } from './sfx.js';
import { DRUM_KEY } from './synth.js';

export const SONG_FILES = Object.freeze({ menu: 'Poet.mid', race: 'RedSector.mid' });
export const SONG_MODES = Object.freeze(['menu', 'race']);
export const LOOKAHEAD = 0.25;
export const SCHEDULER_TICK_MS = 30;
export const SCHEDULE_LEAD = 0.07;
export const OFFLINE_LEAD = 0.05;
export const DEFAULT_MUSIC_VOLUME = 0.8;
export const DEFAULT_SFX_VOLUME = 0.85;

// Нормализация громкости треков (gain на генерацию трека, до musicBus/master).
// Poet в меню начинается с тихого интро (чистая гитара + хор, ~-28 dBFS RMS), а
// RedSector с первых секунд — плотный металл (~-17 dBFS). Без выравнивания меню
// звучит заметно тише заезда. Значения подобраны по замерам полных офлайн-рендеров
// (см. tests/audio/artifacts/report.json): при musicVolume=1 RMS треков сопоставим,
// master-пик остаётся ниже потолка лимитера (~0.933), клиппинга нет.
export const TRACK_GAIN = Object.freeze({ menu: 1.75, race: 0.9 });

const SOLO_ALIASES = Object.freeze({
  clean: 27, clean_guitar: 27,
  lead: 29, lead_guitar: 29,
  rhythm: 30, rhythm_guitar: 30, distortion: 30,
  finger_bass: 33, pick_bass: 34, bass: 'bass',
  strings: 48, choir: 53,
  drums: DRUM_KEY, drum: DRUM_KEY, percussion: DRUM_KEY,
});

function normalizeMode(mode) {
  if (typeof mode !== 'string') return null;
  const m = mode.toLowerCase();
  if (m === 'menu' || m === 'poet') return 'menu';
  if (m === 'race' || m === 'redsector' || m === 'red_sector') return 'race';
  return null;
}

function joinBase(basePath, file) {
  const base = String(basePath || './assets/music/');
  return base.endsWith('/') ? base + file : `${base}/${file}`;
}

async function fetchSong(basePath, file) {
  const url = joinBase(basePath, file);
  let res;
  try {
    res = await fetch(url);
  } catch (err) {
    throw new Error(`Не удалось загрузить ${file} (${url}): ${err && err.message ? err.message : err}`);
  }
  if (!res.ok) throw new Error(`Не удалось загрузить ${file}: HTTP ${res.status} (${url})`);
  const buf = await res.arrayBuffer();
  try {
    return parseMidi(buf);
  } catch (err) {
    throw new Error(`Ошибка разбора ${file}: ${err && err.message ? err.message : err}`);
  }
}

function validateSongs(songs) {
  for (const mode of SONG_MODES) {
    const song = songs[mode];
    if (!song || !Array.isArray(song.notes) || !song.notes.length) {
      throw new Error(`Песня "${mode}" не содержит нот`);
    }
    if (!(song.loopDuration > 0)) throw new Error(`Песня "${mode}": некорректная длительность`);
  }
}

function resolveSoloSet(solo, song) {
  if (solo == null) return null;
  const items = Array.isArray(solo) ? solo : [solo];
  const set = new Set();
  for (let p of items) {
    if (typeof p === 'string') {
      const key = p.trim();
      const alias = SOLO_ALIASES[key];
      if (alias === 'bass') p = song && song.programs.includes(34) ? 34 : 33;
      else if (alias != null) p = alias;
      else p = Number(key);
    }
    if (typeof p === 'number' && Number.isFinite(p)) set.add(p);
  }
  return set.size ? set : null;
}

function describeSong(song) {
  return {
    title: song.title,
    bpm: Number(song.bpm.toFixed(4)),
    duration: song.duration,
    loopDuration: song.loopDuration,
    loopTicks: song.loopTicks,
    durationTicks: song.durationTicks,
    ppq: song.ppq,
    format: song.format,
    noteCount: song.notes.length,
    programs: song.programs.slice(),
    tracks: song.tracks.map((t) => ({
      index: t.index,
      name: t.name,
      channel: t.channel,
      program: t.program,
      drum: t.drum,
      notes: t.noteCount,
      programChanges: t.programChanges.length,
    })),
    tempos: song.tempos.map((t) => ({ tick: t.tick, time: t.time, microseconds: t.microseconds, bpm: t.bpm })),
    timeSignatures: song.timeSignatures.map((t) => ({ tick: t.tick, time: t.time, numerator: t.numerator, denominator: t.denominator })),
    markers: song.tracks[0] ? song.tracks[0].markers.slice() : [],
    warnings: song.warnings.slice(),
  };
}

/**
 * Создаёт движок. Загружает и парсит обе композиции до возврата.
 * @returns {Promise<{api: object, debug: object}>}
 */
export async function createAudioEngine({ basePath = './assets/music/', debug = true } = {}) {
  const [menu, race] = await Promise.all([
    fetchSong(basePath, SONG_FILES.menu),
    fetchSong(basePath, SONG_FILES.race),
  ]);
  const songs = { menu, race };
  validateSongs(songs);

  // --- состояние ---
  let ctx = null;
  let kit = null;
  let graph = null;
  let musicBus = null;
  let sfxBus = null;
  let musicMode = null; // 'menu' | 'race' | null (текущий/запрошенный трек)
  let pendingMode = null; // трек, запрошенный до unlock
  let paused = false;
  let pausePos = 0;
  let currentGen = null;
  let timer = null;
  let analysers = null;
  let visibilityHandler = null;
  let musicVolume = DEFAULT_MUSIC_VOLUME;
  let sfxVolume = DEFAULT_SFX_VOLUME;
  const schedulerStats = { ticks: 0, scheduled: 0, loops: 0, lastPumpAt: 0 };
  const diag = { generations: 0, teardowns: 0, sfxPlayed: 0, unlockCalls: 0, offlineRenders: 0 };
  const engineState = {
    active: false,
    speed: 0,
    nodes: null,
    stopTimer: null,
    appliedSpeed: -1,
    lastUpdate: 0,
  };
  let offlineQueue = Promise.resolve();

  // -------------------------------------------------------------------------
  // Граф / шины
  // -------------------------------------------------------------------------

  function buildGraph() {
    kit = createSynthKit(ctx);
    const master = buildMasterChain(ctx, kit);
    musicBus = ctx.createGain();
    musicBus.gain.value = musicVolume;
    musicBus.connect(master.mix);
    sfxBus = ctx.createGain();
    sfxBus.gain.value = sfxVolume;
    sfxBus.connect(master.mix);
    graph = { ...master, musicBus, sfxBus };
    if (typeof document !== 'undefined' && !visibilityHandler) {
      visibilityHandler = () => { if (!document.hidden) pump(); };
      document.addEventListener('visibilitychange', visibilityHandler);
    }
  }

  // -------------------------------------------------------------------------
  // Гул двигателя (опционально)
  // -------------------------------------------------------------------------

  function ensureEngineNodes() {
    if (!ctx || engineState.nodes) return;
    const ac = ctx;
    const oscA = ac.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 42;
    const oscB = ac.createOscillator();
    oscB.type = 'sawtooth';
    oscB.frequency.value = 64;
    oscB.detune.value = 9;
    const noise = kit.noiseSource();
    noise.loop = true;
    noise.playbackRate.value = 0.72;
    const oscGain = ac.createGain();
    oscGain.gain.value = 0.5;
    const noiseGain = ac.createGain();
    noiseGain.gain.value = 0.24;
    const mix = ac.createGain();
    mix.gain.value = 1;
    const lp = makeFilter(ac, 'lowpass', 200, 0.9);
    const envGain = ac.createGain();
    envGain.gain.value = 0.0001;
    oscA.connect(oscGain);
    oscB.connect(oscGain);
    oscGain.connect(mix);
    noise.connect(noiseGain);
    noiseGain.connect(mix);
    mix.connect(lp);
    lp.connect(envGain);
    envGain.connect(sfxBus);
    const now = ac.currentTime;
    oscA.start(now);
    oscB.start(now);
    noise.start(now, 0.33);
    engineState.nodes = { oscA, oscB, noise, oscGain, noiseGain, mix, lp, envGain, startedAt: now };
    engineState.appliedSpeed = -1;
  }

  function updateEngine(now) {
    if (!ctx || !engineState.nodes) return;
    const n = engineState.nodes;
    const s = clamp(engineState.speed, 0, 1);
    const base = 42 + 66 * s;
    try {
      n.oscA.frequency.setTargetAtTime(base, now, 0.08);
      n.oscB.frequency.setTargetAtTime(base * 1.52, now, 0.08);
      n.lp.frequency.setTargetAtTime(150 + 480 * s, now, 0.08);
      const target = engineState.active ? 0.07 + 0.13 * s : 0.0001;
      n.envGain.gain.setTargetAtTime(target, now, engineState.active ? 0.08 : 0.03);
    } catch { /* noop */ }
  }

  function setEngine(active, speed01 = 0) {
    const a = !!active;
    const raw = Number(speed01);
    const s = clamp(Number.isFinite(raw) ? raw : 0, 0, 1);
    const changed = a !== engineState.active;
    engineState.active = a;
    engineState.speed = s;
    if (!ctx || !graph) return; // применим после unlock
    if (!a && !engineState.nodes) return;
    if (a && !engineState.nodes) {
      if (engineState.stopTimer != null) { clearTimeout(engineState.stopTimer); engineState.stopTimer = null; }
      ensureEngineNodes();
      updateEngine(ctx.currentTime);
      engineState.appliedSpeed = s;
      engineState.lastUpdate = ctx.currentTime;
      return;
    }
    if (changed) {
      const now = ctx.currentTime;
      if (a && engineState.stopTimer != null) { clearTimeout(engineState.stopTimer); engineState.stopTimer = null; }
      updateEngine(now);
      engineState.appliedSpeed = s;
      engineState.lastUpdate = now;
      if (!a) {
        const nodes = engineState.nodes;
        engineState.stopTimer = setTimeout(() => {
          engineState.stopTimer = null;
          if (engineState.active) return;
          try { nodes.noise.stop(); } catch { /* noop */ }
          try { nodes.oscA.stop(); } catch { /* noop */ }
          try { nodes.oscB.stop(); } catch { /* noop */ }
          try { nodes.envGain.disconnect(); } catch { /* noop */ }
          if (engineState.nodes === nodes) engineState.nodes = null;
        }, 360);
      }
      return;
    }
    if (a) {
      const now = ctx.currentTime;
      if (Math.abs(s - engineState.appliedSpeed) > 0.004 && now - engineState.lastUpdate > 0.03) {
        updateEngine(now);
        engineState.appliedSpeed = s;
        engineState.lastUpdate = now;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Транспорт и планировщик
  // -------------------------------------------------------------------------

  function currentPosition() {
    if (!ctx) return 0;
    if (paused) return pausePos;
    if (!currentGen) return 0;
    const L = currentGen.song.loopDuration;
    if (ctx.currentTime < currentGen.startCtx) return currentGen.startPos;
    let pos = (ctx.currentTime - currentGen.loopEpoch) % L;
    if (pos < 0) pos += L;
    return pos;
  }

  function pump() {
    schedulerStats.ticks++;
    schedulerStats.lastPumpAt = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    if (!ctx || !currentGen || paused || !musicMode || ctx.state !== 'running') return;
    const gen = currentGen;
    const song = gen.song;
    const events = song.notes;
    const L = song.loopDuration;
    const now = ctx.currentTime;

    if (gen.cursor >= events.length) {
      gen.cursor = 0;
      gen.loopEpoch += L;
      gen.loopCount++;
      schedulerStats.loops = gen.loopCount;
    }

    // Вкладка была скрыта/тормозила: перескакиваем к текущей позиции вместо
    // «догоняющего» шквала нот.
    if (gen.loopEpoch + L < now - 0.3) {
      let pos = (now - gen.loopEpoch) % L;
      if (pos < 0) pos += L;
      gen.loopEpoch = now - pos;
      gen.cursor = lowerBound(events, pos - 0.02);
      if (gen.cursor >= events.length) {
        gen.cursor = 0;
        gen.loopEpoch += L;
        gen.loopCount++;
        schedulerStats.loops = gen.loopCount;
      }
    }

    const horizon = now + LOOKAHEAD;
    let guard = 0;
    while (guard++ < 8000) {
      if (gen.cursor >= events.length) {
        gen.cursor = 0;
        gen.loopEpoch += L;
        gen.loopCount++;
        schedulerStats.loops = gen.loopCount;
      }
      const ev = events[gen.cursor];
      const when = gen.loopEpoch + ev.time;
      if (when > horizon) break;
      if (when < now - 0.035) {
        // Событие уже в прошлом: если нота ещё звучит — досылаем остаток, иначе пропускаем.
        const end = when + ev.duration;
        if (end > now + 0.01) {
          const late = now + 0.01 - when;
          scheduleGenerationEvent(gen, ev, now + 0.01, Math.max(0.025, ev.duration - late));
        }
        gen.cursor++;
        continue;
      }
      scheduleGenerationEvent(gen, ev, Math.max(when, now + 0.006), ev.duration);
      gen.cursor++;
    }
    schedulerStats.scheduled = gen.scheduled;
  }

  function startScheduler() {
    if (timer != null) return;
    timer = setInterval(pump, SCHEDULER_TICK_MS);
    pump();
  }

  function stopScheduler() {
    if (timer != null) {
      clearInterval(timer);
      timer = null;
    }
  }

  function startGeneration(mode, startPos, { startDelay = SCHEDULE_LEAD, fadeIn = 0.05 } = {}) {
    const song = songs[mode];
    if (!ctx || !song) return;
    const ac = ctx;
    const gen = createGeneration(ac, kit, song, { output: musicBus, track: true });
    currentGen = gen;
    gen.mode = mode;
    gen.startPos = clamp(startPos, 0, Math.max(0, song.loopDuration - 0.0005));
    gen.startCtx = ac.currentTime + startDelay;
    gen.loopEpoch = gen.startCtx - gen.startPos;
    gen.loopCount = 0;
    gen.scheduled = 0;
    gen.cursor = lowerBound(song.notes, gen.startPos - 0.0015);
    if (gen.cursor >= song.notes.length) {
      gen.cursor = 0;
      gen.loopEpoch += song.loopDuration;
      gen.loopCount = 1;
    }
    schedulerStats.loops = gen.loopCount;
    const g = gen.genGain.gain;
    g.setValueAtTime(0, ac.currentTime);
    g.linearRampToValueAtTime(TRACK_GAIN[mode] ?? 1, ac.currentTime + Math.max(0.01, fadeIn));
    paused = false;
    diag.generations++;
    pump();
  }

  function teardownCurrent(fade = 0.08) {
    if (!currentGen) return;
    const gen = currentGen;
    currentGen = null;
    teardownGeneration(gen, { fade, now: ctx ? ctx.currentTime : null });
    diag.teardowns++;
  }

  function startMusicNow(mode, { crossfade = false } = {}) {
    if (!ctx || !songs[mode]) return;
    if (currentGen) teardownCurrent(crossfade ? 0.12 : 0.06);
    pendingMode = null;
    paused = false;
    pausePos = 0;
    startGeneration(mode, 0, {
      startDelay: crossfade ? 0.12 : SCHEDULE_LEAD,
      fadeIn: crossfade ? 0.08 : 0.05,
    });
    startScheduler();
  }

  function unlock() {
    diag.unlockCalls++;
    if (!ctx) {
      const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
      if (!AC) return Promise.resolve(false);
      try {
        ctx = new AC({ latencyHint: 'interactive' });
      } catch {
        try { ctx = new AC(); } catch { ctx = null; return Promise.resolve(false); }
      }
      buildGraph();
    }
    let p;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try { p = ctx.resume(); } catch { p = Promise.resolve(); }
    } else {
      p = Promise.resolve();
    }
    p = Promise.resolve(p).catch(() => {});
    // Музыка, запрошенная до unlock, стартует сразу после создания графа.
    if (musicMode && !paused && !currentGen) startMusicNow(musicMode, { crossfade: false });
    if (engineState.active) {
      if (engineState.stopTimer != null) { clearTimeout(engineState.stopTimer); engineState.stopTimer = null; }
      ensureEngineNodes();
      updateEngine(ctx.currentTime);
      engineState.appliedSpeed = engineState.speed;
      engineState.lastUpdate = ctx.currentTime;
    }
    return p.then(() => {
      pump();
      return ctx ? ctx.state === 'running' : false;
    }).catch(() => false);
  }

  function playMusic(mode) {
    const norm = normalizeMode(mode);
    if (!norm) return;
    if (musicMode === norm) {
      if (paused) { resumeMusic(); return; }
      if (!currentGen && ctx) { startMusicNow(norm, { crossfade: false }); return; }
      return; // уже играет — no-op по контракту
    }
    musicMode = norm;
    if (!ctx) {
      pendingMode = norm;
      return;
    }
    pendingMode = null;
    if (ctx.state === 'suspended') {
      try { const r = ctx.resume(); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch { /* noop */ }
    }
    startMusicNow(norm, { crossfade: true });
  }

  function stopMusic() {
    pendingMode = null;
    musicMode = null;
    paused = false;
    pausePos = 0;
    stopScheduler();
    if (ctx) teardownCurrent(0.1);
    schedulerStats.scheduled = 0;
    schedulerStats.loops = 0;
  }

  function pauseMusic() {
    if (!ctx || !musicMode || paused) return;
    if (!currentGen) {
      paused = true;
      pausePos = 0;
      return;
    }
    const pos = currentPosition();
    pausePos = pos;
    paused = true;
    stopScheduler();
    teardownCurrent(0.05);
  }

  function resumeMusic() {
    if (!ctx || !musicMode || !paused) return;
    if (ctx.state === 'suspended') {
      try { const r = ctx.resume(); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch { /* noop */ }
    }
    paused = false;
    startGeneration(musicMode, pausePos, { startDelay: 0.05, fadeIn: 0.04 });
    startScheduler();
  }

  function seekTo(seconds) {
    if (!ctx || !musicMode) return false;
    const L = songs[musicMode].loopDuration;
    let pos = Number(seconds);
    if (!Number.isFinite(pos)) return false;
    pos = ((pos % L) + L) % L;
    if (paused) { pausePos = pos; return true; }
    stopScheduler();
    teardownCurrent(0.06);
    startGeneration(musicMode, pos, { startDelay: 0.06, fadeIn: 0.03 });
    startScheduler();
    return true;
  }

  // -------------------------------------------------------------------------
  // Громкость, SFX, состояние
  // -------------------------------------------------------------------------

  function smoothGain(param, target, now, tau = 0.018) {
    try {
      if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
      else param.cancelScheduledValues(now);
      param.setTargetAtTime(target, now, tau);
    } catch {
      try { param.value = target; } catch { /* noop */ }
    }
  }

  function setMusicVolume(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return;
    musicVolume = clamp(n, 0, 1);
    if (musicBus && ctx) smoothGain(musicBus.gain, musicVolume, ctx.currentTime);
  }

  function setSfxVolume(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return;
    sfxVolume = clamp(n, 0, 1);
    if (sfxBus && ctx) smoothGain(sfxBus.gain, sfxVolume, ctx.currentTime);
  }

  function sfx(name, opts = {}) {
    if (!ctx || !kit || !sfxBus) return false;
    if (!hasSfx(name)) return false;
    if (ctx.state === 'suspended') {
      try { const r = ctx.resume(); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch { /* noop */ }
    }
    // Мягкий игровой микс: события race.js передают { byPlayer, targetPlayer }.
    // Чужие выстрелы/взрывы тише, попадания по игроку — чуть заметнее.
    const baseOpts = opts || {};
    const playOpts = { ...baseOpts };
    const baseVol = Number.isFinite(baseOpts.volume) ? baseOpts.volume : 1;
    if (baseOpts.byPlayer === false && baseOpts.targetPlayer !== true) playOpts.volume = clamp(baseVol * 0.62, 0, 4);
    else if (baseOpts.targetPlayer === true) playOpts.volume = clamp(baseVol * 1.12, 0, 4);
    const ok = playSfx(kit, name, sfxBus, ctx.currentTime + 0.004, playOpts);
    if (ok) diag.sfxPlayed++;
    return ok;
  }

  function getState() {
    return {
      unlocked: !!ctx,
      music: musicMode,
      ctxState: ctx ? ctx.state : 'uninitialized',
    };
  }

  // -------------------------------------------------------------------------
  // Диагностика реального времени
  // -------------------------------------------------------------------------

  function enableAnalysers() {
    if (!ctx || !graph) return null;
    if (analysers) return analysers;
    const make = (source, fftSize = 2048) => {
      const an = ctx.createAnalyser();
      an.fftSize = fftSize;
      an.smoothingTimeConstant = 0.32;
      const sink = ctx.createGain();
      sink.gain.value = 0;
      source.connect(an);
      an.connect(sink);
      sink.connect(ctx.destination);
      return an;
    };
    analysers = { master: make(graph.master), music: make(musicBus), sfx: make(sfxBus) };
    return analysers;
  }

  function readAnalyser(an) {
    const arr = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(arr);
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      const a = Math.abs(v);
      if (a > peak) peak = a;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / Math.max(1, arr.length));
    return {
      peak,
      rms,
      peakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity,
      rmsDb: rms > 0 ? 20 * Math.log10(rms) : -Infinity,
      time: ctx ? ctx.currentTime : 0,
      ctxState: ctx ? ctx.state : 'uninitialized',
    };
  }

  function getLevels(kind = 'master') {
    const ans = enableAnalysers();
    if (!ans || !ans[kind]) return { peak: 0, rms: 0, peakDb: -Infinity, rmsDb: -Infinity, time: 0, ctxState: 'uninitialized' };
    return readAnalyser(ans[kind]);
  }

  function getSpectrum(kind = 'music') {
    const ans = enableAnalysers();
    if (!ans || !ans[kind]) return null;
    const an = ans[kind];
    const bins = new Uint8Array(an.frequencyBinCount);
    an.getByteFrequencyData(bins);
    return { bins: Array.from(bins), sampleRate: ctx.sampleRate, fftSize: an.fftSize, binCount: bins.length };
  }

  function getPlayback() {
    const song = musicMode ? songs[musicMode] : null;
    return {
      mode: musicMode,
      pendingMode,
      position: currentPosition(),
      paused,
      loopDuration: song ? song.loopDuration : 0,
      bpm: song ? song.bpm : 0,
      trackGain: musicMode ? (TRACK_GAIN[musicMode] ?? 1) : null,
      scheduled: currentGen ? currentGen.scheduled : 0,
      activeVoices: currentGen ? currentGen.sources.size : 0,
      loops: currentGen ? currentGen.loopCount : 0,
      startPos: currentGen ? currentGen.startPos : null,
      loopEpoch: currentGen ? currentGen.loopEpoch : null,
      cursor: currentGen ? currentGen.cursor : null,
      musicVolume,
      sfxVolume,
      engine: { active: engineState.active, speed: engineState.speed, nodes: !!engineState.nodes },
      ctxState: ctx ? ctx.state : 'uninitialized',
      sampleRate: ctx ? ctx.sampleRate : null,
      scheduler: {
        ticks: schedulerStats.ticks,
        scheduled: schedulerStats.scheduled,
        loops: schedulerStats.loops,
        running: timer != null,
        lookahead: LOOKAHEAD,
        tickMs: SCHEDULER_TICK_MS,
        lastPumpAt: schedulerStats.lastPumpAt,
      },
      diag: { ...diag },
    };
  }

  function getSongInfo() {
    return { menu: describeSong(songs.menu), race: describeSong(songs.race) };
  }

  function getDiagnostics() {
    return {
      songs: getSongInfo(),
      playback: getPlayback(),
      sfxNames: SFX_NAMES.slice(),
      config: {
        lookahead: LOOKAHEAD,
        tickMs: SCHEDULER_TICK_MS,
        scheduleLead: SCHEDULE_LEAD,
        offlineLead: OFFLINE_LEAD,
        defaultMusicVolume: DEFAULT_MUSIC_VOLUME,
        defaultSfxVolume: DEFAULT_SFX_VOLUME,
        trackGain: TRACK_GAIN,
        master: MASTER_SETTINGS,
        fx: FX_SETTINGS,
        delayTime: {
          menu: delayTimeForSong(songs.menu),
          race: delayTimeForSong(songs.race),
        },
      },
      levels: analysers ? { master: getLevels('master'), music: getLevels('music'), sfx: getLevels('sfx') } : null,
      hasAudioContext: typeof window !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext),
      hasOfflineAudioContext: typeof window !== 'undefined' && !!(window.OfflineAudioContext || window.webkitOfflineAudioContext),
    };
  }

  // -------------------------------------------------------------------------
  // Офлайн-рендер (тесты, спектрограммы, проверка пиков)
  // -------------------------------------------------------------------------

  async function renderOfflineInternal(options = {}) {
    const OAC = typeof OfflineAudioContext !== 'undefined'
      ? OfflineAudioContext
      : (typeof webkitOfflineAudioContext !== 'undefined' ? webkitOfflineAudioContext : null);
    if (!OAC) throw new Error('OfflineAudioContext недоступен в этом окружении');
    const mode = options.mode == null ? null : normalizeMode(options.mode);
    if (options.mode != null && !mode) throw new Error(`renderOffline: неизвестный режим "${options.mode}"`);
    const song = mode ? songs[mode] : null;
    const seconds = Number(options.seconds);
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 600) {
      throw new Error('renderOffline: seconds должен быть числом в диапазоне (0, 600]');
    }
    const srRaw = Number(options.sampleRate);
    const sampleRate = Number.isFinite(srRaw) ? clamp(Math.round(srRaw), 8000, 96000) : 48000;
    const length = Math.max(1, Math.ceil(seconds * sampleRate));
    const offline = new OAC(2, length, sampleRate);
    const offKit = createSynthKit(offline);
    const master = buildMasterChain(offline, offKit);
    const mv = clamp(Number.isFinite(Number(options.musicVolume)) ? Number(options.musicVolume) : musicVolume, 0, 1);
    const sv = clamp(Number.isFinite(Number(options.sfxVolume)) ? Number(options.sfxVolume) : sfxVolume, 0, 1);
    const mBus = offline.createGain();
    mBus.gain.value = mv;
    mBus.connect(master.mix);
    const sBus = offline.createGain();
    sBus.gain.value = sv;
    sBus.connect(master.mix);

    const lead = OFFLINE_LEAD;
    const winEnd = Math.max(0, seconds - lead);

    if (song) {
      const gen = createGeneration(offline, offKit, song, { output: mBus, track: false });
      gen.genGain.gain.value = TRACK_GAIN[mode] ?? 1;
      const soloSet = resolveSoloSet(options.solo, song);
      const L = song.loopDuration;
      const loop = !!options.loop;
      let startAt = Number(options.startAt);
      if (!Number.isFinite(startAt)) startAt = 0;
      startAt = ((startAt % L) + L) % L;

      for (const ev of song.notes) {
        if (soloSet && !soloSet.has(ev.drum ? DRUM_KEY : ev.program)) continue;
        let kMin;
        let kMax;
        if (loop) {
          kMin = Math.ceil((startAt - (ev.time + ev.duration)) / L);
          kMax = Math.floor((startAt + winEnd - ev.time) / L);
        } else {
          kMin = 0;
          kMax = 0;
        }
        for (let k = kMin; k <= kMax; k++) {
          const abs = ev.time + k * L;
          const rel = abs - startAt;
          if (rel >= winEnd) continue;
          if (rel + ev.duration <= 0) continue;
          const overlapStart = Math.max(0, rel);
          const when = lead + overlapStart;
          const playDur = Math.max(0.02, ev.duration - overlapStart);
          scheduleGenerationEvent(gen, ev, when, playDur);
        }
      }
    }

    const sfxEvents = Array.isArray(options.sfx) ? options.sfx : [];
    for (const ev of sfxEvents) {
      if (!ev || typeof ev.name !== 'string') continue;
      const at = Math.max(0, Number(ev.at) || 0);
      if (at >= seconds) continue;
      playSfx(offKit, ev.name, sBus, lead + at, {
        volume: ev.volume, pan: ev.pan, pitch: ev.pitch, rate: ev.rate,
      });
    }

    diag.offlineRenders++;
    return offline.startRendering();
  }

  function renderOffline(options = {}) {
    const run = () => renderOfflineInternal(options);
    const p = offlineQueue.then(run, run);
    offlineQueue = p.catch(() => {});
    return p;
  }

  // -------------------------------------------------------------------------
  // Публичный API (строго по контракту) и debug
  // -------------------------------------------------------------------------

  const api = {
    unlock,
    playMusic,
    stopMusic,
    pauseMusic,
    resumeMusic,
    setMusicVolume,
    setSfxVolume,
    sfx,
    setEngine,
    getState,
  };

  const debugApi = {
    // доступ к внутренностям для тестов/демо
    get ctx() { return ctx; },
    get kit() { return kit; },
    get graph() { return graph; },
    get currentGeneration() { return currentGen; },
    enableAnalysers,
    getAnalysers() { return analysers; },
    getLevels,
    getSpectrum,
    getPlayback,
    getSongInfo,
    getDiagnostics,
    seek: seekTo,
    renderOffline,
    getSfxNames() { return SFX_NAMES.slice(); },
    getSong: (mode) => songs[normalizeMode(mode) || mode] || null,
    config: {
      lookahead: LOOKAHEAD,
      tickMs: SCHEDULER_TICK_MS,
      scheduleLead: SCHEDULE_LEAD,
      offlineLead: OFFLINE_LEAD,
      defaultMusicVolume: DEFAULT_MUSIC_VOLUME,
      defaultSfxVolume: DEFAULT_SFX_VOLUME,
      trackGain: TRACK_GAIN,
      master: MASTER_SETTINGS,
      fx: FX_SETTINGS,
      songFiles: SONG_FILES,
    },
  };

  return { api, debug: debugApi, songs };
}
