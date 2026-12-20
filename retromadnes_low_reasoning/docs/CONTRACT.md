# Retro Madness — рабочий контракт сборки

Документ фиксирует форматы, границы ответственности и API между модулями.
Игра — статический сайт без сборщика и внешних зависимостей: ES-модули + WebGL2 + Canvas 2D + WebAudio.
Запуск: локальный HTTP-сервер из корня `retro-madness` (например, `python -m http.server 8080`).

## 1. Структура

```
retro-madness/
  index.html, styles.css          — оболочка, слои canvas, загрузчик, CRT-оверлей
  src/main.js                     — состояние приложения, ввод, игровой цикл
  src/data.js                     — CARS, WEAPONS, RULES, MENU_ITEMS, COLORS, formatTime
  src/profile.js                  — localStorage-профиль
  src/assets.js                   — загрузка шрифтов, UI-арта, моделей, текстур
  src/gl/renderer.js              — PS1-рендерер на WebGL2
  src/game/track.js               — математика трассы по route
  src/game/race.js                — симуляция гонки/боя/ИИ
  src/ui/theme.js                 — палитра, шрифты, помощники отрисовки меню
  src/ui/menus.js                 — экраны меню (Canvas 2D, 426×240)
  src/ui/hud.js                   — HUD и 2D-эффекты гонки (пишет lead)
  src/audio/                      — MIDI-парсер, синтезатор, SFX, API createAudio
  assets/ui/                      — bg00..bg11, logo, plate, plate_active
  assets/textures/                — все текстуры (≤256×256), manifest.json
  assets/models/                  — index.json, *.bin, *.json (track — из Blender)
  assets/music/                   — Poet.mid, RedSector.mid
  assets/fonts/                   — Russo One, Oswald, Play (woff2)
  source/blender/                 — track_source.blend, скрипты импорта/экспорта
  tools/                          — вспомогательные скрипты и тесты
  screenshots/                    — итоговые скриншоты
```

UI-слой — отдельный `<canvas id="ui">` поверх 3D `<canvas id="view">`; оба имеют соотношение 426:240,
заполняют экран с letterbox. UI рисуется в виртуальных координатах 426×240 с учётом DPR.
3D-канвас имеет внутреннее разрешение 426×240 и апскейлится `image-rendering: pixelated`.

## 2. Формат моделей

`assets/models/index.json`:

```json
{
  "garage": { "json": "garage.json", "bin": "garage.bin" },
  "raider": { "json": "raider.json", "bin": "raider.bin" },
  "...": {},
  "track":  { "json": "track.json",  "bin": "track.bin" }
}
```

`<model>.json`:

```json
{
  "id": "raider",
  "bounds": [[minX, minY, minZ], [maxX, maxY, maxZ]],
  "groups": [
    { "texture": "car_raider.jpg", "offset": 0, "count": 1980 }
  ]
}
```

`<model>.bin`: little-endian Float32, non-indexed треугольники, stride 9 float (36 байт) на вершину:

```
px, py, pz, nx, ny, nz, u, v, light
```

`offset`/`count` — в вершинах (кратны 3). Текстура берётся из `assets/textures/<texture>`.
Мир — Z-up. Машины: перед модели направлен в −Y, длина по Y, ширина по X, низ по Z.
`light` используется для статичных сцен (гараж); для машин и трассы допустимо 1.0.

Трасса (`track.json`) дополнительно содержит:

```json
{
  "name": "ПРОМЗОНА",
  "route": [[x, y], ...],
  "bounds": [[...], [...]],
  "groups": [{ "material": "track_road", "texture": "track_road.jpg", "offset": 0, "count": 2556 }]
}
```

`route` — осевая линия трассы в порядке движения, начиная со старта. Маршрут может быть
произвольной ломаной; игра сама пересчитывает длину и шаг. Все текстуры трассы — 128×128,
материалы называются `track_*` и соответствуют файлам `assets/textures/track_*.jpg`.

## 3. UI меню — контракт

`src/ui/menus.js` экспортирует:

```js
export function createMenus({ assets, fontsReady }) {
  return {
    // Рисует текущий экран меню в ctx (виртуальные координаты 426×240).
    render(ctx, view, now),
    // Наведение/движение мыши: возвращает 'pointer' | 'grab' | 'default'.
    pointerMove(x, y),
    // Клик/тап в виртуальных координатах: возвращает intent или null.
    pointerDown(x, y),
    // Сброс hover при смене экрана.
    reset(),
  };
}
```

