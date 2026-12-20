ПРОМЗОНА — Blender-исходник трассы (Retro Madness)
==============================================================

Файл: source/blender/track_source.blend (Blender 4.5.18 LTS).
Собран скриптом source/blender/import_track.py из source/blender/track_raw.json.
Текстуры track_*.jpg упакованы в .blend (Image → Packed), но материалы называются
ровно track_*: экспорт берёт файлы assets/textures/<material>.jpg.

СОСТАВ СЦЕНЫ
------------
  Коллекция TRACK  — 24 mesh-объектов TRACK_track_*; по одному на материал;
                      всего 2228 треугольников, 24 материалов.
                      Вершины не сварены (плоские нормали + UV-острова как в исходнике).
                      Начало координат каждого объекта — округлённый центр его bbox,
                      поэтому объект удобно двигать/вращать/масштабировать; мировые
                      координаты при этом не изменены.
  Коллекция ROUTE  — кривая ROUTE_RACE_LINE (POLY, 83 точки, порядок движения,
                      первая точка — старт) + пустышка ROUTE_START (маркер старта).
                      z линии — 0.16 (подсказка над дорогой); экспортируются только x,y.
                      В viewport линия видна; в рендере по умолчанию скрыта (hide_render);
                      render_track.py показывает её в overview и скрывает в perspective.
                      Игра замыкает маршрут сама: НЕ дублируйте стартовую точку в конце.
  Коллекция STAGE  — камеры CAM_OVERVIEW / CAM_PERSPECTIVE, свет LIGHT_sun_key/
                      LIGHT_sun_fill, фоновая подложка STAGE_ground_backdrop.
                      Всё из STAGE в экспорт НЕ попадает.

КАК ПРАВИТЬ
-----------
  • Двигать/вращать/масштабировать объекты TRACK_* — экспорт применяет мировые
    трансформации, родительские связи и модификаторы (оценивается evaluated mesh).
  • Добавлять пропсы: Mesh-объект с материалом track_<имя> и текстурой
    assets/textures/track_<имя>.jpg (128x128; допустимо до 256x256).
    Активная коллекция — TRACK: новые объекты из Add → Mesh попадают туда.
    Экспортируются все mesh-объекты сцены, КРОМЕ объектов, которые лежат только
    в коллекциях ROUTE/STAGE или имеют custom property track_export=False.
  • Несколько материалов на одном объекте поддерживаются (слоты материалов):
    треугольники группируются по материалу, в groups будет по одной записи на материал.
  • Материал называется ровно track_<имя>; файл текстуры — <material>.jpg.
    Если файла нет — экспорт остановится с понятной ошибкой и списком материалов.
    Новые материалы добавляются в конец groups (по алфавиту); исходные 24 сохраняют
    порядок 0..23 (custom property материала track_order).
  • UV: у новых пропсов должен быть UV-слой (Add → Mesh примитивы создают UVMap).
    Если UV нет — экспорт предупредит и подставит (0,0) для всех вершин.
  • Нормали в экспорте — плоские нормали граней (единичные, по обходу треугольника).
    Smooth shading на объектах не влияет на экспорт; для PS1-стиля оставляйте flat.
  • Вырожденные треугольники (нулевая площадь) при экспорте пропускаются с предупреждением.
  • ROUTE_RACE_LINE: правьте точки в Edit Mode в порядке движения. Поддерживается
    Curve (POLY, порядок точек сплайнов) или Mesh (порядок вершин); z игнорируется.
    Начало маршрута — первая точка; можно двигать/вращать сам объект кривой.
  • Не меняйте геометрию/маршрут исходной сцены без необходимости: базовые
    2228 треугольников, 24 материалов и route 329.31 — эталон.

ЭКСПОРТ В ИГРУ
---------------
  Пишет assets/models/track.bin (Float32LE, non-indexed, stride 9: px,py,pz,nx,ny,nz,u,v,light)
  и assets/models/track.json (id, name, bounds, route, groups[{material,texture,offset,count}]).
  Пишет атомарно (temp → replace), после записи заново читает файлы и проверяет целостность.

  Из корня рабочей папки (headless):
    _tools\blender-4.5.18-windows-x64\blender.exe -b retro-madness\source\blender\track_source.blend ^
        --python retro-madness\source\blender\export_track.py
  Или из корня retro-madness:
    ..\_tools\blender-4.5.18-windows-x64\blender.exe -b source\blender\track_source.blend ^
        --python source\blender\export_track.py
  Вариант с явным открытием .blend:
    ..\_tools\blender-4.5.18-windows-x64\blender.exe -b --python source\blender\export_track.py ^
        -- --blend source\blender\track_source.blend

  Из GUI Blender: откройте track_source.blend → Text Editor → Open → export_track.py →
  Run Script (Alt+P). Результат — те же assets/models/track.*. Путь к проекту скрипт
  определяет по своему расположению или по пути .blend; при необходимости задайте
  --out-dir и --textures-dir (после `--`).

  Полезные опции экспорта (после `--`): --out-dir DIR, --textures-dir DIR,
  --route-object NAME, --blend FILE, --quiet. Справка: --help.

ПРОВЕРКА
---------
  Строгая проверка (эталонная сцена):  python tools\validate_track.py
  После правок сцены (структурные проверки): python tools\validate_track.py --modified
  Валидатор сверяет track.bin/track.json с track_raw.json (позиции, UV, порядок,
  нормали, counts, route, bounds), размеры/наличие текстур и формат.

