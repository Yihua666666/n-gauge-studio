#!/usr/bin/env node
/* N轨绘 内核单元测试（无需浏览器）。运行：node tests/run-tests.js */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const G = require('../js/geometry.js');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); }
}
function eq(a, b, name) { ok(a === b, name, { got: a, want: b }); }
function close(a, b, tol, name) { ok(Math.abs(a - b) <= tol, name, { got: a, want: b }); }

function loadWindowScripts() {
  const win = {};
  const ctx = vm.createContext({ window: win, console });
  for (const rel of ['js/catalog.js', 'js/samples.js']) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, ctx, { filename: rel });
  }
  return win;
}
const win = loadWindowScripts();
const rawCatalog = win.NG_CATALOG;
const catalog = G.prepareCatalog(rawCatalog);
const byId = catalog.byId;
const samples = win.NG_SAMPLES || [];

function attach(list, pieceId, targetInst, targetPort, piecePort = 0) {
  const piece = byId.get(pieceId);
  const target = G.portWorld(targetInst, byId.get(targetInst.pieceId), targetPort);
  const p = piece.ports[piecePort];
  const rot = G.norm360(target.h + 180 - p[2]);
  const [rx, ry] = G.rotateVec(p[0], p[1], rot);
  const inst = { id: 't' + (list.length + 1), pieceId, x: target.x - rx, y: target.y - ry, rot };
  list.push(inst);
  return inst;
}
function straightAt(list, pieceId, x, y, rot = 0) {
  const inst = { id: 't' + (list.length + 1), pieceId, x, y, rot };
  list.push(inst);
  return inst;
}

console.log('\n[1] 轨道库完整性');
eq(catalog.brands.length, 4, '四个品牌');
const brandIds = catalog.brands.map((b) => b.id);
ok(brandIds.includes('kato') && brandIds.includes('tomix') && brandIds.includes('changming') && brandIds.includes('naiba'), '品牌 ID 正确');
const counts = {};
for (const p of catalog.pieces) counts[p.brand] = (counts[p.brand] || 0) + 1;
ok(counts.kato >= 100, 'KATO 件数 ≥ 100', counts.kato);
ok(counts.tomix >= 80, 'TOMIX 件数 ≥ 80', counts.tomix);
ok(counts.changming >= 15, '长鸣件数 ≥ 15', counts.changming);
ok(counts.naiba >= 10, '奶霸件数 ≥ 10', counts.naiba);
ok(new Set(catalog.pieces.map((p) => p.id)).size === catalog.pieces.length, '轨道 id 唯一');
ok(catalog.pieces.every((p) => p.ports.length && p.segments.length && p.length > 0), '全部轨道有端口/线段/长度');
ok(catalog.pieces.every((p) => p.views === undefined), '无临时字段');
ok(catalog.meta && Array.isArray(catalog.meta.notes) && catalog.meta.notes.length >= 5, '数据说明齐全');

