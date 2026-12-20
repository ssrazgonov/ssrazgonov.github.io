#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""render_track.py — превью-рендеры трассы «ПРОМЗОНА» из track_source.blend.

Пишет:
    screenshots/track_overview.png     — орфокамера CAM_OVERVIEW, вид сверху (1600x1600)
    screenshots/track_perspective.png  — CAM_PERSPECTIVE, 3/4 с высоты, как в игре (1600x1200)

Запуск (Blender 4.5.18, headless), из корня рабочей папки:
    _tools\\blender-4.5.18-windows-x64\\blender.exe -b retro-madness\\source\\blender\\track_source.blend ^
        --python retro-madness\\source\\blender\\render_track.py

Опции (после `--`):
    --blend PATH          открыть .blend перед рендером (если не передан в командной строке)
    --only VIEW           both | overview | perspective (по умолчанию both)
    --samples N           переопределить число сэмплов Cycles
    --out-dir DIR         куда писать PNG (по умолчанию retro-madness/screenshots)
    --show-route          показать линию маршрута в обоих видах
    --hide-route          скрыть линию маршрута в обоих видах
    --no-denoise          отключить денойз
    --help

Камеры несут custom properties:
    preview_resolution = "1600x1600" / "1600x1200"
    preview_show_route = True/False (overview — с маршрутом, perspective — без)
Сцена в .blend не изменяется (скрипт ничего не сохраняет).
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

try:
    import bpy
except ImportError:  # pragma: no cover
    sys.stderr.write("Этот скрипт запускается внутри Blender:\n  blender.exe -b track_source.blend --python render_track.py\n")
    raise SystemExit(2)

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parents[1]
DEFAULT_OUT_DIR = PROJECT_ROOT / "screenshots"

VIEWS = {
    "overview": {"camera": "CAM_OVERVIEW", "filename": "track_overview.png"},
    "perspective": {"camera": "CAM_PERSPECTIVE", "filename": "track_perspective.png"},
}


def fail(message: str, code: int = 2) -> "None":
    print(f"\nОШИБКА: {message}", file=sys.stderr)
    if bpy.app.background:
        raise SystemExit(code)
    raise RuntimeError(message)


def parse_args():
    argv = sys.argv
    argv = argv[argv.index("--") + 1 :] if "--" in argv else []
    parser = argparse.ArgumentParser(
        prog="render_track.py",
        description="Превью-рендеры трассы «ПРОМЗОНА» (запускать внутри Blender).",
    )
    parser.add_argument("--blend", default=None, help="открыть .blend (если не передан в командной строке)")
    parser.add_argument("--only", choices=["both", "overview", "perspective"], default="both")
    parser.add_argument("--samples", type=int, default=None, help="число сэмплов Cycles")
    parser.add_argument("--out-dir", default=str(DEFAULT_OUT_DIR), help="папка для PNG")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--show-route", action="store_true", help="показать линию маршрута")
    group.add_argument("--hide-route", action="store_true", help="скрыть линию маршрута")
    parser.add_argument("--no-denoise", action="store_true", help="отключить denoise")
    return parser.parse_args(argv)


def _resolve(path_str: str) -> Path:
    return Path(path_str).expanduser().resolve()


def parse_resolution(value, fallback):
    try:
        if isinstance(value, str) and "x" in value.lower():
            w, h = value.lower().split("x", 1)
            w, h = int(w), int(h)
            if w > 0 and h > 0:
                return w, h
    except Exception:  # noqa: BLE001
        pass
    return fallback


def render_view(scene, view_key: str, out_dir: Path, args, route_obj):
    spec = VIEWS[view_key]
    cam_obj = bpy.data.objects.get(spec["camera"])
    if cam_obj is None or cam_obj.type != "CAMERA":
        fail(f"В сцене нет камеры {spec['camera']}. Откройте track_source.blend (или пересоберите его import_track.py).")
    cam_data = cam_obj.data
    fallback = (1600, 1600) if view_key == "overview" else (1600, 1200)
    width, height = parse_resolution(cam_obj.get("preview_resolution"), fallback)
    default_show_route = bool(cam_obj.get("preview_show_route", view_key == "overview"))
    if args.show_route:
        show_route = True
    elif args.hide_route:
        show_route = False
    else:
        show_route = default_show_route

    scene.camera = cam_obj
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    if args.samples is not None:
        scene.cycles.samples = max(1, int(args.samples))
    if args.no_denoise:
        scene.cycles.use_denoising = False
    if route_obj is not None:
        route_obj.hide_render = not show_route

    out_path = out_dir / spec["filename"]
    scene.render.filepath = str(out_path)
    scene.render.use_file_extension = False  # имя уже с .png
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"

    print(f"\n[{view_key}] камера {cam_obj.name} ({cam_data.type}, "
          f"{'ortho ' + format(cam_data.ortho_scale, 'g') if cam_data.type == 'ORTHO' else 'lens ' + format(cam_data.lens, 'g') + ' мм'}), "
          f"{width}x{height}, samples={scene.cycles.samples}, denoise={'on' if scene.cycles.use_denoising else 'off'}, "
          f"route={'show' if show_route else 'hide'}")
    started = time.time()
    bpy.ops.render.render(write_still=True)
    elapsed = time.time() - started
    if not out_path.is_file():
        fail(f"Рендер завершился, но файл не создан: {out_path}")
    size_kb = out_path.stat().st_size / 1024.0
    print(f"[{view_key}] готово: {out_path} ({size_kb:.0f} КБ, {elapsed:.1f} с)")
    return out_path


def main():
    args = parse_args()
    out_dir = _resolve(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    if args.blend:
        blend_path = _resolve(args.blend)
        if not blend_path.is_file():
            fail(f"Не найден .blend: {blend_path}")
        bpy.ops.wm.open_mainfile(filepath=str(blend_path))

    scene = bpy.context.scene
    if scene is None:
        fail("Нет активной сцены")
    if bpy.data.objects.get("CAM_OVERVIEW") is None and bpy.data.objects.get("CAM_PERSPECTIVE") is None:
        fail(
            "В текущем файле нет превью-камер. Откройте track_source.blend или передайте --blend "
            "retro-madness/source/blender/track_source.blend"
        )

    route_obj = bpy.data.objects.get("ROUTE_RACE_LINE")
    route_was_hidden = route_obj.hide_render if route_obj is not None else None
    original_camera = scene.camera

    print("=" * 74)
    print("ПРЕВЬЮ-РЕНДЕР ТРАССЫ «ПРОМЗОНА»")
    print("=" * 74)
    print(f"  .blend:  {bpy.data.filepath or '(не сохранён)'}")
    print(f"  сцена:   {scene.name}; движок: {scene.render.engine}; "
          f"view transform: {scene.view_settings.view_transform}")
    print(f"  out dir: {out_dir}")

    keys = ["overview", "perspective"] if args.only == "both" else [args.only]
    rendered = []
    try:
        for key in keys:
            rendered.append(render_view(scene, key, out_dir, args, route_obj))
    finally:
        # Ничего не сохраняем, но возвращаем сцену в исходное состояние на случай запуска из GUI.
        if route_obj is not None and route_was_hidden is not None:
            route_obj.hide_render = route_was_hidden
        if original_camera is not None:
            scene.camera = original_camera

    print("\n" + "=" * 74)
    print("ГОТОВО")
    print("=" * 74)
    for path in rendered:
        print(f"  {path}")
    print("  (сцена в .blend не изменялась)")


if __name__ == "__main__":
    main()
