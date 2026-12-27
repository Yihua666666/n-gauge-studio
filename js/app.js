/*!
 * N轨绘 · N-Gauge Layout Studio
 * 应用控制器：轨道库、画布交互、历史记录、检查、物料、导入导出。
 */
(function () {
  'use strict';
  const G = window.NGGeometry;
  const R = window.NGRenderer;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const STORAGE_KEY = 'ngauge-studio.autosave.v1';
  const STORAGE_META_KEY = 'ngauge-studio.meta.v1';
  const FORMAT = 'ngauge-studio/layout';
  const APP_VERSION = 1;

  const CAT_LABELS = {
    straight: '直轨', curve: '弯轨', turnout: '道岔', crossing: '交叉', buffer: '车挡',
    special: '特殊轨', viaduct: '高架', bridge: '桥梁', flex: '可弯曲', accessory: '附件', tram: '路面电车',
  };
  const CAT_ORDER = ['straight', 'curve', 'turnout', 'crossing', 'buffer', 'special', 'viaduct', 'bridge', 'flex', 'accessory', 'tram'];
  const BRAND_NAMES = { kato: 'KATO', tomix: 'TOMIX', changming: '长鸣', naiba: '奶霸' };

  function deepClone(v) { return JSON.parse(JSON.stringify(v)); }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function safeName(s) {
    return String(s || '未命名方案').replace(/[\\/:*?"<>|\r\n\t]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 48) || '未命名方案';
  }
  function basename(p) {
    if (!p) return '';
    return String(p).replace(/\\/g, '/').split('/').pop();
  }
  function dist2(ax, ay, bx, by) { const dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }
  function fmtMoney(n) {
    if (n == null || !isFinite(n)) return '—';
    return '¥' + Math.round(n).toLocaleString('zh-CN');
  }
  function fmtCoord(n) { return Math.round(n * 10) / 10; }
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename || 'download';
    document.body.appendChild(a); a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1200);
  }
  function downloadText(text, filename, mime) {
    downloadBlob(new Blob([text], { type: mime || 'text/plain;charset=utf-8' }), filename);
  }
  function dataUrlToBlob(dataUrl) {
    const [head, body] = dataUrl.split(',');
    const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/png';
    const bin = atob(body);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  class App {
    constructor() {
      this.catalog = G.prepareCatalog(window.NG_CATALOG || { pieces: [], brands: [] });
      this.samples = Array.isArray(window.NG_SAMPLES) ? window.NG_SAMPLES : [];
      this.renderer = new R.Renderer({ canvas: $('#canvas'), minimap: $('#minimap'), catalog: this.catalog });
      this.state = {
        name: '未命名方案',
        note: '',
        board: { width: 1400, height: 800 },
        instances: [],
        selection: new Set(),
        view: { x: 0, y: 0, zoom: 0.55 },
        showGrid: true,
        showLabels: false,
        minRadiusLimit: 250,
        allowCrossBrand: false,
      };
      this.ui = {
        brand: (this.catalog.brands[0] && this.catalog.brands[0].id) || 'kato',
        category: 'all',
        search: '',
        tool: 'select',
        tab: 'plan',
        placement: null,
        drag: null,
        hoverId: null,
        pointer: null,
        spaceHeld: false,
        cardPress: null,
        suppressCardClick: false,
        menusOpen: null,
        welcomeOpen: false,
        confirm: null,
        restored: null,
        welcomeRendered: false,
        flexEditBefore: null,
        flexTab: 'arc',
        flexTabInstId: null,
        flexCutMode: 'split',
        flexSelectedNode: null,
        flexHoverNode: null,
        flexCutHover: null,
      };
      this.history = { undo: [], redo: [] };
      this.file = { path: null, name: null };
      this.rev = 0;
      this.savedRev = 0;
      this.derived = { conn: null, analysis: null, bom: null };
      this._renderQueued = false;
      this._autosaveTimer = null;
      this._idSeq = 1;
      this._lastPointerClient = null;
      this.bind();
      this.renderer.resize();
      this.buildCatalogUI();
      this.renderWelcomeTemplates();
      this.init().catch((err) => {
        console.error(err);
        this.toast('初始化遇到问题：' + (err && err.message ? err.message : err), 'error');
      });
    }

    // ==================================================================
    // 初始化与数据恢复
    // ==================================================================
    async init() {
      this.refreshDerived();
      const restored = await this.loadAutosave();
      if (restored && restored.instances && restored.instances.length) {
        this.applyProjectData(restored, { keepView: false });
        this.file.path = null; this.file.name = null;
        this.state.view = this.renderer.fitView(this.state.board);
        this.rev = 0; this.savedRev = 0;
        this.history.undo = []; this.history.redo = [];
        this.ui.restored = restored;
        this.updateAll();
        this.closeWelcome(false);
        if (restored._unknown) this.toast('已恢复上次编辑；' + restored._unknown + ' 件未知轨道已忽略', 'warn');
      } else {
        if (restored) this.ui.restored = restored;
        this.applyProjectData(this.blankData(), { keepView: false });
        this.state.view = this.renderer.fitView(this.state.board);
        this.updateAll();
        this.openWelcome();
      }
      this.bindRendererResize();
    }

    blankData() {
      return {
        name: '未命名方案', note: '', board: { width: 1400, height: 800 }, instances: [],
        showGrid: true, showLabels: false, minRadiusLimit: 250, allowCrossBrand: false,
      };
    }

    async loadAutosave() {
      try {
        if (window.NGDesktop && window.NGDesktop.loadAutosave) {
          const res = await window.NGDesktop.loadAutosave();
          if (res && res.content) {
            const parsed = JSON.parse(res.content);
            return this.validateProject(parsed, { fromAutosave: true }).data;
          }
        }
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return this.validateProject(parsed, { fromAutosave: true }).data;
      } catch (err) {
        console.warn('autosave restore failed', err);
        return null;
      }
    }

    scheduleAutosave() {
      clearTimeout(this._autosaveTimer);
      this._autosaveTimer = setTimeout(() => this.saveAutosaveNow(), 280);
    }

    async saveAutosaveNow() {
      try {
        const payload = this.serializeProject();
        payload.savedAt = new Date().toISOString();
        payload._hasContent = this.state.instances.length > 0;
        const text = JSON.stringify(payload);
        try { localStorage.setItem(STORAGE_KEY, text); localStorage.setItem(STORAGE_META_KEY, JSON.stringify({ name: this.state.name, savedAt: payload.savedAt, count: this.state.instances.length })); } catch (_) { /* ignore quota */ }
        if (window.NGDesktop && window.NGDesktop.saveAutosave) {
          await window.NGDesktop.saveAutosave(text);
        }
      } catch (err) { console.warn('autosave failed', err); }
    }

    // ==================================================================
    // DOM 绑定
    // ==================================================================
    bind() {
      const self = this;
      // 顶栏
      $('#brandHome').addEventListener('click', () => this.openWelcome());
      $('#projectName').addEventListener('change', () => this.commitProjectName());
      $('#projectName').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
      $('#btnUndo').addEventListener('click', () => this.undo());
      $('#btnRedo').addEventListener('click', () => this.redo());
      $('#toolSelect').addEventListener('click', () => this.setTool('select'));
      $('#toolPan').addEventListener('click', () => this.setTool('pan'));
      $('#btnGrid').addEventListener('click', () => this.toggleGrid());
      $('#btnLabels').addEventListener('click', () => this.toggleLabels());
      $('#btnSamples').addEventListener('click', () => this.openWelcome());
      $('#btnHelp').addEventListener('click', () => this.openModal('helpModal'));

      // 菜单
      const fileBtn = $('#btnFileMenu'), exportBtn = $('#btnExportMenu');
      fileBtn.addEventListener('click', (e) => { e.stopPropagation(); this.toggleMenu('fileMenu', fileBtn); });
      exportBtn.addEventListener('click', (e) => { e.stopPropagation(); this.toggleMenu('exportMenu', exportBtn); });
      $('#fileMenu').addEventListener('click', (e) => {
        const b = e.target.closest('[data-action]'); if (!b) return;
        this.closeMenus(); this.handleFileAction(b.dataset.action);
      });
      $('#exportMenu').addEventListener('click', (e) => {
        const b = e.target.closest('[data-action]'); if (!b) return;
        this.closeMenus(); this.handleExportAction(b.dataset.action);
      });
      document.addEventListener('pointerdown', (e) => {
        if (!e.target.closest('.menu-wrap')) this.closeMenus();
      });

      // 轨道库
      $('#brandTabs').addEventListener('click', (e) => {
        const b = e.target.closest('[data-brand]'); if (!b) return;
        this.selectBrand(b.dataset.brand);
      });
      $('#categoryChips').addEventListener('click', (e) => {
        const b = e.target.closest('[data-cat]'); if (!b) return;
        this.cancelPlacement();
        this.ui.category = b.dataset.cat; this.renderChips(); this.renderPieceList();
      });
      $('#searchInput').addEventListener('input', (e) => {
        this.cancelPlacement();
        this.ui.search = e.target.value;
        $('#clearSearch').hidden = !this.ui.search;
        this.renderChips(); this.renderPieceList();
      });
      $('#clearSearch').addEventListener('click', () => {
        this.cancelPlacement();
        $('#searchInput').value = ''; this.ui.search = ''; $('#clearSearch').hidden = true;
        this.renderChips(); this.renderPieceList(); $('#searchInput').focus();
      });
      $('#pieceList').addEventListener('click', (e) => {
        const clear = e.target.closest('[data-clear-filters]');
        if (clear) { this.cancelPlacement(); this.ui.search = ''; $('#searchInput').value = ''; $('#clearSearch').hidden = true; this.ui.category = 'all'; this.renderChips(); this.renderPieceList(); return; }
        if (this.ui.suppressCardClick) return;
        const card = e.target.closest('[data-piece-id]'); if (!card) return;
        this.togglePlacement(card.dataset.pieceId);
      });
      // 轨道卡拖拽（按住拖入画布）
      window.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.pointerType === 'mouse' && e.ctrlKey) return;
        const card = e.target.closest && e.target.closest('.piece-card');
        if (!card) return;
        this.ui.cardPress = { pieceId: card.dataset.pieceId, sx: e.clientX, sy: e.clientY, dragging: false };
      });
      window.addEventListener('pointermove', (e) => this.onCardPressMove(e));
      window.addEventListener('pointerup', (e) => this.onCardPressUp(e));
      window.addEventListener('pointercancel', () => { this.ui.cardPress = null; if (this.ui.libDragging) { this.ui.libDragging = false; this.cancelPlacement(); } });

      // 画布
      const canvas = $('#canvas');
      canvas.addEventListener('pointerdown', (e) => this.onCanvasDown(e));
      canvas.addEventListener('pointermove', (e) => this.onCanvasMove(e));
      canvas.addEventListener('pointerup', (e) => this.onCanvasUp(e));
      canvas.addEventListener('pointercancel', (e) => this.onCanvasUp(e, true));
      canvas.addEventListener('pointerleave', (e) => this.onCanvasLeave(e));
      canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
      canvas.addEventListener('dblclick', (e) => this.onCanvasDblClick(e));
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      canvas.addEventListener('mouseenter', () => { $('#hoverTip').hidden = true; });

      // 小地图
      $('#minimapWrap').addEventListener('pointerdown', (e) => this.onMinimapDown(e));
      window.addEventListener('pointermove', (e) => this.onMinimapMove(e));
      window.addEventListener('pointerup', () => { this.ui.minimapDrag = false; });

      // 右侧属性
      $('#selRotateL').addEventListener('click', () => this.rotateSelection(-15));
      $('#selRotateR').addEventListener('click', () => this.rotateSelection(15));
      $('#selGroup').addEventListener('click', () => this.selectConnectedGroup());
      $('#selDuplicate').addEventListener('click', () => this.duplicateSelection());
      $('#selDelete').addEventListener('click', () => this.deleteSelection());
      // 可弯曲轨：输入/滑块实时弯折；change 时记入撤销栈
      const flexLen = $('#flexLength'), flexAng = $('#flexAngle'), flexRange = $('#flexAngleRange');
      flexLen.addEventListener('input', () => {
        const info = this.flexSelectedInfo(); if (!info) return;
        if (!this.ui.flexEditBefore) this.ui.flexEditBefore = this.snapshot();
        const v = Number(flexLen.value); if (!isFinite(v)) return;
        this.applyFlexLengthEdit(v);
      });
      flexLen.addEventListener('change', () => this.commitFlexEdit('length'));
      flexAng.addEventListener('input', () => {
        const info = this.flexSelectedInfo(); if (!info) return;
        if (!this.ui.flexEditBefore) this.ui.flexEditBefore = this.snapshot();
        const v = Number(flexAng.value); if (!isFinite(v)) return;
        this.applyFlexEdit(info.length, v);
      });
      flexAng.addEventListener('change', () => this.commitFlexEdit('angle'));
      flexRange.addEventListener('input', () => {
        const info = this.flexSelectedInfo(); if (!info) return;
        if (!this.ui.flexEditBefore) this.ui.flexEditBefore = this.snapshot();
        this.applyFlexEdit(info.length, Number(flexRange.value), { syncAngleInput: true });
      });
      flexRange.addEventListener('change', () => this.commitFlexEdit('angle'));
      $('#flexPresets').addEventListener('click', (e) => this.applyFlexPreset(e));
      $('#flexTabs').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-flex-tab]');
        if (!btn) return;
        this.ui.flexTab = btn.dataset.flexTab || 'arc';
        this.ui.flexSelectedNode = null;
        this.ui.flexHoverNode = null;
        this.ui.flexCutHover = null;
        this.updateSelectionUI();
        this.updateCursor();
        this.updateStatusHintDefault();
        this.requestRender();
      });
      $('#flexCutModes').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-cut-mode]');
        if (!btn) return;
        this.ui.flexCutMode = btn.dataset.cutMode || 'split';
        this.updateFlexTabUI(this.flexSelectedInfo());
        this.updateCursor();
        this.updateStatusHintDefault();
        this.requestRender();
      });
      $$('.side-tab').forEach((b) => b.addEventListener('click', () => this.switchTab(b.dataset.tab)));
      $('#boardW').addEventListener('change', () => this.commitBoard());
      $('#boardH').addEventListener('change', () => this.commitBoard());
      $('#boardPresets').addEventListener('click', (e) => {
        const b = e.target.closest('[data-w]'); if (!b) return;
        this.setBoard(Number(b.dataset.w), Number(b.dataset.h));
      });
      $('#btnFitBoard').addEventListener('click', () => this.fitBoard());
      $('#btnRecheck').addEventListener('click', () => { this.refreshDerived(); this.updateAll(); this.toast('已重新检查连通性'); });
      $('#minRadiusInput').addEventListener('change', () => this.commitMinRadius());
      $('#btnRadiusReset').addEventListener('click', () => { $('#minRadiusInput').value = 250; this.commitMinRadius(); });
      $('#allowCrossBrand').addEventListener('change', (e) => this.setAllowCrossBrand(e.target.checked));
      $('#btnBomCsv').addEventListener('click', () => this.exportCsv());
      $('#btnBomPdf').addEventListener('click', () => this.exportPdf());

      // 缩放
      $('#zoomIn').addEventListener('click', () => this.zoomAt(1.2));
      $('#zoomOut').addEventListener('click', () => this.zoomAt(1 / 1.2));
      $('#zoomFit').addEventListener('click', () => this.fitBoard());
      $('#zoomPct').addEventListener('click', () => this.zoomTo(1));

      // 空状态
      $('#emptySampleBtn').addEventListener('click', () => this.openWelcome());
      $('#emptyHelpBtn').addEventListener('click', () => this.openModal('helpModal'));

      // 起始页
      $('#welcomeClose').addEventListener('click', () => this.closeWelcome());
      $('#welcomeNew').addEventListener('click', () => this.welcomeActionNew());
      $('#welcomeOpen').addEventListener('click', () => this.welcomeActionOpen());
      $('#welcomeContinue').addEventListener('click', () => this.closeWelcome());
      $('#welcomeData').addEventListener('click', () => this.openModal('dataModal'));
      $('#welcomeData2').addEventListener('click', () => this.openModal('dataModal'));
      $('#templateGrid').addEventListener('click', (e) => {
        const card = e.target.closest('[data-sample-id]'); if (!card) return;
        this.loadSampleById(card.dataset.sampleId);
      });

      // 弹窗
      $$('[data-close]').forEach((b) => b.addEventListener('click', () => this.closeModal(b.dataset.close)));
      $$('.modal-layer').forEach((layer) => {
        layer.addEventListener('pointerdown', (e) => {
          if (e.target !== layer) return;
          if (layer.id === 'confirmModal') this.resolveConfirm(false);
          else if (layer.id === 'welcomeLayer') this.closeWelcome();
          else this.closeModal(layer.id);
        });
      });
      $('#confirmOk').addEventListener('click', () => this.resolveConfirm(true));
      $('#confirmCancel').addEventListener('click', () => this.resolveConfirm(false));
      $('#helpDataLink').addEventListener('click', () => { this.closeModal('helpModal'); this.openModal('dataModal'); });
      document.addEventListener('click', (e) => {
        const a = e.target.closest && e.target.closest('a.ext-link');
        if (!a) return;
        if (window.NGDesktop && window.NGDesktop.openExternal) {
          e.preventDefault();
          window.NGDesktop.openExternal(a.href);
        }
      });

      // 文件选择（浏览器回退）
      $('#fileInput').addEventListener('change', (e) => {
        const f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => this.loadProjectFromText(String(reader.result || ''), f.name, { fromWelcome: this.ui._openingFromWelcome });
        reader.onerror = () => this.toast('读取文件失败', 'error');
        reader.readAsText(f, 'utf-8');
      });

      // 键盘
      window.addEventListener('keydown', (e) => this.onKeyDown(e));
      window.addEventListener('keyup', (e) => { if (e.code === 'Space') { this.ui.spaceHeld = false; this.updateCursor(); } });
      window.addEventListener('blur', () => { this.ui.spaceHeld = false; this.closeMenus(); });
      window.addEventListener('beforeunload', () => { try { this.commitProjectName(true); this.saveAutosaveNow(); } catch (_) {} });
      window.addEventListener('resize', () => this.handleResize());
    }

    bindRendererResize() {
      if (typeof ResizeObserver === 'undefined') return;
      if (this._ro) this._ro.disconnect();
      this._ro = new ResizeObserver(() => this.handleResize());
      this._ro.observe($('#stage'));
    }

    handleResize() {
      const oldW = this.renderer.cssW || 0, oldH = this.renderer.cssH || 0;
      const oldX = this.state.view.x, oldY = this.state.view.y;
      this.renderer.resize();
      const newW = this.renderer.cssW, newH = this.renderer.cssH;
      if (oldW && oldH && (oldW !== newW || oldH !== newH)) {
        // 保持画布中心对应的世界点不变
        this.state.view.x = oldX + (newW - oldW) / 2;
        this.state.view.y = oldY + (newH - oldH) / 2;
      }
      this.requestRender();
    }

    // ==================================================================
    // 通用工具
    // ==================================================================
    brandOf(id) {
      return this.catalog.brands.find((b) => b.id === id) || { id, name: BRAND_NAMES[id] || id, series: '', accent: '#c18a45' };
    }
    brandColor(id) {
      const b = this.brandOf(id);
      return (R.BRAND_COLORS && R.BRAND_COLORS[id]) || b.accent || '#c18a45';
    }
    pieceOf(inst) { return this.catalog.byId.get(inst.pieceId); }
    nextId() { let id; do { id = 'p' + (this._idSeq++) + '_' + Math.random().toString(36).slice(2, 6); } while (this.state.instances.some((i) => i.id === id)); return id; }

    toast(msg, type, sub) {
      const stack = $('#toasts');
      while (stack.children.length >= 3) stack.firstElementChild.remove();
      const el = document.createElement('div');
      el.className = 'toast' + (type === 'warn' ? ' warn' : type === 'error' ? ' error' : '');
      const icon = type === 'warn' ? 'i-warn' : type === 'error' ? 'i-warn' : 'i-check';
      el.innerHTML = `<svg><use href="#${icon}"/></svg><span>${escapeHtml(msg)}${sub ? ` <span class="toast-sub">${escapeHtml(sub)}</span>` : ''}</span>`;
      stack.appendChild(el);
      setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, 3000);
    }

    confirm({ title, text, okText, cancelText }) {
      return new Promise((resolve) => {
        this.ui.confirm = { resolve };
        $('#confirmTitle').textContent = title || '确认操作';
        $('#confirmText').textContent = text || '';
        $('#confirmOk').textContent = okText || '确认';
        $('#confirmCancel').textContent = cancelText || '取消';
        $('#confirmModal').hidden = false;
        setTimeout(() => $('#confirmOk').focus(), 30);
      });
    }

    resolveConfirm(ok) {
      if (!this.ui.confirm) { $('#confirmModal').hidden = true; return; }
      const r = this.ui.confirm.resolve;
      this.ui.confirm = null;
      $('#confirmModal').hidden = true;
      r(!!ok);
    }

    openModal(id) {
      this.closeMenus();
      const el = document.getElementById(id);
      if (!el) return;
      el.hidden = false;
      const closeBtn = el.querySelector('.modal-close');
      if (closeBtn) setTimeout(() => closeBtn.focus(), 30);
    }

    closeModal(id) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    }

    isOverlayOpen() {
      return !$('#welcomeLayer').hidden || !$('#helpModal').hidden || !$('#dataModal').hidden || !$('#confirmModal').hidden;
    }

    openModalOrClose(id) {
      const el = document.getElementById(id);
      if (!el) return;
      if (el.hidden) this.openModal(id); else this.closeModal(id);
    }

    // ==================================================================
    // 轨道库
    // ==================================================================
    buildCatalogUI() {
      const pieces = this.catalog.pieces;
      // 搜索索引与预览缓存
      for (const p of pieces) {
        p._search = [p.name, p.code, p.nameEn, p.section, CAT_LABELS[p.category] || '', G.specSummary(p), p.specNote || '', p.tags || ''].join(' ').toLowerCase();
        p._preview = p._preview || R.previewSVG(p);
      }
      $('#libStats').textContent = `${this.catalog.brands.length} 个品牌 · ${pieces.length} 件轨道`;
      this.renderBrandTabs();
      this.renderChips();
      this.renderPieceList();
      this.renderLibFoot();
      this.renderDataModal();
    }

    renderBrandTabs() {
      const host = $('#brandTabs');
      const counts = {};
      for (const p of this.catalog.pieces) counts[p.brand] = (counts[p.brand] || 0) + 1;
      host.innerHTML = this.catalog.brands.map((b) => {
        const active = b.id === this.ui.brand ? ' active' : '';
        const pieces = counts[b.id] || 0;
        return `<button class="brand-tab${active}" data-brand="${escapeHtml(b.id)}" role="tab" aria-selected="${!!active}" title="${escapeHtml(b.name)} ${escapeHtml(b.series || '')} · ${pieces} 件"><span class="bt-row"><i class="bt-dot"></i><span class="bt-name">${escapeHtml(b.name)}</span></span><span class="bt-count">${pieces} 件</span></button>`;
      }).join('');
    }

    brandPieces() {
      return this.catalog.pieces.filter((p) => p.brand === this.ui.brand);
    }

    renderChips() {
      const host = $('#categoryChips');
      const pieces = this.brandPieces();
      const counts = { all: pieces.length };
      for (const p of pieces) {
        counts[p.category] = (counts[p.category] || 0) + 1;
        if (p.isDouble) counts.double = (counts.double || 0) + 1;
      }
      const cats = [{ id: 'all', label: '全部', n: counts.all }];
      for (const id of CAT_ORDER) {
        if (counts[id]) cats.push({ id, label: CAT_LABELS[id] || id, n: counts[id] });
      }
      if (counts.double) cats.push({ id: 'double', label: '复线', n: counts.double });
      if (!cats.some((c) => c.id === this.ui.category)) this.ui.category = 'all';
      host.innerHTML = cats.map((c) => `<button class="chip${c.id === this.ui.category ? ' active' : ''}" data-cat="${c.id}" aria-pressed="${c.id === this.ui.category}">${escapeHtml(c.label)}<em>${c.n}</em></button>`).join('');
      $('#clearSearch').hidden = !this.ui.search;
    }

    filteredPieces() {
      const brand = this.ui.brand;
      const cat = this.ui.category;
      const tokens = this.ui.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
      let list = this.catalog.pieces.filter((p) => {
        if (p.brand !== brand) return false;
        if (cat === 'double') { if (!p.isDouble) return false; }
        else if (cat !== 'all' && p.category !== cat) return false;
        if (tokens.length) { const hay = p._search || ''; for (const t of tokens) if (!hay.includes(t)) return false; }
        return true;
      });
      list.sort((a, b) => {
        if ((a.order != null) && (b.order != null)) return a.order - b.order;
        return String(a.code || '').localeCompare(String(b.code || ''), 'zh-CN', { numeric: true });
      });
      return list;
    }

    renderPieceList() {
      const host = $('#pieceList');
      const list = this.filteredPieces();
      const brand = this.brandOf(this.ui.brand);
      if (!list.length) {
        host.innerHTML = `<div class="piece-empty"><strong>没有找到匹配的轨道</strong>试试搜索“R315”“道岔”或“248”，<br>也可以清除搜索与类别筛选。<br><button class="link-btn" data-clear-filters>清除筛选</button></div>`;
        return;
      }
      const activeId = this.ui.placement ? this.ui.placement.pieceId : null;
      host.innerHTML = list.map((p) => {
        const active = p.id === activeId ? ' active' : '';
        const cat = p.lineBadge || CAT_LABELS[p.category] || p.category || '';
        const price = p.price != null ? `<span class="piece-price">≈ ${fmtMoney(p.price)}</span>` : `<span class="piece-price unknown">参考价待补</span>`;
        return `<button class="piece-card${active}" data-piece-id="${escapeHtml(p.id)}" title="${escapeHtml(p.name)} · ${escapeHtml(p.code)}${p.productLine ? ' · ' + escapeHtml(p.productLine) : ''}${p.confidence ? ' · 数据精度：' + escapeHtml(p.confidence) : ''}">
          <span class="piece-thumb">${p._preview || ''}</span>
          <span class="piece-info">
            <span class="piece-top"><span class="piece-name">${escapeHtml(p.name)}</span><span class="piece-code">${escapeHtml(p.code)}</span></span>
            <span class="piece-spec">${escapeHtml(G.specSummary(p))}</span>
            <span class="piece-meta"><span class="piece-cat">${escapeHtml(cat)}</span>${price}</span>
          </span>
        </button>`;
      }).join('');
    }

    renderLibFoot() {
      const b = this.brandOf(this.ui.brand);
      const note = b.libraryNote || b.compatNote || '轨道规格以公开资料整理，放置前请核对实物。';
      const pieces = this.brandPieces().length;
      $('#libFoot').innerHTML = `<div class="lf-row"><svg><use href="#i-info"/></svg><span><strong>${escapeHtml(b.name)} ${escapeHtml(b.series || '')}</strong> · ${pieces} 件 · ${escapeHtml(b.compatibility || '')}</span></div><div style="margin-top:4px">${escapeHtml(note)}</div>`;
    }

    selectBrand(id) {
      if (this.ui.brand === id) return;
      this.cancelPlacement();
      this.ui.brand = id;
      this.ui.category = 'all';
      this.ui.search = '';
      $('#searchInput').value = '';
      this.renderBrandTabs();
      this.renderChips();
      this.renderPieceList();
      this.renderLibFoot();
    }

    // ==================================================================
    // 放置模式 & 轨道库拖拽
    // ==================================================================
    armPlacement(pieceId, { toggle = false, silent = false } = {}) {
      if (toggle && this.ui.placement && this.ui.placement.pieceId === pieceId) {
        this.cancelPlacement();
        return;
      }
      const piece = this.catalog.byId.get(pieceId);
      if (!piece) return;
      this.ui.placement = { piece, pieceId, rotation: 0, cycle: 0, preview: null, targetKey: null, suppress: false, suppressPoint: null };
      this.ui.tool = 'select';
      this.ui.drag = null;
      this.ui.hoverId = null;
      $('#hoverTip').hidden = true;
      this.updateToolButtons();
      this.updatePlacementPreview({ force: true });
      this.updatePlacementUI();
      this.updateEmptyState();
      this.updateCursor();
      this.requestRender();
    }

    togglePlacement(pieceId) {
      this.armPlacement(pieceId, { toggle: true });
    }

    cancelPlacement() {
      if (!this.ui.placement) return;
      this.ui.placement = null;
      if (this.ui.libDragging) this.ui.libDragging = false;
      this.updatePlacementUI();
      this.updateEmptyState();
      this.updateCursor();
      this.requestRender();
    }

    updatePlacementPreview({ force = false } = {}) {
      const pl = this.ui.placement;
      if (!pl) return;
      const pointer = this.ui.pointer;
      if (!pointer || !pointer.inside) { pl.preview = null; return; }
      if (pl.suppress && !force) {
        if (pl.suppressPoint && dist2(pointer.sx, pointer.sy, pl.suppressPoint.x, pl.suppressPoint.y) < 49) {
          pl.preview = null;
          return;
        }
        pl.suppress = false;
      }
      if (pl.suppress && force) {
        if (pl.suppressPoint && dist2(pointer.sx, pointer.sy, pl.suppressPoint.x, pl.suppressPoint.y) < 49) {
          pl.preview = null;
          return;
        }
        pl.suppress = false;
      }
      const conn = this.derived.conn || { openPorts: [] };
      const tolerance = 26 / this.state.view.zoom;
      const openPorts = conn.openPorts.filter((op) => this.state.allowCrossBrand || G.brandCompatibility(this.catalog, op.brand, pl.piece.brand).ok);
      let prev = G.placementPreview({
        piece: pl.piece, pointer: pointer.world, openPorts,
        tolerance, rotation: pl.rotation, cycle: pl.cycle,
      });
      const key = prev.snapped ? (prev.target.instId + ':' + prev.target.portIndex) : null;
      if (prev.snapped && key !== pl.targetKey) {
        pl.targetKey = key;
        pl.cycle = 0;
        prev = G.placementPreview({
          piece: pl.piece, pointer: pointer.world, openPorts,
          tolerance, rotation: pl.rotation, cycle: 0,
        });
      } else if (!prev.snapped) {
        pl.targetKey = null;
        pl.cycle = 0;
      }
      pl.preview = prev;
      this.updatePlacementBanner();
    }

    updatePlacementBanner() {
      const pl = this.ui.placement;
      const banner = $('#placeBanner');
      if (!pl) { banner.hidden = true; return; }
      banner.hidden = false;
      const piece = pl.piece;
      $('#placeName').textContent = `${this.brandOf(piece.brand).name} ${piece.code} · ${piece.name}`;
      $('#placeDot').style.background = this.brandColor(piece.brand);
      const snapped = pl.preview && pl.preview.snapped;
      let hint = snapped ? '已吸附到端点，点击放置' : (pl.preview ? '自由放置 · 靠近端点会自动吸附' : '点击画布放置 · 靠近端点自动吸附');
      if (piece.category === 'flex') hint = snapped ? '已吸附 · 放置后可在右侧调长度/弯曲' : '可弯曲轨 · 放置后在右侧调长度与弯曲角度';
      $('#placeHint').textContent = hint;
      banner.style.borderColor = snapped ? 'rgba(63, 138, 92, .55)' : '';
    }

    updatePlacementUI() {
      const pl = this.ui.placement;
      $('#placeBanner').hidden = !pl;
      $$('.piece-card').forEach((c) => c.classList.toggle('active', !!pl && c.dataset.pieceId === pl.pieceId));
      if (pl) { this.updatePlacementBanner(); $('#statusHint').textContent = '放置模式：靠近端点自动吸附 · R 切换接入端 · Esc 取消'; }
      else { this.updateStatusHintDefault(); }
    }

    onCardPressMove(e) {
      const cp = this.ui.cardPress;
      if (!cp) return;
      if (!cp.dragging) {
        if (dist2(e.clientX, e.clientY, cp.sx, cp.sy) < 49) return;
        cp.dragging = true;
        this.ui.libDragging = true;
        this.ui.suppressCardClick = true;
        this.armPlacement(cp.pieceId);
      }
      this.updatePointerFromClient(e.clientX, e.clientY);
      this.updatePlacementPreview();
      this.requestRender();
    }

    onCardPressUp(e) {
      const cp = this.ui.cardPress;
      if (!cp) return;
      this.ui.cardPress = null;
      if (!cp.dragging) return;
      this.ui.libDragging = false;
      this.ui.suppressCardClick = true;
      setTimeout(() => { this.ui.suppressCardClick = false; }, 60);
      const overCanvas = this.isOverCanvas(e.clientX, e.clientY);
      if (overCanvas) {
        this.updatePointerFromClient(e.clientX, e.clientY);
        this.updatePlacementPreview({ force: true });
        if (this.ui.placement && this.ui.placement.preview) this.placeCurrentGhost();
      } else {
        this.cancelPlacement();
      }
      this.requestRender();
    }

    isOverCanvas(cx, cy) {
      const r = $('#canvas').getBoundingClientRect();
      return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
    }

    updatePointerFromClient(clientX, clientY) {
      const canvas = $('#canvas');
      const r = canvas.getBoundingClientRect();
      const sx = clientX - r.left, sy = clientY - r.top;
      const inside = clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
      const world = this.renderer.worldOf(this.state.view, sx, sy);
      this.ui.pointer = { sx, sy, world, inside, clientX, clientY };
      return this.ui.pointer;
    }

    placeCurrentGhost() {
      const pl = this.ui.placement;
      if (!pl || !pl.preview) return false;
      const prev = pl.preview;
      const inst = {
        id: this.nextId(), pieceId: pl.pieceId,
        x: Math.round(prev.inst.x * 1000) / 1000,
        y: Math.round(prev.inst.y * 1000) / 1000,
        rot: Math.round(G.norm360(prev.inst.rot) * 1000) / 1000,
      };
      if (pl.piece && pl.piece.category === 'flex') {
        const base = this.catalog.byId.get(pl.piece.baseId || pl.piece.id);
        if (base) {
          const max = base.flexMaxLength || (base.spec && base.spec.length) || base.length;
          const res = this.ensureFlexVariant(base.id, { shape: 'arc', arc: { length: max, angle: 0 } });
          if (res && res.variant) { inst.pieceId = res.variant.id; inst.flex = res.flex; }
        }
      }
      const beforeLoops = this.derived.analysis ? this.derived.analysis.loopCount : 0;
      this.pushUndo();
      this.state.instances.push(inst);
      this.refreshDerived();
      const afterLoops = this.derived.analysis.loopCount;
      this.ui.placement.suppress = true;
      this.ui.placement.suppressPoint = { x: this.ui.pointer ? this.ui.pointer.sx : 0, y: this.ui.pointer ? this.ui.pointer.sy : 0 };
      this.ui.placement.preview = null;
      this.ui.placement.targetKey = null;
      this.ui.placement.cycle = 0;
      this.markChanged({ render: false });
      this.updatePlacementUI();
      this.updateEmptyState();
      this.updateCursor();
      this.renderNow();
      if (afterLoops > beforeLoops) {
        this.toast('闭环完成，线路连通了', 'ok', '检查面板可查看开放端与半径提示');
      }
      return true;
    }

    // ==================================================================
    // 历史记录
    // ==================================================================
    snapshot() {
      return {
        name: this.state.name, note: this.state.note,
        board: { width: this.state.board.width, height: this.state.board.height },
        instances: deepClone(this.state.instances),
        showGrid: this.state.showGrid, showLabels: this.state.showLabels,
        minRadiusLimit: this.state.minRadiusLimit,
        allowCrossBrand: !!this.state.allowCrossBrand,
      };
    }

    pushUndo(snap) {
      const s = snap || this.snapshot();
      this.history.undo.push(s);
      if (this.history.undo.length > 90) this.history.undo.shift();
      this.history.redo.length = 0;
      this.updateUndoRedo();
    }

    restoreSnapshot(snap) {
      const boardChanged = snap.board.width !== this.state.board.width || snap.board.height !== this.state.board.height;
      this.state.name = snap.name;
      this.state.note = snap.note || '';
      this.state.board = { width: snap.board.width, height: snap.board.height };
      this.state.instances = deepClone(snap.instances);
      this.normalizeFlexInstances();
      this.state.showGrid = snap.showGrid !== false;
      this.state.showLabels = !!snap.showLabels;
      this.state.minRadiusLimit = snap.minRadiusLimit == null ? 250 : snap.minRadiusLimit;
      this.state.allowCrossBrand = !!snap.allowCrossBrand;
      const ids = new Set(this.state.instances.map((i) => i.id));
      this.state.selection = new Set(Array.from(this.state.selection).filter((id) => ids.has(id)));
      this.ui.placement = null;
      this.ui.drag = null;
      this.ui.hoverId = null;
      this.refreshDerived();
      if (boardChanged) this.state.view = this.renderer.fitView(this.state.board);
      this.updateAll();
      this.markChanged({ render: false });
      this.renderNow();
    }

    undo() {
      if (!this.history.undo.length) return;
      this.cancelDrag();
      this.cancelPlacement();
      const cur = this.snapshot();
      const prev = this.history.undo.pop();
      this.history.redo.push(cur);
      this.restoreSnapshot(prev);
      this.updateUndoRedo();
    }

    redo() {
      if (!this.history.redo.length) return;
      this.cancelDrag();
      this.cancelPlacement();
      const cur = this.snapshot();
      const next = this.history.redo.pop();
      this.history.undo.push(cur);
      this.restoreSnapshot(next);
      this.updateUndoRedo();
    }

    updateUndoRedo() {
      $('#btnUndo').disabled = !this.history.undo.length;
      $('#btnRedo').disabled = !this.history.redo.length;
    }

    // ==================================================================
    // 变更后的统一刷新
    // ==================================================================
    refreshDerived() {
      this.derived.conn = G.findConnections(this.state.instances, this.catalog.byId);
      this.derived.analysis = G.analyzeLayout(this.state.instances, this.catalog, {
        board: this.state.board, minRadiusLimit: this.state.minRadiusLimit,
      });
      this.derived.bom = G.buildBOM(this.state.instances, this.catalog);
    }

    markChanged({ render = true, autosave = true } = {}) {
      this.rev++;
      this.refreshDerived();
      this.updateSelectionUI();
      this.updatePlan();
      this.updateBOM();
      this.updateStatus();
      this.updateSaveState();
      this.updateEmptyState();
      this.updateUndoRedo();
      if (!this.ui.placement) this.updatePlacementUI();
      if (autosave) this.scheduleAutosave();
      if (render) this.renderNow();
    }

    updateAll({ render = true } = {}) {
      this.refreshDerived();
      $('#projectName').value = this.state.name;
      $('#boardW').value = this.state.board.width;
      $('#boardH').value = this.state.board.height;
      $('#minRadiusInput').value = this.state.minRadiusLimit;
      $('#allowCrossBrand').checked = !!this.state.allowCrossBrand;
      $('#btnGrid').classList.toggle('active', this.state.showGrid);
      $('#btnLabels').classList.toggle('active', this.state.showLabels);
      this.updatePresetActive();
      this.updateUndoRedo();
      this.updateSelectionUI();
      this.updatePlan();
      this.updateBOM();
      this.updateStatus();
      this.updateSaveState();
      this.updateEmptyState();
      this.updatePlacementUI();
      this.updateToolButtons();
      this.updateWelcomeRecent();
      if (render) this.renderNow();
    }

    updateToolButtons() {
      const placing = !!this.ui.placement;
      const pan = this.ui.tool === 'pan' && !placing;
      $('#toolSelect').classList.toggle('active', !pan);
      $('#toolPan').classList.toggle('active', pan);
      $('#stage').classList.toggle('is-placing', placing);
      $('#stage').classList.toggle('is-panning', pan && !this.ui.drag);
      $('#stage').classList.toggle('is-dragging', !!this.ui.drag && (this.ui.drag.type === 'pieces' || this.ui.drag.type === 'marquee'));
      this.updateCursor();
    }

    updateCursor() {
      const canvas = $('#canvas');
      const panMode = this.ui.tool === 'pan' || this.ui.spaceHeld;
      const fm = typeof this.flexEditMode === 'function' ? this.flexEditMode() : null;
      if (this.ui.drag && this.ui.drag.type === 'pan') canvas.style.cursor = 'grabbing';
      else if (this.ui.placement) canvas.style.cursor = 'crosshair';
      else if (this.ui.drag && this.ui.drag.type === 'flex-node') canvas.style.cursor = 'grabbing';
      else if (fm && (fm.tab === 'node' || fm.tab === 'cut')) canvas.style.cursor = 'crosshair';
      else if (this.ui.drag && (this.ui.drag.type === 'pieces' || this.ui.drag.type === 'marquee')) canvas.style.cursor = 'grabbing';
      else if (panMode) canvas.style.cursor = 'grab';
      else if (this.ui.hoverId) canvas.style.cursor = 'grab';
      else canvas.style.cursor = 'default';
      $('#stage').classList.toggle('is-panning', panMode || (this.ui.drag && this.ui.drag.type === 'pan'));
      $('#stage').classList.toggle('is-dragging', !!this.ui.drag && (this.ui.drag.type === 'pieces' || this.ui.drag.type === 'marquee' || this.ui.drag.type === 'flex-node'));
    }

    updateEmptyState() {
      const show = this.state.instances.length === 0 && !this.ui.placement && !this.ui.welcomeOpen;
      $('#emptyState').hidden = !show;
    }

    updateSaveState() {
      const dirty = this.rev !== this.savedRev;
      const el = $('#saveState');
      el.classList.toggle('dirty', dirty);
      const text = el.querySelector('span');
      if (this.file.name) text.textContent = dirty ? '有未保存修改' : '已保存到文件';
      else text.textContent = '已自动保存';
      document.title = (dirty ? '• ' : '') + this.state.name + ' — N轨绘';
    }

    updateWelcomeRecent() {
      const has = this.state.instances.length > 0;
      $('#welcomeRecent').hidden = !has;
      if (has) $('#welcomeRecentName').textContent = this.state.name;
    }

    // ==================================================================
    // 选择 / 属性
    // ==================================================================
    selectedInstances() {
      return this.state.instances.filter((i) => this.state.selection.has(i.id));
    }

    // ==================================================================
    // 可弯曲轨：圆弧参数 / 自由节点 / 自由截断
    // ==================================================================
    flexBaseMax(base) {
      return base.flexMaxLength || (base.spec && base.spec.length) || base.length || 100;
    }

    defaultFlexNodes(n) {
      const count = Math.max(2, n | 0);
      const set = new Set([0, count - 1]);
      for (const f of [0.25, 0.5, 0.75]) {
        const k = Math.round((count - 1) * f);
        if (k > 0 && k < count - 1) set.add(k);
      }
      return Array.from(set).sort((a, b) => a - b);
    }

    roundFlexPoints(points, digits = 2) {
      const m = Math.pow(10, digits);
      return (points || []).map((p) => [Math.round((Number(p[0]) || 0) * m) / m, Math.round((Number(p[1]) || 0) * m) / m]);
    }

    flexHash(points) {
      let h = 2166136261;
      for (const p of points || []) {
        for (const v of p) {
          const q = Math.round((Number(v) || 0) * 10);
          h ^= q & 0xff; h = Math.imul(h, 16777619);
          h ^= (q >> 8) & 0xff; h = Math.imul(h, 16777619);
          h ^= (q >> 16) & 0xff; h = Math.imul(h, 16777619);
        }
      }
      return (h >>> 0).toString(36);
    }

    sanitizeFlexNodes(nodes, n) {
      const count = Math.max(2, n | 0);
      const set = new Set([0, count - 1]);
      for (const k of nodes || []) {
        const v = Number(k);
        if (Number.isInteger(v) && v > 0 && v < count - 1) set.add(v);
      }
      return Array.from(set).sort((a, b) => a - b);
    }

    /** 把任意（旧版或新版）可弯曲轨数据规范成统一结构：圆弧或自由折线 + 节点。 */
    canonicalFlex(rawFlex, baseId) {
      const base = this.catalog.byId.get(baseId);
      if (!base || base.category !== 'flex') return null;
      const max = this.flexBaseMax(base);
      const raw = rawFlex && typeof rawFlex === 'object' ? rawFlex : {};
      const isFree = raw.shape === 'free' || (!raw.arc && Array.isArray(raw.points) && raw.points.length >= 2);
      if (isFree) {
        let pts = raw.points.map((p) => [Number(p[0]) || 0, Number(p[1]) || 0]);
        if (pts.length < 2) return this.canonicalFlex({ shape: 'arc', arc: { length: max, angle: 0 } }, baseId);
        const ox = pts[0][0], oy = pts[0][1];
        if (Math.abs(ox) > 1e-6 || Math.abs(oy) > 1e-6) pts = pts.map((p) => [p[0] - ox, p[1] - oy]);
        let nodes = this.sanitizeFlexNodes(raw.nodes, pts.length);
        let L = G.polylineLength(pts);
        if (L > max + 0.05) {
          const sp = G.splitPolyline(pts, max, nodes);
          if (sp && sp.left.length >= 2) { pts = sp.left; nodes = sp.leftNodes; L = G.polylineLength(pts); }
          else { pts = G.adjustPolylineLength(pts, max); L = G.polylineLength(pts); nodes = this.sanitizeFlexNodes(nodes, pts.length); }
        }
        if (L < 20) {
          pts = G.adjustPolylineLength(pts, 20);
          nodes = this.sanitizeFlexNodes(nodes, pts.length);
        }
        pts = this.roundFlexPoints(pts, 2);
        return { baseId: base.id, max, shape: 'free', points: pts, nodes: this.sanitizeFlexNodes(nodes, pts.length) };
      }
      let L, A;
      if (raw.arc && raw.arc.length != null) { L = raw.arc.length; A = raw.arc.angle; }
      else { L = raw.length != null ? raw.length : max; A = raw.angle != null ? raw.angle : 0; }
      L = Math.round(Math.max(20, Math.min(max, Number(L) || max)) * 10) / 10;
      A = Math.round(Math.max(-180, Math.min(180, Number(A) || 0)) * 10) / 10;
      const pts = this.roundFlexPoints(G.flexGeometryPoints(L, A), 2);
      return { baseId: base.id, max, shape: 'arc', arc: { length: L, angle: A }, points: pts, nodes: this.defaultFlexNodes(pts.length) };
    }

    /** 取得/创建几何变体：圆弧用精确弧线；自由曲线用折线 + 近似最小半径。 */
    ensureFlexVariant(baseId, rawFlex) {
      const f = this.canonicalFlex(rawFlex, baseId);
      if (!f) return null;
      const base = this.catalog.byId.get(f.baseId);
      const isFree = f.shape === 'free';
      const L = isFree ? G.polylineLength(f.points) : f.arc.length;
      const id = isFree
        ? `${f.baseId}@free:${L.toFixed(1)}:${this.flexHash(f.points)}`
        : `${f.baseId}@flex:${f.arc.length}:${f.arc.angle}`;
      let v = this.catalog.byId.get(id);
      if (v) return { variant: v, flex: f };
      let geometry, radiusMinOverride = null;
      if (isFree) {
        geometry = G.flexGeometryFromPoints(f.points);
        const rm = G.approxMinRadius(f.points);
        if (rm != null) radiusMinOverride = rm;
      } else {
        geometry = G.flexGeometry(f.arc.length, f.arc.angle);
      }
      const spec = Object.assign({}, base.spec, { length: Math.round(L * 10) / 10 });
      if (isFree) { spec.flexShape = 'free'; delete spec.flexAngle; }
      else { spec.flexAngle = f.arc.angle; delete spec.flexShape; }
      const raw = Object.assign({}, base, {
        id, baseId: base.id, flexVariant: true,
        flexParams: isFree
          ? { shape: 'free', length: Math.round(L * 10) / 10, angle: null, nodes: f.nodes.length }
          : { shape: 'arc', length: f.arc.length, angle: f.arc.angle },
        flexData: f, flexMaxLength: f.max, spec, geometry,
      });
      if (radiusMinOverride != null) raw.radiusMin = radiusMinOverride; else delete raw.radiusMin;
      delete raw._preview;
      delete raw._search;
      v = G.preparePiece(raw);
      v._preview = null;
      this.catalog.byId.set(id, v);
      return { variant: v, flex: f };
    }

    /** 保证所有可弯轨实例的 pieceId/flex 指向当前几何与节点。 */
    normalizeFlexInstances() {
      for (const inst of this.state.instances) {
        const p = this.pieceOf(inst);
        let raw = inst.flex && typeof inst.flex === 'object' ? inst.flex : null;
        if (!raw && p && p.category === 'flex') {
          raw = p.flexData ? p.flexData : { length: (p.spec && p.spec.length) || p.length, angle: 0 };
        }
        if (!raw) continue;
        const baseId = raw.baseId || (p && (p.baseId || p.id));
        const res = this.ensureFlexVariant(baseId, Object.assign({}, raw, { baseId }));
        if (res) { inst.pieceId = res.variant.id; inst.flex = res.flex; }
      }
    }

    flexRadiusOf(length, angle) {
      if (!angle || Math.abs(angle) < 0.05) return null;
      return length / (Math.abs(angle) * Math.PI / 180);
    }

    flexSelectedInfo() {
      const sel = this.selectedInstances();
      if (sel.length !== 1) return null;
      const inst = sel[0];
      let f = inst.flex;
      let p = this.pieceOf(inst);
      if (!f && !(p && p.category === 'flex')) return null;
      if (!f) {
        const baseId = p.baseId || p.id;
        const res = this.ensureFlexVariant(baseId, p.flexData || { length: (p.spec && p.spec.length) || p.length, angle: 0 });
        if (!res) return null;
        inst.pieceId = res.variant.id; inst.flex = res.flex; f = res.flex; p = res.variant;
      }
      const base = this.catalog.byId.get(f.baseId);
      if (!base) return null;
      const L = f.shape === 'free' ? G.polylineLength(f.points) : f.arc.length;
      let angle;
      if (f.shape === 'arc') angle = f.arc.angle;
      else angle = G.angleDelta(G.flexGeometryFromPoints(f.points).ports[1][2], 0);
      return {
        inst, baseId: f.baseId, base, max: f.max, shape: f.shape,
        length: Math.round(L * 10) / 10, angle: Math.round(angle * 10) / 10,
        points: f.points, nodes: f.nodes, data: f,
      };
    }

    flexSpecText(info) {
      const piece = this.pieceOf(info.inst) || info.base;
      let bend;
      if (info.shape === 'free') bend = '自由曲线';
      else {
        const r = this.flexRadiusOf(info.length, info.angle);
        bend = r == null ? '直轨' : `${info.angle > 0 ? '右弯' : '左弯'} ${G.fmtNum(Math.abs(info.angle))}° · R${G.fmtNum(r)}`;
      }
      const packText = (piece.pack || 1) > 1 ? ` · ${piece.pack} 件/套` : '';
      return `可弯 ${G.fmtNum(info.length)}mm · ${bend}${packText}${piece.price != null ? ' · 参考 ' + fmtMoney(piece.price) : ''}`;
    }

    flexEditMode() {
      const info = this.flexSelectedInfo();
      if (!info) return null;
      return { info, tab: this.ui.flexTab || 'arc' };
    }

    updateFlexTabUI(info) {
      const tab = this.ui.flexTab || 'arc';
      $$('#flexTabs [data-flex-tab]').forEach((b) => {
        const on = b.dataset.flexTab === tab;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      $('#flexPanelArc').hidden = tab !== 'arc';
      $('#flexPanelNode').hidden = tab !== 'node';
      $('#flexPanelCut').hidden = tab !== 'cut';
      $('#flexHint').hidden = tab !== 'arc';
      $$('#flexCutModes [data-cut-mode]').forEach((b) => b.classList.toggle('active', b.dataset.cutMode === (this.ui.flexCutMode || 'split')));
      if (info) {
        $('#flexNodeCount').textContent = `${info.nodes.length} 个节点（含首尾）`;
        if (tab === 'node') {
          if (!(this.ui.flexSelectedNode != null && this.ui.flexSelectedNode >= 0 && this.ui.flexSelectedNode < info.nodes.length)) this.ui.flexSelectedNode = null;
        } else {
          this.ui.flexSelectedNode = null;
        }
        if (tab !== 'node') this.ui.flexHoverNode = null;
        if (tab !== 'cut') this.ui.flexCutHover = null;
      }
      $('#flexFreeNote').hidden = !(info && info.shape === 'free');
    }

    updateFlexReadouts(info = this.flexSelectedInfo(), { syncLength = false, syncAngle = false } = {}) {
      if (!info) return;
      const lenEl = $('#flexLength'), angEl = $('#flexAngle'), rangeEl = $('#flexAngleRange');
      const radEl = $('#flexRadius'), specEl = $('#selSpec'), prevEl = $('#selPreview');
      if (syncLength) lenEl.value = String(info.length);
      if (syncAngle) angEl.value = String(info.angle);
      rangeEl.value = String(info.angle);
      lenEl.max = String(info.max);
      let warn = false;
      if (info.shape === 'free') {
        const p = this.pieceOf(info.inst);
        const rm = p && p.radiusMin != null ? p.radiusMin : null;
        radEl.textContent = '自由';
        warn = rm != null && rm < (this.state.minRadiusLimit || 250);
        radEl.title = rm != null ? `自由曲线 · 最小半径约 R${G.fmtNum(rm)}` : '自由曲线';
      } else {
        const r = this.flexRadiusOf(info.length, info.angle);
        if (r == null) { radEl.textContent = '直轨'; radEl.title = '当前为直轨'; }
        else {
          radEl.textContent = 'R' + G.fmtNum(r);
          warn = r < (this.state.minRadiusLimit || 250);
          radEl.title = warn ? `低于建议最小半径 ${this.state.minRadiusLimit}mm` : '当前弯曲半径';
        }
      }
      radEl.classList.toggle('warn', warn);
      if (specEl) specEl.textContent = this.flexSpecText(info);
      if (prevEl) { const p = this.pieceOf(info.inst); if (p) prevEl.innerHTML = R.previewSVG(p); }
      $('#flexFreeNote').hidden = info.shape !== 'free';
      $('#flexNodeCount').textContent = `${info.nodes.length} 个节点（含首尾）`;
      lenEl.max = String(info.max);
    }

    touchFlexState() {
      this.rev++;
      this.refreshDerived();
      this.updatePlan();
      this.updateBOM();
      this.updateStatus();
      this.updateSaveState();
      this.updateEmptyState();
      this.requestRender();
      this.scheduleAutosave();
    }

    /** 圆弧参数编辑：改长度或角度都会按 R = L/θ 生成精确圆弧。 */
    applyFlexEdit(length, angle, { syncLengthInput = false, syncAngleInput = false } = {}) {
      const info = this.flexSelectedInfo();
      if (!info) return false;
      let L = Number(length);
      if (!isFinite(L)) L = info.length;
      L = Math.max(20, Math.min(info.max, L));
      let A = Number(angle);
      if (!isFinite(A)) A = 0;
      A = Math.max(-180, Math.min(180, A));
      const res = this.ensureFlexVariant(info.baseId, { shape: 'arc', arc: { length: L, angle: A } });
      if (!res) return false;
      info.inst.pieceId = res.variant.id;
      info.inst.flex = res.flex;
      this.touchFlexState();
      const next = this.flexSelectedInfo();
      if (next) {
        if (syncLengthInput) $('#flexLength').value = String(next.length);
        if (syncAngleInput) $('#flexAngle').value = String(next.angle);
        this.updateFlexReadouts(next);
      }
      return true;
    }

    /** 展开长度编辑：圆弧改变半径；自由曲线则沿当前形状裁剪/延长末端（保持形状，节点跟随）。 */
    applyFlexLengthEdit(length, { syncLengthInput = false } = {}) {
      const info = this.flexSelectedInfo();
      if (!info) return false;
      let target = Number(length);
      if (!isFinite(target)) target = info.length;
      target = Math.max(20, Math.min(info.max, target));
      if (info.shape === 'arc') return this.applyFlexEdit(target, info.angle, { syncLengthInput: true });
      let pts = info.points, nodes = info.nodes;
      const cur = info.length;
      if (target < cur - 0.05) {
        const sp = G.splitPolyline(pts, target, nodes);
        if (sp && sp.left.length >= 2) { pts = sp.left; nodes = sp.leftNodes; }
        else { pts = G.adjustPolylineLength(pts, target); nodes = this.sanitizeFlexNodes(nodes, pts.length); }
      } else if (target > cur + 0.05) {
        pts = G.adjustPolylineLength(pts, target);
        const keep = info.nodes.filter((k) => k > 0 && k < info.points.length - 1);
        nodes = this.sanitizeFlexNodes(Array.from(new Set([0, ...keep, pts.length - 1])), pts.length);
      }
      const res = this.ensureFlexVariant(info.baseId, { shape: 'free', points: pts, nodes });
      if (!res) return false;
      info.inst.pieceId = res.variant.id;
      info.inst.flex = res.flex;
      this.touchFlexState();
      const next = this.flexSelectedInfo();
      if (next) {
        if (syncLengthInput) $('#flexLength').value = String(next.length);
        this.updateFlexReadouts(next);
      }
      return true;
    }

    commitFlexEdit(kind = 'angle') {
      const info = this.flexSelectedInfo();
      const before = this.ui.flexEditBefore;
      this.ui.flexEditBefore = null;
      if (!info) return;
      if (kind === 'length') {
        const raw = Number($('#flexLength').value);
        this.applyFlexLengthEdit(isFinite(raw) ? raw : info.length, { syncLengthInput: true });
      } else {
        const raw = Number($('#flexAngle').value);
        this.applyFlexEdit(info.length, isFinite(raw) ? raw : 0, { syncLengthInput: true, syncAngleInput: true });
      }
      if (before) {
        this.history.undo.push(before);
        if (this.history.undo.length > 90) this.history.undo.shift();
        this.history.redo.length = 0;
        this.updateUndoRedo();
      }
      this.scheduleAutosave();
    }

    applyFlexPreset(e) {
      const btn = e.target.closest('button[data-flex]');
      if (!btn) return;
      const info = this.flexSelectedInfo();
      if (!info) return;
      const kind = btn.dataset.flex;
      let L = info.length, A = info.angle;
      if (kind === 'straight') {
        A = 0;
      } else if (kind === 'radius') {
        const r = Number(btn.dataset.r) || 315;
        const a = Number(btn.dataset.a) || 45;
        A = a;
        L = Math.min(info.max, r * Math.abs(a) * Math.PI / 180);
      } else {
        A = Number(btn.dataset.a) || 0;
      }
      const before = this.snapshot();
      this.ui.flexEditBefore = null;
      this.ui.flexTab = 'arc';
      this.applyFlexEdit(L, A, { syncLengthInput: true, syncAngleInput: true });
      this.history.undo.push(before);
      if (this.history.undo.length > 90) this.history.undo.shift();
      this.history.redo.length = 0;
      this.updateUndoRedo();
      this.updateFlexTabUI(this.flexSelectedInfo());
      this.scheduleAutosave();
    }

    flexNodesWorld(inst) {
      const f = inst && inst.flex;
      if (!f || !Array.isArray(f.points)) return [];
      const out = [];
      for (let i = 0; i < f.nodes.length; i++) {
        const k = f.nodes[i], p = f.points[k];
        if (!p) continue;
        const w = G.transformLocal(inst, p[0], p[1]);
        out.push({ index: i, rawIndex: k, x: w[0], y: w[1], endpoint: k === 0 || k === f.points.length - 1 });
      }
      return out;
    }

    hitFlexNode(inst, world) {
      const nodes = this.flexNodesWorld(inst);
      if (!nodes.length) return -1;
      const tol = Math.max(5, 8 / this.state.view.zoom);
      let best = -1, bestD = Infinity;
      for (const n of nodes) {
        const d = Math.hypot(n.x - world.x, n.y - world.y);
        if (d <= tol && d < bestD) { best = n.index; bestD = d; }
      }
      return best;
    }

    /** 最近轨道点（世界坐标），用于节点添加与截断定位。 */
    flexNearest(inst, world) {
      const f = inst && inst.flex;
      if (!f || !Array.isArray(f.points)) return null;
      const [lx, ly] = G.worldToLocal(inst, world.x, world.y);
      const near = G.nearestOnPolyline(lx, ly, f.points);
      if (!near) return null;
      const wp = G.transformLocal(inst, near.x, near.y);
      return Object.assign({}, near, {
        localX: near.x, localY: near.y,
        x: wp[0], y: wp[1],
        heading: G.norm360(near.heading + (inst.rot || 0)),
      });
    }

    flexAddNode(inst, world) {
      const f = inst.flex;
      if (!f) return false;
      const near = this.flexNearest(inst, world);
      if (!near) return false;
      if (f.nodes.some((k) => Math.hypot(f.points[k][0] - near.localX, f.points[k][1] - near.localY) < 5)) return false;
      let insertIdx = near.t <= 1e-6 ? near.index : near.index + 1;
      if (insertIdx <= 0 || insertIdx >= f.points.length) return false;
      const before = this.snapshot();
      const pts = f.points.map((p) => p.slice());
      pts.splice(insertIdx, 0, [near.localX, near.localY]);
      let nodes = f.nodes.map((k) => (k >= insertIdx ? k + 1 : k));
      nodes.push(insertIdx);
      nodes = this.sanitizeFlexNodes(nodes, pts.length);
      const res = this.ensureFlexVariant(f.baseId, { shape: 'free', points: pts, nodes });
      if (!res) return false;
      inst.pieceId = res.variant.id;
      inst.flex = res.flex;
      this.ui.flexSelectedNode = res.flex.nodes.indexOf(insertIdx);
      this.history.undo.push(before);
      if (this.history.undo.length > 90) this.history.undo.shift();
      this.history.redo.length = 0;
      this.updateUndoRedo();
      this.touchFlexState();
      this.updateSelectionUI();
      this.updateCursor();
      return true;
    }

    flexRemoveNode(inst, nodePos) {
      const f = inst.flex;
      if (!f) return false;
      if (!(nodePos > 0 && nodePos < f.nodes.length - 1)) return false;
      const before = this.snapshot();
      const nodes = f.nodes.filter((_, i) => i !== nodePos);
      const res = this.ensureFlexVariant(f.baseId, { shape: 'free', points: f.points, nodes });
      if (!res) return false;
      inst.pieceId = res.variant.id;
      inst.flex = res.flex;
      this.ui.flexSelectedNode = null;
      this.ui.flexHoverNode = null;
      this.history.undo.push(before);
      if (this.history.undo.length > 90) this.history.undo.shift();
      this.history.redo.length = 0;
      this.updateUndoRedo();
      this.touchFlexState();
      this.updateSelectionUI();
      this.updateCursor();
      return true;
    }

    /** 节点拖动实时更新（不重建属性卡、不写历史；松手时提交）。 */
    applyFlexCurveLive(inst, points, nodes) {
      const f = inst && inst.flex;
      if (!f) return null;
      const res = this.ensureFlexVariant(f.baseId, { shape: 'free', points, nodes });
      if (!res) return null;
      inst.pieceId = res.variant.id;
      inst.flex = res.flex;
      this.touchFlexState();
      const next = this.flexSelectedInfo();
      if (next) this.updateFlexReadouts(next);
      return res;
    }

    /** 在指定弧长处截断：切两段 / 只留起点侧 / 只留终点侧。 */
    flexCutAt(info, near, mode = 'split') {
      const inst = info.inst;
      const f = inst.flex;
      const sp = G.splitPolyline(f.points, near.along, f.nodes);
      if (!sp) return false;
      const before = this.snapshot();
      const leftRes = this.ensureFlexVariant(f.baseId, { shape: 'free', points: sp.left, nodes: sp.leftNodes });
      if (!leftRes) return false;
      const w0 = G.transformLocal(inst, sp.cut[0], sp.cut[1]);
      const wpts = sp.right.map((p) => G.transformLocal(inst, p[0], p[1]));
      let dirx = wpts[1][0] - wpts[0][0], diry = wpts[1][1] - wpts[0][1];
      const rot = G.norm360(Math.atan2(diry, dirx) / G.DEG);
      const localR = wpts.map(([wx, wy]) => G.rotateVec(wx - w0[0], wy - w0[1], -rot));
      const rightRes = this.ensureFlexVariant(f.baseId, { shape: 'free', points: localR, nodes: sp.rightNodes });
      if (!rightRes) return false;
      this.ui.flexSelectedNode = null;
      this.ui.flexHoverNode = null;
      this.ui.flexCutHover = null;
      this.ui.flexTab = 'cut';
      this.ui.flexTabInstId = inst.id;
      if (mode === 'left') {
        inst.pieceId = leftRes.variant.id;
        inst.flex = leftRes.flex;
        this.state.selection = new Set([inst.id]);
      } else if (mode === 'right') {
        const idx = this.state.instances.findIndex((i) => i.id === inst.id);
        const rightInst = { id: inst.id, pieceId: rightRes.variant.id, x: w0[0], y: w0[1], rot, flex: rightRes.flex };
        if (idx >= 0) this.state.instances[idx] = rightInst;
        this.state.selection = new Set([inst.id]);
      } else {
        inst.pieceId = leftRes.variant.id;
        inst.flex = leftRes.flex;
        const rightInst = { id: this.nextId(), pieceId: rightRes.variant.id, x: w0[0], y: w0[1], rot, flex: rightRes.flex };
        this.state.instances.push(rightInst);
        this.state.selection = new Set([rightInst.id]);
        this.ui.flexTabInstId = rightInst.id;
      }
      this.history.undo.push(before);
      if (this.history.undo.length > 90) this.history.undo.shift();
      this.history.redo.length = 0;
      this.updateUndoRedo();
      this.markChanged({ render: false });
      this.updatePlacementUI();
      this.updateEmptyState();
      this.updateCursor();
      this.renderNow();
      if (mode === 'left') this.toast(`已截断：保留起点侧 ${Math.round(sp.leftLength)}mm`, 'ok', '可继续在“截断”页裁剪，或切到“节点”塑形');
      else if (mode === 'right') this.toast(`已截断：保留终点侧 ${Math.round(sp.rightLength)}mm`, 'ok', '起点已移到截断点，形状保持不变');
      else this.toast(`已截成两段：${Math.round(sp.leftLength)}mm + ${Math.round(sp.rightLength)}mm`, 'ok', '当前选中后段；按 Delete 可删除不需要的一段');
      return true;
    }

    flexOverlayState() {
      const info = this.flexSelectedInfo();
      if (!info) return null;
      const tab = this.ui.flexTab || 'arc';
      if (tab === 'node') {
        return { mode: 'node', instId: info.inst.id, nodes: this.flexNodesWorld(info.inst), selected: this.ui.flexSelectedNode, hover: this.ui.flexHoverNode };
      }
      if (tab === 'cut') {
        return { mode: 'cut', instId: info.inst.id, hover: this.ui.flexCutHover, cutMode: this.ui.flexCutMode || 'split' };
      }
      return null;
    }

    updateSelectionUI() {
      const sel = this.selectedInstances();
      const body = $('#selBody'), empty = $('#selEmpty'), actions = $('#selActions');
      const flexEditor = $('#flexEditor');
      if (flexEditor) flexEditor.hidden = true;
      const flexNow = this.flexSelectedInfo();
      if (!flexNow) {
        this.ui.flexEditBefore = null;
        this.ui.flexSelectedNode = null;
        this.ui.flexHoverNode = null;
        this.ui.flexCutHover = null;
        this.ui.flexTabInstId = null;
      } else if (this.ui.flexTabInstId !== flexNow.inst.id) {
        this.ui.flexTabInstId = flexNow.inst.id;
        this.ui.flexTab = 'arc';
        this.ui.flexSelectedNode = null;
        this.ui.flexHoverNode = null;
        this.ui.flexCutHover = null;
      }
      if (!sel.length) {
        empty.hidden = false; body.hidden = true; actions.hidden = true;
        if (typeof this.updateCursor === 'function') this.updateCursor();
        return;
      }
      empty.hidden = true; body.hidden = false; actions.hidden = false;
      if (sel.length === 1) {
        const inst = sel[0];
        const piece = this.pieceOf(inst);
        if (!piece) return;
        const brand = this.brandOf(piece.brand);
        $('#selPreview').innerHTML = piece._preview || '';
        const pill = $('#selBrand');
        pill.textContent = brand.name;
        pill.dataset.brand = piece.brand;
        $('#selCode').textContent = piece.code;
        $('#selName').textContent = piece.name;
        const packText = (piece.pack || 1) > 1 ? ` · ${piece.pack} 件/套` : '';
        $('#selSpec').textContent = `${G.specSummary(piece)}${piece.productLine ? ' · ' + piece.productLine : ''}${packText}${piece.price != null ? ' · 参考 ' + fmtMoney(piece.price) : ''}`;
        $('#selPos').textContent = `X ${fmtCoord(inst.x)} · Y ${fmtCoord(inst.y)} · ${Math.round(G.norm360(inst.rot))}°`;
        $('#selGroup').style.display = '';
        $('#selGroup').disabled = false;
        if (flexNow) {
          flexEditor.hidden = false;
          $('#flexLength').max = String(flexNow.max);
          $('#flexLength').value = String(flexNow.length);
          $('#flexAngle').value = String(flexNow.angle);
          $('#flexAngleRange').value = String(flexNow.angle);
          this.updateFlexTabUI(flexNow);
          this.updateFlexReadouts(flexNow);
        }
      } else {
        const brands = new Set(sel.map((i) => this.pieceOf(i) && this.pieceOf(i).brand).filter(Boolean));
        $('#selPreview').innerHTML = `<div class="sel-count"><b>${sel.length}</b><span>节轨道</span></div>`;
        const pill = $('#selBrand');
        pill.dataset.brand = brands.size === 1 ? Array.from(brands)[0] : 'multi';
        pill.textContent = brands.size === 1 ? this.brandOf(Array.from(brands)[0]).name : '多品牌';
        $('#selCode').textContent = '';
        $('#selName').textContent = `已选中 ${sel.length} 节轨道`;
        let len = 0; const counts = {};
        for (const inst of sel) { const p = this.pieceOf(inst); if (p) { len += p.length || 0; counts[p.brand] = (counts[p.brand] || 0) + 1; } }
        const parts = Object.entries(counts).map(([b, n]) => `${this.brandOf(b).name} ×${n}`).join(' · ');
        $('#selSpec').textContent = `总长 ${(len / 1000).toFixed(2)} m · ${parts}`;
        $('#selPos').textContent = '旋转与拖动会作用于全部选中轨道';
        $('#selGroup').style.display = 'none';
      }
      if (typeof this.updateCursor === 'function') this.updateCursor();
    }

    setSelection(ids) {
      this.state.selection = new Set(ids);
      this.updateSelectionUI();
      this.requestRender();
    }

    clearSelection() {
      if (!this.state.selection.size) return;
      this.state.selection = new Set();
      this.updateSelectionUI();
      this.requestRender();
    }

    rotateSelection(delta) {
      const sel = this.selectedInstances();
      if (!sel.length) return;
      const pivot = this.selectionCenter(sel);
      this.pushUndo();
      const rotated = new Map(G.rotateInstances(sel, delta, pivot).map((i) => [i.id, i]));
      this.state.instances = this.state.instances.map((i) => rotated.get(i.id) || i);
      this.ui.placement = null;
      this.markChanged({ render: false });
      this.updatePlacementUI();
      this.renderNow();
    }

    selectionCenter(sel) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const inst of sel) {
        const p = this.pieceOf(inst); if (!p) continue;
        const b = G.instanceBBox(inst, p);
        minX = Math.min(minX, b[0]); minY = Math.min(minY, b[1]); maxX = Math.max(maxX, b[2]); maxY = Math.max(maxY, b[3]);
      }
      if (!isFinite(minX)) return { x: 0, y: 0 };
      return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    }

    selectConnectedGroup() {
      const sel = this.selectedInstances();
      if (sel.length !== 1) return;
      const ids = G.connectedGroup(this.state.instances, this.catalog.byId, sel[0].id);
      if (ids.length <= 1) { this.toast('这节轨道目前是独立的，没有连接其他轨道', 'warn'); return; }
      this.setSelection(ids);
    }

    duplicateSelection() {
      const sel = this.selectedInstances();
      if (!sel.length) return;
      this.pushUndo();
      const ids = new Set(sel.map((i) => i.id));
      const copies = sel.map((inst) => ({ ...inst, id: this.nextId(), x: inst.x + 36, y: inst.y + 36 }));
      this.state.instances = this.state.instances.concat(copies);
      this.state.selection = new Set(copies.map((i) => i.id));
      this.markChanged({ render: false });
      this.updatePlacementUI();
      this.renderNow();
    }

    deleteSelection() {
      if ((this.ui.flexTab || 'arc') === 'node') {
        const fi = this.flexSelectedInfo();
        if (fi && this.ui.flexSelectedNode != null && this.ui.flexSelectedNode > 0 && this.ui.flexSelectedNode < fi.nodes.length - 1) {
          this.flexRemoveNode(fi.inst, this.ui.flexSelectedNode);
          return;
        }
      }
      const sel = this.selectedInstances();
      if (!sel.length) return;
      this.pushUndo();
      const ids = new Set(sel.map((i) => i.id));
      this.state.instances = this.state.instances.filter((i) => !ids.has(i.id));
      this.state.selection = new Set();
      this.cancelPlacement();
      this.markChanged({ render: false });
      this.renderNow();
      this.toast(`已删除 ${ids.size} 节轨道`);
    }

    // ==================================================================
    // 右侧：方案 / 物料
    // ==================================================================
    switchTab(tab) {
      this.ui.tab = tab;
      $$('.side-tab').forEach((b) => {
        const on = b.dataset.tab === tab;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', String(on));
      });
      $('#panelPlan').hidden = tab !== 'plan';
      $('#panelBom').hidden = tab !== 'bom';
    }

    updatePlan() {
      const a = this.derived.analysis;
      if (!a) return;
      const pieces = a.pieceCount;
      const loops = a.loopCount;
      const open = a.openCount;
      const errs = a.offBoard.length;
      const warns = a.crossBrandJoints.length + a.radiusWarnings.length;
      $('#statPieces').textContent = pieces;
      $('#statLength').textContent = (a.totalLength / 1000).toFixed(1);
      $('#statLoops').textContent = loops;
      $('#statMinR').textContent = a.minRadius != null ? 'R' + G.fmtNum(a.minRadius) : '—';
      $('#statMinRUnit').textContent = '';
      $('#bomCount').textContent = pieces;
      const kicker = $('#overviewState');
      let k = '空白', kc = '';
      if (pieces > 0) {
        if (errs > 0) { k = '有越界'; kc = 'warn'; }
        else if (loops > 0 && open === 0 && warns === 0) { k = '闭环完成'; kc = 'ok'; }
        else if (loops > 0) { k = '已闭合'; kc = 'ok'; }
        else if (warns > 0) { k = '待留意'; kc = 'warn'; }
        else { k = '待闭合'; }
      }
      kicker.textContent = k;
      kicker.className = 'section-kicker' + (kc ? ' ' + kc : '');

      // 品牌条
      const host = $('#brandBars');
      const total = pieces || 1;
      const rows = (this.catalog.brands || []).filter((b) => a.brandCounts[b.id]).map((b) => {
        const n = a.brandCounts[b.id];
        return `<div class="brand-bar-row"><span class="brand-bar-label">${escapeHtml(b.name)}</span><span class="brand-bar-track"><span class="brand-bar-fill" style="width:${Math.max(4, n / total * 100)}%;--bc:${this.brandColor(b.id)}"></span></span><span class="brand-bar-num">${n} 件</span></div>`;
      });
      host.innerHTML = rows.join('');

      // 检查摘要
      const sum = $('#checkSummary');
      let cls = '', icon = 'i-info', title = '', desc = '';
      if (!pieces) {
        cls = ''; icon = 'i-info'; title = '还没有轨道'; desc = '从左侧轨道库选一节，放上画布开始设计。';
      } else if (errs > 0) {
        cls = 'error'; icon = 'i-warn'; title = `有 ${errs} 节轨道超出底板`; desc = '可缩小轨道、调整位置，或加大底板尺寸。';
      } else if (warns > 0) {
        cls = 'warn'; icon = 'i-warn'; title = `有 ${warns} 项建议留意`; desc = '跨品牌连接、建议最小半径等提示不阻止设计，但施工前请确认。';
      } else if (loops > 0) {
        cls = 'ok'; icon = 'i-check'; title = open === 0 ? '线路已闭合，可以跑车了' : '主线已闭合，留有开放端'; desc = `闭环 × ${loops} · 开放端 × ${open} · 接缝 × ${a.jointCount}`;
      } else if (open > 0) {
        cls = 'warn'; icon = 'i-info'; title = '线路尚未成环'; desc = `开放端 × ${open} · 接缝 × ${a.jointCount}，继续接轨或在尽头加车挡。`;
      } else {
        cls = ''; icon = 'i-info'; title = '线路为尽头线'; desc = '已用车挡收尾，或继续延长。';
      }
      sum.className = 'check-summary' + (cls ? ' ' + cls : '');
      sum.innerHTML = `<span class="cs-icon"><svg><use href="#${icon}"/></svg></span><div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(desc)}</p></div>`;

      // 问题列表
      const issues = [];
      if (pieces > 0) {
        if (loops > 0) {
          issues.push(`<div class="issue ok"><svg><use href="#i-check"/></svg><div><strong>闭合环线 × ${loops}</strong><span class="issue-detail">${a.loopComponents.map((c) => c.pieces.length + ' 件').join('、')} 组成回路</span></div></div>`);
        }
        if (open > 0) {
          const codes = Array.from(new Set(a.openPorts.map((p) => p.piece.code))).slice(0, 4).join('、');
          issues.push(`<div class="issue info"><svg><use href="#i-info"/></svg><div><strong>开放端 × ${open}</strong><span class="issue-detail">${escapeHtml(codes)}${a.openPorts.length > 4 ? ' 等' : ''} 的端点可继续接轨，或加装车挡</span></div></div>`);
        }
        if (a.crossBrandJoints.length) {
          const detail = a.crossBrandJoints.slice(0, 3).map((j) => `${j.a.piece.code} ↔ ${j.b.piece.code}`).join('、');
          issues.push(`<div class="issue warn"><svg><use href="#i-warn"/></svg><div><strong>跨品牌直连 × ${a.crossBrandJoints.length}</strong><span class="issue-detail">${escapeHtml(a.crossBrandJoints[0].text)}：${escapeHtml(detail)}${a.crossBrandJoints.length > 3 ? ' 等' : ''}。不同品牌锁扣可能不兼容，请确认或改用转接轨。</span></div></div>`);
        }
        if (a.compatibleCrossBrand.length) {
          const names = Array.from(new Set(a.compatibleCrossBrand.map((j) => j.text))).join('、');
          issues.push(`<div class="issue ok"><svg><use href="#i-check"/></svg><div><strong>兼容跨品牌连接 × ${a.compatibleCrossBrand.length}</strong><span class="issue-detail">${escapeHtml(names)} 接口兼容（长鸣 ↔ TOMIX）</span></div></div>`);
        }
        if (a.offBoard.length) {
          const detail = a.offBoard.slice(0, 3).map((o) => `${o.piece.code}（${o.over.join('、')}）`).join('；');
          issues.push(`<div class="issue error"><svg><use href="#i-warn"/></svg><div><strong>超出底板 × ${a.offBoard.length}</strong><span class="issue-detail">${escapeHtml(detail)}${a.offBoard.length > 3 ? ' 等' : ''}</span></div></div>`);
        }
        if (a.radiusWarnings.length) {
          const detail = a.radiusWarnings.slice(0, 4).map((r) => `${r.piece.code} · R${G.fmtNum(r.radius)}`).join('、');
          issues.push(`<div class="issue warn"><svg><use href="#i-warn"/></svg><div><strong>低于建议半径 × ${a.radiusWarnings.length}</strong><span class="issue-detail">${escapeHtml(detail)}${a.radiusWarnings.length > 4 ? ' 等' : ''}；当前建议值 ${a.minRadiusLimit}mm，可在下方调整。</span></div></div>`);
        }
        if (a.isolated.length) {
          const detail = a.isolated.slice(0, 4).map((i) => this.pieceOf(i).code).join('、');
          issues.push(`<div class="issue info"><svg><use href="#i-info"/></svg><div><strong>独立轨道 × ${a.isolated.length}</strong><span class="issue-detail">${escapeHtml(detail)}${a.isolated.length > 4 ? ' 等' : ''} 尚未与其他轨道连接</span></div></div>`);
        }
      } else {
        issues.push(`<div class="issue-empty">放置第一节轨道后，这里会实时显示闭环、开放端、跨品牌连接与越界检查。</div>`);
      }
      $('#issueList').innerHTML = issues.join('');

      // 说明/提示
      const tips = [
        ['01', '靠近自由端点放置时，会自动旋转并对齐吸附；<kbd>R</kbd> 可切换接入端。'],
        ['02', '双击轨道可选中整条连通线路；<kbd>Shift</kbd> + 点击可多选，再整体移动。'],
        ['03', '默认只吸附同品牌与兼容品牌（长鸣 ↔ TOMIX）；混排其他品牌时，可在上方开启跨品牌吸附，接缝会给出提示。'],
      ];
      const note = this.state.note ? `<div class="plan-note"><strong>方案说明</strong><p>${escapeHtml(this.state.note)}</p></div>` : '';
      $('#tipsCard').innerHTML = note + tips.map((t) => `<div class="tip-row"><span class="tip-idx">${t[0]}</span><p>${t[1]}</p></div>`).join('');

      // 半径输入同步（避免打断输入）
      const rIn = $('#minRadiusInput');
      if (document.activeElement !== rIn) rIn.value = this.state.minRadiusLimit;
    }

    updateBOM() {
      const bom = this.derived.bom;
      if (!bom) return;
      const summary = $('#bomSummary'), groups = $('#bomGroups');
      $('#bomCount').textContent = bom.totalPieces;
      if (!bom.totalPieces) {
        summary.innerHTML = '';
        groups.innerHTML = `<div class="bom-empty"><svg><use href="#i-file"/></svg><strong>物料清单还是空的</strong>放上轨道后，这里会自动按品牌、型号统计件数与参考预算。<br>也可以从示例方案开始，看看清单长什么样。</div>`;
        return;
      }
      const unknown = bom.unknownCount > 0;
      const bundleSeen = new Set();
      const bundleNotes = [];
      for (const inst of this.state.instances) {
        const p = this.pieceOf(inst);
        if (p && p.bundle && !bundleSeen.has(p.bundle)) {
          bundleSeen.add(p.bundle);
          bundleNotes.push(`<div class="bs-warn"><svg><use href="#i-info"/></svg><span>${escapeHtml(p.bundle)}：参考套装价 ${fmtMoney(p.bundlePrice)}${p.bundleNote ? '（' + escapeHtml(p.bundleNote) + '）' : ''}；不折算单节价。</span></div>`);
        }
      }
      summary.innerHTML = `
        <div class="bs-label">参考预算 · 单节 / 整根折算</div>
        <div class="bs-total"><span>¥</span><strong>${Math.round(bom.knownTotal).toLocaleString('zh-CN')}</strong><em>${unknown ? '（另有 ' + bom.unknownCount + ' 件待补价）' : ''}</em></div>
        <div class="bs-meta"><span>共 <b>${bom.totalPieces}</b> 节</span><span>轨道总长 <b>${(bom.totalLength / 1000).toFixed(2)} m</b></span><span>品牌 <b>${bom.groups.length}</b> 个</span></div>
        ${unknown ? `<div class="bs-warn"><svg><use href="#i-warn"/></svg>有 ${bom.unknownCount} 节轨道暂无参考价，未计入合计。</div>` : ''}`;
      summary.innerHTML += bundleNotes.join('');
      if (bom.groups.some((g) => g.rows.some((r) => r.flexVariants))) {
        summary.innerHTML += `<div class="bs-warn"><svg><use href="#i-info"/></svg><span>可弯曲轨按整根计价：所需整根数按“展开总长 ÷ 原长”向上取整；同一根裁成多段不会重复计费。</span></div>`;
      }
      const brandMap = new Map((this.catalog.brands || []).map((b) => [b.id, b]));
      groups.innerHTML = bom.groups.map((g) => {
        const brand = brandMap.get(g.brand) || this.brandOf(g.brand);
        return `<div class="bom-group">
          <div class="bom-group-head"><i class="bg-dot" style="background:${this.brandColor(g.brand)}"></i><strong>${escapeHtml(brand.name)}</strong><span>${escapeHtml(brand.series || '')}</span><span class="bg-subtotal">${g.unknown ? '¥' + Math.round(g.subtotal).toLocaleString('zh-CN') + ' + 待补' : '¥' + Math.round(g.subtotal).toLocaleString('zh-CN')}</span></div>
          ${g.rows.map((r) => {
            const p = r.piece;
            const pack = r.pack > 1 ? `<span class="br-pack">${r.pack} 件/套 · 约需 ${r.packs} 套</span>` : '';
            return `<div class="bom-row">
              <div class="br-main"><div class="br-name">${escapeHtml(p.name)}<span class="br-code">${escapeHtml(p.code)}</span></div><div class="br-spec">${escapeHtml(G.bomRowSpec(r))}${p.productLine ? ' · ' + escapeHtml(p.productLine) : ''}</div>${pack}</div>
              <div class="br-qty">× ${r.qty}</div>
              <div class="br-price${r.unitPrice == null ? ' unknown' : ''}">${r.unitPrice == null ? '<strong>待补</strong>' : `<strong>${fmtMoney(r.subtotal)}</strong><em>${fmtMoney(r.unitPrice)} / ${r.priceLabel || '节'}</em>`}</div>
            </div>`;
          }).join('')}
        </div>`;
      }).join('');
    }

    updateStatus() {
      const a = this.derived.analysis;
      if (!a) return;
      $('#statusCount').textContent = `${a.pieceCount} 件`;
      $('#statusLength').textContent = `总长 ${(a.totalLength / 1000).toFixed(1)} m`;
      const loopEl = $('#statusLoop');
      if (a.pieceCount === 0) loopEl.textContent = '尚未成环';
      else if (a.loopCount > 0 && a.openCount === 0) loopEl.textContent = `闭环 × ${a.loopCount}`;
      else if (a.loopCount > 0) loopEl.textContent = `闭环 × ${a.loopCount} · 开放端 ${a.openCount}`;
      else loopEl.textContent = `未成环 · 开放端 ${a.openCount}`;
      loopEl.classList.toggle('status-ok', a.loopCount > 0 && a.openCount === 0);
      const bom = this.derived.bom;
      $('#statusCost').textContent = bom && bom.totalPieces ? `参考 ${fmtMoney(bom.knownTotal)}${bom.unknownCount ? ' +' : ''}` : '参考 ¥0';
      $('#statusBoard').textContent = `底板 ${this.state.board.width} × ${this.state.board.height} mm`;
      $('#statusZoom').textContent = `缩放 ${Math.round(this.state.view.zoom * 100)}%`;
      $('#zoomPct').textContent = Math.round(this.state.view.zoom * 100) + '%';
      this.updateStatusHintDefault();
    }

    updateStatusHintDefault() {
      if (this.ui.placement) { $('#statusHint').textContent = '放置模式：靠近端点自动吸附 · R 切换接入端 · Esc 取消'; return; }
      if (this.ui.drag && this.ui.drag.type === 'pan') { $('#statusHint').textContent = '平移画布中…'; return; }
      if (this.ui.drag && this.ui.drag.type === 'pieces') { $('#statusHint').textContent = '拖动选中轨道；靠近自由端点会自动吸附并对齐'; return; }
      if (this.ui.drag && this.ui.drag.type === 'marquee') { $('#statusHint').textContent = '拖动框选轨道；按住 Shift 可追加选择'; return; }
      if (this.ui.drag && this.ui.drag.type === 'flex-node') { $('#statusHint').textContent = '拖动节点塑形 · 松开完成 · Esc 取消'; return; }
      const fm = typeof this.flexEditMode === 'function' ? this.flexEditMode() : null;
      if (fm && fm.tab === 'node') { $('#statusHint').textContent = '节点编辑：拖动内部节点推弯 · 点击轨道加节点 · 双击/Delete 删点 · Esc 退出'; return; }
      if (fm && fm.tab === 'cut') { $('#statusHint').textContent = '自由截断：在轨道上点击截断位置 · 可切换切两段/留起点侧/留终点侧 · Esc 退出'; return; }
      if (this.ui.tool === 'pan') { $('#statusHint').textContent = '平移工具：拖动画布移动视图 · 滚轮缩放'; return; }
      $('#statusHint').textContent = '选择工具：拖动轨道移动，双击选中连通线路';
    }

    updatePresetActive() {
      $$('#boardPresets [data-w]').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.w) === this.state.board.width && Number(b.dataset.h) === this.state.board.height);
      });
    }

    // ==================================================================
    // 画布事件
    // ==================================================================
    eventPos(e) {
      const r = $('#canvas').getBoundingClientRect();
      return { sx: e.clientX - r.left, sy: e.clientY - r.top, clientX: e.clientX, clientY: e.clientY };
    }

    onCanvasDown(e) {
      if (this.isOverlayOpen()) return;
      this.closeMenus();
      const pos = this.eventPos(e);
      const pointer = this.updatePointerFromClient(e.clientX, e.clientY);
      const canvas = $('#canvas');
      canvas.focus({ preventScroll: true });
      const panIntent = e.button === 1 || this.ui.spaceHeld || this.ui.tool === 'pan';
      if (panIntent) {
        e.preventDefault();
        this.ui.drag = { type: 'pan', startSx: e.clientX, startSy: e.clientY, viewX: this.state.view.x, viewY: this.state.view.y };
        this.ui.pointer = pointer;
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
        this.updateCursor();
        $('#stage').classList.add('is-panning');
        this.updateStatusHintDefault();
        return;
      }
      if (e.button !== 0) return;
      // 放置模式
      if (this.ui.placement) {
        e.preventDefault();
        this.updatePlacementPreview({ force: false });
        if (this.ui.placement.preview) this.placeCurrentGhost();
        else this.updatePlacementBanner();
        return;
      }
      // 选择模式
      const world = pointer.world;
      const tolWorld = Math.max(7, 12 / this.state.view.zoom);
      const fm = this.flexEditMode();
      if (fm && fm.tab === 'node') {
        const info = fm.info;
        const nodeIdx = this.hitFlexNode(info.inst, world);
        if (nodeIdx >= 0) {
          this.ui.flexSelectedNode = nodeIdx;
          this.ui.flexHoverNode = nodeIdx;
          const rawIdx = info.nodes[nodeIdx];
          if (rawIdx > 0 && rawIdx < info.points.length - 1) {
            e.preventDefault();
            const before = this.snapshot();
            this.ui.drag = {
              type: 'flex-node', instId: info.inst.id, nodeIndex: nodeIdx, rawIndex: rawIdx,
              basePoints: info.points.map((p) => p.slice()), baseNodes: info.nodes.slice(),
              before, startSx: e.clientX, startSy: e.clientY, moved: false, pointerId: e.pointerId,
            };
            try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
            this.ui.hoverId = null;
            $('#hoverTip').hidden = true;
            this.updateCursor();
            this.updateStatusHintDefault();
            this.requestRender();
            return;
          }
          this.requestRender();
          return;
        }
        const hitNodeTrack = G.hitTest(this.state.instances, this.catalog.byId, world.x, world.y, tolWorld);
        if (hitNodeTrack && hitNodeTrack.id === info.inst.id) {
          e.preventDefault();
          this.flexAddNode(info.inst, world);
          return;
        }
      } else if (fm && fm.tab === 'cut') {
        const info = fm.info;
        const near = this.flexNearest(info.inst, world);
        const total = G.polylineLength(info.points);
        if (near && near.dist <= Math.max(8, 14 / this.state.view.zoom)) {
          if (near.along < 8 || near.along > total - 8) {
            this.toast('截断点太靠近端点', 'warn', '请在轨道中段截断，或使用“展开长度”数值裁剪');
            return;
          }
          e.preventDefault();
          this.flexCutAt(info, near, this.ui.flexCutMode || 'split');
          return;
        }
      }
      const hit = G.hitTest(this.state.instances, this.catalog.byId, world.x, world.y, tolWorld);
      if (hit) {
        const additive = e.shiftKey || e.ctrlKey || e.metaKey;
        if (additive) {
          const next = new Set(this.state.selection);
          if (next.has(hit.id)) next.delete(hit.id); else next.add(hit.id);
          this.state.selection = next;
          this.updateSelectionUI();
          this.updateEmptyState();
          this.requestRender();
          return;
        }
        if (!this.state.selection.has(hit.id)) {
          this.state.selection = new Set([hit.id]);
          this.updateSelectionUI();
        }
        const baseAll = deepClone(this.state.instances);
        const selected = this.state.instances.filter((i) => this.state.selection.has(i.id));
        this.ui.drag = {
          type: 'pieces', startSx: e.clientX, startSy: e.clientY,
          baseAll, originals: deepClone(selected), moved: false, hitId: hit.id,
          beforeSnapshot: this.snapshot(), pointerId: e.pointerId,
          clickSelectOnly: this.state.selection.size > 1,
        };
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
        this.ui.hoverId = null;
        $('#hoverTip').hidden = true;
        this.updateCursor();
        this.updateStatusHintDefault();
        this.requestRender();
        return;
      }
      // 空白：框选
      const baseSel = new Set(this.state.selection);
      this.ui.drag = {
        type: 'marquee', startSx: pos.sx, startSy: pos.sy, x0: pos.sx, y0: pos.sy, x1: pos.sx, y1: pos.sy,
        additive: e.shiftKey, baseSel, moved: false, pointerId: e.pointerId, marquee: { x0: pos.sx, y0: pos.sy, x1: pos.sx, y1: pos.sy },
      };
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      this.ui.hoverId = null;
      $('#hoverTip').hidden = true;
      this.updateCursor();
      this.updateStatusHintDefault();
      this.updateStatusHintDefault();
      this.requestRender();
    }

    onCanvasMove(e) {
      const pos = this.eventPos(e);
      const pointer = this.updatePointerFromClient(e.clientX, e.clientY);
      this.updateCoords(pointer.world);
      if (this.ui.drag && this.ui.drag.type === 'flex-node') {
        const drag = this.ui.drag;
        if (!drag.moved && dist2(e.clientX, e.clientY, drag.startSx, drag.startSy) < 9) return;
        drag.moved = true;
        const inst = this.state.instances.find((i) => i.id === drag.instId);
        if (!inst || !inst.flex) { this.ui.drag = null; return; }
        const local = G.worldToLocal(inst, pointer.world.x, pointer.world.y);
        const L0 = G.polylineLength(drag.basePoints);
        const res = G.pushPolylineNode(drag.basePoints, drag.rawIndex, { x: local[0], y: local[1] }, L0);
        const N = drag.basePoints.length;
        const keep = drag.baseNodes.filter((k) => k > 0 && k < N - 1 && k <= res.trimmedIndex && k !== drag.rawIndex);
        const set = new Set([0, ...keep, drag.rawIndex, res.points.length - 1].filter((k) => k >= 0 && k < res.points.length));
        const newNodes = Array.from(set).sort((a, b) => a - b);
        const out = this.applyFlexCurveLive(inst, res.points, newNodes);
        if (out) {
          const ni = out.flex.nodes.indexOf(drag.rawIndex);
          drag.nodeIndex = ni >= 0 ? ni : 0;
          this.ui.flexSelectedNode = drag.nodeIndex;
          this.ui.flexHoverNode = drag.nodeIndex;
        }
        $('#stage').classList.add('is-dragging');
        $('#statusHint').textContent = '拖动节点塑形 · 松开完成 · Esc 取消';
        this.requestRender();
        return;
      }
      if (this.ui.drag) {
        if (this.ui.drag.type === 'pan') {
          const dx = e.clientX - this.ui.drag.startSx, dy = e.clientY - this.ui.drag.startSy;
          this.state.view.x = this.ui.drag.viewX + dx;
          this.state.view.y = this.ui.drag.viewY + dy;
          this.updateStatus();
          this.requestRender();
          return;
        }
        if (this.ui.drag.type === 'pieces') {
          const dxPx = e.clientX - this.ui.drag.startSx, dyPx = e.clientY - this.ui.drag.startSy;
          if (!this.ui.drag.moved && dist2(e.clientX, e.clientY, this.ui.drag.startSx, this.ui.drag.startSy) < 16) return;
          this.ui.drag.moved = true;
          const zoom = this.state.view.zoom;
          const dx = dxPx / zoom, dy = dyPx / zoom;
          const originals = this.ui.drag.originals;
          const raw = originals.map((i) => ({ ...i, x: i.x + dx, y: i.y + dy }));
          const selIds = new Set(originals.map((i) => i.id));
          const others = this.ui.drag.baseAll.filter((i) => !selIds.has(i.id));
          const snap = G.moveSnapPreview({
            originals, raw, others, piecesById: this.catalog.byId, tolerance: 26 / zoom,
            isCompatible: (a, b) => this.state.allowCrossBrand || G.brandCompatibility(this.catalog, a, b).ok,
          });
          let previewInstances;
          if (snap.snapped) {
            previewInstances = this.ui.drag.baseAll.map((i) => {
              const t = snap.transforms.get(i.id);
              return t ? { ...i, x: t.x, y: t.y, rot: t.rot } : i;
            });
            this.ui.drag.snapTarget = snap.target;
          } else {
            previewInstances = this.ui.drag.baseAll.map((i) => {
              const o = originals.find((x) => x.id === i.id);
              if (!o) return i;
              return { ...i, x: o.x + dx, y: o.y + dy };
            });
            this.ui.drag.snapTarget = null;
          }
          this.state.instances = previewInstances;
          $('#stage').classList.add('is-dragging');
          this.ui.hoverId = null;
          $('#hoverTip').hidden = true;
          this.updateStatusHintDefault();
          this.requestRender();
          return;
        }
        if (this.ui.drag.type === 'marquee') {
          if (!this.ui.drag.moved && dist2(pos.sx, pos.sy, this.ui.drag.startSx, this.ui.drag.startSy) < 9) return;
          this.ui.drag.moved = true;
          this.ui.drag.marquee = { x0: this.ui.drag.startSx, y0: this.ui.drag.startSy, x1: pos.sx, y1: pos.sy };
          this.requestRender();
          return;
        }
      }
      if (this.ui.placement) {
        this.updatePlacementPreview({ force: false });
        this.updatePlacementBanner();
        this.requestRender();
        return;
      }
      const fm = this.flexEditMode();
      if (fm && fm.tab === 'node') {
        const ni = this.hitFlexNode(fm.info.inst, pointer.world);
        if (this.ui.flexHoverNode !== ni) { this.ui.flexHoverNode = ni; this.requestRender(); }
        this.ui.hoverId = null;
        $('#hoverTip').hidden = true;
        return;
      }
      if (fm && fm.tab === 'cut') {
        const near = this.flexNearest(fm.info.inst, pointer.world);
        this.ui.flexCutHover = near && near.dist <= Math.max(8, 14 / this.state.view.zoom) ? near : null;
        this.ui.hoverId = null;
        $('#hoverTip').hidden = true;
        this.requestRender();
        return;
      }
      // hover
      const world = pointer.world;
      const tolWorld = Math.max(7, 12 / this.state.view.zoom);
      const hit = G.hitTest(this.state.instances, this.catalog.byId, world.x, world.y, tolWorld);
      const nextHover = hit ? hit.id : null;
      if (nextHover !== this.ui.hoverId) {
        this.ui.hoverId = nextHover;
        this.updateHoverTip(hit, pos);
        this.updateCursor();
        if (hit) {
          const piece = this.pieceOf(hit);
          $('#statusHint').textContent = `${this.brandOf(piece.brand).name} ${piece.code} · ${piece.name} — 点击选中，拖动移动`;
        } else {
          this.updateStatusHintDefault();
        }
        this.requestRender();
      } else if (hit) {
        this.updateHoverTip(hit, pos);
      } else {
        $('#hoverTip').hidden = true;
      }
    }

    onCanvasUp(e, cancelled) {
      const drag = this.ui.drag;
      if (!drag) {
        this.updateCursor();
        return;
      }
      const canvas = $('#canvas');
      try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
      if (drag.type === 'pan') {
        this.ui.drag = null;
        this.updateToolButtons();
        this.updateCursor();
        this.updateStatusHintDefault();
        return;
      }
      if (drag.type === 'flex-node') {
        this.ui.drag = null;
        if (cancelled) {
          this.restoreSnapshot(drag.before);
          this.ui.flexSelectedNode = null;
          this.ui.flexHoverNode = null;
          this.updateCursor();
          this.updateStatusHintDefault();
          return;
        }
        if (!drag.moved) {
          this.ui.flexSelectedNode = drag.nodeIndex;
          this.ui.flexHoverNode = drag.nodeIndex;
          this.updateCursor();
          this.updateStatusHintDefault();
          this.requestRender();
          return;
        }
        this.history.undo.push(drag.before);
        if (this.history.undo.length > 90) this.history.undo.shift();
        this.history.redo.length = 0;
        this.updateUndoRedo();
        this.ui.flexSelectedNode = drag.nodeIndex;
        this.ui.flexHoverNode = drag.nodeIndex;
        this.markChanged({ render: false });
        this.updateCursor();
        this.updateStatusHintDefault();
        this.renderNow();
        return;
      }
      if (drag.type === 'pieces') {
        this.ui.drag = null;
        this.updateCursor();
        if (cancelled) {
          this.state.instances = drag.baseAll;
          this.ui.drag = null;
          this.refreshDerived();
          this.requestRender();
          return;
        }
        if (!drag.moved) {
          // 单击：如果多选则收敛为单选
          if (drag.clickSelectOnly) {
            this.state.selection = new Set([drag.hitId]);
            this.updateSelectionUI();
          }
          this.refreshDerived();
          this.updateStatusHintDefault();
          this.requestRender();
          return;
        }
        // 提交拖动
        const before = drag.beforeSnapshot;
        this.history.undo.push(before);
        if (this.history.undo.length > 90) this.history.undo.shift();
        this.history.redo.length = 0;
        this.ui.hoverId = null;
        $('#hoverTip').hidden = true;
        this.markChanged({ render: false });
        this.renderNow();
        this.updateStatusHintDefault();
        return;
      }
      if (drag.type === 'marquee') {
        this.ui.drag = null;
        if (cancelled) { this.updateCursor(); this.requestRender(); return; }
        const rectScreen = drag.marquee || { x0: drag.startSx, y0: drag.startSy, x1: drag.startSx, y1: drag.startSy };
        const x0 = Math.min(rectScreen.x0, rectScreen.x1), y0 = Math.min(rectScreen.y0, rectScreen.y1);
        const x1 = Math.max(rectScreen.x0, rectScreen.x1), y1 = Math.max(rectScreen.y0, rectScreen.y1);
        if (drag.moved) {
          const w0 = this.renderer.worldOf(this.state.view, x0, y0);
          const w1 = this.renderer.worldOf(this.state.view, x1, y1);
          const ids = G.instancesInRect(this.state.instances, this.catalog.byId, [w0.x, w0.y, w1.x, w1.y]);
          let next = new Set(ids);
          if (drag.additive) { for (const id of drag.baseSel) next.add(id); }
          this.state.selection = next;
        } else if (!drag.additive) {
          this.state.selection = new Set();
        }
        this.updateSelectionUI();
        this.updateEmptyState();
        this.updateCursor();
        this.updateStatusHintDefault();
        this.requestRender();
        return;
      }
    }

    onCanvasLeave(e) {
      if (this.ui.drag) return;
      this.ui.hoverId = null;
      this.ui.flexHoverNode = null;
      this.ui.flexCutHover = null;
      $('#hoverTip').hidden = true;
      if (this.ui.placement) {
        this.ui.placement.preview = null;
        this.updatePlacementBanner();
      }
      this.updateCursor();
      this.requestRender();
    }

    onCanvasDblClick(e) {
      if (this.isOverlayOpen() || this.ui.placement || this.ui.drag) return;
      const pos = this.eventPos(e);
      const world = this.renderer.worldOf(this.state.view, pos.sx, pos.sy);
      const fm = this.flexEditMode();
      if (fm && fm.tab === 'node') {
        const idx = this.hitFlexNode(fm.info.inst, world);
        if (idx >= 0 && idx > 0 && idx < fm.info.nodes.length - 1) this.flexRemoveNode(fm.info.inst, idx);
        return;
      }
      if (fm && fm.tab === 'cut') return;
      const hit = G.hitTest(this.state.instances, this.catalog.byId, world.x, world.y, Math.max(7, 12 / this.state.view.zoom));
      if (!hit) return;
      const ids = G.connectedGroup(this.state.instances, this.catalog.byId, hit.id);
      this.setSelection(ids);
      if (ids.length > 1) this.toast(`已选中连通线路：${ids.length} 节轨道`, 'ok', '可整体拖动或旋转');
    }

    updateHoverTip(hit, pos) {
      const tip = $('#hoverTip');
      if (!hit) { tip.hidden = true; return; }
      const piece = this.pieceOf(hit);
      if (!piece) { tip.hidden = true; return; }
      tip.innerHTML = `<i style="background:${this.brandColor(piece.brand)}"></i><b>${escapeHtml(this.brandOf(piece.brand).name)} ${escapeHtml(piece.code)}</b><span>${escapeHtml(piece.name)}</span>`;
      tip.hidden = false;
      const stage = $('#stage').getBoundingClientRect();
      const tw = tip.offsetWidth || 140;
      let x = pos.clientX - stage.left + 16, y = pos.clientY - stage.top + 18;
      x = Math.min(x, stage.width - tw - 10);
      y = Math.min(y, stage.height - 40);
      tip.style.left = Math.max(8, x) + 'px';
      tip.style.top = Math.max(8, y) + 'px';
      tip.hidden = false;
    }

    updateCoords(world) {
      $('#statusCoords').textContent = `X ${Math.round(world.x)} · Y ${Math.round(world.y)} mm`;
    }

    onWheel(e) {
      if (this.isOverlayOpen()) return;
      e.preventDefault();
      const pos = this.eventPos(e);
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.035 : 0.0014));
      this.zoomAt(factor, pos.sx, pos.sy);
    }

    zoomAt(factor, sx, sy) {
      const view = this.state.view;
      const canvas = $('#canvas');
      if (sx == null) sx = this.renderer.cssW / 2;
      if (sy == null) sy = this.renderer.cssH / 2;
      const oldZoom = view.zoom;
      let newZoom = G.norm360(0) + oldZoom * factor;
      newZoom = Math.max(0.12, Math.min(3.6, newZoom));
      if (Math.abs(newZoom - oldZoom) < 1e-5) return;
      const wx = (sx - view.x) / oldZoom, wy = (sy - view.y) / oldZoom;
      view.zoom = newZoom;
      view.x = sx - wx * newZoom;
      view.y = sy - wy * newZoom;
      this.updateStatus();
      if (this.ui.placement) this.updatePlacementPreview({ force: false });
      this.requestRender();
    }

    zoomTo(z) {
      const view = this.state.view;
      const sx = this.renderer.cssW / 2, sy = this.renderer.cssH / 2;
      const wx = (sx - view.x) / view.zoom, wy = (sy - view.y) / view.zoom;
      view.zoom = Math.max(0.12, Math.min(3.6, z));
      view.x = sx - wx * view.zoom;
      view.y = sy - wy * view.zoom;
      this.updateStatus();
      if (this.ui.placement) this.updatePlacementPreview({ force: false });
      this.requestRender();
    }

    fitBoard() {
      this.state.view = this.renderer.fitView(this.state.board);
      this.updateStatus();
      if (this.ui.placement) this.updatePlacementPreview({ force: false });
      this.requestRender();
    }

    // 小地图
    onMinimapDown(e) {
      e.preventDefault();
      this.ui.minimapDrag = true;
      this.jumpMinimap(e.clientX, e.clientY);
    }
    onMinimapMove(e) {
      if (!this.ui.minimapDrag) return;
      this.jumpMinimap(e.clientX, e.clientY);
    }
    jumpMinimap(clientX, clientY) {
      const w = this.renderer.minimapToWorld(clientX, clientY);
      if (!w) return;
      const view = this.state.view;
      view.x = this.renderer.cssW / 2 - w.x * view.zoom;
      view.y = this.renderer.cssH / 2 - w.y * view.zoom;
      this.updateStatus();
      this.requestRender();
    }

    // ==================================================================
    // 工具 / 视图切换
    // ==================================================================
    setTool(tool) {
      this.ui.tool = tool;
      this.cancelPlacement();
      $('#stage').classList.toggle('is-placing', false);
      this.updateToolButtons();
      this.updateStatusHintDefault();
      this.updateCursor();
      this.requestRender();
    }

    toggleGrid() {
      this.state.showGrid = !this.state.showGrid;
      $('#btnGrid').classList.toggle('active', this.state.showGrid);
      this.scheduleAutosave();
      this.renderNow();
    }

    toggleLabels() {
      this.state.showLabels = !this.state.showLabels;
      $('#btnLabels').classList.toggle('active', this.state.showLabels);
      this.scheduleAutosave();
      this.renderNow();
    }

    // ==================================================================
    // 项目名称 / 底板 / 半径
    // ==================================================================
    commitProjectName(silent) {
      const input = $('#projectName');
      let v = String(input.value || '').trim().slice(0, 40);
      if (!v) v = '未命名方案';
      if (v === this.state.name) { input.value = v; return; }
      if (!silent) this.pushUndo();
      this.state.name = v;
      input.value = v;
      this.updateSaveState();
      this.scheduleAutosave();
      this.updateWelcomeRecent();
      if (!silent) this.toast('方案名称已更新');
    }

    commitBoard() {
      const w = Math.max(200, Math.min(6000, Math.round(Number($('#boardW').value) || this.state.board.width)));
      const h = Math.max(200, Math.min(4000, Math.round(Number($('#boardH').value) || this.state.board.height)));
      if (w === this.state.board.width && h === this.state.board.height) { $('#boardW').value = w; $('#boardH').value = h; return; }
      this.pushUndo();
      this.state.board = { width: w, height: h };
      $('#boardW').value = w; $('#boardH').value = h;
      this.updatePresetActive();
      this.state.view = this.renderer.fitView(this.state.board);
      this.markChanged();
      this.updateStatus();
    }

    setBoard(w, h) {
      w = Math.max(200, Math.min(6000, Math.round(w)));
      h = Math.max(200, Math.min(4000, Math.round(h)));
      if (w === this.state.board.width && h === this.state.board.height) return;
      this.pushUndo();
      this.state.board = { width: w, height: h };
      this.state.view = this.renderer.fitView(this.state.board);
      this.updateAll();
      this.scheduleAutosave();
    }

    commitMinRadius() {
      const v = Math.max(100, Math.min(1200, Math.round(Number($('#minRadiusInput').value) || 250)));
      if (v === this.state.minRadiusLimit) { $('#minRadiusInput').value = v; return; }
      this.pushUndo();
      this.state.minRadiusLimit = v;
      this.refreshDerived();
      this.updatePlan();
      this.updateStatus();
      this.updateSaveState();
      this.scheduleAutosave();
      this.renderNow();
    }

    setAllowCrossBrand(v) {
      v = !!v;
      if (this.state.allowCrossBrand === v) return;
      this.pushUndo();
      this.state.allowCrossBrand = v;
      if (this.ui.placement) this.updatePlacementPreview({ force: true });
      this.updateSaveState();
      this.scheduleAutosave();
      this.renderNow();
      this.toast(v ? '已允许不同品牌按几何吸附' : '仅吸附同品牌与兼容品牌', 'ok', v ? '接缝会在检查中提示，请确认实物接口' : '长鸣 ↔ TOMIX 仍可自动吸附');
    }

    // ==================================================================
    // 键盘
    // ==================================================================
    isTyping(e) {
      const t = e.target;
      if (!t) return false;
      const tag = t.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
    }

    onKeyDown(e) {
      const key = e.key;
      // 确认框优先
      if (!$('#confirmModal').hidden) {
        if (key === 'Escape') { e.preventDefault(); this.resolveConfirm(false); }
        else if (key === 'Enter') { e.preventDefault(); this.resolveConfirm(true); }
        return;
      }
      if (!$('#helpModal').hidden || !$('#dataModal').hidden) {
        if (key === 'Escape') { e.preventDefault(); this.closeModal($('#helpModal').hidden ? 'dataModal' : 'helpModal'); }
        return;
      }
      if (!$('#welcomeLayer').hidden) {
        if (key === 'Escape') { e.preventDefault(); this.closeWelcome(); }
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      const typing = this.isTyping(e);
      if (mod) {
        if (e.code === 'KeyS') { e.preventDefault(); if (e.shiftKey) this.saveProject({ as: true }); else this.saveProject(); return; }
        if (e.code === 'KeyO') { e.preventDefault(); this.openProject(); return; }
        if (e.code === 'KeyN') { e.preventDefault(); this.newBlank(); return; }
        if (!typing) {
          if (e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
          if (e.code === 'KeyY') { e.preventDefault(); this.redo(); return; }
          if (e.code === 'KeyD') { e.preventDefault(); this.duplicateSelection(); return; }
        }
        return;
      }
      if (typing) {
        if (key === 'Escape') e.target.blur();
        return;
      }
      if (key === 'Escape') {
        if (this.openMenuId) { this.closeMenus(); return; }
        if (this.ui.drag) { this.cancelDrag(); return; }
        if (this.ui.placement) { this.cancelPlacement(); return; }
        if (this.flexSelectedInfo() && (this.ui.flexTab || 'arc') !== 'arc') {
          this.ui.flexTab = 'arc';
          this.ui.flexSelectedNode = null;
          this.ui.flexHoverNode = null;
          this.ui.flexCutHover = null;
          this.updateSelectionUI();
          this.updateCursor();
          this.requestRender();
          return;
        }
        if (this.state.selection.size) { this.clearSelection(); return; }
        return;
      }
      if (key === ' ') {
        if (!this.ui.drag) {
          e.preventDefault();
          this.ui.spaceHeld = true;
          this.updateCursor();
        }
        return;
      }
      if (key === '?' || (key === '/' && e.shiftKey)) { e.preventDefault(); this.openModal('helpModal'); return; }
      switch (e.code) {
        case 'KeyV': this.setTool('select'); break;
        case 'KeyH': this.setTool('pan'); break;
        case 'KeyG': this.toggleGrid(); break;
        case 'KeyL': this.toggleLabels(); break;
        case 'KeyF': this.fitBoard(); break;
        case 'KeyR': this.handleRotateKey(e.shiftKey ? -1 : 1); break;
        case 'Delete':
        case 'Backspace': e.preventDefault(); this.deleteSelection(); break;
        case 'Equal':
        case 'NumpadAdd': if (!e.ctrlKey) { e.preventDefault(); this.zoomAt(1.2); } break;
        case 'Minus':
        case 'NumpadSubtract': if (!e.ctrlKey) { e.preventDefault(); this.zoomAt(1 / 1.2); } break;
        case 'Digit0':
        case 'Numpad0': e.preventDefault(); this.zoomTo(1); break;
        default: break;
      }
    }

    handleRotateKey(dir) {
      if (this.ui.placement) {
        const pl = this.ui.placement;
        if (pl.preview && pl.preview.snapped && pl.preview.candidates.length > 1) {
          pl.cycle = (pl.cycle + dir + pl.preview.candidates.length) % pl.preview.candidates.length;
          this.updatePlacementPreview({ force: true });
        } else {
          pl.rotation = G.norm360(pl.rotation + dir * 15);
          if (pl.preview && !pl.preview.snapped) this.updatePlacementPreview({ force: true });
        }
        this.requestRender();
        return;
      }
      if (this.state.selection.size) this.rotateSelection(dir * 15);
    }

    cancelDrag() {
      const drag = this.ui.drag;
      if (!drag) return;
      this.ui.drag = null;
      if (drag.type === 'pieces') {
        this.state.instances = drag.baseAll;
        this.refreshDerived();
        this.updateStatus();
        this.requestRender();
      } else if (drag.type === 'flex-node') {
        this.ui.flexSelectedNode = null;
        this.ui.flexHoverNode = null;
        this.restoreSnapshot(drag.before);
      } else {
        this.requestRender();
      }
      this.updateCursor();
      this.updateStatusHintDefault();
    }

    // ==================================================================
    // 菜单 / 文件 / 导出
    // ==================================================================
    toggleMenu(id, btn) {
      const menu = document.getElementById(id);
      const opening = menu.hidden;
      this.closeMenus();
      if (opening) {
        menu.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        this.openMenuId = id;
      }
    }

    closeMenus() {
      if (this.openMenuId) {
        const m = document.getElementById(this.openMenuId);
        if (m) m.hidden = true;
      }
      $('#fileMenu').hidden = true;
      $('#exportMenu').hidden = true;
      $('#btnFileMenu').setAttribute('aria-expanded', 'false');
      $('#btnExportMenu').setAttribute('aria-expanded', 'false');
      this.openMenuId = null;
    }

    async handleFileAction(action) {
      if (action === 'new') this.newBlank();
      else if (action === 'open') this.openProject();
      else if (action === 'save') this.saveProject();
      else if (action === 'saveAs') this.saveProject({ as: true });
      else if (action === 'samples') this.openWelcome();
      else if (action === 'help') this.openModal('helpModal');
    }

    async handleExportAction(action) {
      if (action === 'exportPng') this.exportPng();
      else if (action === 'exportPdf') this.exportPdf();
      else if (action === 'exportCsv') this.exportCsv();
      else if (action === 'exportJson') this.saveProject({ as: true });
    }

    serializeProject() {
      return {
        format: FORMAT, version: APP_VERSION, app: 'N轨绘',
        author: 'Yih亦华', copyright: '版权所有：Yih亦华',
        name: this.state.name, note: this.state.note || '',
        board: { width: this.state.board.width, height: this.state.board.height },
        settings: {
          showGrid: !!this.state.showGrid,
          showLabels: !!this.state.showLabels,
          minRadiusLimit: this.state.minRadiusLimit,
          allowCrossBrand: !!this.state.allowCrossBrand,
        },
        pieces: this.state.instances.map((i) => Object.assign(
          { id: i.id, pieceId: i.pieceId, x: Math.round(i.x * 1000) / 1000, y: Math.round(i.y * 1000) / 1000, rot: Math.round(G.norm360(i.rot) * 1000) / 1000 },
          i.flex ? {
            flex: i.flex.shape === 'free'
              ? {
                  baseId: i.flex.baseId,
                  shape: 'free',
                  points: i.flex.points.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]),
                  nodes: i.flex.nodes.slice(),
                }
              : { baseId: i.flex.baseId, shape: 'arc', arc: { length: i.flex.arc.length, angle: i.flex.arc.angle } },
          } : {},
        )),
        exportedAt: new Date().toISOString(),
        catalog: { version: (this.catalog.meta && this.catalog.meta.version) || '', brands: (this.catalog.brands || []).map((b) => b.id) },
      };
    }

    validateProject(raw, { fromAutosave = false } = {}) {
      if (!raw || typeof raw !== 'object') throw new Error('文件内容不是有效的方案 JSON');
      if (raw.format && raw.format !== FORMAT) throw new Error('不是 N轨绘 的方案文件');
      if (!Array.isArray(raw.pieces)) throw new Error('缺少轨道列表 (pieces)');
      const boardW = Math.max(200, Math.min(6000, Math.round(Number(raw.board && raw.board.width) || 1400)));
      const boardH = Math.max(200, Math.min(4000, Math.round(Number(raw.board && raw.board.height) || 800)));
      const ids = new Set();
      const pieces = [];
      let unknown = 0;
      for (const p of raw.pieces) {
        if (!p || typeof p !== 'object') continue;
        const rawFlex = p.flex && typeof p.flex === 'object' ? p.flex : null;
        let pieceId = p.pieceId;
        let flex = null;
        let piece = this.catalog.byId.get(pieceId);
        let flexSource = null;
        if (rawFlex && rawFlex.baseId) flexSource = rawFlex;
        else if (piece && piece.category === 'flex') {
          flexSource = piece.flexData || { shape: 'arc', arc: { length: (piece.spec && piece.spec.length) || piece.length, angle: 0 } };
        }
        if (flexSource) {
          const baseId = flexSource.baseId || (piece && (piece.baseId || piece.id)) || p.pieceId;
          const res = this.ensureFlexVariant(baseId, flexSource);
          if (res && res.variant) {
            pieceId = res.variant.id;
            piece = res.variant;
            flex = res.flex;
          } else {
            piece = null;
            flex = null;
          }
        }
        if (!piece) { unknown++; continue; }
        let id = (typeof p.id === 'string' && p.id && !ids.has(p.id)) ? p.id : 'p' + (pieces.length + 1) + '_' + Math.random().toString(36).slice(2, 6);
        ids.add(id);
        pieces.push(Object.assign(
          { id, pieceId, x: Number(p.x) || 0, y: Number(p.y) || 0, rot: G.norm360(Number(p.rot) || 0) },
          flex ? { flex } : {},
        ));
      }
      if (raw.pieces.length && !pieces.length) throw new Error('方案中的轨道型号在当前轨道库中不存在');
      const s = raw.settings || {};
      return {
        data: {
          name: String(raw.name || '未命名方案').slice(0, 40) || '未命名方案',
          note: String(raw.note || '').slice(0, 240),
          board: { width: boardW, height: boardH },
          instances: pieces,
          showGrid: s.showGrid !== false,
          showLabels: !!s.showLabels,
          minRadiusLimit: Math.max(100, Math.min(1200, Math.round(Number(s.minRadiusLimit) || 250))),
          allowCrossBrand: !!s.allowCrossBrand,
          _unknown: unknown,
        },
        unknown,
      };
    }

    applyProjectData(data, { keepView = false } = {}) {
      this.state.name = data.name || '未命名方案';
      this.state.note = data.note || '';
      this.state.board = { width: data.board.width, height: data.board.height };
      this.state.instances = deepClone(data.instances || []);
      this.normalizeFlexInstances();
      this.state.selection = new Set();
      this.state.showGrid = data.showGrid !== false;
      this.state.showLabels = !!data.showLabels;
      this.state.minRadiusLimit = data.minRadiusLimit == null ? 250 : data.minRadiusLimit;
      this.state.allowCrossBrand = !!data.allowCrossBrand;
      this.ui.placement = null;
      this.ui.drag = null;
      this.ui.hoverId = null;
      if (!keepView) this.state.view = this.renderer.fitView(this.state.board);
      // 确保 id 唯一
      const seen = new Set(); let n = 1;
      for (const i of this.state.instances) {
        if (seen.has(i.id)) i.id = 'p' + (n++) + '_' + Math.random().toString(36).slice(2, 5);
        seen.add(i.id);
      }
      this.refreshDerived();
    }

    async newBlank(force) {
      if (!force && this.state.instances.length) {
        const ok = await this.confirm({ title: '新建空白方案？', text: '当前画布上的轨道与设置将被清空。可以先把当前方案保存为文件。', okText: '新建空白方案', cancelText: '取消' });
        if (!ok) return;
      }
      this.applyProjectData(this.blankData());
      this.state.view = this.renderer.fitView(this.state.board);
      this.history.undo = []; this.history.redo = [];
      this.file.path = null; this.file.name = null;
      this.rev++; this.savedRev = this.rev;
      this.closeWelcome(false);
      this.updateAll();
      this.updatePlacementUI();
      this.updateEmptyState();
      this.scheduleAutosave();
      this.toast('已新建空白方案');
    }

    async saveProject({ as = false } = {}) {
      try {
        this.commitProjectName(true);
        this.cancelPlacement();
        const payload = this.serializeProject();
        const json = JSON.stringify(payload, null, 2);
        const suggested = safeName(this.state.name) + '.nglayout.json';
        if (window.NGDesktop && window.NGDesktop.saveLayout) {
          const res = await window.NGDesktop.saveLayout({ json, suggestedName: suggested, filePath: as ? null : this.file.path });
          if (res && res.path) {
            this.file.path = res.path; this.file.name = basename(res.path);
            this.savedRev = this.rev; this.updateSaveState();
            this.toast('方案已保存', 'ok', this.file.name);
          }
        } else {
          downloadText(json, suggested, 'application/json;charset=utf-8');
          this.file.name = suggested;
          this.savedRev = this.rev; this.updateSaveState();
          this.toast('方案文件已下载', 'ok', suggested);
        }
      } catch (err) {
        console.error(err);
        this.toast('保存失败：' + (err && err.message ? err.message : err), 'error');
      }
    }

    async openProject(opts = {}) {
      if (this.state.instances.length) {
        const ok = await this.confirm({ title: '打开其他方案？', text: '当前画布上的轨道会被打开的方案替换。如有需要，请先保存当前方案。', okText: '选择文件', cancelText: '取消' });
        if (!ok) return;
      }
      this.ui._openingFromWelcome = !!opts.fromWelcome;
      try {
        if (window.NGDesktop && window.NGDesktop.openLayout) {
          const res = await window.NGDesktop.openLayout();
          this.ui._openingFromWelcome = false;
          if (!res || !res.content) return;
          await this.loadProjectFromText(res.content, basename(res.path), { path: res.path, fromWelcome: opts.fromWelcome });
        } else {
          $('#fileInput').click();
        }
      } catch (err) {
        this.ui._openingFromWelcome = false;
        this.toast('打开失败：' + (err && err.message ? err.message : err), 'error');
      }
    }

    async loadProjectFromText(text, filename, opts = {}) {
      try {
        let raw;
        try { raw = JSON.parse(text); } catch (_) { throw new Error('文件不是有效的 JSON'); }
        const v = this.validateProject(raw);
        this.applyProjectData(v.data);
        this.state.view = this.renderer.fitView(this.state.board);
        this.history.undo = []; this.history.redo = [];
        this.file.path = opts.path || null;
        this.file.name = filename || null;
        this.rev++; this.savedRev = this.rev;
        this.ui.welcomeOpen = false;
        this.closeWelcome(false);
        this.updateAll();
        this.saveAutosaveNow();
        if (opts.fromWelcome && !$('#welcomeLayer').hidden) this.closeWelcome(false);
        this.toast(opts.path ? '已打开方案' : '已载入方案文件', 'ok', filename || (v.data._unknown ? `忽略 ${v.data._unknown} 件未知轨道` : ''));
        if (v.data._unknown) this.toast(`已忽略 ${v.data._unknown} 件当前轨道库中不存在的轨道`, 'warn');
      } catch (err) {
        this.toast('无法打开方案：' + (err && err.message ? err.message : err), 'error');
      }
    }

    // ---------- 导出 ----------
    buildExportState() {
      this.commitProjectName(true);
      return {
        name: this.state.name, board: this.state.board, instances: deepClone(this.state.instances),
        showGrid: this.state.showGrid, showLabels: this.state.showLabels,
        minRadiusLimit: this.state.minRadiusLimit,
      };
    }

    async exportPng() {
      try {
        this.closeMenus();
        const st = this.buildExportState();
        const canvas = this.renderer.renderSheet(st);
        const dataUrl = canvas.toDataURL('image/png');
        const filename = safeName(this.state.name) + '-方案图.png';
        if (window.NGDesktop && window.NGDesktop.saveData) {
          const res = await window.NGDesktop.saveData({ dataUrl, suggestedName: filename, kind: 'png' });
          if (res && res.path) this.toast('方案图纸已导出', 'ok', basename(res.path));
        } else {
          downloadBlob(dataUrlToBlob(dataUrl), filename);
          this.toast('方案图纸已导出', 'ok', filename);
        }
      } catch (err) { console.error(err); this.toast('导出 PNG 失败：' + (err && err.message ? err.message : err), 'error'); }
    }

    exportCsv() {
      try {
        this.closeMenus();
        this.refreshDerived();
        const bom = this.derived.bom;
        if (!bom.totalPieces) { this.toast('还没有轨道，物料清单为空', 'warn'); return; }
        const csv = G.bomToCSV(bom, this.catalog, this.state.name);
        const filename = safeName(this.state.name) + '-物料清单.csv';
        this.saveTextFile(csv, filename, 'text/csv;charset=utf-8', 'csv');
      } catch (err) { this.toast('导出 CSV 失败：' + (err && err.message ? err.message : err), 'error'); }
    }

    async saveTextFile(text, filename, mime, kind) {
      if (window.NGDesktop && window.NGDesktop.saveText) {
        const res = await window.NGDesktop.saveText({ content: text, suggestedName: filename, kind: kind || 'text' });
        if (res && res.path) this.toast('已导出', 'ok', basename(res.path));
      } else if (window.NGDesktop && window.NGDesktop.saveData) {
        const dataUrl = 'data:' + mime + ';base64,' + btoa(unescape(encodeURIComponent(text)));
        const res = await window.NGDesktop.saveData({ dataUrl, suggestedName: filename, kind: kind || 'text' });
        if (res && res.path) this.toast('已导出', 'ok', basename(res.path));
      } else {
        downloadText(text, filename, mime);
        this.toast('已导出', 'ok', filename);
      }
    }

    buildPrintHtml(st, sheetDataUrl) {
      const bom = this.derived.bom;
      const a = this.derived.analysis;
      const brandMap = new Map((this.catalog.brands || []).map((b) => [b.id, b]));
      const rows = [];
      let bundlePiece = null;
      for (const inst of this.state.instances) {
        const p = this.pieceOf(inst);
        if (p && p.bundle) { bundlePiece = p; break; }
      }
      for (const g of bom.groups) {
        const brand = brandMap.get(g.brand) || this.brandOf(g.brand);
        for (const r of g.rows) {
          rows.push(`<tr><td>${escapeHtml(brand.name)}${r.piece.lineBadge ? '<br><span style="color:#8b8c82;font-size:8px">' + escapeHtml(r.piece.lineBadge) + '</span>' : ''}</td><td>${escapeHtml(r.piece.code)}</td><td>${escapeHtml(r.piece.name)}</td><td>${escapeHtml(G.bomRowSpec(r))}</td><td class="num">${r.qty}</td><td class="num">${r.unitPrice == null ? '—' : '¥' + r.unitPrice.toFixed(2)}</td><td class="num">${r.subtotal == null ? '—' : '¥' + r.subtotal.toFixed(2)}</td></tr>`);
        }
      }
      const dateStr = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
      return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(this.state.name)} · N轨绘方案图纸</title><style>
        @page { size: A4 landscape; margin: 10mm; }
        * { box-sizing: border-box; }
        body { margin: 0; color: #21352d; font-family: "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .top { display: flex; align-items: flex-end; justify-content: space-between; border-bottom: 2px solid #21352d; padding-bottom: 6px; margin-bottom: 10px; }
        .top .brand { font-size: 20px; font-weight: 700; letter-spacing: .1em; }
        .top .brand small { display: block; font-size: 7px; letter-spacing: .24em; font-weight: 600; color: #7f8077; margin-top: 2px; }
        .top h1 { margin: 0; font-size: 22px; }
        .top .meta { font-size: 10px; color: #7f8077; margin-top: 3px; text-align: right; }
        .sheet { width: auto; max-width: 100%; max-height: 150mm; display: block; margin: 0 auto; border-radius: 4px; }
        .bom-page { page-break-before: always; }
        h2 { font-size: 13px; margin: 0 0 6px; letter-spacing: .04em; }
        table { width: 100%; border-collapse: collapse; font-size: 9.5px; }
        th { text-align: left; background: #f1ebdd; font-weight: 600; padding: 5px 7px; border-bottom: 1px solid #d3c8b1; }
        td { padding: 4px 7px; border-bottom: 1px solid #ece5d6; vertical-align: top; }
        td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
        .summary { display: flex; justify-content: flex-end; gap: 24px; margin-top: 8px; font-size: 10.5px; }
        .summary b { font-size: 15px; }
        .note { margin-top: 12px; font-size: 9px; color: #7f8077; line-height: 1.7; border-top: 1px dashed #d3c8b1; padding-top: 8px; }
        .page-break { page-break-before: always; }
      </style></head><body>
        <div class="top">
          <div><div class="brand">N轨绘<small>N - G A U G E &nbsp; L A Y O U T &nbsp; S T U D I O</small></div></div>
          <div><h1>${escapeHtml(this.state.name)}</h1><div class="meta">N 比例 1:160 · 轨距 9 mm · 底板 ${this.state.board.width} × ${this.state.board.height} mm<br>${escapeHtml(dateStr)}</div></div>
        </div>
        <img class="sheet" src="${sheetDataUrl}" alt="方案图纸">
        <div class="bom-page">
          <h2>物料清单 · 共 ${bom.totalPieces} 节 / ${bom.groups.length} 个品牌</h2>
          <table><thead><tr><th>品牌</th><th>型号</th><th>名称</th><th>规格</th><th class="num">数量</th><th class="num">参考单价</th><th class="num">小计</th></tr></thead><tbody>${rows.join('')}</tbody></table>
          <div class="summary"><span>轨道总长 <b>${(a.totalLength / 1000).toFixed(2)} m</b></span><span>闭合环线 <b>${a.loopCount}</b></span><span>参考预算 <b>¥${Math.round(bom.knownTotal).toLocaleString('zh-CN')}</b>${bom.unknownCount ? ' <span>（另有 ' + bom.unknownCount + ' 件待补价）</span>' : ''}</span></div>
          ${bundlePiece ? `<div class="note" style="border-top:none;padding-top:2px;margin-top:4px"><b>${escapeHtml(bundlePiece.bundle)}</b> 参考套装价 ¥${bundlePiece.bundlePrice}（${escapeHtml(bundlePiece.bundleNote || '')}）；不折算单节价。</div>` : ''}
          <div class="note">参考价按单节/整根折算，来自公开渠道调研，不含运费，实际以商家售价为准；可弯曲轨按整根计价（所需整根数按展开总长 ÷ 原长向上取整）。轨道规格与几何来自公开资料，部分小众品牌为近似值，施工前请以实物复核。本图由 N轨绘生成，非官方工具，与各轨道厂商无关联。© 2026 Yih亦华 · 版权所有：Yih亦华。</div>
        </div>
      </body></html>`;
    }

    async exportPdf() {
      try {
        this.closeMenus();
        this.refreshDerived();
        if (!this.state.instances.length) { this.toast('还没有轨道，无法生成图纸', 'warn'); return; }
        const st = this.buildExportState();
        const canvas = this.renderer.renderSheet(st);
        const dataUrl = canvas.toDataURL('image/png');
        const html = this.buildPrintHtml(st, dataUrl);
        const filename = safeName(this.state.name) + '-方案图纸.pdf';
        if (window.NGDesktop && window.NGDesktop.exportPdf) {
          const res = await window.NGDesktop.exportPdf({ html, suggestedName: filename });
          if (res && res.path) this.toast('PDF 图纸已导出', 'ok', basename(res.path));
        } else {
          const w = window.open('', '_blank', 'width=1100,height=800');
          if (!w) { this.toast('浏览器拦截了打印窗口，请允许弹窗后重试', 'warn'); return; }
          w.document.open(); w.document.write(html); w.document.close();
          w.addEventListener('load', () => { setTimeout(() => { try { w.focus(); w.print(); } catch (_) {} }, 350); });
          setTimeout(() => { try { w.focus(); w.print(); } catch (_) {} }, 800);
          this.toast('已打开打印视图', 'ok', '在打印对话框中选择“另存为 PDF”');
        }
      } catch (err) { console.error(err); this.toast('导出 PDF 失败：' + (err && err.message ? err.message : err), 'error'); }
    }

    // ==================================================================
    // 开始页 / 示例
    // ==================================================================
    renderWelcomeTemplates() {
      const host = $('#templateGrid');
      if (!host) return;
      if (!this.samples.length) { host.innerHTML = '<div class="piece-empty">示例方案暂不可用。</div>'; return; }
      host.innerHTML = this.samples.map((s) => {
        const brand = this.brandOf(s.brand);
        const instances = this.sampleInstances(s);
        const a = G.analyzeLayout(instances, this.catalog, { board: s.board, minRadiusLimit: 250 });
        const bom = G.buildBOM(instances, this.catalog);
        const bundlePiece = instances.map((i) => this.pieceOf(i)).find((p) => p && p.bundle);
        let costText = `≈ ${fmtMoney(bom.knownTotal)}`;
        if (bundlePiece) costText = `套装 ${fmtMoney(bundlePiece.bundlePrice)}`;
        else if (bom.unknownCount) costText = '预算待补';
        const costTitle = bundlePiece ? `${bundlePiece.bundle} 参考价 ¥${bundlePiece.bundlePrice}（${bundlePiece.bundleNote || ''}），不折算单节价` : '按单节参考价估算，不含运费';
        return `<button class="tpl-card" data-sample-id="${escapeHtml(s.id)}" aria-label="载入示例：${escapeHtml(s.name)}">
          <span class="tpl-preview"><canvas data-thumb="${escapeHtml(s.id)}"></canvas><span class="tpl-brand" style="--bc:${this.brandColor(s.brand)}"><i></i>${escapeHtml(brand.name)}</span><span class="tpl-go">载入方案 <svg><use href="#i-chevron"/></svg></span></span>
          <span class="tpl-body"><h3>${escapeHtml(s.name)}</h3><p>${escapeHtml(s.description || '')}</p><span class="tpl-meta"><span>${s.board.width}×${s.board.height}</span><span>${a.pieceCount} 件</span><span>闭环 ${a.loopCount}</span><span class="tpl-cost" title="${escapeHtml(costTitle)}">${escapeHtml(costText)}</span></span></span>
        </button>`;
      }).join('');
      // 渲染缩略图
      this.samples.forEach((s) => {
        const cv = host.querySelector(`canvas[data-thumb="${s.id}"]`);
        if (cv) {
          try { this.renderer.renderThumb(cv, s, this.catalog); } catch (err) { console.warn('thumb failed', err); }
        }
      });
      this.ui.welcomeRendered = true;
    }

    sampleInstances(s) {
      return (s.pieces || []).map((p, i) => ({ id: p.id || ('sample_' + i), pieceId: p.pieceId, x: p.x, y: p.y, rot: p.rot || 0 }));
    }

    sampleStats(s) {
      const instances = this.sampleInstances(s);
      const a = G.analyzeLayout(instances, this.catalog, { board: s.board, minRadiusLimit: 250 });
      const bom = G.buildBOM(instances, this.catalog);
      return { instances, a, bom };
    }

    openWelcome() {
      this.closeMenus();
      this.cancelPlacement();
      this.cancelDrag();
      this.closeModal('helpModal'); this.closeModal('dataModal');
      this.ui.welcomeOpen = true;
      this.updateWelcomeRecent();
      $('#welcomeLayer').hidden = false;
      this.updateEmptyState();
      this.updateStatusHintDefault();
      setTimeout(() => { try { $('#welcomeNew').focus({ preventScroll: true }); } catch (_) {} }, 50);
    }

    closeWelcome(focusCanvas = true) {
      $('#welcomeLayer').hidden = true;
      this.ui.welcomeOpen = false;
      this.updateEmptyState();
      if (focusCanvas) { try { $('#canvas').focus({ preventScroll: true }); } catch (_) {} }
      this.requestRender();
    }

    async welcomeActionNew() {
      if (this.state.instances.length) {
        const ok = await this.confirm({ title: '从空白底板开始？', text: '当前画布上的轨道会被清空。如需保留，请先取消并保存当前方案。', okText: '新建空白', cancelText: '取消' });
        if (!ok) return;
      }
      this.closeWelcome(false);
      this.newBlank(true);
    }

    async welcomeActionOpen() {
      await this.openProject({ fromWelcome: true });
    }

    async loadSampleById(id) {
      const sample = this.samples.find((s) => s.id === id);
      if (!sample) return;
      if (this.state.instances.length) {
        const ok = await this.confirm({ title: `载入示例「${sample.name}」？`, text: '当前画布上的轨道会被示例方案替换。如需保留，请先取消并保存当前方案。', okText: '载入示例', cancelText: '取消' });
        if (!ok) return;
      }
      this.applyProjectData({
        name: sample.name, note: sample.description || '',
        board: { width: sample.board.width, height: sample.board.height },
        instances: this.sampleInstances(sample),
        showGrid: true, showLabels: false, minRadiusLimit: 250,
      });
      this.state.view = this.renderer.fitView(this.state.board);
      this.history.undo = []; this.history.redo = [];
      this.file.path = null; this.file.name = null;
      this.rev++; this.savedRev = this.rev;
      // 跟随示例切换轨道库品牌，保持“所见即所得”
      this.ui.brand = sample.brand || this.ui.brand;
      this.ui.category = 'all';
      this.ui.search = '';
      const searchEl = $('#searchInput');
      if (searchEl) searchEl.value = '';
      this.renderBrandTabs();
      this.renderChips();
      this.renderPieceList();
      this.renderLibFoot();
      this.closeWelcome(false);
      this.updateAll();
      this.saveAutosaveNow();
      this.toast(`已载入示例方案：${sample.name}`, 'ok', `${this.state.instances.length} 节轨道 · ${sample.board.width}×${sample.board.height}mm`);
    }

    // ==================================================================
    // 数据说明
    // ==================================================================
    renderDataModal() {
      const host = $('#dataBody');
      if (!host) return;
      const meta = this.catalog.meta || {};
      const brands = this.catalog.brands || [];
      const confidenceLabel = { high: '规格较可靠', medium: '部分为兼容/整理值', low: '含近似/待核实值' };
      const intro = meta.intro || '本软件不是轨道厂商官方工具。轨道几何、型号与价格由公开资料整理，用于沙盘规划与预算估算；实际施工前请以实物、官方图纸和商家信息为准。';
      const brandHtml = brands.map((b) => {
        const conf = b.confidence || 'medium';
        const sources = (b.sources || []).map((s) => `<a class="ext-link" href="${escapeHtml(s.url)}" target="_blank" rel="noopener">${escapeHtml(s.title || s.url)}</a>`).join('');
        return `<div class="data-brand" style="--bc:${this.brandColor(b.id)}">
          <div class="data-brand-head"><i class="brand-dot"></i><strong>${escapeHtml(b.name)}</strong><span class="badge">${escapeHtml(b.series || '')}</span><span class="badge ${conf}">${confidenceLabel[conf] || conf}</span></div>
          <p>${escapeHtml(b.dataNote || b.description || '')}</p>
          ${sources ? `<div class="data-source-links">${sources}</div>` : ''}
        </div>`;
      }).join('');
      const notes = (meta.notes || []).map((n) => `<li>${escapeHtml(n)}</li>`).join('');
      const attribution = meta.attribution || '';
      const updated = meta.dataUpdated || meta.generatedAt || '';
      host.innerHTML = `
        <div class="data-intro"><strong>一句话：</strong>${escapeHtml(intro)}${updated ? `<br><span style="color:var(--muted);font-size:9.5px">本次数据整理：${escapeHtml(updated)}</span>` : ''}</div>
        <div class="data-brand-list">${brandHtml}</div>
        ${notes ? `<div class="data-section-title">使用与精度说明</div><ul class="data-notes">${notes}</ul>` : ''}
        ${attribution ? `<div class="data-license">${escapeHtml(attribution)}</div>` : ''}
        <div class="data-copyright">© 2026 Yih亦华 · 版权所有：Yih亦华</div>`;
      // 将普通 http 链接也走外链
      $$('#dataBody a[href^="http"]').forEach((a) => a.classList.add('ext-link'));
    }

    // ==================================================================
    // 渲染
    // ==================================================================
    buildRenderState() {
      const st = this.state;
      const conn = G.findConnections(st.instances, this.catalog.byId);
      const pl = this.ui.placement;
      let placement = null;
      if (pl && pl.preview) placement = { piece: pl.piece, preview: pl.preview };
      else if (pl) placement = { piece: pl.piece, preview: null };
      const drag = this.ui.drag;
      let mode = this.ui.tool;
      if (pl) mode = 'place';
      else if (drag && drag.type === 'pan') mode = 'pan';
      return {
        instances: st.instances, catalog: this.catalog, view: st.view, board: st.board,
        selection: st.selection, hoverId: this.ui.hoverId, mode,
        placement, openPorts: conn.openPorts, joints: conn.joints,
        drag: drag ? { marquee: drag.marquee || null, snapTarget: drag.snapTarget || null } : null,
        flexEdit: this.flexOverlayState(),
        showGrid: st.showGrid, showLabels: st.showLabels,
      };
    }

    requestRender() {
      if (this._renderQueued) return;
      this._renderQueued = true;
      requestAnimationFrame(() => {
        this._renderQueued = false;
        this.renderNow();
      });
    }

    renderNow() {
      try {
        this.renderer.render(this.buildRenderState());
      } catch (err) {
        console.error('render failed', err);
      }
    }
  }

  function boot() {
    window.addEventListener('DOMContentLoaded', () => {
      window.ngApp = new App();
    });
  }
  if (document.readyState === 'loading') boot();
  else window.addEventListener('DOMContentLoaded', boot);
  // 若脚本在 DOMContentLoaded 后加载：
  if (document.readyState !== 'loading' && !window.ngApp) {
    try { window.ngApp = new App(); } catch (err) { console.error(err); }
  }
})();