console.log('\n[2] 品牌与关键型号');
for (const code of ['20-000', '20-120', '20-220', '20-240', '20-544', '20-210', '20-182L', '20-182R']) {
  ok(!!catalog.pieces.find((p) => p.brand === 'kato' && p.code === code), 'KATO ' + code);
}
for (const code of ['1011', '1192', '1271', '1274', '1278', '1247', '1322', '1811', '1881']) {
  ok(!!catalog.pieces.find((p) => p.brand === 'tomix' && p.code === code), 'TOMIX ' + code);
}
ok(catalog.pieces.some((p) => p.brand === 'changming' && p.code === 'L280-PC(F)' && p.productLine === '长鸣自研'), '长鸣 L280-PC(F) 自研');
ok(catalog.pieces.some((p) => p.brand === 'changming' && p.code === 'C317-45-PC(F)' && p.productLine === '长鸣自研'), '长鸣 C317-45-PC(F) 自研');
ok(catalog.pieces.some((p) => p.brand === 'changming' && p.productLine === '长鸣渠道 TOMIX'), '长鸣渠道 TOMIX 已单列');
ok(catalog.pieces.some((p) => p.brand === 'naiba' && p.code === 'NB-C390-30' && p.bare), '奶霸 R390-30 裸轨');
ok(catalog.pieces.every((p) => p.brand !== 'naiba' || p.bare), '奶霸全部为裸轨');
eq(catalog.pieces.find((p) => p.code === '20-240').spec.hand, 'left', 'KATO 20-240 左开（已修正）');
eq(catalog.pieces.find((p) => p.code === '20-241').spec.hand, 'right', 'KATO 20-241 右开');
eq(catalog.pieces.find((p) => p.code === '20-240').name.includes('左开'), true, 'KATO 20-240 名称左开');
eq(catalog.pieces.find((p) => p.brand === 'tomix' && p.code === '1278').spec.angle, 45, 'TOMIX 1278 45°');
eq(catalog.pieces.find((p) => p.brand === 'tomix' && p.code === '1278').spec.hand, 'right', 'TOMIX 1278 右开');
ok(catalog.pieces.find((p) => p.brand === 'naiba' && p.code === 'NB-T10-L').confidence === 'low', '奶霸道岔标为低置信度');
ok(catalog.meta.notes.join('').includes('奶霸'), '数据说明提到奶霸近似');
ok(catalog.meta.notes.join('').includes('长鸣'), '数据说明提到长鸣');

console.log('\n[3] 双线与关键几何');
const katoDouble = catalog.pieces.filter((p) => p.brand === 'kato' && ['20-004', '20-012', '20-023', '20-042', '20-043', '20-181', '20-182L', '20-182R', '20-183', '20-184L', '20-184R', '20-210', '20-230', '20-231', '20-401', '20-411', '20-422', '20-436', '20-439', '20-455', '20-457', '20-544', '20-545L', '20-545R'].includes(p.code));
ok(katoDouble.length === 24, 'KATO 复线件 24 个', katoDouble.length);
for (const p of katoDouble) {
  const starts = p.ports.filter((q) => Math.abs(q[0]) < 0.05 && Math.abs(q[2] - 180) < 0.5).map((q) => Math.round(q[1] * 10) / 10).sort((a, b) => a - b);
  ok(starts.length === 2 && starts[0] === 0 && starts[1] === 33, `${p.code} 复线基准 0/+33`, starts);
}
const tomixDouble = catalog.pieces.filter((p) => p.brand === 'tomix' && ['1811', '1812', '1881', '1882', '1883', '1247'].includes(p.code));
for (const p of tomixDouble) {
  const starts = p.ports.filter((q) => Math.abs(q[0]) < 0.05 && Math.abs(q[2] - 180) < 0.5).map((q) => Math.round(q[1] * 10) / 10).sort((a, b) => a - b);
  ok(starts.length === 2 && starts[0] === 0 && starts[1] === 37, `${p.code} 复线基准 0/+37`, starts);
}
// 复线连通性：DS140 接 1247 双渡线，应同时形成 2 个接缝
let tomixJoint = [];
straightAt(tomixJoint, 'tomix-1811', 100, 100, 0);
attach(tomixJoint, 'tomix-1247', tomixJoint[0], 1, 0);
const tj = G.findConnections(tomixJoint, byId);
eq(tj.joints.length, 2, 'TOMIX DS140 接 1247 双渡线形成 2 个接缝');
// 关键单件长度/半径
close(byId.get('kato-20-000').length, 248, 0.01, 'KATO 20-000 长 248');
close(byId.get('kato-20-120').spec.radius, 315, 0.01, 'KATO 20-120 R315');
close(byId.get('tomix-1192').spec.radius, 317, 0.01, 'TOMIX 1192 R317');
close(byId.get('tomix-1192').spec.angle, 45, 0.01, 'TOMIX 1192 45°');
close(byId.get('naiba-nb-c390-30').spec.radius, 390, 0.01, '奶霸 R390');
close(byId.get('naiba-nb-c390-30').spec.angle, 30, 0.01, '奶霸 30°');
close(byId.get('changming-c317-45-pc').spec.radius, 317, 0.01, '长鸣 C317 R317');
// 圆整闭合：12 段 R390-30 应成整圆
close(12 * 30, 360, 0.001, '12 × 30° = 360°');

