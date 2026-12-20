#!/usr/bin/env python3
"""Проверка ограничений PS1 и целостности ассетов Retro Madness.

Запуск из любой папки:
    python tools/check_ps1_limits.py

Проверяет:
  * все игровые текстуры и UI-арт — не больше 256×256;
  * все текстуры, на которые ссылаются модели, существуют;
  * бюджет треугольников и формат .bin (stride 9 float, non-indexed);
  * трассу: 2228 треугольников, 24 материала, route ~329.31;
  * отсутствие внешних CDN/ссылок в рантайм-коде;
  * наличие MIDI, Blender-исходника и ключевых файлов.
"""
from __future__ import annotations

import json
import re
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

try:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

try:
    from PIL import Image
except Exception as exc:  # pragma: no cover
    print("Pillow не установлен:", exc)
    sys.exit(2)

MAX_TEXTURE = 256
EXPECTED_TRACK_TRIS = 2228
EXPECTED_TRACK_MATERIALS = 24
EXPECTED_ROUTE_LENGTH = 329.31
MIN_ROUTE_LENGTH = 329.0
MAX_ROUTE_LENGTH = 329.6
BUDGETS = {
    "garage": 1400,
    "track": 2600,
    "car": 900,
}

errors: list[str] = []
warnings: list[str] = []


def check(condition: bool, message: str, warn: bool = False) -> bool:
    if condition:
        print(f"  OK   {message}")
        return True
    target = warnings if warn else errors
    target.append(message)
    print(f"  {'WARN' if warn else 'FAIL'} {message}")
    return False


