#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""import_track.py — сборка редактируемой Blender-сцены трассы «ПРОМЗОНА».

Читает source/blender/track_raw.json (плоские треугольники, UV, материалы, route),
создаёт .blend-сцену с 24 объектами TRACK_track_* (по одному на материал), кривой
ROUTE_RACE_LINE, камерами/светом для превью, упакованными текстурами и текстовыми
блоками README / TRACK_INFO.

Запуск (Blender 4.5.18, headless), из корня рабочей папки:
    _tools\\blender-4.5.18-windows-x64\\blender.exe -b --python retro-madness\\source\\blender\\import_track.py

Опции (после `--`):
    --raw PATH            входной track_raw.json (по умолчанию рядом со скриптом)
    --out PATH            куда сохранить .blend (по умолчанию source/blender/track_source.blend)
    --textures-dir PATH   папка с track_*.jpg (по умолчанию assets/textures)
    --no-render-setup     не создавать камеры/свет/фон (только геометрия + маршрут)
    --help

Скрипт пересобирает сцену с нуля (read_factory_settings(use_empty=True)) и
перезаписывает --out. Для правок существующего .blend его запускать не нужно:
правьте track_source.blend и запускайте export_track.py.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from pathlib import Path

try:  # Blender 4.5: bpy доступен только внутри Blender
    import bpy
    from mathutils import Vector
except ImportError:  # pragma: no cover - подсказка при запуске обычным Python
    sys.stderr.write(
        "Этот скрипт запускается внутри Blender:\n"
        "  blender.exe -b --python source/blender/import_track.py\n"
    )
    raise SystemExit(2)

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parents[1]  # .../retro-madness
DEFAULT_RAW = SCRIPT_DIR / "track_raw.json"
DEFAULT_OUT = SCRIPT_DIR / "track_source.blend"
DEFAULT_TEXTURES = PROJECT_ROOT / "assets" / "textures"
SCREENSHOTS_DIR = PROJECT_ROOT / "screenshots"

MATERIAL_PREFIX = "track_"
COLL_TRACK = "TRACK"
COLL_ROUTE = "ROUTE"
COLL_STAGE = "STAGE"
ROUTE_OBJECT = "ROUTE_RACE_LINE"
ROUTE_START_EMPTY = "ROUTE_START"

# Геометрия маршрута: линия-подсказка чуть выше дороги (z=0), в экспорт идёт только x,y.
ROUTE_Z = 0.16
ROUTE_BEVEL = 0.11

MAX_TEXTURE_SIZE = 256
EXPECTED_TEXTURE_SIZE = 128
EXPECTED_MATERIALS = 24
EXPECTED_TRIANGLES = 2228

# Превью-камеры (см. render_track.py). Ракурс перспективы повторяет изометрию игры:
# камера смотрит с юго-востока (+X, -Y) сверху вниз; азимут и подъём — как у ISO-камеры.
PERSP_AZIMUTH = (0.6, -0.8)  # единичный вектор направления «цель -> камера» в плане
PERSP_ELEVATION_DEG = 47.0
PERSP_DISTANCE = 180.0
PERSP_TARGET = (0.0, 0.0, 5.5)
PERSP_LENS_MM = 32.0
PERSP_RESOLUTION = (1600, 1200)

# Рендер превью: Cycles CPU + OIDN. 32 сэмплов достаточно для 2.2k треугольников и 128x128 текстур.
RENDER_SAMPLES = 32
RENDER_ADAPTIVE_THRESHOLD = 0.03

OVERVIEW_CENTER = (0.0, 0.0, 90.0)
OVERVIEW_ORTHO_SCALE = 150.0
OVERVIEW_RESOLUTION = (1600, 1600)

# Фон для превью: продолжение текстуры track_dirt за пределами плоскости 210x200.
# UV подобраны под track_dirt исходной сцены: u 0..25 на x=-105..105, v 1..-24 на y=100..-100.
BACKDROP_HALF = 1200.0
BACKDROP_Z = -0.45
DIRT_X0, DIRT_X1 = -105.0, 105.0
DIRT_Y0, DIRT_Y1 = -100.0, 100.0
DIRT_U0, DIRT_U1 = 0.0, 25.0
DIRT_V0, DIRT_V1 = 1.0, -24.0

WARNINGS: list[str] = []


def warn(message: str) -> None:
    WARNINGS.append(message)
    print(f"  ! {message}")


def fail(message: str, code: int = 2) -> "None":
    print(f"\nОШИБКА: {message}", file=sys.stderr)
    if bpy.app.background:
        raise SystemExit(code)
    raise RuntimeError(message)


def parse_args():
    argv = sys.argv
    argv = argv[argv.index("--") + 1 :] if "--" in argv else []
    parser = argparse.ArgumentParser(
        prog="import_track.py",
        description="Сборка track_source.blend из track_raw.json (запускать внутри Blender).",
    )
    parser.add_argument("--raw", default=str(DEFAULT_RAW), help="входной track_raw.json")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="выходной .blend")
    parser.add_argument("--textures-dir", default=str(DEFAULT_TEXTURES), help="папка с track_*.jpg")
    parser.add_argument("--no-render-setup", action="store_true", help="без камер/света/фона")
    parser.add_argument("--no-readme-file", action="store_true", help="не писать README.md рядом со скриптом")
    return parser.parse_args(argv)


def _resolve(path_str: str) -> Path:
    return Path(path_str).expanduser().resolve()


# --------------------------------------------------------------------------------------
# Проверка исходных данных
# --------------------------------------------------------------------------------------


def _finite(value) -> bool:
    return isinstance(value, (int, float)) and math.isfinite(float(value))


