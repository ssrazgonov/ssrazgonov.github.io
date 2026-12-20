#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""export_track.py — экспорт трассы «ПРОМЗОНА» из .blend в рантайм-формат игры.

Пишет:
    assets/models/track.bin  — Float32LE, non-indexed, stride 9 (px,py,pz,nx,ny,nz,u,v,light);
                               light = 1.0; треугольники сгруппированы по материалам.
    assets/models/track.json — { id, name, bounds, route, groups:[{material,texture,offset,count}] }.

Что экспортируется:
  • все mesh-объекты активной сцены, кроме:
      - объектов, которые лежат ТОЛЬКО в коллекциях ROUTE / STAGE;
      - объектов с custom property track_export=False;
      - самого объекта маршрута (ROUTE_RACE_LINE).
    (камеры, свет, пустышки, кривые и прочие не-mesh объекты игнорируются);
  • материалы экспортируемых mesh-объектов должны называться track_*; текстура берётся
    из assets/textures/<material>.jpg (128x128, допускается до 256x256);
  • поддерживаются объекты с несколькими материалами, модификаторы (evaluated mesh),
    родительские трансформации и мировые перемещения/вращения/масштаб объектов;
  • маршрут читается из объекта ROUTE_RACE_LINE (Curve POLY — порядок точек сплайнов,
    либо Mesh — порядок вершин); z игнорируется; первая точка — старт;
  • нормали — плоские единичные нормали граней по обходу треугольника.

Запуск (из корня рабочей папки, headless):
    _tools\\blender-4.5.18-windows-x64\\blender.exe -b retro-madness\\source\\blender\\track_source.blend ^
        --python retro-madness\\source\\blender\\export_track.py

Или с явным открытием .blend:
    ...\\blender.exe -b --python retro-madness\\source\\blender\\export_track.py -- ^
        --blend retro-madness\\source\\blender\\track_source.blend

Из GUI: открыть track_source.blend → Text Editor → Open → export_track.py → Run Script (Alt+P).

Опции (после `--`):
    --blend PATH          открыть .blend перед экспортом
    --out-dir DIR         куда писать track.bin/track.json (по умолчанию <project>/assets/models)
    --textures-dir DIR    где лежат <material>.jpg (по умолчанию <project>/assets/textures)
    --route-object NAME   имя объекта маршрута (по умолчанию ROUTE_RACE_LINE / из сцены)
    --project-root DIR    корень проекта retro-madness (если автоопределение не сработало)
    --quiet               краткий вывод
    --help

Экспорт атомарный: пишет во временные файлы, проверяет целостность и только потом
заменяет track.bin/track.json. При ошибке старые файлы не портятся.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import struct
import sys
import time
from pathlib import Path

try:
    import bpy
    from mathutils import Vector
except ImportError:  # pragma: no cover
    sys.stderr.write(
        "Этот скрипт запускается внутри Blender:\n"
        "  blender.exe -b track_source.blend --python source/blender/export_track.py\n"
    )
    raise SystemExit(2)

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT_DEFAULT = SCRIPT_DIR.parents[1]  # .../retro-madness

MATERIAL_PREFIX = "track_"
ROUTE_OBJECT_DEFAULT = "ROUTE_RACE_LINE"
EXCLUDED_COLLECTIONS = {"ROUTE", "STAGE"}
TRACK_ID = "track"
DEFAULT_NAME = "ПРОМЗОНА"
LIGHT_VALUE = 1.0
MAX_TEXTURE_SIZE = 256
EXPECTED_TEXTURE_SIZE = 128

BIN_NAME = "track.bin"
JSON_NAME = "track.json"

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
        prog="export_track.py",
        description="Экспорт трассы «ПРОМЗОНА» из .blend в assets/models/track.bin + track.json.",
    )
    parser.add_argument("--blend", default=None, help="открыть .blend перед экспортом")
    parser.add_argument("--out-dir", default=None, help="папка для track.bin/track.json")
    parser.add_argument("--textures-dir", default=None, help="папка с <material>.jpg")
    parser.add_argument("--route-object", default=None, help="имя объекта маршрута")
    parser.add_argument("--project-root", default=None, help="корень проекта retro-madness")
    parser.add_argument("--quiet", action="store_true", help="краткий вывод")
    return parser.parse_args(argv)


def _resolve(path_str: str) -> Path:
    return Path(path_str).expanduser().resolve()


def _f32(value: float) -> float:
    return struct.unpack("<f", struct.pack("<f", float(value)))[0]


def _finite(value) -> bool:
    try:
        return math.isfinite(float(value))
    except Exception:  # noqa: BLE001
        return False