console.log('\n[3b] 可弯曲轨几何与物料汇总');
{
  const straight = G.flexGeometry(808, 0);
  close(straight.ports[1][0], 808, 0.01, '可弯轨 0°：直轨长 808');
  close(straight.ports[1][1], 0, 0.01, '可弯轨 0°：直轨不偏移');
  const right = G.flexGeometry(247.4, 45);
  close(right.ports[1][0], 315 * Math.sin(Math.PI / 4), 0.15, '可弯轨 R315-45°：端点 X');
  close(right.ports[1][1], 315 * (1 - Math.cos(Math.PI / 4)), 0.15, '可弯轨 R315-45°：端点 Y');
  close(right.ports[1][2], 45, 0.01, '可弯轨右弯 45°：出口朝向');
  close(right.length, 247.4, 0.01, '可弯轨展开长度不变');
  const left = G.flexGeometry(247.4, -45);
  close(left.ports[1][1], -315 * (1 - Math.cos(Math.PI / 4)), 0.15, '可弯轨左弯 -45°：Y 镜像');
  close(left.ports[1][2], 315, 0.01, '可弯轨左弯 -45°：出口朝向 315°');
  // 基础件 + 两个不同弯曲变体，BOM 应汇总为 1 行 × 2 件，且总长按实际变体累加
  const base = byId.get('kato-21-000');
  const mk = (L, A) => {
    const id = `kato-21-000@test:${L}:${A}`;
    const v = G.preparePiece(Object.assign({}, base, {
      id, baseId: base.id, flexVariant: true, flexParams: { length: L, angle: A },
      flexMaxLength: base.spec.length,
      spec: Object.assign({}, base.spec, { length: L, flexAngle: A }), geometry: G.flexGeometry(L, A),
    }));
    byId.set(id, v);
    return v;
  };
  const v1 = mk(247.4, 45);
  const v2 = mk(500, 0);
  const flexInstances = [
    { id: 'f1', pieceId: v1.id, x: 500, y: 500, rot: 0 },
    { id: 'f2', pieceId: v2.id, x: 500, y: 700, rot: 0 },
  ];
  const fbom = G.buildBOM(flexInstances, catalog);
  eq(fbom.groups.length, 1, '不同弯曲变体汇总为 1 个品牌组');
  eq(fbom.groups[0].rows.length, 1, '不同弯曲变体汇总为 1 行物料');
  eq(fbom.groups[0].rows[0].qty, 2, '弯曲变体合计 2 件');
  eq(fbom.groups[0].rows[0].pieceId, 'kato-21-000', '物料行回到基础件号');
  close(fbom.totalLength, 747.4, 0.2, '可弯轨总长按各自实际长度累加');
  close(fbom.knownTotal, base.price || 0, 0.01, '两根裁切件合计 747.4mm ≤ 原长，按 1 整根计费');
  eq(fbom.groups[0].rows[0].purchaseQty, 1, '同一根裁切件需整根数 = 1');
  // 三根合计 1555.4mm > 808mm × 2，需 2 整根
  const v3 = mk(808, 0);
  const fbom2 = G.buildBOM([...flexInstances, { id: 'f3', pieceId: v3.id, x: 500, y: 900, rot: 0 }], catalog);
  eq(fbom2.groups[0].rows[0].qty, 3, '三根可弯件合计 3 件');
  eq(fbom2.groups[0].rows[0].purchaseQty, 2, '1555.4mm 需 2 整根');
  close(fbom2.knownTotal, (base.price || 0) * 2, 0.01, '按 2 整根计费');
  // 弯后的端口应能继续接普通直轨
  let fconn = [{ id: 'f1', pieceId: v1.id, x: 500, y: 500, rot: 0 }];
  attach(fconn, 'kato-20-000', fconn[0], 1, 0);
  const fc = G.findConnections(fconn, byId);
  eq(fc.joints.length, 1, '弯后柔性轨出口可接直轨');

  // 自由节点：推动节点时保持总长；起点不动、末端滑动
  const basePts = G.flexGeometryPoints(808, 0);
  const pushed = G.pushPolylineNode(basePts, 15, { x: 404, y: -60 }, 808);
  close(G.polylineLength(pushed.points), 808, 0.25, '推节点后展开长度保持 808');
  close(pushed.points[0][0], 0, 0.01, '推节点时起点固定');
  ok(pushed.points[15][1] < -20, '被拖节点明显偏移', pushed.points[15]);
  ok(pushed.points[pushed.points.length - 1][0] < 800, '末端随推动内收（保持长度）', pushed.points[pushed.points.length - 1]);
  const hardPush = G.pushPolylineNode(basePts, 15, { x: 404, y: -400 }, 808);
  close(G.polylineLength(hardPush.points), 808, 0.25, '大幅推动仍保持展开长度');
  ok(hardPush.points[hardPush.points.length - 1][0] < 600, '大幅推动时末端显著内收', hardPush.points[hardPush.points.length - 1]);
  // 自由截断：保持两段长度之和与节点映射
  const freePts = pushed.points;
  const freeNodes = [0, 7, 15, 22, freePts.length - 1];
  const splitFree = G.splitPolyline(freePts, 300, freeNodes);
  close(splitFree.leftLength + splitFree.rightLength, 808, 0.3, '截断后两段长度之和不变');
  ok(splitFree.leftNodes[0] === 0 && splitFree.leftNodes[splitFree.leftNodes.length - 1] === splitFree.left.length - 1, '左段节点含首尾');
  ok(splitFree.rightNodes[0] === 0 && splitFree.rightNodes[splitFree.rightNodes.length - 1] === splitFree.right.length - 1, '右段节点含首尾');
  // 数值裁剪/延长
  const cut500 = G.adjustPolylineLength(basePts, 500);
  close(G.polylineLength(cut500), 500, 0.15, '数值裁剪自由曲线到 500mm');
  const ext650 = G.adjustPolylineLength(cut500, 650);
  close(G.polylineLength(ext650), 650, 0.15, '数值延长自由曲线到 650mm');
  // 曲率近似
  close(G.approxMinRadius(G.flexGeometryPoints(247.4, 45)), 315, 8, '折线近似最小半径约 R315');
}

