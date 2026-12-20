#!/usr/bin/env node
// Retro Madness — быстрый браузерный smoke-тест звука (~20–30 с, без тяжёлой диагностики).
// Проверяет финальную сборку: API, unlock, меню/заезд, паузу/резюм, переход петли,
// SFX, гул двигателя и два коротких офлайн-рендера (пики/клиппинг/RMS/спектр).
//
//   node retro-madness/tools/audio/smoke.mjs
// Сервер 127.0.0.1:8081 поднимается автоматически, если не запущен.
// Переменные: CHROME_PATH, AUDIO_TEST_PORT, PYTHON.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(HERE, '..', '..');
const WORKSPACE_ROOT = path.resolve(PROJECT_ROOT, '..');
const PORT = Number(process.env.AUDIO_TEST_PORT || 8081);
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PYTHON = process.env.PYTHON || 'python';
const require = createRequire(path.join(WORKSPACE_ROOT, '_tools', 'package.json'));
const puppeteer = require('puppeteer-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function probe(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.setTimeout(900, () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

async function ensureServer() {
  if (await probe(`${BASE}/audio-test.html`)) return { started: false, child: null };
  const child = spawn(PYTHON, ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', PROJECT_ROOT], {
    cwd: WORKSPACE_ROOT, stdio: 'ignore',
  });
  child.on('error', () => {});
  for (let i = 0; i < 80; i++) {
    await sleep(150);
    if (await probe(`${BASE}/audio-test.html`)) return { started: true, child };
  }
  try { child.kill(); } catch { /* noop */ }
  throw new Error(`Не удалось поднять сервер на ${BASE}`);
}

