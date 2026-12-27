# 第三方组件与数据许可说明

**N轨绘 · N-Gauge Layout Studio**  
Copyright (C) 2026 Yih亦华 · 版权所有：Yih亦华

N轨绘 自身代码与整理后的数据以 **GPL-2.0-or-later** 发布（见 `LICENSE`）。以下列出主要的第三方来源与组件；完整的 Electron / Chromium 许可文本随打包目录提供（`LICENSE`、`LICENSES.chromium.html`），开发依赖的许可随 `node_modules` 安装。

## 1. 轨道几何与数据

### XTrackCAD 参数库

- **项目**：XTrackCAD（<https://sourceforge.net/projects/xtrkcad-fork/>）
- **使用内容**：`N-Kato Track and Structures.xtp`、`N-Tomix Track.xtp` 中的轨道端点、弧线与道岔/交叉/复线/高架几何。
- **作者/贡献者**：Dwyane Ward、Dave Bullis 及 XTrackCAD 贡献者。
- **许可**：GPL-2.0-or-later。
- **说明**：本应用将参数转换为平面几何，并对 KATO 20-240/241 左右、20-210/230/544 复线基准、20-182/184/545 左件等进行了核对/修正。相关修正记录见 `docs/DATA_SOURCES.md` 与 `docs/research/`。

### simple-track

- **项目**：simple-track（<https://github.com/mikehellyer/simple-track>）
- **作者**：Mike Hellyer。
- **使用内容**：KATO N Unitrack JSON 库（XTrackCAD 参数转换与标准弯轨补充）及参数解析思路。
- **许可**：GPL-2.0-or-later。
- **说明**：本项目的 KATO 原始几何以 simple-track 的 `kato-n-unitrack.json` 为起点，再转换为 y 向下并叠加调研修正。

### RailStudio

- **项目**：RailStudio（<https://github.com/LihaoDing7836/RailStudio>）
- **使用内容**：TOMIX 商品目录对照、曲线道岔修正说明、SKU 映射参考（未直接复制其源代码）。
- **许可**：以其仓库声明为准；仅作调研参考与事实核对。

### 厂商与公开资料

- KATO 官方 Unitrack 产品站（<https://unitrack.katomodels.com/>）、KATO USA Unitrack Catalog、KATO 官方库存/价格表；
- TOMIX 官方产品检索/产品清单（<https://www.tomytec.co.jp/tomix/products/>）；
- 中车长鸣官方公众号、官方说明书、淘宝/京东官方渠道、JNS Forum、什么值得买、小红书、B 站等公开开箱/实测；
- 花果山奶霸淘宝店铺（店铺 ID 560790247）、什么值得买、B 站、小红书、二手清单等公开信息。

上述信息仅用于整理轨道规格、参考价格与兼容性说明；商标与产品资料归各自权利人所有。本软件为非官方独立项目，与 KATO、TOMIX、中车长鸣、花果山奶霸无关联、未获背书。价格仅作预算参考，不构成报价。

## 2. 运行时与构建组件

| 组件 | 版本 | 许可 | 用途 |
|---|---|---|---|
| Electron | 45.8.2 | MIT | 桌面外壳（运行时） |
| Chromium / Node.js | Electron 内置 | BSD-style / MIT 等 | Electron 运行时 |
| @electron/packager | 20.3.1 | BSD-2-Clause | 打包 Windows 便携版（开发依赖） |
| playwright-core | 1.66.1 | Apache-2.0 | 浏览器端到端测试（仅开发依赖，不随应用运行） |
| Pillow（构建脚本使用） | 本机环境 | HPND | 生成应用图标（仅构建时；不随应用分发） |
| Python | 3.x | PSF | 构建轨道库/打包脚本（仅构建时） |

Electron 打包目录中的 `LICENSE` 与 `LICENSES.chromium.html` 包含 Electron/Chromium 及其第三方组件的完整许可文本。`@electron/packager` 与 `playwright-core` 仅用于开发与打包，不包含在最终应用的 `app.asar` 中。

## 3. 字体与图形

- 界面使用操作系统自带字体（Microsoft YaHei UI、Segoe UI、Georgia 等），未随应用分发字体文件。
- 应用图标为本项目使用 Pillow 绘制的原创图形（`tools/make_icon.py`）。
- 界面中的轨道、底板、标尺、按钮与图标均为本项目绘制/编写的 SVG 与 Canvas 图形；除上述数据来源外，未使用第三方图片素材。

## 4. GPL 合规说明

- 本项目以 GPL-2.0-or-later 发布，完整源码位于交付目录（`index.html`、`styles.css`、`js/`、`electron/`、`tools/`、`tests/`、`docs/` 等），并随应用提供 `LICENSE`（GPL-2.0 全文）。
- 若你分发本应用的修改版，请同样以 GPL-2.0-or-later 提供源码，并保留本说明与 `docs/DATA_SOURCES.md` 中的署名。
- 商业使用、闭源分发或需要其他许可安排时，请自行评估并联系相关数据/组件权利人；轨道品牌与数据权利归各厂商/作者所有。
