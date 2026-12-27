'use strict';

/**
 * N轨绘 · Electron 外壳
 * 主进程只做窗口、文件对话框、自动保存、导出 PDF 与系统外链；
 * 所有设计逻辑都在本地静态页面中运行，无需联网。
 */
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');

const APP_NAME = 'N轨绘';
const APP_ID = 'com.ntrack.studio';
const APP_VERSION = '1.2.1';

function argValue(name) {
  const p = process.argv.find((a) => a.startsWith('--' + name + '='));
  return p ? p.slice(name.length + 3) : null;
}
const TEST_DIR = argValue('test-dir') ? path.resolve(argValue('test-dir')) : null;
const SMOKE_DIR = argValue('smoke') ? path.resolve(argValue('smoke')) : null;
const isDev = !app.isPackaged;
const isAutomation = Boolean(TEST_DIR || SMOKE_DIR);

app.setName(APP_NAME);
app.setAboutPanelOptions({
  applicationName: APP_NAME,
  applicationVersion: APP_VERSION,
  copyright: '版权所有：Yih亦华',
  credits: 'N 比例铁路沙盘设计器 · © 2026 Yih亦华',
});
if (TEST_DIR || SMOKE_DIR) {
  // 自动化测试时把用户数据隔离在测试目录
  try {
    const dir = TEST_DIR || SMOKE_DIR;
    fs.mkdirSync(dir, { recursive: true });
    app.setPath('userData', dir);
  } catch (err) { console.error('set userData failed', err); }
} else if (
  process.argv.includes('--portable') ||
  process.env.NTRACK_PORTABLE === '1' ||
  (app.isPackaged && fs.existsSync(path.join(path.dirname(app.getPath('exe')), 'portable.txt')))
) {
  try {
    const portableData = path.join(path.dirname(app.getPath('exe')), 'data');
    fs.mkdirSync(portableData, { recursive: true });
    app.setPath('userData', portableData);
  } catch (err) { console.error('portable userData failed', err); }
}

if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

let mainWindow = null;
let lock = true;
if (!isAutomation) {
  lock = app.requestSingleInstanceLock();
  if (!lock) app.quit();
  else {
    app.on('second-instance', () => {
      if (!mainWindow) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    });
  }
}

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

function iconPath() {
  const p = path.join(__dirname, '..', 'assets', 'icon.ico');
  return fs.existsSync(p) ? p : undefined;
}

function createWindow() {
  const work = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(1480, Math.max(1220, work.width - 80));
  const height = Math.min(940, Math.max(780, work.height - 80));
  const win = new BrowserWindow({
    width, height,
    minWidth: 1200, minHeight: 740,
    show: false,
    title: APP_NAME,
    backgroundColor: '#12271f',
    icon: iconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
      devTools: isDev || isAutomation,
    },
  });
  mainWindow = win;
  win.setMenuBarVisibility(false);
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => { if (!SMOKE_DIR) win.show(); });
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    }
  });
  win.loadFile(path.join(__dirname, '..', 'index.html'));
  if (SMOKE_DIR) runSmoke(win, SMOKE_DIR).catch((err) => {
    console.error('smoke failed', err);
    try { fs.writeFileSync(path.join(SMOKE_DIR, 'smoke-report.json'), JSON.stringify({ ok: false, error: String(err && err.stack || err) }, null, 2)); } catch (_) {}
    app.exit(1);
  });
  return win;
}

// ---------------------------------------------------------------------------
// Helper functions
// ---------------------------------------------------------------------------
function safeBaseName(name, fallback) {
  let base = String(name || fallback || 'file').replace(/[\\/:*?"<>|\r\n\t]/g, '_').trim();
  if (!base) base = fallback || 'file';
  return base;
}

function testPathFor(suggestedName, fallback) {
  if (!TEST_DIR && !SMOKE_DIR) return null;
  const dir = TEST_DIR || SMOKE_DIR;
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, safeBaseName(suggestedName, fallback));
}

function withTestDir(fn) {
  return async (event, opts = {}) => {
    if (!TEST_DIR && !SMOKE_DIR) return fn(event, opts, null);
    return fn(event, opts, TEST_DIR || SMOKE_DIR);
  };
}

async function writeFileAtomic(filePath, data) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.tmp-' + process.pid + '-' + Date.now();
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, filePath);
  return filePath;
}

