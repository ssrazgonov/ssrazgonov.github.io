// Retro Madness — аудио-граф: мастер-цепочка (компрессор → мягкий лимитер),
// генерация трека (шины инструментов, посылы, реверб/дилей/хорус) и планирование событий.
// Используется и в реальном времени, и в OfflineAudioContext (тесты/демо).

import { clamp, makeFilter } from './dsp.js';
import {
  scheduleProgramNote, scheduleDrumNote, getInstrumentMix, DRUM_KEY,
} from './synth.js';

// Все инструментальные шины, которые могут встретиться в песнях (+ ударные).
const BUS_PROGRAMS = [DRUM_KEY, 27, 29, 30, 33, 34, 48, 53];

// Эквалайзер на шинах: убираем «кашу» в районе 250–350 Гц и добавляем
// читаемость/воздух инструментам. Это дешевле, чем EQ на каждой ноте.
const BUS_EQ = Object.freeze({
  [DRUM_KEY]: [
    { type: 'peaking', freq: 250, q: 0.8, gain: -2.5 },
    { type: 'highshelf', freq: 3500, gain: 4.5 },
  ],
  27: [
    { type: 'peaking', freq: 280, q: 0.9, gain: -2.0 },
    { type: 'highshelf', freq: 3200, gain: 3.0 },
  ],
  29: [
    { type: 'peaking', freq: 300, q: 0.9, gain: -2.0 },
    { type: 'peaking', freq: 1500, q: 0.8, gain: 4.0 },
    { type: 'highshelf', freq: 4800, gain: 2.5 },
  ],
  30: [
    { type: 'peaking', freq: 320, q: 0.9, gain: -3.5 },
    { type: 'peaking', freq: 1400, q: 0.8, gain: 5.5 },
    { type: 'highshelf', freq: 4500, gain: 3.5 },
  ],
  33: [
    { type: 'peaking', freq: 500, q: 1.0, gain: 3.0 },
    { type: 'highshelf', freq: 2500, gain: 2.0 },
  ],
  34: [
    { type: 'peaking', freq: 800, q: 1.0, gain: 4.5 },
    { type: 'highshelf', freq: 3000, gain: 3.0 },
  ],
  48: [
    { type: 'peaking', freq: 350, q: 0.9, gain: -2.0 },
    { type: 'highshelf', freq: 3000, gain: 3.0 },
  ],
  53: [
    { type: 'peaking', freq: 350, q: 0.9, gain: -2.0 },
    { type: 'peaking', freq: 900, q: 0.9, gain: 2.0 },
    { type: 'highshelf', freq: 3200, gain: 3.0 },
  ],
});

export const MASTER_SETTINGS = Object.freeze({
  threshold: -14,
  knee: 10,
  ratio: 3,
  attack: 0.005,
  release: 0.2,
  preLimiter: 0.86,
});

export const FX_SETTINGS = Object.freeze({
  reverbReturn: 0.46,
  delayFeedback: 0.27,
  delayReturn: 0.36,
  delayFeedbackLp: 2800,
  chorusDelay: 0.019,
  chorusDepth: 0.0032,
  chorusRate: 0.37,
  chorusReturn: 0.52,
  haasDelay: 0.017,
  haasPan: 0.62,
});

// Мастер-цепочка: сумма шин → DC-фильтр (24 Гц) → компрессор → пред-гейн →
// мягкий лимитер → выход.
// Лимитер — WaveShaper с кривой, которая до 0.72 линейна, а выше плавно насыщается
// и никогда не превышает ~0.933 (вход > 1 клэмпится к краю кривой). Это гарантирует
// отсутствие цифрового клиппинга даже при максимальных громкостях.
export function buildMasterChain(ac, kit, settings = MASTER_SETTINGS) {
  const mix = ac.createGain();
  mix.gain.value = 1;
  const dcBlock = makeFilter(ac, 'highpass', 28, 0.7);

  const compressor = ac.createDynamicsCompressor();
  compressor.threshold.value = settings.threshold;
  compressor.knee.value = settings.knee;
  compressor.ratio.value = settings.ratio;
  compressor.attack.value = settings.attack;
  compressor.release.value = settings.release;

  const preLimiter = ac.createGain();
  preLimiter.gain.value = settings.preLimiter;

  const limiter = ac.createWaveShaper();
  limiter.curve = kit.limiterCurve();
  limiter.oversample = 'none';

  const master = ac.createGain();
  master.gain.value = 1;

  mix.connect(dcBlock);
  dcBlock.connect(compressor);
  compressor.connect(preLimiter);
  preLimiter.connect(limiter);
  limiter.connect(master);
  master.connect(ac.destination);

  return { mix, dcBlock, compressor, preLimiter, limiter, master };
}

