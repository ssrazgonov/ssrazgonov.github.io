// Retro Madness — диагностика звука: офлайн-рендеры, пики, спектр, петля, SFX.
// Запускается из audio-test.html (кнопка «Диагностика») и из браузерного теста.
// Не требует Node: получает debug-API движка и возвращает отчёт + WAV (base64).

import { analyzeBuffer, measureBuffer, windowStats, encodeWavBase64, analyzeSpectrum } from './analysis.mjs';

export const DIAGNOSTIC_CONFIG = Object.freeze({
  // Полные миксы: плотные участки с максимальным составом инструментов.
  mixes: {
    menu: { startAt: 40.5, seconds: 12, label: 'Poet — полный состав (40.5–52.5 с)' },
    race: { startAt: 96, seconds: 12, label: 'RedSector — плотный участок (96–108 с)' },
  },
  // Склейка петли: конец трека + начало следующей итерации.
  loops: {
    menu: { startAt: 202, seconds: 12, loop: true, label: 'Poet — склейка петли (202 с → 210 с → 0 с)' },
    race: { startAt: 140, seconds: 10, loop: true, label: 'RedSector — склейка петли (140 с → 147.27 с → 0 с)' },
  },
  // Отдельные инструменты (соло) для проверки баланса микса.
  stems: [
    { key: 'menu_drums', mode: 'menu', solo: 'drums', startAt: 40.5, seconds: 8 },
    { key: 'menu_bass', mode: 'menu', solo: 'bass', startAt: 40.5, seconds: 8 },
    { key: 'menu_rhythm', mode: 'menu', solo: 'rhythm', startAt: 40.5, seconds: 8 },
    { key: 'menu_lead', mode: 'menu', solo: 'lead', startAt: 40.5, seconds: 8 },
    { key: 'menu_clean', mode: 'menu', solo: 'clean', startAt: 40.5, seconds: 8 },
    { key: 'menu_choir', mode: 'menu', solo: 'choir', startAt: 16, seconds: 8 },
    { key: 'menu_strings', mode: 'menu', solo: 'strings', startAt: 36.5, seconds: 5 },
    { key: 'race_drums', mode: 'race', solo: 'drums', startAt: 96, seconds: 8 },
    { key: 'race_bass', mode: 'race', solo: 'bass', startAt: 96, seconds: 8 },
    { key: 'race_rhythm', mode: 'race', solo: 'rhythm', startAt: 96, seconds: 8 },
    { key: 'race_lead', mode: 'race', solo: 'lead', startAt: 96, seconds: 8 },
    { key: 'race_choir', mode: 'race', solo: 'choir', startAt: 112, seconds: 8 },
  ],
  // Худший случай по пикам: плотный металл + почти все SFX подряд на максимальной громкости.
  worstCaseEvents: [
    { name: 'explosion', at: 0.5 },
    { name: 'shoot_mg', at: 1.0 }, { name: 'shoot_mg', at: 1.16 }, { name: 'shoot_mg', at: 1.32 },
    { name: 'shoot_shotgun', at: 1.8 }, { name: 'shoot_rocket', at: 2.5 },
    { name: 'explosion', at: 3.2 }, { name: 'mine_drop', at: 4.0 }, { name: 'hit', at: 4.5 },
    { name: 'finish', at: 5.2 }, { name: 'bump', at: 7.2 }, { name: 'low_hp', at: 8.0 },
    { name: 'shield_hit', at: 9.0 }, { name: 'respawn', at: 10.0 }, { name: 'countdown', at: 10.8 },
    { name: 'go', at: 11.2 }, { name: 'buy', at: 11.6 }, { name: 'error', at: 11.9 },
  ],
  // Проверка штатных громкостей из профиля игры: musicVolume=0.7, sfxVolume=0.8.
  // Убеждаемся, что в заезде музыка не тонет под SFX и микширование без клиппинга.
  defaultVolumes: {
    mode: 'race',
    startAt: 96,
    seconds: 8,
    musicVolume: 0.7,
    sfxVolume: 0.8,
    events: [
      { name: 'explosion', at: 0.5 }, { name: 'shoot_mg', at: 1.2 }, { name: 'shoot_mg', at: 1.36 },
      { name: 'shoot_mg', at: 1.52 }, { name: 'shoot_shotgun', at: 2.0 }, { name: 'shoot_rocket', at: 2.7 },
      { name: 'explosion', at: 3.4 }, { name: 'finish', at: 5.0 }, { name: 'low_hp', at: 6.0 }, { name: 'bump', at: 6.8 },
    ],
  },
  sfxSeconds: 2.0,
  sfxAt: 0.05,
  showcaseGap: 0.14,
  sampleRate: 48000,
});