async function htmlToPdf(html, filePath) {
  const tmpRoot = path.join(app.getPath('userData'), 'print-tmp');
  await fsp.mkdir(tmpRoot, { recursive: true });
  const tmpDir = await fsp.mkdtemp(path.join(tmpRoot, 'run-'));
  const htmlPath = path.join(tmpDir, 'print.html');
  await fsp.writeFile(htmlPath, html, 'utf8');
  const win = new BrowserWindow({
    show: false,
    width: 1200, height: 900,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  try {
    await win.loadFile(htmlPath);
    await new Promise((r) => setTimeout(r, 350));
    await win.webContents.executeJavaScript(
      'Promise.all(Array.from(document.images).map((img) => img.complete ? Promise.resolve() : new Promise((res) => { img.onload = img.onerror = res; }))).then(() => document.fonts && document.fonts.ready ? document.fonts.ready : null).catch(() => null)',
      true
    );
    await new Promise((r) => setTimeout(r, 250));
    const pdf = await win.webContents.printToPDF({
      landscape: true,
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      margins: { marginType: 'default' },
    });
    await writeFileAtomic(filePath, pdf);
    return pdf.length;
  } finally {
    try { win.destroy(); } catch (_) {}
    try { await fsp.rm(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
ipcMain.handle('app:info', () => ({
  appName: APP_NAME, version: APP_VERSION, isPackaged: app.isPackaged,
  platform: process.platform, arch: process.arch, electron: process.versions.electron,
  chrome: process.versions.chrome, node: process.versions.node,
  userData: app.getPath('userData'), exePath: app.getPath('exe'),
  testDir: TEST_DIR, smokeDir: SMOKE_DIR,
}));

ipcMain.handle('app:open-user-data', async () => {
  const dir = app.getPath('userData');
  const err = await shell.openPath(dir);
  return { dir, error: err || null };
});

ipcMain.handle('app:open-external', async (_event, url) => {
  if (!/^https?:\/\//i.test(String(url || ''))) return false;
  try { await shell.openExternal(String(url)); return true; } catch (_) { return false; }
});

ipcMain.handle('autosave:load', async () => {
  try {
    const p = path.join(app.getPath('userData'), 'autosave.json');
    if (!fs.existsSync(p)) return null;
    const content = await fsp.readFile(p, 'utf8');
    return { content };
  } catch (err) { console.error('autosave load', err); return null; }
});

ipcMain.handle('autosave:save', async (_event, content) => {
  try {
    if (typeof content !== 'string') return false;
    await writeFileAtomic(path.join(app.getPath('userData'), 'autosave.json'), content);
    return true;
  } catch (err) { console.error('autosave save', err); return false; }
});

ipcMain.handle('layout:save', async (event, opts = {}) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender);
    const json = String(opts.json || '');
    if (!json) throw new Error('空方案数据');
    let filePath = null;
    if (opts.filePath) {
      const safe = String(opts.filePath);
      const inTest = (TEST_DIR || SMOKE_DIR) && path.resolve(safe).startsWith(path.resolve(TEST_DIR || SMOKE_DIR) + path.sep);
      if (inTest || (!TEST_DIR && !SMOKE_DIR)) filePath = safe;
    }
    if (!filePath) {
      const auto = testPathFor(opts.suggestedName || '方案.nglayout.json', '方案.nglayout.json');
      if (auto) filePath = auto;
      else {
        const r = await dialog.showSaveDialog(win, {
          title: '保存方案',
          defaultPath: path.join(app.getPath('documents'), safeBaseName(opts.suggestedName || '未命名方案.nglayout.json')),
          filters: [{ name: 'N轨绘 方案 (*.nglayout.json)', extensions: ['nglayout.json', 'json'] }],
        });
        if (r.canceled || !r.filePath) return { canceled: true };
        filePath = r.filePath;
      }
    }
    await writeFileAtomic(filePath, json);
    return { canceled: false, path: filePath };
  } catch (err) {
    console.error('layout save', err);
    throw err;
  }
});

ipcMain.handle('layout:open', async (event) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender);
    let filePath = null;
    if (TEST_DIR || SMOKE_DIR) {
      const dir = TEST_DIR || SMOKE_DIR;
      const files = (await fsp.readdir(dir)).filter((f) => /\.(nglayout\.json|nglayout|json)$/i.test(f) && f !== 'autosave.json');
      const stats = [];
      for (const f of files) {
        try { stats.push({ f, t: (await fsp.stat(path.join(dir, f))).mtimeMs }); } catch (_) {}
      }
      stats.sort((a, b) => b.t - a.t);
      if (stats.length) filePath = path.join(dir, stats[0].f);
    }
    if (!filePath) {
      const r = await dialog.showOpenDialog(win, {
        title: '打开方案',
        properties: ['openFile'],
        filters: [{ name: 'N轨绘 方案 (*.nglayout.json, *.json)', extensions: ['json', 'nglayout'] }],
      });
      if (r.canceled || !r.filePaths.length) return { canceled: true };
      filePath = r.filePaths[0];
    }
    const stat = await fsp.stat(filePath);
    if (stat.size > 50 * 1024 * 1024) throw new Error('方案文件过大');
    const content = await fsp.readFile(filePath, 'utf8');
    return { canceled: false, path: filePath, name: path.basename(filePath), content };
  } catch (err) {
    console.error('layout open', err);
    throw err;
  }
});

ipcMain.handle('file:save-data', async (event, opts = {}) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender);
    const dataUrl = String(opts.dataUrl || '');
    const m = /^data:([^;]+);base64,(.*)$/s.exec(dataUrl);
    if (!m) throw new Error('无效的图片数据');
    const mime = m[1];
    const buf = Buffer.from(m[2], 'base64');
    const isPng = mime === 'image/png' || opts.kind === 'png';
    const ext = isPng ? 'png' : (mime.split('/')[1] || 'bin');
    let suggested = safeBaseName(opts.suggestedName || ('导出.' + ext));
    if (!suggested.toLowerCase().endsWith('.' + ext)) suggested += '.' + ext;
    let filePath = testPathFor(suggested, '导出.' + ext);
    if (!filePath) {
      const r = await dialog.showSaveDialog(win, {
        title: isPng ? '导出方案图纸 PNG' : '导出文件',
        defaultPath: path.join(app.getPath('pictures'), suggested),
        filters: isPng ? [{ name: 'PNG 图片', extensions: ['png'] }] : [{ name: '文件', extensions: [ext] }],
      });
      if (r.canceled || !r.filePath) return { canceled: true };
      filePath = r.filePath;
    }
    await writeFileAtomic(filePath, buf);
    return { canceled: false, path: filePath };
  } catch (err) {
    console.error('save data', err);
    throw err;
  }
});

