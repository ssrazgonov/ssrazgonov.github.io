// Загрузка ресурсов: UI-арт, шрифты, модели (bin+json), текстуры.
// Никаких внешних сетей и сборщиков: только относительные пути проекта.

import { TrackPath } from './game/track.js';

export const UI_IMAGES = {
  bg00: './assets/ui/bg00.jpg',
  bg01: './assets/ui/bg01.jpg',
  bg10: './assets/ui/bg10.jpg',
  bg11: './assets/ui/bg11.jpg',
  logo: './assets/ui/logo.png',
  plate: './assets/ui/plate.png',
  plate_active: './assets/ui/plate_active.png',
};

const FONT_PROBES = [
  ['400 16px "Russo One"', 'ПРОМЗОНА RAIDER 0123456789 $'],
  ['600 16px "Oswald"', 'ПРОМЗОНА RAIDER 0123456789 $'],
  ['700 16px "Oswald"', 'ПРОМЗОНА RAIDER 0123456789 $'],
  ['400 16px "Play"', 'ПРОМЗОНА RAIDER 0123456789 $'],
  ['700 16px "Play"', 'ПРОМЗОНА RAIDER 0123456789 $'],
];

const CANCEL = { cancelled: false };

function fetchJson(url) {
  return fetch(url, { cache: 'no-cache' }).then((r) => {
    if (!r.ok) throw new Error(`Не удалось загрузить ${url} (${r.status})`);
    return r.json();
  });
}

function fetchBuffer(url) {
  return fetch(url, { cache: 'no-cache' }).then((r) => {
    if (!r.ok) throw new Error(`Не удалось загрузить ${url} (${r.status})`);
    return r.arrayBuffer();
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Не удалось загрузить изображение ${src}`));
    img.src = src;
  });
}

export async function loadFonts() {
  if (!document.fonts) return;
  try {
    await Promise.all(FONT_PROBES.map(([font, text]) => document.fonts.load(font, text).catch(() => null)));
    await document.fonts.ready;
  } catch {
    // Если шрифт не загрузился, Canvas использует fallback из стека.
  }
}

/**
 * @param {{ onProgress?: (ratio:number, label:string)=>void }} opts
 */
export async function loadAssets({ onProgress } = {}) {
  const progress = (ratio, label) => {
    if (onProgress) onProgress(Math.max(0, Math.min(1, ratio)), label);
  };
  progress(0.02, 'ЗАГРУЗКА ШРИФТОВ…');
  await loadFonts();

  progress(0.08, 'ЗАГРУЗКА ИНТЕРФЕЙСА…');
  const uiEntries = await Promise.all(
    Object.entries(UI_IMAGES).map(async ([key, src]) => [key, await loadImage(src)])
  );
  const ui = Object.fromEntries(uiEntries);

  progress(0.18, 'ЧТЕНИЕ МОДЕЛЕЙ…');
  const index = await fetchJson('./assets/models/index.json');
  const modelIds = Object.keys(index);
  const metaEntries = await Promise.all(
    modelIds.map(async (id) => [id, await fetchJson(`./assets/models/${index[id].json}`)])
  );
  const metas = Object.fromEntries(metaEntries);

  // Собираем уникальные текстуры, на которые ссылаются модели.
  const textureNames = new Set();
  for (const meta of Object.values(metas)) {
    for (const group of meta.groups || []) {
      if (group.texture) textureNames.add(group.texture);
    }
  }
  const textureList = [...textureNames].sort();

  progress(0.28, 'ЗАГРУЗКА ТЕКСТУР…');
  const textures = {};
  let texDone = 0;
  await Promise.all(
    textureList.map(async (name) => {
      textures[name] = await loadImage(`./assets/textures/${name}`);
      texDone++;
      progress(0.28 + 0.34 * (texDone / textureList.length), 'ЗАГРУЗКА ТЕКСТУР…');
    })
  );

  progress(0.64, 'СБОРКА ПРОМЗОНЫ…');
  const models = {};
  let modelDone = 0;
  await Promise.all(
    modelIds.map(async (id) => {
      const [meta, buffer] = await Promise.all([
        Promise.resolve(metas[id]),
        fetchBuffer(`./assets/models/${index[id].bin}`),
      ]);
      const expected = (meta.groups || []).reduce((s, g) => Math.max(s, g.offset + g.count), 0);
      const actual = buffer.byteLength / 36; // stride 9 float = 36 байт
      if (Math.abs(actual - expected) > 0.001) {
        throw new Error(`Модель ${id}: размер буфера ${actual} не совпадает с описанием ${expected}`);
      }
      models[id] = { meta, buffer };
      modelDone++;
      progress(0.64 + 0.3 * (modelDone / modelIds.length), 'СБОРКА ПРОМЗОНЫ…');
    })
  );

  if (!models.track) throw new Error('В assets/models/index.json нет модели track');
  if (!Array.isArray(models.track.meta.route) || models.track.meta.route.length < 3) {
    throw new Error('В track.json отсутствует маршрут route');
  }
  const trackPath = new TrackPath(models.track.meta.route);

  progress(1, 'ГОТОВО');
  return { ui, models, textures, trackPath, trackName: models.track.meta.name || 'ПРОМЗОНА' };
}

export function modelVertexCount(model) {
  return model.buffer.byteLength / 36;
}

export { CANCEL };
