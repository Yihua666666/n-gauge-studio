/*!
 * N轨绘 · Canvas 渲染器
 * 负责画布、总览小地图、轨道库预览 SVG、示例缩略图与图纸导出。
 */
(function (root) {
  'use strict';
  const G = root.NGGeometry;
  const DEG = Math.PI / 180;

  const BRAND_COLORS = {
    kato: '#4275ad',
    tomix: '#3f875d',
    changming: '#be4d3d',
    naiba: '#ad7a35',
  };

  const TRACK_STYLE = {
    kato: { bedOuter: '#7e705b', bedInner: '#a1957e', sleeper: '#5f513e', rail: '#4b4237', railTop: '#f1e7d4' },
    tomix: { bedOuter: '#736c60', bedInner: '#989082', sleeper: '#514d46', rail: '#45433e', railTop: '#efe9dc' },
    changming: { bedOuter: '#7b6e5d', bedInner: '#a19582', sleeper: '#665a4b', rail: '#4b4238', railTop: '#f2e9d8' },
    naiba: { bedOuter: '#7d6b52', bedInner: '#a38c6c', sleeper: '#6b4f33', rail: '#4d3f2e', railTop: '#f3e8d1' },
    default: { bedOuter: '#7c6f5c', bedInner: '#9e927d', sleeper: '#5e5140', rail: '#4a4136', railTop: '#f2e9d8' },
  };

  function styleFor(piece) {
    return TRACK_STYLE[piece.brand] || TRACK_STYLE.default;
  }

  function rr(ctx, x, y, w, h, r) {
    const rad = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  function strokePolyline(ctx, pts) {
    if (!pts || !pts.length) return;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  }

  function tracePath(ctx, pts) {
    strokePolyline(ctx, pts);
  }

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  /** 在导出图纸上绘制矢量品牌标记（避免载入外部图片导致 Canvas 被污染） */
  function drawBrandMark(ctx, x, y, s) {
    ctx.save();
    rr(ctx, x, y, s, s, s * 0.24);
    ctx.fillStyle = '#1b3a31'; ctx.fill();
    ctx.strokeStyle = 'rgba(236, 212, 170, .35)'; ctx.lineWidth = 1;
    rr(ctx, x + .5, y + .5, s - 1, s - 1, s * 0.24); ctx.stroke();
    const pad = s * 0.235, top = y + s * 0.21, bottom = y + s * 0.72, w = s * 0.125;
    ctx.fillStyle = '#f8f3e7';
    rr(ctx, x + pad, top, w, bottom - top, w * 0.45); ctx.fill();
    rr(ctx, x + s - pad - w, top, w, bottom - top, w * 0.45); ctx.fill();
    ctx.fillStyle = '#e2b268';
    ctx.beginPath();
    ctx.moveTo(x + pad, top); ctx.lineTo(x + pad + w, top);
    ctx.lineTo(x + s - pad, bottom); ctx.lineTo(x + s - pad - w, bottom);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(226, 178, 104, .9)';
    ctx.lineWidth = Math.max(1.3, s * 0.035);
    ctx.beginPath(); ctx.moveTo(x + s * .28, y + s * .84); ctx.lineTo(x + s * .72, y + s * .84); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + s * .28, y + s * .91); ctx.lineTo(x + s * .72, y + s * .91); ctx.stroke();
    ctx.restore();
  }

  // ---------------------------------------------------------------------
  // 单件轨道绘制（局部坐标，单位 mm；y 向下）
  // ---------------------------------------------------------------------
  function drawDeck(ctx, piece, pxUnit, zoom) {
    if (!piece.isBridge && !piece.isViaduct) return;
    const paths = piece.paths;
    if (!paths.length) return;
    if (piece.isViaduct) {
      const w = piece.isDouble ? 27 : 34;
      // 混凝土桥面
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (const p of paths) { strokePolyline(ctx, p.pts); ctx.strokeStyle = 'rgba(74, 63, 47, .22)'; ctx.lineWidth = w + 4; ctx.stroke(); }
      for (const p of paths) { strokePolyline(ctx, p.pts); ctx.strokeStyle = '#a99f8d'; ctx.lineWidth = w; ctx.stroke(); }
      for (const p of paths) { strokePolyline(ctx, p.pts); ctx.strokeStyle = '#c7beac'; ctx.lineWidth = w - 4; ctx.stroke(); }
      // 桥面边缘
      for (const p of paths) {
        for (const side of [-1, 1]) {
          const edge = G.offsetPolyline(p.pts, side * (w / 2 - 1.5));
          strokePolyline(ctx, edge); ctx.strokeStyle = 'rgba(92, 83, 66, .5)'; ctx.lineWidth = Math.max(1.2, 0.9 * pxUnit); ctx.stroke();
        }
      }
    } else {
      const w = piece.isDouble ? 27 : 31;
      // 钢桥 / 桁架桥
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (const p of paths) { strokePolyline(ctx, p.pts); ctx.strokeStyle = 'rgba(40, 38, 33, .26)'; ctx.lineWidth = w + 4; ctx.stroke(); }
      for (const p of paths) { strokePolyline(ctx, p.pts); ctx.strokeStyle = '#555a54'; ctx.lineWidth = w; ctx.stroke(); }
      for (const p of paths) { strokePolyline(ctx, p.pts); ctx.strokeStyle = '#7e8078'; ctx.lineWidth = w - 4; ctx.stroke(); }
      // 两侧主梁
      for (const p of paths) {
        for (const side of [-1, 1]) {
          const edge = G.offsetPolyline(p.pts, side * (w / 2 - 1.4));
          strokePolyline(ctx, edge); ctx.strokeStyle = '#464a45'; ctx.lineWidth = Math.max(1.4, 1.1 * pxUnit); ctx.stroke();
        }
      }
      // 桁架斜撑
      if (/truss|桁架/i.test(piece.name || '') || /truss/i.test(piece.section || '')) {
        ctx.strokeStyle = 'rgba(52, 56, 51, .72)';
        ctx.lineWidth = Math.max(1.1, 0.8 * pxUnit);
        for (const p of paths) {
          const len = G.polylineLength(p.pts);
          const half = w / 2 - 2;
          let side = 1;
          for (let at = 7; at < len - 4; at += 17) {
            const a = G.pointAtDistance(p.pts, at);
            const b = G.pointAtDistance(p.pts, at + 15);
            const nax = -a.ty, nay = a.tx, nbx = -b.ty, nby = b.tx;
            ctx.beginPath();
            ctx.moveTo(a.x + nax * half * side, a.y + nay * half * side);
            ctx.lineTo(b.x - nbx * half * side, b.y - nby * half * side);
            ctx.stroke();
            side *= -1;
          }
        }
      }
    }
  }

  /**
   * @param {CanvasRenderingContext2D} ctx 当前已变换到轨道局部坐标
   */
  function drawPieceLocal(ctx, piece, opts) {
    const pxUnit = opts.pxUnit || 1;
    const zoom = opts.zoom || 1;
    const pal = styleFor(piece);
    const op = opts.opacity == null ? 1 : opts.opacity;
    if (op < 1) ctx.globalAlpha = op;
    const paths = piece.paths;

    drawDeck(ctx, piece, pxUnit, zoom);

    // 道床（奶霸为裸轨，无整体路基）
    if (!piece.bare) {
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (const p of paths) { strokePolyline(ctx, p.pts); ctx.strokeStyle = 'rgba(39, 31, 22, .20)'; ctx.lineWidth = 26 + 2.4; ctx.stroke(); }
      for (const p of paths) { strokePolyline(ctx, p.pts); ctx.strokeStyle = pal.bedOuter; ctx.lineWidth = 26; ctx.stroke(); }
      for (const p of paths) { strokePolyline(ctx, p.pts); ctx.strokeStyle = pal.bedInner; ctx.lineWidth = 22.4; ctx.stroke(); }
      // 道床中间略亮的石砟带
      for (const p of paths) { strokePolyline(ctx, p.pts); ctx.strokeStyle = 'rgba(236, 225, 205, .12)'; ctx.lineWidth = 12; ctx.stroke(); }
    }

    // 枕木
    if (zoom > 0.22 && piece.sleepers && piece.sleepers.length) {
      const slW = Math.max(1.9, 1.05 * pxUnit);
      if (piece.bare) {
        // 裸轨在板面上投下一点柔和阴影
        ctx.strokeStyle = 'rgba(32, 25, 16, .22)';
        ctx.lineWidth = slW + Math.max(0.8, 0.7 * pxUnit);
        ctx.lineCap = 'butt';
        ctx.beginPath();
        const halfS = 7.4;
        for (const s of piece.sleepers) {
          const nx = -s[3], ny = s[2];
          ctx.moveTo(s[0] - nx * halfS + 0.7, s[1] - ny * halfS + 1.1);
          ctx.lineTo(s[0] + nx * halfS + 0.7, s[1] + ny * halfS + 1.1);
        }
        ctx.stroke();
      }
      ctx.strokeStyle = pal.sleeper;
      ctx.lineWidth = slW;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      const half = piece.bare ? 7.4 : 6.8;
      for (const s of piece.sleepers) {
        const nx = -s[3], ny = s[2];
        ctx.moveTo(s[0] - nx * half, s[1] - ny * half);
        ctx.lineTo(s[0] + nx * half, s[1] + ny * half);
      }
      ctx.stroke();
      // 枕木高光细线（增强质感）
      if (zoom > 0.5) {
        ctx.strokeStyle = 'rgba(255, 243, 220, .10)';
        ctx.lineWidth = Math.max(0.5, 0.35 * pxUnit);
        ctx.beginPath();
        for (const s of piece.sleepers) {
          const nx = -s[3], ny = s[2];
          ctx.moveTo(s[0] - nx * (half - 1), s[1] - ny * (half - 1) - 0.7);
          ctx.lineTo(s[0] + nx * (half - 1), s[1] + ny * (half - 1) - 0.7);
        }
        ctx.stroke();
      }
    }

    // 钢轨
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const outerW = Math.max(2.45, 1.75 * pxUnit);
    const innerW = Math.max(1.0, 0.82 * pxUnit);
    for (const rp of piece.railPaths) {
      strokePolyline(ctx, rp);
      ctx.strokeStyle = 'rgba(30, 26, 21, .35)';
      ctx.lineWidth = outerW + Math.max(1.0, 0.7 * pxUnit);
      ctx.stroke();
    }
    for (const rp of piece.railPaths) {
      strokePolyline(ctx, rp);
      ctx.strokeStyle = pal.rail;
      ctx.lineWidth = outerW;
      ctx.stroke();
    }
    for (const rp of piece.railPaths) {
      strokePolyline(ctx, rp);
      ctx.strokeStyle = pal.railTop;
      ctx.lineWidth = innerW;
      ctx.stroke();
    }

    // 车挡
    if (piece.bufferStop) {
      const b = piece.bufferStop;
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.angle);
      ctx.fillStyle = 'rgba(23, 18, 12, .28)';
      rr(ctx, -2.4, -8.6, 5.2, 18.6, 1.6); ctx.fill();
      ctx.fillStyle = '#b94f3d';
      rr(ctx, -1.6, -8.2, 3.8, 16.4, 1.3); ctx.fill();
      ctx.fillStyle = '#f4ebd8';
      rr(ctx, -1.6, -8.2, 1.25, 16.4, 0.6); ctx.fill();
      ctx.fillStyle = '#c9b99c';
      rr(ctx, 2.2, -10.5, 1.7, 21, 0.8); ctx.fill();
      ctx.restore();
    }

    if (op < 1) ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------------
  // 渲染器
  // ---------------------------------------------------------------------
  class Renderer {
    constructor(opts) {
      this.canvas = opts.canvas;
      this.ctx = this.canvas.getContext('2d');
      this.minimap = opts.minimap;
      this.minimapCtx = this.minimap ? this.minimap.getContext('2d') : null;
      this.catalog = opts.catalog;
      this.state = null;
      this.icon = new Image();
      this.icon.src = 'assets/icon.png';
      this._mm = null;
      this._dpr = 1;
    }

    setCatalog(catalog) { this.catalog = catalog; }

    resize() {
      const c = this.canvas;
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, c.clientWidth), h = Math.max(1, c.clientHeight);
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
      this._dpr = dpr;
      this.cssW = w; this.cssH = h;
    }

    fitView(board, mode) {
      const w = this.cssW || this.canvas.clientWidth || 800;
      const h = this.cssH || this.canvas.clientHeight || 600;
      const pad = { left: 66, right: 52, top: 76, bottom: 62 };
      const availW = Math.max(120, w - pad.left - pad.right);
      const availH = Math.max(100, h - pad.top - pad.bottom);
      let zoom = Math.min(availW / board.width, availH / board.height);
      zoom = clamp(zoom, 0.12, 3.6);
      const x = pad.left + (availW - board.width * zoom) / 2;
      const y = pad.top + (availH - board.height * zoom) / 2;
      return { x, y, zoom, mode: mode || 'board' };
    }

    screenOf(view, wx, wy) {
      return { x: view.x + wx * view.zoom, y: view.y + wy * view.zoom };
    }

    worldOf(view, sx, sy) {
      return { x: (sx - view.x) / view.zoom, y: (sy - view.y) / view.zoom };
    }

    setState(state) { this.state = state; }

    render(state) {
      if (state) this.state = state;
      const st = this.state;
      if (!st) return;
      this.resize();
      const ctx = this.ctx, dpr = this._dpr, W = this.cssW, H = this.cssH;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const { view, board } = st;
      const zoom = view.zoom;
      const bx = view.x, by = view.y, bw = board.width * zoom, bh = board.height * zoom;

      // 底板与网格（屏幕坐标）
      this._drawBoard(ctx, bx, by, bw, bh, st, false);
      // 标尺
      this._drawRulers(ctx, st, false);
      // 轨道（世界坐标）
      ctx.save();
      ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * view.x, dpr * view.y);
      this._drawTracksWorld(ctx, st, { zoom, pxUnit: 1 / zoom, selection: st.selection || new Set(), hoverId: st.hoverId, placement: st.placement, exportMode: false });
      ctx.restore();
      // 叠加：端口、选择框、标签、吸附、框选
      this._drawPorts(ctx, st);
      this._drawSelectionBrackets(ctx, st);
      this._drawSnap(ctx, st);
      this._drawLabels(ctx, st);
      this._drawGhostPorts(ctx, st);
      this._drawFlexEdit(ctx, st);
      if (st.drag && st.drag.marquee) this._drawMarquee(ctx, st.drag.marquee);
      this._drawMinimap(st);
    }

    // ---------- Board ----------
    _drawBoard(ctx, bx, by, bw, bh, st, exportMode) {
      const radius = exportMode ? 5 : 7;
      ctx.save();
      ctx.shadowColor = exportMode ? 'rgba(40, 30, 16, .18)' : 'rgba(0, 0, 0, .42)';
      ctx.shadowBlur = exportMode ? 24 : 34;
      ctx.shadowOffsetY = exportMode ? 10 : 14;
      ctx.fillStyle = '#f8f3e7';
      rr(ctx, bx, by, bw, bh, radius); ctx.fill();
      ctx.restore();

      ctx.save();
      rr(ctx, bx, by, bw, bh, radius); ctx.clip();
      // 纸面渐变
      const g = ctx.createLinearGradient(bx, by, bx + bw * .75, by + bh);
      g.addColorStop(0, 'rgba(255, 252, 245, .92)');
      g.addColorStop(.55, 'rgba(248, 243, 232, .35)');
      g.addColorStop(1, 'rgba(236, 228, 211, .55)');
      ctx.fillStyle = g; ctx.fillRect(bx, by, bw, bh);
      // 纸面细点
      const dot = exportMode ? 'rgba(114, 98, 72, .10)' : 'rgba(114, 98, 72, .13)';
      ctx.fillStyle = dot;
      const stepPx = 22;
      for (let y = by + 11; y < by + bh; y += stepPx) {
        for (let x = bx + 11; x < bx + bw; x += stepPx) {
          ctx.fillRect(x, y, 1, 1);
        }
      }
      // 网格
      if (st.showGrid) {
        const zoom = st.view.zoom;
        let minor = 50;
        if (minor * zoom < 15) minor = 100;
        if (minor * zoom < 11) minor = 200;
        const major = minor * 2;
        ctx.lineWidth = 1;
        for (let x = 0; x <= st.board.width + 0.01; x += minor) {
          const sx = bx + x * zoom;
          const isMajor = Math.abs((x / major) - Math.round(x / major)) < 1e-6;
          ctx.strokeStyle = isMajor ? 'rgba(113, 97, 70, .19)' : 'rgba(113, 97, 70, .10)';
          ctx.beginPath(); ctx.moveTo(Math.round(sx) + .5, by); ctx.lineTo(Math.round(sx) + .5, by + bh); ctx.stroke();
        }
        for (let y = 0; y <= st.board.height + 0.01; y += minor) {
          const sy = by + y * zoom;
          const isMajor = Math.abs((y / major) - Math.round(y / major)) < 1e-6;
          ctx.strokeStyle = isMajor ? 'rgba(113, 97, 70, .19)' : 'rgba(113, 97, 70, .10)';
          ctx.beginPath(); ctx.moveTo(bx, Math.round(sy) + .5); ctx.lineTo(bx + bw, Math.round(sy) + .5); ctx.stroke();
        }
      }
      ctx.restore();

      // 边框与内描线
      ctx.save();
      ctx.strokeStyle = exportMode ? 'rgba(78, 66, 46, .38)' : 'rgba(66, 56, 39, .42)';
      ctx.lineWidth = 1.2;
      rr(ctx, bx + .5, by + .5, bw - 1, bh - 1, radius); ctx.stroke();
      if (!exportMode) {
        ctx.strokeStyle = 'rgba(255, 255, 255, .45)';
        ctx.lineWidth = 1;
        rr(ctx, bx + 3.5, by + 3.5, bw - 7, bh - 7, Math.max(2, radius - 2)); ctx.stroke();
      }
      ctx.restore();
    }

    _drawRulers(ctx, st, exportMode) {
      if (!st.showRulers && exportMode) return;
      const { view, board } = st;
      const zoom = view.zoom;
      const bx = view.x, by = view.y, bw = board.width * zoom, bh = board.height * zoom;
      if (exportMode) return; // export has its own rulers
      const W = this.cssW, H = this.cssH;
      if (bw < 160 || bh < 100) return;
      if (by < 34 || bx < 34) { /* still allow partial */ }
      const light = 'rgba(247, 241, 228, .54)';
      const dim = 'rgba(247, 241, 228, .34)';
      // 选择步长
      let step = 200;
      if (bw < 500) step = 500;
      if (bw < 260) step = 1000;
      if (bw > 1400) step = 100;
      const topY = by - 22;
      const leftX = bx - 24;
      ctx.save();
      ctx.strokeStyle = 'rgba(247, 241, 228, .22)';
      ctx.lineWidth = 1;
      if (topY > 8) {
        ctx.beginPath(); ctx.moveTo(bx, topY + .5); ctx.lineTo(bx + bw, topY + .5); ctx.stroke();
        for (let x = 0; x <= board.width + 0.01; x += step) {
          const sx = Math.round(bx + x * zoom) + .5;
          const isEnd = x <= 0.01 || x >= board.width - 0.01;
          ctx.beginPath(); ctx.moveTo(sx, topY - 3); ctx.lineTo(sx, topY + (isEnd ? 5 : 3)); ctx.stroke();
          ctx.fillStyle = x === 0 || x === board.width ? light : dim;
          ctx.font = '500 8.8px "Segoe UI", "Microsoft YaHei UI", sans-serif';
          ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
          let label = String(Math.round(x));
          if (x === 0) { ctx.textAlign = 'left'; label = '0'; }
          if (x === board.width) { ctx.textAlign = 'right'; label = Math.round(x) + ' mm'; }
          ctx.fillText(label, sx, topY - 6);
        }
      }
      if (leftX > 8) {
        ctx.beginPath(); ctx.moveTo(leftX + .5, by); ctx.lineTo(leftX + .5, by + bh); ctx.stroke();
        let labels = 0;
        for (let y = 0; y <= board.height + 0.01; y += step) {
          const sy = Math.round(by + y * zoom) + .5;
          const isEnd = y <= 0.01 || y >= board.height - 0.01;
          ctx.beginPath(); ctx.moveTo(leftX - 3, sy); ctx.lineTo(leftX + (isEnd ? 5 : 3), sy); ctx.stroke();
          ctx.fillStyle = isEnd ? light : dim;
          ctx.font = '500 8.8px "Segoe UI", "Microsoft YaHei UI", sans-serif';
          ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
          ctx.fillText(String(Math.round(y)), leftX - 6, sy);
          labels++;
        }
        // 旋转的单位标注
        ctx.save();
        ctx.translate(Math.max(9, leftX - 34), by + bh / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = 'rgba(247, 241, 228, .32)';
        ctx.font = '500 8px "Segoe UI", "Microsoft YaHei UI", sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('mm · 底板 ' + board.width + ' × ' + board.height, 0, 0);
        ctx.restore();
      }
      ctx.restore();
    }

    // ---------- Tracks ----------
    _visible(inst, piece, view, W, H, pad) {
      const b = G.instanceBBox(inst, piece);
      const sx0 = view.x + b[0] * view.zoom, sy0 = view.y + b[1] * view.zoom;
      const sx1 = view.x + b[2] * view.zoom, sy1 = view.y + b[3] * view.zoom;
      const p = pad == null ? 40 : pad;
      return !(sx1 < -p || sx0 > W + p || sy1 < -p || sy0 > H + p);
    }

    _drawTracksWorld(ctx, st, o) {
      const zoom = o.zoom;
      const W = o.exportMode ? 1e9 : (this.cssW || 9999);
      const H = o.exportMode ? 1e9 : (this.cssH || 9999);
      const selection = o.selection || new Set();
      const hoverId = o.hoverId;
      const visibleInstances = st.instances.filter((inst) => {
        const piece = this.catalog.byId.get(inst.pieceId);
        return piece && this._visible(inst, piece, st.view, W, H, 60);
      });

      // 选中/悬停底光
      if (!o.exportMode) {
        for (const inst of visibleInstances) {
          const piece = this.catalog.byId.get(inst.pieceId);
          const isSel = selection.has(inst.id);
          const isHover = inst.id === hoverId;
          if (!isSel && !isHover) continue;
          ctx.save();
          ctx.translate(inst.x, inst.y); ctx.rotate(inst.rot * DEG);
          const color = isSel ? 'rgba(214, 106, 52, .30)' : 'rgba(255, 243, 214, .18)';
          ctx.strokeStyle = color;
          ctx.lineJoin = 'round'; ctx.lineCap = 'round';
          const wide = piece.isBridge || piece.isViaduct ? (piece.isDouble ? 46 : 50) : 36;
          for (const p of piece.paths) { strokePolyline(ctx, p.pts); ctx.lineWidth = wide; ctx.stroke(); }
          ctx.restore();
        }
      }

      // 实际轨道
      for (const inst of visibleInstances) {
        const piece = this.catalog.byId.get(inst.pieceId);
        if (!piece) continue;
        ctx.save();
        ctx.translate(inst.x, inst.y);
        ctx.rotate(inst.rot * DEG);
        drawPieceLocal(ctx, piece, { zoom, pxUnit: o.pxUnit });
        ctx.restore();
      }

      // 放置幽灵
      if (o.placement && o.placement.preview) {
        const pl = o.placement;
        const piece = pl.piece;
        const inst = pl.preview.inst;
        const snapped = pl.preview.snapped;
        ctx.save();
        ctx.translate(inst.x, inst.y); ctx.rotate(inst.rot * DEG);
        ctx.strokeStyle = snapped ? 'rgba(63, 138, 92, .34)' : 'rgba(220, 140, 62, .28)';
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        const wide = piece.isBridge || piece.isViaduct ? 48 : 37;
        for (const p of piece.paths) { strokePolyline(ctx, p.pts); ctx.lineWidth = wide; ctx.stroke(); }
        ctx.restore();
        ctx.save();
        ctx.translate(inst.x, inst.y); ctx.rotate(inst.rot * DEG);
        ctx.globalAlpha = 0.86;
        drawPieceLocal(ctx, piece, { zoom: zoom * 1.02, pxUnit: o.pxUnit });
        ctx.restore();
      }
    }

    // ---------- Overlay ----------
    _drawPorts(ctx, st) {
      if (st.mode === 'pan' && !st.placement) return;
      if (st.isExport) return;
      const { view } = st;
      const openPorts = st.openPorts || [];
      const placing = st.mode === 'place' && st.placement;
      const target = placing && st.placement.preview && st.placement.preview.snapped ? st.placement.preview.target : null;
      ctx.save();
      for (const p of openPorts) {
        if (target && p.instId === target.instId && p.portIndex === target.portIndex) continue;
        const sx = view.x + p.x * view.zoom, sy = view.y + p.y * view.zoom;
        if (sx < -12 || sy < -12 || sx > this.cssW + 12 || sy > this.cssH + 12) continue;
        const isSel = st.selection && st.selection.has(p.instId);
        const r = placing ? 4.8 : (isSel ? 4.2 : 3.1);
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fillStyle = placing ? 'rgba(252, 249, 242, .96)' : 'rgba(252, 249, 242, .88)';
        ctx.fill();
        ctx.lineWidth = placing ? 1.7 : 1.4;
        ctx.strokeStyle = isSel ? 'rgba(193, 138, 69, .95)' : 'rgba(170, 118, 54, .78)';
        ctx.stroke();
        if (isSel) {
          ctx.beginPath(); ctx.arc(sx, sy, 1.35, 0, Math.PI * 2); ctx.fillStyle = 'rgba(170, 118, 54, .9)'; ctx.fill();
        }
      }
      // 选中轨道的已连接端口
      if (st.selection && st.selection.size && st.joints) {
        for (const j of st.joints) {
          for (const side of [j.a, j.b]) {
            if (!st.selection.has(side.instId)) continue;
            const sx = view.x + side.x * view.zoom, sy = view.y + side.y * view.zoom;
            if (sx < -10 || sy < -10 || sx > this.cssW + 10 || sy > this.cssH + 10) continue;
            if (openPorts.some((p) => p.instId === side.instId && p.portIndex === side.portIndex)) continue;
            ctx.beginPath(); ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(63, 138, 92, .92)'; ctx.fill();
            ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(252, 249, 242, .95)'; ctx.stroke();
          }
        }
      }
      ctx.restore();
    }

    _drawGhostPorts(ctx, st) {
      if (st.isExport || !st.placement || !st.placement.preview) return;
      const pl = st.placement, prev = pl.preview, view = st.view;
      if (!prev.inst) return;
      const ghost = Object.assign({ id: '__ghost' }, prev.inst);
      ctx.save();
      for (let i = 0; i < pl.piece.ports.length; i++) {
        if (prev.snapped && i === prev.portIndex) continue;
        const p = G.portWorld(ghost, pl.piece, i);
        const sx = view.x + p.x * view.zoom, sy = view.y + p.y * view.zoom;
        if (sx < -10 || sy < -10 || sx > this.cssW + 10 || sy > this.cssH + 10) continue;
        ctx.beginPath(); ctx.arc(sx, sy, 3.6, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(253, 250, 243, .94)'; ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(193, 138, 69, .95)'; ctx.stroke();
      }
      ctx.restore();
    }

    _drawSelectionBrackets(ctx, st) {
      if (st.isExport || !st.selection || !st.selection.size) return;
      const { view } = st;
      const selected = st.instances.filter((i) => st.selection.has(i.id));
      if (!selected.length) return;
      ctx.save();
      let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
      for (const inst of selected) {
        const piece = this.catalog.byId.get(inst.pieceId);
        if (!piece) continue;
        const b = G.instanceBBox(inst, piece);
        const x0 = view.x + b[0] * view.zoom - 6, y0 = view.y + b[1] * view.zoom - 6;
        const x1 = view.x + b[2] * view.zoom + 6, y1 = view.y + b[3] * view.zoom + 6;
        gx0 = Math.min(gx0, x0); gy0 = Math.min(gy0, y0); gx1 = Math.max(gx1, x1); gy1 = Math.max(gy1, y1);
        this._brackets(ctx, x0, y0, x1 - x0, y1 - y0, 'rgba(206, 112, 57, .92)');
      }
      if (selected.length > 1) {
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(206, 112, 57, .55)';
        ctx.lineWidth = 1;
        rr(ctx, gx0 - 3, gy0 - 3, gx1 - gx0 + 6, gy1 - gy0 + 6, 6); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    _brackets(ctx, x, y, w, h, color) {
      const len = Math.min(9, w / 3, h / 3);
      ctx.strokeStyle = color; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y + len); ctx.lineTo(x, y); ctx.lineTo(x + len, y);
      ctx.moveTo(x + w - len, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + len);
      ctx.moveTo(x + w, y + h - len); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - len, y + h);
      ctx.moveTo(x + len, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - len);
      ctx.stroke();
    }

    _drawSnap(ctx, st) {
      if (st.isExport) return;
      const view = st.view;
      let target = null;
      if (st.mode === 'place' && st.placement && st.placement.preview && st.placement.preview.snapped) {
        target = st.placement.preview.target;
      } else if (st.drag && st.drag.snapTarget) {
        target = st.drag.snapTarget;
      }
      if (!target) return;
      const sx = view.x + target.x * view.zoom, sy = view.y + target.y * view.zoom;
      ctx.save();
      // 外圈柔光
      const grd = ctx.createRadialGradient(sx, sy, 2, sx, sy, 22);
      grd.addColorStop(0, 'rgba(63, 138, 92, .34)');
      grd.addColorStop(1, 'rgba(63, 138, 92, 0)');
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.arc(sx, sy, 22, 0, Math.PI * 2); ctx.fill();
      // 环
      ctx.beginPath(); ctx.arc(sx, sy, 10, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(63, 138, 92, .16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, .9)'; ctx.lineWidth = 4.2; ctx.stroke();
      ctx.strokeStyle = '#3f8a5c'; ctx.lineWidth = 2.1; ctx.stroke();
      ctx.beginPath(); ctx.arc(sx, sy, 2.6, 0, Math.PI * 2); ctx.fillStyle = '#3f8a5c'; ctx.fill();
      // 标签
      const label = st.drag ? '松手吸附' : '点击放置';
      ctx.font = '600 9px "Microsoft YaHei UI", "Segoe UI", sans-serif';
      const tw = ctx.measureText(label).width;
      const lx = clamp(sx + 14, 8, this.cssW - tw - 26), ly = clamp(sy - 30, 8, this.cssH - 26);
      ctx.fillStyle = 'rgba(45, 105, 72, .96)';
      rr(ctx, lx, ly, tw + 18, 21, 7); ctx.fill();
      ctx.fillStyle = '#f8f4e9';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + 9, ly + 11);
      // 小勾
      ctx.strokeStyle = '#f8f4e9'; ctx.lineWidth = 1.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(lx + tw + 7, ly + 10); ctx.lineTo(lx + tw + 9.5, ly + 12.5); ctx.lineTo(lx + tw + 13.5, ly + 8); ctx.stroke();
      ctx.restore();
    }

    _drawLabels(ctx, st) {
      if (st.isExport && !st.showLabels) return;
      if (!st.showLabels && !(st.selection && st.selection.size)) return;
      if (st.view.zoom < 0.26) return;
      const view = st.view;
      const labels = [];
      for (const inst of st.instances) {
        const piece = this.catalog.byId.get(inst.pieceId);
        if (!piece) continue;
        const selected = st.selection && st.selection.has(inst.id);
        if (!st.showLabels && !selected) continue;
        const b = G.instanceBBox(inst, piece);
        const sx0 = view.x + b[0] * view.zoom, sy0 = view.y + b[1] * view.zoom;
        const sx1 = view.x + b[2] * view.zoom, sy1 = view.y + b[3] * view.zoom;
        if (sx1 < -100 || sy1 < -40 || sx0 > this.cssW + 100 || sy0 > this.cssH + 40) continue;
        labels.push({ inst, piece, x: (sx0 + sx1) / 2, y: sy0, selected });
      }
      if (!labels.length) return;
      ctx.save();
      ctx.font = '600 8.6px "Segoe UI", "Microsoft YaHei UI", sans-serif';
      for (const lab of labels) {
        const text = lab.piece.code;
        const tw = ctx.measureText(text).width;
        const w = tw + 24;
        const x = clamp(lab.x - w / 2, 4, this.cssW - w - 4);
        const y = clamp(lab.y - 24, 4, this.cssH - 20);
        ctx.fillStyle = 'rgba(253, 250, 243, .94)';
        rr(ctx, x, y, w, 18, 6); ctx.fill();
        ctx.strokeStyle = lab.selected ? 'rgba(193, 138, 69, .7)' : 'rgba(196, 184, 160, .6)';
        ctx.lineWidth = 1; ctx.stroke();
        ctx.beginPath(); ctx.arc(x + 8, y + 9, 2.6, 0, Math.PI * 2); ctx.fillStyle = BRAND_COLORS[lab.piece.brand] || '#888'; ctx.fill();
        ctx.fillStyle = '#3e4d45'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(text, x + 14, y + 9.5);
      }
      ctx.restore();
    }

    _drawMarquee(ctx, rect) {
      const x = Math.min(rect.x0, rect.x1), y = Math.min(rect.y0, rect.y1);
      const w = Math.abs(rect.x1 - rect.x0), h = Math.abs(rect.y1 - rect.y0);
      ctx.save();
      ctx.fillStyle = 'rgba(210, 160, 95, .13)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(236, 205, 158, .9)';
      ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
      ctx.strokeRect(x + .5, y + .5, w, h);
      ctx.restore();
    }

    // ---------- Minimap ----------
    _drawFlexEdit(ctx, st) {
      const fe = st.flexEdit;
      if (!fe || st.exportMode) return;
      const view = st.view, z = view.zoom;
      if (fe.mode === 'node') {
        const nodes = fe.nodes || [];
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          const sx = view.x + n.x * z, sy = view.y + n.y * z;
          const isSel = fe.selected === i, isHover = fe.hover === i;
          ctx.save();
          if (n.endpoint) {
            ctx.fillStyle = '#fffdf8'; ctx.strokeStyle = 'rgba(126, 100, 64, .9)'; ctx.lineWidth = 1.8;
            ctx.beginPath(); ctx.rect(sx - 4.5, sy - 4.5, 9, 9); ctx.fill(); ctx.stroke();
            ctx.fillStyle = 'rgba(126, 100, 64, .85)'; ctx.beginPath(); ctx.arc(sx, sy, 1.7, 0, Math.PI * 2); ctx.fill();
          } else {
            const r = isSel || isHover ? 7.5 : 6;
            ctx.shadowColor = 'rgba(20, 30, 22, .3)'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 1;
            ctx.fillStyle = isSel ? '#c9762f' : (isHover ? '#fff7e8' : '#fffdf8');
            ctx.strokeStyle = isSel ? '#a85d22' : '#b9833f'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
            ctx.shadowBlur = 0; ctx.shadowOffsetY = 0; ctx.stroke();
            if (isSel || isHover) {
              ctx.strokeStyle = 'rgba(201, 118, 47, .4)'; ctx.lineWidth = 3;
              ctx.beginPath(); ctx.arc(sx, sy, r + 4, 0, Math.PI * 2); ctx.stroke();
            }
          }
          ctx.restore();
        }
      } else if (fe.mode === 'cut' && fe.hover) {
        const h = fe.hover;
        const sx = view.x + h.x * z, sy = view.y + h.y * z;
        const ang = (h.heading || 0) * Math.PI / 180;
        const nx = -Math.sin(ang), ny = Math.cos(ang);
        const half = 19;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(255, 253, 248, .96)'; ctx.lineWidth = 6.5;
        ctx.beginPath(); ctx.moveTo(sx - nx * half, sy - ny * half); ctx.lineTo(sx + nx * half, sy + ny * half); ctx.stroke();
        ctx.strokeStyle = '#c9502f'; ctx.lineWidth = 2.4; ctx.setLineDash([6, 4]);
        ctx.beginPath(); ctx.moveTo(sx - nx * half, sy - ny * half); ctx.lineTo(sx + nx * half, sy + ny * half); ctx.stroke();
        ctx.setLineDash([]);
        ctx.shadowColor = 'rgba(20, 30, 22, .3)'; ctx.shadowBlur = 6;
        ctx.fillStyle = '#fffdf8'; ctx.strokeStyle = '#c9502f'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(sx, sy, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.beginPath(); ctx.moveTo(sx - 3.2, sy - 3.2); ctx.lineTo(sx + 3.2, sy + 3.2); ctx.moveTo(sx + 3.2, sy - 3.2); ctx.lineTo(sx - 3.2, sy + 3.2); ctx.stroke();
        const label = fe.cutMode === 'left' ? '只留起点侧' : fe.cutMode === 'right' ? '只留终点侧' : '切成两段';
        ctx.font = '600 11px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
        const tw = ctx.measureText(label).width;
        const bw = tw + 16, bh = 22, bx = Math.max(4, Math.min(this.cssW - bw - 4, sx - bw / 2)), by = Math.max(4, sy - 44);
        ctx.fillStyle = 'rgba(33, 53, 45, .94)';
        if (typeof ctx.roundRect === 'function') { ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 7); ctx.fill(); }
        else ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = '#fbf3e3'; ctx.textBaseline = 'middle'; ctx.fillText(label, bx + 8, by + bh / 2 + 0.5);
        ctx.restore();
      }
    }

    _drawMinimap(st) {
      const c = this.minimap;
      if (!c) return;
      const dpr = window.devicePixelRatio || 1;
      const cw = 168, ch = 104;
      if (c.width !== Math.round(cw * dpr) || c.height !== Math.round(ch * dpr)) {
        c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr);
      }
      const ctx = this.minimapCtx;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      const b = st.board;
      const pad = 8;
      const scale = Math.min((cw - pad * 2) / b.width, (ch - pad * 2) / b.height);
      const ox = (cw - b.width * scale) / 2, oy = (ch - b.height * scale) / 2;
      this._mm = { ox, oy, scale, cw, ch };
      // 底板
      ctx.fillStyle = 'rgba(248, 243, 231, .16)';
      ctx.fillRect(ox, oy, b.width * scale, b.height * scale);
      ctx.strokeStyle = 'rgba(248, 243, 231, .28)';
      ctx.lineWidth = .8;
      ctx.strokeRect(ox + .5, oy + .5, b.width * scale - 1, b.height * scale - 1);
      // 轨道
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const inst of st.instances) {
        const piece = this.catalog.byId.get(inst.pieceId);
        if (!piece) continue;
        const selected = st.selection && st.selection.has(inst.id);
        ctx.strokeStyle = selected ? '#e29a58' : 'rgba(247, 240, 224, .78)';
        ctx.lineWidth = selected ? 1.7 : 1.15;
        for (const p of piece.paths) {
          ctx.beginPath();
          for (let i = 0; i < p.pts.length; i++) {
            const wx = inst.x + p.pts[i][0] * Math.cos(inst.rot * DEG) - p.pts[i][1] * Math.sin(inst.rot * DEG);
            const wy = inst.y + p.pts[i][0] * Math.sin(inst.rot * DEG) + p.pts[i][1] * Math.cos(inst.rot * DEG);
            const x = ox + wx * scale, y = oy + wy * scale;
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }
      // 视口
      const vx = (0 - st.view.x) / st.view.zoom, vy = (0 - st.view.y) / st.view.zoom;
      const vw = this.cssW / st.view.zoom, vh = this.cssH / st.view.zoom;
      const rx = clamp(ox + vx * scale, ox, ox + b.width * scale);
      const ry = clamp(oy + vy * scale, oy, oy + b.height * scale);
      const rw = clamp(ox + (vx + vw) * scale, ox, ox + b.width * scale) - rx;
      const rh = clamp(oy + (vy + vh) * scale, oy, oy + b.height * scale) - ry;
      ctx.fillStyle = 'rgba(193, 138, 69, .10)';
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = 'rgba(236, 212, 170, .86)';
      ctx.lineWidth = 1.1;
      ctx.strokeRect(rx + .5, ry + .5, Math.max(1, rw - 1), Math.max(1, rh - 1));
    }

    minimapToWorld(clientX, clientY) {
      if (!this._mm || !this.minimap) return null;
      const r = this.minimap.getBoundingClientRect();
      const mx = (clientX - r.left) / r.width * 168;
      const my = (clientY - r.top) / r.height * 104;
      const { ox, oy, scale } = this._mm;
      return { x: (mx - ox) / scale, y: (my - oy) / scale };
    }

    // ---------- 导出图纸 ----------
    renderSheet(st) {
      const catalog = this.catalog;
      const board = st.board;
      const instances = st.instances;
      const dpr = 1;
      // 内容范围
      let minX = 0, minY = 0, maxX = board.width, maxY = board.height;
      for (const inst of instances) {
        const piece = catalog.byId.get(inst.pieceId);
        if (!piece) continue;
        const b = G.instanceBBox(inst, piece);
        minX = Math.min(minX, b[0]); minY = Math.min(minY, b[1]);
        maxX = Math.max(maxX, b[2]); maxY = Math.max(maxY, b[3]);
      }
      const contentW = Math.max(80, maxX - minX), contentH = Math.max(80, maxY - minY);
      let scale = Math.min(2.2, 3300 / contentW);
      if (contentH * scale > 2100) scale = 2100 / contentH;
      scale = Math.max(0.8, scale);
      const padX = 88, headTop = 110;
      const rulerLeft = 58, rulerTop = 64;
      const bw = contentW * scale, bh = contentH * scale;
      const sheetW = Math.round(padX * 2 + rulerLeft + bw);
      const boardTop = headTop + rulerTop;
      const footerTop = boardTop + bh + 48;
      const footerH = 176;
      const sheetH = Math.round(footerTop + footerH + 46);
      const canvas = document.createElement('canvas');
      canvas.width = sheetW; canvas.height = sheetH;
      const ctx = canvas.getContext('2d');
      // 纸张底色
      ctx.fillStyle = '#f7f2e7';
      ctx.fillRect(0, 0, sheetW, sheetH);
      // 细微纸点
      ctx.fillStyle = 'rgba(108, 92, 68, .08)';
      for (let y = 12; y < sheetH; y += 24) for (let x = 12; x < sheetW; x += 24) ctx.fillRect(x, y, 1, 1);

      // 页眉
      let textX = padX;
      drawBrandMark(ctx, padX, 40, 44);
      textX = padX + 56;
      ctx.fillStyle = '#21352d';
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = '700 21px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
      ctx.fillText('N轨绘', textX, 62);
      ctx.font = '600 8px "Segoe UI", "Microsoft YaHei UI", sans-serif';
      ctx.fillStyle = 'rgba(33, 53, 45, .52)';
      ctx.fillText('N - G A U G E   L A Y O U T   S T U D I O', textX + 1, 77);
      // 右侧标题
      ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#21352d';
      ctx.font = '700 17px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
      ctx.fillText(st.name || '未命名方案', sheetW - padX, 61);
      ctx.font = '500 9.5px "Segoe UI", "Microsoft YaHei UI", sans-serif';
      ctx.fillStyle = 'rgba(33, 53, 45, .58)';
      ctx.fillText('N 比例 1:160 · 轨距 9 mm · 方案图纸', sheetW - padX, 78);
      // 页眉分隔线
      ctx.strokeStyle = 'rgba(74, 62, 43, .22)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padX, 96.5); ctx.lineTo(sheetW - padX, 96.5); ctx.stroke();
      ctx.strokeStyle = 'rgba(193, 138, 69, .9)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(padX, 96.5); ctx.lineTo(padX + 48, 96.5); ctx.stroke();

      // 内容变换
      const originX = padX + rulerLeft - minX * scale;
      const originY = boardTop - minY * scale;
      const boardLeft = originX, boardTopPx = boardTop;
      // 底板阴影 + 底板
      const bx = originX, by = originY, bwp = board.width * scale, bhp = board.height * scale;
      ctx.save();
      ctx.shadowColor = 'rgba(40, 30, 16, .20)'; ctx.shadowBlur = 26; ctx.shadowOffsetY = 10;
      ctx.fillStyle = '#f8f3e7';
      rr(ctx, bx, by, bwp, bhp, 5); ctx.fill();
      ctx.restore();
      // 网格
      ctx.save();
      rr(ctx, bx, by, bwp, bhp, 5); ctx.clip();
      ctx.fillStyle = 'rgba(255, 253, 247, .55)'; ctx.fillRect(bx, by, bwp, bhp);
      if (st.showGrid) {
        const minor = 50;
        for (let x = 0; x <= board.width + .01; x += minor) {
          const sx = bx + x * scale;
          ctx.strokeStyle = Math.round(x) % 100 === 0 ? 'rgba(113, 97, 70, .18)' : 'rgba(113, 97, 70, .09)';
          ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(Math.round(sx) + .5, by); ctx.lineTo(Math.round(sx) + .5, by + bhp); ctx.stroke();
        }
        for (let y = 0; y <= board.height + .01; y += minor) {
          const sy = by + y * scale;
          ctx.strokeStyle = Math.round(y) % 100 === 0 ? 'rgba(113, 97, 70, .18)' : 'rgba(113, 97, 70, .09)';
          ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(bx, Math.round(sy) + .5); ctx.lineTo(bx + bwp, Math.round(sy) + .5); ctx.stroke();
        }
      }
      ctx.restore();
      ctx.strokeStyle = 'rgba(78, 66, 46, .34)'; ctx.lineWidth = 1.2;
      rr(ctx, bx + .5, by + .5, bwp - 1, bhp - 1, 5); ctx.stroke();

      // 轨道
      ctx.save();
      ctx.setTransform(scale, 0, 0, scale, originX, originY);
      this._drawTracksWorld(ctx, {
        instances, catalog, view: { x: originX, y: originY, zoom: scale },
        selection: new Set(), hoverId: null, placement: null,
        showLabels: st.showLabels,
      }, { zoom: scale, pxUnit: 1 / scale, selection: new Set(), hoverId: null, placement: null, exportMode: true });
      ctx.restore();

      // 标尺（深色）
      const drawExportRulers = () => {
        const ink = 'rgba(45, 55, 47, .62)', dim = 'rgba(45, 55, 47, .4)';
        let step = 200;
        if (board.width * scale > 1600) step = 200;
        else if (board.width * scale < 700) step = 100;
        const topY = by - 26;
        ctx.save();
        ctx.strokeStyle = 'rgba(60, 54, 42, .32)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(bx, topY + .5); ctx.lineTo(bx + bwp, topY + .5); ctx.stroke();
        ctx.font = '500 10px "Segoe UI", "Microsoft YaHei UI", sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        for (let x = 0; x <= board.width + .01; x += step) {
          const sx = Math.round(bx + x * scale) + .5;
          const isEnd = x <= .01 || x >= board.width - .01;
          ctx.beginPath(); ctx.moveTo(sx, topY - 4); ctx.lineTo(sx, topY + (isEnd ? 6 : 4)); ctx.stroke();
          ctx.fillStyle = isEnd ? ink : dim;
          let label = String(Math.round(x));
          ctx.textAlign = 'center';
          if (x === 0) { ctx.textAlign = 'left'; label = '0'; }
          if (x === board.width) { ctx.textAlign = 'right'; label = Math.round(x) + ' mm'; }
          ctx.fillText(label, sx, topY - 8);
        }
        const leftX = bx - 26;
        ctx.beginPath(); ctx.moveTo(leftX + .5, by); ctx.lineTo(leftX + .5, by + bhp); ctx.stroke();
        for (let y = 0; y <= board.height + .01; y += step) {
          const sy = Math.round(by + y * scale) + .5;
          const isEnd = y <= .01 || y >= board.height - .01;
          ctx.beginPath(); ctx.moveTo(leftX - 4, sy); ctx.lineTo(leftX + (isEnd ? 6 : 4), sy); ctx.stroke();
          ctx.fillStyle = isEnd ? ink : dim;
          ctx.font = '500 10px "Segoe UI", "Microsoft YaHei UI", sans-serif';
          ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
          ctx.fillText(String(Math.round(y)), leftX - 8, sy);
        }
        ctx.save();
        ctx.translate(Math.max(16, leftX - 38), by + bhp / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = dim;
        ctx.font = '500 9px "Segoe UI", "Microsoft YaHei UI", sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('mm · 底板 ' + board.width + ' × ' + board.height, 0, 0);
        ctx.restore();
        ctx.restore();
      };
      drawExportRulers();

      // 型号标签（可选）
      if (st.showLabels) {
        const view = { x: originX, y: originY, zoom: scale };
        ctx.save();
        ctx.font = '600 9px "Segoe UI", "Microsoft YaHei UI", sans-serif';
        for (const inst of instances) {
          const piece = catalog.byId.get(inst.pieceId);
          if (!piece) continue;
          const b = G.instanceBBox(inst, piece);
          const x = view.x + (b[0] + b[2]) / 2 * scale;
          const y = view.y + b[1] * scale - 8;
          const text = piece.code;
          const tw = ctx.measureText(text).width;
          ctx.fillStyle = 'rgba(253, 250, 243, .92)';
          rr(ctx, x - tw / 2 - 9, y - 9, tw + 18, 17, 5); ctx.fill();
          ctx.strokeStyle = 'rgba(160, 146, 120, .6)'; ctx.lineWidth = 1; ctx.stroke();
          ctx.fillStyle = BRAND_COLORS[piece.brand] || '#888';
          ctx.beginPath(); ctx.arc(x - tw / 2 - 4, y - 0.5, 2.2, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#3e4d45'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.fillText(text, x - tw / 2 + 1, y);
        }
        ctx.restore();
      }

      // 页脚信息块
      const fx = padX, fy = footerTop, fw = sheetW - padX * 2, fh = footerH;
      ctx.save();
      const grd = ctx.createLinearGradient(fx, fy, fx + fw, fy + fh);
      grd.addColorStop(0, '#264a3e');
      grd.addColorStop(.55, '#1a382f');
      grd.addColorStop(1, '#132b24');
      ctx.fillStyle = grd;
      rr(ctx, fx, fy, fw, fh, 16); ctx.fill();
      ctx.strokeStyle = 'rgba(236, 212, 170, .2)'; ctx.lineWidth = 1;
      rr(ctx, fx + .5, fy + .5, fw - 1, fh - 1, 16); ctx.stroke();
      // 装饰圆
      ctx.save();
      rr(ctx, fx, fy, fw, fh, 16); ctx.clip();
      ctx.strokeStyle = 'rgba(236, 212, 170, .10)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(fx + fw - 40, fy + fh + 20, 150, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(fx + fw - 40, fy + fh + 20, 190, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();

      const info = G.analyzeLayout(instances, catalog, { board, minRadiusLimit: st.minRadiusLimit == null ? 250 : st.minRadiusLimit });
      const bom = G.buildBOM(instances, catalog);
      const leftW = Math.max(300, fw * 0.36);
      // 左侧标题
      ctx.fillStyle = 'rgba(248, 242, 228, .5)';
      ctx.font = '600 8.5px "Segoe UI", "Microsoft YaHei UI", sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('N 比例铁路沙盘 · 方案图纸', fx + 26, fy + 35);
      ctx.fillStyle = '#f8f3e7';
      ctx.font = '700 24px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
      let title = st.name || '未命名方案';
      if (title.length > 18) title = title.slice(0, 17) + '…';
      ctx.fillText(title, fx + 26, fy + 68);
      ctx.fillStyle = 'rgba(248, 242, 228, .62)';
      ctx.font = '500 10px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
      ctx.fillText('1:160 · 轨距 9 mm · 底板 ' + board.width + ' × ' + board.height + ' mm', fx + 26, fy + 90);
      // 品牌统计
      const brandNames = { kato: 'KATO', tomix: 'TOMIX', changming: '长鸣', naiba: '奶霸' };
      let bx2 = fx + 26;
      ctx.font = '500 9px "Segoe UI", "Microsoft YaHei UI", sans-serif';
      for (const b of (catalog.brands || [])) {
        const n = info.brandCounts[b.id] || 0;
        if (!n) continue;
        ctx.beginPath(); ctx.arc(bx2 + 3, fy + 117, 3, 0, Math.PI * 2); ctx.fillStyle = BRAND_COLORS[b.id] || '#c18a45'; ctx.fill();
        ctx.fillStyle = 'rgba(248, 242, 228, .72)';
        ctx.fillText((brandNames[b.id] || b.name) + ' ' + n, bx2 + 10, fy + 120);
        bx2 += ctx.measureText((brandNames[b.id] || b.name) + ' ' + n).width + 24;
      }
      // 统计列
      const stats = [
        ['轨道件数', String(info.pieceCount), '件'],
        ['轨道总长', (info.totalLength / 1000).toFixed(2), 'm'],
        ['闭合环线', String(info.loopCount), '条'],
        ['最小半径', info.minRadius != null ? 'R' + G.fmtNum(info.minRadius) : '—', ''],
        ['估算参考价', '￥' + Math.round(bom.knownTotal).toLocaleString('zh-CN'), ''],
      ];
      const statsX = fx + leftW + 16;
      const statsW = fw - leftW - 42;
      const colW = statsW / stats.length;
      stats.forEach((s, i) => {
        const x = statsX + i * colW;
        ctx.fillStyle = 'rgba(248, 242, 228, .46)';
        ctx.font = '500 8.5px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        ctx.fillText(s[0], x, fy + 50);
        ctx.fillStyle = '#f8f3e7';
        ctx.font = '700 24px Georgia, "Times New Roman", serif';
        ctx.fillText(s[1], x, fy + 82);
        if (s[2]) {
          const sw = ctx.measureText(s[1]).width;
          ctx.fillStyle = 'rgba(236, 212, 170, .7)';
          ctx.font = '500 9px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
          ctx.fillText(s[2], x + sw + 2, fy + 82);
        }
        if (i > 0) {
          ctx.strokeStyle = 'rgba(248, 242, 228, .10)'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(x - 12.5, fy + 42); ctx.lineTo(x - 12.5, fy + 88); ctx.stroke();
        }
      });
      // 右下角日期与声明
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = 'rgba(248, 242, 228, .40)';
      ctx.font = '500 8px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
      const d = new Date();
      const dateStr = d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日';
      ctx.fillText('出图日期 ' + dateStr + '   ·   轨道规格与参考价来自公开资料，施工前请以实物复核', fx + 26, fy + fh - 22);
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(236, 212, 170, .72)';
      ctx.font = '600 9px "Segoe UI", "Microsoft YaHei UI", sans-serif';
      ctx.fillText('N 轨 绘  ·  N - G A U G E  L A Y O U T  S T U D I O', fx + fw - 26, fy + fh - 22);
      ctx.restore();

      // 页脚下方留白小字
      ctx.fillStyle = 'rgba(33, 53, 45, .34)';
      ctx.font = '500 8px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('本图由 N轨绘 生成 · 非官方工具，与各轨道厂商无关联 · 版权所有：Yih亦华', sheetW / 2, sheetH - 18);

      return canvas;
    }

    // ---------- 示例缩略图 ----------
    renderThumb(canvas, sample, catalog) {
      const dpr = window.devicePixelRatio || 1;
      const cw = 560, ch = 252;
      canvas.width = cw; canvas.height = ch;
      const ctx = canvas.getContext('2d');
      const board = sample.board;
      const pad = 26;
      const scale = Math.min((cw - pad * 2) / board.width, (ch - pad * 2) / board.height);
      const ox = (cw - board.width * scale) / 2, oy = (ch - board.height * scale) / 2;
      // background
      ctx.fillStyle = '#f4eee2';
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = 'rgba(255, 253, 247, .6)';
      ctx.fillRect(ox, oy, board.width * scale, board.height * scale);
      // grid
      ctx.strokeStyle = 'rgba(113, 97, 70, .09)'; ctx.lineWidth = 1;
      for (let gx = ox; gx <= ox + board.width * scale + .1; gx += 50 * scale) { ctx.beginPath(); ctx.moveTo(Math.round(gx) + .5, oy); ctx.lineTo(Math.round(gx) + .5, oy + board.height * scale); ctx.stroke(); }
      for (let gy = oy; gy <= oy + board.height * scale + .1; gy += 50 * scale) { ctx.beginPath(); ctx.moveTo(ox, Math.round(gy) + .5); ctx.lineTo(ox + board.width * scale, Math.round(gy) + .5); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(70, 58, 40, .3)'; ctx.lineWidth = 1.2;
      ctx.strokeRect(ox + .5, oy + .5, board.width * scale - 1, board.height * scale - 1);

      // world-to-thumb
      const map = (x, y) => [ox + x * scale, oy + y * scale];
      // ballast
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const pathsWorld = [];
      for (const inst of sample.pieces) {
        const piece = catalog.byId.get(inst.pieceId);
        if (!piece) continue;
        for (const p of piece.paths) {
          const pts = p.pts.map(([lx, ly]) => {
            const [wx, wy] = G.transformLocal(inst, lx, ly);
            return map(wx, wy);
          });
          pathsWorld.push({ pts, piece });
        }
      }
      for (const { pts, piece } of pathsWorld) {
        if (piece.bare) continue;
        ctx.strokeStyle = 'rgba(54, 43, 30, .22)'; ctx.lineWidth = 7.5;
        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]); ctx.stroke();
      }
      for (const { pts, piece } of pathsWorld) {
        if (piece.bare) continue;
        const pal = styleFor(piece);
        ctx.strokeStyle = pal.bedInner; ctx.lineWidth = 6.2;
        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]); ctx.stroke();
      }
      // sleepers (screen-space every ~9px)
      ctx.strokeStyle = 'rgba(83, 67, 48, .82)'; ctx.lineWidth = 1.15; ctx.lineCap = 'butt';
      for (const { pts } of pathsWorld) {
        let acc = 0;
        for (let i = 1; i < pts.length; i++) {
          const ax = pts[i - 1][0], ay = pts[i - 1][1], bx = pts[i][0], by = pts[i][1];
          const segLen = Math.hypot(bx - ax, by - ay);
          if (segLen < .01) continue;
          const tx = (bx - ax) / segLen, ty = (by - ay) / segLen;
          const nx = -ty, ny = tx;
          let d = (9 - (acc % 9)) % 9;
          while (d <= segLen) {
            const x = ax + tx * d, y = ay + ty * d;
            ctx.beginPath(); ctx.moveTo(x - nx * 3.8, y - ny * 3.8); ctx.lineTo(x + nx * 3.8, y + ny * 3.8); ctx.stroke();
            d += 9;
          }
          acc += segLen;
        }
      }
      // rails
      for (const { pts } of pathsWorld) {
        // offset rails ±2.2px via normals
        for (const side of [-1, 1]) {
          ctx.strokeStyle = '#4a4136'; ctx.lineWidth = 1.0;
          ctx.beginPath();
          for (let i = 0; i < pts.length; i++) {
            const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
            let tx = next[0] - prev[0], ty = next[1] - prev[1];
            const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
            const x = pts[i][0] + (-ty) * side * 2.25, y = pts[i][1] + tx * side * 2.25;
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }
      // brand accent corner
      ctx.fillStyle = BRAND_COLORS[sample.brand] || '#c18a45';
      ctx.beginPath(); ctx.arc(17, 17, 4.5, 0, Math.PI * 2); ctx.fill();
      void dpr;
    }
  }

  // ---------------------------------------------------------------------
  // 轨道库预览 SVG
  // ---------------------------------------------------------------------
  function previewSVG(piece) {
    // 可弯曲轨的库内预览：用一段示意弧线表达“可弯”，实际放置后的几何由
    // 右侧的展开长度 / 弯曲角度控制（默认直轨）。
    if (piece.category === 'flex' && !piece.flexVariant && G && typeof G.flexGeometry === 'function') {
      const baseLen = (piece.spec && piece.spec.length) || piece.length || 800;
      piece = G.preparePiece(Object.assign({}, piece, { geometry: G.flexGeometry(baseLen, 55), id: piece.id + '@preview' }));
    }
    const b = piece.bbox;
    const bw = Math.max(1, b[2] - b[0]), bh = Math.max(1, b[3] - b[1]);
    const scale = Math.min(0.86, 82 / bw, 38 / Math.max(bh, 10));
    const ox = 50 - (b[0] + bw / 2) * scale;
    const oy = 30 - (b[1] + bh / 2) * scale;
    const pal = styleFor(piece);
    const parts = [];
    parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60" aria-hidden="true">`);
    parts.push(`<g transform="translate(${ox.toFixed(2)} ${oy.toFixed(2)}) scale(${scale.toFixed(3)})" fill="none" stroke-linecap="round" stroke-linejoin="round">`);
    // deck
    if (piece.isBridge || piece.isViaduct) {
      const w = piece.isDouble ? 27 : 32;
      for (const p of piece.paths) parts.push(`<path d="${pathD(p.pts)}" stroke="${piece.isViaduct ? '#c7beac' : '#7b7d76'}" stroke-width="${w}"/>`);
    }
    // ballast (bare rail for 奶霸: no roadbed)
    if (!piece.bare) {
      for (const p of piece.paths) parts.push(`<path d="${pathD(p.pts)}" stroke="${pal.bedOuter}" stroke-width="25"/>`);
      for (const p of piece.paths) parts.push(`<path d="${pathD(p.pts)}" stroke="${pal.bedInner}" stroke-width="21.5"/>`);
    }
    // sleepers
    if (piece.sleepers && piece.sleepers.length) {
      let d = '';
      for (const s of piece.sleepers) {
        const nx = -s[3], ny = s[2], half = 6.6;
        d += `M${(s[0] - nx * half).toFixed(2)} ${(s[1] - ny * half).toFixed(2)}L${(s[0] + nx * half).toFixed(2)} ${(s[1] + ny * half).toFixed(2)}`;
      }
      parts.push(`<path d="${d}" stroke="${pal.sleeper}" stroke-width="2.2" stroke-linecap="butt"/>`);
    }
    // rails
    for (const rp of piece.railPaths) parts.push(`<path d="${pathD(rp)}" stroke="${pal.rail}" stroke-width="2.5"/>`);
    for (const rp of piece.railPaths) parts.push(`<path d="${pathD(rp)}" stroke="${pal.railTop}" stroke-width="1.0"/>`);
    // buffer
    if (piece.bufferStop) {
      const bf = piece.bufferStop;
      const deg = bf.angle * 180 / Math.PI;
      parts.push(`<g transform="translate(${bf.x.toFixed(2)} ${bf.y.toFixed(2)}) rotate(${deg.toFixed(1)})"><rect x="-2" y="-9" width="4" height="18" rx="1.2" fill="#b94f3d" stroke="#8f3b2e" stroke-width=".8"/><rect x="-2" y="-9" width="1.4" height="18" fill="#f4ebd8" stroke="none"/></g>`);
    }
    parts.push('</g></svg>');
    return parts.join('');
  }

  function pathD(pts) {
    if (!pts || !pts.length) return '';
    let d = `M${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
    for (let i = 1; i < pts.length; i++) d += `L${pts[i][0].toFixed(2)} ${pts[i][1].toFixed(2)}`;
    return d;
  }

  root.NGRenderer = { Renderer, previewSVG, BRAND_COLORS, TRACK_STYLE, styleFor };
})(typeof window !== 'undefined' ? window : globalThis);