ipcMain.handle('file:save-text', async (event, opts = {}) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender);
    const content = String(opts.content == null ? '' : opts.content);
    const kind = String(opts.kind || 'text');
    const isCsv = kind === 'csv' || /\.csv$/i.test(String(opts.suggestedName || ''));
    let suggested = safeBaseName(opts.suggestedName || (isCsv ? '物料清单.csv' : '导出.txt'));
    if (isCsv && !suggested.toLowerCase().endsWith('.csv')) suggested += '.csv';
    let filePath = testPathFor(suggested, isCsv ? '物料清单.csv' : '导出.txt');
    if (!filePath) {
      const r = await dialog.showSaveDialog(win, {
        title: isCsv ? '导出物料清单 CSV' : '导出文本',
        defaultPath: path.join(app.getPath('documents'), suggested),
        filters: isCsv ? [{ name: 'CSV 文件', extensions: ['csv'] }] : [{ name: '文本文件', extensions: ['txt'] }],
      });
      if (r.canceled || !r.filePath) return { canceled: true };
      filePath = r.filePath;
    }
    await writeFileAtomic(filePath, content, 'utf8');
    return { canceled: false, path: filePath };
  } catch (err) {
    console.error('save text', err);
    throw err;
  }
});

ipcMain.handle('pdf:export', async (event, opts = {}) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender);
    const html = String(opts.html || '');
    if (!html) throw new Error('缺少打印内容');
    let suggested = safeBaseName(opts.suggestedName || '方案图纸.pdf');
    if (!suggested.toLowerCase().endsWith('.pdf')) suggested += '.pdf';
    let filePath = testPathFor(suggested, '方案图纸.pdf');
    if (!filePath) {
      const r = await dialog.showSaveDialog(win, {
        title: '导出 PDF 图纸',
        defaultPath: path.join(app.getPath('documents'), suggested),
        filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
      });
      if (r.canceled || !r.filePath) return { canceled: true };
      filePath = r.filePath;
    }
    const bytes = await htmlToPdf(html, filePath);
    return { canceled: false, path: filePath, bytes };
  } catch (err) {
    console.error('pdf export', err);
    throw err;
  }
});

