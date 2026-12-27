#!/usr/bin/env node
/* 生成示例方案（js/samples.js）。依赖 Node 与 js/geometry.js。
 * 用法：node tools/build_samples.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const G = require('../js/geometry.js');

const catalog = G.prepareCatalog(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '_research', 'catalog.json'), 'utf8')));
const byId = catalog.byId;

function attach(list, pieceId, targetInst, targetPort, piecePort) {
  const piece = byId.get(pieceId);
  if (!piece) throw new Error('unknown piece ' + pieceId);
  const target = G.portWorld(targetInst, byId.get(targetInst.pieceId), targetPort);
  const p = piece.ports[piecePort];
  const rot = G.norm360(target.h + 180 - p[2]);
  const [rx, ry] = G.rotateVec(p[0], p[1], rot);
  const inst = { id: 's' + (list.length + 1), pieceId, x: +((target.x - rx).toFixed(3)), y: +((target.y - ry).toFixed(3)), rot: +rot.toFixed(3) };
  list.push(inst);
  return inst;
}

function place(list, pieceId, x, y, rot) {
  list.push({ id: 's' + (list.length + 1), pieceId, x, y, rot: rot || 0 });
  return list[list.length - 1];
}

function buildOval({ card, count, board, left, top, radius, straightLen, curveCountPerSemi, curveId, straightId, desc, brand }) {
  const pieces = [];
  const startX = left + radius;
  let cur = place(pieces, straightId, startX, top, 0);
  const sides = straightLen / (byId.get(straightId).spec.length || 1);
  for (let i = 1; i < Math.round(sides); i++) cur = attach(pieces, straightId, cur, 1, 0);
  for (let i = 0; i < curveCountPerSemi; i++) cur = attach(pieces, curveId, cur, 1, 0);
  for (let i = 0; i < Math.round(sides); i++) cur = attach(pieces, straightId, cur, 1, 0);
  for (let i = 0; i < curveCountPerSemi; i++) cur = attach(pieces, curveId, cur, 1, 0);
  return {
    id: brand + '-sample', brand, name: card, description: desc,
    board: { width: board[0], height: board[1] }, pieces,
  };
}

// 1) KATO 双线环线：外 R315 / 内 R282，中心距 33mm
function katoDouble() {
  const board = { width: 1400, height: 800 };
  const pieces = [];
  const topY = 85, outerR = 315, innerR = 282, straightCount = 2;
  const startX = 452;
  // outer
  let cur = place(pieces, 'kato-20-000', startX, topY, 0);
  for (let i = 1; i < straightCount; i++) cur = attach(pieces, 'kato-20-000', cur, 1, 0);
  for (let i = 0; i < 4; i++) cur = attach(pieces, 'kato-20-120', cur, 1, 0);
  for (let i = 0; i < straightCount; i++) cur = attach(pieces, 'kato-20-000', cur, 1, 0);
  for (let i = 0; i < 4; i++) cur = attach(pieces, 'kato-20-120', cur, 1, 0);
  // inner
  cur = place(pieces, 'kato-20-000', startX, topY + 33, 0);
  for (let i = 1; i < straightCount; i++) cur = attach(pieces, 'kato-20-000', cur, 1, 0);
  for (let i = 0; i < 4; i++) cur = attach(pieces, 'kato-20-110', cur, 1, 0);
  for (let i = 0; i < straightCount; i++) cur = attach(pieces, 'kato-20-000', cur, 1, 0);
  for (let i = 0; i < 4; i++) cur = attach(pieces, 'kato-20-110', cur, 1, 0);
  return {
    id: 'kato-double-oval', brand: 'kato', name: '双线环线',
    description: '经典 KATO 双线环线：外圈 R315、内圈 R282，线间距 33mm；24 节轨道组成两条独立环路，适合长编组跑车，也可作为加站台与道岔的基础。',
    board, pieces,
  };
}

const samples = [];
samples.push(katoDouble());

samples.push(buildOval({
  card: 'TOMIX 入门环线', brand: 'tomix', board: [1400, 800], left: 103, top: 83, radius: 317,
  straightLen: 560, curveCountPerSemi: 4, curveId: 'tomix-1192', straightId: 'tomix-1012',
  desc: 'TOMIX 最经典的单线椭圆：4 节 S280 + 8 节 C317-45，外廓 1194×634mm；可继续加站台、侧线或道岔扩展。',
}));

samples.push(buildOval({
  card: '长鸣 60061 入门套装', brand: 'changming', board: [1400, 800], left: 103, top: 83, radius: 317,
  straightLen: 560, curveCountPerSemi: 4, curveId: 'changming-c317-45-pc', straightId: 'changming-l280-pc',
  desc: '还原长鸣 60061 新手套装：4 节 L280-PC(F) + 8 节 C317-45-PC(F)，与 TOMIX 锁扣兼容；外廓 1194×634mm，可参考 TOMIX 思路继续扩展。',
}));

samples.push(buildOval({
  card: '奶霸裸轨小环线', brand: 'naiba', board: [1400, 900], left: 170, top: 60, radius: 390,
  straightLen: 280, curveCountPerSemi: 6, curveId: 'naiba-nb-c390-30', straightId: 'naiba-nb-s140',
  desc: '奶霸 9mm 水泥枕裸轨小环线：12 节 R390-30° 弯轨 + 4 节 140mm 直轨，外廓 1060×780mm；无整体路基，接口靠金属连接片，与 KATO/TOMIX 不直接卡接。',
}));

for (const s of samples) {
  const instances = s.pieces.map((p) => ({ ...p }));
  const conn = G.findConnections(instances, byId);
  const a = G.analyzeLayout(instances, catalog, { board: s.board, minRadiusLimit: 250 });
  const bom = G.buildBOM(instances, catalog);
  console.log(s.id, '| pieces', s.pieces.length, '| joints', conn.joints.length, '| open', conn.openPorts.length, '| loops', a.loopCount, '| minR', a.minRadius, '| cost', bom.knownTotal.toFixed(1), '| unknown', bom.unknownCount);
  if (conn.openPorts.length !== 0) {
    console.log('  open ports:', conn.openPorts.map((p) => `${p.instId}:${p.portIndex} (${p.x.toFixed(1)},${p.y.toFixed(1)},${p.h})`));
    throw new Error('sample has open ports: ' + s.id);
  }
  if (a.loopCount < 1) throw new Error('sample not a loop: ' + s.id);
  // bounds check
  if (a.offBoard.length) throw new Error('sample off board: ' + s.id + ' ' + JSON.stringify(a.offBoard.map((o) => o.over)));
}

const out = '/* 自动生成：tools/build_samples.js — 请勿手工编辑 */\nwindow.NG_SAMPLES = ' + JSON.stringify(samples, null, 1) + ';\n';
fs.writeFileSync(path.join(__dirname, '..', 'js', 'samples.js'), out, 'utf8');
console.log('wrote js/samples.js', Buffer.byteLength(out), 'bytes');
