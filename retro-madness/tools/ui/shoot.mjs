// Снимки экранов меню + аудит текста (границы 426×240) и консоли.
// Запуск из корня workspace:
//   node retro-madness/tools/ui/shoot.mjs
//   node retro-madness/tools/ui/shoot.mjs --only=home,shop --audit=0
// Требуется локальный сервер: python -m http.server 8082 --bind 127.0.0.1 --directory retro-madness
// Chrome: C:/Program Files/Google/Chrome/Application/chrome.exe; puppeteer-core из _tools/node_modules.

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../../..'); // workspace root
const requireTools = createRequire(path.join(ROOT, '_tools', 'package.json'));
const puppeteer = requireTools('puppeteer-core');

const BASE = process.env.RM_BASE || 'http://127.0.0.1:8082';
const OUT_DIR = path.resolve(__dirname, '../../screenshots/ui');
const REPORT_PATH = path.resolve(__dirname, 'audit.json');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const args = process.argv.slice(2);
const onlyArg = args.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice(7).split(',').map((s) => s.trim()).filter(Boolean) : null;
const auditArg = args.find((a) => a.startsWith('--audit='));
const AUDIT = auditArg ? auditArg.slice(8) !== '0' : true;

// name — имя файла, query — параметры превью (bare=1 обязателен), hover — виртуальные координаты для наведения.
const SHOTS = [
  { name: 'home', query: 'screen=home&bare=1' },
  { name: 'garage', query: 'screen=garage&bare=1' },
  { name: 'shop', query: 'screen=shop&bare=1' },
  { name: 'records', query: 'screen=records&bare=1' },
  { name: 'settings', query: 'screen=settings&bare=1' },
  { name: 'help', query: 'screen=help&bare=1' },
  { name: 'pause', query: 'screen=pause&bare=1' },
  { name: 'result', query: 'screen=result&bare=1' },
  // Варианты состояний и деталей.
  { name: 'home_hover', query: 'screen=home&bare=1', hover: [93, 124] },
  { name: 'garage_hover', query: 'screen=garage&bare=1', hover: [356, 194] },
  // Все машины в гараже: проверяем длинные названия/описания и шкалы.
  { name: 'garage_wolf', query: 'screen=garage&bare=1&car=1' },
  { name: 'garage_ranger', query: 'screen=garage&bare=1&car=2' },
  { name: 'garage_ember', query: 'screen=garage&bare=1&car=3' },
  { name: 'garage_titan', query: 'screen=garage&bare=1&car=4' },
  { name: 'garage_havoc', query: 'screen=garage&bare=1&car=5' },
  { name: 'garage_riff', query: 'screen=garage&bare=1&car=6' },
  { name: 'shop_mg', query: 'screen=shop&bare=1&weapon=0' },
  { name: 'shop_shotgun', query: 'screen=shop&bare=1&weapon=1' },
  { name: 'shop_mines', query: 'screen=shop&bare=1&weapon=3' },
  { name: 'shop_flash', query: 'screen=shop&bare=1&weapon=2&flash=error' },
  { name: 'records_empty', query: 'screen=records&bare=1&empty=1' },
  { name: 'records_8', query: 'screen=records&bare=1&records=8' },
  { name: 'settings_confirm', query: 'screen=settings&bare=1&confirm=1' },
  { name: 'settings_reset_row', query: 'screen=settings&bare=1&settings=4' },
  { name: 'pause_restart', query: 'screen=pause&bare=1&pause=1' },
  { name: 'result_no_record', query: 'screen=result&bare=1&newRecord=0&place=2' },
  { name: 'result_place3', query: 'screen=result&bare=1&place=3&newRecord=0' },
];

// Следим за текстом: вызовы fillText/strokeText на UI-канвасе не должны выходить за 426×240.
function installTextAudit() {
  window.__TEXT_CALLS = [];
  const proto = CanvasRenderingContext2D.prototype;
  const record = function (kind, text, x, y) {
    try {
      if (!this.canvas || this.canvas.id !== 'ui') return;
      const str = String(text);
      const m = this.measureText(str);
      const t = this.getTransform();
      const sx = t.a || 1;
      const sy = t.d || 1;
      const vw = this.canvas.width / sx;
      const vh = this.canvas.height / sy;
      const size = parseFloat((String(this.font).match(/(\d+(?:\.\d+)?)px/) || [0, 10])[1]);
      let left = x;
      if (this.textAlign === 'center') left = x - m.width / 2;
      else if (this.textAlign === 'right' || this.textAlign === 'end') left = x - m.width;
      const base = this.textBaseline;
      let top = y - size * 0.86;
      let bottom = y + size * 0.28;
      if (base === 'middle') {
        top = y - size * 0.62;
        bottom = y + size * 0.5;
      } else if (base === 'top') {
        top = y - size * 0.1;
        bottom = y + size * 0.95;
      }
      window.__TEXT_CALLS.push({
        kind,
        text: str,
        font: String(this.font),
        left: +(left).toFixed(2),
        right: +(left + m.width).toFixed(2),
        top: +top.toFixed(2),
        bottom: +bottom.toFixed(2),
        vw: +vw.toFixed(2),
        vh: +vh.toFixed(2),
        x: +x.toFixed(2),
        y: +y.toFixed(2),
      });
    } catch {
      /* аудит не должен ломать отрисовку */
    }
  };
  const wrap = (name, kind) => {
    const orig = proto[name];
    proto[name] = function (text, x, y, ...rest) {
      record.call(this, kind, text, x, y);
      return orig.call(this, text, x, y, ...rest);
    };
  };
  wrap('fillText', 'fill');
  wrap('strokeText', 'stroke');
  // Помечаем кадры: очистка UI-канваса = новый кадр.
  const origClear = proto.clearRect;
  proto.clearRect = function (...a) {
    if (this.canvas && this.canvas.id === 'ui') window.__FRAME_MARK = (window.__FRAME_MARK || 0) + 1;
    return origClear.apply(this, a);
  };
}