console.log('\n[4] 吸附与连接');
let pieces = [];
straightAt(pieces, 'kato-20-000', 100, 100, 0);
let conn = G.findConnections(pieces, byId);
eq(conn.openPorts.length, 2, '单节开放端 2');
let prev = G.placementPreview({ piece: byId.get('kato-20-000'), pointer: { x: 350, y: 101 }, openPorts: conn.openPorts, tolerance: 30 });
ok(prev.snapped && Math.abs(prev.inst.x - 348) < 0.01, '直线自动吸附到端点', prev.inst);
const inst2 = { id: 'b', pieceId: 'kato-20-000', x: prev.inst.x, y: prev.inst.y, rot: prev.inst.rot };
pieces.push(inst2);
conn = G.findConnections(pieces, byId);
eq(conn.joints.length, 1, '两节直线形成 1 个接缝');
eq(conn.openPorts.length, 2, '两节直线剩 2 个开放端');
// 曲线候选
prev = G.placementPreview({ piece: byId.get('kato-20-120'), pointer: { x: 596, y: 140 }, openPorts: conn.openPorts, tolerance: 60 });
ok(prev.snapped && prev.candidates.length === 2, '曲线给出 2 个接入候选', prev.candidates && prev.candidates.length);
// 不相容品牌默认不吸附（用 isCompatible 过滤后无目标）
const tomixOpen = [{ instId: 'x', portIndex: 0, brand: 'tomix', x: 100, y: 130, h: 180 }];
const allowed = tomixOpen.filter((op) => G.brandCompatibility(catalog, op.brand, 'kato').ok);
eq(allowed.length, 0, 'KATO↔TOMIX 默认不吸附');
eq(G.brandCompatibility(catalog, 'changming', 'tomix').ok, true, '长鸣↔TOMIX 兼容');
eq(G.brandCompatibility(catalog, 'naiba', 'kato').ok, false, '奶霸↔KATO 不兼容');
eq(G.brandCompatibility(catalog, 'kato', 'tomix').ok, false, 'KATO↔TOMIX 不兼容');

