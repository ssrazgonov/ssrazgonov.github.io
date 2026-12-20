# UI меню — превью, скриншоты и проверки

Всё меню Retro Madness рисуется в `src/ui/menus.js` (API `createMenus`) поверх темы `src/ui/theme.js`.
Превью автономно: ему не нужны WebGL, модели, музыка и `main.js` — только шрифты и `assets/ui/*`.

## Запуск превью

```powershell
# из корня workspace
python -m http.server 8082 --bind 127.0.0.1 --directory retro-madness
# затем открыть:
http://127.0.0.1:8082/ui-preview.html
```

В интерактивном режиме под сценой есть панель: 8 кнопок экранов, переключатели состояний
(пустые рекорды, новый рекорд, подтверждение сброса, ошибка покупки) и кнопка сброса профиля.
Клик и наведение работают как в игре; внизу отображается последний intent.

Клавиатура: `1…8` — экраны, `← ↑ ↓ →` / `W A S D` — навигация, `Enter` / `Space` — выбор,
`Esc` / `Backspace` — назад.

### Параметры URL

| Параметр | Значение | Что делает |
|---|---|---|
| `screen` | `home` \| `garage` \| `shop` \| `records` \| `settings` \| `help` \| `pause` \| `result` | стартовый экран |
| `bare=1` | — | режим скриншотов: только сцена 426:240, без панели |
| `menu`, `car`, `weapon`, `settings`, `pause`, `result` | индекс | выбранный пункт/машина/ствол/строка/кнопка |
| `empty=1` | — | пустые рекорды |
| `records=8` | — | полная таблица из 8 заездов |
| `newRecord=0` / `norecord=1` | — | `result.newRecord = false` |
| `place` | `1…4` | место в моковом результате |
| `confirm=1` | — | открыть подтверждение сброса в настройках |
| `flash` | `error` \| `success` \| `info` | показать `view.flash` (для `shop&flash=error` — «НЕ ХВАТАЕТ $450») |

Для `garage` и `pause` на заднем канвасе рисуется тёмная процедурная заглушка
(гараж/трасса), в игре на её месте — WebGL-сцена. Остальные экраны рисуют фон 2×2 сами.

## Проверки

```powershell
# скриншоты всех экранов и вариантов + аудит текста/консоли → screenshots/ui/*.png, tools/ui/audit.json
node retro-madness/tools/ui/shoot.mjs

# API и intents: pointerDown/pointerMove/reset, модалка сброса, сквозной клик мышью
node retro-madness/tools/ui/check-intents.mjs     # → tools/ui/intents.json

# меню в реальной игре (main.js + WebGL2): home/shop/garage/pause/result → screenshots/ui/ingame_*.png
node retro-madness/tools/ui/check-ingame.mjs
```

`node` — любой современный; в этом окружении удобно брать bundled Node из DSH.
`puppeteer-core` берётся из `_tools/node_modules`, Chrome — `C:/Program Files/Google/Chrome/Application/chrome.exe`.
Сервер на `127.0.0.1:8082` должен быть уже запущен. Для `check-ingame.mjs` нужен работающий WebGL2
(в headless используется SwiftShader; если он недоступен, скрипт просто сообщит об ошибке).

`audit.json` фиксирует для каждого снимка: ошибки консоли/pageerror/сеть и тексты, вышедшие
за границы 426×240 (допуск 0.75 px). `intents.json` — 87 проверок: все intents контракта,
курсоры `pointer`/`grab`/`default`, `reset()`, модалка сброса, поля `view`, e2e-клики.

## Скриншоты (`screenshots/ui/`, 1280×720)

- 8 экранов: `home`, `garage`, `shop`, `records`, `settings`, `help`, `pause`, `result`.
- Состояния: `records_empty`, `records_8`, `settings_confirm`, `settings_reset_row`,
  `shop_flash`, `pause_restart`, `result_no_record`, `result_place3`.
- Hover: `home_hover`, `garage_hover`.
- Все машины гаража: `garage_wolf`, `garage_ranger`, `garage_ember`, `garage_titan`, `garage_havoc`, `garage_riff`.
- Все стволы: `shop_mg` (куплен, не установлен), `shop_shotgun` (установлен), `shop`/`shop_flash` (ракета), `shop_mines`.
- Интеграция с игрой: `ingame_home`, `ingame_shop`, `ingame_garage`, `ingame_pause`, `ingame_result`
  (сняты `check-ingame.mjs` на реальных `main.js` + WebGL2; в `ingame_result` — принудительный финиш
  без прохождения кругов, поэтому время `0:00.00` и «В ГОНКЕ» — это особенность теста, не UI).

## Что важно при интеграции

- `createMenus({ assets, fontsReady })` читает картинки из `assets.ui` (`bg00..bg11`, `logo`, `plate`, `plate_active`)
  и терпим к простой карте изображений. `fontsReady` не обязателен: шрифты подключает `styles.css`/`main.js`.
- `render(ctx, view, now)` ожидает виртуальные координаты 426×240 (трансформ выставляет вызывающий),
  сам делает `save()/restore()`, не оставляет грязи в состоянии контекста. Все анимации — функции от `now`.
- `pointerMove(x, y)` → `'pointer' | 'grab' | 'default'`; `pointerDown(x, y)` → intent или `null`.
  Хит-зоны строятся во время `render`, поэтому `pointerDown` до первого кадра вернёт `null`.
- `reset()` сбрасывает hover/регионы и запускает анимацию появления заново; при смене `view.screen`
  модуль делает это и сам, но `main.js` может звать `reset()` при переходах.
- `garage`: фон не рисуется; клик по сцене (вне стрелок/кнопок) даёт `{type:'garage:drag'}` и курсор `grab`.
  `pause`: рисует только затемнение (0.41 + виньетка 0.62) и панель; фон — замороженная 3D-сцена.
- `result`: колонка «ОЧКИ» берёт `standings[i].points` (если поле есть), иначе — очки за место;
  награда берётся из `result.points` / `result.earned`; `finishTime = null` показывается как «В ГОНКЕ».
- `settings`: строки 0/1 — `settings:step` (в т.ч. клик по треку левее/правее ползунка),
  строки 2/3 — `settings:toggle` по всей строке, строка 4 — `settings:reset`; модалка перекрывает
  регионы экрана, клик по подложке = `settings:reset-cancel`.
- `home`: кнопка «СТАРТ» в статус-баре дублирует пункт 0 и возвращает `{type:'home:activate', index:0}`.
- `shop`: кнопка действия всегда возвращает `{type:'shop:action'}` (решение о покупке/установке — за `main.js`),
  состояние «УСТАНОВЛЕНО / КУПЛЕНО / ЦЕНА» выводится из `profile.ownedWeapons` и `profile.selectedWeapon`.