const SFX_EXPECTED = [
  'ui_move', 'ui_select', 'ui_back', 'buy', 'error',
  'shoot_mg', 'shoot_shotgun', 'shoot_rocket', 'mine_drop', 'explosion',
  'hit', 'shield_hit', 'countdown', 'go', 'finish', 'respawn', 'low_hp', 'bump',
];

const round = (x, d = 4) => (Number.isFinite(x) ? +x.toFixed(d) : x);

function buildChecks(report) {
  const checks = [];
  const add = (id, ok, detail) => checks.push({ id, ok: !!ok, detail });
  const mixKeys = ['menu', 'race', 'worstCase'];
  let maxPeak = 0;
  let anyClip = 0;
  for (const k of mixKeys) {
    const item = k === 'worstCase' ? report.worstCaseMix : report.mixes[k];
    if (!item) continue;
    const s = item.stats;
    maxPeak = Math.max(maxPeak, s.peak);
    anyClip += s.clippedSamples;
    add(`no_clip_${k}`, s.clippedSamples === 0, `peak=${s.peak} (${s.peakDb} dBFS), клипнутых сэмплов: ${s.clippedSamples}`);
    add(`peak_below_ceiling_${k}`, s.peak < 0.96, `peak=${s.peak} < 0.96 (потолок лимитера ≈0.933)`);
    add(`reasonable_level_${k}`, s.rmsDb > -23 && s.rmsDb < -11, `RMS=${s.rms} (${s.rmsDb} dBFS)`);
    add(`no_limiter_crush_${k}`, s.pctOver90 < 1.0, `доля сэмплов ≥0.9: ${s.pctOver90}%`);
  }
  add('all_mixes_no_clip', anyClip === 0, `всего клипнутых сэмплов: ${anyClip}; макс. пик: ${round(maxPeak, 4)}`);

  // Спектральный баланс: плотный рок/метал, а не «пищалка».
  for (const mode of ['menu', 'race']) {
    const sp = report.mixes[mode] && report.mixes[mode].spectrum;
    if (!sp || !sp.bands) continue;
    const pct = Object.fromEntries(sp.bands.map((b) => [b.key, b.pct]));
    const low = (pct.sub || 0) + (pct.bass || 0);
    const mid = (pct.lowmid || 0) + (pct.mid || 0);
    const high = (pct.highmid || 0) + (pct.high || 0);
    add(`spectrum_low_${mode}`, low >= 12, `низ (20–250 Гц): ${round(low, 1)}%`);
    add(`spectrum_mid_${mode}`, mid >= 20, `середина (250–2000 Гц): ${round(mid, 1)}%`);
    // 6%+ энергии выше 2 кГц — норма для плотного рок/метал-микса (не «пищалка» и не «каша»).
    add(`spectrum_high_${mode}`, high >= 6, `верх (2–16 кГц): ${round(high, 1)}%`);
    add(`spectrum_not_squeaky_${mode}`, sp.centroidHz >= 300 && sp.centroidHz <= 1800, `центроид: ${sp.centroidHz} Гц, rolloff85: ${sp.rolloff85Hz} Гц`);
  }

  // Баланс инструментов.
  for (const [key, item] of Object.entries(report.stems || {})) {
    const s = item.stats;
    add(`stem_audible_${key}`, s.rms > 0.005 && s.rmsDb > -42, `RMS=${s.rms} (${s.rmsDb} dBFS), peak=${s.peak}`);
    add(`stem_not_dominant_${key}`, s.rmsDb < -14, `RMS=${s.rmsDb} dBFS`);
  }
  if (report.stems) {
    for (const [mode, keys] of Object.entries({ menu: ['menu_drums', 'menu_bass', 'menu_rhythm', 'menu_lead', 'menu_clean'], race: ['race_drums', 'race_bass', 'race_rhythm', 'race_lead'] })) {
      const vals = keys.map((k) => report.stems[k] && report.stems[k].stats.rmsDb).filter((x) => Number.isFinite(x));
      if (vals.length) {
        const spread = Math.max(...vals) - Math.min(...vals);
        add(`stem_balance_${mode}`, spread <= 11, `разброс RMS основных шин ${mode}: ${round(spread, 1)} дБ`);
      }
    }
  }

  // Петля.
  for (const [mode, lp] of Object.entries(report.loops || {})) {
    const s = lp;
    add(`loop_after_audible_${mode}`, s.after.rms > 0.015, `RMS после склейки: ${s.after.rms} (${s.after.rmsDb} dBFS)`);
    add(`loop_before_audible_${mode}`, s.before.rms > 0.015, `RMS до склейки: ${s.before.rms} (${s.before.rmsDb} dBFS)`);
    add(`loop_no_clip_${mode}`, s.all.clippedSamples === 0, `клипнутых сэмплов: ${s.all.clippedSamples}, peak=${s.all.peak}`);
    add(`loop_wrap_played_${mode}`, s.afterLastAbs > s.boundarySec + 0.3, `звук после склейки до ${s.afterLastAbs} с (граница ${s.boundarySec} с)`);
    add(`loop_no_gap_${mode}`, s.maxSilentGapSec <= 0.7, `макс. пауза около склейки: ${s.maxSilentGapSec} с`);
  }

  // SFX.
  const sfxNames = Object.keys(report.sfx || {});
  add('sfx_all_names', SFX_EXPECTED.every((n) => sfxNames.includes(n)) && sfxNames.length === SFX_EXPECTED.length, `синтезировано ${sfxNames.length}/${SFX_EXPECTED.length} SFX`);
  const silent = [];
  const tooLoud = [];
  const clippedSfx = [];
  for (const [name, v] of Object.entries(report.sfx || {})) {
    if (v.stats.peak < 0.05 || v.stats.rms < 0.001) silent.push(name);
    if (v.stats.peak > 0.98) tooLoud.push(name);
    if (v.stats.clippedSamples > 0) clippedSfx.push(name);
  }
  add('sfx_all_audible', silent.length === 0, silent.length ? `тихие/пустые: ${silent.join(', ')}` : 'все 18 SFX дают ненулевой сигнал');
  add('sfx_all_controlled', tooLoud.length === 0, tooLoud.length ? `слишком громкие: ${tooLoud.join(', ')}` : 'все SFX ниже 0.98 peak');
  add('sfx_no_clipping', clippedSfx.length === 0, clippedSfx.length ? `клиппинг: ${clippedSfx.join(', ')}` : 'клиппинга нет');
  const tails = Object.values(report.sfx || {}).map((v) => v.tailSec);
  if (tails.length) {
    add('sfx_tails_short', Math.max(...tails) <= 1.5, `макс. длительность SFX: ${round(Math.max(...tails), 3)} с`);
  }
  add('sfx_showcase_no_clip', report.sfxShowcase && report.sfxShowcase.stats.clippedSamples === 0, report.sfxShowcase ? `peak=${report.sfxShowcase.stats.peak}, RMS=${report.sfxShowcase.stats.rmsDb} dBFS` : 'нет данных');

  // Штатные громкости профиля: музыка 0.7, эффекты 0.8.
  const dv = report.defaultVolumes;
  if (dv) {
    add('default_no_clip', dv.withSfx.stats.clippedSamples === 0 && dv.withSfx.stats.peak < 0.95, `музыка+SFX при 0.7/0.8: peak=${dv.withSfx.stats.peak}, клипнутых: ${dv.withSfx.stats.clippedSamples}`);
    add('default_music_kept', dv.withSfx.stats.rms >= dv.musicOnly.stats.rms * 0.85, `RMS музыки ${dv.musicOnly.stats.rmsDb} дБ; с SFX ${dv.withSfx.stats.rmsDb} дБ (музыка не пропадает)`);
    add('default_sfx_audible', dv.sfxOnly.stats.peak >= dv.musicOnly.stats.rms * 3.0, `пик SFX ${dv.sfxOnly.stats.peak} против RMS музыки ${dv.musicOnly.stats.rms}`);
    add('default_sfx_not_drowning', dv.withSfx.stats.rms <= dv.musicOnly.stats.rms * 1.9, `RMS микса с SFX ${dv.withSfx.stats.rmsDb} дБ против музыки ${dv.musicOnly.stats.rmsDb} дБ`);
  }

  return checks;
}

