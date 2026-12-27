#!/usr/bin/env python3
"""Build the N轨绘 track catalogue (js/catalog.js).

Sources
-------
* KATO / TOMIX geometry: `tools/data/raw_geometry.json` (extracted from XTrackCAD /
  simple-track public parameter files; see docs/DATA_SOURCES.md).
* TOMIX official product list & JPY prices: `tools/data/tomix_products.csv` (2026-12 snapshot).
* 长鸣: official WeChat announcements, 60061 starter-set listings and  长鸣-channel TOMIX listings.
* 奶霸: `tools/data/naiba.json` (Taobao listing snapshot, 2026-12-27) with approximate
  geometry for its 10° turnout and 20° crossing.
"""
from __future__ import annotations

import copy
import csv
import json
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "tools" / "data"
OUT_JS = ROOT / "js" / "catalog.js"
OUT_JSON = ROOT / "_research" / "catalog.json"
OUT_JSON.parent.mkdir(parents=True, exist_ok=True)

JPY_CNY = 1.0 / 24.22
RESEARCH_DATE = "2026-12-27"


def r3(v: float) -> float:
    return round(v + 0.0, 3)


def straight_geom(length: float) -> dict:
    return {"ports": [[0, 0, 180], [r3(length), 0, 0]], "segments": [["S", 0, 0, r3(length), 0]]}


def curve_geom(radius: float, angle: float) -> dict:
    """Right-bending normalised curve (origin port faces 180°)."""
    a = math.radians(angle)
    return {
        "ports": [[0, 0, 180], [r3(radius * math.sin(a)), r3(radius * (1 - math.cos(a))), r3(angle)]],
        "segments": [["A", 0, r3(radius), r3(radius), 270, r3(angle)]],
    }


def turnout_geom(length: float, radius: float, angle: float, hand: str) -> dict:
    a = math.radians(angle)
    x, y = radius * math.sin(a), radius * (1 - math.cos(a))
    if hand == "right":
        return {
            "ports": [[0, 0, 180], [r3(length), 0, 0], [r3(x), r3(y), r3(angle)]],
            "segments": [["S", 0, 0, r3(length), 0], ["A", 0, r3(radius), r3(radius), 270, r3(angle)]],
        }
    return {
        "ports": [[0, 0, 180], [r3(length), 0, 0], [r3(x), r3(-y), r3(360 - angle)]],
        "segments": [["S", 0, 0, r3(length), 0], ["A", 0, r3(-radius), r3(radius), 90, r3(-angle)]],
    }


def double_straight_geom(length: float, spacing: float = 37.0) -> dict:
    return {
        "ports": [[0, 0, 180], [r3(length), 0, 0], [0, spacing, 180], [r3(length), spacing, 0]],
        "segments": [["S", 0, 0, r3(length), 0], ["S", 0, spacing, r3(length), spacing]],
    }


def double_curve_geom(outer_radius: float, angle: float, spacing: float = 37.0) -> dict:
    inner_radius = outer_radius - spacing
    a = math.radians(angle)
    ox, oy = outer_radius * math.sin(a), outer_radius * (1 - math.cos(a))
    ix, iy = inner_radius * math.sin(a), outer_radius - inner_radius * math.cos(a)
    return {
        "ports": [[0, 0, 180], [r3(ox), r3(oy), r3(angle)], [0, spacing, 180], [r3(ix), r3(iy), r3(angle)]],
        "segments": [
            ["A", 0, r3(outer_radius), r3(outer_radius), 270, r3(angle)],
            ["A", 0, r3(outer_radius), r3(inner_radius), 270, r3(angle)],
        ],
    }


def curved_turnout_geom(outer_radius: float, inner_radius: float, angle: float, hand: str) -> dict:
    """Nominal geometry for TOMIX 1278/1279: two concentric 45° curves, same heading."""
    a = math.radians(angle)
    if hand == "right":
        return {
            "ports": [
                [0, 0, 180],
                [r3(outer_radius * math.sin(a)), r3(outer_radius * (1 - math.cos(a))), r3(angle)],
                [r3(inner_radius * math.sin(a)), r3(inner_radius * (1 - math.cos(a))), r3(angle)],
            ],
            "segments": [
                ["A", 0, r3(outer_radius), r3(outer_radius), 270, r3(angle)],
                ["A", 0, r3(inner_radius), r3(inner_radius), 270, r3(angle)],
            ],
        }
    return {
        "ports": [
            [0, 0, 180],
            [r3(outer_radius * math.sin(a)), r3(-outer_radius * (1 - math.cos(a))), r3(360 - angle)],
            [r3(inner_radius * math.sin(a)), r3(-inner_radius * (1 - math.cos(a))), r3(360 - angle)],
        ],
        "segments": [
            ["A", 0, r3(-outer_radius), r3(outer_radius), 90, r3(-angle)],
            ["A", 0, r3(-inner_radius), r3(inner_radius), 90, r3(-angle)],
        ],
    }


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(s).lower()).strip("-")


# ---------------------------------------------------------------------------
# Raw geometry index
# ---------------------------------------------------------------------------
RAW = json.loads((DATA / "raw_geometry.json").read_text(encoding="utf-8"))
RAW_IDX = {brand: {p["code"]: p for p in items} for brand, items in RAW.items()}


def raw_geometry(brand: str, code: str) -> dict:
    p = RAW_IDX.get(brand, {}).get(code)
    if not p:
        raise KeyError(f"raw geometry not found: {brand} / {code}")
    return {"ports": copy.deepcopy(p["ports"]), "segments": copy.deepcopy(p["segments"])}


# ---------------------------------------------------------------------------
# TOMIX official prices
# ---------------------------------------------------------------------------
TOMIX_ROWS = {}
with (DATA / "tomix_products.csv").open(encoding="utf-8-sig", newline="") as f:
    for row in csv.DictReader(f):
        if row.get("小カテゴリ") == "rail" or row.get("小カテゴリ") == "railset":
            TOMIX_ROWS[row["品番"]] = row


def tomix_price(sku: str) -> tuple[float, int, int]:
    """Return (per-piece CNY, retail pack count, jpy list price)."""
    row = TOMIX_ROWS.get(sku)
    if not row:
        raise KeyError(f"TOMIX SKU not in official list: {sku}")
    name = row["商　品　名"]
    jpy = int(row["価格（税込）"].replace(",", ""))
    if "各4本" in name:
        total = 8
        pack = 4
    elif "各2本" in name:
        total = 4
        pack = 2
    else:
        m = re.search(r"(\d+)本", name)
        total = int(m.group(1)) if m else 1
        pack = total
    per_piece = round(jpy * JPY_CNY / total, 1)
    return per_piece, pack, jpy


TOMIX_PRICE_NOTE = "按 TOMIX 官方含税定価折算（1 元 ≈ 24.22 日元，2026-12 目录）；未含运费/关税"
KATO_PRICE_NOTE = "国内电商常见价约数（2026-12 估算）；未逐项核价、未含运费"