def jpeg_dimensions(path: Path):
    """Размеры JPEG (w, h) без внешних библиотек; None, если файл не JPEG."""
    try:
        data = path.read_bytes()
    except Exception:  # noqa: BLE001
        return None
    if len(data) < 4 or data[0] != 0xFF or data[1] != 0xD8:
        return None
    i = 2
    size = len(data)
    while i < size - 9:
        if data[i] != 0xFF:
            i += 1
            continue
        while i < size and data[i] == 0xFF:
            i += 1
        if i >= size:
            break
        marker = data[i]
        i += 1
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7:
            continue
        if i + 2 > size:
            break
        seg_len = int.from_bytes(data[i : i + 2], "big")
        if seg_len < 2:
            break
        if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
            if i + 7 > size:
                break
            height = int.from_bytes(data[i + 3 : i + 5], "big")
            width = int.from_bytes(data[i + 5 : i + 7], "big")
            return width, height
        i += seg_len
    return None


def detect_project_root(explicit):
    candidates = []
    if explicit:
        candidates.append(_resolve(explicit))
    script_file = globals().get("__file__")
    if script_file:
        try:
            sp = Path(script_file).resolve()
            if len(sp.parents) >= 3:
                candidates.append(sp.parents[2])
        except Exception:  # noqa: BLE001
            pass
    if bpy.data.filepath:
        try:
            bp = Path(bpy.data.filepath).resolve()
            if len(bp.parents) >= 3:
                candidates.append(bp.parents[2])
        except Exception:  # noqa: BLE001
            pass
    candidates.append(Path.cwd())
    for cand in candidates:
        if (cand / "assets" / "textures").is_dir() or (cand / "assets" / "models").is_dir():
            return cand
    return candidates[0] if candidates else PROJECT_ROOT_DEFAULT


# --------------------------------------------------------------------------------------
# Маршрут
# --------------------------------------------------------------------------------------


def find_route_object(scene, name: str):
    obj = scene.objects.get(name)
    if obj is not None:
        return obj
    lowered = name.lower()
    for candidate in scene.objects:
        if candidate.name.lower() == lowered:
            return candidate
    return None


def extract_route(obj, route_name: str):
    """Возвращает (route [[x,y],...], warnings). Поддерживает Curve и Mesh."""
    mw = obj.matrix_world.copy()
    local_points = []
    route_warnings = []

    if obj.type == "CURVE":
        data = obj.data
        if len(data.splines) > 1:
            route_warnings.append(
                f"{obj.name}: сплайнов {len(data.splines)} — точки объединены по порядку сплайнов"
            )
        for spline in data.splines:
            if spline.type == "BEZIER":
                for bp in spline.bezier_points:
                    local_points.append((bp.co.x, bp.co.y, bp.co.z))
                route_warnings.append(
                    f"{obj.name}: BEZIER-сплайн — используются координаты опорных точек (co), не ручки"
                )
            else:
                if spline.type == "NURBS":
                    route_warnings.append(
                        f"{obj.name}: NURBS-сплайн — используются контрольные точки, а не сглаженная кривая"
                    )
                for point in spline.points:
                    w = point.co[3] if abs(point.co[3]) > 1e-9 else 1.0
                    local_points.append((point.co[0] / w, point.co[1] / w, point.co[2] / w))
            if spline.use_cyclic_u:
                route_warnings.append(
                    f"{obj.name}: сплайн циклический — игра замыкает маршрут сама, дублировать старт не нужно"
                )
    elif obj.type == "MESH":
        depsgraph = bpy.context.evaluated_depsgraph_get()
        eval_obj = obj.evaluated_get(depsgraph)
        mesh = eval_obj.to_mesh()
        try:
            for vertex in mesh.vertices:
                local_points.append((vertex.co.x, vertex.co.y, vertex.co.z))
        finally:
            eval_obj.to_mesh_clear()
        if len(obj.modifiers):
            route_warnings.append(f"{obj.name}: Mesh-маршрут — использованы вершины после модификаторов")
    else:
        fail(
            f"Объект маршрута '{obj.name}' имеет тип {obj.type}; поддерживаются Curve (POLY) "
            "или Mesh (порядок вершин)."
        )

    if not local_points:
        fail(f"Объект маршрута '{obj.name}' не содержит точек.")

    route = []
    for x, y, z in local_points:
        world = mw @ Vector((x, y, z))
        wx = float(world.x)
        wy = float(world.y)
        if not _finite(wx) or not _finite(wy):
            fail(f"Маршрут '{obj.name}': нечисловая точка ({wx}, {wy})")
        route.append([0.0 if wx == 0 else wx, 0.0 if wy == 0 else wy])

    if len(route) < 3:
        fail(f"Маршрут '{obj.name}': всего {len(route)} точек, нужно минимум 3.")

    duplicates = 0
    for i in range(len(route) - 1):
        if math.dist(route[i], route[i + 1]) < 1e-9:
            duplicates += 1
    if duplicates:
        route_warnings.append(f"{obj.name}: {duplicates} нулевых сегментов (совпадающие соседние точки)")
    if math.dist(route[0], route[-1]) < 1e-6:
        route_warnings.append(
            f"{obj.name}: первая и последняя точки совпадают — игра замыкает маршрут сама; "
            "рекомендуется убрать дублирующую последнюю точку"
        )
    return route, route_warnings


def route_lengths(route):
    open_len = sum(math.dist(route[i], route[i + 1]) for i in range(len(route) - 1))
    closed_len = open_len + math.dist(route[-1], route[0])
    return open_len, closed_len