export function delayTimeForSong(song) {
  const bpm = song && Number.isFinite(song.bpm) && song.bpm > 0 ? song.bpm : 140;
  // Деликатный дилей в темп: пунктирная восьмая (0.75 доли).
  return clamp((60 / bpm) * 0.75, 0.12, 0.6);
}

/**
 * Создаёт «генерацию» трека: шины инструментов, эффекты и общий гейн, который
 * можно плавно погасить при паузе/стопе/смене трека.
 * @param {BaseAudioContext} ac
 * @param {object} kit SynthKit
 * @param {object} song распарсенная песня
 * @param {{output?: AudioNode, track?: boolean}} opts output — куда идёт genGain (music bus)
 */
export function createGeneration(ac, kit, song, { output, track = true } = {}) {
  if (!output) throw new Error('createGeneration: не передан output');
  const genGain = ac.createGain();
  genGain.gain.value = 1;
  genGain.connect(output);

  // --- Реверб: свёртка с синтезированным импульсным откликом ---
  const reverbIn = ac.createGain();
  const convolver = ac.createConvolver();
  convolver.normalize = false;
  convolver.buffer = kit.impulse;
  const reverbOut = ac.createGain();
  reverbOut.gain.value = FX_SETTINGS.reverbReturn;
  reverbIn.connect(convolver);
  convolver.connect(reverbOut);
  reverbOut.connect(genGain);

  // --- Дилей с обратной связью и приглушением повторов ---
  const delayIn = ac.createGain();
  const delay = ac.createDelay(1.0);
  delay.delayTime.value = delayTimeForSong(song);
  const delayFbLp = makeFilter(ac, 'lowpass', FX_SETTINGS.delayFeedbackLp, 0.7);
  const delayFb = ac.createGain();
  delayFb.gain.value = FX_SETTINGS.delayFeedback;
  delay.connect(delayFbLp);
  delayFbLp.connect(delayFb);
  delayFb.connect(delay);
  const delayOut = ac.createGain();
  delayOut.gain.value = FX_SETTINGS.delayReturn;
  delayIn.connect(delay);
  delay.connect(delayOut);
  delayOut.connect(genGain);

  // --- Хорус: модулированная задержка ---
  const chorusIn = ac.createGain();
  const chorusDelay = ac.createDelay(0.1);
  chorusDelay.delayTime.value = FX_SETTINGS.chorusDelay;
  const chorusLfo = ac.createOscillator();
  chorusLfo.type = 'sine';
  chorusLfo.frequency.value = FX_SETTINGS.chorusRate;
  const chorusDepth = ac.createGain();
  chorusDepth.gain.value = FX_SETTINGS.chorusDepth;
  chorusLfo.connect(chorusDepth);
  chorusDepth.connect(chorusDelay.delayTime);
  chorusLfo.start();
  const chorusOut = ac.createGain();
  chorusOut.gain.value = FX_SETTINGS.chorusReturn;
  chorusIn.connect(chorusDelay);
  chorusDelay.connect(chorusOut);
  chorusOut.connect(genGain);

  // --- Haas-расширение для ритм-гитары (короткая задержка в противоположную панораму) ---
  const haasIn = ac.createGain();
  const haasDelay = ac.createDelay(0.1);
  haasDelay.delayTime.value = FX_SETTINGS.haasDelay;
  const haasPan = ac.createStereoPanner();
  haasPan.pan.value = FX_SETTINGS.haasPan;
  haasIn.connect(haasDelay);
  haasDelay.connect(haasPan);
  haasPan.connect(genGain);

  // --- Шины инструментов ---
  const buses = new Map();
  for (const program of BUS_PROGRAMS) {
    const mix = getInstrumentMix(program);
    const bus = ac.createGain();
    bus.gain.value = mix.trim;
    // Цепочка шинного EQ: bus → [biquad...] → panner.
    let eqTail = bus;
    for (const eq of BUS_EQ[program] || []) {
      const f = ac.createBiquadFilter();
      f.type = eq.type;
      f.frequency.value = eq.freq;
      f.Q.value = eq.q ?? 0.7;
      if (eq.gain != null) f.gain.value = eq.gain;
      eqTail.connect(f);
      eqTail = f;
    }
    const panner = ac.createStereoPanner();
    panner.pan.value = mix.pan || 0;
    eqTail.connect(panner);
    panner.connect(genGain);
    if (mix.reverb) {
      const send = ac.createGain();
      send.gain.value = mix.reverb;
      panner.connect(send);
      send.connect(reverbIn);
    }
    if (mix.delay) {
      const send = ac.createGain();
      send.gain.value = mix.delay;
      panner.connect(send);
      send.connect(delayIn);
    }
    if (mix.chorus) {
      const send = ac.createGain();
      send.gain.value = mix.chorus;
      panner.connect(send);
      send.connect(chorusIn);
    }
    if (mix.haas) {
      const send = ac.createGain();
      send.gain.value = mix.haas;
      panner.connect(send);
      send.connect(haasIn);
    }
    buses.set(program, bus);
  }

  // Запасная шина для неизвестных программ (парсер дружелюбен к любому GM).
  const fallbackBus = ac.createGain();
  fallbackBus.gain.value = 0.85;
  const fallbackPan = ac.createStereoPanner();
  fallbackPan.pan.value = 0;
  fallbackBus.connect(fallbackPan);
  fallbackPan.connect(genGain);
  const fallbackSend = ac.createGain();
  fallbackSend.gain.value = 0.2;
  fallbackPan.connect(fallbackSend);
  fallbackSend.connect(reverbIn);

  const gen = {
    ac,
    kit,
    song,
    genGain,
    buses,
    fallbackBus,
    sources: new Set(),
    scheduled: 0,
    destroyed: false,
    track,
    // Эффекты оставлены для отладки/диагностики.
    fx: { reverbIn, convolver, reverbOut, delayIn, delay, delayOut, chorusIn, chorusDelay, chorusOut, haasIn, haasPan, chorusLfo },
    addSource(src) {
      if (!track || !src || typeof src.addEventListener !== 'function') return;
      gen.sources.add(src);
      src.addEventListener('ended', () => { gen.sources.delete(src); }, { once: true });
    },
  };
  return gen;
}