def check_images() -> None:
    print("\n[1] Текстуры и UI-арт (лимит PS1: 256×256)")
    dirs = [ROOT / "assets" / "textures", ROOT / "assets" / "ui"]
    images: list[Path] = []
    for d in dirs:
        images.extend(sorted(p for p in d.glob("*") if p.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp")))
    check(len(images) > 0, f"найдено изображений: {len(images)}")
    by_dir = {}
    biggest = []
    bad = []
    for p in images:
        with Image.open(p) as im:
            w, h = im.size
        by_dir.setdefault(p.parent.name, []).append((w, h))
        biggest.append((max(w, h), p.name, w, h))
        if max(w, h) > MAX_TEXTURE:
            bad.append((p.name, w, h))
    check(not bad, "все изображения ≤ 256×256" + (f" (нарушения: {bad})" if bad else ""))
    for d, dims in by_dir.items():
        uniq = sorted(set(dims))
        print(f"       {d}: {len(dims)} файлов, размеры {uniq}")
    biggest.sort(reverse=True)
    print("       самые большие:", ", ".join(f"{n} {w}×{h}" for _, n, w, h in biggest[:6]))


def check_models() -> dict:
    print("\n[2] Модели: формат, треугольники, текстуры")
    index = json.loads((ROOT / "assets" / "models" / "index.json").read_text(encoding="utf-8"))
    texture_files = {p.name for p in (ROOT / "assets" / "textures").glob("*") if p.suffix.lower() in (".jpg", ".jpeg", ".png")}
    result = {}
    for model_id, entry in index.items():
        meta_path = ROOT / "assets" / "models" / entry["json"]
        bin_path = ROOT / "assets" / "models" / entry["bin"]
        check(meta_path.exists() and bin_path.exists(), f"{model_id}: файлы json/bin на месте")
        if not meta_path.exists() or not bin_path.exists():
            continue
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        groups = meta.get("groups", [])
        expected_vertices = sum(g["count"] for g in groups)
        bin_size = bin_path.stat().st_size
        stride_bytes = 9 * 4
        check(bin_size == expected_vertices * stride_bytes, f"{model_id}: размер bin = {expected_vertices} вершин × 36 байт")
        check(bin_size % stride_bytes == 0, f"{model_id}: stride 9 float корректен")
        tris = expected_vertices // 3
        check(all(g["count"] % 3 == 0 and g["offset"] % 3 == 0 for g in groups), f"{model_id}: группы кратны треугольникам")
        missing = [g["texture"] for g in groups if g["texture"] not in texture_files]
        check(not missing, f"{model_id}: все текстуры найдены" + (f" (нет: {missing})" if missing else ""))
        if model_id == "track":
            check(tris == EXPECTED_TRACK_TRIS, f"track: {tris} треугольников (ожидается {EXPECTED_TRACK_TRIS})")
            check(len(groups) == EXPECTED_TRACK_MATERIALS, f"track: {len(groups)} материалов (ожидается {EXPECTED_TRACK_MATERIALS})")
            route = meta.get("route", [])
            check(len(route) >= 3, f"track: route содержит {len(route)} точек")
            length = 0.0
            for i, a in enumerate(route):
                b = route[(i + 1) % len(route)]
                length += ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5
            check(
                MIN_ROUTE_LENGTH <= length <= MAX_ROUTE_LENGTH,
                f"track: длина маршрута {length:.4f} (≈{EXPECTED_ROUTE_LENGTH})",
            )
            result["route_length"] = length
        elif model_id == "garage":
            check(tris <= BUDGETS["garage"], f"garage: {tris} tris ≤ бюджета {BUDGETS['garage']}")
        else:
            check(tris <= BUDGETS["car"], f"{model_id}: {tris} tris ≤ бюджета {BUDGETS['car']}")
        result[model_id] = {"tris": tris, "groups": len(groups), "bin": bin_size}
    return result


def check_network() -> None:
    print("\n[3] Автономность: нет внешних CDN и сетевых ассетов")
    patterns = re.compile(r"https?://|//cdn\.|fonts\.googleapis|unpkg|jsdelivr", re.I)
    checked = 0
    hits = []
    for rel in ["index.html", "styles.css", "ui-preview.html", "audio-test.html"]:
        p = ROOT / rel
        if not p.exists():
            continue
        checked += 1
        text = p.read_text(encoding="utf-8", errors="replace")
        for m in patterns.finditer(text):
            hits.append((rel, text[max(0, m.start() - 30): m.end() + 30].replace("\n", " ")))
    for p in sorted((ROOT / "src").rglob("*.js")):
        checked += 1
        text = p.read_text(encoding="utf-8", errors="replace")
        for m in patterns.finditer(text):
            hits.append((str(p.relative_to(ROOT)), text[max(0, m.start() - 30): m.end() + 30].replace("\n", " ")))
    check(not hits, f"внешних ссылок в рантайм-коде не найдено (проверено файлов: {checked})" + (f": {hits[:5]}" if hits else ""))


def check_files() -> None:
    print("\n[4] Ключевые файлы, музыка, Blender")
    required = [
        "assets/music/Poet.mid",
        "assets/music/RedSector.mid",
        "source/blender/track_source.blend",
        "source/blender/export_track.py",
        "source/blender/import_track.py",
        "source/blender/README.md",
        "assets/models/track.bin",
        "assets/models/track.json",
        "assets/fonts/RussoOne-cyrillic-400.woff2",
        "assets/fonts/Oswald-cyrillic-400.woff2",
    ]
    for rel in required:
        p = ROOT / rel
        check(p.exists() and p.stat().st_size > 0, f"{rel} ({p.stat().st_size if p.exists() else 0} байт)")
    for rel in ["assets/music/Poet.mid", "assets/music/RedSector.mid"]:
        p = ROOT / rel
        if not p.exists():
            continue
        data = p.read_bytes()
        check(data[:4] == b"MThd", f"{rel}: заголовок Standard MIDI File")
        fmt, ntrk, div = struct.unpack(">HHH", data[8:14])
        check(fmt in (0, 1) and div > 0, f"{rel}: format={fmt}, треков={ntrk}, PPQ={div}, {len(data)} байт")
    blend = ROOT / "source/blender/track_source.blend"
    if blend.exists():
        head = blend.read_bytes()[:12]
        is_blend = head.startswith(b"BLENDER") or head.startswith(b"\x28\xb5\x2f\xfd")
        check(is_blend and blend.stat().st_size > 500_000,
              f"track_source.blend: файл Blender ({blend.stat().st_size // 1024} КБ)")
    check((ROOT / "README.md").exists(), "README.md на месте", warn=True)


def main() -> int:
    print("Retro Madness — проверка ограничений PS1 и целостности")
    print("Проект:", ROOT)
    check_images()
    models = check_models()
    check_network()
    check_files()
    print("\n[5] Итог")
    if models:
        model_stats = {k: v for k, v in models.items() if isinstance(v, dict)}
        total_tris = sum(v["tris"] for v in model_stats.values())
        print(f"  Моделей: {len(model_stats)}, суммарно {total_tris} треугольников")
    if warnings:
        print(f"  Предупреждений: {len(warnings)}")
    if errors:
        print(f"  ОШИБОК: {len(errors)}")
        for e in errors:
            print("   -", e)
        return 1
    print("  ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ ✓")
    return 0


if __name__ == "__main__":
    sys.exit(main())
