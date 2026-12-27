/* N轨绘 browser E2E (Playwright-core + local Chrome, file://). */
const { chromium } = require('playwright-core');
const { pathToFileURL } = require('url');
const fs = require('fs');
const path = require('path');
const URL = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const OUT = path.join(__dirname, 'out');
const DL = path.join(OUT, 'downloads');
fs.mkdirSync(DL, { recursive: true });

let failures = 0;
function check(cond, name, extra) {
  if (cond) console.log('PASS', name);
  else { failures++; console.log('FAIL', name, extra === undefined ? '' : JSON.stringify(extra)); }
}
async function main() {
  const chromeCandidates = [process.env.NG_CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].filter(Boolean);
  const chromePath = chromeCandidates.find((p) => fs.existsSync(p));
  if (!chromePath) throw new Error('未找到 Chrome 或 Edge，请设置环境变量 NG_CHROME 指向浏览器 exe');
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true });
  await ctx.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('e2e-cleared')) { localStorage.clear(); sessionStorage.setItem('e2e-cleared', '1'); }
    } catch (e) {}
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('CONSOLE ERROR', m.text()); } });
  page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
  await page.goto(URL, { waitUntil: 'load' });
  await page.waitForTimeout(900);

  // helpers
  const screenOf = async (wx, wy) => page.evaluate(([x, y]) => {
    const r = document.getElementById('canvas').getBoundingClientRect();
    const v = window.ngApp.state.view;
    return { x: r.left + v.x + x * v.zoom, y: r.top + v.y + y * v.zoom };
  }, [wx, wy]);
  const state = () => page.evaluate(() => ({
    pieces: window.ngApp.state.instances.length,
    selection: window.ngApp.state.selection.size,
    loops: window.ngApp.derived.analysis.loopCount,
    joints: window.ngApp.derived.analysis.jointCount,
    open: window.ngApp.derived.analysis.openCount,
    cross: window.ngApp.derived.analysis.crossBrandJoints.length,
    compatCross: window.ngApp.derived.analysis.compatibleCrossBrand.length,
    radiusWarn: window.ngApp.derived.analysis.radiusWarnings.length,
    offBoard: window.ngApp.derived.analysis.offBoard.length,
    placement: window.ngApp.ui.placement ? { pieceId: window.ngApp.ui.placement.pieceId, preview: window.ngApp.ui.placement.preview ? { snapped: window.ngApp.ui.placement.preview.snapped } : null } : null,
    view: window.ngApp.state.view,
    board: window.ngApp.state.board,
    name: window.ngApp.state.name,
  }));
  const clickCard = async (id) => { await page.locator(`.piece-card[data-piece-id="${id}"]`).click(); await page.waitForTimeout(120); };

  // Start page
  check(await page.locator('#welcomeLayer').isVisible(), 'welcome visible on first run');
  check((await page.locator('.welcome-foot').innerText()).includes('版权所有：Yih亦华'), 'welcome shows copyright');
  check((await page.locator('[data-sample-id="changming-sample"] .tpl-cost').textContent()).includes('258'), 'changming template shows set price');
  await page.locator('#welcomeClose').click();
  await page.waitForTimeout(300);
  check(await page.locator('#emptyState').isVisible(), 'empty state visible after closing welcome');

  // Place two KATO straights with snap
  await clickCard('kato-20-000');
  check((await state()).placement.pieceId === 'kato-20-000', 'placement armed');
  let p = await screenOf(624, 300);
  await page.mouse.move(p.x, p.y); await page.waitForTimeout(150);
  await page.mouse.click(p.x, p.y); await page.waitForTimeout(250);
  p = await screenOf(748, 300);
  await page.mouse.move(p.x + 4, p.y + 2); await page.waitForTimeout(200);
  let st = await state();
  check(st.placement && st.placement.preview && st.placement.preview.snapped === true, 'second straight snaps to open end', st.placement);
  await page.mouse.click(p.x + 4, p.y + 2); await page.waitForTimeout(250);
  st = await state();
  check(st.pieces === 2 && st.joints === 1 && st.open === 2, 'two straights connected', st);
  // screenshot placement ghost before next
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(OUT, 'e2e-01-two-straights.png') });

  // add curve to right end (bend down)
  await clickCard('kato-20-120');
  p = await screenOf(996 + 12, 300 + 40);
  await page.mouse.move(p.x, p.y); await page.waitForTimeout(200);
  st = await state();
  check(st.placement && st.placement.preview && st.placement.preview.snapped === true, 'curve snaps to right end', st.placement);
  await page.screenshot({ path: path.join(OUT, 'e2e-02-curve-ghost.png') });
  await page.mouse.click(p.x, p.y); await page.waitForTimeout(250);
  st = await state();
  check(st.pieces === 3 && st.joints === 2, 'curve connected', st);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  // undo / redo
  await page.keyboard.press('Control+z'); await page.waitForTimeout(250);
  check((await state()).pieces === 2, 'undo removes curve');
  await page.keyboard.press('Control+Shift+z'); await page.waitForTimeout(250);
  check((await state()).pieces === 3, 'redo restores curve');

  // click-select first straight and drag it down 70mm
  p = await screenOf(600, 300);
  await page.mouse.click(p.x, p.y); await page.waitForTimeout(200);
  st = await state();
  check(st.selection === 1, 'click selects piece', st);
  check((await page.locator('#selName').textContent()).includes('直轨 248mm'), 'selection card shows piece');
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 2, p.y + 60, { steps: 8 });
  await page.waitForTimeout(100);
  await page.mouse.up();
  await page.waitForTimeout(300);
  st = await state();
  check(st.pieces === 3 && st.joints === 1, 'dragging first piece detaches it', st);
  await page.screenshot({ path: path.join(OUT, 'e2e-03-dragged.png') });
  await page.keyboard.press('Control+z'); await page.waitForTimeout(250);
  check((await state()).joints === 2, 'undo drag reconnects');

  // double click selects connected group 3
  p = await screenOf(600, 300);
  await page.mouse.dblclick(p.x, p.y); await page.waitForTimeout(300);
  st = await state();
  check(st.selection === 3, 'double-click selects connected group', st);
  await page.screenshot({ path: path.join(OUT, 'e2e-04-connected-selection.png') });
  // rotate group
  const beforeRot = await page.evaluate(() => window.ngApp.state.instances.map((i) => i.rot));
  await page.locator('#selRotateR').click(); await page.waitForTimeout(300);
  const afterRot = await page.evaluate(() => window.ngApp.state.instances.map((i) => i.rot));
  check(Math.abs(((afterRot[0] - beforeRot[0] + 360) % 360) - 15) < 0.01, 'rotate +15', { beforeRot, afterRot });
  await page.keyboard.press('Control+z'); await page.waitForTimeout(250);
  // delete group, undo
  await page.keyboard.press('Delete'); await page.waitForTimeout(300);
  st = await state();
  check(st.pieces === 0 && st.selection === 0, 'delete selected group', st);
  check(await page.locator('#emptyState').isVisible(), 'empty state returns after delete');
  await page.keyboard.press('Control+z'); await page.waitForTimeout(300);
  check((await state()).pieces === 3, 'undo delete restores pieces');

  // duplicate + undo
  p = await screenOf(600, 300);
  await page.mouse.dblclick(p.x, p.y); await page.waitForTimeout(300);
  check((await state()).selection === 3, 'group re-selected for duplicate test', await state());
  await page.keyboard.press('Control+d'); await page.waitForTimeout(300);
  check((await state()).pieces === 6, 'Ctrl+D duplicates group', await state());
  await page.keyboard.press('Control+z'); await page.waitForTimeout(300);
  await page.keyboard.press('Escape'); await page.waitForTimeout(100);

  // Cross-brand snapping: blank -> KATO straight -> TOMIX straight
  await page.evaluate(() => window.ngApp.newBlank(true));
  await page.waitForTimeout(300);
  await page.locator('.brand-tab[data-brand="kato"]').click(); await page.waitForTimeout(100);
  await page.locator('.chips .chip[data-cat="all"]').click(); await page.waitForTimeout(100);
  await clickCard('kato-20-000');
  p = await screenOf(624, 300);
  await page.mouse.move(p.x, p.y); await page.waitForTimeout(120); await page.mouse.click(p.x, p.y); await page.waitForTimeout(250);
  await page.keyboard.press('Escape');
  await page.locator('.brand-tab[data-brand="tomix"]').click(); await page.waitForTimeout(150);
  await page.locator('.chips .chip[data-cat="all"]').click(); await page.waitForTimeout(100);
  await clickCard('tomix-1011');
  p = await screenOf(748 + 6, 300);
  await page.mouse.move(p.x, p.y); await page.waitForTimeout(250);
  st = await state();
  check(st.placement && st.placement.preview && st.placement.preview.snapped === false, 'cross-brand does not snap by default', st.placement);
  await page.locator('.switch-row').click(); await page.waitForTimeout(250);
  check(await page.locator('#allowCrossBrand').isChecked(), 'cross-brand switch toggles on');
  await page.mouse.move(p.x + 2, p.y + 1); await page.waitForTimeout(250);
  st = await state();
  check(st.placement && st.placement.preview && st.placement.preview.snapped === true, 'cross-brand snaps after enabling', st.placement);
  await page.mouse.click(p.x + 2, p.y + 1); await page.waitForTimeout(300);
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  st = await state();
  check(st.pieces === 2 && st.cross === 1, 'cross-brand joint recorded and flagged', st);
  check((await page.locator('#issueList').textContent()).includes('跨品牌'), 'cross-brand warning shown');
  await page.screenshot({ path: path.join(OUT, 'e2e-05-cross-brand.png') });

  // Comaptible cross-brand: TOMIX 1012 + 长鸣 L280
  await page.evaluate(() => window.ngApp.newBlank(true)); await page.waitForTimeout(250);
  await page.evaluate(() => { window.ngApp.state.allowCrossBrand = false; window.ngApp.updateAll(); });
  await page.locator('.brand-tab[data-brand="tomix"]').click(); await page.waitForTimeout(100);
  await page.locator('.chips .chip[data-cat="all"]').click();
  await clickCard('tomix-1012');
  p = await screenOf(624, 300);
  await page.mouse.move(p.x, p.y); await page.waitForTimeout(120); await page.mouse.click(p.x, p.y); await page.waitForTimeout(250);
  await page.keyboard.press('Escape');
  await page.locator('.brand-tab[data-brand="changming"]').click(); await page.waitForTimeout(150);
  await page.locator('.chips .chip[data-cat="all"]').click();
  await clickCard('changming-l280-pc');
  p = await screenOf(748, 300);
  await page.mouse.move(p.x, p.y); await page.waitForTimeout(250);
  await page.mouse.click(p.x, p.y); await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  st = await state();
  check(st.pieces === 2 && st.compatCross === 1 && st.cross === 0, 'TOMIX ↔ 长鸣 compatible snap', st);
  await page.screenshot({ path: path.join(OUT, 'e2e-06-compatible.png') });

  // Longming sample + BOM bundle note
  await page.evaluate(async () => { await window.ngApp.newBlank(true); await window.ngApp.loadSampleById('changming-sample'); }); await page.waitForTimeout(700);
  await page.locator('.side-tab[data-tab="bom"]').click(); await page.waitForTimeout(250);
  const bomText = await page.locator('#panelBom').textContent();
  check(bomText.includes('60061 入门套装'), 'BOM shows 60061 bundle reference');
  check(bomText.includes('待补') || bomText.includes('待补价'), 'BOM flags missing piece prices');
  await page.screenshot({ path: path.join(OUT, 'e2e-07-changming-bom.png') });

  // Naiba sample + bare rendering screenshot
  await page.evaluate(async () => { await window.ngApp.newBlank(true); await window.ngApp.loadSampleById('naiba-sample'); }); await page.waitForTimeout(800);
  await page.locator('.side-tab[data-tab="plan"]').click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(OUT, 'e2e-08-naiba.png') });
  st = await state();
  check(st.pieces === 16 && st.loops === 1 && st.open === 0, 'naiba sample loop', st);

  // KATO sample + BOM + export downloads
  await page.evaluate(async () => { await window.ngApp.newBlank(true); await window.ngApp.loadSampleById('kato-double-oval'); }); await page.waitForTimeout(800);
  await page.locator('.side-tab[data-tab="bom"]').click(); await page.waitForTimeout(300);
  const katoBom = await page.locator('#panelBom').textContent();
  check(katoBom.includes('20-000') && katoBom.includes('参考预算') || katoBom.includes('参考'), 'KATO BOM rows present');
  await page.screenshot({ path: path.join(OUT, 'e2e-09-kato-bom.png') });
  // PNG export
  await page.locator('#btnExportMenu').click(); await page.waitForTimeout(150);
  const [dlPng] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.locator('#exportMenu [data-action="exportPng"]').click()]);
  const pngPath = path.join(DL, 'layout.png'); await dlPng.saveAs(pngPath);
  check(fs.statSync(pngPath).size > 100000, 'PNG export downloaded', fs.statSync(pngPath).size);
  await page.waitForTimeout(400);
  // CSV export
  await page.locator('#btnExportMenu').click(); await page.waitForTimeout(150);
  const [dlCsv] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.locator('#exportMenu [data-action="exportCsv"]').click()]);
  const csvPath = path.join(DL, 'bom.csv'); await dlCsv.saveAs(csvPath);
  const csv = fs.readFileSync(csvPath, 'utf8');
  check(csv.includes('20-000') && csv.includes('KATO') && csv.includes('合计件数'), 'CSV export content', csv.slice(0, 80));
  check(csv.includes('版权所有：Yih亦华'), 'CSV export carries copyright');
  // JSON export / save
  await page.locator('#btnExportMenu').click(); await page.waitForTimeout(150);
  const [dlJson] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.locator('#exportMenu [data-action="exportJson"]').click()]);
  const jsonPath = path.join(DL, 'layout.nglayout.json'); await dlJson.saveAs(jsonPath);
  const jsonObj = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  check(jsonObj.format === 'ngauge-studio/layout' && jsonObj.pieces.length === 24, 'JSON export valid', { format: jsonObj.format, pieces: jsonObj.pieces.length });
  check(jsonObj.copyright === '版权所有：Yih亦华', 'JSON export carries copyright');
  await page.waitForTimeout(300);

  // help + data modals
  await page.locator('#btnHelp').click(); await page.waitForTimeout(350);
  check(await page.locator('#helpModal').isVisible(), 'help opens');
  check((await page.locator('#helpModal').innerText()).includes('版权所有：Yih亦华'), 'help shows copyright');
  await page.screenshot({ path: path.join(OUT, 'e2e-10-help.png') });
  await page.locator('#helpDataLink').click(); await page.waitForTimeout(350);
  check(await page.locator('#dataModal').isVisible(), 'data modal opens');
  check((await page.locator('#dataModal').innerText()).includes('版权所有：Yih亦华'), 'data modal shows copyright');
  await page.screenshot({ path: path.join(OUT, 'e2e-11-data.png') });
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  check(!(await page.locator('#dataModal').isVisible()), 'Escape closes data modal');

  // board size change / radius warning / undo
  await page.locator('.side-tab[data-tab="plan"]').click(); await page.waitForTimeout(250);
  await page.locator('#boardW').fill('1200'); await page.locator('#boardW').press('Enter'); await page.locator('#boardW').blur(); await page.waitForTimeout(350);
  st = await state();
  check(st.board.width === 1200 && st.offBoard > 0, 'board resize triggers off-board warning', st);
  check((await page.locator('#issueList').textContent()).includes('超出底板'), 'off-board issue listed');
  await page.locator('#minRadiusInput').fill('300'); await page.locator('#minRadiusInput').blur(); await page.waitForTimeout(350);
  check((await state()).radiusWarn > 0, 'min radius warning triggers at 300');
  await page.keyboard.press('Control+z'); await page.waitForTimeout(300);
  await page.keyboard.press('Control+z'); await page.waitForTimeout(300);
  st = await state();
  check(st.board.width === 1400 && st.offBoard === 0, 'undo board and radius');

  // reload persistence
  await page.waitForTimeout(600);
  await page.reload({ waitUntil: 'load' }); await page.waitForTimeout(1000);
  st = await state();
  check(st.pieces === 24 && st.name === '双线环线', 'autosave restores after reload', st);
  await page.screenshot({ path: path.join(OUT, 'e2e-12-reloaded.png') });

  // 可弯曲轨：库内曲线预览、选中编辑器、预设弯曲、接轨、撤销重做、BOM 汇总、自动保存
  await page.evaluate(async () => { await window.ngApp.newBlank(true); });
  await page.waitForTimeout(300);
  await page.locator('.brand-tab[data-brand="kato"]').click(); await page.waitForTimeout(120);
  await page.locator('.chip[data-cat="flex"]').click(); await page.waitForTimeout(200);
  check((await page.locator('.piece-card').count()) === 2, 'flex category lists KATO 21-000 / 21-001');
  await page.locator('.piece-card[data-piece-id="kato-21-000"]').click(); await page.waitForTimeout(200);
  let fp = await screenOf(600, 300);
  await page.mouse.move(fp.x, fp.y); await page.waitForTimeout(150); await page.mouse.click(fp.x, fp.y); await page.waitForTimeout(300);
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  await page.evaluate(() => { const a = window.ngApp; a.setSelection([a.state.instances[0].id]); });
  await page.waitForTimeout(250);
  check(await page.locator('#flexEditor').isVisible(), 'flex editor appears when flex track selected');
  check((await page.locator('#flexLength').inputValue()) === '808' && (await page.locator('#flexAngle').inputValue()) === '0', 'flex default 808mm straight');
  await page.locator('#flexPresets button[data-r="315"]').click(); await page.waitForTimeout(350);
  let fst = await page.evaluate(() => {
    const a = window.ngApp; const i = a.selectedInstances()[0];
    return { flex: i.flex, pieceId: i.pieceId, radius: document.getElementById('flexRadius').textContent, spec: document.getElementById('selSpec').textContent };
  });
  check(fst.flex && fst.flex.shape === 'arc' && fst.flex.arc.angle === 45 && Math.abs(fst.flex.arc.length - 247.4) < 0.11 && fst.radius === 'R315', 'flex preset R315·45° bends geometry', fst);
  check(fst.pieceId === 'kato-21-000@flex:247.4:45', 'flex uses a geometry variant piece', fst.pieceId);
  await page.screenshot({ path: path.join(OUT, 'e2e-13-flex-bent.png') });
  // attach a straight to the bent flex's free end
  const flexPort = await page.evaluate(() => {
    const a = window.ngApp, G = window.NGGeometry; const i = a.state.instances[0];
    return G.portWorld(i, a.pieceOf(i), 1);
  });
  const ps = await screenOf(flexPort.x, flexPort.y);
  await page.locator('.chip[data-cat="all"]').click(); await page.waitForTimeout(150);
  await page.locator('.piece-card[data-piece-id="kato-20-000"]').click(); await page.waitForTimeout(200);
  await page.mouse.move(ps.x + 3, ps.y + 2); await page.waitForTimeout(350);
  check((await page.locator('#placeHint').textContent()).includes('已吸附'), 'piece snaps to bent flex endpoint');
  await page.mouse.click(ps.x + 3, ps.y + 2); await page.waitForTimeout(300);
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  st = await state();
  check(st.pieces === 2 && st.joints === 1, 'straight attaches to bent flex', st);
  // undo the straight, then undo the bend; redo both
  await page.locator('#btnUndo').click(); await page.waitForTimeout(300);
  st = await state();
  check(st.pieces === 1, 'undo removes piece attached to flex', st);
  await page.locator('#btnUndo').click(); await page.waitForTimeout(300);
  let fu = await page.evaluate(() => { const a = window.ngApp; const i = a.state.instances[0]; return { flex: i.flex, len: document.getElementById('flexLength').value, ang: document.getElementById('flexAngle').value }; });
  check(fu.flex && fu.flex.shape === 'arc' && fu.flex.arc.angle === 0 && fu.flex.arc.length === 808 && fu.ang === '0', 'undo restores straight flex', fu);
  await page.locator('#btnRedo').click(); await page.waitForTimeout(300);
  await page.locator('#btnRedo').click(); await page.waitForTimeout(300);
  st = await state();
  check(st.pieces === 2 && st.joints === 1, 'redo restores bent flex and attached straight', st);
  // add a second flex, straight, to check BOM aggregation
  await page.locator('.chip[data-cat="flex"]').click(); await page.waitForTimeout(150);
  await page.locator('.piece-card[data-piece-id="kato-21-000"]').click(); await page.waitForTimeout(200);
  fp = await screenOf(950, 620);
  await page.mouse.move(fp.x, fp.y); await page.waitForTimeout(150); await page.mouse.click(fp.x, fp.y); await page.waitForTimeout(300);
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  await page.locator('.side-tab[data-tab="bom"]').click(); await page.waitForTimeout(350);
  const flexBom = (await page.locator('#bomGroups').innerText()).replace(/\n+/g, ' | ');
  check(flexBom.includes('可弯曲 · 2 种') && flexBom.includes('× 2'), 'BOM aggregates flex variants under one row', flexBom.slice(0, 200));
  await page.screenshot({ path: path.join(OUT, 'e2e-14-flex-bom.png') });
  // autosave / reload persists bend parameters and rebuilds variants
  await page.waitForTimeout(900);
  await page.reload({ waitUntil: 'load' }); await page.waitForTimeout(1200);
  const flexSt = await page.evaluate(() => {
    const a = window.ngApp;
    const bent = a.state.instances.find((i) => i.flex && i.flex.shape === 'arc' && i.flex.arc && i.flex.arc.angle === 45);
    return {
      pieces: a.state.instances.length,
      flexCount: a.state.instances.filter((i) => i.flex).length,
      bent: bent ? { flex: bent.flex, pieceId: bent.pieceId, hasPiece: !!a.pieceOf(bent), radius: a.flexRadiusOf(bent.flex.arc.length, bent.flex.arc.angle) } : null,
    };
  });
  check(flexSt.pieces === 3 && flexSt.flexCount === 2 && flexSt.bent && flexSt.bent.hasPiece && flexSt.bent.flex.arc.angle === 45 && Math.abs(flexSt.bent.radius - 315) < 0.2, 'flex bend persists across autosave reload', flexSt);

  // 节点推动 + 自由截断
  await page.evaluate(async () => { await window.ngApp.newBlank(true); });
  await page.waitForTimeout(300);
  await page.locator('.brand-tab[data-brand="kato"]').click(); await page.waitForTimeout(120);
  await page.locator('.chip[data-cat="flex"]').click(); await page.waitForTimeout(150);
  await page.locator('.piece-card[data-piece-id="kato-21-000"]').click(); await page.waitForTimeout(150);
  fp = await screenOf(650, 380);
  await page.mouse.move(fp.x, fp.y); await page.waitForTimeout(150); await page.mouse.click(fp.x, fp.y); await page.waitForTimeout(300);
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  await page.evaluate(() => { const a = window.ngApp; a.setSelection([a.state.instances[0].id]); });
  await page.waitForTimeout(250);
  await page.locator('#flexTabs [data-flex-tab="node"]').click(); await page.waitForTimeout(300);
  check(await page.locator('#flexPanelNode').isVisible(), 'node edit panel opens');
  // drag middle node ~38px upward
  let nodeW = await page.evaluate(() => { const a = window.ngApp; const ns = a.flexNodesWorld(a.state.instances[0]); const n = ns[2]; return { x: n.x, y: n.y }; });
  let nodeS = await screenOf(nodeW.x, nodeW.y);
  await page.mouse.move(nodeS.x, nodeS.y); await page.mouse.down(); await page.waitForTimeout(60);
  await page.mouse.move(nodeS.x + 3, nodeS.y - 20, { steps: 6 }); await page.waitForTimeout(60);
  await page.mouse.move(nodeS.x + 5, nodeS.y - 38, { steps: 6 }); await page.waitForTimeout(80);
  await page.mouse.up(); await page.waitForTimeout(500);
  const pushed = await page.evaluate(() => {
    const a = window.ngApp, G = window.NGGeometry; const i = a.state.instances[0];
    return { shape: i.flex.shape, len: G.polylineLength(i.flex.points), end: i.flex.points[i.flex.points.length - 1], nodes: i.flex.nodes.length, tab: a.ui.flexTab };
  });
  check(pushed.shape === 'free' && Math.abs(pushed.len - 808) < 0.6, 'dragging a node bends flexible track while preserving length', pushed);
  check(pushed.end[0] < 806, 'pushing middle node pulls the free end inward', pushed.end);
  await page.screenshot({ path: path.join(OUT, 'e2e-15-node-push.png') });
  // add a node at ~62% by clicking the track, then delete it with Delete
  const addW = await page.evaluate(() => {
    const a = window.ngApp, G = window.NGGeometry; const i = a.state.instances[0];
    const local = G.pointAtDistance(i.flex.points, G.polylineLength(i.flex.points) * 0.62);
    const w = G.transformLocal(i, local.x, local.y); return { x: w[0], y: w[1] };
  });
  let aw = await screenOf(addW.x, addW.y);
  await page.mouse.click(aw.x + 1, aw.y + 1); await page.waitForTimeout(450);
  let nodeState = await page.evaluate(() => { const a = window.ngApp; return { nodes: a.state.instances[0].flex.nodes.length, selected: a.ui.flexSelectedNode }; });
  check(nodeState.nodes === 6 && nodeState.selected != null, 'clicking the track adds a node', nodeState);
  await page.keyboard.press('Delete'); await page.waitForTimeout(450);
  nodeState = await page.evaluate(() => { const a = window.ngApp; return { pieces: a.state.instances.length, nodes: a.state.instances[0].flex.nodes.length }; });
  check(nodeState.pieces === 1 && nodeState.nodes === 5, 'Delete removes only the selected node', nodeState);
  // add a node at ~38%, then double-click it to remove
  const addW2 = await page.evaluate(() => {
    const a = window.ngApp, G = window.NGGeometry; const i = a.state.instances[0];
    const local = G.pointAtDistance(i.flex.points, G.polylineLength(i.flex.points) * 0.38);
    const w = G.transformLocal(i, local.x, local.y); return { x: w[0], y: w[1] };
  });
  aw = await screenOf(addW2.x, addW2.y);
  await page.mouse.click(aw.x + 1, aw.y + 1); await page.waitForTimeout(450);
  nodeW = await page.evaluate(() => { const a = window.ngApp; const ns = a.flexNodesWorld(a.state.instances[0]); const n = ns.find((x) => x.index === a.ui.flexSelectedNode); return n ? { x: n.x, y: n.y } : null; });
  nodeS = await screenOf(nodeW.x, nodeW.y);
  await page.mouse.dblclick(nodeS.x, nodeS.y); await page.waitForTimeout(500);
  nodeState = await page.evaluate(() => { const a = window.ngApp; return { nodes: a.state.instances[0].flex.nodes.length, pieces: a.state.instances.length }; });
  check(nodeState.nodes === 5 && nodeState.pieces === 1, 'double-clicking a node removes it', nodeState);
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  check((await page.evaluate(() => window.ngApp.ui.flexTab)) === 'arc', 'Escape exits node mode to arc tab');
  // free cut: keep start side at 40%, undo, then split into two at 40%
  await page.locator('#flexTabs [data-flex-tab="cut"]').click(); await page.waitForTimeout(250);
  await page.locator('#flexCutModes [data-cut-mode="left"]').click(); await page.waitForTimeout(150);
  let cutW = await page.evaluate(() => {
    const a = window.ngApp, G = window.NGGeometry; const i = a.selectedInstances()[0];
    const local = G.pointAtDistance(i.flex.points, G.polylineLength(i.flex.points) * 0.4);
    const w = G.transformLocal(i, local.x, local.y); return { x: w[0], y: w[1] };
  });
  let cw = await screenOf(cutW.x, cutW.y);
  await page.mouse.move(cw.x, cw.y); await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, 'e2e-16-cut-hover.png') });
  await page.mouse.click(cw.x, cw.y); await page.waitForTimeout(500);
  let cutState = await page.evaluate(() => {
    const a = window.ngApp, G = window.NGGeometry; return { pieces: a.state.instances.length, len: G.polylineLength(a.state.instances[0].flex.points), tab: a.ui.flexTab };
  });
  check(cutState.pieces === 1 && Math.abs(cutState.len - 323.2) < 4 && cutState.tab === 'cut', 'free cut keeps start side at clicked position', cutState);
  await page.locator('#btnUndo').click(); await page.waitForTimeout(400);
  cutState = await page.evaluate(() => { const a = window.ngApp, G = window.NGGeometry; return { pieces: a.state.instances.length, len: G.polylineLength(a.state.instances[0].flex.points) }; });
  check(cutState.pieces === 1 && Math.abs(cutState.len - 808) < 0.8, 'undo restores pre-cut flexible track', cutState);
  await page.locator('#flexCutModes [data-cut-mode="split"]').click(); await page.waitForTimeout(150);
  cutW = await page.evaluate(() => {
    const a = window.ngApp, G = window.NGGeometry; const i = a.selectedInstances()[0];
    const local = G.pointAtDistance(i.flex.points, G.polylineLength(i.flex.points) * 0.4);
    const w = G.transformLocal(i, local.x, local.y); return { x: w[0], y: w[1] };
  });
  cw = await screenOf(cutW.x, cutW.y);
  await page.mouse.click(cw.x, cw.y); await page.waitForTimeout(600);
  cutState = await page.evaluate(() => {
    const a = window.ngApp, G = window.NGGeometry;
    return {
      pieces: a.state.instances.length,
      lens: a.state.instances.map((i) => G.polylineLength(i.flex.points)),
      shapes: a.state.instances.map((i) => i.flex.shape),
      sel: [...a.state.selection],
      tab: a.ui.flexTab,
    };
  });
  check(cutState.pieces === 2 && cutState.shapes.every((s) => s === 'free') && Math.abs(cutState.lens[0] + cutState.lens[1] - 808) < 1, 'split creates two free-shape pieces preserving total length', cutState);
  await page.locator('.side-tab[data-tab="bom"]').click(); await page.waitForTimeout(400);
  const cutBom = (await page.locator('#bomGroups').innerText()).replace(/\n+/g, ' | ');
  check(cutBom.includes('× 2') && cutBom.includes('需整根 1 根') && cutBom.includes('自由曲线'), 'BOM treats cut pieces as one whole flex track', cutBom.slice(0, 260));
  await page.screenshot({ path: path.join(OUT, 'e2e-17-cut-bom.png') });
  await page.waitForTimeout(900);
  await page.reload({ waitUntil: 'load' }); await page.waitForTimeout(1300);
  const cutReload = await page.evaluate(() => {
    const a = window.ngApp, G = window.NGGeometry;
    return { pieces: a.state.instances.length, shapes: a.state.instances.map((i) => i.flex && i.flex.shape), lens: a.state.instances.map((i) => (i.flex ? G.polylineLength(i.flex.points) : 0)), has: a.state.instances.every((i) => !!a.pieceOf(i)) };
  });
  check(cutReload.pieces === 2 && cutReload.shapes.every((s) => s === 'free') && cutReload.has && Math.abs(cutReload.lens[0] + cutReload.lens[1] - 808) < 1, 'free-cut pieces persist across autosave reload', cutReload);

  console.log('\nERRORS', errors.length, errors.slice(0, 5));
  console.log(failures === 0 ? 'ALL E2E CHECKS PASSED' : `${failures} E2E CHECKS FAILED`);
  await browser.close();
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