# ---------------------------------------------------------------------------
# Brand metadata
# ---------------------------------------------------------------------------
BRANDS = [
    {
        "id": "kato", "name": "KATO", "series": "Unitrack", "accent": "#4275ad",
        "confidence": "high", "compatibility": "锁扣专属",
        "libraryNote": "Unitrack 整体路基卡扣轨道：248/186/124mm 直轨、R315/R282/R249 弯轨、4/6 号道岔、复线、高架与铁桥齐全。价格为淘宝实价或日本定価折算；与 TOMIX 锁扣不同，直连需转换轨。",
        "description": "KATO Unitrack，整体路基卡扣式 N 轨道。以 248mm 直轨与 R315-45° 弯轨为基准，覆盖单线、复线、紧凑线、道岔、高架与铁桥。",
        "dataNote": "几何来自 XTrackCAD 并逐项对照 KATO 官方 2026-12 目录：修正了 20-240/241 左右、20-421 用途、20-544/20-230/20-210 双线基准，20-182/184/545 左件由右件镜像推得。价格：28 件淘宝/代购实价锚点，其余按日本官方含税价以 1 CNY ≈ 24.22 JPY 折算；同款挂牌差异较大，仅作预算估算。",
        "sources": [
            {"title": "KATO 官方 Unitrack 产品站", "url": "https://unitrack.katomodels.com/", "note": "产品线核对"},
            {"title": "KATO 官方 · 直線線路", "url": "https://unitrack.katomodels.com/products/line_single/straight_line", "note": "直轨/PC 直轨/取电/转换/伸缩/复轨/坑轨"},
            {"title": "KATO 官方 · 曲線線路", "url": "https://unitrack.katomodels.com/products/line_single/curve_line", "note": "单线弯轨、PC 弯轨"},
            {"title": "KATO 官方 · 分岐/交差", "url": "https://unitrack.katomodels.com/products/line_single/branch_cross", "note": "4/6 号道岔、Y 型、单/双渡线、15°/90° 交叉"},
            {"title": "KATO 官方 · 高架線路", "url": "https://unitrack.katomodels.com/products/line_single/elevated_line", "note": "高架直/弯轨与过渡"},
            {"title": "KATO 官方 · 複線線路", "url": "https://unitrack.katomodels.com/products/line_single/double_track_line", "note": "复线直/弯轨与过渡"},
            {"title": "XTrackCAD · N-Kato Track and Structures.xtp", "url": "https://sourceforge.net/p/xtrkcad-fork/xtrkcad/ci/default/tree/app/lib/params/N-Kato%20Track%20and%20Structures.xtp", "note": "道岔、交叉、复线、高架与桥梁几何"},
            {"title": "simple-track · KATO N 轨道库", "url": "https://github.com/mikehellyer/simple-track", "note": "XTrackCAD 参数转换与标准弯轨补充"},
            {"title": "KATO USA · Unitrack Catalog (PDF)", "url": "https://katousa.com/wp-content/uploads/2023/12/Unitrack-Catalog-final.pdf", "note": "包装数量与规格交叉核对"},
        ],
    },
    {
        "id": "tomix", "name": "TOMIX", "series": "Fine Track", "accent": "#3f875d",
        "confidence": "high", "compatibility": "Fine Track 锁扣",
        "libraryNote": "Fine Track 整体路基卡扣轨道，与长鸣锁扣兼容；直轨/弯轨按 140/280mm 与 R243–R605 体系，含复线与高架。价格按官方含税定価折算。",
        "description": "TOMIX Fine Track，整体路基卡扣式 N 轨道。以 140mm 为基本模数，弯轨 R243–R605，另有复线、高架与曲线道岔。",
        "dataNote": "本库精选 81 件常用在售款：SKU、名称与价格来自 TOMIX 官方 2026-12 产品目录（含税定価按 1 元 ≈ 24.22 日元折算）；几何主要来自 XTrackCAD，1278/1279 曲线道岔按官方 R317/R280-45° 名义规格重建（近似）。旧款 1241–1244/1248/1249、宽道床、部分桥梁与配件未逐件收录；TOMIX 无 KATO 式取电轨，供电靠 5534/5538 馈电夹。",
        "sources": [
            {"title": "TOMIX 官方产品检索", "url": "https://www.tomytec.co.jp/tomix/products/", "note": "SKU、规格与日本定価（2026-12 快照）"},
            {"title": "TOMIX 1192 · C317-45-PC", "url": "https://www.tomytec.co.jp/tomix/products/n/1192.html", "note": "PC 弯轨规格"},
            {"title": "TOMIX 1271 · 电动道岔 541-15", "url": "https://www.tomytec.co.jp/tomix/products/n/1271.html", "note": "道岔规格与完全选择式"},
            {"title": "TOMIX 1274 · 电动道岔 280-30", "url": "https://www.tomytec.co.jp/tomix/products/n/1274.html", "note": "短岔规格"},
            {"title": "TOMIX 1278 · 曲线道岔", "url": "https://www.tomytec.co.jp/tomix/products/n/1278.html", "note": "R317/R280-45° 名义规格"},
            {"title": "XTrackCAD · N-Tomix Track.xtp", "url": "https://sourceforge.net/p/xtrkcad-fork/xtrkcad/ci/default/tree/app/lib/params/N-Tomix%20Track.xtp", "note": "道岔、交叉、复线与高架几何"},
            {"title": "RailStudio · TOMIX 目录与补充说明", "url": "https://github.com/LihaoDing7836/RailStudio", "note": "SKU 对照与曲线道岔修正参考"},
            {"title": "TOMIX 官方产品清单 CSV（2026-12 快照）", "url": "https://www.tomytec.co.jp/tomix/products/", "note": "价格、包装数与现行/旧款判定"},
        ],
    },
    {
        "id": "changming", "name": "长鸣", "series": "N 比例轨道", "accent": "#be4d3d",
        "confidence": "medium", "compatibility": "兼容 TOMIX",
        "libraryNote": "自研 L/C 水泥枕轨道，锁扣与 TOMIX 兼容；另列长鸣渠道经销的 TOMIX 轨道（非自产，已标注）。自研件目前确认 L280 与 C317-45 两型。",
        "description": "中车长鸣 N 比例轨道：自研 L280-PC(F) / C317-45-PC(F) 水泥枕轨道，接口与 TOMIX 兼容；同时经销 TOMIX 轨道。",
        "dataNote": "自研件信息来自长鸣官方公众号、JNS 实测与 60061 套装开箱；目前仅随 60061 入门套装（¥258，含控制器/电源/上轨器）发售，未公布单节价，因此不折算单节预算。渠道 TOMIX 件为长鸣店铺经销的 TOMIX 原厂件，已单独标注；价格优先采用长鸣渠道标价，其余按 TOMIX 官方定価折算。",
        "sources": [
            {"title": "长鸣官方公众号 · 全新轨道控制器新手套装", "url": "http://mp.weixin.qq.com/s?__biz=Mzg2NDc1NTEzNA==&mid=2247501500&idx=1&sn=c0048d35e6618520641d973d6d13ed39", "note": "60061 套装包含 L280-PC ×4、C317-45-PC ×8"},
            {"title": "长鸣官方公众号 · 单控制器和轨道新手套装", "url": "http://mp.weixin.qq.com/s?__biz=Mzg2NDc1NTEzNA==&mid=2247501702&idx=1&sn=445d24f440f3324c79af562266a91ebb", "note": "价格 258 元、锁扣与 TOMIX 兼容"},
            {"title": "小红书 · 长鸣 60061 套装开箱", "url": "https://www.xiaohongshu.com/discovery/item/69ff24d0000000003700f26c", "note": "基本椭圆 1194×634mm、套装内容"},
            {"title": "小红书 · 长鸣 N 比例轨道开箱", "url": "https://www.xiaohongshu.com/discovery/item/69f4a4e30000000035029b96", "note": "C317-45-PC 外观与套装"},
            {"title": "淘宝 · 长鸣/TOMIX 轨道商品列表", "url": "https://www.taobao.com/list/product/tomix_2.htm", "note": "长鸣渠道在售 TOMIX 轨道型号（1192、1856 等）"},
            {"title": "JNS Forum · Changming tracks 实测", "url": "https://jnsforum.com/community/topic/22294-changming-tracks/", "note": "与 TOMIX 的接口/供电兼容实测"},
            {"title": "什么值得买 · 长鸣 60061 开箱", "url": "https://post.smzdm.com/p/aggnllld/", "note": "套装内容、控制器与电源使用体验"},
        ],
    },
    {
        "id": "naiba", "name": "奶霸", "series": "花果山奶霸 · 裸轨", "accent": "#ad7a35",
        "confidence": "low", "compatibility": "裸轨 · 金属连接片",
        "libraryNote": "花果山奶霸 9mm 水泥枕裸轨，金属连接片插接、无整体路基；不能与 KATO/TOMIX 直接卡接。10° 道岔与 20° X 交叉为近似几何，混用前请实测。",
        "description": "花果山奶霸（店铺常写“奈霸”）N 比例水泥枕裸轨：直轨 140/280mm、R350/R390 弯轨、10° 道岔、20° X 交叉与可弯轨。",
        "dataNote": "长度、半径与价格来自淘宝店铺标题快照（2026-12-27）；无整体路基，金属连接片插接。10° 道岔与 20° X 交叉几何为按公开描述建立的近似模型（低置信度），需实测校准。所有 NB-* 编号为编辑用编号，非厂家型号。",
        "sources": [
            {"title": "淘宝 · 奶霸火车模型轨道配件（店铺 560790247）", "url": "https://world.taobao.com/dianpu/560790247.htm?sort=default", "note": "在售商品、规格与价格快照"},
            {"title": "淘宝 · 奶霸店铺价格排序", "url": "https://world.taobao.com/dianpu/560790247.htm?sort=price-asc", "note": "弯轨/直轨/道岔/可弯轨价格"},
            {"title": "什么值得买 · 花果山奶霸 N 比例轨道（转 B 站）", "url": "https://post.smzdm.com/zz/p/avvedq8n/", "note": "裸轨、取电轨焊接、入门套装布局"},
            {"title": "哔哩哔哩 · 花果山奶霸 N 比例轨道（BV1aAhSzpEpx）", "url": "https://www.bilibili.com/video/BV1aAhSzpEpx", "note": "实拍：无路基、金属导电片、道岔与 X 交叉"},
            {"title": "小红书 · 390mm 弯轨接入 KATO 控制器", "url": "https://www.xiaohongshu.com/discovery/item/6a35578f000000000803d71c", "note": "玩家实测与控制器兼容性线索"},
            {"title": "小红书 · 奶霸裸轨与 TOMIX 混编", "url": "https://www.xiaohongshu.com/discovery/item/6a229bff0000000003501ce6d", "note": "过渡轨与混编案例"},
        ],
    },
]

BRAND_COMPAT = {
    "kato": {
        "kato": {"ok": True, "note": "同品牌"},
        "tomix": {"ok": False, "note": "KATO Unitrack 与 TOMIX Fine Track 锁扣不同，直连需转换轨（如 KATO 20-045）。"},
        "changming": {"ok": False, "note": "KATO 与长鸣自研 L/C 轨道锁扣不同，直连需转换轨或手工对接。"},
        "naiba": {"ok": False, "note": "奶霸为裸轨 + 金属连接片，与 KATO 路基卡扣不兼容，需垫高/手工对接。"},
    },
    "tomix": {
        "tomix": {"ok": True, "note": "同品牌"},
        "kato": {"ok": False, "note": "KATO Unitrack 与 TOMIX Fine Track 锁扣不同，直连需转换轨。"},
        "changming": {"ok": True, "note": "长鸣 L/C 系列锁扣与 TOMIX 兼容；长鸣渠道 TOMIX 即 TOMIX 轨道。"},
        "naiba": {"ok": False, "note": "奶霸为裸轨 + 金属连接片，与 TOMIX 路基卡扣不兼容；店铺有 140mm 过渡短直轨可用于衔接。"},
    },
    "changming": {
        "changming": {"ok": True, "note": "同品牌"},
        "tomix": {"ok": True, "note": "长鸣 L/C 系列锁扣与 TOMIX 兼容。"},
        "kato": {"ok": False, "note": "长鸣与 KATO 锁扣不同，直连需转换轨。"},
        "naiba": {"ok": False, "note": "长鸣路基卡扣与奶霸裸轨不兼容，需手工对接/垫高。"},
    },
    "naiba": {
        "naiba": {"ok": True, "note": "同品牌裸轨，金属连接片插接"},
        "kato": {"ok": False, "note": "奶霸为裸轨 + 金属连接片，与 KATO 路基卡扣不兼容，需垫高/手工对接。"},
        "tomix": {"ok": False, "note": "奶霸为裸轨 + 金属连接片，与 TOMIX 路基卡扣不兼容；140mm 短直轨可作过渡。"},
        "changming": {"ok": False, "note": "奶霸裸轨与长鸣路基卡扣不兼容，需手工对接/垫高。"},
    },
}


