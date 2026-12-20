// Быстрая проверка меню в реальной игре (интеграция с main.js + WebGL2).
// Скриншоты кладёт в screenshots/ui/ingame_*.png. Запуск из корня workspace:
//   node retro-madness/tools/ui/check-ingame.mjs
// Требуется сервер на 8082 и Chrome. Если WebGL2 в headless недоступен — скрипт просто сообщит об этом.

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../../..');
const requireTools = createRequire(path.join(ROOT, '_tools', 'package.json'));
const puppeteer = requireTools('puppeteer-core');

const BASE = process.env.RM_BASE || 'http://127.0.0.1:8082';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT_DIR = path.resolve(__dirname, '../../screenshots/ui');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: [
      '--no-sandbox',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--autoplay-policy=no-user-gesture-required',
    ],
    defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
  });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e && e.message ? e.message : e}`));
  const shot = async (name) => {
    const file = path.join(OUT_DIR, name);
    await page.screenshot({ path: file, type: 'png' });
    console.log('  saved', path.relative(ROOT, file).replace(/\\/g, '/'));
  };
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction('window.__RM__ && window.__RM__.state.ready === true', { timeout: 45000 });
    await wait(900);
    await shot('ingame_home.png');

    await page.evaluate(() => window.__RM__.actions.enterShop());
    await wait(700);
    await shot('ingame_shop.png');

    await page.evaluate(() => window.__RM__.actions.enterGarage());
    await wait(1100);
    await shot('ingame_garage.png');

    await page.evaluate(() => window.__RM__.actions.startRace());
    await wait(1800);
    await page.evaluate(() => window.__RM__.actions.pauseRace());
    await wait(700);
    await shot('ingame_pause.png');

    // Симулируем финиш, чтобы проверить result на реальных данных race.getResult().
    await page.evaluate(() => {
      const rm = window.__RM__;
      rm.actions.resumeRace();
      rm.actions.finishRace();
    });
    await wait(900);
    const resultInfo = await page.evaluate(() => {
      const rm = window.__RM__;
      return rm.state.result
        ? {
            screen: rm.state.screen,
            place: rm.state.result.place,
            points: rm.state.result.points,
            earned: rm.state.result.earned,
            kills: rm.state.result.kills,
            newRecord: rm.state.result.newRecord,
            playerPoints: (rm.state.result.standings.find((s) => s.isPlayer) || {}).points,
            standingsPoints: rm.state.result.standings.map((s) => s.points),
            names: rm.state.result.standings.map((s) => s.name),
            finish: rm.state.result.standings.map((s) => s.finishTime),
          }
        : null;
    });
    await shot('ingame_result.png');
    console.log('result:', JSON.stringify(resultInfo));
    const stateInfo = await page.evaluate(() => ({ screen: window.__RM__.state.screen, cash: window.__RM__.profile.cash, points: window.__RM__.profile.points, records: window.__RM__.profile.records.length }));
    console.log('state:', JSON.stringify(stateInfo));
    console.log('console warnings/errors:', logs.length);
    for (const l of logs.slice(0, 12)) console.log('  ', l);
  } catch (err) {
    console.error('Не удалось проверить игру в headless:', err && err.message ? err.message : err);
    for (const l of logs.slice(0, 12)) console.log('  ', l);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
