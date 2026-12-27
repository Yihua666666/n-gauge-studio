#!/usr/bin/env python3
"""Extract public track geometry for KATO Unitrack and TOMIX Fine Track.

Geometry sources:
  * KATO: simple-track's JSON conversion of XTrackCAD's "N-Kato Track and Structures.xtp"
    (https://github.com/mikehellyer/simple-track, GPL-2.0-or-later; original XTrackCAD
    parameter library by Dwyane Ward, Dave Bullis and contributors, GPL-2.0-or-later).
  * TOMIX: XTrackCAD "N-Tomix Track.xtp" (same attribution), parsed here.

All coordinates are converted to the app's y-down millimetre frame:
  ports = [x, y, headingDeg], segments = ['S', x1, y1, x2, y2] or
  ['A', cx, cy, radius, startDeg, sweepDeg].  Headings are clockwise from +x.

Output: _research/raw_geometry.json
"""
from __future__ import annotations

import json
import math
import re
import shlex
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SIMPLE_KATO = ROOT / "_research" / "simple-track" / "src" / "simple_track" / "core" / "libraries" / "kato-n-unitrack.json"
XT_P = ROOT / "_research" / "rail" / "N-Tomix Track.xtp"
OUT = ROOT / "_research" / "raw_geometry.json"
INCH = 25.4


def norm360(a: float) -> float:
    a = a % 360.0
    return a + 360.0 if a < 0 else a


def round3(v: float) -> float:
    return round(v + 0.0, 3)


def dedupe_segments(segments: list[list]) -> list[list]:
    out = []
    seen = set()
    for s in segments:
        if s[0] == "S":
            a = (round3(s[1]), round3(s[2]))
            b = (round3(s[3]), round3(s[4]))
            if a == b:
                continue
            key = ("S",) + tuple(sorted([a, b]))
        elif s[0] == "A":
            key = ("A", round3(s[1]), round3(s[2]), round3(s[3]), round3(s[4]), round3(s[5]))
        else:
            continue
        if key in seen:
            continue
        seen.add(key)
        out.append(s)
    return out


def flip_piece(p: dict) -> dict:
    """Convert the y-up / math-angle JSON frame to the app's y-down frame."""
    ports = [[round3(c[0]), round3(-c[1]), round3(norm360(-c[2]))] for c in p["connectors"]]
    segs = []
    for s in p["segments"]:
        if s[0] == "S":
            segs.append(["S", round3(s[1]), round3(-s[2]), round3(s[3]), round3(-s[4])])
        elif s[0] == "A":
            segs.append(["A", round3(s[1]), round3(-s[2]), round3(abs(s[3])),
                         round3(norm360(-s[4])), round3(-s[5])])
    return ports, dedupe_segments(segs)


# ---------- XTrackCAD .xtp parser (adapted from simple-track's tools/xtp_to_library.py, GPL-2.0-or-later) ----------

_DECORATION = {"L", "L3", "A", "A3", "F", "F3", "F4", "Y", "Y3", "Y4", "G", "G3", "B", "B3",
               "Z", "Z3", "Q", "Q3", "J", "J3", "H", "M"}


def parse_xtp(text: str) -> list[dict]:
    pieces: list[dict] = []
    section = "Straight"
    current: dict | None = None
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        word = line.split()[0]
        if word == "SUBCONTENTS":
            section = line[len("SUBCONTENTS"):].strip()
        elif word == "TURNOUT":
            match = re.match(r'TURNOUT\s+\S+\s+"([^"]*)"', line)
            fields = [f.strip() for f in match.group(1).split("\t")] if match else []
            if len(fields) >= 3 and not fields[-1]:
                fields[-1] = fields[-2].split(" (")[0]
            fields = [f for f in fields if f]
            if len(fields) < 2:
                current = None
                continue
            current = {
                "code": fields[-1].strip().replace("R.", "R"),
                "name": fields[-2] if len(fields) >= 3 else fields[0],
                "section": section,
                "connectors": [], "segments": [], "routes": [], "index": {}, "count": 0,
            }
        elif current is None:
            continue
        elif word in ("END$SEGS", "END"):
            index = current.pop("index")
            current.pop("count")
            routes = [[index[i] for i in r if i in index] for r in current["routes"]]
            current["routes"] = [r for r in routes if r]
            if current["connectors"] and current["segments"]:
                pieces.append(current)
            current = None
        elif word == "P":
            tokens = shlex.split(line)
            current["routes"].append([int(t) - 1 for t in tokens[2:] if t.lstrip("-").isdigit() and int(t) > 0])
        elif word in ("E", "T"):
            x, y, compass = (float(v) for v in line.split()[1:4])
            current["connectors"].append([x * INCH, y * INCH, (90.0 - compass) % 360.0])
        elif word == "S":
            x1, y1, x2, y2 = (float(v) for v in line.split()[3:7])
            current["index"][current["count"]] = len(current["segments"])
            current["count"] += 1
            current["segments"].append(["S", x1 * INCH, y1 * INCH, x2 * INCH, y2 * INCH])
        elif word == "C":
            radius, cx, cy, a0, sweep = (float(v) for v in line.split()[3:8])
            current["index"][current["count"]] = len(current["segments"])
            current["count"] += 1
            current["segments"].append(["A", cx * INCH, cy * INCH, abs(radius) * INCH, 90.0 - a0 - sweep, sweep])
        elif word in _DECORATION:
            current["count"] += 1
    return pieces