# ---------------------------------------------------------------------------
# Piece construction
# ---------------------------------------------------------------------------
PIECES: list[dict] = []


def add_piece(*, id: str, brand: str, code: str, name: str, category: str, spec: dict,
              geometry: dict, price, pack: int, price_note: str, confidence: str = "high",
              spec_note: str = "", product_line: str = "", line_badge: str = "", bare: bool = False,
              double_track: bool = False, tags: str = "", source: str = "") -> None:
    PIECES.append({
        "id": id, "brand": brand, "code": code, "name": name, "category": category,
        "spec": spec, "geometry": geometry, "price": price, "pack": pack,
        "priceNote": price_note, "confidence": confidence, "specNote": spec_note,
        "productLine": product_line, "lineBadge": line_badge, "bare": bool(bare),
        "doubleTrack": bool(double_track), "tags": tags, "source": source,
    })


# ------------------------------- KATO --------------------------------------
KATO_PRICES = {
    "20-000": 22, "20-010": 20, "20-020": 18, "20-030": 12, "20-040": 12,
    "20-091A": 9, "20-091B": 9, "20-092A": 9, "20-092B": 9,
    "20-050": 55, "20-041": 42, "20-045": 38, "20-021": 45, "20-032": 48, "20-605-1": 95,
    "20-007": 28, "20-017": 25, "20-028": 23,
    "20-120": 24, "20-121": 22, "20-110": 24, "20-111": 22, "20-100": 23, "20-101": 21,
    "20-170": 22, "20-171": 21, "20-172": 22, "20-174": 22, "20-176": 22,
    "20-130": 25, "20-132": 26, "20-140": 25, "20-160": 22, "20-150": 26,
    "20-114": 26, "20-124": 26,
    "20-220": 128, "20-221": 128, "20-202": 155, "20-203": 155,
    "20-214": 168, "20-215": 168, "20-222": 135, "20-240": 105, "20-241": 105,
    "20-210": 310, "20-230": 180, "20-231": 180, "20-300": 95, "20-301": 95, "20-320": 115,
    "20-033": 38, "20-034": 38, "20-035": 32, "20-066": 38,
    "20-400": 48, "20-410": 45, "20-420": 42, "20-505": 52, "20-510": 52, "20-520": 52,
    "20-401": 70, "20-411": 65, "20-422": 60, "20-544": 85,
    "20-430": 105, "20-450": 100, "20-460": 90, "20-435": 160, "20-455": 150,
    "20-004": 55, "20-012": 50, "20-023": 48, "20-042": 38,
    "20-181": 78, "20-183": 72, "20-185": 85,
}

