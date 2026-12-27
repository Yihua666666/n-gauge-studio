#!/usr/bin/env python3
"""Create the distributable zips from dist/N轨绘-win32-x64 and the web build.

Outputs:
  dist/N轨绘-1.2.1-win32-x64-portable.zip
  dist/N轨绘-1.2.1-网页版.zip
Copies both to the workspace root as a convenience.
"""
from __future__ import annotations

import hashlib
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
VERSION = "1.2.1"
APP_DIR = DIST / "N轨绘-win32-x64"
PORTABLE_ZIP = DIST / f"N轨绘-{VERSION}-win32-x64-portable.zip"
WEB_ZIP = DIST / f"N轨绘-{VERSION}-网页版.zip"
WORKSPACE = ROOT.parent

EXCLUDE_NAMES = {".DS_Store", "Thumbs.db", "desktop.ini"}


def add_file(zf: zipfile.ZipFile, src: Path, arcname: str) -> None:
    zf.write(src, arcname)


def make_portable() -> None:
    if not APP_DIR.exists():
        raise SystemExit("missing " + str(APP_DIR))
    top = f"N轨绘-{VERSION}-win32-x64"
    with zipfile.ZipFile(PORTABLE_ZIP, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for f in sorted(APP_DIR.rglob("*")):
            if f.is_dir() or f.name in EXCLUDE_NAMES:
                continue
            if "data" in f.relative_to(APP_DIR).parts:
                continue
            add_file(zf, f, top + "/" + f.relative_to(APP_DIR).as_posix())


def make_web() -> None:
    top = f"N轨绘-{VERSION}-网页版"
    files: list[Path] = []
    for name in ["index.html", "styles.css", "README.md", "LICENSE", "THIRD_PARTY_NOTICES.md"]:
        p = ROOT / name
        if p.exists():
            files.append(p)
    for sub in ["js", "assets", "docs"]:
        base = ROOT / sub
        if base.exists():
            files += [f for f in base.rglob("*") if f.is_file() and f.name not in EXCLUDE_NAMES]
    with zipfile.ZipFile(WEB_ZIP, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for f in sorted(files):
            add_file(zf, f, top + "/" + f.relative_to(ROOT).as_posix())
        # A short README at the zip root for first-time users.
        readme = """# N轨绘 网页版

1. 解压到普通目录（如 D:\\N轨绘网页版\\）。
2. 双击 index.html，用 Chrome 或 Edge 打开。
3. 完全离线；保存/导出为浏览器下载，打开方案用文件选择框；打印/PDF 会打开系统打印对话框。
4. 更多说明见 使用说明.md（即 README.md）。

桌面版功能更完整（原生文件对话框、直接保存 PDF），建议优先使用桌面便携版。
"""
        zf.writestr(top + "/使用说明-先读我.txt", readme.encode("utf-8"))


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    make_portable()
    make_web()
    lines = []
    for z in [PORTABLE_ZIP, WEB_ZIP]:
        digest = sha256(z)
        lines.append(f"{digest}  {z.name}")
        shutil.copy2(z, WORKSPACE / z.name)
        print(f"{z.name}: {z.stat().st_size / 1024 / 1024:.1f} MB  sha256={digest}")
    (DIST / "SHA256SUMS.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