`view` (владелец — `src/main.js`):

```js
{
  screen: 'home'|'garage'|'shop'|'records'|'settings'|'help'|'pause'|'result',
  profile: { cash, points, ownedWeapons, selectedWeapon, selectedCar, records, musicVolume, sfxVolume, crt, shake },
  menuIndex,          // home
  garageIndex,        // garage (черновик выбора)
  shopIndex,          // shop
  settingsIndex,      // settings
  pauseIndex,         // pause
  resultIndex,        // result
  result,             // { place, time, earned, points, kills, score, newRecord, standings:[{carKey, name, ru, place, finishTime, kills, isPlayer, progress}] }
  resetConfirm,       // settings: открыт диалог подтверждения сброса
  flash: { text, tone: 'info'|'error'|'success', until } | null,
  now,                // performance.now()
}
```

Экраны:
- `home`, `shop`, `records`, `settings`, `help`, `result` — рисуют фон меню (4 тайла `bg00..bg11` 2×2) и весь контент.
- `garage` — фон НЕ рисует (под UI находится 3D-гараж, его рендерит lead); рисует верхнюю панель, стрелки, нижнюю панель со статами и кнопку «ВЫБРАТЬ».
- `pause` — рисует только затемнение и меню паузы (под UI — замороженная 3D-сцена).

Intents, которые возвращает `pointerDown`:

```
{ type:'home:activate', index }
{ type:'garage:prev' } { type:'garage:next' } { type:'garage:choose' } { type:'garage:drag' }
{ type:'shop:select', index } { type:'shop:action' } { type:'back' }
{ type:'settings:step', row, delta }       // row 0..3; delta -1/+1
{ type:'settings:toggle', key:'crt'|'shake' }
{ type:'settings:reset' } { type:'settings:reset-confirm' } { type:'settings:reset-cancel' }
{ type:'pause:resume' } { type:'pause:restart' } { type:'pause:menu' }
{ type:'result:again' } { type:'result:menu' }
{ type:'back' }                            // для records/help/settings/shop/garage
```

Клавиатуру обрабатывает `main.js`; UI только отображает `*Index` из `view`.
Все звуки UI проигрывает `main.js` по intent/действию.

Обязательные визуальные элементы и правила:
- Плашки: `plate.png` / `plate_active.png` (активная — с жёлтыми стрелками), логотип `logo.png`.
- Палитра и шрифты — из `src/data.js` (`COLORS`) и `src/ui/theme.js`.
  Шрифты: `'Russo One'` (заголовки/плашки), `'Oswald'` (текст/цифры), `'Play'` (резерв).
- Титлбар подэкранов: тёмная полоса 27px, золотая линия, «‹ НАЗАД» слева, название по центру, деньги справа.
- `home`: фон 2×2, вертикальное меню из 6 плашек слева (как в референсе), нижняя строка статуса:
  машина, оружие, деньги, очки; кнопка/подсказка старта.
- `garage`: заголовок «ГАРАЖ 01 / 07», стрелки по бокам, имя машины, русское название, 3 шкалы
  (СКОРОСТЬ, РАЗГОН, БРОНЯ), описание, кнопка «ВЫБРАТЬ», подсказка «← → ВЫБОР • A / D ОБЗОР».
- `shop`: слева «АРСЕНАЛ» и 4 плашки; справа панель с иконкой оружия, названием, описанием,
  характеристиками, ценой и кнопкой действия (КУПИТЬ / УСТАНОВИТЬ / УСТАНОВЛЕНО).
  Недостаток денег показывает `view.flash` (tone:'error'). Иконки оружия — нарисовать кодом (вектор/пиксель).
- `records`: таблица топ-8: №, МАШИНА, МЕСТО, ВРЕМЯ, ФРАГИ, ОЧКИ; пустое состояние; кнопка «НАЗАД».
- `settings`: 5 строк (музыка, эффекты, CRT, тряска, сброс), значения, слайдеры/кнопки; подтверждение сброса.
- `help`: управление (клавиши-кнопки) + правила боя/начисления + формат заезда.
- `pause`: затемнение, «ПАУЗА», 3 плашки.
- `result`: «ФИНИШ / N МЕСТО», таблица 4 участников, награда (очки/деньги), «ЕЩЁ ЗАЕЗД» / «В МЕНЮ»,
  бейдж нового рекорда при `result.newRecord`.