KATO_ROWS = [
    # raw, code, name, category, spec, pack, note
    ("20-000", "20-000", "直轨 248mm", "straight", {"length": 248}, 4, ""),
    ("20-010", "20-010", "直轨 186mm", "straight", {"length": 186}, 4, ""),
    ("20-020", "20-020", "直轨 124mm", "straight", {"length": 124}, 4, ""),
    ("20-030", "20-030", "直轨 64mm", "straight", {"length": 64}, 2, ""),
    ("20-040", "20-040", "直轨 62mm", "straight", {"length": 62}, 4, ""),
    ("20-091A", "20-091A", "调整直轨 45.5mm", "straight", {"length": 45.5}, 1, "KATO 端数轨套装中的调整短轨。"),
    ("20-091B", "20-091B", "调整直轨 29mm", "straight", {"length": 29}, 1, "KATO 端数轨套装中的调整短轨。"),
    ("20-092A", "20-092A", "调整直轨 38mm", "straight", {"length": 38}, 1, "KATO 端数轨套装中的调整短轨。"),
    ("20-092B", "20-092B", "调整直轨 33mm", "straight", {"length": 33}, 1, "KATO 端数轨套装中的调整短轨。"),
    ("20-050", "20-050", "可调直轨 78–108mm", "special", {"length": 78}, 1, "78–108mm 可伸缩；模型按 78mm 展示，实际铺设请按实物调整。"),
    ("20-041", "20-041", "取电轨 62mm", "special", {"length": 62}, 1, "带供电接头的直轨，用于连接控制器。"),
    ("20-045", "20-045", "转换轨 62mm（KATO→传统轨道）", "special", {"length": 62}, 2, "KATO 传统轨道转换轨；与 TOMIX 直连仍需转接。"),
    ("20-021", "20-021", "平交道口轨 124mm", "crossing", {"length": 124}, 1, "带公路道口的直轨；公路为装饰，不参与轨道连接。"),
    ("20-032", "20-032", "磁力脱钩轨 64mm", "special", {"length": 64}, 1, "用于 KATO 磁力车钩自动脱钩。"),
    ("20-605-1", "20-605-1", "三色信号轨 124mm", "special", {"length": 124}, 1, "带三色信号机的直轨。"),
    ("20-007", "20-007", "PC 枕木直轨 248mm", "straight", {"length": 248}, 4, "混凝土枕木外观。"),
    ("20-017", "20-017", "PC 枕木直轨 186mm", "straight", {"length": 186}, 4, "混凝土枕木外观。"),
    ("20-028", "20-028", "PC 枕木直轨 124mm", "straight", {"length": 124}, 4, "混凝土枕木外观。"),
    ("20-120", "20-120", "弯轨 R315-45°", "curve", {"radius": 315, "angle": 45}, 4, "KATO 基准曲线半径。"),
    ("20-121", "20-121", "弯轨 R315-15°", "curve", {"radius": 315, "angle": 15}, 4, ""),
    ("20-110", "20-110", "弯轨 R282-45°", "curve", {"radius": 282, "angle": 45}, 4, "与 R315 同心时可作复线内圈（间距 33mm）。"),
    ("20-111", "20-111", "弯轨 R282-15°", "curve", {"radius": 282, "angle": 15}, 4, ""),
    ("20-100", "20-100", "弯轨 R249-45°", "curve", {"radius": 249, "angle": 45}, 4, ""),
    ("20-101", "20-101", "弯轨 R249-15°", "curve", {"radius": 249, "angle": 15}, 4, ""),
    ("20-170", "20-170", "弯轨 R216-45°", "curve", {"radius": 216, "angle": 45}, 4, "小半径，适合紧凑布局；长车通过性需注意。"),
    ("20-171", "20-171", "弯轨 R216-15°", "curve", {"radius": 216, "angle": 15}, 4, "小半径，适合紧凑布局。"),
    ("20-172", "20-172", "弯轨 R183-45°", "curve", {"radius": 183, "angle": 45}, 4, "紧凑弯轨，建议短编组使用。"),
    ("20-174", "20-174", "弯轨 R150-45°", "curve", {"radius": 150, "angle": 45}, 4, "紧凑弯轨，建议短编组使用。"),
    ("20-176", "20-176", "弯轨 R117-45°", "curve", {"radius": 117, "angle": 45}, 4, "极小半径，仅适合短车/路面电车类车辆。"),
    ("20-130", "20-130", "弯轨 R348-30°", "curve", {"radius": 348, "angle": 30}, 4, ""),
    ("20-132", "20-132", "弯轨 R348-45°", "curve", {"radius": 348, "angle": 45}, 4, ""),
    ("20-140", "20-140", "弯轨 R381-30°", "curve", {"radius": 381, "angle": 30}, 4, ""),
    ("20-160", "20-160", "弯轨 R481-15°", "curve", {"radius": 481, "angle": 15}, 4, ""),
    ("20-150", "20-150", "弯轨 R718-15°", "curve", {"radius": 718, "angle": 15}, 4, "大半径高速弯轨，可与 6 号道岔配合。"),
    ("20-114", "20-114", "PC 枕木弯轨 R282-45°", "curve", {"radius": 282, "angle": 45}, 4, "混凝土枕木外观。"),
    ("20-124", "20-124", "PC 枕木弯轨 R315-45°", "curve", {"radius": 315, "angle": 45}, 4, "混凝土枕木外观。"),
    ("20-220", "20-220", "左开道岔 4 号", "turnout", {"length": 126, "radius": 479.1, "angle": 15, "hand": "left", "turnoutNumber": "4", "extra": "电动"}, 1, "4 号电动道岔，岔线 R479-15°。"),
    ("20-221", "20-221", "右开道岔 4 号", "turnout", {"length": 126, "radius": 479.1, "angle": 15, "hand": "right", "turnoutNumber": "4", "extra": "电动"}, 1, "4 号电动道岔，岔线 R479-15°。"),
    ("20-202", "20-202", "左开道岔 6 号", "turnout", {"length": 186, "radius": 718, "angle": 15, "hand": "left", "turnoutNumber": "6", "extra": "电动"}, 1, "6 号电动道岔，岔线 R718-15°，适合高速通过。"),
    ("20-203", "20-203", "右开道岔 6 号", "turnout", {"length": 186, "radius": 718, "angle": 15, "hand": "right", "turnoutNumber": "6", "extra": "电动"}, 1, "6 号电动道岔，岔线 R718-15°，适合高速通过。"),
    ("20-214", "20-214", "PC 枕木左开道岔 6 号", "turnout", {"length": 186, "radius": 718, "angle": 15, "hand": "left", "turnoutNumber": "6", "extra": "电动"}, 1, "PC 枕木外观的 6 号电动道岔。"),
    ("20-215", "20-215", "PC 枕木右开道岔 6 号", "turnout", {"length": 186, "radius": 718, "angle": 15, "hand": "right", "turnoutNumber": "6", "extra": "电动"}, 1, "PC 枕木外观的 6 号电动道岔。"),
    ("20-222", "20-222", "Y 型道岔 2-WAY", "turnout", {"length": 124, "radius": 479.1, "angle": 15, "hand": "wye", "extra": "2-WAY"}, 1, "两侧各 15° 分岔的 Y 型道岔。"),
    ("20-240", "20-240", "紧凑道岔 150R（右开）", "turnout", {"length": 124, "radius": 150, "angle": 45, "hand": "right", "extra": "150R"}, 1, "紧凑型 150R 道岔，适合小半径调车；不是 4/6 号标准道岔。"),
    ("20-241", "20-241", "紧凑道岔 150R（左开）", "turnout", {"length": 124, "radius": 150, "angle": 45, "hand": "left", "extra": "150R"}, 1, "紧凑型 150R 道岔，适合小半径调车；不是 4/6 号标准道岔。"),
    ("20-210", "20-210", "复线双渡线 310mm", "crossing", {"length": 310, "trackCount": 2, "extra": "复线双渡线"}, 1, "复线中心距 33mm 的双渡线，总长 310mm；道岔几何较复杂，可先用示例验证再修改。"),
    ("20-230", "20-230", "复线单渡线 248mm（左向）", "crossing", {"length": 248, "trackCount": 2, "hand": "left", "extra": "复线单渡线"}, 1, "复线中心距 33mm 的单渡线。"),
    ("20-231", "20-231", "复线单渡线 248mm（右向）", "crossing", {"length": 248, "trackCount": 2, "hand": "right", "extra": "复线单渡线"}, 1, "复线中心距 33mm 的单渡线。"),
    ("20-300", "20-300", "15° 交叉轨 186mm（左向）", "crossing", {"length": 186, "angle": 15, "hand": "left", "extra": "交叉"}, 1, "15° 菱形交叉。"),
    ("20-301", "20-301", "15° 交叉轨 186mm（右向）", "crossing", {"length": 186, "angle": 15, "hand": "right", "extra": "交叉"}, 1, "15° 菱形交叉。"),
    ("20-320", "20-320", "90° 交叉轨 124mm", "crossing", {"length": 124, "angle": 90, "extra": "含 S45.5"}, 1, "含一节 S45.5 直轨，用于 90° 交叉补长。"),
    ("20-033", "20-033", "车挡 A 64mm", "buffer", {"length": 64}, 1, "缓冲车挡；占用长度约 62–64mm。"),
    ("20-034", "20-034", "车挡 B 64mm", "buffer", {"length": 64}, 1, "缓冲车挡；占用长度约 62–64mm。"),
    ("20-035", "20-035", "车挡 C 34mm", "buffer", {"length": 34}, 1, "短车挡。"),
    ("20-066", "20-066", "PC 枕木车挡 62mm", "buffer", {"length": 62}, 1, "PC 枕木外观的缓冲车挡。"),
    ("20-400", "20-400", "高架直轨 248mm", "viaduct", {"length": 248, "extra": "高架"}, 2, "单线高架桥面直轨。"),
    ("20-410", "20-410", "高架直轨 186mm", "viaduct", {"length": 186, "extra": "高架"}, 2, "单线高架桥面直轨。"),
    ("20-420", "20-420", "高架直轨 124mm", "viaduct", {"length": 124, "extra": "高架"}, 2, "单线高架桥面直轨。"),
    ("20-505", "20-505", "高架弯轨 R249-45°", "viaduct", {"length": 196, "radius": 249, "angle": 45, "extra": "高架"}, 2, "单线高架桥面弯轨。"),
    ("20-510", "20-510", "高架弯轨 R282-45°", "viaduct", {"length": 222, "radius": 282, "angle": 45, "extra": "高架"}, 2, "单线高架桥面弯轨。"),
    ("20-520", "20-520", "高架弯轨 R315-45°", "viaduct", {"length": 247, "radius": 315, "angle": 45, "extra": "高架"}, 2, "单线高架桥面弯轨。"),
    ("20-401", "20-401", "复线高架直轨 248mm", "viaduct", {"length": 248, "trackCount": 2, "extra": "复线高架"}, 2, "复线高架桥面直轨，中心距 33mm。"),
    ("20-411", "20-411", "复线高架直轨 186mm", "viaduct", {"length": 186, "trackCount": 2, "extra": "复线高架"}, 2, "复线高架桥面直轨，中心距 33mm。"),
    ("20-422", "20-422", "复线高架直轨 124mm", "viaduct", {"length": 124, "trackCount": 2, "extra": "复线高架"}, 2, "复线高架桥面直轨，中心距 33mm。"),
    ("20-544", "20-544", "复线高架弯轨 R414/381-45°", "viaduct", {"length": 312, "radius": 414, "angle": 45, "trackCount": 2, "extra": "复线超高"}, 2, "复线高架超高弯轨，外 R414 / 内 R381，中心距 33mm。"),
    ("20-430/1/2/3/4", "20-430", "单线桁架桥 248mm", "bridge", {"length": 248, "extra": "桁架桥"}, 1, "20-430/1/2/3/4 五色可选（红褐/红/绿/灰/银）。"),
    ("20-450/1/2/3/4", "20-450", "单线钢板梁桥 186mm", "bridge", {"length": 186, "extra": "钢板梁桥"}, 1, "20-450/1/2/3/4 多色可选。"),
    ("20-460/1/2/3/4", "20-460", "单线桥面板梁 124mm", "bridge", {"length": 124, "extra": "板梁桥"}, 1, "20-460/1/2/3/4 多色可选。"),
    ("20-435/6/7/8/9", "20-435", "复线桁架桥 248mm", "bridge", {"length": 248, "trackCount": 2, "extra": "复线桁架桥"}, 1, "复线桁架桥，中心距 33mm；20-435/6/7/8/9 多色可选。"),
    ("20-455/6/7/8", "20-455", "复线钢板梁桥 186mm", "bridge", {"length": 186, "trackCount": 2, "extra": "复线钢板梁桥"}, 1, "复线钢板梁桥，中心距 33mm。"),
    ("20-004", "20-004", "复线直轨 248mm", "straight", {"length": 248, "trackCount": 2, "extra": "复线混凝土枕"}, 2, "复线直轨，中心距 33mm。"),
    ("20-012", "20-012", "复线直轨 186mm", "straight", {"length": 186, "trackCount": 2, "extra": "复线混凝土枕"}, 2, "复线直轨，中心距 33mm。"),
    ("20-023", "20-023", "复线直轨 124mm", "straight", {"length": 124, "trackCount": 2, "extra": "复线混凝土枕"}, 2, "复线直轨，中心距 33mm。"),
    ("20-042", "20-042", "复线直轨 62mm", "straight", {"length": 62, "trackCount": 2, "extra": "复线混凝土枕"}, 2, "复线直轨，中心距 33mm。"),
    ("20-181", "20-181", "复线超高弯轨 R414/381-45°", "curve", {"length": 312, "radius": 414, "angle": 45, "trackCount": 2, "extra": "复线超高"}, 2, "复线超高弯轨，外 R414 / 内 R381，中心距 33mm。"),
    ("20-183", "20-183", "复线超高弯轨 R315/282-45°", "curve", {"length": 234, "radius": 315, "angle": 45, "trackCount": 2, "extra": "复线超高"}, 2, "复线超高弯轨，外 R315 / 内 R282，中心距 33mm。"),
    ("20-185", "20-185", "复线超高弯轨 R480/447-45°", "curve", {"length": 364, "radius": 480, "angle": 45, "trackCount": 2, "extra": "复线超高"}, 2, "复线超高弯轨，外 R480 / 内 R447，中心距 33mm。"),
]

def reflect_geometry(g: dict) -> dict:
    """Mirror a piece across the x axis (y -> -y; headings -> -heading; arcs mirrored)."""
    ports = [[r3(p[0]), r3(-p[1]), r3((-p[2]) % 360)] for p in g["ports"]]
    segs = []
    for s in g["segments"]:
        if s[0] == "S":
            segs.append(["S", r3(s[1]), r3(-s[2]), r3(s[3]), r3(-s[4])])
        else:
            segs.append(["A", r3(s[1]), r3(-s[2]), r3(s[3]), r3((-s[4]) % 360), r3(-s[5])])
    return {"ports": ports, "segments": segs}


def double_ease_left_geom(outer_radius: float, spacing: float = 33.0, angle: float = 22.5) -> dict:
    """KATO 20-182L / 20-184L / 20-545L in the app's y-down frame.

    A left-bending transition with the inner track at y=0 and the outer track at y=+spacing.
    This matches the raw XTrackCAD geometry after converting the findings' y-up connectors.
    """
    inner = outer_radius - spacing
    a = math.radians(angle)
    return {
        "ports": [
            [0, 0, 180],
            [r3(inner * math.sin(a)), r3(-inner * (1 - math.cos(a))), r3(360 - angle)],
            [0, spacing, 180],
            [r3(outer_radius * math.sin(a)), r3(-outer_radius * (1 - math.cos(a)) + spacing), r3(360 - angle)],
        ],
        "segments": [
            ["A", 0, r3(-inner), r3(inner), 90, r3(-angle)],
            ["A", 0, r3(-inner), r3(outer_radius), 90, r3(-angle)],
        ],
    }