/** Событие парсера → голос синтезатора. */
export function scheduleGenerationEvent(gen, ev, when, duration) {
  const program = ev.drum ? DRUM_KEY : ev.program;
  const bus = gen.buses.get(program) || gen.fallbackBus;
  let sources;
  if (ev.drum || ev.channel === 9) {
    sources = scheduleDrumNote(gen.kit, bus, ev.note, ev.velocity, when, duration);
  } else {
    sources = scheduleProgramNote(gen.kit, bus, ev.program, ev.note, ev.velocity, when, duration);
  }
  for (const s of sources) gen.addSource(s);
  gen.scheduled++;
  return sources;
}

/** Первый индекс события с time >= target (бинарный поиск). */
export function lowerBound(events, target) {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].time < target) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/**
 * Мгновенно гасит генерацию: плавно закрывает genGain и останавливает все голоса.
 * Используется для паузы, стопа и смены трека (старая генерация доживает кроссфейд).
 */
export function teardownGeneration(gen, { fade = 0.07, now = null } = {}) {
  if (!gen || gen.destroyed) return;
  gen.destroyed = true;
  const ac = gen.ac;
  const t = now == null ? ac.currentTime : now;
  const g = gen.genGain.gain;
  try {
    if (typeof g.cancelAndHoldAtTime === 'function') {
      g.cancelAndHoldAtTime(t);
    } else {
      const cur = g.value;
      g.cancelScheduledValues(t);
      g.setValueAtTime(cur, t);
    }
    g.linearRampToValueAtTime(0, t + fade + 0.01);
  } catch { /* noop */ }

  const stopAt = t + fade + 0.03;
  for (const src of gen.sources) {
    try { src.stop(stopAt); } catch { /* уже остановлен */ }
  }
  gen.sources.clear();
  try { gen.fx.chorusLfo.stop(stopAt); } catch { /* noop */ }

  // Отключаем узел после затухания, чтобы не копить граф.
  if (typeof setTimeout === 'function') {
    setTimeout(() => {
      try { gen.genGain.disconnect(); } catch { /* noop */ }
    }, Math.max(30, Math.ceil((fade + 0.14) * 1000)));
  } else {
    try { gen.genGain.disconnect(); } catch { /* noop */ }
  }
}
