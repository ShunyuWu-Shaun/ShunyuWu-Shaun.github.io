#!/usr/bin/env python3
"""Compute the field shown in part B of the research figure.

Decaying two-dimensional turbulence, the Navier-Stokes equation for the vorticity w on a
periodic square:  w_t + u . grad w = nu lap w,  u = (psi_y, -psi_x),  lap psi = -w.
Small eddies merge into a few large vortices. The figure shows the first state, the
streamlines at three times in between, and the last state. dynamics.js plays the states from
first to last. Each state is scaled to the same contrast.

Writes scripts/research_field.json, which build_research_figure.py reads. Needs numpy,
Pillow and contourpy. Run it only to change the field:
    python3 scripts/build_research_field.py && python3 scripts/build_research_figure.py
"""

import base64
import io
import json
from pathlib import Path

import numpy as np
from contourpy import contour_generator
from PIL import Image

N, SHOWN, FRAMES = 64, 32, 24                 # computed grid, drawn grid, number of states
NU, DT, STEPS, SEED = 6e-4, 2e-3, 1380, 5
RAMPS = {"first": ("#f7f1fc", "#b793da", "#553388"), "states": ("#eaf6f8", "#5fb0c1", "#17505f")}

k = np.fft.fftfreq(N, 1 / N) * 2 * np.pi
KX, KY = np.meshgrid(k, k, indexing="ij")
K2 = KX ** 2 + KY ** 2
INV = np.where(K2 > 0, 1 / np.where(K2 > 0, K2, 1), 0)
KEEP = (abs(KX) < N * np.pi * 2 / 3) & (abs(KY) < N * np.pi * 2 / 3)


def advection(wh):
    psi = wh * INV
    u, v = np.fft.ifft2(1j * KY * psi).real, np.fft.ifft2(-1j * KX * psi).real
    wx, wy = np.fft.ifft2(1j * KX * wh).real, np.fft.ifft2(1j * KY * wh).real
    return -np.fft.fft2(u * wx + v * wy) * KEEP


def simulate():
    rng = np.random.default_rng(SEED)
    r = np.sqrt(K2) / (2 * np.pi)
    wh = np.fft.fft2(rng.standard_normal((N, N))) * np.exp(-((r - 3.6) / 0.8) ** 2)
    w = np.fft.ifft2(wh).real
    wh *= 9 / w.std()
    decay, states = np.exp(-NU * K2 * DT), []
    for step in range(STEPS + 1):
        if step % (STEPS // (FRAMES - 1)) == 0:
            states.append(np.fft.ifft2(wh).real)
        a = advection(wh)
        b = advection((wh + DT * a) * decay)
        wh = wh * decay + DT / 2 * (a * decay + b)
    return [s / (2.1 * s.std()) for s in states[:FRAMES]]


def png(states, ramp):
    """States below each other, each with a border of one pixel from the periodic neighbour."""
    stops = np.array([[int(c[i:i + 2], 16) for i in (1, 3, 5)] for c in ramp], float)
    rows = []
    for s in states:
        t = np.clip(s[::N // SHOWN, ::N // SHOWN] / 2 + 0.5, 0, 1).T          # x to the right, y down
        t = np.pad(t, 1, mode="wrap")
        rows.append(np.stack([np.interp(t, (0, 0.5, 1), stops[:, c]) for c in range(3)], -1))
    image = Image.fromarray(np.concatenate(rows).round().astype("uint8")).quantize(40, dither=Image.Dither.NONE)
    data = io.BytesIO()
    image.save(data, "PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(data.getvalue()).decode()


def streamlines(state):
    """Lines along which the fluid moves, the contour lines of the stream function."""
    psi = np.fft.ifft2(np.fft.fft2(state) * INV).real
    lines = contour_generator(z=np.pad(psi / psi.std(), ((0, 1), (0, 1)), mode="wrap").T)
    return [[[round(float(x) / N, 3), round(float(y) / N, 3)] for x, y in line[::3].tolist() + [line[-1].tolist()]]
            for level in (-1.5, -0.6, 0.6, 1.5) for line in lines.lines(level) if len(line) > 24]


states = simulate()
middle = [states[round((FRAMES - 1) * t)] for t in (0.28, 0.5, 0.72)]
out = {"shown": SHOWN, "frames": FRAMES, "first": png(states[:1], RAMPS["first"]),
       "states": png(states, RAMPS["states"]), "lines": [streamlines(s) for s in middle]}
path = Path(__file__).with_name("research_field.json")
path.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
print(f"wrote {path.name} ({path.stat().st_size / 1024:.1f} KiB), images {len(out['states']) // 1024} KiB")