// ---------------------------------------------------------------------------
// Smoke test: launch packaged app, capture welcome + editor, exercise exports
// ---------------------------------------------------------------------------
function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function runSmoke(win, outDir) {
  await fsp.mkdir(outDir, { recursive: true });
  const report = { ok: false, startedAt: new Date().toISOString(), executable: process.execPath, appVersion: app.getVersion(), isPackaged: app.isPackaged };
  try {
    await new Promise((resolve, reject) => {
      if (!win.webContents.isLoading()) return resolve();
      win.webContents.once('did-finish-load', resolve);
      win.webContents.once('did-fail-load', (_e, code, desc) => reject(new Error('load failed ' + code + ' ' + desc)));
    });
    await wait(1400);
    win.show();
    await wait(600);
    const shots = [];
    let img = await win.webContents.capturePage();
    await fsp.writeFile(path.join(outDir, '01-welcome.png'), img.toPNG());
    shots.push('01-welcome.png');
    const boot = await win.webContents.executeJavaScript(`(() => ({
      hasApp: !!window.ngApp, pieces: window.ngApp ? window.ngApp.catalog.pieces.length : 0,
      brands: window.ngApp ? window.ngApp.catalog.brands.map(b => b.name) : [],
      welcomeVisible: !document.getElementById('welcomeLayer').hidden,
      title: document.title,
      size: [window.innerWidth, window.innerHeight]
    }))()`, true);
    report.boot = boot;
    await win.webContents.executeJavaScript(`(async () => {
      const app = window.ngApp;
      app.closeWelcome();
      await app.loadSampleById('kato-double-oval');
      return { pieces: app.state.instances.length, loops: app.derived.analysis.loopCount, open: app.derived.analysis.openCount };
    })()`, true);
    await wait(900);
    img = await win.webContents.capturePage();
    await fsp.writeFile(path.join(outDir, '02-editor.png'), img.toPNG());
    shots.push('02-editor.png');
    report.editor = await win.webContents.executeJavaScript(`(() => ({ pieces: window.ngApp.state.instances.length, loops: window.ngApp.derived.analysis.loopCount, open: window.ngApp.derived.analysis.openCount, name: window.ngApp.state.name, domSelection: document.querySelectorAll('.piece-card').length }))()`, true);
    // Export flows (test-dir mode writes without dialogs)
    const exportsResult = await win.webContents.executeJavaScript(`(async () => {
      const app = window.ngApp;
      const out = {};
      await app.saveProject({ as: true });
      out.savedName = app.file.name;
      await app.exportPng();
      await app.exportCsv();
      await app.exportPdf();
      return out;
    })()`, true);
    report.exports = exportsResult;
    await wait(500);
    report.opened = await win.webContents.executeJavaScript(`(async () => {
      const res = await window.NGDesktop.openLayout();
      if (!res || !res.content) return { ok: false, reason: 'no file' };
      await window.ngApp.loadProjectFromText(res.content, res.name, { path: res.path });
      return { ok: true, pieces: window.ngApp.state.instances.length, loops: window.ngApp.derived.analysis.loopCount, name: window.ngApp.state.name };
    })()`, true);
    await wait(300);
    // switch to a different sample (奶霸) and capture
    await win.webContents.executeJavaScript(`(async () => { await window.ngApp.newBlank(true); await window.ngApp.loadSampleById('naiba-sample'); return true; })()`, true);
    await wait(800);
    img = await win.webContents.capturePage();
    await fsp.writeFile(path.join(outDir, '03-naiba.png'), img.toPNG());
    shots.push('03-naiba.png');
    // 可弯曲轨：通过方案数据加载弯度，确认变体已重建、选中编辑器可见
    report.flex = await win.webContents.executeJavaScript(`(async () => {
      const app = window.ngApp;
      await app.newBlank(true);
      app.applyProjectData({
        name: '柔性轨测试', note: '', board: { width: 1200, height: 700 },
        instances: [
          { id: 'f1', pieceId: 'kato-21-000', flex: { baseId: 'kato-21-000', length: 247.4, angle: 45 }, x: 250, y: 250, rot: 0 },
          { id: 'f2', pieceId: 'kato-20-000', x: 250, y: 520, rot: 0 },
        ],
        showGrid: true, showLabels: false, minRadiusLimit: 250, allowCrossBrand: false,
      });
      app.state.view = app.renderer.fitView(app.state.board);
      app.setSelection(['f1']);
      app.updateAll();
      const i = app.state.instances[0], p = app.pieceOf(i);
      return { pieces: app.state.instances.length, shape: i.flex.shape, arc: i.flex.arc, pieceId: i.pieceId, hasVariant: !!(p && p.flexVariant), radius: app.flexRadiusOf(i.flex.arc.length, i.flex.arc.angle), open: app.derived.analysis.openCount, editorVisible: !document.getElementById('flexEditor').hidden };
    })()`, true);
    await wait(700);
    img = await win.webContents.capturePage();
    await fsp.writeFile(path.join(outDir, '04-flex.png'), img.toPNG());
    shots.push('04-flex.png');
    // 节点推动 + 自由截断 + BOM 整根计价
    report.flexNode = await win.webContents.executeJavaScript(`(async () => {
      const app = window.ngApp, G = window.NGGeometry;
      app.ui.flexTab = 'node';
      app.updateSelectionUI();
      const inst = app.state.instances[0];
      const L0 = G.polylineLength(inst.flex.points);
      const lo = G.pointAtDistance(inst.flex.points, L0 * 0.62);
      const w0 = G.transformLocal(inst, lo.x, lo.y);
      const added = app.flexAddNode(inst, { x: w0[0], y: w0[1] });
      const afterAdd = { shape: inst.flex.shape, nodes: inst.flex.nodes.length, len: G.polylineLength(inst.flex.points) };
      app.ui.flexTab = 'cut';
      app.updateSelectionUI();
      const info = app.flexSelectedInfo();
      const lo2 = G.pointAtDistance(inst.flex.points, G.polylineLength(inst.flex.points) * 0.4);
      const w2 = G.transformLocal(inst, lo2.x, lo2.y);
      const near = app.flexNearest(inst, { x: w2[0], y: w2[1] });
      const cut = app.flexCutAt(info, near, 'split');
      const flexes = app.state.instances.filter((i) => i.flex);
      const row = app.derived.bom.groups.reduce((acc, g) => acc.concat(g.rows), []).find((r) => r.flexVariants);
      return {
        added, afterAdd, cut,
        pieces: app.state.instances.length,
        flexPieces: flexes.length,
        shapes: flexes.map((i) => i.flex.shape),
        sumLen: flexes.reduce((s, i) => s + G.polylineLength(i.flex.points), 0),
        roots: row ? row.purchaseQty : null,
        spec: row ? G.bomRowSpec(row) : '',
      };
    })()`, true);
    await wait(700);
    img = await win.webContents.capturePage();
    await fsp.writeFile(path.join(outDir, '05-node-cut.png'), img.toPNG());
    shots.push('05-node-cut.png');
    report.files = (await fsp.readdir(outDir)).sort();
    report.ok = Boolean(
      boot.hasApp && boot.pieces > 100 && report.editor.pieces === 24 && report.editor.loops === 2 && report.editor.open === 0 &&
      report.opened && report.opened.ok && report.opened.pieces === 24 &&
      report.flex && report.flex.hasVariant && report.flex.shape === 'arc' && report.flex.arc && report.flex.arc.angle === 45 && Math.abs(report.flex.radius - 315) < 0.2 && report.flex.editorVisible &&
      report.flexNode && report.flexNode.added && report.flexNode.cut && report.flexNode.flexPieces === 2 && report.flexNode.shapes.every((s) => s === 'free') && report.flexNode.roots === 1 && Math.abs(report.flexNode.sumLen - 247.4) < 1.5
    );
    report.finishedAt = new Date().toISOString();
  } catch (err) {
    report.error = String(err && err.stack || err);
  }
  await fsp.writeFile(path.join(outDir, 'smoke-report.json'), JSON.stringify(report, null, 2), 'utf8');
  app.exit(report.ok ? 0 : 1);
}

// ---------------------------------------------------------------------------
app.whenReady().then(() => {
  if (isAutomation) {
    // 自动化模式使用独立锁；不干扰用户正在运行的实例
    lock = true;
  }
  createWindow();
}).catch((err) => {
  console.error('startup failed', err);
  app.exit(1);
});
