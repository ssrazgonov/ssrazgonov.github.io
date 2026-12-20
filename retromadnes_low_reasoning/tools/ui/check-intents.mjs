// Автопроверка API меню и intents по CONTRACT.md (раздел 3).
// Запуск из корня workspace (сервер на 8082 уже должен быть запущен):
//   node retro-madness/tools/ui/check-intents.mjs
// Проверяет: pointerDown → intents всех экранов, pointerMove → курсоры, reset(),
// модалку сброса, а также сквозной клик мышью в превью (home → garage → back → shop → покупка).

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
const REPORT_PATH = path.resolve(__dirname, 'intents.json');

const ALLOWED_TYPES = new Set([
  'home:activate',
  'garage:prev',
  'garage:next',
  'garage:choose',
  'garage:drag',
  'shop:select',
  'shop:action',
  'back',
  'settings:step',
  'settings:toggle',
  'settings:reset',
  'settings:reset-confirm',
  'settings:reset-cancel',
  'pause:resume',
  'pause:restart',
  'pause:menu',
  'result:again',
  'result:menu',
]);

const checks = [];
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  checks.push({ name, ok, actual, expected });
  if (!ok) console.log(`  ✗ ${name}\n      получено: ${JSON.stringify(actual)}\n      ожидалось: ${JSON.stringify(expected)}`);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1'],
    defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
  });
  const page = await browser.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e && e.stack ? e.stack : e)));
  try {
    await page.goto(`${BASE}/ui-preview.html?screen=home&bare=1`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction('window.__RM_READY === true || window.__RM_ERROR', { timeout: 20000 });
    await wait(700);

    const go = async (screen) => {
      await page.evaluate((s) => window.__RM.go(s), screen);
      await wait(140);
    };
    const down = async (x, y) => page.evaluate(([px, py]) => window.__RM.menus.pointerDown(px, py), [x, y]);
    const move = async (x, y) => page.evaluate(([px, py]) => window.__RM.menus.pointerMove(px, py), [x, y]);
    const state = async () => page.evaluate(() => ({ screen: window.__RM.state.screen, lastIntent: window.__RM.lastIntent }));

    // ---------- HOME ----------
    await go('home');
    for (let i = 0; i < 6; i++) {
      check(`home: плашка ${i}`, await down(93, 94 + i * 19.2 + 10), { type: 'home:activate', index: i });
    }
    check('home: кнопка СТАРТ', await down(380, 222), { type: 'home:activate', index: 0 });
    check('home: фон (не кликабельно)', await down(300, 80), null);
    check('home: cursor над плашкой', await move(93, 104), 'pointer');
    check('home: cursor на фоне', await move(300, 80), 'default');

    // reset() синхронно сбрасывает hover/регионы; следующий кадр восстанавливает их.
    const afterReset = await page.evaluate(() => {
      const m = window.__RM.menus;
      m.pointerMove(93, 104);
      m.reset();
      return { move: m.pointerMove(93, 104), down: m.pointerDown(93, 104) };
    });
    check('reset(): pointerMove сразу после reset() → default', afterReset.move, 'default');
    check('reset(): pointerDown сразу после reset() → null', afterReset.down, null);
    await wait(100);
    check('после reset() и рендера intent снова доступен', await down(93, 104), { type: 'home:activate', index: 0 });

    // ---------- GARAGE ----------
    await go('garage');
    check('garage: prev', await down(22, 111), { type: 'garage:prev' });
    check('garage: next', await down(404, 111), { type: 'garage:next' });
    check('garage: choose', await down(356, 194), { type: 'garage:choose' });
    check('garage: drag по сцене', await down(213, 100), { type: 'garage:drag' });
    check('garage: back в титлбаре', await down(30, 14), { type: 'back' });
    check('garage: cursor grab по сцене', await move(213, 100), 'grab');
    check('garage: cursor pointer на ВЫБРАТЬ', await move(356, 194), 'pointer');
    check('garage: cursor pointer на стрелке', await move(22, 111), 'pointer');
    check('garage: cursor default на нижней панели', await move(230, 225), 'default');

    // ---------- SHOP ----------
    await go('shop');
    for (let i = 0; i < 4; i++) {
      check(`shop: плашка ${i}`, await down(93, 56 + i * 32 + 14), { type: 'shop:select', index: i });
    }
    check('shop: action', await down(298, 182), { type: 'shop:action' });
    check('shop: back', await down(30, 14), { type: 'back' });
    check('shop: cursor pointer на КУПИТЬ', await move(298, 182), 'pointer');
    check('shop: cursor default на панели', await move(390, 60), 'default');

    // ---------- RECORDS ----------
    await go('records');
    check('records: НАЗАД (кнопка)', await down(213, 218), { type: 'back' });
    check('records: НАЗАД (титлбар)', await down(30, 14), { type: 'back' });
    check('records: cursor pointer на кнопке', await move(213, 218), 'pointer');
    check('records: cursor default в таблице', await move(200, 120), 'default');

    // ---------- SETTINGS ----------
    await go('settings');
    check('settings: row0 −', await down(290, 56.5), { type: 'settings:step', row: 0, delta: -1 });
    check('settings: row0 +', await down(368, 56.5), { type: 'settings:step', row: 0, delta: 1 });
    // клик по треку левее/правее ползунка (68% → knob ≈ 338.4)
    check('settings: row0 трек левее', await down(315, 56.5), { type: 'settings:step', row: 0, delta: -1 });
    check('settings: row0 трек правее', await down(350, 56.5), { type: 'settings:step', row: 0, delta: 1 });
    check('settings: row1 −', await down(290, 86.5), { type: 'settings:step', row: 1, delta: -1 });
    check('settings: row1 +', await down(368, 86.5), { type: 'settings:step', row: 1, delta: 1 });
    check('settings: toggle crt', await down(250, 116.5), { type: 'settings:toggle', key: 'crt' });
    check('settings: toggle shake', await down(250, 146.5), { type: 'settings:toggle', key: 'shake' });
    check('settings: кнопка СБРОСИТЬ', await down(368, 176.5), { type: 'settings:reset' });
    check('settings: клик по строке сброса (не кнопка)', await down(200, 176.5), null);
    check('settings: back', await down(30, 14), { type: 'back' });
    check('settings: cursor pointer на тумблере', await move(250, 116.5), 'pointer');
    check('settings: cursor pointer на треке', await move(330, 56.5), 'pointer');
    check('settings: cursor pointer на стрелке', await move(290, 56.5), 'pointer');

    // Модалка подтверждения сброса.
    await page.evaluate(() => window.__RM.applyIntent({ type: 'settings:reset' }));
    await wait(160);
    check('confirm: клик по подложке → отмена', await down(30, 30), { type: 'settings:reset-cancel' });
    check('confirm: кнопка ОТМЕНА', await down(152, 150), { type: 'settings:reset-cancel' });
    check('confirm: кнопка СБРОСИТЬ', await down(274, 150), { type: 'settings:reset-confirm' });
    // Клик по области настроек под модалкой не должен попадать в строки/кнопки — только отмена по подложке.
    check('confirm: клик по настройкам под модалкой → отмена, не step', await down(368, 176.5), { type: 'settings:reset-cancel' });
    check('confirm: клик по строке музыки под модалкой → отмена, не step', await down(290, 56.5), { type: 'settings:reset-cancel' });
    check('confirm: cursor pointer на СБРОСИТЬ', await move(274, 150), 'pointer');
    check('confirm: cursor default на подложке', await move(30, 30), 'default');
    // закрыть модалку через отмену
    await page.evaluate(() => window.__RM.applyIntent({ type: 'settings:reset-cancel' }));
    await wait(160);
    check('confirm: после отмены настройки снова активны', await down(290, 56.5), { type: 'settings:step', row: 0, delta: -1 });

    // ---------- HELP ----------
    await go('help');
    check('help: НАЗАД (кнопка)', await down(213, 218), { type: 'back' });
    check('help: НАЗАД (титлбар)', await down(30, 14), { type: 'back' });
    check('help: cursor pointer на кнопке', await move(213, 218), 'pointer');

    // ---------- PAUSE ----------
    await go('pause');
    check('pause: resume', await down(213, 116), { type: 'pause:resume' });
    check('pause: restart', await down(213, 151), { type: 'pause:restart' });
    check('pause: menu', await down(213, 186), { type: 'pause:menu' });
    check('pause: фон (не кликабельно)', await down(400, 40), null);
    check('pause: cursor pointer на кнопке', await move(213, 116), 'pointer');
    check('pause: cursor default на фоне', await move(400, 40), 'default');

    // ---------- RESULT ----------
    await go('result');
    check('result: again', await down(133, 205), { type: 'result:again' });
    check('result: menu', await down(293, 205), { type: 'result:menu' });
    check('result: cursor pointer на ЕЩЁ ЗАЕЗД', await move(133, 205), 'pointer');
    check('result: cursor pointer на В МЕНЮ', await move(293, 205), 'pointer');
    check('result: cursor default в таблице', await move(200, 110), 'default');

    // ---------- Все intents — только из контракта ----------
    const observed = [...new Set(checks.map((c) => c.actual && c.actual.type).filter(Boolean))];
    const unknown = observed.filter((t) => !ALLOWED_TYPES.has(t));
    check('все встреченные intent.type разрешены контрактом', unknown, []);

    // ---------- Сквозной сценарий мышью в превью ----------
    await page.goto(`${BASE}/ui-preview.html?screen=home&bare=1`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction('window.__RM_READY === true', { timeout: 20000 });
    await wait(700);
    const geo = await page.evaluate(() => {
      const r = document.getElementById('stage').getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    const vx = (x) => geo.left + (x / 426) * geo.width;
    const vy = (y) => geo.top + (y / 240) * geo.height;

    // home → hover «ГАРАЖ» → клик → garage
    await page.mouse.move(vx(93), vy(123));
    await wait(120);
    const cursorHome = await page.evaluate(() => document.getElementById('ui').style.cursor);
    check('e2e: курсор canvas над плашкой ГАРАЖ', cursorHome, 'pointer');
    await page.mouse.click(vx(93), vy(123));
    await wait(180);
    let st = await state();
    check('e2e: клик по ГАРАЖ → screen=garage', st.screen, 'garage');
    check('e2e: intent home:activate index 1', st.lastIntent, { type: 'home:activate', index: 1 });

    // garage → next → choose → home с flash
    await page.mouse.click(vx(404), vy(111));
    await wait(160);
    check('e2e: стрелка вправо → garageIndex=1', await page.evaluate(() => window.__RM.state.garageIndex), 1);
    await page.mouse.click(vx(356), vy(194));
    await wait(200);
    st = await state();
    check('e2e: ВЫБРАТЬ → home', st.screen, 'home');
    check('e2e: intent garage:choose', st.lastIntent, { type: 'garage:choose' });
    check('e2e: выбранная машина WOLF', await page.evaluate(() => window.__RM.profile.selectedCar), 1);
    check('e2e: flash success после выбора', await page.evaluate(() => window.__RM.state.flash && window.__RM.state.flash.tone), 'success');
    check('e2e: в статус-баре WOLF (профиль)', await page.evaluate(() => window.__RM.profile.selectedCar), 1);

    // home → ОРУЖЕЙНАЯ → клик по «РАКЕТА» → КУПИТЬ → error flash
    await page.mouse.move(vx(93), vy(142));
    await wait(100);
    await page.mouse.click(vx(93), vy(142));
    await wait(200);
    st = await state();
    check('e2e: клик по ОРУЖЕЙНАЯ → shop', st.screen, 'shop');
    await page.mouse.click(vx(93), vy(134));
    await wait(160);
    check('e2e: выбран ствол 3 (РАКЕТА)', await page.evaluate(() => window.__RM.state.shopIndex), 2);
    await page.mouse.click(vx(298), vy(182));
    await wait(200);
    const flash = await page.evaluate(() => window.__RM.state.flash);
    check('e2e: покупка без денег → flash.tone=error', flash && flash.tone, 'error');
    check('e2e: текст flash «НЕ ХВАТАЕТ $450»', flash && flash.text, 'НЕ ХВАТАЕТ $450');
    check('e2e: lastIntent shop:action', (await state()).lastIntent, { type: 'shop:action' });

    // ключевые поля view, которые использует UI
    const view = await page.evaluate(() => {
      const v = window.__RM.buildView(performance.now());
      return {
        keys: ['screen', 'profile', 'menuIndex', 'garageIndex', 'shopIndex', 'settingsIndex', 'pauseIndex', 'resultIndex', 'result', 'resetConfirm', 'flash', 'now'].filter(
          (k) => k in v
        ),
        profileKeys: ['cash', 'points', 'ownedWeapons', 'selectedWeapon', 'selectedCar', 'records', 'musicVolume', 'sfxVolume', 'crt', 'shake'].filter(
          (k) => k in v.profile
        ),
      };
    });
    check('view: все поля контракта присутствуют', view.keys, [
      'screen', 'profile', 'menuIndex', 'garageIndex', 'shopIndex', 'settingsIndex', 'pauseIndex', 'resultIndex', 'result', 'resetConfirm', 'flash', 'now',
    ]);
    check('view.profile: все поля контракта присутствуют', view.profileKeys, [
      'cash', 'points', 'ownedWeapons', 'selectedWeapon', 'selectedCar', 'records', 'musicVolume', 'sfxVolume', 'crt', 'shake',
    ]);

    const ok = checks.every((c) => c.ok) && consoleErrors.length === 0 && pageErrors.length === 0;
    const report = {
      generatedAt: new Date().toISOString(),
      base: BASE,
      total: checks.length,
      failed: checks.filter((c) => !c.ok).length,
      consoleErrors,
      pageErrors,
      checks,
    };
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
    console.log(`\nПроверок: ${checks.length}, провалено: ${report.failed}. Консоль: ${consoleErrors.length}, pageerror: ${pageErrors.length}.`);
    console.log(`Отчёт: ${path.relative(ROOT, REPORT_PATH)}`);
    if (!ok) process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