def buffer_geometry(length: float) -> dict:
    return {"ports": [[0, 0, 180]], "segments": [["S", 0, 0, r3(length), 0]]}


KATO_FINDINGS = json.loads((DATA / "kato.json").read_text(encoding="utf-8"))
KATO_SKIP = {"20-283", "23-240"}  # turntable / roundhouse: not modelled in the 2-D planner
KATO_RAW_ALIAS = {
    "20-043": "20.043",
    "20-182R": "20-182 Right", "20-184R": "20-184 Right", "20-545R": "20-545 Right",
    "20-430": "20-430/1/2/3/4", "20-432": "20-430/1/2/3/4",
    "20-436": "20-435/6/7/8/9", "20-439": "20-435/6/7/8/9",
    "20-450": "20-450/1/2/3/4", "20-452": "20-450/1/2/3/4",
    "20-455": "20-455/6/7/8", "20-457": "20-455/6/7/8",
    "20-460": "20-460/1/2/3/4", "20-462": "20-460/1/2/3/4",
    "20-465": "20-465/6/7/8", "20-467": "20-465/6/7/8",
    "20-470": "20-470/1/2/3", "20-472": "20-470/1/2/3",
}
KATO_SWAP_RAW = {"20-240": "20-241", "20-241": "20-240"}
KATO_REFLECT = {
    "20-230", "20-231",
}
KATO_DOUBLE = {
    "20-004", "20-012", "20-023", "20-042", "20-043", "20-181", "20-182L", "20-182R",
    "20-183", "20-184L", "20-184R", "20-210", "20-230", "20-231", "20-401", "20-411",
    "20-422", "20-436", "20-439", "20-455", "20-457", "20-544", "20-545L", "20-545R",
}
KATO_GENERATED = {
    "20-026": straight_geom(124), "20-027": straight_geom(124), "20-055": straight_geom(62),
    "20-606": straight_geom(124), "21-000": straight_geom(808), "21-001": straight_geom(808),
    "20-046": buffer_geometry(62), "20-047": buffer_geometry(62), "20-048": buffer_geometry(50),
    "20-060": buffer_geometry(35), "20-063": buffer_geometry(66), "20-064": buffer_geometry(66),
    "20-066": buffer_geometry(62),
    "20-544": double_curve_geom(414, 45, 33),
    "20-182L": double_ease_left_geom(414, 33, 22.5),
    "20-184L": double_ease_left_geom(315, 33, 22.5),
    "20-545L": double_ease_left_geom(414, 33, 22.5),
}
KATO_SPECIAL_EXTRA = {
    "20-041": "取电", "20-055": "PC 取电", "20-045": "转换", "20-032": "脱钩",
    "20-026": "复轨", "20-027": "道口", "20-015": "灰坑", "20-016": "检修坑",
    "20-606": "信号", "20-050": "可伸缩",
}


def kato_geometry_for(code: str) -> dict:
    if code in KATO_GENERATED:
        g = copy.deepcopy(KATO_GENERATED[code])
        return g
    raw_code = KATO_SWAP_RAW.get(code, KATO_RAW_ALIAS.get(code, code))
    g = raw_geometry("kato", raw_code)
    if code in KATO_REFLECT:
        g = reflect_geometry(g)
    return g


def kato_spec_for(p: dict) -> dict:
    code = p["code"]
    cat = p["category"]
    name = p["nameZh"]
    g = p.get("geometry") or {}
    spec = {}
    if g.get("length") is not None:
        spec["length"] = g["length"]
    if code in ("21-000", "21-001"):
        spec["length"] = 808
    if g.get("radius") is not None:
        spec["radius"] = g["radius"]
    if g.get("angle") is not None:
        spec["angle"] = g["angle"]
    if cat in ("turnout", "crossing"):
        hand = p.get("hand")
        if hand == "both":
            spec["hand"] = "wye" if cat == "turnout" else None
        elif hand in ("left", "right"):
            spec["hand"] = hand
        if not spec.get("hand"):
            spec.pop("hand", None)
    tracks = g.get("tracks") or (2 if code in KATO_DOUBLE else 0)
    if tracks and tracks > 1:
        spec["trackCount"] = tracks
    extra = ""
    if cat == "bridge":
        if "桁架桥" in name:
            extra = "桁架桥"
        elif "板梁桥" in name:
            extra = "板梁桥"
        elif "桥面" in name:
            extra = "桥面梁桥"
        elif "曲线" in name:
            extra = "曲线桥"
    elif cat == "viaduct":
        if code == "20-544":
            extra = "复线超高"
        elif code.startswith("20-545"):
            extra = "复线过渡"
        elif code in ("20-401", "20-411", "20-422"):
            extra = "复线高架"
        else:
            extra = "高架"
    elif cat == "curve":
        if code in ("20-181", "20-183"):
            extra = "复线超高"
        elif code in ("20-182L", "20-182R", "20-184L", "20-184R"):
            extra = "复线过渡"
    elif cat == "straight":
        if code in ("20-004", "20-012", "20-023", "20-042"):
            extra = "复线"
        elif code == "20-043":
            extra = "复线取电"
        elif code in KATO_SPECIAL_EXTRA:
            extra = KATO_SPECIAL_EXTRA[code]
    elif cat == "turnout":
        if code == "20-222":
            spec["hand"] = "wye"
            extra = "Y 型"
        elif "紧凑" in name:
            extra = "150R"
        elif "PC" in name:
            extra = "PC 枕木"
        m = re.search(r"([46])\s*号", name)
        if m:
            spec["turnoutNumber"] = m.group(1)
    elif cat == "crossing":
        if code == "20-210":
            extra = "复线双渡线"
        elif code in ("20-230", "20-231"):
            extra = "复线单渡线"
        elif code in ("20-300", "20-301"):
            extra = "交叉"
        elif code == "20-320":
            extra = "含 S45.5"
    elif cat == "special":
        extra = KATO_SPECIAL_EXTRA.get(code, "")
    elif cat == "flex":
        extra = "可弯曲"
    if extra:
        spec["extra"] = extra
    return spec


for p in KATO_FINDINGS["pieces"]:
    code = p["code"]
    if code in KATO_SKIP:
        continue
    geom = kato_geometry_for(code)
    spec = kato_spec_for(p)
    note = p.get("specNote") or ""
    if code in ("21-000", "21-001"):
        note = (note + " ").strip() + " 软件按 808mm 直线示意，可弯曲/裁剪；无固定几何。"
    add_piece(
        id="kato-" + slug(code), brand="kato", code=code, name=p["nameZh"], category=p["category"],
        spec=spec, geometry=geom, price=p.get("priceCny"), pack=p.get("pack") or 1,
        price_note=p.get("priceNote") or KATO_PRICE_NOTE,
        confidence=p.get("confidence") or "high", spec_note=note,
        double_track=bool(spec.get("trackCount", 1) > 1), tags="Unitrack",
        source=p.get("source") or "",
    )