def _face_normal(tris, offset):
    ax, ay, az = tris[offset], tris[offset + 1], tris[offset + 2]
    bx, by, bz = tris[offset + 9], tris[offset + 10], tris[offset + 11]
    cx, cy, cz = tris[offset + 18], tris[offset + 19], tris[offset + 20]
    ux, uy, uz = bx - ax, by - ay, bz - az
    vx, vy, vz = cx - ax, cy - ay, cz - az
    nx = uy * vz - uz * vy
    ny = uz * vx - ux * vz
    nz = ux * vy - uy * vx
    length = math.sqrt(nx * nx + ny * ny + nz * nz)
    return (nx, ny, nz), length


def load_raw(raw_path: Path, textures_dir: Path):
    if not raw_path.is_file():
        fail(f"Не найден входной файл: {raw_path}")
    try:
        raw = json.loads(raw_path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        fail(f"Не удалось разобрать {raw_path}: {exc}")
    if not isinstance(raw, dict):
        fail(f"{raw_path}: ожидался JSON-объект")
    for key in ("materials", "route", "bounds"):
        if key not in raw:
            fail(f"{raw_path}: нет обязательного поля '{key}'")

    materials = raw["materials"]
    route = raw["route"]
    if not isinstance(materials, list) or not materials:
        fail("track_raw.json: пустой список materials")
    if not isinstance(route, list) or len(route) < 3:
        fail("track_raw.json: route должен содержать минимум 3 точки")

    # route
    pts = []
    for idx, p in enumerate(route):
        if not isinstance(p, (list, tuple)) or len(p) < 2 or not _finite(p[0]) or not _finite(p[1]):
            fail(f"track_raw.json: route[{idx}] должен быть [x, y] с конечными числами")
        pts.append((float(p[0]), float(p[1])))
    open_len = sum(math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))
    closed_len = open_len + math.dist(pts[-1], pts[0])

    # manifest.json (если есть) — сверяем состав текстур трассы
    manifest_track = None
    manifest_path = textures_dir / "manifest.json"
    if manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            track_manifest = manifest.get("track")
            if isinstance(track_manifest, dict) and track_manifest:
                manifest_track = [track_manifest[str(i)] for i in sorted(int(k) for k in track_manifest)]
        except Exception as exc:  # noqa: BLE001
            warn(f"manifest.json не прочитан ({exc}); сверка состава текстур пропущена")
    raw_textures = [m.get("texture") for m in materials]
    if manifest_track is not None:
        if set(manifest_track) != set(raw_textures):
            only_raw = sorted(set(raw_textures) - set(manifest_track))
            only_manifest = sorted(set(manifest_track) - set(raw_textures))
            fail(
                "Состав материалов track_raw.json не совпадает с assets/textures/manifest.json: "
                f"только в raw: {only_raw}; только в manifest: {only_manifest}"
            )
        if manifest_track != raw_textures:
            warn("Порядок материалов в track_raw.json отличается от manifest.json — используется порядок raw")

    # материалы
    seen = set()
    stats = []
    total_tris = 0
    max_normal_dev = 0.0
    degenerate = 0
    for index, entry in enumerate(materials):
        if not isinstance(entry, dict):
            fail(f"track_raw.json: materials[{index}] должен быть объектом")
        name = entry.get("material")
        texture = entry.get("texture")
        tris = entry.get("triangles")
        if not isinstance(name, str) or not name.startswith(MATERIAL_PREFIX) or name == MATERIAL_PREFIX:
            fail(
                f"track_raw.json: materials[{index}].material='{name}' — имя должно начинаться с "
                f"'{MATERIAL_PREFIX}' и содержать суффикс (например, track_road)"
            )
        if name in seen:
            fail(f"track_raw.json: материал '{name}' объявлен дважды")
        seen.add(name)
        expected_texture = name + ".jpg"
        if texture != expected_texture:
            fail(
                f"track_raw.json: материалы '{name}' указана текстура '{texture}', "
                f"ожидается '{expected_texture}' (контракт: assets/textures/<material>.jpg)"
            )
        if not isinstance(tris, list) or len(tris) == 0 or len(tris) % 27 != 0:
            fail(f"track_raw.json: '{name}': triangles должен быть непустым списком, кратным 27 (9 float на вершину)")
        if not all(_finite(v) for v in tris):
            fail(f"track_raw.json: '{name}': в triangles есть нечисловые/бесконечные значения")
        tex_path = textures_dir / expected_texture
        if not tex_path.is_file():
            fail(
                f"Не найдена текстура '{tex_path}' для материала '{name}'. "
                "Все материалы track_* должны иметь файл assets/textures/<material>.jpg (128x128, <=256x256)."
            )

        tri_count = len(tris) // 27
        # Контроль исходных нормалей и вырожденных треугольников (геометрия не меняется).
        bad_winding = 0
        for off in range(0, len(tris), 27):
            geo, length = _face_normal(tris, off)
            if length < 1e-9:
                degenerate += 1
                continue
            gx, gy, gz = geo[0] / length, geo[1] / length, geo[2] / length
            for j in range(3):
                nx, ny, nz = tris[off + j * 9 + 3], tris[off + j * 9 + 4], tris[off + j * 9 + 5]
                nlen = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
                dot = max(-1.0, min(1.0, (nx * gx + ny * gy + nz * gz) / nlen))
                dev = math.degrees(math.acos(dot))
                if dev > max_normal_dev:
                    max_normal_dev = dev
                if dot < 0.0:
                    bad_winding += 1
        if bad_winding:
            warn(f"{name}: у {bad_winding} вершин нормаль направлена против обхода треугольника (сохранён обход)")

        stats.append({"index": index, "material": name, "texture": expected_texture, "tris": tri_count})
        total_tris += tri_count

    if degenerate:
        warn(f"В исходных данных {degenerate} вырожденных треугольников (нулевая площадь)")
    if max_normal_dev > 1.0:
        warn(f"Исходные нормали расходятся с нормалями граней до {max_normal_dev:.3f}°; в сцене используются плоские нормали граней")
    if total_tris != EXPECTED_TRIANGLES:
        warn(f"Треугольников {total_tris}, а не ожидаемые {EXPECTED_TRIANGLES} (проверьте входной raw)")
    if len(stats) != EXPECTED_MATERIALS:
        warn(f"Материалов {len(stats)}, а не ожидаемые {EXPECTED_MATERIALS}")

    bounds = [[min(p[0] for p in pts), min(p[1] for p in pts), 0.0], [max(p[0] for p in pts), max(p[1] for p in pts), 0.0]]
    raw_bounds = raw.get("bounds")
    if isinstance(raw_bounds, list) and len(raw_bounds) == 2:
        bounds = raw_bounds

    return {
        "raw": raw,
        "name": str(raw.get("name") or "ПРОМЗОНА"),
        "route": pts,
        "open_len": open_len,
        "closed_len": closed_len,
        "materials": materials,
        "stats": stats,
        "total_tris": total_tris,
        "bounds": bounds,
        "max_normal_dev": max_normal_dev,
    }