/**
 * Полный прогон диагностики. Все рендеры идут через OfflineAudioContext (не мешают живому звуку).
 * @param {object} debug debug-API движка (audio.__debug)
 * @param {{includeWav?: boolean, onProgress?: (msg:string, done:number, total:number)=>void}} [options]
 * @returns {Promise<{report: object, wavs: Record<string, {base64:string, bytes:number, duration:number, sampleRate:number, channels:number}>}>}
 */
export async function runDiagnostics(debug, options = {}) {
  const { includeWav = true, onProgress = null } = options;
  const cfg = DIAGNOSTIC_CONFIG;
  const sr = cfg.sampleRate;
  const totalSteps = 2 + 2 + cfg.stems.length + 1 + SFX_EXPECTED.length + 1; // приблизительно для прогресса
  let step = 0;
  const progress = (msg) => {
    step++;
    if (onProgress) {
      try { onProgress(msg, step, totalSteps); } catch { /* noop */ }
    }
  };
  const offline = (opts) => debug.renderOffline({ musicVolume: 1, sfxVolume: 1, sampleRate: sr, ...opts });
  const wavs = {};
  const addWav = (name, buffer) => {
    if (!includeWav) return;
    const w = encodeWavBase64(buffer);
    wavs[name] = { base64: w.base64, bytes: w.bytes, duration: w.duration, sampleRate: w.sampleRate, channels: w.channels };
  };

  const songInfo = debug.getSongInfo();
  const report = {
    tool: 'retro-madness/audio diagnostics',
    generatedAt: new Date().toISOString(),
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'node',
    config: debug.config || null,
    trackGain: debug.config ? debug.config.trackGain : null,
    songs: songInfo,
    offlineLeadSec: 0.05,
    mixes: {},
    loops: {},
    stems: {},
    sfx: {},
    sfxShowcase: null,
    worstCaseMix: null,
    checks: [],
  };

  // 1. Полные миксы.
  const mixBuffers = {};
  for (const mode of ['menu', 'race']) {
    const seg = cfg.mixes[mode];
    progress(`Рендер микса: ${seg.label}`);
    const buf = await offline({ mode, startAt: seg.startAt, seconds: seg.seconds, loop: false });
    mixBuffers[mode] = buf;
    report.mixes[mode] = {
      label: seg.label,
      startAt: seg.startAt,
      seconds: seg.seconds,
      ...analyzeBuffer(buf),
    };
    addWav(`${mode}_segment`, buf);
  }

  // 2. Склейка петли.
  for (const mode of ['menu', 'race']) {
    const seg = cfg.loops[mode];
    progress(`Рендер склейки петли: ${seg.label}`);
    const buf = await offline({ mode, startAt: seg.startAt, seconds: seg.seconds, loop: true });
    const lead = report.offlineLeadSec;
    const L = songInfo[mode].loopDuration;
    const boundarySec = lead + (L - seg.startAt);
    const before = measureBuffer(buf, { from: lead, to: Math.max(lead + 0.05, boundarySec - 0.03) });
    const after = measureBuffer(buf, { from: Math.min(seg.seconds - 0.1, boundarySec + 0.06), to: seg.seconds });
    const win = windowStats(buf, 0.03, { from: Math.max(0, boundarySec - 0.45), to: Math.min(seg.seconds, boundarySec + 0.6) });
    let maxSilentGapSec = 0;
    let gapStart = null;
    for (const w of win) {
      if (w.peak < 0.004) {
        if (gapStart == null) gapStart = w.t;
        maxSilentGapSec = Math.max(maxSilentGapSec, w.t + 0.03 - gapStart);
      } else {
        gapStart = null;
      }
    }
    report.loops[mode] = {
      label: seg.label,
      startAt: seg.startAt,
      seconds: seg.seconds,
      loop: true,
      loopDuration: L,
      boundarySec: round(boundarySec, 4),
      all: measureBuffer(buf),
      before,
      after,
      afterLastAbs: round(after.from + after.lastNonSilentSec, 3),
      windows: win,
      maxSilentGapSec: round(maxSilentGapSec, 3),
    };
    addWav(`${mode}_loop`, buf);
  }

  // 3. Соло-инструменты.
  for (const st of cfg.stems) {
    progress(`Соло-инструмент: ${st.key}`);
    const buf = await offline({ mode: st.mode, startAt: st.startAt, seconds: st.seconds, solo: st.solo, loop: false });
    report.stems[st.key] = {
      mode: st.mode,
      solo: st.solo,
      startAt: st.startAt,
      seconds: st.seconds,
      ...analyzeBuffer(buf),
    };
  }

  // 4. SFX по одному.
  const sfxTails = {};
  for (const name of SFX_EXPECTED) {
    progress(`SFX: ${name}`);
    const buf = await offline({ mode: null, seconds: cfg.sfxSeconds, sfx: [{ name, at: cfg.sfxAt }] });
    const stats = measureBuffer(buf);
    const lead = report.offlineLeadSec;
    const tailSec = Math.max(0, stats.lastNonSilentSec);
    sfxTails[name] = tailSec;
    report.sfx[name] = {
      stats,
      tailSec: round(tailSec, 3),
      durationSec: round(tailSec, 3),
    };
  }
  const missing = SFX_EXPECTED.filter((n) => !report.sfx[n]);
  for (const name of missing) {
    report.sfx[name] = { stats: null, tailSec: 0, error: 'не синтезирован' };
  }

  // 5. Демо-лента всех SFX (для прослушивания/спектрограммы).
  progress('Сборка демо-ленты SFX');
  {
    const events = [];
    let t = 0.12;
    for (const name of SFX_EXPECTED) {
      events.push({ name, at: +t.toFixed(3) });
      t += Math.max(0.22, (sfxTails[name] || 0.3) + cfg.showcaseGap);
    }
    const seconds = Math.min(30, Math.ceil((t + 0.35) * 10) / 10);
    const buf = await offline({ mode: null, seconds, sfx: events });
    report.sfxShowcase = { totalSeconds: seconds, events, ...analyzeBuffer(buf) };
    addWav('sfx_showcase', buf);
  }

  // 6. Худший случай: плотный металл + почти все SFX на максимуме.
  progress('Худший случай: металл + все SFX');
  {
    const seg = cfg.mixes.race;
    const buf = await offline({ mode: 'race', startAt: seg.startAt, seconds: seg.seconds, sfx: cfg.worstCaseEvents });
    report.worstCaseMix = {
      label: 'RedSector 96–108 с + 18 SFX на максимальной громкости',
      startAt: seg.startAt,
      seconds: seg.seconds,
      events: cfg.worstCaseEvents,
      ...analyzeBuffer(buf),
    };
    addWav('worst_case', buf);
  }

  // 7. Штатные громкости профиля (0.7 / 0.8): музыка не тонет под SFX.
  progress('Штатные громкости: музыка 0.7 + SFX 0.8');
  {
    const dc = cfg.defaultVolumes;
    const common = {
      mode: dc.mode, startAt: dc.startAt, seconds: dc.seconds,
      musicVolume: dc.musicVolume, sfxVolume: dc.sfxVolume,
    };
    const musicOnly = await offline(common);
    const withSfx = await offline({ ...common, sfx: dc.events });
    const sfxOnly = await offline({
      mode: null, seconds: 2.4, musicVolume: dc.musicVolume, sfxVolume: dc.sfxVolume,
      sfx: dc.events.filter((e) => e.at < 2.3),
    });
    report.defaultVolumes = {
      label: 'RedSector 96–104 с, musicVolume=0.7, sfxVolume=0.8',
      musicVolume: dc.musicVolume,
      sfxVolume: dc.sfxVolume,
      events: dc.events,
      musicOnly: { stats: measureBuffer(musicOnly) },
      withSfx: { stats: measureBuffer(withSfx) },
      sfxOnly: { stats: measureBuffer(sfxOnly) },
    };
  }

  report.checks = buildChecks(report);
  report.summary = {
    passed: report.checks.filter((c) => c.ok).length,
    failed: report.checks.filter((c) => !c.ok).length,
    total: report.checks.length,
  };
  return { report, wavs };
}

export { SFX_EXPECTED };