# ------------------------------- TOMIX -------------------------------------
# raw, sku, name, category, spec, pack override, note, geometry override (None = raw), extra
TOMIX_ROWS_CURATED = [
    ("1021", "1011", "直轨 140mm（PC 枕木）", "straight", {"length": 140}, None, "", None),
    ("1022", "1012", "直轨 280mm（PC 枕木）", "straight", {"length": 280}, None, "", None),
    ("1023", "1013", "直轨 72.5mm（PC 枕木）", "straight", {"length": 72.5}, None, "", None),
    ("1024", "1014", "直轨 70mm（PC 枕木）", "straight", {"length": 70}, None, "", None),
    ("1025", "1015", "直轨 99mm（PC 枕木）", "straight", {"length": 99}, None, "", None),
    ("1026", "1016", "直轨 158.5mm（PC 枕木）", "straight", {"length": 158.5}, None, "", None),
    ("1099A", "1098", "端数直轨 18.5mm（PC 枕木）", "straight", {"length": 18.5}, 4, "1098 套装含 18.5mm ×4 与 33mm ×4。", None),
    ("1099B", "1098", "端数直轨 33mm（PC 枕木）", "straight", {"length": 33}, 4, "1098 套装含 18.5mm ×4 与 33mm ×4。", None),
    ("1021", "1801", "直轨 140mm（木枕）", "straight", {"length": 140}, None, "标准木枕外观。", None),
    ("1022", "1802", "直轨 280mm（木枕）", "straight", {"length": 280}, None, "标准木枕外观。", None),
    ("1023", "1803", "直轨 72.5mm（木枕）", "straight", {"length": 72.5}, None, "标准木枕外观。", None),
    ("1024", "1804", "直轨 70mm（木枕）", "straight", {"length": 70}, None, "标准木枕外观。", None),
    ("1025", "1805", "直轨 99mm（木枕）", "straight", {"length": 99}, None, "标准木枕外观。", None),
    ("1026", "1806", "直轨 158.5mm（木枕）", "straight", {"length": 158.5}, None, "标准木枕外观。", None),
    ("1526", "1526", "可调直轨 70–90mm（PC）", "special", {"length": 70}, None, "70–90mm 长度可调；模型按 70mm 展示，实际以实物调整。", None),
    (None, "1529", "接续直轨 35mm（木枕）", "straight", {"length": 35}, None, "换装连接件后可与其他品牌轨道衔接；长度为 35mm。", straight_geom(35)),
    (None, "1530", "接续直轨 35mm（PC 枕木）", "straight", {"length": 35}, None, "换装连接件后可与其他品牌轨道衔接；长度为 35mm。", straight_geom(35)),
    ("1521", "1521", "磁力脱钩轨 70mm", "special", {"length": 70}, None, "用于 TOMIX 磁力车钩自动脱钩。", None),
    ("1523", "1523", "复轨器轨 140mm", "special", {"length": 140}, None, "带复轨器（Rerailer）的直轨，木枕外观。", None),
    ("1524", "1524", "复轨器轨 140mm（PC 枕木）", "special", {"length": 140}, None, "带复轨器的 PC 枕木直轨。", None),
    ("1671", "1671", "绝缘间隙轨 70mm", "special", {"length": 70}, None, "中央带绝缘间隙，用于分区/反向区段。", None),
    ("1421", "1421", "车挡 111mm", "buffer", {"length": 111}, None, "经典钢架车挡。", None),
    ("1423", "1423", "LED 车挡 49mm", "buffer", {"length": 49}, None, "带缓冲器与 LED 停止标志的短车挡。", None),
    # curves
    ("1121", "1191", "弯轨 R280-45°（PC 枕木）", "curve", {"radius": 280, "angle": 45}, None, "", None),
    ("1122", "1192", "弯轨 R317-45°（PC 枕木）", "curve", {"radius": 317, "angle": 45}, None, "", None),
    ("1123", "1193", "弯轨 R541-15°（PC 枕木）", "curve", {"radius": 541, "angle": 15}, None, "与 541-15° 道岔配合形成 37mm 复线间距。", None),
    ("1124", "1194", "弯轨 R280-15°（PC 枕木）", "curve", {"radius": 280, "angle": 15}, None, "", None),
    ("1125", "1195", "弯轨 R243-45°（PC 枕木）", "curve", {"radius": 243, "angle": 45}, None, "", None),
    ("1126", "1196", "弯轨 R354-45°（PC 枕木）", "curve", {"radius": 354, "angle": 45}, None, "", None),
    ("1127", "1197", "弯轨 R317-15°（PC 枕木）", "curve", {"radius": 317, "angle": 15}, None, "", None),
    ("1128", "1198", "弯轨 R391-45°（PC 枕木）", "curve", {"radius": 391, "angle": 45}, None, "", None),
    (None, "1199", "弯轨 R541-7.5°（PC 枕木）", "curve", {"radius": 541, "angle": 7.5}, None, "", curve_geom(541, 7.5)),
    ("1150", "1190", "弯轨 R605-10°（PC 枕木）", "curve", {"radius": 605, "angle": 10}, None, "", None),
    ("1121", "1851", "弯轨 R280-45°（木枕）", "curve", {"radius": 280, "angle": 45}, None, "标准木枕外观。", None),
    ("1122", "1852", "弯轨 R317-45°（木枕）", "curve", {"radius": 317, "angle": 45}, None, "标准木枕外观。", None),
    ("1125", "1855", "弯轨 R243-45°（木枕）", "curve", {"radius": 243, "angle": 45}, None, "标准木枕外观。", None),
    ("1126", "1856", "弯轨 R354-45°（木枕）", "curve", {"radius": 354, "angle": 45}, None, "标准木枕外观。", None),
    ("1128", "1858", "弯轨 R391-45°（木枕）", "curve", {"radius": 391, "angle": 45}, None, "标准木枕外观。", None),
    ("1143", "1863", "弯轨 R243-15°（PC 枕木）", "curve", {"radius": 243, "angle": 15}, None, "", None),
    ("1144", "1864", "弯轨 R354-15°（PC 枕木）", "curve", {"radius": 354, "angle": 15}, None, "", None),
    ("1145", "1865", "弯轨 R391-15°（PC 枕木）", "curve", {"radius": 391, "angle": 15}, None, "", None),
    ("1150", "1870", "弯轨 R605-10°（木枕）", "curve", {"radius": 605, "angle": 10}, None, "标准木枕外观。", None),
    ("1112A", "1112", "迷你弯轨 R140-30°（木枕）", "curve", {"radius": 140, "angle": 30}, 2, "1112 套装含 30° ×2 与 60° ×2；小半径，长车通过性有限。", None),
    ("1112B", "1112", "迷你弯轨 R140-60°（木枕）", "curve", {"radius": 140, "angle": 60}, 2, "1112 套装含 30° ×2 与 60° ×2；小半径，长车通过性有限。", None),
    ("1113A", "1113", "迷你弯轨 R177-30°（木枕）", "curve", {"radius": 177, "angle": 30}, 2, "1113 套装含 30° ×2 与 60° ×2；小半径，长车通过性有限。", None),
    ("1113B", "1113", "迷你弯轨 R177-60°（木枕）", "curve", {"radius": 177, "angle": 60}, 2, "1113 套装含 30° ×2 与 60° ×2；小半径，长车通过性有限。", None),
    # turnouts
    ("1209", "1225", "右开手动道岔 541-15°", "turnout", {"length": 140, "radius": 541, "angle": 15, "hand": "right", "extra": "手动"}, None, "手动道岔，可加装驱动单元；与 C541-15 配合形成 37mm 复线间距。", None),
    ("1210", "1226", "左开手动道岔 541-15°", "turnout", {"length": 140, "radius": 541, "angle": 15, "hand": "left", "extra": "手动"}, None, "手动道岔，可加装驱动单元；与 C541-15 配合形成 37mm 复线间距。", None),
    ("1241/81", "1271", "右开电动道岔 541-15°", "turnout", {"length": 140, "radius": 541, "angle": 15, "hand": "right", "extra": "电动"}, None, "电动 · 完全选择式；与 C541-15 配合形成 37mm 复线间距。", None),
    ("1242/82", "1272", "左开电动道岔 541-15°", "turnout", {"length": 140, "radius": 541, "angle": 15, "hand": "left", "extra": "电动"}, None, "电动 · 完全选择式；与 C541-15 配合形成 37mm 复线间距。", None),
    ("1243", "1273", "右开电动道岔 280-30°", "turnout", {"length": 140, "radius": 280, "angle": 30, "hand": "right", "extra": "电动"}, None, "电动 · 完全选择式；岔线 R280-30°。", None),
    ("1244", "1274", "左开电动道岔 280-30°", "turnout", {"length": 140, "radius": 280, "angle": 30, "hand": "left", "extra": "电动"}, None, "电动 · 完全选择式；岔线 R280-30°。", None),
    ("1231", "1231", "迷你右开道岔 140-30°", "turnout", {"length": 70, "radius": 140, "angle": 30, "hand": "right", "extra": "迷你电动"}, None, "小半径迷你道岔，仅适合可过 R140 的短车。", None),
    ("1232", "1232", "迷你左开道岔 140-30°", "turnout", {"length": 70, "radius": 140, "angle": 30, "hand": "left", "extra": "迷你电动"}, None, "小半径迷你道岔，仅适合可过 R140 的短车。", None),
    ("1240", "1240", "Y 型电动道岔 280-15°", "turnout", {"length": 72.5, "radius": 280, "angle": 15, "hand": "wye", "extra": "Y 型电动"}, None, "两侧各 15° 分岔的 Y 型道岔。", None),
    ("1245", "1245", "右向双滑轨 140-15°", "turnout", {"length": 140, "angle": 15, "hand": "right", "trackCount": 2, "extra": "双滑轨"}, None, "双滑轨（Double Slip）道岔，可直行或换线；电动。", None),
    ("1246", "1246", "左向双滑轨 140-15°", "turnout", {"length": 140, "angle": 15, "hand": "left", "trackCount": 2, "extra": "双滑轨"}, None, "双滑轨（Double Slip）道岔，可直行或换线；电动。", None),
    ("1247", "1247", "复线双渡线 280mm", "crossing", {"length": 280, "trackCount": 2, "extra": "复线双渡线"}, None, "复线中心距 37mm 的双渡线；道岔几何较复杂，可先用示例验证再修改。", None),
    ("1261", "1261", "三向道岔 541/280-15°（先右后左）", "turnout", {"length": 140, "radius": 541, "angle": 15, "extra": "三向电动"}, None, "三向道岔：直行 + 两侧 15° 分岔；官方分支为 R541/R280 复合曲线，XTrackCAD 仅给出对称端点，建议接 C541-15 组合；电动。", None),
    ("1262", "1262", "三向道岔 541/280-15°（先左后右）", "turnout", {"length": 140, "radius": 541, "angle": 15, "extra": "三向电动"}, None, "三向道岔：直行 + 两侧 15° 分岔；官方分支为 R541/R280 复合曲线，XTrackCAD 仅给出对称端点，建议接 C541-15 组合；电动。", None),
    (None, "1278", "右开曲线道岔 R317/280-45°", "turnout", {"length": 249, "radius": 317, "angle": 45, "hand": "right", "extra": "曲线道岔"}, None, "外 R317 / 内 R280，两出口同向 45°；按官方名义规格重建，为近似几何，实际分段与过渡请以实物校准。", curved_turnout_geom(317, 280, 45, "right")),
    (None, "1279", "左开曲线道岔 R317/280-45°", "turnout", {"length": 249, "radius": 317, "angle": 45, "hand": "left", "extra": "曲线道岔"}, None, "外 R317 / 内 R280，两出口同向 45°；按官方名义规格重建，为近似几何，实际分段与过渡请以实物校准。", curved_turnout_geom(317, 280, 45, "left")),
    # crossings
    ("1321", "1321", "X 交叉轨 30° 72.5mm", "crossing", {"length": 72.5, "angle": 30, "extra": "X 交叉"}, None, "30° 菱形交叉，可与 280-30° 道岔组合。", None),
    ("1322", "1322", "交叉轨 15° 140mm（右向）", "crossing", {"length": 140, "angle": 15, "hand": "right", "extra": "X 交叉"}, None, "15° 交叉，右向。", None),
    ("1333", "1323", "交叉轨 15° 140mm（左向）", "crossing", {"length": 140, "angle": 15, "hand": "left", "extra": "X 交叉"}, None, "15° 交叉，左向。", None),
    ("1324", "1324", "90° 交叉轨 37mm", "crossing", {"length": 37, "angle": 90, "extra": "X 交叉"}, None, "90° 直角交叉，含辅助轨。", None),
    # double track
    (None, "1811", "复线直轨 DS140", "straight", {"length": 140, "trackCount": 2, "extra": "复线"}, None, "复线直轨，中心距 37mm；可作地面或配合桥脚作高架。", double_straight_geom(140, 37)),
    (None, "1812", "复线直轨 DS280", "straight", {"length": 280, "trackCount": 2, "extra": "复线"}, None, "复线直轨，中心距 37mm；可作地面或配合桥脚作高架。", double_straight_geom(280, 37)),
    (None, "1881", "复线弯轨 DC317/280-45°", "curve", {"length": 249, "radius": 317, "angle": 45, "trackCount": 2, "extra": "复线"}, None, "外 R317 / 内 R280，中心距 37mm；可作地面或配合桥脚作高架。", double_curve_geom(317, 45, 37)),
    (None, "1882", "复线弯轨 DC391/354-45°", "curve", {"length": 307, "radius": 391, "angle": 45, "trackCount": 2, "extra": "复线"}, None, "外 R391 / 内 R354，中心距 37mm。", double_curve_geom(391, 45, 37)),
    (None, "1883", "复线弯轨 DC465/428-45°", "curve", {"length": 365, "radius": 465, "angle": 45, "trackCount": 2, "extra": "复线"}, None, "外 R465 / 内 R428，中心距 37mm。", double_curve_geom(465, 45, 37)),
    # high bridge (single)
    (None, "1821", "高架直轨 HS140（PC 枕木）", "viaduct", {"length": 140, "extra": "高架"}, None, "带高架桥面的单线直轨；需配桥脚使用。", straight_geom(140)),
    (None, "1822", "高架直轨 HS280（PC 枕木）", "viaduct", {"length": 280, "extra": "高架"}, None, "带高架桥面的单线直轨；需配桥脚使用。", straight_geom(280)),
    (None, "1825", "高架直轨 HS99（PC 枕木）", "viaduct", {"length": 99, "extra": "高架"}, None, "带高架桥面的单线直轨；需配桥脚使用。", straight_geom(99)),
    (None, "1826", "高架直轨 HS158.5（PC 枕木）", "viaduct", {"length": 158.5, "extra": "高架"}, None, "带高架桥面的单线直轨；需配桥脚使用。", straight_geom(158.5)),
    (None, "1871", "高架弯轨 HC280-45°（PC 枕木）", "viaduct", {"length": 220, "radius": 280, "angle": 45, "extra": "高架"}, None, "带高架桥面的单线弯轨；需配桥脚使用。", curve_geom(280, 45)),
    (None, "1872", "高架弯轨 HC317-45°（PC 枕木）", "viaduct", {"length": 249, "radius": 317, "angle": 45, "extra": "高架"}, None, "带高架桥面的单线弯轨；需配桥脚使用。", curve_geom(317, 45)),
    (None, "1873", "高架弯轨 HC243-45°（PC 枕木）", "viaduct", {"length": 191, "radius": 243, "angle": 45, "extra": "高架"}, None, "带高架桥面的单线弯轨；需配桥脚使用。", curve_geom(243, 45)),
    (None, "1874", "高架弯轨 HC354-45°（PC 枕木）", "viaduct", {"length": 278, "radius": 354, "angle": 45, "extra": "高架"}, None, "带高架桥面的单线弯轨；需配桥脚使用。", curve_geom(354, 45)),
    (None, "1875", "高架弯轨 HC391-45°（PC 枕木）", "viaduct", {"length": 307, "radius": 391, "angle": 45, "extra": "高架"}, None, "带高架桥面的单线弯轨；需配桥脚使用。", curve_geom(391, 45)),
    (None, "1876", "高架弯轨 HC541-15°（PC 枕木）", "viaduct", {"length": 142, "radius": 541, "angle": 15, "extra": "高架"}, None, "带高架桥面的单线弯轨；需配桥脚使用。", curve_geom(541, 15)),
]