def _seg_ends(seg: list) -> list[tuple[float, float]]:
    if seg[0] == "S":
        return [(seg[1], seg[2]), (seg[3], seg[4])]
    _, cx, cy, r, start, sweep = seg
    return [(cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))) for a in (start, start + sweep)]


def _real_connectors(piece: dict) -> dict:
    ends = [e for seg in piece["segments"] for e in _seg_ends(seg)]
    kept = [c for c in piece["connectors"] if min(math.dist((c[0], c[1]), e) for e in ends) <= 0.5]
    return {**piece, "connectors": kept} if kept else piece


def _normalise(piece: dict) -> dict:
    x0, y0, h0 = piece["connectors"][0]
    rotation = math.radians(180.0 - h0)
    c, s = math.cos(rotation), math.sin(rotation)

    def move(x: float, y: float) -> tuple[float, float]:
        x, y = x - x0, y - y0
        return x * c - y * s, x * s + y * c

    turn = math.degrees(rotation)
    connectors = []
    for x, y, h in piece["connectors"]:
        nx, ny = move(x, y)
        connectors.append([round3(nx), round3(ny), round3(norm360(h + turn))])
    segments = []
    for seg in piece["segments"]:
        if seg[0] == "S":
            ax, ay = move(seg[1], seg[2])
            bx, by = move(seg[3], seg[4])
            segments.append(["S", round3(ax), round3(ay), round3(bx), round3(by)])
        else:
            cx, cy = move(seg[1], seg[2])
            segments.append(["A", round3(cx), round3(cy), round3(seg[3]),
                             round3(norm360(seg[4] + turn)), round3(seg[5])])
    return {**piece, "connectors": connectors, "segments": segments}


# ---------- section/category heuristics ----------

def kato_category(section: str, name: str) -> tuple[str, bool]:
    s = section.lower()
    n = name.lower()
    double = any(k in s for k in ("double", "dbl")) or "double" in n or "dbl" in n
    if "turntable" in s or "round house" in n:
        return "accessory", double
    if "bridge" in s:
        return "bridge", double
    if "viaduct" in s:
        return "viaduct", double
    if "turnout" in s:
        return "turnout", double
    if "crossing" in s or "crossover" in s:
        return "crossing", double
    if "bumper" in s or "bumper" in n or "buffer" in n:
        return "buffer", double
    if "special" in s:
        if "road crossing" in n:
            return "crossing", double
        return "special", double
    if "curved" in s or "curve" in n:
        return "curve", double
    if "straight" in s:
        return "straight", double
    if "pc ties single feature" in s:
        return "special", double
    return "special", double


def tomix_category(section: str, name: str) -> tuple[str, bool]:
    s = section.lower()
    n = name.lower()
    double = "double" in s or "double" in n or "double" in n
    if "turn table" in s:
        return "accessory", double
    if "bridge" in s:
        return "bridge", double
    if "viaduct" in s or "overhead" in s:
        return "viaduct", double
    if "crossing" in s:
        return "crossing", double
    if "turnout" in s or "crossover" in s or "slip" in s or "wye" in s:
        return "turnout", double
    if "buffer" in s:
        return "buffer", double
    if "tram" in s:
        return "tram", double
    if "curved" in s or "curve" in s:
        return "curve", double
    if "straight" in s:
        return "straight", double
    return "special", double


def main() -> None:
    raw = {"kato": [], "tomix": []}

    # KATO / simple-track
    kato = json.loads(SIMPLE_KATO.read_text(encoding="utf-8"))
    for p in kato["pieces"]:
        ports, segs = flip_piece(p)
        if not ports or not segs:
            continue
        cat, double = kato_category(p.get("section", ""), p.get("name", ""))
        raw["kato"].append({
            "source": "simple-track/XTrackCAD",
            "code": p["code"],
            "name_en": p["name"],
            "section": p.get("section", ""),
            "category_hint": cat,
            "double": double,
            "ports": ports,
            "segments": segs,
        })

    # TOMIX / XTrackCAD xtp
    text = XT_P.read_text(encoding="latin-1")
    for p in parse_xtp(text):
        p = _normalise(_real_connectors(p))
        ports, segs = flip_piece(p)
        if not ports or not segs:
            continue
        cat, double = tomix_category(p.get("section", ""), p.get("name", ""))
        raw["tomix"].append({
            "source": "XTrackCAD N-Tomix Track.xtp",
            "code": p["code"],
            "name_en": p["name"],
            "section": p.get("section", ""),
            "category_hint": cat,
            "double": double,
            "ports": ports,
            "segments": segs,
        })

    OUT.write_text(json.dumps(raw, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    for brand, items in raw.items():
        print(brand, len(items))


if __name__ == "__main__":
    main()
