/*!
 * N轨绘 · 几何与轨道连接内核
 * 坐标：毫米；x 向右，y 向下；角度为度，0° 指向 +x，顺时针为正。
 * 该文件不依赖 DOM，可在浏览器与 Node 中运行（用于单元测试与示例生成）。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.NGGeometry = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEG = Math.PI / 180;
  const EPS = 1e-6;
  const JOIN_POS_TOL = 1.0;      // 两端口判定为已连接的容差（mm）
  const JOIN_ANG_TOL = 10.0;     // 朝向相反判定容差（度）
  const SLEEPER_SPACING = 7.6;   // 枕木间距（mm，视觉用）
  const RAIL_GAUGE = 9.0;        // N 比例轨距（mm）

  function norm360(a) {
    a = a % 360;
    return a < 0 ? a + 360 : a;
  }

  /** 从 a 转到 b 的最短有符号角（-180..180） */
  function angleDelta(a, b) {
    let d = norm360(a - b);
    if (d > 180) d -= 360;
    return d;
  }

  function dist(ax, ay, bx, by) {
    const dx = ax - bx, dy = ay - by;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function dist2(ax, ay, bx, by) {
    const dx = ax - bx, dy = ay - by;
    return dx * dx + dy * dy;
  }

  function rotateVec(x, y, deg) {
    const r = deg * DEG, c = Math.cos(r), s = Math.sin(r);
    return [x * c - y * s, x * s + y * c];
  }

  function transformLocal(inst, lx, ly) {
    const [rx, ry] = rotateVec(lx, ly, inst.rot || 0);
    return [inst.x + rx, inst.y + ry];
  }

  function worldToLocal(inst, wx, wy) {
    const [rx, ry] = rotateVec(wx - inst.x, wy - inst.y, -(inst.rot || 0));
    return [rx, ry];
  }

  function portWorld(inst, piece, portIndex) {
    const p = piece.ports[portIndex];
    const [x, y] = transformLocal(inst, p[0], p[1]);
    return { x, y, h: norm360((p[2] || 0) + (inst.rot || 0)), instId: inst.id, portIndex };
  }

  // ---------- 折线 / 弧线工具 ----------

  function arcPoints(cx, cy, r, startDeg, sweepDeg) {
    const n = Math.max(3, Math.min(96, Math.ceil(Math.abs(sweepDeg) / 3)));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = (startDeg + (sweepDeg * i) / n) * DEG;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return pts;
  }

  function segmentToPoints(seg) {
    if (seg[0] === 'S') {
      return [[seg[1], seg[2]], [seg[3], seg[4]]];
    }
    return arcPoints(seg[1], seg[2], seg[3], seg[4], seg[5]);
  }

  function polylineLength(pts) {
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    return total;
  }

  function pointAtDistance(pts, at) {
    let remain = at;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const len = dist(a[0], a[1], b[0], b[1]);
      if (remain <= len || i === pts.length - 1) {
        const t = len > EPS ? Math.min(1, Math.max(0, remain / len)) : 0;
        return {
          x: a[0] + (b[0] - a[0]) * t,
          y: a[1] + (b[1] - a[1]) * t,
          tx: (b[0] - a[0]) / (len || 1),
          ty: (b[1] - a[1]) / (len || 1),
        };
      }
      remain -= len;
    }
    return { x: pts[0][0], y: pts[0][1], tx: 1, ty: 0 };
  }

  function offsetPolyline(pts, offset) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      let tx = next[0] - prev[0], ty = next[1] - prev[1];
      const len = Math.hypot(tx, ty) || 1;
      tx /= len; ty /= len;
      // 法线：切向量顺时针旋转 90°（y 向下）得到右侧
      const nx = -ty, ny = tx;
      out.push([pts[i][0] + nx * offset, pts[i][1] + ny * offset]);
    }
    return out;
  }

  function distancePointToPolyline(px, py, pts) {
    let best = Infinity;
    for (let i = 1; i < pts.length; i++) {
      const ax = pts[i - 1][0], ay = pts[i - 1][1];
      const bx = pts[i][0], by = pts[i][1];
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      let t = len2 > EPS ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const cx = ax + dx * t, cy = ay + dy * t;
      const d = dist(px, py, cx, cy);
      if (d < best) best = d;
    }
    return best;
  }

  // ---------- 并查集 ----------

  function DSU(n) {
    this.p = new Array(n);
    for (let i = 0; i < n; i++) this.p[i] = i;
    this.r = new Array(n).fill(0);
  }
  DSU.prototype.find = function (x) {
    while (this.p[x] !== x) {
      this.p[x] = this.p[this.p[x]];
      x = this.p[x];
    }
    return x;
  };
  DSU.prototype.union = function (a, b) {
    a = this.find(a); b = this.find(b);
    if (a === b) return false;
    if (this.r[a] < this.r[b]) { const t = a; a = b; b = t; }
    this.p[b] = a;
    if (this.r[a] === this.r[b]) this.r[a]++;
    return true;
  };

  // ---------- 轨道定义预处理 ----------

  /**
   * 预处理单件轨道：计算折线、局部连接图、端口连通、轨枕与钢轨路径、包围盒等。
   * piece.geometry 需含 ports: [[x,y,heading],...] 与 segments: [['S',x1,y1,x2,y2] | ['A',cx,cy,r,startDeg,sweepDeg], ...]
   */
  function preparePiece(piece) {
    const geo = piece.geometry || {};
    const rawPorts = Array.isArray(geo.ports) ? geo.ports : [];
    const rawSegs = Array.isArray(geo.segments) ? geo.segments : [];
    const ports = rawPorts.map((p) => [Number(p[0]) || 0, Number(p[1]) || 0, norm360(Number(p[2]) || 0)]);
    const segments = rawSegs.map((s) => s.slice());
    const paths = [];
    for (const seg of segments) {
      if (seg[0] === 'S') {
        if (dist(seg[1], seg[2], seg[3], seg[4]) < 0.02) continue;
        paths.push({ type: 'S', pts: [[seg[1], seg[2]], [seg[3], seg[4]]], length: dist(seg[1], seg[2], seg[3], seg[4]) });
      } else if (seg[0] === 'A') {
        const r = Math.abs(seg[3]);
        if (r < 0.01 || Math.abs(seg[5]) < 0.01) continue;
        const pts = arcPoints(seg[1], seg[2], r, seg[4], seg[5]);
        paths.push({ type: 'A', pts, length: r * Math.abs(seg[5]) * DEG, radius: r });
      }
    }

    // 局部顶点：合并重合的线段端点
    const rawNodes = [];
    const rawSegEnds = [];
    const nodeKey = (x, y) => Math.round(x * 1000) + ',' + Math.round(y * 1000);
    const nodeMap = new Map();
    function getNode(x, y) {
      // 合并 0.35mm 内的点
      let best = -1, bestD = 1e9;
      for (let i = 0; i < rawNodes.length; i++) {
        const d = dist2(x, y, rawNodes[i][0], rawNodes[i][1]);
        if (d < bestD) { bestD = d; best = i; }
      }
      if (best >= 0 && bestD <= 0.35 * 0.35) return best;
      const idx = rawNodes.length;
      rawNodes.push([x, y]);
      nodeMap.set(nodeKey(x, y), idx);
      return idx;
    }
    for (const seg of segments) {
      let a, b;
      if (seg[0] === 'S') {
        a = [seg[1], seg[2]]; b = [seg[3], seg[4]];
      } else if (seg[0] === 'A') {
        const pts = arcPoints(seg[1], seg[2], Math.abs(seg[3]), seg[4], seg[5]);
        a = pts[0]; b = pts[pts.length - 1];
      } else continue;
      if (dist(a[0], a[1], b[0], b[1]) < 0.02) continue;
      rawSegEnds.push([getNode(a[0], a[1]), getNode(b[0], b[1])]);
    }

    // 局部并查集：仅用于把端口挂到顶点；线段本身是边，不能把两端并在一起
    const ldsu = new DSU(rawNodes.length);

    // 端口映射到最近顶点；若轨道没有顶点，则新建一个孤立顶点
    const portNode = [];
    for (const p of ports) {
      let best = -1, bestD = 1e9;
      for (let i = 0; i < rawNodes.length; i++) {
        const d = dist2(p[0], p[1], rawNodes[i][0], rawNodes[i][1]);
        if (d < bestD) { bestD = d; best = i; }
      }
      if (best < 0) {
        rawNodes.push([p[0], p[1]]);
        rawSegEnds.push([]);
        best = rawNodes.length - 1;
        ldsu.p.push(best); ldsu.r.push(0);
      }
      portNode.push(best);
    }

    // 压缩局部顶点
    const rootToLocal = new Map();
    const localVertexCoords = [];
    for (let i = 0; i < rawNodes.length; i++) {
      const r = ldsu.find(i);
      if (!rootToLocal.has(r)) {
        rootToLocal.set(r, localVertexCoords.length);
        localVertexCoords.push(rawNodes[i]);
      }
    }
    const localEdges = [];
    for (const pair of rawSegEnds) {
      if (!pair || pair.length < 2) continue;
      const a = rootToLocal.get(ldsu.find(pair[0]));
      const b = rootToLocal.get(ldsu.find(pair[1]));
      if (a !== undefined && b !== undefined && a !== b) localEdges.push([a, b]);
    }
    const portVertex = portNode.map((n) => rootToLocal.get(ldsu.find(n)));
    // 端口之间的“可通行”关系（沿线段连通，而非仅共点）
    const cdsu = new DSU(rawNodes.length);
    for (const pair of rawSegEnds) {
      if (pair && pair.length === 2) cdsu.union(pair[0], pair[1]);
    }
    const links = [];
    for (let i = 0; i < ports.length; i++) {
      for (let j = i + 1; j < ports.length; j++) {
        if (cdsu.find(portNode[i]) === cdsu.find(portNode[j])) links.push([i, j]);
      }
    }

    // 包围盒、中心、长度、最小曲线半径
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let totalLength = 0;
    let minRadius = null;
    for (const p of paths) {
      totalLength += p.length;
      if (p.radius != null && (minRadius == null || p.radius < minRadius)) minRadius = p.radius;
      for (const pt of p.pts) {
        if (pt[0] < minX) minX = pt[0];
        if (pt[0] > maxX) maxX = pt[0];
        if (pt[1] < minY) minY = pt[1];
        if (pt[1] > maxY) maxY = pt[1];
      }
    }
    for (const p of ports) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
    if (minRadius == null && piece.radiusMin != null && isFinite(piece.radiusMin)) minRadius = Number(piece.radiusMin);
    if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 1; maxY = 1; }
    const bbox = [minX, minY, maxX, maxY];
    const center = [(minX + maxX) / 2, (minY + maxY) / 2];

    // 轨枕与钢轨路径（视觉用）
    const sleeperList = [];
    const railPaths = [];
    for (const p of paths) {
      const pts = p.pts;
      const len = p.length;
      if (len >= 5) {
        for (let at = 3.2; at <= len - 1.5; at += SLEEPER_SPACING) {
          const q = pointAtDistance(pts, at);
          sleeperList.push([q.x, q.y, q.tx, q.ty]);
        }
      }
      if (len >= 1.2) {
        railPaths.push(offsetPolyline(pts, -RAIL_GAUGE / 2));
        railPaths.push(offsetPolyline(pts, RAIL_GAUGE / 2));
      }
    }

    // 车挡端（仅一个端口或车挡类别）
    let bufferStop = null;
    if (ports.length === 1) {
      const p0 = ports[0];
      let best = null, bestD = -1;
      for (const p of paths) {
        if (!p.pts.length) continue;
        for (const end of [p.pts[0], p.pts[p.pts.length - 1]]) {
          const d = dist(p0[0], p0[1], end[0], end[1]);
          if (d > bestD) { bestD = d; best = end; }
        }
      }
      if (best) {
        // 找到最近路径端点处的切线
        let bestPath = null, bestEndIdx = 0, bd = Infinity;
        for (const path of paths) {
          const idx = [0, path.pts.length - 1];
          for (const i of idx) {
            const d = dist(best[0], best[1], path.pts[i][0], path.pts[i][1]);
            if (d < bd) { bd = d; bestPath = path; bestEndIdx = i; }
          }
        }
        if (bestPath) {
          const a = bestPath.pts[Math.max(0, bestEndIdx - 1)];
          const b = bestPath.pts[bestEndIdx];
          const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
          bufferStop = { x: best[0], y: best[1], angle: ang };
        }
      }
    }

    // 复线 / 桥梁等附加信息
    const section = piece.section || '';
    const cat = piece.category || 'straight';
    const isDouble = !!piece.doubleTrack || /double|dbl|复线|雙線|双线/i.test(section + ' ' + (piece.name || ''));
    const isBridge = cat === 'bridge' || /bridge|truss|girder/i.test(section + ' ' + (piece.name || ''));
    const isViaduct = cat === 'viaduct' || /viaduct|高架/i.test(section + ' ' + (piece.name || ''));

    const prepared = Object.assign({}, piece, {
      ports,
      segments,
      paths,
      localVertexCoords,
      localEdges,
      vertexCount: localVertexCoords.length,
      edgeCount: localEdges.length,
      portVertex,
      links,
      bbox,
      center,
      length: totalLength,
      radiusMin: minRadius,
      sleepers: sleeperList,
      railPaths,
      bufferStop,
      isDouble,
      isBridge,
      isViaduct,
    });
    return prepared;
  }

  function prepareCatalog(catalog) {
    const map = new Map();
    const pieces = (catalog.pieces || []).map((p) => {
      const prepared = preparePiece(p);
      map.set(prepared.id, prepared);
      return prepared;
    });
    const byBrand = {};
    for (const p of pieces) {
      if (!byBrand[p.brand]) byBrand[p.brand] = [];
      byBrand[p.brand].push(p);
    }
    return Object.assign({}, catalog, { pieces, byId: map, byBrand });
  }

  // ---------- 端口连接 ----------

  function portIdOf(rec) {
    return rec.inst.id + ':' + rec.portIndex;
  }

  /**
   * 计算所有端口的世界位置与连接关系。
   * 连接条件：两个不同轨道的端口位置距离 ≤ 1.0mm 且外法线方向相反（误差 ≤ 10°）。
   */
  function findConnections(instances, piecesById) {
    const recs = [];
    for (const inst of instances || []) {
      const piece = piecesById.get ? piecesById.get(inst.pieceId) : piecesById[inst.pieceId];
      if (!piece) continue;
      for (let i = 0; i < piece.ports.length; i++) {
        const p = portWorld(inst, piece, i);
        recs.push({
          instId: inst.id, portIndex: i, pieceId: inst.pieceId, brand: piece.brand,
          x: p.x, y: p.y, h: p.h, piece, inst,
        });
      }
    }
    const cand = [];
    for (let i = 0; i < recs.length; i++) {
      for (let j = i + 1; j < recs.length; j++) {
        const a = recs[i], b = recs[j];
        if (a.instId === b.instId) continue;
        const d = dist(a.x, a.y, b.x, b.y);
        if (d > JOIN_POS_TOL) continue;
        const angErr = Math.abs(Math.abs(angleDelta(a.h, b.h)) - 180);
        if (angErr > JOIN_ANG_TOL) continue;
        cand.push({ a: i, b: j, d, angErr });
      }
    }
    cand.sort((p, q) => (p.d + p.angErr * 0.02) - (q.d + q.angErr * 0.02));
    const used = new Array(recs.length).fill(false);
    const joints = [];
    for (const c of cand) {
      if (used[c.a] || used[c.b]) continue;
      used[c.a] = used[c.b] = true;
      const a = recs[c.a], b = recs[c.b];
      joints.push({ a, b, distance: c.d, angleError: c.angErr });
    }
    const openPorts = [];
    for (let i = 0; i < recs.length; i++) {
      if (!used[i]) {
        const r = recs[i];
        openPorts.push({
          instId: r.instId, portIndex: r.portIndex, pieceId: r.pieceId, brand: r.brand,
          x: r.x, y: r.y, h: r.h, piece: r.piece, inst: r.inst,
        });
      }
    }
    return { joints, openPorts, records: recs };
  }

  // ---------- 吸附：从轨道库放置 ----------

  /**
   * 计算从轨道库放置时的幽灵位置与吸附结果。
   * @param {object} opts { piece, pointer:{x,y}, openPorts, tolerance, rotation, cycle, allInstances }
   */
  function placementPreview(opts) {
    const piece = opts.piece;
    const pointer = opts.pointer;
    const openPorts = opts.openPorts || [];
    const tolerance = opts.tolerance == null ? 28 : opts.tolerance;
    const rotation = opts.rotation || 0;
    const cycle = opts.cycle || 0;
    let target = null, bestD = Infinity;
    for (const op of openPorts) {
      const d = dist(pointer.x, pointer.y, op.x, op.y);
      if (d < bestD) { bestD = d; target = op; }
    }
    if (target && bestD <= tolerance) {
      const candidates = [];
      for (let pi = 0; pi < piece.ports.length; pi++) {
        const p = piece.ports[pi];
        const rot = norm360(target.h + 180 - p[2]);
        const [rx, ry] = rotateVec(p[0], p[1], rot);
        const inst = { x: target.x - rx, y: target.y - ry, rot };
        const [cx, cy] = rotateVec(piece.center[0], piece.center[1], rot);
        let score = dist(pointer.x, pointer.y, inst.x + cx, inst.y + cy);
        // 若该候选的另一个端口能同时闭合到别的开放端，则优先
        if (piece.ports.length > 1) {
          for (let qi = 0; qi < piece.ports.length; qi++) {
            if (qi === pi) continue;
            const q = portWorld({ id: '__ghost', x: inst.x, y: inst.y, rot }, piece, qi);
            for (const op of openPorts) {
              if (op.instId === target.instId && op.portIndex === target.portIndex) continue;
              if (dist(q.x, q.y, op.x, op.y) <= 2.2 && Math.abs(Math.abs(angleDelta(q.h, op.h)) - 180) <= JOIN_ANG_TOL) {
                score -= 22;
                break;
              }
            }
          }
        }
        candidates.push({ portIndex: pi, inst, score });
      }
      candidates.sort((a, b) => a.score - b.score || a.portIndex - b.portIndex);
      const picked = candidates[cycle % candidates.length];
      return {
        snapped: true, target, targetDist: bestD,
        inst: picked.inst, portIndex: picked.portIndex,
        candidates, cycle: cycle % candidates.length,
        pieceId: piece.id,
      };
    }
    const [cx, cy] = rotateVec(piece.center[0], piece.center[1], rotation);
    return {
      snapped: false, target: null, targetDist: bestD,
      inst: { x: pointer.x - cx, y: pointer.y - cy, rot: norm360(rotation) },
      portIndex: 0, candidates: [], cycle: 0, pieceId: piece.id,
    };
  }

  // ---------- 吸附：移动选中轨道 ----------

  function bboxIntersects(a, b) {
    return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
  }

  /**
   * 计算移动选中组时的吸附变换。
   * @param {object} opts { originals, raw, others, piecesById, tolerance }
   * originals: 组内原始实例；raw: 组内平移后的实例；others: 未选中的实例。
   */
  function moveSnapPreview(opts) {
    const originals = opts.originals || [];
    const raw = opts.raw || [];
    const others = opts.others || [];
    const piecesById = opts.piecesById;
    const tolerance = opts.tolerance == null ? 24 : opts.tolerance;
    if (!originals.length) return { snapped: false, transforms: null };
    const selConn = findConnections(raw, piecesById);
    const groupFree = selConn.openPorts;
    const otherOpen = findConnections(others, piecesById).openPorts;
    if (!groupFree.length || !otherOpen.length) return { snapped: false, transforms: null };
    let best = null;
    const isCompatible = opts.isCompatible;
    for (const sp of groupFree) {
      for (const tp of otherOpen) {
        if (isCompatible && !isCompatible(sp.brand, tp.brand)) continue;
        const d = dist(sp.x, sp.y, tp.x, tp.y);
        if (d > tolerance) continue;
        const signed = angleDelta(tp.h + 180, sp.h); // 需要旋转的有符号角度
        const score = d + Math.abs(signed) * 0.03;
        if (!best || score < best.score) best = { sp, tp, d, signed, score };
      }
    }
    if (!best) return { snapped: false, transforms: null };
    const transforms = new Map();
    for (const inst of raw) {
      const [dx, dy] = rotateVec(inst.x - best.sp.x, inst.y - best.sp.y, best.signed);
      transforms.set(inst.id, {
        id: inst.id, pieceId: inst.pieceId,
        x: best.tp.x + dx, y: best.tp.y + dy,
        rot: norm360(inst.rot + best.signed),
      });
    }
    return {
      snapped: true, transforms, target: best.tp, source: best.sp,
      rotation: best.signed, distance: best.d,
    };
  }

  // ---------- 命中测试与选择 ----------

  function instanceBBox(inst, piece) {
    const b = piece.bbox;
    // 变换四个角后取包围盒
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [lx, ly] of [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]]) {
      const [wx, wy] = transformLocal(inst, lx, ly);
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy;
      if (wy > maxY) maxY = wy;
    }
    return [minX, minY, maxX, maxY];
  }

  function hitTest(instances, piecesById, wx, wy, tolerance) {
    const tol = tolerance == null ? 14 : tolerance;
    let best = null, bestD = Infinity;
    for (const inst of instances) {
      const piece = piecesById.get ? piecesById.get(inst.pieceId) : piecesById[inst.pieceId];
      if (!piece) continue;
      const pb = instanceBBox(inst, piece);
      if (wx < pb[0] - tol || wx > pb[2] + tol || wy < pb[1] - tol || wy > pb[3] + tol) continue;
      const [lx, ly] = worldToLocal(inst, wx, wy);
      let d = Infinity;
      for (const path of piece.paths) {
        const dd = distancePointToPolyline(lx, ly, path.pts);
        if (dd < d) d = dd;
      }
      if (d <= tol && d < bestD) { best = inst; bestD = d; }
    }
    return best;
  }

  function instancesInRect(instances, piecesById, rect) {
    const set = [];
    for (const inst of instances) {
      const piece = piecesById.get ? piecesById.get(inst.pieceId) : piecesById[inst.pieceId];
      if (!piece) continue;
      const pb = instanceBBox(inst, piece);
      if (bboxIntersects(pb, rect)) set.push(inst.id);
    }
    return set;
  }

  function connectedGroup(instances, piecesById, startId) {
    const conn = findConnections(instances, piecesById);
    const adj = new Map();
    for (const j of conn.joints) {
      if (!adj.has(j.a.instId)) adj.set(j.a.instId, new Set());
      if (!adj.has(j.b.instId)) adj.set(j.b.instId, new Set());
      adj.get(j.a.instId).add(j.b.instId);
      adj.get(j.b.instId).add(j.a.instId);
    }
    const seen = new Set();
    const stack = [startId];
    while (stack.length) {
      const id = stack.pop();
      if (seen.has(id)) continue;
      seen.add(id);
      const ns = adj.get(id);
      if (ns) for (const n of ns) if (!seen.has(n)) stack.push(n);
    }
    return Array.from(seen);
  }

  /** 以枢轴旋转实例数组（返回新实例） */
  function rotateInstances(instances, delta, pivot) {
    const px = pivot ? pivot.x : 0, py = pivot ? pivot.y : 0;
    return instances.map((inst) => {
      const [dx, dy] = rotateVec(inst.x - px, inst.y - py, delta);
      return { id: inst.id, pieceId: inst.pieceId, x: px + dx, y: py + dy, rot: norm360(inst.rot + delta) };
    });
  }

  // ---------- 布局分析 ----------

  function brandCompatibility(catalog, a, b) {
    if (a === b) return { ok: true, note: '同品牌' };
    const table = (catalog && catalog.brandCompat) || {};
    const direct = table[a] && table[a][b];
    if (direct) return direct;
    const rev = table[b] && table[b][a];
    if (rev) return rev;
    return { ok: false, note: '不同品牌接口可能不同，请确认或使用转接轨' };
  }

  /**
   * 分析当前布局：连接、闭环、跨品牌、越界、半径、长度、成本等。
   */
  function analyzeLayout(instances, catalog, options) {
    options = options || {};
    const piecesById = catalog.byId || new Map((catalog.pieces || []).map((p) => [p.id, p]));
    const board = options.board || { width: 1400, height: 800 };
    const minRadiusLimit = options.minRadiusLimit == null ? 250 : options.minRadiusLimit;
    const list = (instances || []).filter((i) => piecesById.has(i.pieceId));
    const conn = findConnections(list, piecesById);

    // 全图：顶点 = 每件局部顶点；边 = 每件局部线段 + 外部接缝
    let nodeBase = 0;
    const baseOf = new Map();
    for (const inst of list) {
      const piece = piecesById.get(inst.pieceId);
      baseOf.set(inst.id, nodeBase);
      nodeBase += piece.vertexCount;
    }
    const dsu = new DSU(Math.max(0, nodeBase));
    let edgeCount = 0;
    const pieceEdges = [];
    for (const inst of list) {
      const piece = piecesById.get(inst.pieceId);
      const base = baseOf.get(inst.id);
      for (const [a, b] of piece.localEdges) {
        dsu.union(base + a, base + b);
        edgeCount++;
        pieceEdges.push({ instId: inst.id, pieceId: inst.pieceId, a: base + a, b: base + b });
      }
    }
    for (const j of conn.joints) {
      const pa = piecesById.get(j.a.pieceId), pb = piecesById.get(j.b.pieceId);
      const ga = baseOf.get(j.a.instId) + pa.portVertex[j.a.portIndex];
      const gb = baseOf.get(j.b.instId) + pb.portVertex[j.b.portIndex];
      dsu.union(ga, gb);
      edgeCount++;
    }
    // 按连通分量统计
    const comps = new Map();
    function compOf(node) {
      const r = dsu.find(node);
      if (!comps.has(r)) comps.set(r, { vertices: 0, edges: 0, ports: [], openPorts: [], pieces: new Set(), ids: new Set() });
      return comps.get(r);
    }
    for (let n = 0; n < nodeBase; n++) compOf(n).vertices++;
    // 每个连通分量挂上 piece 信息
    for (const inst of list) {
      const piece = piecesById.get(inst.pieceId);
      const base = baseOf.get(inst.id);
      for (let v = 0; v < piece.vertexCount; v++) {
        const c = compOf(base + v);
        c.pieces.add(inst.id);
        c.ids.add(inst.id);
      }
    }
    // 顶点数需按根聚合：上面 compOf 每个节点调用会累加 vertices，但 compOf 只初始化；我们改为显式累加
    for (const c of comps.values()) c.vertices = 0;
    for (let n = 0; n < nodeBase; n++) compOf(n).vertices++;
    for (const e of pieceEdges) compOf(e.a).edges++;
    for (const j of conn.joints) {
      const pa = piecesById.get(j.a.pieceId);
      const ga = baseOf.get(j.a.instId) + pa.portVertex[j.a.portIndex];
      compOf(ga).edges++;
    }
    for (const rec of conn.records) {
      const piece = piecesById.get(rec.pieceId);
      const g = baseOf.get(rec.instId) + piece.portVertex[rec.portIndex];
      compOf(g).ports.push(rec);
    }
    for (const rec of conn.openPorts) {
      const piece = piecesById.get(rec.pieceId);
      const g = baseOf.get(rec.instId) + piece.portVertex[rec.portIndex];
      compOf(g).openPorts.push(rec);
    }
    const components = [];
    for (const c of comps.values()) {
      if (!c.ports.length && !c.vertices) continue;
      const cycleRank = Math.max(0, c.edges - c.vertices + 1);
      components.push({
        pieces: Array.from(c.pieces), ports: c.ports.length, openPorts: c.openPorts.length,
        edges: c.edges, vertices: c.vertices, cycleRank,
        closed: cycleRank > 0 && c.openPorts.length === 0,
      });
    }
    const loopComponents = components.filter((c) => c.cycleRank > 0);
    const loopCount = loopComponents.reduce((n, c) => n + c.cycleRank, 0);
    const unclosedComponents = components.filter((c) => c.cycleRank === 0 && c.openPorts > 0);
    const deadEndComponents = components.filter((c) => c.cycleRank === 0 && c.openPorts === 0);

    // 跨品牌接缝
    const crossBrandJoints = [];
    const compatibleCrossBrand = [];
    for (const j of conn.joints) {
      if (j.a.brand === j.b.brand) continue;
      const compat = brandCompatibility(catalog, j.a.brand, j.b.brand);
      const item = {
        a: j.a, b: j.b, compat,
        text: brandName(catalog, j.a.brand) + ' ↔ ' + brandName(catalog, j.b.brand),
      };
      if (compat.ok) compatibleCrossBrand.push(item);
      else crossBrandJoints.push(item);
    }

    // 越界
    const offBoard = [];
    for (const inst of list) {
      const piece = piecesById.get(inst.pieceId);
      const b = instanceBBox(inst, piece);
      const over = [];
      if (b[0] < -0.6) over.push('左 ' + Math.round(-b[0]) + 'mm');
      if (b[1] < -0.6) over.push('上 ' + Math.round(-b[1]) + 'mm');
      if (b[2] > board.width + 0.6) over.push('右 ' + Math.round(b[2] - board.width) + 'mm');
      if (b[3] > board.height + 0.6) over.push('下 ' + Math.round(b[3] - board.height) + 'mm');
      if (over.length) offBoard.push({ inst, piece, over });
    }

    // 半径
    let minRadius = null;
    const radiusWarnings = [];
    for (const inst of list) {
      const piece = piecesById.get(inst.pieceId);
      if (piece.radiusMin != null) {
        if (minRadius == null || piece.radiusMin < minRadius) minRadius = piece.radiusMin;
        if (piece.radiusMin < minRadiusLimit) {
          radiusWarnings.push({ inst, piece, radius: piece.radiusMin });
        }
      }
    }

    // 长度、品牌
    let totalLength = 0;
    const brandCounts = {};
    for (const inst of list) {
      const piece = piecesById.get(inst.pieceId);
      totalLength += piece.length || 0;
      brandCounts[piece.brand] = (brandCounts[piece.brand] || 0) + 1;
    }

    // 独立轨道（未与任何其他轨道连接）
    const connectedIds = new Set();
    for (const j of conn.joints) { connectedIds.add(j.a.instId); connectedIds.add(j.b.instId); }
    const isolated = list.filter((i) => !connectedIds.has(i.id) && list.length > 1);

    return {
      pieceCount: list.length,
      joints: conn.joints,
      jointCount: conn.joints.length,
      openPorts: conn.openPorts,
      openCount: conn.openPorts.length,
      components,
      loopComponents,
      loopCount,
      unclosedComponents,
      deadEndComponents,
      crossBrandJoints,
      compatibleCrossBrand,
      offBoard,
      minRadius,
      minRadiusLimit,
      radiusWarnings,
      totalLength,
      brandCounts,
      isolated,
    };
  }

  function brandName(catalog, id) {
    const b = (catalog.brands || []).find((x) => x.id === id);
    return b ? b.name : id;
  }

  // ---------- 物料清单 ----------

  function buildBOM(instances, catalog) {
    const piecesById = catalog.byId || new Map((catalog.pieces || []).map((p) => [p.id, p]));
    const brandOrder = (catalog.brands || []).map((b) => b.id);
    const counts = new Map();
    let totalLength = 0;
    for (const inst of instances || []) {
      const p = piecesById.get(inst.pieceId);
      if (!p) continue;
      totalLength += p.length || 0;
      // 可弯曲轨的不同长度/角度变体共用一个基础件号，按基础件汇总物料。
      const key = p.baseId || p.id;
      if (!counts.has(key)) counts.set(key, { piece: p, qty: 0, flexVariants: new Map(), flexLen: 0, flexMax: 0 });
      const entry = counts.get(key);
      entry.qty++;
      if (p.flexVariant && p.flexParams) {
        const fp = p.flexParams;
        const fk = (fp.shape || 'arc') === 'free' ? 'free:' + p.id : 'arc:' + fp.length + ':' + fp.angle;
        entry.flexLen += p.length || 0;
        entry.flexMax = Math.max(entry.flexMax || 0, p.flexMaxLength || (p.spec && p.spec.length) || 0);
        if (!entry.flexVariants.has(fk)) entry.flexVariants.set(fk, { shape: fp.shape || 'arc', length: fp.length, angle: fp.angle, qty: 0, pieceId: p.id });
        entry.flexVariants.get(fk).qty++;
      }
    }
    const groups = new Map();
    let total = 0, knownTotal = 0, unknownCount = 0, totalPieces = 0;
    for (const [pieceId, entry] of counts.entries()) {
      const piece = entry.piece;
      const qty = entry.qty;
      const unit = piece.price != null && isFinite(piece.price) ? Number(piece.price) : null;
      const hasFlex = entry.flexVariants && entry.flexVariants.size > 0;
      let purchaseQty = null;
      if (hasFlex) {
        const basePiece = piece.baseId ? piecesById.get(piece.baseId) : null;
        const maxLen = entry.flexMax || piece.flexMaxLength
          || (basePiece && (basePiece.flexMaxLength || (basePiece.spec && basePiece.spec.length) || basePiece.length))
          || (piece.spec && piece.spec.length) || piece.length || 1;
        purchaseQty = Math.max(1, Math.ceil((entry.flexLen - 0.05) / maxLen));
      }
      const subtotal = unit != null ? unit * (purchaseQty != null ? purchaseQty : qty) : null;
      if (unit != null) { knownTotal += subtotal; total += subtotal; } else unknownCount += qty;
      totalPieces += qty;
      if (!groups.has(piece.brand)) groups.set(piece.brand, { brand: piece.brand, rows: [], subtotal: 0, unknown: 0 });
      const g = groups.get(piece.brand);
      const pack = piece.pack || 1;
      g.rows.push({
        piece, pieceId, qty, unitPrice: unit, subtotal,
        purchaseQty,
        priceLabel: purchaseQty != null ? '根' : '节',
        flexLength: hasFlex ? entry.flexLen : null,
        packs: pack > 1 ? Math.ceil(qty / pack) : null,
        pack,
        flexVariants: entry.flexVariants && entry.flexVariants.size ? Array.from(entry.flexVariants.values()) : null,
      });
      if (subtotal != null) g.subtotal += subtotal;
      else g.unknown += qty;
    }
    for (const g of groups.values()) {
      g.rows.sort((a, b) => {
        const ca = a.piece.category || '', cb = b.piece.category || '';
        if (ca !== cb) return ca.localeCompare(cb);
        return String(a.piece.code || '').localeCompare(String(b.piece.code || ''), 'zh-CN', { numeric: true });
      });
    }
    const result = Array.from(groups.values()).sort((a, b) => {
      const ia = brandOrder.indexOf(a.brand), ib = brandOrder.indexOf(b.brand);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    return { groups: result, total, knownTotal, unknownCount, totalPieces, totalLength };
  }

  function csvEscape(v) {
    const s = v == null ? '' : String(v);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function bomToCSV(bom, catalog, layoutName) {
    const labels = { straight: '直轨', curve: '弯轨', turnout: '道岔', crossing: '交叉', buffer: '车挡', special: '特殊轨', viaduct: '高架', bridge: '桥梁', flex: '可弯曲轨', accessory: '附件' };
    const lines = [];
    lines.push(['N轨绘 · 物料清单 · 版权所有：Yih亦华'].map(csvEscape).join(','));
    lines.push(['方案', layoutName || '未命名方案'].map(csvEscape).join(','));
    lines.push(['导出时间', new Date().toLocaleString('zh-CN')].map(csvEscape).join(','));
    lines.push('');
    lines.push(['品牌', '系列', '型号', '名称', '类别', '规格', '数量', '包装', '参考单价(元)', '小计(元)', '备注'].map(csvEscape).join(','));
    const brandMap = new Map((catalog.brands || []).map((b) => [b.id, b]));
    for (const g of bom.groups) {
      const brand = brandMap.get(g.brand);
      for (const r of g.rows) {
        const p = r.piece;
        lines.push([
          brand ? brand.name : g.brand,
          brand ? brand.series : '',
          p.code, p.name, labels[p.category] || p.category || '',
          bomRowSpec(r), r.qty,
          r.pack > 1 ? r.pack + ' 件/套（约 ' + r.packs + ' 套）' : '单件',
          r.unitPrice != null ? r.unitPrice.toFixed(2) : '参考价待补',
          r.subtotal != null ? r.subtotal.toFixed(2) : '',
          (p.priceNote || ''),
        ].map(csvEscape).join(','));
      }
    }
    lines.push('');
    lines.push(['合计件数', bom.totalPieces, '估算合计(元)', bom.knownTotal.toFixed(2), '未知价格件数', bom.unknownCount].map(csvEscape).join(','));
    lines.push(['说明', '参考价来自公开渠道调研，按单节/整根折算，不含运费，实际以商家售价为准；可弯曲轨按整根计价（所需整根数按展开总长 ÷ 原长向上取整）。'].map(csvEscape).join(','));
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  function specSummary(piece) {
    const s = piece.spec || {};
    const bits = [];
    if (s.length != null) bits.push('长 ' + fmtNum(s.length) + 'mm');
    if (s.radius != null) bits.push('R' + fmtNum(s.radius));
    if (s.angle != null) bits.push(fmtNum(s.angle) + '°');
    if (s.flexAngle != null && Math.abs(s.flexAngle) >= 0.05) bits.push((s.flexAngle > 0 ? '右弯 ' : '左弯 ') + fmtNum(Math.abs(s.flexAngle)) + '°');
    if (s.flexShape === 'free') bits.push('自由曲线');
    if (s.hand === 'left') bits.push('左开');
    else if (s.hand === 'right') bits.push('右开');
    else if (s.hand === 'wye') bits.push('Y 型');
    if (s.turnoutNumber) bits.push(s.turnoutNumber + ' 号');
    if (s.trackCount && s.trackCount > 1) bits.push(s.trackCount + ' 线');
    if (s.extra) bits.push(s.extra);
    if (s.pack && s.pack > 1) bits.push(s.pack + ' 件/套');
    if (!bits.length && piece.specText) return piece.specText;
    return bits.join(' · ') || '—';
  }

  /** 物料行规格：可弯轨汇总了多种长度/弯度时，列出实际组合，避免只看首个变体。 */
  function bomRowSpec(row) {
    const vs = row && row.flexVariants;
    const roots = row && row.purchaseQty != null ? ` · 需整根 ${row.purchaseQty} 根` : '';
    if (!vs || vs.length <= 1) return specSummary(row.piece) + roots;
    const parts = vs.map((v) => {
      if (v.shape === 'free') return `${fmtNum(v.length)}mm·自由曲线`;
      const rad = v.angle ? v.length / (Math.abs(v.angle) * Math.PI / 180) : null;
      const bend = v.angle ? (v.angle > 0 ? '右' : '左') + fmtNum(Math.abs(v.angle)) + '°' : '直';
      return `${fmtNum(v.length)}mm·${bend}${rad ? '(R' + fmtNum(rad) + ')' : ''}`;
    });
    return `可弯曲 · ${vs.length} 种：${parts.join(' / ')}` + roots;
  }

  function fmtNum(n) {
    if (n == null || !isFinite(n)) return '—';
    if (Math.abs(n - Math.round(n)) < 0.005) return String(Math.round(n));
    return String(Math.round(n * 10) / 10);
  }

  /**
   * 可弯曲轨：给定展开长度 L（mm）与有符号弯曲角度（度，右弯为正、左弯为负），
   * 生成从原点/端口 0 出发的圆弧；半径 R = L / |θ|。角度为 0 时是直轨。
   * 端口 0 固定，端口 1 随弯曲移动；这与“以一端为锚点弯折”的实物操作一致。
   */
  function flexGeometry(length, angleDeg) {
    const L = Math.max(1, Number(length) || 1);
    let a = Number(angleDeg) || 0;
    a = Math.max(-180, Math.min(180, a));
    if (Math.abs(a) < 0.05) {
      return { ports: [[0, 0, 180], [L, 0, 0]], segments: [['S', 0, 0, L, 0]], length: L };
    }
    const rad = Math.abs(a) * DEG;
    const R = L / rad;
    const ex = R * Math.sin(rad);
    const ey = R * (1 - Math.cos(rad));
    if (a > 0) {
      return { ports: [[0, 0, 180], [ex, ey, a]], segments: [['A', 0, R, R, 270, a]], length: L, radius: R };
    }
    return { ports: [[0, 0, 180], [ex, -ey, norm360(a)]], segments: [['A', 0, -R, R, 90, a]], length: L, radius: R };
  }

  /** 可弯曲轨的折线采样点（局部坐标，起点 [0,0]、初始切线沿 +x）；用于节点编辑与自由截断。 */
  function flexGeometryPoints(length, angleDeg) {
    const L = Math.max(1, Number(length) || 1);
    let a = Number(angleDeg) || 0;
    a = Math.max(-180, Math.min(180, a));
    const n = Math.max(12, Math.min(48, Math.ceil(L / 28)));
    const pts = [];
    if (Math.abs(a) < 0.05) {
      for (let i = 0; i <= n; i++) pts.push([L * i / n, 0]);
      return pts;
    }
    const rad = Math.abs(a) * DEG;
    const R = L / rad;
    for (let i = 0; i <= n; i++) {
      const s = L * i / n;
      if (a > 0) {
        const th = 270 * DEG + s / R;
        pts.push([R * Math.cos(th), R + R * Math.sin(th)]);
      } else {
        const th = 90 * DEG - s / R;
        pts.push([R * Math.cos(th), -R + R * Math.sin(th)]);
      }
    }
    return pts;
  }

  /** 由局部折线生成可渲染/可吸附的几何（端口朝向取首/末段切线）。 */
  function flexGeometryFromPoints(points) {
    const pts = (points || []).map((p) => [Number(p[0]) || 0, Number(p[1]) || 0]);
    if (pts.length < 2) pts.push([0, 0], [1, 0]);
    let h0 = 0, h1 = 0;
    for (let i = 1; i < pts.length; i++) {
      if (dist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) > 1e-5) {
        h0 = Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]) / DEG;
        break;
      }
    }
    for (let i = pts.length - 1; i >= 1; i--) {
      if (dist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) > 1e-5) {
        h1 = Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]) / DEG;
        break;
      }
    }
    const segments = [];
    for (let i = 1; i < pts.length; i++) {
      if (dist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) > 0.02) {
        segments.push(['S', pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]]);
      }
    }
    return {
      ports: [[pts[0][0], pts[0][1], norm360(h0 + 180)], [pts[pts.length - 1][0], pts[pts.length - 1][1], norm360(h1)]],
      segments,
      length: polylineLength(pts),
    };
  }

  /** 折线上离给定点最近的位置（局部坐标）。 */
  function nearestOnPolyline(px, py, pts) {
    if (!pts || pts.length < 2) return null;
    let acc = 0, best = null;
    for (let i = 1; i < pts.length; i++) {
      const ax = pts[i - 1][0], ay = pts[i - 1][1];
      const bx = pts[i][0], by = pts[i][1];
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const len = Math.sqrt(len2);
      let t = len2 > EPS ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const x = ax + dx * t, y = ay + dy * t;
      const d = dist(px, py, x, y);
      if (!best || d < best.dist - 1e-9) {
        best = {
          dist: d, index: i - 1, t, x, y,
          along: acc + len * t,
          heading: norm360(Math.atan2(dy, dx) / DEG),
          segLen: len,
        };
      }
      acc += len;
    }
    return best;
  }

  /**
   * 在局部折线的指定弧长位置截断，返回左右两段点列与对应的节点索引。
   * 节点索引按「原始点下标」映射：左段保留 seg 及之前；右段保留 seg+1 及之后。
   */
  function splitPolyline(pts, along, nodes) {
    if (!pts || pts.length < 2) return null;
    const total = polylineLength(pts);
    const at = Math.max(0, Math.min(total, Number(along) || 0));
    if (at <= 0.05 || at >= total - 0.05) return null;
    let acc = 0, seg = 0, t = 0, cut = null;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const len = dist(a[0], a[1], b[0], b[1]);
      if (at <= acc + len + 1e-9 || i === pts.length - 1) {
        seg = i - 1;
        t = len > EPS ? Math.max(0, Math.min(1, (at - acc) / len)) : 0;
        cut = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        break;
      }
      acc += len;
    }
    const oldNodes = Array.isArray(nodes) && nodes.length ? nodes.slice() : [0, pts.length - 1];
    let left, right;
    if (t <= 1e-6) {
      left = pts.slice(0, seg + 1).map((p) => p.slice());
      right = pts.slice(seg).map((p) => p.slice());
    } else {
      left = pts.slice(0, seg + 1).concat([cut]).map((p) => p.slice());
      right = [cut].concat(pts.slice(seg + 1)).map((p) => p.slice());
    }
    const leftNodes = new Set(), rightNodes = new Set();
    for (const k of oldNodes) {
      if (k <= seg) leftNodes.add(k);
      if (k >= seg + 1) rightNodes.add(k - seg);
    }
    leftNodes.add(0); leftNodes.add(left.length - 1);
    rightNodes.add(0); rightNodes.add(right.length - 1);
    return {
      left, right,
      leftNodes: Array.from(leftNodes).filter((k) => k >= 0 && k < left.length).sort((a, b) => a - b),
      rightNodes: Array.from(rightNodes).filter((k) => k >= 0 && k < right.length).sort((a, b) => a - b),
      cut, along: at, total,
      leftLength: polylineLength(left), rightLength: polylineLength(right),
      segIndex: seg, t,
    };
  }

  /** 把折线裁短/延长到目标弧长（保持起点不变；延长沿末端切线方向）。 */
  function adjustPolylineLength(pts, target) {
    if (!pts || pts.length < 2) return pts ? pts.map((p) => p.slice()) : [];
    const cur = polylineLength(pts);
    const want = Math.max(1, Number(target) || cur);
    if (cur >= want - 1e-6) {
      const out = [pts[0].slice()];
      let acc = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const len = dist(a[0], a[1], b[0], b[1]);
        if (acc + len >= want - 1e-9) {
          const t = len > EPS ? Math.max(0, Math.min(1, (want - acc) / len)) : 0;
          if (t > 1e-6) out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
          break;
        }
        out.push(pts[i].slice());
        acc += len;
      }
      if (out.length < 2) out.push([pts[0][0] + 1, pts[0][1]]);
      return out;
    }
    const last = pts[pts.length - 1];
    let dx = 1, dy = 0;
    for (let i = pts.length - 1; i >= 1; i--) {
      const vx = pts[i][0] - pts[i - 1][0], vy = pts[i][1] - pts[i - 1][1];
      const len = Math.hypot(vx, vy);
      if (len > 1e-6) { dx = vx / len; dy = vy / len; break; }
    }
    const extra = want - cur;
    return pts.map((p) => p.slice()).concat([[last[0] + dx * extra, last[1] + dy * extra]]);
  }

  /**
   * 推动可弯曲轨的一个内部节点：按余弦窗口带动邻点，保持起点不动、
   * 总展开长度不变（末端沿曲线滑动/伸缩），返回新的局部点列。
   */
  function pushPolylineNode(base, nodeIndex, target, fixedLength) {
    const pts = (base || []).map((p) => [Number(p[0]) || 0, Number(p[1]) || 0]);
    if (pts.length < 3 || nodeIndex <= 0 || nodeIndex >= pts.length - 1) return { points: pts, trimmedIndex: pts.length - 1, alpha: 0 };
    const L0 = fixedLength != null ? Math.max(1, Number(fixedLength) || polylineLength(pts)) : polylineLength(pts);
    const N = pts.length;
    const dx = (Number(target.x) || 0) - pts[nodeIndex][0];
    const dy = (Number(target.y) || 0) - pts[nodeIndex][1];
    const half = Math.max(2, Math.round((N - 1) * 0.28));
    const w = new Array(N).fill(0);
    for (let j = 0; j < N; j++) {
      const d = Math.abs(j - nodeIndex);
      if (d <= half) w[j] = 0.5 * (1 + Math.cos(Math.PI * d / half));
    }
    w[0] = 0; w[N - 1] = 0; w[nodeIndex] = 1;
    const build = (alpha) => pts.map((p, j) => [p[0] + dx * alpha * w[j], p[1] + dy * alpha * w[j]]);
    const guardIndex = Math.min(N - 1, nodeIndex + 1);
    const nodeDist = (arr) => {
      let s = 0;
      for (let i = 1; i <= guardIndex; i++) s += dist(arr[i - 1][0], arr[i - 1][1], arr[i][0], arr[i][1]);
      return s;
    };
    const maxNodeDist = Math.max(1, L0 - Math.min(4, L0 * 0.05));
    let alpha = 1;
    if (nodeDist(build(1)) > maxNodeDist) {
      let lo = 0, hi = 1;
      for (let it = 0; it < 24; it++) {
        const mid = (lo + hi) / 2;
        if (nodeDist(build(mid)) <= maxNodeDist) lo = mid; else hi = mid;
      }
      alpha = lo;
    }
    let cur = build(alpha);
    let trimmedIndex = N - 1;
    const total = polylineLength(cur);
    if (total > L0 + 0.01) {
      const out = [cur[0].slice()];
      let acc = 0;
      for (let i = 1; i < cur.length; i++) {
        const a = cur[i - 1], b = cur[i];
        const len = dist(a[0], a[1], b[0], b[1]);
        if (acc + len >= L0 - 1e-9) {
          const t = len > EPS ? Math.max(0, Math.min(1, (L0 - acc) / len)) : 0;
          if (t > 1e-6) out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
          trimmedIndex = i - 1;
          break;
        }
        out.push(cur[i].slice());
        acc += len;
        trimmedIndex = i;
      }
      cur = out;
    }
    cur = adjustPolylineLength(cur, L0);
    if (cur.length < 2) cur = [[0, 0], [L0, 0]];
    return { points: cur, trimmedIndex, alpha, length: L0 };
  }

  /** 折线的最小曲率半径（三点外接圆近似）；用于自由曲线半径提示。 */
  function approxMinRadius(points) {
    const pts = points || [];
    let min = Infinity;
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      const ab = dist(a[0], a[1], b[0], b[1]);
      const bc = dist(b[0], b[1], c[0], c[1]);
      const ca = dist(c[0], c[1], a[0], a[1]);
      const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
      if (area2 < 1e-7 || ab * bc * ca < 1e-9) continue;
      const R = ab * bc * ca / (2 * area2);
      if (R < min) min = R;
    }
    return isFinite(min) ? min : null;
  }

  // ---------- 导出 ----------
  return {
    DEG, EPS, JOIN_POS_TOL, JOIN_ANG_TOL, RAIL_GAUGE, SLEEPER_SPACING,
    norm360, angleDelta, dist, dist2, rotateVec, transformLocal, worldToLocal, portWorld,
    arcPoints, segmentToPoints, polylineLength, pointAtDistance, offsetPolyline,
    distancePointToPolyline, preparePiece, prepareCatalog, findConnections,
    placementPreview, moveSnapPreview, instanceBBox, hitTest, instancesInRect,
    connectedGroup, rotateInstances, analyzeLayout, brandCompatibility, brandName,
    buildBOM, bomToCSV, specSummary, bomRowSpec, fmtNum, flexGeometry,
    flexGeometryPoints, flexGeometryFromPoints, nearestOnPolyline, splitPolyline,
    adjustPolylineLength, pushPolylineNode, approxMinRadius,
  };
});