TOMIX_PIECES_BY_SKU: dict[str, dict] = {}

for raw_code, sku, name, cat, spec, pack_override, note, geom_override in TOMIX_ROWS_CURATED:
    per_piece, pack_official, jpy = tomix_price(sku)
    pack = pack_override if pack_override is not None else pack_official
    if geom_override is not None:
        geom = geom_override
    elif raw_code is not None:
        geom = raw_geometry("tomix", raw_code)
    else:
        raise ValueError(f"no geometry for TOMIX {sku}")
    if sku == "1247":
        # XTP stores the second track at y=-37; unify with the 0/+37 baseline used
        # by the other TOMIX double-track pieces (DS/DC, 1811/1881 etc.).
        geom = reflect_geometry(geom)
    geom = copy.deepcopy(geom)
    # dedupe exact segments
    seen = []
    segs = []
    for s in geom["segments"]:
        key = json.dumps(s)
        if key not in seen:
            seen.append(key)
            segs.append(s)
    geom["segments"] = segs
    suffix = ""
    if sku == "1098":
        suffix = "-" + ("18-5" if "18.5" in name else "33")
    elif sku in ("1112", "1113"):
        suffix = "-" + ("30" if "30" in name else "60")
    pid = "tomix-" + slug(sku) + suffix
    note_full = note
    if raw_code is None and geom_override is not None and sku not in ("1529", "1530", "1811", "1812", "1881", "1882", "1883", "1821", "1822", "1825", "1826", "1871", "1872", "1873", "1874", "1875", "1876", "1199"):
        note_full = (note + " ").strip() if note else ""
    add_piece(
        id=pid, brand="tomix", code=sku, name=name, category=cat, spec=spec,
        geometry=geom, price=per_piece, pack=pack, price_note=TOMIX_PRICE_NOTE,
        confidence="high" if sku not in ("1278", "1279") else "medium", spec_note=note_full,
        double_track=bool(spec.get("trackCount", 1) > 1), tags="Fine Track",
        source=f"https://www.tomytec.co.jp/tomix/products/n/{sku}.html",
    )
    TOMIX_PIECES_BY_SKU[sku] = PIECES[-1]

# ------------------------------- 长鸣 --------------------------------------
# Self-developed pieces (60061 starter set)
add_piece(
    id="changming-l280-pc", brand="changming", code="L280-PC(F)", name="直轨 280mm（PC 水泥枕）",
    category="straight", spec={"length": 280}, geometry=straight_geom(280),
    price=None, pack=1,
    price_note="仅随 60061 入门套装发售（¥258，含控制器/电源/上轨器）；无单节价",
    confidence="high", spec_note="长鸣 60061 入门套装内含 4 根；水泥枕、锁扣与 TOMIX 兼容。",
    product_line="长鸣自研", line_badge="自研", tags="L280 PC 水泥枕",
)
PIECES[-1].update({"bundle": "60061 入门套装", "bundlePrice": 258, "bundleNote": "含控制器、电源、上轨器；轨道为 L280 ×4 + C317-45 ×8"})
add_piece(
    id="changming-c317-45-pc", brand="changming", code="C317-45-PC(F)", name="弯轨 R317-45°（PC 水泥枕）",
    category="curve", spec={"radius": 317, "angle": 45}, geometry=curve_geom(317, 45),
    price=None, pack=1,
    price_note="仅随 60061 入门套装发售（¥258，含控制器/电源/上轨器）；无单节价",
    confidence="high", spec_note="长鸣 60061 入门套装内含 8 根；与 TOMIX C317-45-PC 同规格、锁扣兼容。",
    product_line="长鸣自研", line_badge="自研", tags="C317 PC 水泥枕",
)
PIECES[-1].update({"bundle": "60061 入门套装", "bundlePrice": 258, "bundleNote": "含控制器、电源、上轨器；轨道为 L280 ×4 + C317-45 ×8"})

CHANGMING_CHANNEL_SKUS = ["1011", "1012", "1191", "1192", "1195", "1196", "1198", "1856", "1271", "1272", "1273", "1274", "1240", "1421", "1321"]
CHANNEL_PRICE_OVERRIDES = {
    "1192": (17.0, "长鸣渠道淘宝列表价约 ¥17/节（支数未完全确认，可能为单节）", 1),
    "1273": (158.0, "长鸣渠道淘宝列表价 ¥158/个", 1),
    "1274": (158.0, "长鸣渠道淘宝列表价 ¥158/个", 1),
    "1856": (14.8, "长鸣渠道 4 根 ¥59，折合约 ¥14.8/节", 4),
}
for sku in CHANGMING_CHANNEL_SKUS:
    src = TOMIX_PIECES_BY_SKU.get(sku)
    if not src:
        raise KeyError(f"changming channel SKU missing: {sku}")
    p = copy.deepcopy(src)
    p["id"] = "changming-tm-" + slug(sku)
    p["brand"] = "changming"
    p["productLine"] = "长鸣渠道 TOMIX"
    p["lineBadge"] = "渠道 TOMIX"
    note = "长鸣官方渠道经销的 TOMIX 轨道（非长鸣自产）。"
    if p.get("specNote"):
        note += " " + p["specNote"]
    p["specNote"] = note
    p["source"] = src.get("source", "")
    p["tags"] = "长鸣渠道 TOMIX 经销"
    if sku in CHANNEL_PRICE_OVERRIDES:
        price, price_note, pack = CHANNEL_PRICE_OVERRIDES[sku]
        p["price"] = price
        p["priceNote"] = price_note
        p["pack"] = pack
    PIECES.append(p)

