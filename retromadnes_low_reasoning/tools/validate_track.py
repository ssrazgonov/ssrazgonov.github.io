#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""validate_track.py — проверка рантайм-экспорта трассы «ПРОМЗОНА» (Retro Madness).

Проверяет assets/models/track.bin + track.json:
  • формат: Float32LE, non-indexed, stride 9 (px,py,pz,nx,ny,nz,u,v,light=1.0);
  • структуру groups: 24 материала track_*, непрерывные offset/count, texture = <material>.jpg;
  • геометрию: конечность, единичные нормали, совпадение нормали с обходом, отсутствие вырожденных;
  • bounds: совпадение с фактическими вершинами и с track_raw.json;
  • route: порядок точек, длина замкнутого контура ~329.31, совпадение с track_raw.json;
  • текстуры: наличие JPEG 128x128 (<=256x256), соответствие manifest.json;
  • в строгом режиме — побитовую/численную сверку с source/blender/track_raw.json:
    материалы, порядок, треугольники, позиции, UV, нормали (угол), bounds, route.

Запуск (обычный Python 3, без Blender и без внешних библиотек):
    python tools/validate_track.py                 # строгая проверка эталонной сцены
    python tools/validate_track.py --modified      # после правок сцены: только структурные проверки
    python tools/validate_track.py --verbose       # + таблица групп
    python tools/validate_track.py --help