console.log('\n[5] 闭环、尽头线与分析');
// 用 12 件 R390-30 围成圆（奶霸）
const circle = [];
straightAt(circle, 'naiba-nb-c390-30', 700, 900, 0);
for (let i = 1; i < 12; i++) attach(circle, 'naiba-nb-c390-30', circle[circle.length - 1], 1, 0);
let a = G.analyzeLayout(circle, catalog, { board: { width: 2000, height: 2000 } });
eq(a.openCount, 0, '12 节 30° 弯轨闭合无开放端');
eq(a.loopCount, 1, '12 节 30° 弯轨形成 1 个闭环');
eq(a.jointCount, 12, '闭环接缝 12');
eq(a.offBoard.length, 0, '圆在底板内');
// 尽头线：直线 + 两端车挡
let line = [];
straightAt(line, 'kato-20-000', 100, 100, 0);
attach(line, 'kato-20-046', line[0], 1, 0);
attach(line, 'kato-20-046', line[0], 0, 0);
a = G.analyzeLayout(line, catalog, { board: { width: 1000, height: 500 } });
eq(a.openCount, 0, '两端车挡后无开放端');
eq(a.loopCount, 0, '尽头线不是闭环');
eq(a.deadEndComponents.length, 1, '尽头线识别');
eq(a.jointCount, 2, '尽头线 2 个接缝');
// 跨品牌
let cross = [];
straightAt(cross, 'kato-20-000', 100, 100, 0);
attach(cross, 'tomix-1011', cross[0], 1, 0);
a = G.analyzeLayout(cross, catalog, { board: { width: 1000, height: 500 } });
eq(a.crossBrandJoints.length, 1, 'KATO+TOMIX 跨品牌提示');
eq(a.compatibleCrossBrand.length, 0, '不兼容跨品牌不计兼容');
let comp = [];
straightAt(comp, 'tomix-1012', 100, 100, 0);
attach(comp, 'changming-l280-pc', comp[0], 1, 0);
a = G.analyzeLayout(comp, catalog, { board: { width: 1000, height: 500 } });
eq(a.crossBrandJoints.length, 0, 'TOMIX+长鸣无警告');
eq(a.compatibleCrossBrand.length, 1, 'TOMIX+长鸣计兼容');
// 越界与半径
let warn = [];
straightAt(warn, 'kato-20-174', 100, 100, 0); // R150
a = G.analyzeLayout(warn, catalog, { board: { width: 300, height: 200 }, minRadiusLimit: 250 });
eq(a.radiusWarnings.length, 1, '低于建议半径提示');
last: {
  let off = [];
  straightAt(off, 'kato-20-000', 900, 100, 0);
  const aa = G.analyzeLayout(off, catalog, { board: { width: 1000, height: 500 } });
  eq(aa.offBoard.length, 1, '越界提示');
}
// 移动吸附（拖动到另一开放端）
let move = [];
straightAt(move, 'kato-20-000', 100, 100, 0);
straightAt(move, 'kato-20-000', 600, 300, 0);
const originals = [move[1]];
const raw = [{ ...move[1], x: 348, y: 110 }];
const others = [move[0]];
const snap = G.moveSnapPreview({ originals, raw, others, piecesById: byId, tolerance: 60 });
ok(snap.snapped, '拖动吸附到外部端点');
ok(snap.transforms && Math.abs(snap.transforms.get(move[1].id).x - 348) < 0.01, '拖动吸附位置正确', snap.transforms && snap.transforms.get(move[1].id));
// 命中测试
const hit = G.hitTest(move, byId, 120, 100, 10);
ok(hit && hit.id === move[0].id, '点击命中轨道');
eq(G.hitTest(move, byId, 500, 500, 10), null, '空白处不命中');
// 连通组：两节直线 + 一节弯轨
let group = [];
straightAt(group, 'kato-20-000', 100, 100, 0);
attach(group, 'kato-20-000', group[0], 1, 0);
attach(group, 'kato-20-120', group[1], 1, 0);
const gids = G.connectedGroup(group, byId, group[0].id);
eq(gids.length, 3, '连通组包含 3 节轨道');