async function capture(browser, shot) {
  const page = await browser.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') consoleErrors.push(`[${msg.type()}] ${msg.text()}`);
  });
  page.on('pageerror', (err) => pageErrors.push(String(err && err.stack ? err.stack : err)));
  page.on('requestfailed', (req) => failedRequests.push(`${req.url()} — ${req.failure() ? req.failure().errorText : 'failed'}`));
  if (AUDIT) await page.evaluateOnNewDocument(installTextAudit);
  const url = `${BASE}/ui-preview.html?${shot.query}`;
  await page.goto(url, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction('window.__RM_READY === true || window.__RM_ERROR', { timeout: 20000 });
  const loadError = await page.evaluate(() => window.__RM_ERROR || null);
  // Даём шрифтам/картинкам и анимации появления устояться.
  await new Promise((r) => setTimeout(r, 900));

  if (shot.hover) {
    const geo = await page.evaluate(() => {
      const r = document.getElementById('stage').getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    await page.mouse.move(geo.left + (shot.hover[0] / 426) * geo.width, geo.top + (shot.hover[1] / 240) * geo.height);
    await new Promise((r) => setTimeout(r, 180));
  }

  // Аудит: измеряем один-два кадра после сброса буфера.
  let boundsIssues = [];
  let textSample = [];
  if (AUDIT) {
    await page.evaluate(() => {
      window.__TEXT_CALLS = [];
    });
    await new Promise((r) => setTimeout(r, 80));
    const calls = await page.evaluate(() => window.__TEXT_CALLS || []);
    const seen = new Set();
    for (const c of calls) {
      const key = `${c.kind}|${c.text}|${c.x}|${c.y}|${c.font}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const off = c.left < -0.75 || c.right > c.vw + 0.75 || c.top < -0.75 || c.bottom > c.vh + 0.75;
      if (off) boundsIssues.push(c);
      if (textSample.length < 4) textSample.push(`${c.text} [${c.left}..${c.right}]`);
    }
    textSample = [...new Set(textSample)];
  }

  const file = path.join(OUT_DIR, `${shot.name}.png`);
  await page.screenshot({ path: file, type: 'png' });
  await page.close();

  return {
    name: shot.name,
    file: path.relative(ROOT, file).replace(/\\/g, '/'),
    url,
    ok: !loadError && pageErrors.length === 0 && consoleErrors.length === 0 && failedRequests.length === 0 && boundsIssues.length === 0,
    loadError,
    consoleErrors,
    pageErrors,
    failedRequests,
    boundsIssues,
  };
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const shots = only ? SHOTS.filter((s) => only.includes(s.name)) : SHOTS;
  if (!shots.length) {
    console.error('Нет снимков для выбранных имён:', only);
    process.exitCode = 1;
    return;
  }
  if (!fs.existsSync(CHROME)) {
    console.error('Chrome не найден:', CHROME);
    process.exitCode = 1;
    return;
  }
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--disable-extensions', '--no-first-run'],
    defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
  });
  const report = [];
  try {
    for (const shot of shots) {
      process.stdout.write(`• ${shot.name} ... `);
      let res;
      try {
        res = await capture(browser, shot);
      } catch (err) {
        res = { name: shot.name, ok: false, fatal: String(err && err.stack ? err.stack : err) };
      }
      report.push(res);
      console.log(res.ok ? 'OK' : 'ПРОБЛЕМЫ');
      if (!res.ok) {
        if (res.fatal) console.log('   fatal:', res.fatal.split('\n')[0]);
        if (res.loadError) console.log('   loadError:', res.loadError.split('\n')[0]);
        for (const e of res.pageErrors || []) console.log('   pageerror:', e.split('\n')[0]);
        for (const e of res.consoleErrors || []) console.log('   console:', e);
        for (const e of res.failedRequests || []) console.log('   request:', e);
        for (const b of res.boundsIssues || []) {
          console.log(`   text out of bounds: "${b.text}" left=${b.left} right=${b.right} top=${b.top} bottom=${b.bottom} (canvas ${b.vw}×${b.vh})`);
        }
      }
    }
  } finally {
    await browser.close();
  }
  const summary = {
    generatedAt: new Date().toISOString(),
    base: BASE,
    viewport: '1280×720',
    audit: AUDIT,
    total: report.length,
    failed: report.filter((r) => !r.ok).length,
    shots: report,
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(summary, null, 2), 'utf8');
  console.log(`\nГотово: ${report.length - summary.failed}/${report.length} OK. Отчёт: ${path.relative(ROOT, REPORT_PATH)}`);
  if (summary.failed) process.exitCode = 1;
})();