# --------------------------------------------------------------------------------------
# Отбор объектов и материалов
# --------------------------------------------------------------------------------------


def object_material_list(obj):
    try:
        if obj.type == "MESH":
            return [slot.material for slot in obj.material_slots if slot.material is not None]
        data = getattr(obj, "data", None)
        return [m for m in getattr(data, "materials", []) if m is not None] if data is not None else []
    except Exception:  # noqa: BLE001
        return []


def is_route_like(obj, route_name: str) -> bool:
    return obj.name == route_name or obj.name.lower() == route_name.lower()


def collect_mesh_objects(scene, route_name: str, quiet: bool):
    """Возвращает (объекты к экспорту, пропущенные, предупреждения)."""
    included = []
    excluded = []
    for obj in sorted(scene.objects, key=lambda o: o.name):
        if is_route_like(obj, route_name):
            excluded.append((obj, "объект маршрута"))
            continue
        colls = list(obj.users_collection)
        if colls and all(c.name.upper() in EXCLUDED_COLLECTIONS for c in colls):
            excluded.append((obj, "коллекция " + "/".join(sorted(c.name for c in colls))))
            continue
        if not obj.get("track_export", True):
            excluded.append((obj, "track_export=False"))
            continue
        if obj.type != "MESH":
            mats = object_material_list(obj)
            if any(m.name.startswith(MATERIAL_PREFIX) for m in mats):
                warn(
                    f"Объект '{obj.name}' ({obj.type}) имеет материал track_*, но не является Mesh — "
                    "пропущен (конвертируйте в Mesh: Object → Convert → Mesh)."
                )
            excluded.append((obj, "не Mesh"))
            continue
        if len(obj.data.polygons) == 0:
            excluded.append((obj, "нет полигонов"))
            continue
        included.append(obj)
    return included, excluded


def resolve_slot_material(eval_obj, mesh, material_index: int):
    material = None
    try:
        if 0 <= material_index < len(eval_obj.material_slots):
            material = eval_obj.material_slots[material_index].material
    except Exception:  # noqa: BLE001
        material = None
    if material is None:
        try:
            if 0 <= material_index < len(mesh.materials):
                material = mesh.materials[material_index]
        except Exception:  # noqa: BLE001
            material = None
    return material


def validate_material_name(material, obj_name: str):
    name = material.name
    if not name.startswith(MATERIAL_PREFIX) or name == MATERIAL_PREFIX:
        fail(
            f"Объект '{obj_name}': материал '{name}' не является track_*-материалом. "
            f"Экспортируются только материалы с именем '{MATERIAL_PREFIX}<имя>' "
            f"(файл assets/textures/<material>.jpg). Переименуйте материал, назначьте track_* "
            "или исключите объект: коллекция STAGE/ROUTE либо custom property track_export=False."
        )
    if any(ch in name for ch in ('/', '\\', ':', '*', '?', '"', '<', '>', '|')):
        fail(f"Объект '{obj_name}': недопустимые символы в имени материала '{name}' (имя = имя файла текстуры).")
    return name