# --------------------------------------------------------------------------------------
# Сцена
# --------------------------------------------------------------------------------------


def make_collection(name: str):
    coll = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(coll)
    return coll


def find_layer_collection(layer_coll, name: str):
    if layer_coll.collection.name == name:
        return layer_coll
    for child in layer_coll.children:
        found = find_layer_collection(child, name)
        if found is not None:
            return found
    return None


def image_average_color(image) -> tuple[float, float, float, float]:
    """Средний линейный цвет текстуры — для solid-режима вьюпорта."""
    try:
        px = image.pixels[:]
        n = len(px) // 4
        if n <= 0:
            return (0.5, 0.5, 0.5, 1.0)
        step = max(1, n // 4096)
        r = g = b = 0.0
        count = 0
        for i in range(0, n, step):
            r += px[i * 4]
            g += px[i * 4 + 1]
            b += px[i * 4 + 2]
            count += 1
        return (min(1.0, r / count), min(1.0, g / count), min(1.0, b / count), 1.0)
    except Exception:  # noqa: BLE001 - цвет вьюпорта не критичен
        return (0.5, 0.5, 0.5, 1.0)


def load_and_pack_texture(tex_path: Path, out_dir: Path, material_name: str):
    try:
        image = bpy.data.images.load(str(tex_path), check_existing=True)
    except Exception as exc:  # noqa: BLE001
        fail(f"Не удалось загрузить текстуру {tex_path}: {exc}")
    width, height = image.size
    if width <= 0 or height <= 0:
        fail(f"Текстура {tex_path} не читается (размер {width}x{height})")
    if width > MAX_TEXTURE_SIZE or height > MAX_TEXTURE_SIZE:
        fail(
            f"Текстура {tex_path} имеет размер {width}x{height} > {MAX_TEXTURE_SIZE}: "
            "по контракту текстуры трассы должны быть <=256x256 (у нас 128x128)"
        )
    if (width, height) != (EXPECTED_TEXTURE_SIZE, EXPECTED_TEXTURE_SIZE):
        warn(f"Текстура {tex_path.name}: {width}x{height}, ожидалось {EXPECTED_TEXTURE_SIZE}x{EXPECTED_TEXTURE_SIZE}")
    image.colorspace_settings.name = "sRGB"
    image.name = tex_path.name
    try:
        image.pack()
    except Exception as exc:  # noqa: BLE001
        fail(f"Не удалось упаковать текстуру {tex_path} в .blend: {exc}")
    # Относительный путь на случай распаковки; сами данные уже внутри .blend.
    try:
        rel = os.path.relpath(str(tex_path), str(out_dir)).replace("\\", "/")
        image.filepath = "//" + rel
    except Exception:  # noqa: BLE001
        pass
    return image


def make_track_material(name: str, texture: str, image, order: int):
    material = bpy.data.materials.new(name=name)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    nodes.clear()

    out = nodes.new("ShaderNodeOutputMaterial")
    out.name = "OUTPUT"
    out.location = (360, 0)

    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.name = "BSDF"
    bsdf.location = (40, 0)
    bsdf.inputs["Base Color"].default_value = (0.8, 0.8, 0.8, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.9
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.2
    if "IOR" in bsdf.inputs:
        bsdf.inputs["IOR"].default_value = 1.45
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex = nodes.new("ShaderNodeTexImage")
    tex.name = "TEX_" + name
    tex.label = texture
    tex.location = (-360, 0)
    tex.image = image
    tex.interpolation = "Closest"  # PS1-стиль: без билинейного размытия
    tex.extension = "REPEAT"
    tex.projection = "FLAT"
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    material.diffuse_color = image_average_color(image)
    material.metallic = 0.0
    material.roughness = 0.9
    material.use_backface_culling = False
    # Служебные свойства: по ним export_track.py сохраняет порядок исходных 24 групп.
    material["track_order"] = int(order)
    material["track_texture"] = texture
    material["track_role"] = "track_material"
    return material


def make_route_material():
    material = bpy.data.materials.new(name="ROUTE_GUIDE")
    material.use_nodes = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    nodes.clear()
    out = nodes.new("ShaderNodeOutputMaterial")
    out.location = (260, 0)
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (0, 0)
    bsdf.inputs["Base Color"].default_value = (0.12, 0.09, 0.03, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.6
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (1.0, 0.58, 0.10, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 2.2
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    material.diffuse_color = (1.0, 0.66, 0.15, 1.0)
    material["track_role"] = "route_guide"
    return material


def make_backdrop_material():
    material = bpy.data.materials.new(name="PREVIEW_BACKDROP")
    material.use_nodes = True
    bsdf = material.node_tree.nodes.get("Principled BSDF")
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = (0.045, 0.03, 0.022, 1.0)
        bsdf.inputs["Roughness"].default_value = 1.0
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = 0.0
    material.diffuse_color = (0.06, 0.04, 0.03, 1.0)
    material["track_role"] = "preview_backdrop"
    return material


def build_track_object(entry, index, material, texture, coll, out_dir):
    """Создаёт mesh-объект TRACK_<material> из плоских треугольников raw."""
    raw_tris = entry["triangles"]
    material_name = entry["material"]
    # Начало координат объекта — центр bbox (округлённый до целого), чтобы объект было
    # удобно двигать/вращать/масштабировать. Мировые координаты не меняются.
    xs = raw_tris[0::9]
    ys = raw_tris[1::9]
    zs = raw_tris[2::9]
    center = (
        float(round((min(xs) + max(xs)) / 2.0)),
        float(round((min(ys) + max(ys)) / 2.0)),
        float(round((min(zs) + max(zs)) / 2.0)),
    )

    verts = []
    faces = []
    uvs = []
    for off in range(0, len(raw_tris), 27):
        base = len(verts)
        for j in range(3):
            o = off + j * 9
            verts.append((raw_tris[o] - center[0], raw_tris[o + 1] - center[1], raw_tris[o + 2] - center[2]))
            uvs.append((raw_tris[o + 6], raw_tris[o + 7]))
        faces.append((base, base + 1, base + 2))

    mesh = bpy.data.meshes.new("MESH_" + material_name)
    mesh.from_pydata(verts, [], faces)
    mesh.update(calc_edges=True)

    uv_layer = mesh.uv_layers.new(name="UVMap")
    if len(uv_layer.data) != len(uvs):
        fail(f"{material_name}: число UV-петель {len(uv_layer.data)} != {len(uvs)}")
    for loop_index, (u, v) in enumerate(uvs):
        uv_layer.data[loop_index].uv = (u, v)
    for poly in mesh.polygons:
        poly.use_smooth = False  # плоские нормали (как в исходных данных)
    mesh.update()

    obj = bpy.data.objects.new("TRACK_" + material_name, mesh)
    coll.objects.link(obj)
    obj.location = center
    mesh.materials.append(material)
    obj["track_material"] = material_name
    obj["track_texture"] = texture
    obj["track_order"] = int(index)
    obj["track_export"] = True
    obj["track_role"] = "track_geometry"
    return obj, center, len(faces)


def build_route(route, coll, route_material):
    curve = bpy.data.curves.new(ROUTE_OBJECT, "CURVE")
    curve.dimensions = "3D"
    curve.resolution_u = 1
    curve.bevel_depth = ROUTE_BEVEL
    curve.bevel_resolution = 0
    curve.use_fill_caps = True
    curve.twist_mode = "Z_UP"
    spline = curve.splines.new("POLY")
    spline.points.add(len(route) - 1)
    for i, (x, y) in enumerate(route):
        spline.points[i].co = (x, y, ROUTE_Z, 1.0)
    spline.use_cyclic_u = False
    curve.materials.append(route_material)

    obj = bpy.data.objects.new(ROUTE_OBJECT, curve)
    coll.objects.link(obj)
    obj.location = (0.0, 0.0, 0.0)
    # В viewport линия маршрута видна как жёлтая подсказка; в рендере по умолчанию скрыта
    # (как в перспективном превью). render_track.py включает её для overview.
    obj.hide_render = True
    obj["track_role"] = "route"
    obj["track_export"] = False
    obj["track_route_point_count"] = len(route)
    obj["track_note"] = "Точки в порядке движения; первая — старт; экспортируются x,y; z игнорируется"
    # Маркер старта (пустышка, не экспортируется и не рендерится).
    start = bpy.data.objects.new(ROUTE_START_EMPTY, None)
    start.empty_display_type = "ARROWS"
    start.empty_display_size = 2.0
    start.location = (route[0][0], route[0][1], 0.6)
    start["track_role"] = "route_start_marker"
    start["track_export"] = False
    coll.objects.link(start)
    return obj, start


# --------------------------------------------------------------------------------------
# Превью-сцена: камеры, свет, фон
# --------------------------------------------------------------------------------------


def setup_render(scene, out_dir: Path, route_obj, overview_res, persp_res, stage_coll):
    # --- фон-подложка: продолжение track_dirt за пределами 210x200 (только для превью) ---
    dirt_material = bpy.data.materials.get("track_dirt")
    if dirt_material is not None:
        backdrop_mat = dirt_material
    else:
        backdrop_mat = make_backdrop_material()
    backdrop_mesh = bpy.data.meshes.new("MESH_STAGE_backdrop")
    corners = [
        (-BACKDROP_HALF, -BACKDROP_HALF, BACKDROP_Z),
        (BACKDROP_HALF, -BACKDROP_HALF, BACKDROP_Z),
        (BACKDROP_HALF, BACKDROP_HALF, BACKDROP_Z),
        (-BACKDROP_HALF, BACKDROP_HALF, BACKDROP_Z),
    ]
    backdrop_mesh.from_pydata(corners, [], [(0, 1, 2, 3)])
    uv_layer = backdrop_mesh.uv_layers.new(name="UVMap")
    for loop_index, (x, y, _z) in enumerate(corners):
        u = DIRT_U0 + (x - DIRT_X0) * (DIRT_U1 - DIRT_U0) / (DIRT_X1 - DIRT_X0)
        v = DIRT_V0 + (y - DIRT_Y0) * (DIRT_V1 - DIRT_V0) / (DIRT_Y1 - DIRT_Y0)
        uv_layer.data[loop_index].uv = (u, v)
    backdrop_mesh.materials.append(backdrop_mat)
    backdrop = bpy.data.objects.new("STAGE_ground_backdrop", backdrop_mesh)
    backdrop.location = (0.0, 0.0, 0.0)
    backdrop.visible_shadow = False
    backdrop["track_role"] = "preview_backdrop"
    backdrop["track_export"] = False
    stage_coll.objects.link(backdrop)

    # --- свет ---
    def add_sun(name, energy, color, from_pos, angle=0.03, shadow=True):
        data = bpy.data.lights.new(name, "SUN")
        data.energy = energy
        data.color = color
        data.angle = angle
        data.use_shadow = shadow
        obj = bpy.data.objects.new(name, data)
        # Sun светит вдоль локальной -Z; направление = от позиции источника к центру сцены.
        direction = Vector((-from_pos[0], -from_pos[1], -from_pos[2])).normalized()
        obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        obj.location = from_pos
        obj["track_role"] = "preview_light"
        obj["track_export"] = False
        stage_coll.objects.link(obj)
        return obj

    add_sun("LIGHT_sun_key", 3.6, (1.0, 0.95, 0.86), (-45.0, -55.0, 85.0), angle=0.04, shadow=True)
    add_sun("LIGHT_sun_fill", 1.6, (0.72, 0.80, 1.0), (60.0, 40.0, 70.0), angle=0.15, shadow=False)

    # --- мир ---
    world = bpy.data.worlds.new("WORLD_track_preview")
    world.use_nodes = True
    background = world.node_tree.nodes.get("Background")
    if background is not None:
        background.inputs["Color"].default_value = (0.11, 0.125, 0.16, 1.0)
        background.inputs["Strength"].default_value = 0.8
    scene.world = world

    # --- камеры ---
    def add_camera(name, data, location, target, props):
        obj = bpy.data.objects.new(name, data)
        obj.location = location
        direction = Vector(target) - Vector(location)
        obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        for key, value in props.items():
            obj[key] = value
        obj["track_role"] = "preview_camera"
        obj["track_export"] = False
        stage_coll.objects.link(obj)
        return obj

    cam_over_data = bpy.data.cameras.new("CAM_OVERVIEW")
    cam_over_data.type = "ORTHO"
    cam_over_data.ortho_scale = OVERVIEW_ORTHO_SCALE
    cam_over_data.clip_start = 0.5
    cam_over_data.clip_end = 500.0
    cam_over = add_camera(
        "CAM_OVERVIEW",
        cam_over_data,
        OVERVIEW_CENTER,
        (0.0, 0.0, 0.0),
        {
            "preview_view": "overview",
            "preview_resolution": f"{overview_res[0]}x{overview_res[1]}",
            "preview_show_route": True,
            "preview_description": "Вид сверху (орфокамера): вся трасса, пропсы и линия маршрута",
        },
    )

    cam_persp_data = bpy.data.cameras.new("CAM_PERSPECTIVE")
    cam_persp_data.type = "PERSP"
    cam_persp_data.lens = PERSP_LENS_MM
    cam_persp_data.sensor_width = 36.0
    cam_persp_data.sensor_fit = "AUTO"
    cam_persp_data.clip_start = 1.0
    cam_persp_data.clip_end = 5000.0
    elev = math.radians(PERSP_ELEVATION_DEG)
    az = Vector((PERSP_AZIMUTH[0], PERSP_AZIMUTH[1], 0.0)).normalized()
    target = Vector(PERSP_TARGET)
    cam_pos = target + Vector((az.x * math.cos(elev), az.y * math.cos(elev), math.sin(elev))) * PERSP_DISTANCE
    cam_persp = add_camera(
        "CAM_PERSPECTIVE",
        cam_persp_data,
        tuple(cam_pos),
        tuple(target),
        {
            "preview_view": "perspective",
            "preview_resolution": f"{persp_res[0]}x{persp_res[1]}",
            "preview_show_route": False,
            "preview_description": "3/4 с высоты, ракурс как у изометрической камеры игры; линия маршрута скрыта",
        },
    )

    scene.camera = cam_persp

    # --- рендер ---
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = RENDER_SAMPLES
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = RENDER_ADAPTIVE_THRESHOLD
    scene.cycles.use_denoising = True
    try:
        scene.cycles.denoiser = "OPENIMAGEDENOISE"
    except Exception:  # noqa: BLE001
        pass
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 2
    scene.cycles.transmission_bounces = 0
    scene.cycles.volume_bounces = 0
    scene.cycles.transparent_max_bounces = 2
    scene.cycles.caustics_reflective = False
    scene.cycles.caustics_refractive = False
    scene.cycles.seed = 0
    scene.cycles.use_animated_seed = False

    scene.render.resolution_x = persp_res[0]
    scene.render.resolution_y = persp_res[1]
    scene.render.resolution_percentage = 100
    scene.render.pixel_aspect_x = 1.0
    scene.render.pixel_aspect_y = 1.0
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 40
    scene.render.use_file_extension = True
    scene.render.use_overwrite = True
    try:
        rel = os.path.relpath(str(SCREENSHOTS_DIR / "track_perspective.png"), str(out_dir)).replace("\\", "/")
        scene.render.filepath = "//" + rel
    except Exception:  # noqa: BLE001
        scene.render.filepath = str(SCREENSHOTS_DIR / "track_perspective.png")

    scene.display_settings.display_device = "sRGB"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.12
    scene.view_settings.gamma = 1.0

    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0

    return cam_over, cam_persp


# --------------------------------------------------------------------------------------
# README / INFO
# --------------------------------------------------------------------------------------


def build_readme(data, stats_rows, out_path: Path, raw_path: Path, textures_dir: Path):
    lines = []
    a = lines.append
    a("ПРОМЗОНА — Blender-исходник трассы (Retro Madness)")
    a("=" * 62)
    a("")
    a("Файл: source/blender/track_source.blend (Blender 4.5.18 LTS).")
    a("Собран скриптом source/blender/import_track.py из source/blender/track_raw.json.")
    a("Текстуры track_*.jpg упакованы в .blend (Image → Packed), но материалы называются")
    a("ровно track_*: экспорт берёт файлы assets/textures/<material>.jpg.")
    a("")
    a("СОСТАВ СЦЕНЫ")
    a("------------")
    a(f"  Коллекция TRACK  — {len(stats_rows)} mesh-объектов TRACK_track_*; по одному на материал;")
    a(f"                      всего {data['total_tris']} треугольников, {len(stats_rows)} материалов.")
    a("                      Вершины не сварены (плоские нормали + UV-острова как в исходнике).")
    a("                      Начало координат каждого объекта — округлённый центр его bbox,")
    a("                      поэтому объект удобно двигать/вращать/масштабировать; мировые")
    a("                      координаты при этом не изменены.")
    a("  Коллекция ROUTE  — кривая ROUTE_RACE_LINE (POLY, 83 точки, порядок движения,")
    a("                      первая точка — старт) + пустышка ROUTE_START (маркер старта).")
    a(f"                      z линии — {ROUTE_Z} (подсказка над дорогой); экспортируются только x,y.")
    a("                      В viewport линия видна; в рендере по умолчанию скрыта (hide_render);")
    a("                      render_track.py показывает её в overview и скрывает в perspective.")
    a("                      Игра замыкает маршрут сама: НЕ дублируйте стартовую точку в конце.")
    a("  Коллекция STAGE  — камеры CAM_OVERVIEW / CAM_PERSPECTIVE, свет LIGHT_sun_key/")
    a("                      LIGHT_sun_fill, фоновая подложка STAGE_ground_backdrop.")
    a("                      Всё из STAGE в экспорт НЕ попадает.")
    a("")
    a("КАК ПРАВИТЬ")
    a("-----------")
    a("  • Двигать/вращать/масштабировать объекты TRACK_* — экспорт применяет мировые")
    a("    трансформации, родительские связи и модификаторы (оценивается evaluated mesh).")
    a("  • Добавлять пропсы: Mesh-объект с материалом track_<имя> и текстурой")
    a("    assets/textures/track_<имя>.jpg (128x128; допустимо до 256x256).")
    a("    Активная коллекция — TRACK: новые объекты из Add → Mesh попадают туда.")
    a("    Экспортируются все mesh-объекты сцены, КРОМЕ объектов, которые лежат только")
    a("    в коллекциях ROUTE/STAGE или имеют custom property track_export=False.")
    a("  • Несколько материалов на одном объекте поддерживаются (слоты материалов):")
    a("    треугольники группируются по материалу, в groups будет по одной записи на материал.")
    a("  • Материал называется ровно track_<имя>; файл текстуры — <material>.jpg.")
    a("    Если файла нет — экспорт остановится с понятной ошибкой и списком материалов.")
    a("    Новые материалы добавляются в конец groups (по алфавиту); исходные 24 сохраняют")
    a("    порядок 0..23 (custom property материала track_order).")
    a("  • UV: у новых пропсов должен быть UV-слой (Add → Mesh примитивы создают UVMap).")
    a("    Если UV нет — экспорт предупредит и подставит (0,0) для всех вершин.")
    a("  • Нормали в экспорте — плоские нормали граней (единичные, по обходу треугольника).")
    a("    Smooth shading на объектах не влияет на экспорт; для PS1-стиля оставляйте flat.")
    a("  • Вырожденные треугольники (нулевая площадь) при экспорте пропускаются с предупреждением.")
    a("  • ROUTE_RACE_LINE: правьте точки в Edit Mode в порядке движения. Поддерживается")
    a("    Curve (POLY, порядок точек сплайнов) или Mesh (порядок вершин); z игнорируется.")
    a("    Начало маршрута — первая точка; можно двигать/вращать сам объект кривой.")
    a("  • Не меняйте геометрию/маршрут исходной сцены без необходимости: базовые")
    a(f"    {data['total_tris']} треугольников, {len(stats_rows)} материалов и route 329.31 — эталон.")
    a("")
    a("ЭКСПОРТ В ИГРУ")
    a("---------------")
    a("  Пишет assets/models/track.bin (Float32LE, non-indexed, stride 9: px,py,pz,nx,ny,nz,u,v,light)")
    a("  и assets/models/track.json (id, name, bounds, route, groups[{material,texture,offset,count}]).")
    a("  Пишет атомарно (temp → replace), после записи заново читает файлы и проверяет целостность.")
    a("")
    a("  Из корня рабочей папки (headless):")
    a("    _tools\\blender-4.5.18-windows-x64\\blender.exe -b retro-madness\\source\\blender\\track_source.blend ^")
    a("        --python retro-madness\\source\\blender\\export_track.py")
    a("  Или из корня retro-madness:")
    a("    ..\\_tools\\blender-4.5.18-windows-x64\\blender.exe -b source\\blender\\track_source.blend ^")
    a("        --python source\\blender\\export_track.py")
    a("  Вариант с явным открытием .blend:")
    a("    ..\\_tools\\blender-4.5.18-windows-x64\\blender.exe -b --python source\\blender\\export_track.py ^")
    a("        -- --blend source\\blender\\track_source.blend")
    a("")
    a("  Из GUI Blender: откройте track_source.blend → Text Editor → Open → export_track.py →")
    a("  Run Script (Alt+P). Результат — те же assets/models/track.*. Путь к проекту скрипт")
    a("  определяет по своему расположению или по пути .blend; при необходимости задайте")
    a("  --out-dir и --textures-dir (после `--`).")
    a("")
    a("  Полезные опции экспорта (после `--`): --out-dir DIR, --textures-dir DIR,")
    a("  --route-object NAME, --blend FILE, --quiet. Справка: --help.")
    a("")
    a("ПРОВЕРКА")
    a("---------")
    a("  Строгая проверка (эталонная сцена):  python tools\\validate_track.py")
    a("  После правок сцены (структурные проверки): python tools\\validate_track.py --modified")
    a("  Валидатор сверяет track.bin/track.json с track_raw.json (позиции, UV, порядок,")
    a("  нормали, counts, route, bounds), размеры/наличие текстур и формат.")
    a("")
    a("ПРЕВЬЮ-РЕНДЕРЫ")
    a("---------------")
    a("  Из корня рабочей папки:")
    a("    _tools\\blender-4.5.18-windows-x64\\blender.exe -b retro-madness\\source\\blender\\track_source.blend ^")
    a("        --python retro-madness\\source\\blender\\render_track.py")
    a("  Пишет screenshots/track_overview.png (орфо, сверху, 1600x1600, с линией маршрута)")
    a("  и screenshots/track_perspective.png (перспектива 3/4, 1600x1200, как в игре, без линии).")
    a("  Камеры: CAM_OVERVIEW, CAM_PERSPECTIVE (custom properties preview_resolution,")
    a("  preview_show_route). Скрипт: --only overview|perspective, --samples N, --out-dir DIR,")
    a("  --show-route / --hide-route.")
    a(f"  Рендер: Cycles CPU, {RENDER_SAMPLES} сэмплов, OIDN denoise, Standard view transform, exposure 0.12;")
    a("  камеры/свет/фон в экспорт не входят. F12 в GUI рендерит активную камеру (CAM_PERSPECTIVE, 1600x1200);")
    a("  в сохранённом .blend ROUTE_RACE_LINE скрыта из рендера (hide_render=True), поэтому F12 даёт")
    a("  перспективу без жёлтой линии; render_track.py включает линию для overview.")
    a("")
    a("ПЕРЕСБОРКА С НУЛЯ")
    a("-----------------")
    a("  _tools\\blender-4.5.18-windows-x64\\blender.exe -b --python retro-madness\\source\\blender\\import_track.py")
    a("  Перезаписывает track_source.blend из track_raw.json. Правки в .blend при этом теряются.")
    a("  track_raw.json и track_route.json — исходные/справочные данные, не изменяйте их.")
    a("")
    a("СОСТАВ МАТЕРИАЛОВ")
    a("-----------------")
    a("  id  материал                 треугольников  текстура                  объект")
    for i, row in enumerate(stats_rows):
        a(f"  {i:2d}  {row['material']:24s} {row['tris']:>8d}      {row['texture']:24s} TRACK_{row['material']}")
    a("")
    a(f"  Итого: {len(stats_rows)} материалов, {data['total_tris']} треугольников.")
    a(f"  Маршрут: {len(data['route'])} точек; длина замкнутого контура {data['closed_len']:.3f},")
    a(f"           открытой ломаной {data['open_len']:.3f} (игра замыкает контур сама).")
    a(f"  Габариты геометрии: {data['bounds']}.")
    a("")
    a("  bounding box исходной геометрии: x [-105, 105], y [-100, 100], z [-0.14, 11]")
    a("  (плоскость земли track_dirt 210x200; контент трассы/пропсов — x,y в [-65, 65]).")
    a("")
    a("ЧАСТЫЕ ОШИБКИ")
    a("-------------")
    a("  • «Не найдены текстуры для материалов: ...» — добавьте assets/textures/<material>.jpg")
    a("    или переименуйте материал, либо исключите объект (коллекция STAGE/ROUTE,")
    a("    custom property track_export=False).")
    a("  • «Материал ... не track_*» — материалы экспортируемых mesh-объектов должны называться")
    a("    track_*; для служебных объектов используйте STAGE/ROUTE или track_export=False.")
    a("  • «Не найден объект ROUTE_RACE_LINE» — верните кривую с этим именем или передайте")
    a("    --route-object NAME.")
    a("  • «Текстура ... > 256» — уменьшите текстуру (контракт: <=256x256, для трассы 128x128).")
    a("  • Экспорт запущен без .blend и без --blend — откройте track_source.blend или передайте --blend.")
    a("")
    a("ФАЙЛЫ")
    a("------")
    a("  source/blender/import_track.py   — сборка .blend из track_raw.json")
    a("  source/blender/export_track.py   — экспорт в assets/models/track.bin + track.json")
    a("  source/blender/render_track.py   — превью-рендеры в screenshots/")
    a("  source/blender/track_source.blend — редактируемая сцена (этот файл)")
    a("  source/blender/track_raw.json    — входные данные (не редактировать)")
    a("  source/blender/track_route.json  — маршрут для справки (не редактировать)")
    a("  tools/validate_track.py          — валидатор результата")
    a("  assets/models/track.bin|json     — рантайм-результат экспорта")
    a("")
    a(f"  track_raw.json: {raw_path}")
    a(f"  textures:       {textures_dir}")
    a("")
    return "\n".join(lines) + "\n"


def build_info(data, stats_rows, object_info):
    lines = []
    a = lines.append
    a("TRACK_INFO — «ПРОМЗОНА» (Retro Madness), техническая сводка")
    a("=" * 62)
    a(f"name: {data['name']}")
    a(f"источник: track_raw.json; материалов: {len(stats_rows)}; треугольников: {data['total_tris']}")
    a(f"вершин после экспорта (non-indexed): {data['total_tris'] * 3}")
    a(f"route: {len(data['route'])} точек; открытая ломаная {data['open_len']:.4f}; замкнутая {data['closed_len']:.4f}")
    a(f"bounds raw: {data['bounds']}")
    a(f"макс. отклонение исходных нормалей от нормалей граней: {data['max_normal_dev']:.4f}°")
    a("")
    a("id  material                 tris   bbox_center(local origin)       texture")
    for row, obj in zip(stats_rows, object_info):
        c = obj[1]
        a(f"{row['index']:2d}  {row['material']:24s} {row['tris']:>4d}   ({c[0]:6.1f},{c[1]:6.1f},{c[2]:5.1f})   {row['texture']}")
    a("")
    a("Экспорт: source/blender/export_track.py → assets/models/track.bin + track.json.")
    a("См. текстовый блок README.")
    return "\n".join(lines) + "\n"


# --------------------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------------------


def main():
    started = time.time()
    args = parse_args()
    raw_path = _resolve(args.raw)
    out_path = _resolve(args.out)
    textures_dir = _resolve(args.textures_dir)
    out_dir = out_path.parent
    out_dir.mkdir(parents=True, exist_ok=True)

    print("=" * 74)
    print("ИМПОРТ ТРАССЫ «ПРОМЗОНА» → Blender-сцена")
    print("=" * 74)
    print(f"  raw:      {raw_path}")
    print(f"  blend:    {out_path}")
    print(f"  textures: {textures_dir}")
    print()

    data = load_raw(raw_path, textures_dir)
    raw = data["raw"]
    print(f"  материалов: {len(data['stats'])}, треугольников: {data['total_tris']}, "
          f"route: {len(data['route'])} точек (замкнутая длина {data['closed_len']:.4f})")

    # Чистая сцена
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    if scene is None:
        fail("Не удалось создать пустую сцену")
    scene.name = data["name"][:60] if data["name"] else "TRACK"
    scene["track_name"] = data["name"]
    scene["track_id"] = "track"
    scene["track_source"] = "source/blender/track_raw.json"
    scene["track_route_object"] = ROUTE_OBJECT
    scene["track_route_points"] = len(data["route"])
    scene["track_route_length_open"] = round(data["open_len"], 6)
    scene["track_route_length_closed"] = round(data["closed_len"], 6)
    scene["track_material_count"] = len(data["stats"])
    scene["track_triangle_count"] = data["total_tris"]
    scene["track_export_command"] = (
        "blender.exe -b source/blender/track_source.blend --python source/blender/export_track.py"
    )
    scene["track_expected_materials"] = [row["material"] for row in data["stats"]]

    coll_track = make_collection(COLL_TRACK)
    coll_route = make_collection(COLL_ROUTE)
    coll_stage = make_collection(COLL_STAGE)

    # Активная коллекция — TRACK, чтобы новые props из Add попадали в экспортируемую группу.
    layer = find_layer_collection(bpy.context.view_layer.layer_collection, COLL_TRACK)
    if layer is not None:
        bpy.context.view_layer.active_layer_collection = layer

    # Материалы + объекты
    object_info = []
    made = {}
    print("\n  Сборка объектов:")
    for row in data["stats"]:
        index = row["index"]
        entry = data["materials"][index]
        material_name = row["material"]
        texture = row["texture"]
        image = load_and_pack_texture(textures_dir / texture, out_dir, material_name)
        material = make_track_material(material_name, texture, image, index)
        obj, center, tri_count = build_track_object(entry, index, material, texture, coll_track, out_dir)
        object_info.append((obj, center, tri_count, texture))
        made[material_name] = obj
        print(f"    {index:2d}  TRACK_{material_name:24s} {tri_count:4d} tris  origin=({center[0]:g},{center[1]:g},{center[2]:g})  ← {texture}")

    # Маршрут
    route_material = make_route_material()
    route_obj, start_empty = build_route(data["route"], coll_route, route_material)

    # Превью-сцена
    overview_res = OVERVIEW_RESOLUTION
    persp_res = PERSP_RESOLUTION
    if not args.no_render_setup:
        setup_render(scene, out_dir, route_obj, overview_res, persp_res, coll_stage)

    # README / INFO
    readme = build_readme(data, data["stats"], out_path, raw_path, textures_dir)
    info = build_info(data, data["stats"], object_info)
    readme_text = bpy.data.texts.new("README")
    readme_text.write(readme)
    readme_text.use_fake_user = True
    info_text = bpy.data.texts.new("TRACK_INFO")
    info_text.write(info)
    info_text.use_fake_user = True
    if not args.no_readme_file:
        try:
            (SCRIPT_DIR / "README.md").write_text(readme, encoding="utf-8", newline="\n")
        except Exception as exc:  # noqa: BLE001
            warn(f"README.md не записан: {exc}")

    # Сохранение (без резервной копии track_source.blend1 при пересборке)
    try:
        bpy.context.preferences.filepaths.save_version = 0
    except Exception:  # noqa: BLE001
        pass
    try:
        bpy.ops.wm.save_as_mainfile(filepath=str(out_path), check_existing=False)
    except Exception as exc:  # noqa: BLE001
        fail(f"Не удалось сохранить {out_path}: {exc}")

    # Итог
    size = out_path.stat().st_size if out_path.is_file() else 0
    print("\n" + "=" * 74)
    print("ГОТОВО")
    print("=" * 74)
    print(f"  .blend:  {out_path} ({size / 1024:.0f} КБ)")
    print(f"  объектов TRACK: {len(object_info)}; треугольников: {data['total_tris']}")
    print(f"  маршрут: {len(data['route'])} точек, замкнутая длина {data['closed_len']:.4f}, "
          f"открытая {data['open_len']:.4f}")
    print(f"  текстуры: {len(data['stats'])} упакованы; материалы track_*; камеры/свет — в STAGE")
    print(f"  текстовые блоки: README, TRACK_INFO")
    print(f"  README.md: {SCRIPT_DIR / 'README.md'}")
    if not args.no_render_setup:
        print(f"  камеры: CAM_OVERVIEW ({overview_res[0]}x{overview_res[1]}, орфо), "
              f"CAM_PERSPECTIVE ({persp_res[0]}x{persp_res[1]}, 32 мм)")
        print(f"  рендер: Cycles CPU, {RENDER_SAMPLES} сэмплов, OIDN, Standard, exposure 0.12")
    if WARNINGS:
        print(f"\n  Предупреждения ({len(WARNINGS)}):")
        for w in WARNINGS:
            print(f"    - {w}")
    print(f"\n  время сборки: {time.time() - started:.1f} с")
    print("  Далее: экспорт → _tools\\blender-4.5.18-windows-x64\\blender.exe -b retro-madness\\source\\blender\\track_source.blend --python retro-madness\\source\\blender\\export_track.py")


if __name__ == "__main__":
    main()