# ------------------------------- 奶霸 --------------------------------------
NAIBA = json.loads((DATA / "naiba.json").read_text(encoding="utf-8"))
NAIBA_BY_CODE = {p["code"]: p for p in NAIBA["pieces"]}
NAIBA_INCLUDE = ["NB-S280", "NB-S140", "NB-C350-30", "NB-C390-30", "NB-T10-L", "NB-T10-R", "NB-X20", "NB-FEED280", "NB-FLEX1000", "NB-FLEX1500"]
NAIBA_NAMES = {
    "NB-S280": "直轨 280mm",
    "NB-S140": "短直轨 140mm（TOMIX 过渡用）",
    "NB-C350-30": "弯轨 R350-30°",
    "NB-C390-30": "弯轨 R390-30°",
    "NB-T10-L": "左开道岔 10°",
    "NB-T10-R": "右开道岔 10°",
    "NB-X20": "X 交叉 20°",
    "NB-FEED280": "取电轨 280mm",
    "NB-FLEX1000": "可弯曲轨 1000mm（code 80 白铜）",
    "NB-FLEX1500": "可弯曲轨 1500mm（code 80 白铜）",
}
NAIBA_CAT = {"NB-S280": "straight", "NB-S140": "straight", "NB-C350-30": "curve", "NB-C390-30": "curve",
             "NB-T10-L": "turnout", "NB-T10-R": "turnout", "NB-X20": "crossing", "NB-FEED280": "special",
             "NB-FLEX1000": "flex", "NB-FLEX1500": "flex"}
NAIBA_SPEC = {
    "NB-S280": {"length": 280},
    "NB-S140": {"length": 140},
    "NB-C350-30": {"radius": 350, "angle": 30},
    "NB-C390-30": {"radius": 390, "angle": 30},
    "NB-T10-L": {"length": 180, "angle": 10, "hand": "left", "extra": "近似几何"},
    "NB-T10-R": {"length": 180, "angle": 10, "hand": "right", "extra": "近似几何"},
    "NB-X20": {"length": 200, "angle": 20, "extra": "近似几何"},
    "NB-FEED280": {"length": 280, "extra": "取电"},
    "NB-FLEX1000": {"length": 1000, "extra": "可弯曲"},
    "NB-FLEX1500": {"length": 1500, "extra": "可弯曲"},
}
NAIBA_NOTE = {
    "NB-S280": "店铺标题为 280mm 直轨；水泥枕裸轨、无整体路基。与 TOMIX S280 等长但接口不直接兼容。",
    "NB-S140": "店铺称可作连接 TOMIX 的过渡短直轨；是否带 TOMIX 卡扣待实物确认。",
    "NB-C350-30": "每根 30°，12 根成整圆；半径按中心线 350mm。",
    "NB-C390-30": "每根 30°，12 根成整圆；玩家实拍与二手清单均见 390-30。",
    "NB-T10-L": "近似模型：岔线按 10° 直线、主线长 180mm，横向偏移约 31.25mm；实际道岔含导曲线与岔心，左右开/几何待实测。",
    "NB-T10-R": "近似模型：为 NB-T10-L 的镜像；实际几何与左右开待实测。",
    "NB-X20": "近似模型：对称 X，两条岔线各 ±10°、夹角 20°、总长暂取 200mm；实际长度/是否含直通线待实测。",
    "NB-FEED280": "280mm 直轨内集成取电模块/引线；店铺称线接头不兼容 TOMIX/KATO 控制器，玩家有改接案例。",
    "NB-FLEX1000": "按 1000mm 直线示意；实际可自由弯曲、裁剪，无整体路基，需自备道床。",
    "NB-FLEX1500": "按 1500mm 直线示意；实际可自由弯曲、裁剪，价格待核实。",
}
NAIBA_CONF = {"NB-S280": "high", "NB-S140": "medium", "NB-C350-30": "high", "NB-C390-30": "high",
              "NB-T10-L": "low", "NB-T10-R": "low", "NB-X20": "low", "NB-FEED280": "medium",
              "NB-FLEX1000": "high", "NB-FLEX1500": "medium"}
for code in NAIBA_INCLUDE:
    src = NAIBA_BY_CODE[code]
    g = src.get("geometry") or {}
    if code in ("NB-T10-L", "NB-T10-R", "NB-X20"):
        geom = {"ports": copy.deepcopy(g["connectors"]), "segments": copy.deepcopy(g["segments"])}
    elif code == "NB-C350-30":
        geom = curve_geom(350, 30)
    elif code == "NB-C390-30":
        geom = curve_geom(390, 30)
    elif code == "NB-FLEX1000":
        geom = straight_geom(1000)
    elif code == "NB-FLEX1500":
        geom = straight_geom(1500)
    else:
        geom = straight_geom(float(g.get("length", NAIBA_SPEC[code]["length"])))
    add_piece(
        id="naiba-" + slug(code), brand="naiba", code=code, name=NAIBA_NAMES[code],
        category=NAIBA_CAT[code], spec=NAIBA_SPEC[code], geometry=geom,
        price=src.get("priceCny"), pack=1,
        price_note="淘宝店铺标价快照（2026-12-27，人民币，未含运费）" if src.get("priceCny") is not None else "价格待核实",
        confidence=NAIBA_CONF[code], spec_note=NAIBA_NOTE[code],
        product_line="花果山奶霸 · 水泥枕裸轨", line_badge="裸轨", bare=True,
        tags="裸轨 水泥枕 9mm",
        source="https://world.taobao.com/dianpu/560790247.htm",
    )

# order per brand (insertion order above is already curated; assign sequential)
order_counters: dict[str, int] = {}
for p in PIECES:
    order_counters[p["brand"]] = order_counters.get(p["brand"], 0) + 1
    p["order"] = order_counters[p["brand"]]

# validation
ids = [p["id"] for p in PIECES]
assert len(ids) == len(set(ids)), "duplicate piece ids"
for p in PIECES:
    assert p["brand"] in {b["id"] for b in BRANDS}, p["id"]
    assert p["category"] in {"straight", "curve", "turnout", "crossing", "buffer", "special", "viaduct", "bridge", "flex", "accessory", "tram"}, p["id"]
    assert p["geometry"].get("ports"), p["id"]
    assert p["geometry"].get("segments"), p["id"]

# ---------------------------------------------------------------------------
# Assemble catalogue
# ---------------------------------------------------------------------------
CATALOG = {
    "meta": {
        "name": "N轨绘 · 轨道库",
        "version": "2026.12.27",
        "generatedAt": RESEARCH_DATE,
        "dataUpdated": RESEARCH_DATE,
        "scale": "N",
        "ratio": "1:160",
        "gaugeMm": 9,
        "intro": "本软件不是轨道厂商官方工具。轨道几何、型号与价格由公开资料整理，用于沙盘规划与预算估算；实际施工前请以实物、官方图纸和商家信息为准。",
        "notes": [
            "几何精度：直轨/弯轨按厂商标称长度、半径与角度；道岔与交叉端点大多来自 XTrackCAD 公开参数，个别为近似重建（已在单品说明中标注）。",
            "价格：仅作预算估算。KATO 部分为淘宝实价、其余按日本官方含税价折算；TOMIX 按官方含税定価折算（1 元 ≈ 24.22 日元）；长鸣自研轨道仅随 60061 套装发售（不折算单节价），渠道 TOMIX 与奶霸为公开标价或 TOMIX 定価折算。均不含运费、关税与优惠，且会随批次、汇率变动。",
            "兼容性：KATO 与 TOMIX 锁扣不同，不能直接卡接；长鸣 L/C 系列与 TOMIX 兼容；奶霸为裸轨 + 金属连接片，不能与 KATO/TOMIX 直接卡接。软件允许手动混排并给出接缝提示，但不会自动阻止。",
            "本工具只处理平面几何与物料；未模拟轨道高度/路基厚度、电控与分区、道岔转辙方向、坡度与高架高度、车辆限界与碰撞。",
            "长鸣：自研 N 轨道目前仅确认 L280-PC(F) 与 C317-45-PC(F) 两型，仅随 60061 入门套装（¥258，含控制器/电源/上轨器）发售；其余为长鸣渠道经销的 TOMIX 轨道，已单独标注“渠道 TOMIX”，非长鸣自产。",
            "奶霸：10° 道岔与 20° X 交叉几何为基于公开描述的近似模型，需实测校准；未收录车挡、高架、桥梁等未确认单品；NB-* 编号为编辑用编号，非厂家型号。",
            "所有品牌与型号商标归各厂商所有；本工具与 KATO、TOMIX、中车长鸣、花果山奶霸均无关联。",
        ],
        "attribution": "轨道几何数据：KATO / TOMIX 部分来自 XTrackCAD 开源参数库（Dwyane Ward、Dave Bullis 及贡献者，GPL-2.0-or-later），经 simple-track 转换与整理；TOMIX 产品与价格来自 TOMIX 官方公开目录（2026-12 快照）；长鸣、奶霸规格与价格来自官方公众号、淘宝店铺与玩家公开资料。数据与代码以 GPL-2.0-or-later 发布，详见 docs/DATA_SOURCES.md 与 LICENSE。",
    },
    "brands": BRANDS,
    "brandCompat": BRAND_COMPAT,
    "pieces": PIECES,
}

OUT_JSON.write_text(json.dumps(CATALOG, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
OUT_JS.write_text("/* 自动生成：tools/build_catalog.py — 请勿手工编辑 */\nwindow.NG_CATALOG = " + json.dumps(CATALOG, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")

from collections import Counter
print("pieces:", len(PIECES), dict(Counter(p["brand"] for p in PIECES)))
print("categories:", dict(Counter(p["category"] for p in PIECES)))
print("wrote", OUT_JS, OUT_JS.stat().st_size, "bytes")