Коды возврата: 0 — все проверки пройдены; 1 — есть ошибки; 2 — не найдены файлы/неверные аргументы.
"""

from __future__ import annotations

import argparse
import json
import math
import struct
import sys
from pathlib import Path

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent  # .../retro-madness
DEFAULT_MODELS_DIR = PROJECT_ROOT / "assets" / "models"
DEFAULT_TEXTURES_DIR = PROJECT_ROOT / "assets" / "textures"
DEFAULT_RAW = PROJECT_ROOT / "source" / "blender" / "track_raw.json"
DEFAULT_MANIFEST = PROJECT_ROOT / "assets" / "textures" / "manifest.json"

MATERIAL_PREFIX = "track_"
TRACK_ID = "track"
MAX_TEXTURE_SIZE = 256
EXPECTED_TEXTURE_SIZE = 128

# Эталонные значения исходной сцены (строгий режим)
EXPECTED_MATERIALS = 24
EXPECTED_TRIANGLES = 2228
EXPECTED_ROUTE_POINTS = 83
EXPECTED_ROUTE_CLOSED = 329.3105
EXPECTED_ROUTE_OPEN = 325.3390
ROUTE_LENGTH_TOL = 0.05

# Допуски сверки с raw (Blender хранит Float32; объекты имеют локальные origin'ы)
POS_TOL = 1e-5
UV_TOL = 1e-7
NORMAL_ANGLE_TOL_DEG = 0.05
BOUNDS_RAW_TOL = 1e-5
BOUNDS_ACTUAL_TOL = 1e-5
ROUTE_TOL = 1e-6
NORMAL_UNIT_TOL = 1e-4
LIGHT_TOL = 1e-6
WINDING_DOT_MIN = 0.999


# --------------------------------------------------------------------------------------
# Отчёт
# --------------------------------------------------------------------------------------


class Report:
    def __init__(self):
        self.failures: list[str] = []
        self.warnings: list[str] = []
        self.checks = 0

    def section(self, title: str) -> None:
        print(f"\n{title}")
        print("-" * len(title))

    def ok(self, label: str, detail: str = "") -> None:
        self.checks += 1
        suffix = f" — {detail}" if detail else ""
        print(f"  [ OK ] {label}{suffix}")

    def fail(self, label: str, detail: str = "") -> None:
        self.checks += 1
        suffix = f" — {detail}" if detail else ""
        print(f"  [FAIL] {label}{suffix}")
        self.failures.append(f"{label}{suffix}")

    def warn(self, label: str, detail: str = "") -> None:
        suffix = f" — {detail}" if detail else ""
        print(f"  [WARN] {label}{suffix}")
        self.warnings.append(f"{label}{suffix}")

    def check(self, condition: bool, label: str, detail: str = "") -> bool:
        if condition:
            self.ok(label, detail)
        else:
            self.fail(label, detail)
        return bool(condition)

    def info(self, label: str, detail: str = "") -> None:
        suffix = f" — {detail}" if detail else ""
        print(f"  [info] {label}{suffix}")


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


def f32(value: float) -> float:
    return struct.unpack("<f", struct.pack("<f", float(value)))[0]


def finite(value) -> bool:
    try:
        return math.isfinite(float(value))
    except Exception:  # noqa: BLE001
        return False


def route_lengths(route):
    open_len = sum(math.dist(route[i], route[i + 1]) for i in range(len(route) - 1))
    closed_len = open_len + math.dist(route[-1], route[0])
    return open_len, closed_len


def parse_args():
    parser = argparse.ArgumentParser(
        prog="validate_track.py",
        description="Валидатор экспорта трассы «ПРОМЗОНА» (track.bin + track.json).",
    )
    parser.add_argument("--modified", action="store_true", help="режим после правок сцены (без сверки с raw)")
    parser.add_argument("--models-dir", default=str(DEFAULT_MODELS_DIR), help="папка с track.bin/track.json")
    parser.add_argument("--textures-dir", default=str(DEFAULT_TEXTURES_DIR), help="папка с текстурами")
    parser.add_argument("--raw", default=str(DEFAULT_RAW), help="track_raw.json для строгой сверки")
    parser.add_argument("--manifest", default=str(DEFAULT_MANIFEST), help="assets/textures/manifest.json")
    parser.add_argument("--verbose", action="store_true", help="печатать таблицу групп")
    return parser.parse_args()


def load_json(path: Path, label: str, report: Report):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        report.fail(f"{label}: файл не найден", str(path))
        return None
    except Exception as exc:  # noqa: BLE001
        report.fail(f"{label}: не читается как JSON", f"{path}: {exc}")
        return None


# --------------------------------------------------------------------------------------
# Основная проверка
# --------------------------------------------------------------------------------------


def main() -> int:
    args = parse_args()
    models_dir = Path(args.models_dir).expanduser().resolve()
    textures_dir = Path(args.textures_dir).expanduser().resolve()
    raw_path = Path(args.raw).expanduser().resolve()
    manifest_path = Path(args.manifest).expanduser().resolve()
    strict = not args.modified
    report = Report()

    print("=" * 78)
    print("ВАЛИДАЦИЯ ТРАССЫ «ПРОМЗОНА» — Retro Madness")
    print("=" * 78)
    print(f"  режим:         {'СТРОГИЙ (сверка с track_raw.json + эталонные счётчики)' if strict else '--modified (структурные проверки, без сверки с raw)'}")
    print(f"  модели:        {models_dir}")
    print(f"  текстуры:      {textures_dir}")
    if strict:
        print(f"  raw:           {raw_path}")
        print(f"  manifest:      {manifest_path}")

    bin_path = models_dir / "track.bin"
    json_path = models_dir / "track.json"

    # ==================================================================================
    report.section("1. ФАЙЛЫ И JSON")
    # ==================================================================================
    if not bin_path.is_file():
        report.fail("track.bin найден", str(bin_path))
        return finish(report, strict, {})
    if not json_path.is_file():
        report.fail("track.json найден", str(json_path))
        return finish(report, strict, {})

    binary = bin_path.read_bytes()
    try:
        meta = json.loads(json_path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        report.fail("track.json читается как JSON", str(exc))
        return finish(report, strict, {})

    report.ok("track.bin найден", f"{len(binary)} байт")
    report.ok("track.json найден", f"{len(json_path.read_text(encoding='utf-8'))} символов")

    if not isinstance(meta, dict):
        report.fail("track.json: корень — объект")
        return finish(report, strict, {})

    for key in ("id", "name", "bounds", "route", "groups"):
        report.check(key in meta, f"track.json: поле '{key}' присутствует")
    report.check(meta.get("id") == TRACK_ID, "track.json: id == 'track'", f"id={meta.get('id')!r}")
    report.check(isinstance(meta.get("name"), str) and bool(meta.get("name")), "track.json: name — непустая строка", f"name={meta.get('name')!r}")

    groups = meta.get("groups")
    if not isinstance(groups, list) or not groups:
        report.fail("track.json: groups — непустой список")
        return finish(report, strict, {})
    route = meta.get("route")
    bounds = meta.get("bounds")

    # ==================================================================================
    report.section("2. BIN: ФОРМАТ И СОДЕРЖИМОЕ")
    # ==================================================================================
    fit = report.check(len(binary) % 36 == 0, "размер track.bin кратен 36 байт (stride 9 float)", f"{len(binary)} байт")
    report.check(len(binary) % 108 == 0, "размер track.bin кратен 108 байт (3 вершины на треугольник)")
    verts = len(binary) // 36
    tris = len(binary) // 108
    report.info("вершин / треугольников", f"{verts} / {tris}")

    values = []
    if fit:
        try:
            values = list(struct.unpack(f"<{len(binary) // 4}f", binary))
            report.ok("track.bin читается как Float32LE", f"{len(values)} float")
        except Exception as exc:  # noqa: BLE001
            report.fail("track.bin читается как Float32LE", str(exc))

    bad_finite = 0
    bad_light = 0
    bad_normal = 0
    bad_uv = 0
    degenerate = 0
    bad_winding = 0
    min_xyz = [float("inf")] * 3
    max_xyz = [float("-inf")] * 3
    if values:
        for t in range(0, len(values), 27):
            if t + 27 > len(values):
                break
            tri = values[t : t + 27]
            if not all(math.isfinite(v) for v in tri):
                bad_finite += 1
                continue
            p = [(tri[k * 9], tri[k * 9 + 1], tri[k * 9 + 2]) for k in range(3)]
            n = [(tri[k * 9 + 3], tri[k * 9 + 4], tri[k * 9 + 5]) for k in range(3)]
            uv = [(tri[k * 9 + 6], tri[k * 9 + 7]) for k in range(3)]
            light = [tri[k * 9 + 8] for k in range(3)]
            for q in p:
                for axis in range(3):
                    min_xyz[axis] = min(min_xyz[axis], q[axis])
                    max_xyz[axis] = max(max_xyz[axis], q[axis])
            if any(abs(light_v - 1.0) > LIGHT_TOL for light_v in light):
                bad_light += 1
            for nx, ny, nz in n:
                if abs(math.sqrt(nx * nx + ny * ny + nz * nz) - 1.0) > NORMAL_UNIT_TOL:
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
            if dot < WINDING_DOT_MIN:
                bad_winding += 1

        report.check(bad_finite == 0, "все значения конечные (NaN/Inf отсутствуют)", f"битых треугольников: {bad_finite}")
        report.check(bad_light == 0, "light == 1.0 у всех вершин", f"нарушений: {bad_light}")
        report.check(bad_normal == 0, "нормали единичной длины", f"нарушений: {bad_normal} (допуск {NORMAL_UNIT_TOL:g})")
        report.check(bad_uv == 0, "UV конечные", f"нарушений: {bad_uv}")
        report.check(degenerate == 0, "вырожденных треугольников нет", f"найдено: {degenerate}")
        report.check(bad_winding == 0, "нормаль совпадает с обходом треугольника", f"нарушений: {bad_winding} (dot >= {WINDING_DOT_MIN})")

    # ==================================================================================
    report.section("3. GROUPS: МАТЕРИАЛЫ, OFFSET/COUNT, ТЕКСТУРЫ")
    # ==================================================================================
    expected_offset = 0
    total_group_verts = 0
    seen_names: set[str] = set()
    group_materials: list[str] = []
    group_textures: list[str] = []
    group_ok = True
    for gi, group in enumerate(groups):
        if not isinstance(group, dict):
            report.fail(f"groups[{gi}]: объект", type(group).__name__)
            group_ok = False
            continue
        material = group.get("material")
        texture = group.get("texture")
        offset = group.get("offset")
        count = group.get("count")
        missing_fields = [k for k in ("material", "texture", "offset", "count") if k not in group]
        if missing_fields:
            report.fail(f"groups[{gi}]: обязательные поля", f"нет {missing_fields}")
            group_ok = False
            continue
        if not isinstance(material, str) or not material.startswith(MATERIAL_PREFIX) or material == MATERIAL_PREFIX:
            report.fail(f"groups[{gi}]: material '{material}' — не track_*")
            group_ok = False
            continue
        if material in seen_names:
            report.fail(f"groups[{gi}]: материал '{material}' повторяется")
            group_ok = False
        seen_names.add(material)
        if texture != material + ".jpg":
            report.fail(f"groups[{gi}] ({material}): texture='{texture}', ожидается '{material}.jpg'")
            group_ok = False
        if not isinstance(offset, int) or not isinstance(count, int):
            report.fail(f"groups[{gi}] ({material}): offset/count должны быть целыми", f"{offset!r}/{count!r}")
            group_ok = False
            continue
        if offset != expected_offset:
            report.fail(f"groups[{gi}] ({material}): offset={offset}, ожидается {expected_offset}")
            group_ok = False
        if count <= 0 or count % 3 != 0:
            report.fail(f"groups[{gi}] ({material}): count={count} должен быть > 0 и кратен 3")
            group_ok = False
        expected_offset = offset + count
        total_group_verts += count
        group_materials.append(material)
        group_textures.append(texture)

    report.check(group_ok, "все groups корректны (track_*, texture, непрерывные offset/count, уникальность)")
    report.check(expected_offset == verts, "offset+count последней группы == число вершин в track.bin", f"{expected_offset} / {verts}")
    report.check(total_group_verts == verts, "сумма count == число вершин в track.bin", f"{total_group_verts} / {verts}")

    if strict:
        report.check(len(groups) == EXPECTED_MATERIALS, f"групп/материалов: {EXPECTED_MATERIALS}", f"фактически {len(groups)}")
        report.check(tris == EXPECTED_TRIANGLES, f"треугольников: {EXPECTED_TRIANGLES}", f"фактически {tris}")

    if args.verbose:
        print("\n  Группы:")
        print("    id  материал                 tris  offset   count")
        for gi, group in enumerate(groups):
            if isinstance(group, dict) and isinstance(group.get("count"), int):
                print(
                    f"    {gi:2d}  {str(group.get('material')):24s} {group['count'] // 3:5d} "
                    f"{group.get('offset', -1):7d} {group['count']:7d}"
                )

    # --- bounds ---
    bounds_ok = (
        isinstance(bounds, list)
        and len(bounds) == 2
        and all(isinstance(b, list) and len(b) == 3 and all(finite(v) for v in b) for b in bounds)
    )
    if not bounds_ok:
        report.fail("bounds: формат [[minX,minY,minZ],[maxX,maxY,maxZ]] с конечными числами")
    else:
        report.check(bounds[0][0] <= bounds[1][0] and bounds[0][1] <= bounds[1][1] and bounds[0][2] <= bounds[1][2], "bounds: min <= max")
        if values:
            diff = max(
                abs(bounds[0][a] - min_xyz[a]) for a in range(3)
            )
            diff = max(diff, max(abs(bounds[1][a] - max_xyz[a]) for a in range(3)))
            report.check(diff <= BOUNDS_ACTUAL_TOL, "bounds совпадают с фактическими вершинами", f"макс. отклонение {diff:.2e} (допуск {BOUNDS_ACTUAL_TOL:g})")

    # ==================================================================================
    report.section("4. ТЕКСТУРЫ")
    # ==================================================================================
    manifest = None
    if manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception as exc:  # noqa: BLE001
            report.fail("manifest.json читается как JSON", str(exc))

    missing_tex = []
    bad_dims = []
    not_jpeg = []
    too_big = []
    dims_map = {}
    for material, texture in zip(group_materials, group_textures):
        tex_path = textures_dir / texture
        if not tex_path.is_file():
            missing_tex.append(texture)
            continue
        dims = jpeg_dimensions(tex_path)
        if dims is None:
            not_jpeg.append(texture)
            continue
        dims_map[texture] = dims
        if dims[0] > MAX_TEXTURE_SIZE or dims[1] > MAX_TEXTURE_SIZE:
            too_big.append(f"{texture} {dims[0]}x{dims[1]}")
        if dims != (EXPECTED_TEXTURE_SIZE, EXPECTED_TEXTURE_SIZE):
            bad_dims.append(f"{texture} {dims[0]}x{dims[1]}")

    report.check(not missing_tex, "все текстуры групп существуют", f"нет: {missing_tex}" if missing_tex else f"{len(dims_map)} файлов")
    report.check(not not_jpeg, "все текстуры — корректный JPEG", f"не JPEG: {not_jpeg}" if not_jpeg else "")
    report.check(not too_big, f"все текстуры <= {MAX_TEXTURE_SIZE}x{MAX_TEXTURE_SIZE}", f"превышают: {too_big}" if too_big else "")
    if strict:
        report.check(not bad_dims, f"все текстуры {EXPECTED_TEXTURE_SIZE}x{EXPECTED_TEXTURE_SIZE}", f"отличаются: {bad_dims}" if bad_dims else "")
        report.check(manifest is not None, "manifest.json прочитан")
        if isinstance(manifest, dict):
            track_map = manifest.get("track")
            if isinstance(track_map, dict):
                manifest_textures = [track_map[str(i)] for i in sorted(int(k) for k in track_map)]
                report.check(
                    len(manifest_textures) == EXPECTED_MATERIALS,
                    f"manifest.track: {EXPECTED_MATERIALS} текстур",
                    f"фактически {len(manifest_textures)}",
                )
                report.check(
                    manifest_textures == group_textures,
                    "manifest.track совпадает с groups (состав и порядок)",
                    "" if manifest_textures == group_textures else "порядок/состав отличаются",
                )
                report.check(
                    {t.rsplit(".", 1)[0] for t in manifest_textures} == set(group_materials),
                    "материалы groups соответствуют manifest.track",
                )
            else:
                report.fail("manifest.json: секция 'track' — объект")
    else:
        if bad_dims:
            report.warn("текстуры не 128x128 (допустимо для новых пропсов, <=256)", ", ".join(bad_dims))

    # ==================================================================================
    report.section("5. МАРШРУТ (route)")
    # ==================================================================================
    route_ok = False
    route_stats = {}
    if not isinstance(route, list) or len(route) < 3:
        report.fail("route: список минимум из 3 точек [x, y]")
    else:
        bad_pts = 0
        for i, pt in enumerate(route):
            if not isinstance(pt, list) or len(pt) != 2 or not finite(pt[0]) or not finite(pt[1]):
                bad_pts += 1
                if bad_pts <= 3:
                    report.fail(f"route[{i}]: [x, y] с конечными числами", repr(pt))
        if bad_pts > 3:
            report.fail(f"route: ещё {bad_pts - 3} некорректных точек")
        if bad_pts == 0:
            route_ok = True
            route2 = [(float(p[0]), float(p[1])) for p in route]
            open_len, closed_len = route_lengths(route2)
            route_stats = {"points": len(route), "open": open_len, "closed": closed_len}
            gap = math.dist(route2[-1], route2[0])
            report.ok("route: все точки [x, y] конечные", f"{len(route)} точек")
            report.info("длина маршрута", f"замкнутый контур {closed_len:.4f}; открытая ломаная {open_len:.4f}; зазор старт↔финиш {gap:.4f}")
            if strict:
                report.check(len(route) == EXPECTED_ROUTE_POINTS, f"точек в route: {EXPECTED_ROUTE_POINTS}", f"фактически {len(route)}")
                report.check(
                    abs(closed_len - EXPECTED_ROUTE_CLOSED) <= ROUTE_LENGTH_TOL,
                    f"длина замкнутого контура ~{EXPECTED_ROUTE_CLOSED}",
                    f"фактически {closed_len:.4f} (допуск ±{ROUTE_LENGTH_TOL})",
                )
                report.check(
                    abs(open_len - EXPECTED_ROUTE_OPEN) <= ROUTE_LENGTH_TOL,
                    f"длина открытой ломаной ~{EXPECTED_ROUTE_OPEN}",
                    f"фактически {open_len:.4f}",
                )
            if gap > closed_len * 0.2:
                report.warn("большой разрыв между последней и первой точкой route", f"{gap:.2f} ({gap / closed_len * 100:.0f}% длины); игра замкнёт контур")

    # ==================================================================================
    # Сверка с raw (строгий режим)
    # ==================================================================================
    raw = None
    raw_stats = {}
    if strict:
        report.section("6. СВЕРКА С track_raw.json")
        if not raw_path.is_file():
            report.fail("track_raw.json найден", str(raw_path))
        else:
            try:
                raw = json.loads(raw_path.read_text(encoding="utf-8"))
                report.ok("track_raw.json прочитан", f"{raw_path.name}")
            except Exception as exc:  # noqa: BLE001
                report.fail("track_raw.json читается как JSON", str(exc))
                raw = None

        if raw is not None:
            raw_materials = raw.get("materials") if isinstance(raw, dict) else None
            raw_route = raw.get("route") if isinstance(raw, dict) else None
            raw_bounds = raw.get("bounds") if isinstance(raw, dict) else None
            if not isinstance(raw_materials, list) or not raw_materials:
                report.fail("track_raw.json: materials — непустой список")
                raw_materials = []
            if not isinstance(raw_route, list) or len(raw_route) < 3:
                report.fail("track_raw.json: route — список минимум из 3 точек")
                raw_route = []
            if not isinstance(raw_bounds, list) or len(raw_bounds) != 2:
                report.fail("track_raw.json: bounds — [[min],[max]]")
                raw_bounds = None

            raw_names = [m.get("material") for m in raw_materials if isinstance(m, dict)]
            raw_textures = [m.get("texture") for m in raw_materials if isinstance(m, dict)]
            raw_tris_total = 0
            raw_vertex_total = 0
            raw_tri_by_mat = {}
            for m in raw_materials:
                if isinstance(m, dict) and isinstance(m.get("triangles"), list):
                    raw_tri_by_mat[m.get("material")] = len(m["triangles"]) // 27
                    raw_tris_total += len(m["triangles"]) // 27
                    raw_vertex_total += len(m["triangles"]) // 9
            raw_stats = {"materials": len(raw_names), "tris": raw_tris_total, "verts": raw_vertex_total, "name": raw.get("name")}
            report.info(
                "raw",
                f"материалов {len(raw_names)}, треугольников {raw_tris_total}, вершин {raw_vertex_total}, "
                f"route {len(raw_route)} точек, name={raw.get('name')!r}",
            )

            # --- name / id ---
            report.check(meta.get("name") == raw.get("name"), "name совпадает с raw", f"{meta.get('name')!r} / {raw.get('name')!r}")

            # --- состав и порядок материалов ---
            report.check(group_materials == raw_names, "материалы и их порядок совпадают с raw", "" if group_materials == raw_names else "порядок/состав отличаются")
            report.check(group_textures == raw_textures, "texture совпадают с raw", "" if group_textures == raw_textures else "отличаются")
            report.check(len(groups) == len(raw_materials), "число групп совпадает с raw", f"{len(groups)} / {len(raw_materials)}")

            # --- counts по материалам ---
            count_mismatch = []
            for group in groups:
                if not isinstance(group, dict):
                    continue
                mat = group.get("material")
                expected_verts = (raw_tri_by_mat.get(mat, -1)) * 3
                if group.get("count") != expected_verts:
                    count_mismatch.append(f"{mat}: {group.get('count')} != {expected_verts}")
            report.check(not count_mismatch, "count каждой группы совпадает с raw (вершины)", "; ".join(count_mismatch[:5]))

            # --- вершина-в-вершину: позиции, UV, нормали ---
            if values:
                max_pos = 0.0
                max_uv = 0.0
                max_angle = 0.0
                mismatched_verts = 0
                checked_verts = 0
                raw_by_name = {m.get("material"): m for m in raw_materials if isinstance(m, dict)}
                for group in groups:
                    if not isinstance(group, dict):
                        continue
                    mat = group.get("material")
                    rm = raw_by_name.get(mat)
                    if rm is None or not isinstance(rm.get("triangles"), list):
                        continue
                    raw_t = rm["triangles"]
                    offset = int(group.get("offset", 0))
                    count = int(group.get("count", 0))
                    expected_verts = len(raw_t) // 9
                    if count != expected_verts:
                        continue
                    for v in range(count):
                        ro = v * 9
                        bo = (offset + v) * 9
                        if bo + 9 > len(values):
                            break
                        # позиция
                        for axis in range(3):
                            d = abs(values[bo + axis] - f32(raw_t[ro + axis]))
                            if d > max_pos:
                                max_pos = d
                        # UV
                        for axis in range(2):
                            d = abs(values[bo + 6 + axis] - f32(raw_t[ro + 6 + axis]))
                            if d > max_uv:
                                max_uv = d
                        # нормаль: угол между экспортированной и нормализованной raw
                        rnx, rny, rnz = raw_t[ro + 3], raw_t[ro + 4], raw_t[ro + 5]
                        rlen = math.sqrt(rnx * rnx + rny * rny + rnz * rnz) or 1.0
                        enx, eny, enz = values[bo + 3], values[bo + 4], values[bo + 5]
                        dot = (enx * rnx + eny * rny + enz * rnz) / rlen
                        dot = max(-1.0, min(1.0, dot))
                        angle = math.degrees(math.acos(dot))
                        if angle > max_angle:
                            max_angle = angle
                        checked_verts += 1
                        if abs(values[bo + 8] - 1.0) > LIGHT_TOL:
                            mismatched_verts += 1
                report.info("сверено вершин", f"{checked_verts} из {raw_vertex_total}")
                report.check(checked_verts == raw_vertex_total, "сверены все вершины raw", f"{checked_verts} / {raw_vertex_total}")
                report.check(max_pos <= POS_TOL, "позиции вершин совпадают с raw (Float32)", f"макс. отклонение {max_pos:.2e} (допуск {POS_TOL:g})")
                report.check(max_uv <= UV_TOL, "UV совпадают с raw", f"макс. отклонение {max_uv:.2e} (допуск {UV_TOL:g})")
                report.check(max_angle <= NORMAL_ANGLE_TOL_DEG, "нормали совпадают с raw (плоские нормали граней)", f"макс. угол {max_angle:.4f}° (допуск {NORMAL_ANGLE_TOL_DEG}°)")
                report.check(mismatched_verts == 0, "light совпадает (1.0) на всех сверенных вершинах")
                report.check(checked_verts == raw_vertex_total and raw_tris_total == tris, "порядок треугольников/вершин сохранён", f"raw {raw_tris_total} tris / bin {tris} tris")

            # --- bounds ---
            if raw_bounds is not None and bounds_ok:
                bdiff = 0.0
                for a in range(3):
                    bdiff = max(bdiff, abs(bounds[0][a] - raw_bounds[0][a]), abs(bounds[1][a] - raw_bounds[1][a]))
                report.check(bdiff <= BOUNDS_RAW_TOL, "bounds совпадают с raw", f"макс. отклонение {bdiff:.2e} (допуск {BOUNDS_RAW_TOL:g})")

            # --- route ---
            if raw_route:
                if not route_ok:
                    report.fail("route: невозможно сверить с raw (route некорректен)")
                else:
                    if len(route) != len(raw_route):
                        report.fail("route: число точек совпадает с raw", f"{len(route)} / {len(raw_route)}")
                    else:
                        max_dr = 0.0
                        for a, b in zip(route, raw_route):
                            max_dr = max(max_dr, abs(a[0] - b[0]), abs(a[1] - b[1]))
                        report.check(max_dr <= ROUTE_TOL, "route: точки и порядок совпадают с raw", f"макс. отклонение {max_dr:.2e} (допуск {ROUTE_TOL:g})")
                        report.check(abs(route[0][0] - raw_route[0][0]) <= ROUTE_TOL and abs(route[0][1] - raw_route[0][1]) <= ROUTE_TOL, "route: первая точка — старт из raw")

    # ==================================================================================
    # Итог
    # ==================================================================================
    summary = {
        "mode": "strict" if strict else "modified",
        "tris": tris,
        "verts": verts,
        "groups": len(groups),
        "textures": len(dims_map),
        "route": route_stats,
        "bounds": bounds if bounds_ok else None,
        "raw": raw_stats if strict else None,
    }
    return finish(report, strict, summary)


def finish(report: Report, strict: bool, summary: dict) -> int:
    print("\n" + "=" * 78)
    passed = report.checks - len(report.failures)
    if report.failures:
        print(f"РЕЗУЛЬТАТ: FAIL — {len(report.failures)} из {report.checks} проверок не пройдено")
        for item in report.failures:
            print(f"  - {item}")
        if report.warnings:
            print(f"Предупреждения ({len(report.warnings)}):")
            for item in report.warnings:
                print(f"  - {item}")
        code = 1
    else:
        print(f"РЕЗУЛЬТАТ: OK — все {report.checks} проверок пройдены ({'строгий режим' if strict else 'режим --modified'})")
        if summary.get("tris") is not None:
            print(
                f"  треугольников: {summary.get('tris')}; групп: {summary.get('groups')}; "
                f"текстур: {summary.get('textures')}; route: {summary.get('route', {}).get('points', '—')} точек"
            )
        if report.warnings:
            print(f"Предупреждения ({len(report.warnings)}):")
            for item in report.warnings:
                print(f"  - {item}")
        code = 0
    print("=" * 78)
    return code


if __name__ == "__main__":
    sys.exit(main())
