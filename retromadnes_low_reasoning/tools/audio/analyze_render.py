#!/usr/bin/env python
# Retro Madness — независимый анализ WAV-рендеров: пики/RMS/клиппинг + спектрограмма.
#
#   python tools/audio/analyze_render.py --wav tests/audio/artifacts/race_segment.wav \
#          --png tests/audio/artifacts/spectrogram_race.png --json tests/audio/artifacts/race_analysis.json \
#          --title "RedSector — 96–108 с (полный микс)"
#
# Зависимости: numpy и Pillow (уже есть в окружении проекта). Внешних библиотек нет.
# Это независимая проверка: WAV читается с диска, а не из JS-буфера.

import argparse
import json
import math
import sys
import wave

import numpy as np
from PIL import Image, ImageDraw

FMIN = 30.0
FMAX = 16000.0


def read_wav(path):
    with wave.open(path, 'rb') as w:
        ch = w.getnchannels()
        sw = w.getsampwidth()
        sr = w.getframerate()
        n = w.getnframes()
        raw = w.readframes(n)
    if sw != 2:
        raise SystemExit(f'Ожидался 16-bit PCM WAV, получено {sw * 8} бит')
    pcm = np.frombuffer(raw, dtype='<i2').astype(np.float32) / 32768.0
    if ch > 1:
        pcm = pcm.reshape(-1, ch)
    else:
        pcm = pcm.reshape(-1, 1)
    return pcm, sr, ch


def measure(pcm, sr):
    left = pcm[:, 0]
    right = pcm[:, 1] if pcm.shape[1] > 1 else left
    peak = float(max(np.max(np.abs(left)), np.max(np.abs(right))))
    rms = float(math.sqrt((np.mean(left.astype(np.float64) ** 2) + np.mean(right.astype(np.float64) ** 2)) / 2))
    clipped = int(np.sum(np.abs(pcm) >= 0.999))
    dc = float(np.mean((left.astype(np.float64) + right.astype(np.float64)) / 2))
    db = lambda x: round(20 * math.log10(x), 2) if x > 0 else -999.0
    return {
        'sampleRate': sr,
        'channels': int(pcm.shape[1]),
        'frames': int(pcm.shape[0]),
        'durationSec': round(pcm.shape[0] / sr, 4),
        'peak': round(peak, 6),
        'peakDb': db(peak),
        'rms': round(rms, 6),
        'rmsDb': db(rms),
        'crestDb': round(db(peak) - db(rms), 2),
        'clippedSamples': clipped,
        'dcOffset': round(dc, 6),
        'peakSampleDb': round(20 * math.log10(max(peak, 1e-9)), 3),
    }