const server = await ensureServer();
let browser = null;
let code = 0;
try {
  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    protocolTimeout: 180000,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e && e.stack ? e.stack : e)));
  await page.goto(`${BASE}/audio-test.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__audioTest && (window.__audioTest.ready || window.__audioTest.error), { timeout: 30000 });
  const res = await page.evaluate(async () => {
    const out = {};
    const { createAudio } = await import('/src/audio/index.js');
    const { analyzeBuffer } = await import('/tools/audio/analysis.mjs');
    const audio = window.__audioTest.audio;
    const dbg = window.__audioTest.debug;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const maxOf = (arr, p) => arr.reduce((m, o) => Math.max(m, p.split('.').reduce((a, k) => (a == null ? a : a[k]), o) || 0), 0);
    const sample = async (ms, step = 70) => {
      const res = [];
      const end = performance.now() + ms;
      while (performance.now() < end) {
        const pb = dbg.getPlayback();
        res.push({ pos: pb.position, loops: pb.loops, master: dbg.getLevels('master'), music: dbg.getLevels('music'), sfx: dbg.getLevels('sfx'), pb });
        await wait(step);
      }
      return res;
    };
    out.apiKeys = Object.keys(audio);
    out.exports = Object.keys(await import('/src/audio/index.js'));
    out.state0 = audio.getState();
    out.sfxBefore = audio.sfx('ui_move');
    audio.playMusic('menu');
    out.beforeUnlock = audio.getState();
    out.trackGain = dbg.config.trackGain;
    const a2 = await createAudio({ basePath: '/assets/music/' });
    out.apiKeys2 = Object.keys(a2);
    await audio.unlock();
    await wait(500);
    out.afterUnlock = audio.getState();
    dbg.enableAnalysers();
    // меню
    const menu = await sample(1500);
    out.menu = { maxMusicRms: maxOf(menu, 'music.rms'), maxMasterRms: maxOf(menu, 'master.rms'), maxMasterPeak: maxOf(menu, 'master.peak'), pos: menu[menu.length - 1].pos };
    // пауза / resume
    audio.pauseMusic();
    await wait(450);
    const p1 = dbg.getPlayback().position;
    const paused = await sample(450);
    const p2 = dbg.getPlayback().position;
    audio.resumeMusic();
    await wait(700);
    const resumed = await sample(800);
    out.pause = { pos1: p1, pos2: p2, maxMasterRms: maxOf(paused, 'master.rms'), paused: true };
    out.resume = { maxMasterRms: maxOf(resumed, 'master.rms'), pos: resumed[resumed.length - 1].pos, paused: dbg.getPlayback().paused };
    // заезд + переход петли
    audio.playMusic('race');
    await wait(1400);
    const race = await sample(1200);
    out.race = { maxMasterRms: maxOf(race, 'master.rms'), maxMasterPeak: maxOf(race, 'master.peak'), bpm: dbg.getPlayback().bpm, trackGain: dbg.getPlayback().trackGain };
    dbg.seek(146.0);
    await wait(2200);
    const wrap = await sample(1300);
    const post = wrap.filter((x) => x.loops >= 1);
    out.loop = { loops: dbg.getPlayback().loops, postCount: post.length, postMaxMasterRms: maxOf(post, 'master.rms'), maxMasterPeak: maxOf(wrap, 'master.peak'), lastPos: wrap[wrap.length - 1].pos };
    audio.stopMusic();
    await wait(450);
    // SFX
    audio.setMusicVolume(0);
    audio.setSfxVolume(1);
    await wait(300);
    out.sfx = {};
    for (const name of ['ui_move', 'shoot_shotgun', 'explosion', 'finish']) {
      const ok = audio.sfx(name);
      const sm = await sample(260, 45);
      out.sfx[name] = { ok, maxMasterPeak: maxOf(sm, 'master.peak') };
    }
    await wait(500);
    out.sfxUnknown = audio.sfx('no_such_sound');
    // двигатель
    audio.setEngine(true, 0.2);
    await wait(800);
    const low = await sample(500);
    audio.setEngine(true, 0.95);
    await wait(500);
    const high = await sample(500);
    audio.setEngine(false, 0);
    await wait(700);
    const off = await sample(350);
    out.engine = {
      lowRms: maxOf(low, 'sfx.rms'), highRms: maxOf(high, 'sfx.rms'), offRms: maxOf(off, 'sfx.rms'),
      nodesAfterOff: dbg.getPlayback().engine.nodes,
    };
    audio.setMusicVolume(0.7);
    audio.setSfxVolume(0.8);
    // короткие офлайн-рендеры
    const bufRace = await dbg.renderOffline({ mode: 'race', startAt: 96, seconds: 6, musicVolume: 1, sfxVolume: 1 });
    const bufMenu = await dbg.renderOffline({ mode: 'menu', startAt: 40.5, seconds: 6, musicVolume: 1, sfxVolume: 1 });
    const aRace = analyzeBuffer(bufRace);
    const aMenu = analyzeBuffer(bufMenu);
    const brief = (a) => ({
      peak: a.stats.peak,
      rmsDb: a.stats.rmsDb,
      clipped: a.stats.clippedSamples,
      over90: a.stats.pctOver90,
      centroidHz: a.spectrum.centroidHz,
      bands: Object.fromEntries(a.spectrum.bands.map((b) => [b.key, b.pct])),
    });
    out.offline = { race: brief(aRace), menu: brief(aMenu) };
    out.config = dbg.config;
    out.songs = Object.fromEntries(Object.entries(dbg.getSongInfo()).map(([k, v]) => [k, { title: v.title, notes: v.noteCount, duration: v.loopDuration, bpm: +v.bpm.toFixed(2), tracks: v.tracks.length }]));
    return out;
  });

  const fail = [];
  const check = (cond, msg) => { if (!cond) fail.push(msg); };
  check(JSON.stringify(res.apiKeys) === JSON.stringify(['unlock', 'playMusic', 'stopMusic', 'pauseMusic', 'resumeMusic', 'setMusicVolume', 'setSfxVolume', 'sfx', 'setEngine', 'getState']), 'API не совпадает с контрактом');
  check(JSON.stringify(res.exports) === JSON.stringify(['createAudio']), 'index.js: лишние экспорты');
  check(res.state0.unlocked === false && res.state0.ctxState === 'uninitialized', 'состояние до unlock');
  check(res.sfxBefore === false, 'sfx до unlock должен быть no-op');
  check(res.beforeUnlock.music === 'menu' && res.beforeUnlock.unlocked === false, 'playMusic до unlock');
  check(res.afterUnlock.ctxState === 'running' && res.afterUnlock.music === 'menu', 'unlock/запуск меню');
  check(res.trackGain.menu === 1.75 && res.trackGain.race === 0.9, 'track gain');
  check(res.menu.maxMusicRms > 0.01 && res.menu.maxMasterRms > 0.008, `меню тихое: ${res.menu.maxMusicRms}/${res.menu.maxMasterRms}`);
  check(res.menu.maxMasterPeak < 0.99, `клиппинг меню: ${res.menu.maxMasterPeak}`);
  check(Math.abs(res.pause.pos2 - res.pause.pos1) < 0.03 && res.pause.maxMasterRms < 0.003, 'пауза');
  check(res.resume.maxMasterRms > 0.005 && res.resume.pos > res.pause.pos2 + 0.3, 'resume');
  check(res.race.maxMasterRms > 0.025 && res.race.maxMasterPeak < 0.99 && res.race.trackGain === 0.9 && Math.abs(res.race.bpm - 176) < 0.05, 'заезд');
  check(res.loop.loops >= 1 && res.loop.postCount >= 5 && res.loop.postMaxMasterRms > 0.008 && res.loop.maxMasterPeak < 0.99, `петля: ${JSON.stringify(res.loop)}`);
  for (const [n, s] of Object.entries(res.sfx)) check(s.ok === true && s.maxMasterPeak > 0.01 && s.maxMasterPeak < 0.99, `sfx ${n}: ${JSON.stringify(s)}`);
  check(res.sfxUnknown === false, 'неизвестный SFX');
  check(res.engine.lowRms > 0.005 && res.engine.highRms > res.engine.lowRms * 1.15 && res.engine.offRms < 0.002 && res.engine.nodesAfterOff === false, `двигатель: ${JSON.stringify(res.engine)}`);
  for (const [k, o] of Object.entries(res.offline)) {
    check(o.clipped === 0, `${k}: клиппинг`);
    check(o.peak < 0.96 && o.peak > 0.3, `${k}: пик ${o.peak}`);
    check(o.rmsDb > -24 && o.rmsDb < -11, `${k}: RMS ${o.rmsDb}`);
    const high = (o.bands.highmid || 0) + (o.bands.high || 0);
    check(high >= 5, `${k}: мало верха ${high}%`);
    check(o.centroidHz >= 300 && o.centroidHz <= 1800, `${k}: центроид ${o.centroidHz}`);
  }
  check(errors.length === 0, `ошибки консоли: ${errors.join(' | ')}`);
  res.consoleErrors = errors;
  res.smokePassed = fail.length === 0;
  res.failures = fail;
  res.generatedAt = new Date().toISOString();
  const artifacts = path.join(WORKSPACE_ROOT, 'retro-madness', 'tests', 'audio', 'artifacts');
  try {
    fs.mkdirSync(artifacts, { recursive: true });
    fs.writeFileSync(path.join(artifacts, 'smoke.json'), JSON.stringify(res, null, 2) + '\n');
  } catch { /* артефакт необязателен */ }
  console.log(JSON.stringify(res, null, 2));
  if (fail.length) { console.error('\nSMOKE FAIL:', fail.join('\n  - ')); code = 1; } else { console.log('\nSMOKE OK'); }
} catch (err) {
  console.error('SMOKE ERROR:', err && err.stack ? err.stack : err);
  code = 1;
} finally {
  if (browser) { try { await browser.close(); } catch { /* noop */ } }
  if (server.started && server.child) { try { server.child.kill(); } catch { /* noop */ } }
}
process.exit(code);