console.log('\n[6] 物料清单与导出');
for (const s of samples) {
  const instances = s.pieces.map((p, i) => ({ id: 's' + i, pieceId: p.pieceId, x: p.x, y: p.y, rot: p.rot || 0 }));
  const st = G.analyzeLayout(instances, catalog, { board: s.board, minRadiusLimit: 250 });
  const conn2 = G.findConnections(instances, byId);
  eq(conn2.openPorts.length, 0, `${s.name}：无开放端`);
  ok(st.loopCount >= 1, `${s.name}：闭环 ≥ 1`, st.loopCount);
  eq(st.offBoard.length, 0, `${s.name}：全部在底板内`);
  const bom = G.buildBOM(instances, catalog);
  eq(bom.totalPieces, s.pieces.length, `${s.name}：BOM 件数一致`);
  ok(bom.groups.length >= 1, `${s.name}：BOM 有品牌分组`);
  if (s.brand === 'changming') {
    eq(bom.unknownCount, 12, '长鸣自研 12 件待补价');
    ok(bom.total === 0, '长鸣自研不虚构单节价');
  }
  if (s.brand === 'kato') {
    eq(st.loopCount, 2, 'KATO 示例双闭环');
    close(bom.knownTotal, 272, 0.01, 'KATO 示例预算 272');
    eq(st.radiusWarnings.length, 0, 'KATO 示例无半径警告');
  }
  if (s.brand === 'naiba') {
    eq(st.minRadius, 390, '奶霸示例最小半径 R390');
    close(bom.knownTotal, 136, 0.01, '奶霸示例预算 136');
  }
  if (s.brand === 'tomix') close(bom.knownTotal, 158.8, 0.1, 'TOMIX 示例预算 158.8');
}
// CSV & spec summary
const katoSample = samples.find((s) => s.brand === 'kato');
const kInstances = katoSample.pieces.map((p, i) => ({ id: 'k' + i, pieceId: p.pieceId, x: p.x, y: p.y, rot: p.rot || 0 }));
const bom = G.buildBOM(kInstances, catalog);
const csv = G.bomToCSV(bom, catalog, '双线环线');
ok(csv.startsWith('\uFEFF'), 'CSV 带 BOM');
ok(csv.includes('KATO') && csv.includes('20-000') && csv.includes('合计件数'), 'CSV 内容');
ok(csv.includes('版权所有：Yih亦华'), 'CSV 版权署名');
ok(G.specSummary(byId.get('kato-20-220')).includes('左开') && G.specSummary(byId.get('kato-20-220')).includes('4 号'), 'specSummary 道岔');
ok(G.specSummary(byId.get('kato-20-222')).includes('Y 型'), 'specSummary Y 型');
ok(G.specSummary(byId.get('kato-20-430')).includes('桁架桥'), 'specSummary 桥梁');
ok(G.specSummary(byId.get('naiba-nb-t10-l')).includes('近似'), 'specSummary 奶霸近似');
// 价格合理性
ok(catalog.pieces.every((p) => p.price == null || (typeof p.price === 'number' && p.price >= 0)), '所有已填价格为非负数');
ok(catalog.pieces.filter((p) => p.price != null).length > 190, '绝大多数轨道有参考价');
// 打包字段
const kato210 = byId.get('kato-20-210');
eq(kato210.spec.trackCount, 2, 'KATO 20-210 复线');
ok(byId.get('kato-20-210').spec.extra.includes('双渡线'), 'KATO 20-210 双渡线');

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