def band_energy(mono, sr):
    """Энергия по полосам (средний спектр мощности, окно Ханна)."""
    n = 4096
    hop = 2048
    if len(mono) < n:
        mono = np.pad(mono, (0, n - len(mono)))
    win = np.hanning(n).astype(np.float32)
    acc = np.zeros(n // 2 + 1, dtype=np.float64)
    frames = 0
    for start in range(0, len(mono) - n + 1, hop):
        seg = mono[start:start + n] * win
        spec = np.fft.rfft(seg)
        acc += (spec.real ** 2 + spec.imag ** 2)
        frames += 1
    acc /= max(1, frames)
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    bands = [
        ('sub', 20, 80), ('bass', 80, 250), ('lowmid', 250, 700),
        ('mid', 700, 2000), ('highmid', 2000, 6000), ('high', 6000, 16000),
    ]
    total = 0.0
    for _, lo, hi in bands:
        total += float(np.sum(acc[(freqs >= lo) & (freqs < hi)]))
    out = {}
    centroid = 0.0
    tot2 = 0.0
    for key, lo, hi in bands:
        e = float(np.sum(acc[(freqs >= lo) & (freqs < hi)]))
        out[key] = round(100.0 * e / max(total, 1e-20), 2)
        centroid += e * ((lo + hi) / 2)
        tot2 += e
    return {
        'bandsPct': out,
        'centroidHzApprox': round(centroid / max(tot2, 1e-20), 1),
    }


def spectrogram(pcm, sr, width=1400, height=440, fmin=FMIN, fmax=FMAX):
    mono = ((pcm[:, 0] + (pcm[:, 1] if pcm.shape[1] > 1 else pcm[:, 0])) * 0.5).astype(np.float32)
    n = 2048
    hop = max(128, int(len(mono) / (width * 1.4)))
    if len(mono) < n:
        mono = np.pad(mono, (0, n - len(mono)))
    win = np.hanning(n).astype(np.float32)
    frames = []
    for start in range(0, len(mono) - n + 1, hop):
        seg = mono[start:start + n] * win
        spec = np.fft.rfft(seg)
        frames.append(np.abs(spec))
    if not frames:
        frames = [np.zeros(n // 2 + 1)]
    S = np.array(frames).T  # [bin, frame]
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    # лог-частотная сетка по вертикали (сверху — высокие)
    edges = np.geomspace(fmin, fmax, height + 1)
    rows = np.zeros((height, S.shape[1]), dtype=np.float32)
    for y in range(height):
        hi = edges[height - y]
        lo = edges[height - y - 1]
        idx = np.where((freqs >= lo) & (freqs < hi))[0]
        if len(idx) == 0:
            idx = np.array([int(np.argmin(np.abs(freqs - (lo + hi) / 2)))])
        rows[y] = np.max(S[idx, :], axis=0)
    # сглаживание по времени до width
    cols = np.zeros((height, width), dtype=np.float32)
    for x in range(width):
        a = int(x * S.shape[1] / width)
        b = max(a + 1, int((x + 1) * S.shape[1] / width))
        cols[:, x] = np.mean(rows[:, a:b], axis=1)
    mag = 20 * np.log10(np.maximum(cols, 1e-9))
    top = float(np.percentile(mag, 99.7))
    low = top - 72.0
    norm = np.clip((mag - low) / max(top - low, 1e-6), 0, 1)

    # Палитра inferno-подобная
    stops = np.array([
        [0.00, 0.00, 0.02], [0.08, 0.02, 0.18], [0.25, 0.03, 0.38],
        [0.48, 0.08, 0.42], [0.68, 0.20, 0.36], [0.84, 0.38, 0.22],
        [0.95, 0.66, 0.10], [1.00, 0.96, 0.55],
    ])
    pos = norm * (len(stops) - 1)
    idx0 = np.floor(pos).astype(int)
    idx1 = np.minimum(idx0 + 1, len(stops) - 1)
    frac = (pos - idx0)[..., None]
    rgb = stops[idx0] * (1 - frac) + stops[idx1] * frac
    img_arr = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)

    margin_l, margin_r, margin_t, margin_b = 58, 14, 42, 34
    W = width + margin_l + margin_r
    H = height + margin_t + margin_b
    img = Image.new('RGB', (W, H), (12, 8, 14))
    img.paste(Image.fromarray(img_arr, 'RGB'), (margin_l, margin_t))
    draw = ImageDraw.Draw(img)
    draw.text((margin_l, 12), 'Retro Madness — spectrogram (log freq, dB)', fill=(255, 220, 160))
    for f in [50, 100, 250, 500, 1000, 2000, 4000, 8000, 16000]:
        if f < fmin or f > fmax:
            continue
        y = margin_t + int(height * (1 - math.log(f / fmin) / math.log(fmax / fmin)))
        draw.line([(margin_l - 5, y), (margin_l, y)], fill=(255, 200, 120))
        label = f'{f // 1000}к' if f >= 1000 else f'{f}'
        draw.text((6, y - 5), label, fill=(200, 170, 130))
    draw.text((6, margin_t - 14), 'Гц', fill=(200, 170, 130))
    dur = pcm.shape[0] / sr
    ticks = 8
    for i in range(ticks + 1):
        t = dur * i / ticks
        x = margin_l + int(width * i / ticks)
        draw.line([(x, margin_t + height), (x, margin_t + height + 5)], fill=(255, 200, 120))
        draw.text((x - 8, margin_t + height + 10), f'{t:.1f}с', fill=(200, 170, 130))
    return img


def main():
    ap = argparse.ArgumentParser(description='Анализ WAV-рендера Retro Madness')
    ap.add_argument('--wav', required=True)
    ap.add_argument('--png', default=None)
    ap.add_argument('--json', dest='json_out', default=None)
    ap.add_argument('--title', default='')
    ap.add_argument('--width', type=int, default=1400)
    ap.add_argument('--height', type=int, default=440)
    args = ap.parse_args()

    pcm, sr, ch = read_wav(args.wav)
    stats = measure(pcm, sr)
    mono = ((pcm[:, 0] + (pcm[:, 1] if ch > 1 else pcm[:, 0])) * 0.5).astype(np.float32)
    stats['bandsPct'] = band_energy(mono, sr)['bandsPct']
    stats['spectralCentroidHzApprox'] = band_energy(mono, sr)['centroidHzApprox']
    stats['file'] = args.wav
    stats['title'] = args.title
    stats['clipping'] = stats['clippedSamples'] > 0
    stats['headroomDb'] = round(-stats['peakDb'], 2)

    if args.png:
        img = spectrogram(pcm, sr, width=args.width, height=args.height)
        if args.title:
            d = ImageDraw.Draw(img)
            d.text((img.width - 360, 12), args.title[:52], fill=(255, 240, 210))
        img.save(args.png)
    if args.json_out:
        with open(args.json_out, 'w', encoding='utf-8') as f:
            json.dump(stats, f, ensure_ascii=False, indent=2)
    print(json.dumps(stats, ensure_ascii=False, indent=2))
    if stats['clippedSamples'] > 0:
        sys.exit(2)


if __name__ == '__main__':
    main()