ПРЕВЬЮ-РЕНДЕРЫ
---------------
  Из корня рабочей папки:
    _tools\blender-4.5.18-windows-x64\blender.exe -b retro-madness\source\blender\track_source.blend ^
        --python retro-madness\source\blender\render_track.py
  Пишет screenshots/track_overview.png (орфо, сверху, 1600x1600, с линией маршрута)
  и screenshots/track_perspective.png (перспектива 3/4, 1600x1200, как в игре, без линии).
  Камеры: CAM_OVERVIEW, CAM_PERSPECTIVE (custom properties preview_resolution,
  preview_show_route). Скрипт: --only overview|perspective, --samples N, --out-dir DIR,
  --show-route / --hide-route.
  Рендер: Cycles CPU, 32 сэмплов, OIDN denoise, Standard view transform, exposure 0.12;
  камеры/свет/фон в экспорт не входят. F12 в GUI рендерит активную камеру (CAM_PERSPECTIVE, 1600x1200);
  в сохранённом .blend ROUTE_RACE_LINE скрыта из рендера (hide_render=True), поэтому F12 даёт
  перспективу без жёлтой линии; render_track.py включает линию для overview.

ПЕРЕСБОРКА С НУЛЯ
-----------------
  _tools\blender-4.5.18-windows-x64\blender.exe -b --python retro-madness\source\blender\import_track.py
  Перезаписывает track_source.blend из track_raw.json. Правки в .blend при этом теряются.
  track_raw.json и track_route.json — исходные/справочные данные, не изменяйте их.

СОСТАВ МАТЕРИАЛОВ
-----------------
  id  материал                 треугольников  текстура                  объект
   0  track_dirt                      2      track_dirt.jpg           TRACK_track_dirt
   1  track_road                    284      track_road.jpg           TRACK_track_road
   2  track_road_center             332      track_road_center.jpg    TRACK_track_road_center
   3  track_road_hazard             132      track_road_hazard.jpg    TRACK_track_road_hazard
   4  track_concrete                106      track_concrete.jpg       TRACK_track_concrete
   5  track_concrete_hazard          54      track_concrete_hazard.jpg TRACK_track_concrete_hazard
   6  track_fence                   138      track_fence.jpg          TRACK_track_fence
   7  track_asphalt                  48      track_asphalt.jpg        TRACK_track_asphalt
   8  track_puddle                   16      track_puddle.jpg         TRACK_track_puddle
   9  track_checker                   4      track_checker.jpg        TRACK_track_checker
  10  track_concrete_broken         372      track_concrete_broken.jpg TRACK_track_concrete_broken
  11  track_brick                   108      track_brick.jpg          TRACK_track_brick
  12  track_gravel                   72      track_gravel.jpg         TRACK_track_gravel
  13  track_brick_skull              60      track_brick_skull.jpg    TRACK_track_brick_skull
  14  track_metal_red                32      track_metal_red.jpg      TRACK_track_metal_red
  15  track_metal_rust               22      track_metal_rust.jpg     TRACK_track_metal_rust
  16  track_crate                   110      track_crate.jpg          TRACK_track_crate
  17  track_barrel                  110      track_barrel.jpg         TRACK_track_barrel
  18  track_metal_blue               32      track_metal_blue.jpg     TRACK_track_metal_blue
  19  track_container_flame          24      track_container_flame.jpg TRACK_track_container_flame
  20  track_wall_emblem              24      track_wall_emblem.jpg    TRACK_track_wall_emblem
  21  track_metal_rust_dark           6      track_metal_rust_dark.jpg TRACK_track_metal_rust_dark
  22  track_awning                   80      track_awning.jpg         TRACK_track_awning
  23  track_lights                   60      track_lights.jpg         TRACK_track_lights

  Итого: 24 материалов, 2228 треугольников.
  Маршрут: 83 точек; длина замкнутого контура 329.310,
           открытой ломаной 325.339 (игра замыкает контур сама).
  Габариты геометрии: [[-105, -100, -0.14], [105, 100, 11]].

  bounding box исходной геометрии: x [-105, 105], y [-100, 100], z [-0.14, 11]
  (плоскость земли track_dirt 210x200; контент трассы/пропсов — x,y в [-65, 65]).

ЧАСТЫЕ ОШИБКИ
-------------
  • «Не найдены текстуры для материалов: ...» — добавьте assets/textures/<material>.jpg
    или переименуйте материал, либо исключите объект (коллекция STAGE/ROUTE,
    custom property track_export=False).
  • «Материал ... не track_*» — материалы экспортируемых mesh-объектов должны называться
    track_*; для служебных объектов используйте STAGE/ROUTE или track_export=False.
  • «Не найден объект ROUTE_RACE_LINE» — верните кривую с этим именем или передайте
    --route-object NAME.
  • «Текстура ... > 256» — уменьшите текстуру (контракт: <=256x256, для трассы 128x128).
  • Экспорт запущен без .blend и без --blend — откройте track_source.blend или передайте --blend.

ФАЙЛЫ
------
  source/blender/import_track.py   — сборка .blend из track_raw.json
  source/blender/export_track.py   — экспорт в assets/models/track.bin + track.json
  source/blender/render_track.py   — превью-рендеры в screenshots/
  source/blender/track_source.blend — редактируемая сцена (этот файл)
  source/blender/track_raw.json    — входные данные (не редактировать)
  source/blender/track_route.json  — маршрут для справки (не редактировать)
  tools/validate_track.py          — валидатор результата
  assets/models/track.bin|json     — рантайм-результат экспорта

  track_raw.json: C:\Users\ssraz\OneDrive\Documents\deepseek-harness\default-workspace\retro-madness\source\blender\track_raw.json
  textures:       C:\Users\ssraz\OneDrive\Documents\deepseek-harness\default-workspace\retro-madness\assets\textures