def collect_geometry(scene, objects, quiet: bool):
    """Обходит evaluated-меши, возвращает (buffers по материалам, материалы, статистика)."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    buffers: dict[str, bytearray] = {}
    materials: dict[str, object] = {}
    object_stats = []
    skipped_degenerate = 0
    missing_uv_objects = []
    total_tris = 0

    for obj in objects:
        eval_obj = obj.evaluated_get(depsgraph)
        try:
            mesh = eval_obj.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
        except Exception as exc:  # noqa: BLE001
            fail(f"Объект '{obj.name}': не удалось получить evaluated mesh: {exc}")
        try:
            mw = eval_obj.matrix_world.copy()
            try:
                det = mw.to_3x3().determinant()
            except Exception:  # noqa: BLE001
                det = 1.0
            mirrored = det < 0.0

            uv_layer = mesh.uv_layers.active
            if uv_layer is None and len(mesh.uv_layers) > 0:
                uv_layer = mesh.uv_layers[0]
            has_uv = uv_layer is not None
            if not has_uv:
                missing_uv_objects.append(obj.name)

            mesh.calc_loop_triangles()
            tri_count = 0
            obj_skipped = 0
            obj_materials = set()
            local_uv = []
            if has_uv:
                try:
                    local_uv = uv_layer.data
                except Exception:  # noqa: BLE001
                    local_uv = []
                    has_uv = False
                    missing_uv_objects.append(obj.name)

            for lt in mesh.loop_triangles:
                loop_ids = [int(lt.loops[0]), int(lt.loops[1]), int(lt.loops[2])]
                if mirrored:
                    loop_ids[1], loop_ids[2] = loop_ids[2], loop_ids[1]

                verts = []
                for li in loop_ids:
                    vi = int(mesh.loops[li].vertex_index)
                    co = mesh.vertices[vi].co
                    world = mw @ Vector((co.x, co.y, co.z))
                    verts.append((_f32(world.x), _f32(world.y), _f32(world.z)))

                ax, ay, az = verts[0]
                bx, by, bz = verts[1]
                cx, cy, cz = verts[2]
                ux, uy, uz = bx - ax, by - ay, bz - az
                vx, vy, vz = cx - ax, cy - ay, cz - az
                nx = uy * vz - uz * vy
                ny = uz * vx - ux * vz
                nz = ux * vy - uy * vx
                n_len = math.sqrt(nx * nx + ny * ny + nz * nz)
                if n_len < 1e-12:
                    obj_skipped += 1
                    skipped_degenerate += 1
                    continue
                nx, ny, nz = nx / n_len, ny / n_len, nz / n_len

                polygon_index = int(lt.polygon_index)
                material_index = int(mesh.polygons[polygon_index].material_index)
                material = resolve_slot_material(eval_obj, mesh, material_index)
                if material is None:
                    fail(
                        f"Объект '{obj.name}': треугольник ссылается на пустой слот материала "
                        f"(material_index={material_index}). Назначьте материал track_* или исключите объект."
                    )
                mat_name = validate_material_name(material, obj.name)
                materials[mat_name] = material
                obj_materials.add(mat_name)
                buf = buffers.get(mat_name)
                if buf is None:
                    buf = bytearray()
                    buffers[mat_name] = buf

                values = []
                for k, li in enumerate(loop_ids):
                    px, py, pz = verts[k]
                    if has_uv and li < len(local_uv):
                        u = float(local_uv[li].uv[0])
                        v = float(local_uv[li].uv[1])
                    else:
                        u = v = 0.0
                    values.extend((px, py, pz, _f32(nx), _f32(ny), _f32(nz), _f32(u), _f32(v), LIGHT_VALUE))
                buf.extend(struct.pack("<27f", *values))
                tri_count += 1

            if tri_count == 0 and obj_skipped > 0:
                warn(f"Объект '{obj.name}': все треугольники вырожденные (нулевая площадь) — пропущен.")
            total_tris += tri_count
            object_stats.append(
                {
                    "name": obj.name,
                    "tris": tri_count,
                    "skipped": obj_skipped,
                    "materials": sorted(obj_materials),
                    "mirrored": mirrored,
                    "missing_uv": not has_uv,
                }
            )
            if not quiet:
                mats_text = ", ".join(sorted(obj_materials)) if obj_materials else "—"
                extra = []
                if obj_skipped:
                    extra.append(f"вырожденных: {obj_skipped}")
                if mirrored:
                    extra.append("зеркальный масштаб")
                if not has_uv:
                    extra.append("без UV → (0,0)")
                suffix = ("  [" + "; ".join(extra) + "]") if extra else ""
                print(f"    {obj.name:32s} {tri_count:5d} tris  {mats_text}{suffix}")
        finally:
            eval_obj.to_mesh_clear()

    return buffers, materials, object_stats, skipped_degenerate, missing_uv_objects, total_tris


# --------------------------------------------------------------------------------------
# Текстуры, сборка и запись
# --------------------------------------------------------------------------------------


def check_textures(material_names, textures_dir: Path, quiet: bool):
    """Проверяет наличие/размер <material>.jpg; возвращает {material: (w,h)}."""
    missing = []
    sizes = {}
    for name in material_names:
        texture = name + ".jpg"
        path = textures_dir / texture
        if not path.is_file():
            missing.append((name, path))
            continue
        dims = jpeg_dimensions(path)
        if dims is None:
            fail(
                f"Файл текстуры {path} для материала '{name}' не является корректным JPEG. "
                "Контракт: assets/textures/<material>.jpg (JPEG, 128x128, <=256x256)."
            )
        w, h = dims
        if w > MAX_TEXTURE_SIZE or h > MAX_TEXTURE_SIZE:
            fail(
                f"Текстура {path} для материала '{name}' имеет размер {w}x{h} > {MAX_TEXTURE_SIZE}. "
                "По контракту текстуры трассы должны быть <=256x256 (базовые — 128x128)."
            )
        if (w, h) != (EXPECTED_TEXTURE_SIZE, EXPECTED_TEXTURE_SIZE):
            warn(f"Текстура {path.name}: {w}x{h}, базовый размер трассы — {EXPECTED_TEXTURE_SIZE}x{EXPECTED_TEXTURE_SIZE}")
        sizes[name] = (w, h)
    if missing:
        lines = "\n".join(f"    {name} → {path}" for name, path in missing)
        fail(
            "Не найдены текстуры для материалов:\n" + lines + "\n"
            f"  Ожидается assets/textures/<material>.jpg (папка: {textures_dir}).\n"
            "  Добавьте файл текстуры (JPEG, 128x128, <=256x256), переименуйте материал под "
            "существующую текстуру либо исключите объект из экспорта: коллекция STAGE/ROUTE "
            "или custom property track_export=False."
        )
    return sizes


def material_sort_key(name, material, known_positions):
    if name in known_positions:
        return (0, known_positions[name], name)
    if not known_positions and material is not None:
        order = material.get("track_order")
        if isinstance(order, (int, float)) and not isinstance(order, bool):
            return (0, int(order), name)
    return (1, 0, name)


def build_meta_and_bin(scene, buffers, materials, route, textures_dir, sizes, quiet):
    known = scene.get("track_expected_materials")
    known_positions = {}
    if isinstance(known, (list, tuple)):
        known_positions = {str(n): i for i, n in enumerate(known)}
    ordered = sorted(buffers.keys(), key=lambda n: material_sort_key(n, materials.get(n), known_positions))

    bin_data = bytearray()
    groups = []
    offset = 0
    min_x = min_y = min_z = float("inf")
    max_x = max_y = max_z = float("-inf")
    total_tris = 0

    for name in ordered:
        buf = buffers[name]
        if len(buf) == 0:
            continue
        count = len(buf) // 36
        if len(buf) % 36 != 0 or count % 3 != 0:
            fail(f"Внутренняя ошибка: буфер материала '{name}' имеет неверный размер {len(buf)} байт")
        texture = name + ".jpg"
        groups.append({"material": name, "texture": texture, "offset": offset, "count": count})
        offset += count

        # bounds считаем по фактически записываемым Float32-значениям
        values = struct.unpack(f"<{len(buf) // 4}f", buf)
        for i in range(0, len(values), 9):
            px, py, pz = values[i], values[i + 1], values[i + 2]
            if px < min_x:
                min_x = px
            if px > max_x:
                max_x = px
            if py < min_y:
                min_y = py
            if py > max_y:
                max_y = py
            if pz < min_z:
                min_z = pz
            if pz > max_z:
                max_z = pz
        bin_data.extend(buf)
        total_tris += count // 3

    if not groups:
        fail("Нет геометрии для экспорта: не найдено ни одного mesh-объекта с материалами track_*.")

    route_out = [[float(x), float(y)] for x, y in route]
    name = str(scene.get("track_name") or DEFAULT_NAME)

    def clean_bound(value):
        # 6 знаков достаточно для габаритов (Float32-геометрия) и даёт аккуратные числа
        # вроде -0.14 вместо -0.14000000059604645; -0.0 нормализуем в 0.0.
        rounded = round(float(value), 6)
        return 0.0 if rounded == 0 else rounded

    meta = {
        "id": TRACK_ID,
        "name": name,
        "bounds": [
            [clean_bound(min_x), clean_bound(min_y), clean_bound(min_z)],
            [clean_bound(max_x), clean_bound(max_y), clean_bound(max_z)],
        ],
        "route": route_out,
        "groups": groups,
    }

    if quiet:
        return meta, bytes(bin_data), total_tris, ordered
    print("\n  Группы материалов:")
    print("    id  материал                 tris   offset   count   текстура")
    for i, group in enumerate(groups):
        print(
            f"    {i:2d}  {group['material']:24s} {group['count'] // 3:5d}  {group['offset']:7d} "
            f"{group['count']:7d}   {group['texture']}"
        )
    print(f"    Итого: {len(groups)} групп, {total_tris} треугольников, {sum(g['count'] for g in groups)} вершин")
    return meta, bytes(bin_data), total_tris, ordered


def serialize_meta(meta) -> bytes:
    text = json.dumps(meta, ensure_ascii=False, indent=2)
    return (text + "\n").encode("utf-8")


def validate_outputs(bin_path: Path, json_path: Path, textures_dir: Path):
    """Независимая проверка записанных файлов. Возвращает (ошибки, сводка)."""
    errors = []
    summary = {}

    try:
        raw_json = json_path.read_bytes()
        meta = json.loads(raw_json.decode("utf-8"))
    except Exception as exc:  # noqa: BLE001
        return [f"track.json не читается как JSON: {exc}"], summary
    try:
        binary = bin_path.read_bytes()
    except Exception as exc:  # noqa: BLE001
        return [f"track.bin не читается: {exc}"], summary

    def err(message):
        errors.append(message)

    # --- структура JSON ---
    for key in ("id", "name", "bounds", "route", "groups"):
        if key not in meta:
            err(f"track.json: нет поля '{key}'")
    if meta.get("id") != TRACK_ID:
        err(f"track.json: id='{meta.get('id')}', ожидается '{TRACK_ID}'")
    if not isinstance(meta.get("name"), str) or not meta.get("name"):
        err("track.json: name должно быть непустой строкой")
    groups = meta.get("groups")
    if not isinstance(groups, list) or not groups:
        err("track.json: groups должен быть непустым списком")
        groups = []

    if len(binary) % 36 != 0:
        err(f"track.bin: размер {len(binary)} байт не кратен 36 (stride 9 float)")
    total_verts = len(binary) // 36
    if len(binary) % 108 != 0:
        err(f"track.bin: размер {len(binary)} байт не кратен 108 (3 вершины на треугольник)")
    total_floats = len(binary) // 4
    if total_floats != total_verts * 9:
        err("track.bin: размер не соответствует stride 9 float на вершину")

    # --- группы ---
    expected_offset = 0
    seen_names = set()
    total_group_verts = 0
    for gi, group in enumerate(groups):
        if not isinstance(group, dict):
            err(f"groups[{gi}]: не объект")
            continue
        for key in ("material", "texture", "offset", "count"):
            if key not in group:
                err(f"groups[{gi}]: нет поля '{key}'")
        material = group.get("material")
        texture = group.get("texture")
        offset = group.get("offset")
        count = group.get("count")
        if not isinstance(material, str) or not material.startswith(MATERIAL_PREFIX) or material == MATERIAL_PREFIX:
            err(f"groups[{gi}]: material='{material}' не track_*")
            continue
        if material in seen_names:
            err(f"groups[{gi}]: материал '{material}' встречается дважды (группы должны быть уникальны)")
        seen_names.add(material)
        if texture != material + ".jpg":
            err(f"groups[{gi}]: texture='{texture}', ожидается '{material}.jpg'")
        if not isinstance(offset, int) or not isinstance(count, int):
            err(f"groups[{gi}] ({material}): offset/count должны быть целыми")
            continue
        if offset != expected_offset:
            err(f"groups[{gi}] ({material}): offset={offset}, ожидается {expected_offset} (непрерывная упаковка)")
        if count <= 0 or count % 3 != 0:
            err(f"groups[{gi}] ({material}): count={count} должен быть положительным и кратным 3")
        expected_offset = offset + count
        total_group_verts += count
        tex_path = textures_dir / (material + ".jpg")
        if not tex_path.is_file():
            err(f"groups[{gi}] ({material}): нет текстуры {tex_path}")
        else:
            dims = jpeg_dimensions(tex_path)
            if dims is None:
                err(f"groups[{gi}] ({material}): {tex_path.name} не JPEG")
            elif dims[0] > MAX_TEXTURE_SIZE or dims[1] > MAX_TEXTURE_SIZE:
                err(f"groups[{gi}] ({material}): текстура {dims[0]}x{dims[1]} > {MAX_TEXTURE_SIZE}")
    if total_group_verts != total_verts:
        err(f"Сумма count в groups = {total_group_verts}, а в track.bin {total_verts} вершин")
    if expected_offset != total_verts:
        err(f"Последний offset+count = {expected_offset}, а в track.bin {total_verts} вершин")

    # --- содержимое вершин ---
    stride = 9
    if total_floats:
        try:
            values = struct.unpack(f"<{total_floats}f", binary)
        except Exception as exc:  # noqa: BLE001
            return errors + [f"track.bin не читается как Float32LE: {exc}"], summary
        bad_finite = 0
        bad_light = 0
        bad_normal = 0
        bad_uv = 0
        degenerate = 0
        bad_winding = 0
        min_x = min_y = min_z = float("inf")
        max_x = max_y = max_z = float("-inf")
        for t in range(0, total_floats, 27):
            if t + 27 > total_floats:
                break
            tri = values[t : t + 27]
            if not all(math.isfinite(v) for v in tri):
                bad_finite += 1
                continue
            p = [(tri[k * 9], tri[k * 9 + 1], tri[k * 9 + 2]) for k in range(3)]
            n = [(tri[k * 9 + 3], tri[k * 9 + 4], tri[k * 9 + 5]) for k in range(3)]
            uv = [(tri[k * 9 + 6], tri[k * 9 + 7]) for k in range(3)]
            light = [tri[k * 9 + 8] for k in range(3)]
            for px, py, pz in p:
                if px < min_x:
                    min_x = px
                if px > max_x:
                    max_x = px
                if py < min_y:
                    min_y = py
                if py > max_y:
                    max_y = py
                if pz < min_z:
                    min_z = pz
                if pz > max_z:
                    max_z = pz
            if any(abs(l - 1.0) > 1e-6 for l in light):
                bad_light += 1
            for nx, ny, nz in n:
                if abs(math.sqrt(nx * nx + ny * ny + nz * nz) - 1.0) > 1e-4:
                    bad_normal += 1
            for u, v in uv:
                if not (math.isfinite(u) and math.isfinite(v)):
                    bad_uv += 1
            ux, uy, uz = p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]
            vx, vy, vz = p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]
            cx, cy, cz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
            cl = math.sqrt(cx * cx + cy * cy + cz * cz)
            if cl < 1e-9:
                degenerate += 1
                continue
            fx, fy, fz = cx / cl, cy / cl, cz / cl
            dot = fx * n[0][0] + fy * n[0][1] + fz * n[0][2]
            if dot < 0.999:
                bad_winding += 1
        if bad_finite:
            err(f"track.bin: {bad_finite} треугольников с нечисловыми значениями")
        if bad_light:
            err(f"track.bin: {bad_light} треугольников с light != 1.0")
        if bad_normal:
            err(f"track.bin: {bad_normal} нормалей не единичной длины")
        if bad_uv:
            err(f"track.bin: {bad_uv} нечисловых UV")
        if degenerate:
            err(f"track.bin: {degenerate} вырожденных треугольников (нулевая площадь)")
        if bad_winding:
            err(f"track.bin: {bad_winding} треугольников, где нормаль не совпадает с обходом")
        summary["computed_bounds"] = [[min_x, min_y, min_z], [max_x, max_y, max_z]]
        summary["tris"] = total_floats // 27
        summary["tris_degenerate"] = degenerate

    # --- bounds ---
    bounds = meta.get("bounds")
    if (
        not isinstance(bounds, list)
        or len(bounds) != 2
        or any(not isinstance(b, list) or len(b) != 3 for b in bounds)
    ):
        err("track.json: bounds должен быть [[minX,minY,minZ],[maxX,maxY,maxZ]]")
    elif "computed_bounds" in summary:
        for axis, label in enumerate("xyz"):
            if abs(bounds[0][axis] - summary["computed_bounds"][0][axis]) > 1e-5 or abs(
                bounds[1][axis] - summary["computed_bounds"][1][axis]
            ) > 1e-5:
                err(
                    f"track.json: bounds[{label}]={bounds[0][axis]}..{bounds[1][axis]} не совпадает с "
                    f"фактическими {summary['computed_bounds'][0][axis]}..{summary['computed_bounds'][1][axis]}"
                )

    # --- маршрут ---
    route = meta.get("route")
    if not isinstance(route, list) or len(route) < 3:
        err("track.json: route должен быть списком минимум из 3 точек [x, y]")
    else:
        bad = 0
        for i, pt in enumerate(route):
            if not isinstance(pt, list) or len(pt) != 2 or not _finite(pt[0]) or not _finite(pt[1]):
                bad += 1
                if bad <= 3:
                    err(f"track.json: route[{i}] должен быть [x, y] с конечными числами")
        if bad > 3:
            err(f"track.json: ещё {bad - 3} некорректных точек route")
        if bad == 0:
            open_len, closed_len = route_lengths(route)
            summary["route_points"] = len(route)
            summary["route_open_len"] = open_len
            summary["route_closed_len"] = closed_len

    summary["groups"] = len(groups)
    summary["binary_bytes"] = len(binary)
    summary["json_bytes"] = len(raw_json)
    summary["materials"] = sorted(seen_names)
    return errors, summary


# --------------------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------------------


def main():
    started = time.time()
    args = parse_args()

    if args.blend:
        blend_path = _resolve(args.blend)
        if not blend_path.is_file():
            fail(f"Не найден .blend: {blend_path}")
        bpy.ops.wm.open_mainfile(filepath=str(blend_path))

    scene = bpy.context.scene
    if scene is None:
        fail("Нет активной сцены. Откройте track_source.blend или передайте --blend.")
    if not bpy.data.filepath:
        # Запуск без .blend: пустая сцена Blender. Дадим понятную подсказку вместо ошибки про материалы.
        if not any(obj.type == "MESH" for obj in scene.objects) and not any(
            m.name.startswith(MATERIAL_PREFIX) for m in bpy.data.materials
        ):
            fail(
                "Похоже, .blend не открыт (запущена пустая сцена Blender).\n"
                "  Откройте track_source.blend или передайте --blend:\n"
                "  blender.exe -b retro-madness/source/blender/track_source.blend "
                "--python retro-madness/source/blender/export_track.py"
            )

    project_root = detect_project_root(args.project_root)
    textures_dir = _resolve(args.textures_dir) if args.textures_dir else (project_root / "assets" / "textures").resolve()
    out_dir = _resolve(args.out_dir) if args.out_dir else (project_root / "assets" / "models").resolve()
    route_name = args.route_object or str(scene.get("track_route_object") or ROUTE_OBJECT_DEFAULT)

    print("=" * 78)
    print("ЭКСПОРТ ТРАССЫ «ПРОМЗОНА» → РАНТАЙМ-ФОРМАТ ИГРЫ")
    print("=" * 78)
    print(f"  .blend:  {bpy.data.filepath or '(не сохранён)'}")
    print(f"  сцена:   {scene.name}")
    print(f"  проект:  {project_root}")
    print(f"  модели:  {out_dir}")
    print(f"  текстуры: {textures_dir}")

    # 1. Маршрут
    route_obj = find_route_object(scene, route_name)
    if route_obj is None:
        names = ", ".join(sorted(o.name for o in scene.objects if o.type in ("CURVE", "MESH"))[:12])
        fail(
            f"Не найден объект маршрута '{route_name}'. Создайте кривую/меш с этим именем "
            f"(первая точка — старт) или передайте --route-object NAME. Есть объекты: {names or '—'}."
        )
    route, route_warnings = extract_route(route_obj, route_name)
    for message in route_warnings:
        warn(message)
    open_len, closed_len = route_lengths(route)
    print(f"\n  маршрут: {route_obj.name} ({route_obj.type}), {len(route)} точек; "
          f"длина замкнутого контура {closed_len:.4f}, открытого {open_len:.4f}")

    # 2. Какие объекты экспортируются
    objects, excluded = collect_mesh_objects(scene, route_name, args.quiet)
    if not objects:
        fail(
            "Не найдено ни одного экспортируемого mesh-объекта. Ожидаются mesh-объекты с материалами "
            "track_* (например, TRACK_track_*). Проверьте коллекции: объекты только в ROUTE/STAGE "
            "не экспортируются; custom property track_export=False тоже исключает объект."
        )

    if not args.quiet:
        print(f"\n  Экспортируемые mesh-объекты ({len(objects)}):")
    buffers, materials, object_stats, skipped_degenerate, missing_uv_objects, total_tris = collect_geometry(
        scene, objects, args.quiet
    )
    if skipped_degenerate:
        warn(f"Пропущено вырожденных треугольников (нулевая площадь): {skipped_degenerate}")
    if missing_uv_objects:
        warn(
            "У объектов нет UV-слоя (для них записаны u=v=0): "
            + ", ".join(sorted(missing_uv_objects)[:10])
            + (f" и ещё {len(missing_uv_objects) - 10}" if len(missing_uv_objects) > 10 else "")
            + ". Добавьте UV-развёртку (UV Editing → Unwrap), если нужна текстура."
        )

    if not buffers:
        fail("Все треугольники вырожденные или материалов нет — экспортировать нечего.")

    # 3. Текстуры
    sizes = check_textures(sorted(buffers.keys()), textures_dir, args.quiet)

    # 4. Сборка
    meta, bin_data, total_tris, ordered = build_meta_and_bin(
        scene, buffers, materials, route, textures_dir, sizes, args.quiet
    )

    # 5. Дополнительные предупреждения о составе
    expected = scene.get("track_expected_materials")
    if isinstance(expected, (list, tuple)) and expected:
        missing_expected = [str(n) for n in expected if str(n) not in buffers]
        if missing_expected:
            warn("В экспорте нет исходных материалов: " + ", ".join(missing_expected))
        extra_materials = [n for n in ordered if str(n) not in {str(e) for e in expected}]
        if extra_materials:
            print("  Новые материалы (добавлены в конец groups по алфавиту): " + ", ".join(extra_materials))
    ref_tris = scene.get("track_triangle_count")
    if isinstance(ref_tris, (int, float)) and int(ref_tris) != total_tris:
        print(f"  Сцена изменена относительно исходной: треугольников {total_tris} (эталон {int(ref_tris)}, "
              f"разница {total_tris - int(ref_tris):+d}).")

    # 6. Атомарная запись + проверка
    out_dir.mkdir(parents=True, exist_ok=True)
    bin_path = out_dir / BIN_NAME
    json_path = out_dir / JSON_NAME
    bin_tmp = out_dir / (BIN_NAME + ".tmp")
    json_tmp = out_dir / (JSON_NAME + ".tmp")
    json_bytes = serialize_meta(meta)
    print(f"\n  Запись: {bin_path} ({len(bin_data)} байт), {json_path} ({len(json_bytes)} байт)")

    try:
        bin_tmp.write_bytes(bin_data)
        json_tmp.write_bytes(json_bytes)
        errors, summary = validate_outputs(bin_tmp, json_tmp, textures_dir)
        if errors:
            fail("Проверка целостности НЕ пройдена:\n  - " + "\n  - ".join(errors), code=1)
        os.replace(str(bin_tmp), str(bin_path))
        os.replace(str(json_tmp), str(json_path))
    finally:
        for tmp in (bin_tmp, json_tmp):
            try:
                if tmp.exists():
                    tmp.unlink()
            except Exception:  # noqa: BLE001
                pass

    # 7. Итог
    elapsed = time.time() - started
    print("\n" + "=" * 78)
    print("ГОТОВО")
    print("=" * 78)
    print(f"  track.bin:   {bin_path} ({len(bin_data)} байт = {len(bin_data) / 36:.0f} вершин)")
    print(f"  track.json:  {json_path} ({len(json_bytes)} байт)")
    print(f"  групп: {len(meta['groups'])}, треугольников: {total_tris}, "
          f"вершин: {len(bin_data) // 36}, материалов: {len(meta['groups'])}")
    print(f"  маршрут: {len(meta['route'])} точек; замкнутая длина {closed_len:.4f} "
          f"(открытая {open_len:.4f})")
    b = meta["bounds"]
    print(f"  bounds: [[{b[0][0]:g}, {b[0][1]:g}, {b[0][2]:g}], [{b[1][0]:g}, {b[1][1]:g}, {b[1][2]:g}]]")
    print(f"  проверка целостности: OK (формат, группы, вершины, нормали, UV, light, bounds, route, текстуры)")
    if excluded:
        skipped_stage = sum(1 for _o, reason in excluded if reason.startswith("коллекция"))
        print(f"  не экспортировано объектов: {len(excluded)} "
              f"(в т.ч. в ROUTE/STAGE: {skipped_stage}; служебные/камера/свет/маршрут)")
    if WARNINGS:
        print(f"\n  Предупреждения ({len(WARNINGS)}):")
        for message in WARNINGS:
            print(f"    - {message}")
    print(f"\n  время экспорта: {elapsed:.1f} с")
    print("  Проверка: python tools/validate_track.py  (строгая) / --modified (после правок сцены)")


if __name__ == "__main__":
    main()