- Поддержка hover для мыши и активного выбора; курсор pointer; аккуратные отступы, без выхода за 426×240.
- Текст на русском, ёмкий, в стиле аркадного металла/промзоны. Без воды.
- Плавные мелкие анимации: пульс стрелок активной плашки, искры/угольки на фоне, появление панелей.
  Всё детерминировано по `now`, без утечек.

Для автономной проверки UI-агент делает `ui-preview.html`, который грузит шрифты/арт и рисует
экраны по `?screen=home|garage|...` с фиктивным `view`. Скриншоты — в `screenshots/ui/`.

## 4. Аудио — контракт

`src/audio/index.js` экспортирует:

```js
export async function createAudio({ basePath = './assets/music/' } = {}) {
  // загружает и парсит Poet.mid / RedSector.mid, создаёт граф WebAudio (лениво/после unlock)
  return {
    unlock(),                 // из жеста пользователя; создаёт/возобновляет AudioContext
    playMusic(mode),          // 'menu' -> Poet.mid, 'race' -> RedSector.mid; цикл; no-op если уже играет
    stopMusic(),
    pauseMusic(), resumeMusic(),
    setMusicVolume(v), setSfxVolume(v),  // 0..1
    sfx(name, opts?),         // см. список ниже
    setEngine(active, speed01), // опционально: низкий гул двигателя; active=false глушит
    getState(),               // { unlocked, music, ctxState }
  };
}
```

Имена SFX: `ui_move`, `ui_select`, `ui_back`, `buy`, `error`, `shoot_mg`, `shoot_shotgun`,
`shoot_rocket`, `mine_drop`, `explosion`, `hit`, `shield_hit`, `countdown`, `go`, `finish`,
`respawn`, `low_hp`, `bump`.

Требования:
- Музыка: `assets/music/Poet.mid` в меню, `assets/music/RedSector.mid` в заезде; файлы — валидный
  Standard MIDI File, собранный из событий `source/music/songs.js` (song 0 = Poet, song 1 = RedSector).
  Синтез — свой WebAudio-синтезатор (гитары/бас/пэды/ударные), без внешних библиотек и без готовых mp3.
- Уровни: музыка и эффекты независимы, мастер-компрессор, без клиппинга; цикл без щелчков;
  пауза/возобновление; корректная работа до/после unlock.
- SFX — синтез (шум/осцилляторы/фильтры), выразительные, не перекрывают музыку.
- Файлы: `assets/music/Poet.mid`, `RedSector.mid`, `src/audio/*`, тесты/утилиты в `tools/audio/`,
  демо-страница `audio-test.html` (по желанию). Публичный API — только `src/audio/index.js`.

## 5. Трасса и Blender

Вход: `source/blender/track_raw.json` (2228 треугольников, 24 материала, route 83 точки) и
текстуры `assets/textures/track_*.jpg`. Blender 4.5 LTS (в среде сборки — `_tools/blender-4.5.18-windows-x64/blender.exe`, подставьте свой путь).

Выход:
- `source/blender/track_source.blend` — редактируемая сцена: объекты по материалам с понятными
  именами, материалы с упакованными текстурами, объект `ROUTE_RACE_LINE` (ломаная осевой линии),
  камера/свет для превью, текстовый блок с инструкцией.
- `source/blender/import_track.py` — воспроизводимая сборка .blend из `track_raw.json`.
- `source/blender/export_track.py` — экспорт из .blend в `assets/models/track.bin` + `track.json`
  (запуск из Blender в headless-режиме), проверка целостности.
- `assets/models/track.bin`, `assets/models/track.json` — рантайм-формат из раздела 2.
- `screenshots/track_overview.png`, `screenshots/track_perspective.png` — превью из Blender.

Требования: сохранить геометрию, UV, материалы и маршрут; все материалы `track_*`; текстуры ≤256×256;
экспорт без индексов, stride 9 float; можно перегенерировать после правок в Blender.
Маршрут читается из `ROUTE_RACE_LINE` в порядке точек; старт — первая точка.

## 6. PS1-ограничения (проверяет `tools/check_ps1_limits.py`)

- Все игровые текстуры и UI-арт ≤ 256×256 (фактически 128×128, атласы машин 254×254, фон/лого 256×256).
- Низкое внутреннее разрешение 426×240, nearest-фильтрация, аффинное текстурирование,
  привязка вершин к пикселям, 15-битный цвет с дизерингом, плоские низкополигональные модели.
- Бюджет треугольников: машины ~600–720, гараж ~1200, трасса ~2300 — в духе PS1.
- Никаких внешних CDN, шрифтов из сети и ассетов >256 по стороне.
