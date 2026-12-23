/* app.js — 현장용 PDF 마킹 PWA v5 (100% client-side)
 * PDF.js 로 도면을 보고, 캔버스에 주석을 얹고, pdf-lib / DXF 로 저장.
 *
 * v5:
 *  - GPU-friendly pan/zoom: pre-rendered full-page base layer + overscan detail
 *    buffer + LRU cache + cancelable PDF.js render (debounced sharpen 120ms)
 *  - 7 bottom tabs: 넘버링 · 심볼 · 연결관 · 배수관 · 글자 · 펜 · 지우개
 *  - universal 1-finger pan / item drag in every mode, 2-finger pinch in every mode
 *  - 넘버링 auto increment, 글자 preset chips, 8 symbols incl. 대문 rotate
 *  - boundary-snapping polylines for 연결관 / 배수관
 *  - direct PDF / DXF download (no share sheet), DXF = AC1021 UTF-8 with blocks
 */
(function () {
  'use strict';

  var Symbols = window.PDFMarkSymbols;
  var pdfjsLib = window.pdfjsLib;
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';

  var FONT = '"Noto Sans KR","Noto Sans CJK KR","Malgun Gothic","Apple SD Gothic Neo",system-ui,sans-serif';
  var COLORS = [
    { id: 'black',  name: '검정', hex: '#111111' },
    { id: 'red',    name: '빨강', hex: '#e53935' },
    { id: 'blue',   name: '파랑', hex: '#1f5fd6' },
    { id: 'green',  name: '초록', hex: '#1a9b50' },
    { id: 'orange', name: '주황', hex: '#f07b00' },
    { id: 'yellow', name: '노랑', hex: '#d9a300' }
  ];

  // ── 고정 사양 (v5) ──────────────────────────────────────────────────────
  var SYMBOL_SIZE = 1.0;                  // 실척 (후영리 도면 기준 1.0pt = 실제 _BS_주방 0.87pt급)
  var NUMBER_STYLE = { size: 1.0, color: '#4f1b87', layer: '_HT_배수설비No', aci: 197, trueColor: 0x4f1b87 };
  var TEXT_STYLE   = { size: 0.8, color: '#7F7FFF', layer: '_HT_NEW-TEXT', aci: 171, trueColor: 0x7F7FFF };
  var LINE_STYLES = {
    'link':     { layer: '_HT_연결관',   aci: 10,  color: '#FF0000', dxfWidth: 0.01, snap: true,  mesh: 'polyline' },
    'drain':    { layer: '_HT_배수관',   aci: 30,  color: '#FF7F00', dxfWidth: 0.01, snap: true,  mesh: 'polyline' },
    'est-poly': { layer: '_HT_추정관거', aci: 5,   color: '#0000FF', dxfWidth: 0.01, snap: false, mesh: 'polyline' },
    'est-pen':  { layer: '_HT_추정관거', aci: 5,   color: '#0000FF', dxfWidth: 0.01, snap: false, mesh: 'pen' },
    'new-poly': { layer: '_HT_NEW-HOUSE', aci: 140, color: '#00BFFF', dxfWidth: 0, snap: false, mesh: 'polyline' },
    'new-pen':  { layer: '_HT_NEW-HOUSE', aci: 140, color: '#00BFFF', dxfWidth: 0, snap: false, mesh: 'pen' }
  };
  var PRESET_ROW1 = ['공가', '폐가', '창고', '부속', 'VH', '컨테이너'];
  var PRESET_ROW2 = ['추정관로', '자연방류', '자연배수', '자연수로'];
  var SNAP_TAP_PX = 30;                   // 연결관/배수관 심볼 스냅 탭 반경 (화면 px, 넉넉하게)

  // 성능 상수
  var OVERSCAN = 1.6;                     // 뷰포트 1.6배 오버스캔 버퍼
  var DETAIL_MAX_PIXELS = 6000000;        // 버퍼 1장 픽셀 상한 (RAM 안전)
  var DETAIL_CACHE_MAX = 3;               // 오버스캔 버퍼 LRU 개수
  var DETAIL_CACHE_PIXELS = 12000000;     // 캐시 총 픽셀 상한
  var BASE_MAX_SIDE = 2048;               // 전체 페이지 기본 레이어 최대 변 (px)
  var SHARPEN_DELAY = 120;                // 선명 렌더 debounce (ms)

  // ── DOM ────────────────────────────────────────────────────────────────
  var $ = function (s) { return document.querySelector(s); };
  var stage = $('#stage');
  var canvas = $('#canvas');
  var ctx2d = canvas.getContext('2d');
  var fileInput = $('#fileInput');
  var pageSelect = $('#pageSelect');
  var undoBtn = $('#undoBtn');
  var saveBtn = $('#saveBtn');
  var styleBtn = $('#styleBtn');
  var stylePopover = $('#stylePopover');
  var curColorDot = $('#curColorDot');
  var colorSwatches = $('#colorSwatches');
  var emptyState = $('#emptyState');
  var symbolTray = $('#symbolTray');
  var trayItems = $('#trayItems');
  var toolbar = $('#toolbar');
  var polyBar = $('#polyBar');
  var polyUndoBtn = $('#polyUndoBtn');
  var polyCancelBtn = $('#polyCancelBtn');
  var polyDoneBtn = $('#polyDoneBtn');
  var penMenu = $('#penMenu');
  var penOpts = Array.prototype.slice.call(penMenu.querySelectorAll('.pen-opt'));
  var rotateHint = $('#rotateHint');
  var toastEl = $('#toast');
  var busyEl = $('#busy');
  var busyText = $('#busyText');
  var textModal = $('#textModal');
  var textInput = $('#textInput');
  var textBg = $('#textBg');
  var textOk = $('#textOk');
  var textCancel = $('#textCancel');
  var textPresetRow1 = $('#textPresetRow1');
  var textPresetRow2 = $('#textPresetRow2');
  var numberModal = $('#numberModal');
  var numberTitle = $('#numberTitle');
  var numberInput = $('#numberInput');
  var numberOk = $('#numberOk');
  var numberCancel = $('#numberCancel');
  var numberBadge = $('#numberBadge');
  var saveModal = $('#saveModal');
  var savePdfBtn = $('#savePdfBtn');
  var saveDxfBtn = $('#saveDxfBtn');
  var saveCancel = $('#saveCancel');
  var infoModal = $('#infoModal');
  var infoTitle = $('#infoTitle');
  var infoBody = $('#infoBody');
  var infoOk = $('#infoOk');
  var infoCancel = $('#infoCancel');
  var sizeUI = {
    lw:   { range: $('#lwRange'),   val: $('#lwVal'),   chips: $('#lwChips') },
    font: { range: $('#fontRange'), val: $('#fontVal'), chips: $('#fontChips') }
  };

  var STYLE_RANGES = {
    lw:   { min: 0.08, max: 8 },
    font: { min: 0.5, max: 30 }
  };
  var QUICK_SIZE = {
    lw:   [0.15, 0.3, 0.8, 2],
    font: [0.8, 1.5, 3, 8]
  };

  // ── 상태 ───────────────────────────────────────────────────────────────
  var DPR_CAP = 3;
  function dpr() { return Math.min(window.devicePixelRatio || 1, DPR_CAP); }

  var pdfBytes = null;
  var pdfJsDoc = null;
  var pdfName = '';
  var pdfSize = 0;
  var numPages = 0;
  var pageNum = 1;
  var pageProxy = null;
  var pageW = 0, pageH = 0;

  var view = { scale: 1, tx: 0, ty: 0 };
  var fitted = false;

  // 성능 레이어
  var baseCache = {};        // pageNum -> {canvas, scale, pageW, pageH}
  var baseLayer = null;
  var baseTask = null;
  var baseTaskToken = 0;
  var detailCache = [];      // [{canvas, view, padX, padY, wCss, hCss, dpr, page, pageW, pageH, ready, lastUse, ms}]
  var detailTask = null;
  var detailToken = 0;
  var sharpenTimer = null;
  var usageClock = 0;
  var perf = { detailRenders: 0, detailMs: [], baseMs: 0, cancelled: 0 };

  var annotations = [];
  var history = [];
  var uidCounter = 0;
  var tool = 'numbering';
  var currentSymbol = 0;
  var penMode = 'est-poly';
  var style = { color: 0, lw: 0.3, font: 0.8 };
  var numbering = { next: null, lastPlaced: null };
  var numberResetMode = false;
  var draftPoly = null;      // {page, kind, pts:[[x,y]], hover:{x,y}|null, startSym:uid|null, endSym:uid|null}
  var activeDraw = null;     // 자유 펜 그리는 중
  var rotating = null;       // {uid}
  var pendingText = null;
  var busyCount = 0;

  // 포인터/제스처
  var pointers = new Map();
  var gesture = null;
  var single = null;
  var suppressSingle = false;

  // ── 유틸 ───────────────────────────────────────────────────────────────
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function clonePts(pts) { return pts.map(function (p) { return [p[0], p[1]]; }); }
  function uid() { return 'u' + (++uidCounter) + '_' + Math.floor(Math.random() * 1e6).toString(36); }
  function colorHex() { return COLORS[style.color].hex; }
  function lwSize() { return style.lw; }
  function lineStyle(kind) { return LINE_STYLES[kind] || null; }
  function symById(id) { return Symbols.get(id); }
  function findAnnByUid(u) { for (var i = 0; i < annotations.length; i++) if (annotations[i].uid === u) return annotations[i]; return null; }
  function findSymbolByUid(u) { var a = u ? findAnnByUid(u) : null; return (a && a.type === 'symbol') ? a : null; }

  function snapPt(key, v) {
    var r = STYLE_RANGES[key];
    v = clamp(Number(v) || r.min, r.min, r.max);
    if (v >= 10) return Math.round(v);
    if (v >= 1) return Math.round(v * 10) / 10;
    return Math.round(v * 100) / 100;
  }
  function fmtPt(v) {
    if (v >= 10) return String(Math.round(v));
    return (Math.round(v * 100) / 100).toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }

  var toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, 1700);
  }
  function setBusy(on, text) {
    busyCount += on ? 1 : -1;
    if (busyCount < 0) busyCount = 0;
    if (busyCount > 0) { if (text) busyText.textContent = text; busyEl.hidden = false; }
    else busyEl.hidden = true;
  }
  function vibrate(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }

  function roundRectPath(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  // ── 스타일 저장/복원 ───────────────────────────────────────────────────
  function loadStyle() {
    try {
      var s = JSON.parse(localStorage.getItem('pdfmark:style') || 'null');
      if (s && s.v === 2) {
        if (typeof s.color === 'number') style.color = clamp(s.color | 0, 0, COLORS.length - 1);
        if (typeof s.lw === 'number') style.lw = snapPt('lw', s.lw);
        if (typeof s.font === 'number') style.font = snapPt('font', s.font);
      }
    } catch (e) {}
  }
  function saveStyle() {
    try { localStorage.setItem('pdfmark:style', JSON.stringify({ v: 2, color: style.color, lw: style.lw, font: style.font })); } catch (e) {}
  }

  // ── 화면 크기 & 뷰 변환 ────────────────────────────────────────────────
  function cssSize() { return { w: canvas.clientWidth || stage.clientWidth, h: canvas.clientHeight || stage.clientHeight }; }
  function fitScale() {
    var s = cssSize();
    if (!pageW || !pageH) return 1;
    return Math.min(s.w / pageW, s.h / pageH);
  }
  function minScale() { return fitScale() * 0.9; }
  function maxScale() { return Math.max(fitScale() * 36, 120); }

  function fitView() {
    var s = cssSize();
    if (!pageW || !pageH || !s.w || !s.h) return;
    var sc = Math.min(s.w / pageW, s.h / pageH) * 0.98;
    view.scale = sc;
    view.tx = (s.w - pageW * sc) / 2;
    view.ty = (s.h - pageH * sc) / 2;
    fitted = true;
  }
  function clampView() {
    var s = cssSize();
    if (!pageW) return;
    var pw = pageW * view.scale, ph = pageH * view.scale;
    view.scale = clamp(view.scale, minScale(), maxScale());
    pw = pageW * view.scale; ph = pageH * view.scale;
    if (pw <= s.w) view.tx = (s.w - pw) / 2;
    else view.tx = clamp(view.tx, s.w - pw, 0);
    if (ph <= s.h) view.ty = (s.h - ph) / 2;
    else view.ty = clamp(view.ty, s.h - ph, 0);
  }
  function toPage(css) { return { x: (css.x - view.tx) / view.scale, y: (css.y - view.ty) / view.scale }; }
  function pageToCss(px, py) { return { x: view.tx + px * view.scale, y: view.ty + py * view.scale }; }
  function localXY(e) {
    var r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function zoomAt(cssPt, factor) {
    var ns = clamp(view.scale * factor, minScale(), maxScale());
    var k = ns / view.scale;
    view.tx = cssPt.x - (cssPt.x - view.tx) * k;
    view.ty = cssPt.y - (cssPt.y - view.ty) * k;
    view.scale = ns;
    clampView();
  }

  // ── 성능: 베이스 레이어 + 오버스캔 디테일 + LRU ─────────────────────────
  function detailScreenRect(buf) {
    var s = cssSize(), W = s.w, H = s.h, d = dpr();
    var ratio = view.scale / buf.view.scale;
    var kx = d * ratio * (buf.wCss / buf.canvas.width);
    var ky = d * ratio * (buf.hCss / buf.canvas.height);
    var x0 = d * (view.tx - (buf.view.tx + buf.padX) * ratio);
    var y0 = d * (view.ty - (buf.view.ty + buf.padY) * ratio);
    return { x0: x0, y0: y0, x1: x0 + kx * buf.canvas.width, y1: y0 + ky * buf.canvas.height, kx: kx, ky: ky };
  }
  function coversViewport(buf) {
    if (!buf || !buf.ready || buf.page !== pageNum || buf.pageW !== pageW) return false;
    if (Math.abs(view.scale - buf.view.scale) / buf.view.scale > 0.003) return false;
    var s = cssSize(), W = s.w, H = s.h, d = dpr();
    var r = detailScreenRect(buf);
    return r.x0 <= 0.5 && r.y0 <= 0.5 && r.x1 >= W * d - 0.5 && r.y1 >= H * d - 0.5;
  }
  function baseCoversViewport() {
    if (!baseLayer || !pageW) return false;
    var d = dpr();
    return baseLayer.canvas.width >= pageW * view.scale * d - 0.5;
  }
  function isViewportSharp() {
    if (!pageW || !baseLayer) return false;
    if (baseCoversViewport()) return true;
    for (var i = detailCache.length - 1; i >= 0; i--) if (coversViewport(detailCache[i])) return true;
    return false;
  }
  function touchBuffer(buf) {
    buf.lastUse = ++usageClock;
    var idx = detailCache.indexOf(buf);
    if (idx >= 0 && idx !== detailCache.length - 1) {
      detailCache.splice(idx, 1);
      detailCache.push(buf);
    }
  }
  function trimDetailCache() {
    function totalPx() {
      var t = 0;
      for (var i = 0; i < detailCache.length; i++) t += detailCache[i].canvas.width * detailCache[i].canvas.height;
      return t;
    }
    while (detailCache.length > DETAIL_CACHE_MAX || (detailCache.length > 1 && totalPx() > DETAIL_CACHE_PIXELS)) {
      detailCache.shift();
    }
  }
  function cancelDetailRender() {
    if (detailTask) {
      var t = detailTask;
      detailTask = null;
      try { t.cancel(); } catch (e) {}
      perf.cancelled++;
    }
    detailToken++;
  }
  function scheduleSharpen(delay) {
    cancelDetailRender(); // 진행 중이던 낡은 PDF.js 렌더는 즉시 취소
    clearTimeout(sharpenTimer);
    sharpenTimer = setTimeout(function () { sharpenTimer = null; runSharpen(); }, delay == null ? SHARPEN_DELAY : delay);
  }
  function sharpenNow() {
    clearTimeout(sharpenTimer);
    sharpenTimer = null;
    cancelDetailRender();
    runSharpen();
  }
  function onViewChanged() {
    cancelDetailRender();
    clearTimeout(sharpenTimer);
    sharpenTimer = setTimeout(function () { sharpenTimer = null; runSharpen(); }, SHARPEN_DELAY);
  }
  function runSharpen() {
    if (!pageProxy || !pageW || busyCount > 0) return;
    var s = cssSize();
    if (s.w < 2 || s.h < 2) return;
    if (baseCoversViewport()) return; // 베이스가 1:1 이상이면 이미 선명
    for (var i = detailCache.length - 1; i >= 0; i--) {
      var b = detailCache[i];
      if (coversViewport(b)) { touchBuffer(b); draw(); return; }
    }
    startDetailRender();
  }
  function startDetailRender() {
    if (!pageProxy || !pageW) return;
    var s = cssSize(), W = s.w, H = s.h, d = dpr();
    if (W < 2 || H < 2) return;
    cancelDetailRender();
    var token = ++detailToken;
    var padX = W * (OVERSCAN - 1) / 2, padY = H * (OVERSCAN - 1) / 2;
    var wCss = W + padX * 2, hCss = H + padY * 2;
    var dEff = d;
    if (wCss * hCss * dEff * dEff > DETAIL_MAX_PIXELS) dEff = Math.sqrt(DETAIL_MAX_PIXELS / (wCss * hCss));
    if (dEff < 0.5) dEff = 0.5;
    var cw = Math.max(2, Math.ceil(wCss * dEff)), ch = Math.max(2, Math.ceil(hCss * dEff));
    var off = document.createElement('canvas');
    off.width = cw; off.height = ch;
    var octx = off.getContext('2d', { alpha: false });
    octx.fillStyle = '#ffffff';
    octx.fillRect(0, 0, cw, ch);
    var v0 = { scale: view.scale, tx: view.tx, ty: view.ty };
    var t0 = performance.now();
    var task;
    try {
      var vp = pageProxy.getViewport({ scale: v0.scale * dEff });
      var trans = [1, 0, 0, 1, (v0.tx + padX) * dEff, (v0.ty + padY) * dEff];
      task = pageProxy.render({ canvasContext: octx, viewport: vp, transform: trans, background: '#ffffff' });
    } catch (e) {
      console.warn('detail render error', e);
      return;
    }
    perf.detailRenders++;
    detailTask = task;
    task.promise.then(function () {
      if (detailTask === task) detailTask = null;
      if (token !== detailToken) return;
      var buf = {
        canvas: off, view: v0, padX: padX, padY: padY, wCss: wCss, hCss: hCss,
        dpr: dEff, page: pageNum, pageW: pageW, pageH: pageH, ready: true,
        lastUse: ++usageClock, ms: Math.round(performance.now() - t0)
      };
      perf.detailMs.push(buf.ms);
      detailCache.push(buf);
      trimDetailCache();
      draw();
    }, function (err) {
      if (detailTask === task) detailTask = null;
      if (err && err.name === 'RenderingCancelledException') return;
      console.warn('detail render failed', err);
    });
  }
  function renderBase(n) {
    return new Promise(function (resolve) {
      var token = ++baseTaskToken;
      if (baseTask) { try { baseTask.cancel(); } catch (e) {} baseTask = null; }
      var p = pageProxy;
      var sc = Math.min(1, BASE_MAX_SIDE / Math.max(pageW, pageH));
      var cw = Math.max(2, Math.ceil(pageW * sc)), ch = Math.max(2, Math.ceil(pageH * sc));
      var cv = document.createElement('canvas');
      cv.width = cw; cv.height = ch;
      var c = cv.getContext('2d', { alpha: false });
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, cw, ch);
      var vp = p.getViewport({ scale: sc });
      var t0 = performance.now();
      var task;
      try {
        task = p.render({ canvasContext: c, viewport: vp, background: '#ffffff' });
      } catch (e) { resolve(false); return; }
      baseTask = task;
      task.promise.then(function () {
        if (baseTask === task) baseTask = null;
        if (token !== baseTaskToken) { resolve(false); return; }
        var base = { canvas: cv, scale: sc, pageW: pageW, pageH: pageH, pageNum: n };
        baseCache[n] = base;
        var keys = Object.keys(baseCache);
        if (keys.length > 4) delete baseCache[keys[0]];
        if (n === pageNum) baseLayer = base;
        perf.baseMs = Math.round(performance.now() - t0);
        draw();
        resolve(true);
      }, function (err) {
        if (baseTask === task) baseTask = null;
        if (err && err.name === 'RenderingCancelledException') { resolve(false); return; }
        console.warn('base render failed', err);
        resolve(false);
      });
    });
  }

  // ── 그리기 ─────────────────────────────────────────────────────────────
  function drawDetailBuf(buf) {
    var r = detailScreenRect(buf);
    var s = cssSize(), W = s.w, H = s.h, d = dpr();
    if (r.x1 < 0 || r.y1 < 0 || r.x0 > W * d || r.y0 > H * d) return;
    ctx2d.save();
    ctx2d.setTransform(r.kx, 0, 0, r.ky, r.x0, r.y0);
    ctx2d.imageSmoothingEnabled = true;
    ctx2d.imageSmoothingQuality = 'high';
    ctx2d.drawImage(buf.canvas, 0, 0);
    ctx2d.restore();
  }

  function draw() {
    var s = cssSize();
    var W = s.w, H = s.h, d = dpr();
    var pw = Math.round(W * d), ph = Math.round(H * d);
    if (pw < 2 || ph < 2) return;
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }

    var ctx = ctx2d;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#3d434c';
    ctx.fillRect(0, 0, pw, ph);

    if (pageW > 0) {
      var px = view.tx * d, py = view.ty * d, pwPx = pageW * view.scale * d, phPx = pageH * view.scale * d;
      ctx.save();
      ctx.beginPath();
      ctx.rect(px, py, pwPx, phPx);
      ctx.clip();

      if (baseLayer && baseLayer.pageW === pageW) {
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.setTransform(pwPx / baseLayer.canvas.width, 0, 0, phPx / baseLayer.canvas.height, px, py);
        ctx.drawImage(baseLayer.canvas, 0, 0);
        ctx.restore();
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(px, py, pwPx, phPx);
      }

      for (var i = 0; i < detailCache.length; i++) {
        var b = detailCache[i];
        if (b.ready && b.page === pageNum && b.pageW === pageW) drawDetailBuf(b);
      }
      ctx.restore();

      // 주석 (페이지 좌표계; 1 unit = 1 pt at scale 1)
      ctx.setTransform(d * view.scale, 0, 0, d * view.scale, d * view.tx, d * view.ty);
      for (var k = 0; k < annotations.length; k++) {
        var a = annotations[k];
        if (a.page === pageNum) drawAnnotation(ctx, a);
      }
      if (draftPoly && draftPoly.page === pageNum) drawDraftPoly(ctx);
      if (activeDraw && activeDraw.page === pageNum) drawPenStroke(ctx, activeDraw, null);
      ctx.setTransform(1, 0, 0, 1, 0, 0);

      if (rotating) drawRotateGuide(ctx, d);
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
  }

  function drawAnnotation(ctx, a) {
    if (a.type === 'symbol') Symbols.drawOnCanvas(ctx, a);
    else if (a.type === 'polyline') {
      var st = lineStyle(a.kind);
      strokePolyline(ctx, effectivePts(a), st ? st.color : (a.color || '#0000FF'), a.width || lwSize());
    } else if (a.type === 'pen') {
      var st2 = lineStyle(a.kind);
      drawPenStroke(ctx, a, st2 ? st2.color : (a.color || '#0000FF'));
    } else if (a.type === 'text') {
      drawTextBox(ctx, a);
    } else if (a.type === 'number') {
      drawNumberBox(ctx, a);
    }
  }

  function strokePolyline(ctx, pts, color, width) {
    if (!pts || !pts.length) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (pts.length === 1) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(pts[0][0], pts[0][1], width / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawPenStroke(ctx, a, colorOverride) {
    var p = a.pts;
    if (!p || !p.length) return;
    var col = colorOverride || a.color || '#0000FF';
    ctx.save();
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = a.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (p.length < 2) {
      ctx.beginPath();
      ctx.arc(p[0][0], p[0][1], a.width / 2, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.length === 2) {
      ctx.beginPath();
      ctx.moveTo(p[0][0], p[0][1]);
      ctx.lineTo(p[1][0], p[1][1]);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(p[0][0], p[0][1]);
      for (var i = 1; i < p.length - 1; i++) {
        var mx = (p[i][0] + p[i + 1][0]) / 2, my = (p[i][1] + p[i + 1][1]) / 2;
        ctx.quadraticCurveTo(p[i][0], p[i][1], mx, my);
      }
      ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawSnapRing(ctx, symAnn) {
    var cx = symAnn.cx, cy = symAnn.cy;
    var basePx = (symAnn.sym === 'gate' ? 0.9 : 0.62) * symAnn.size * view.scale;
    var R = (Math.max(basePx, 20) + 5) / view.scale;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = 3.2 / view.scale;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#ffd54a';
    ctx.lineWidth = 1.8 / view.scale;
    ctx.setLineDash([5 / view.scale, 4 / view.scale]);
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawCrosshair(ctx, hx, hy, col) {
    var ring = 12 / view.scale, arm = 19 / view.scale;
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4.5 / view.scale;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(hx, hy, ring, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(hx - arm, hy); ctx.lineTo(hx + arm, hy);
    ctx.moveTo(hx, hy - arm); ctx.lineTo(hx, hy + arm);
    ctx.stroke();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.8 / view.scale;
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(hx, hy, ring, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(hx - arm, hy); ctx.lineTo(hx + arm, hy);
    ctx.moveTo(hx, hy - arm); ctx.lineTo(hx, hy + arm);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(hx, hy, 2.4 / view.scale, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.restore();
  }

  function drawDraftPoly(ctx) {
    var pts = draftPoly.pts;
    if (!pts.length) return;
    var st = lineStyle(draftPoly.kind);
    var col = st ? st.color : '#0000FF';
    var lw = lwSize();
    var hover = draftPoly.hover ? [draftPoly.hover.x, draftPoly.hover.y] : null;
    var disp = trimPolylinePts(pts, draftPoly.startSym, draftPoly.endSym, hover);

    var scrLw = Math.max(lw * view.scale, 1.6) / view.scale;
    ctx.save();
    if (disp.length > 1) {
      ctx.strokeStyle = col;
      ctx.lineWidth = scrLw;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(disp[0][0], disp[0][1]);
      for (var i = 1; i < disp.length; i++) ctx.lineTo(disp[i][0], disp[i][1]);
      ctx.stroke();
    }
    // 꼭짓점 마커
    var r = Math.max(7, Math.min(15, lw * view.scale * 0.5 + 4)) / view.scale;
    var rw = 2.2 / view.scale;
    for (var k = 0; k < disp.length; k++) {
      ctx.beginPath();
      ctx.arc(disp[k][0], disp[k][1], r, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = rw;
      ctx.strokeStyle = col;
      ctx.stroke();
    }
    // 고무줄 미리보기 + 십자선
    if (draftPoly.hover) {
      var hx = draftPoly.hover.x, hy = draftPoly.hover.y;
      var last = disp[disp.length - 1];
      var endX = hx, endY = hy;
      if (st && st.snap) {
        var hs = findSnapSymbol({ x: hx, y: hy }, draftPoly.startSym);
        if (hs) {
          var tmpRaw = clonePts(pts);
          tmpRaw.push([hx, hy]);
          var tmpDisp = trimPolylinePts(tmpRaw, draftPoly.startSym, hs.uid, null);
          endX = tmpDisp[tmpDisp.length - 1][0];
          endY = tmpDisp[tmpDisp.length - 1][1];
          drawSnapRing(ctx, hs);
        }
      }
      var bandLw = Math.max(lw * view.scale, 2.0) / view.scale;
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = col;
      ctx.lineWidth = bandLw;
      ctx.lineCap = 'butt';
      ctx.setLineDash([9 / view.scale, 6 / view.scale]);
      ctx.beginPath();
      ctx.moveTo(last[0], last[1]);
      ctx.lineTo(endX, endY);
      ctx.stroke();
      ctx.restore();
      drawCrosshair(ctx, hx, hy, col);
    }
    ctx.restore();
  }

  function drawRotateGuide(ctx, d) {
    var ann = rotating ? findAnnByUid(rotating.uid) : null;
    if (!ann) return;
    var cxp = view.tx + ann.cx * view.scale, cyp = view.ty + ann.cy * view.scale;
    var halfW = 84.044 * (ann.size / 100) * view.scale;
    var halfH = 19.32 * (ann.size / 100) * view.scale;
    var R = Math.max(58, Math.max(halfW, halfH) * 0.78 + 28);
    ctx.save();
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.beginPath();
    ctx.arc(cxp, cyp, R, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = 4.4;
    ctx.setLineDash([7, 6]);
    ctx.stroke();
    ctx.strokeStyle = '#a983ff';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.setLineDash([]);
    var rot = ann.rot || 0;
    var hx = cxp + R * Math.sin(rot), hy = cyp - R * Math.cos(rot);
    ctx.beginPath();
    ctx.moveTo(cxp, cyp);
    ctx.lineTo(hx, hy);
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.strokeStyle = '#a983ff';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(hx, hy, 11, 0, Math.PI * 2);
    ctx.fillStyle = '#4f1b87';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    // 회전 화살표 (손잡이 위 작은 호)
    var deg = Math.round(((-rot * 180 / Math.PI) % 360 + 360) % 360);
    var label = deg + '°';
    ctx.font = '800 13px ' + FONT;
    var tw = ctx.measureText(label).width + 14;
    ctx.fillStyle = 'rgba(13,17,24,.9)';
    roundRectPath(ctx, hx - tw / 2, hy - 38, tw, 22, 11);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, hx, hy - 26);
    ctx.restore();
  }

  // ── 글자 측정/그리기 ───────────────────────────────────────────────────
  var measureCtx = null;
  function getMeasureCtx() {
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    return measureCtx;
  }
  function fontString(size) { return '600 ' + size + 'px ' + FONT; }
  function measureText(text, size) {
    var mc = getMeasureCtx();
    mc.font = fontString(size);
    var lines = String(text).split(/\r?\n/);
    if (!lines.length) lines = [''];
    var w = 0;
    for (var i = 0; i < lines.length; i++) {
      var ww = mc.measureText(lines[i] || ' ').width;
      if (ww > w) w = ww;
    }
    var lineH = size * 1.26, pad = size * 0.26;
    return { lines: lines, lineH: lineH, pad: pad, w: w + pad * 2, h: lines.length * lineH + pad * 2 };
  }
  function getTextBox(a, pw, ph) {
    pw = pw || pageW; ph = ph || pageH;
    var m = measureText(a.text, a.size);
    var x = clamp(a.x, 0, Math.max(0, pw - m.w));
    var y = clamp(a.y, 0, Math.max(0, ph - m.h));
    return { x: x, y: y, w: m.w, h: m.h, lines: m.lines, lineH: m.lineH, pad: m.pad };
  }
  function getNumberBox(a, pw, ph) {
    pw = pw || pageW; ph = ph || pageH;
    var m = measureText(a.text, a.size);
    var x = clamp(a.x - m.w / 2, 0, Math.max(0, pw - m.w));
    var y = clamp(a.y - m.h / 2, 0, Math.max(0, ph - m.h));
    return { x: x, y: y, w: m.w, h: m.h, lines: m.lines, lineH: m.lineH, pad: m.pad };
  }
  function drawTextBox(ctx, a) {
    var b = getTextBox(a);
    ctx.save();
    if (a.bg) {
      ctx.fillStyle = '#ffffff';
      roundRectPath(ctx, b.x, b.y, b.w, b.h, a.size * 0.18);
      ctx.fill();
    }
    ctx.fillStyle = TEXT_STYLE.color;
    ctx.font = fontString(a.size);
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    for (var i = 0; i < b.lines.length; i++) ctx.fillText(b.lines[i], b.x + b.pad, b.y + b.pad + i * b.lineH);
    ctx.restore();
  }
  function drawNumberBox(ctx, a) {
    var b = getNumberBox(a);
    ctx.save();
    ctx.fillStyle = NUMBER_STYLE.color;
    ctx.font = fontString(a.size);
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    for (var i = 0; i < b.lines.length; i++) ctx.fillText(b.lines[i], b.x + b.pad, b.y + b.pad + i * b.lineH);
    ctx.restore();
  }

  // ── 파일 열기 ──────────────────────────────────────────────────────────
  fileInput.addEventListener('change', function () {
    var f = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (f) loadPdfFile(f);
  });

  function loadPdfFile(file) {
    setBusy(true, 'PDF 여는 중…');
    var reader = new FileReader();
    reader.onload = function () {
      var bytes = new Uint8Array(reader.result);
      openPdfBytes(bytes, file.name, file.size).catch(function (err) {
        console.error(err);
        setBusy(false);
        showInfo('열 수 없어요', '이 PDF를 열지 못했어요: ' + (err && err.message ? err.message : err));
      });
    };
    reader.onerror = function () { setBusy(false); showInfo('열 수 없어요', '파일을 읽지 못했어요.'); };
    reader.readAsArrayBuffer(file);
  }

  function openPdfBytes(bytes, name, size) {
    if (pdfJsDoc) { try { pdfJsDoc.destroy(); } catch (e) {} }
    pdfBytes = bytes;
    pdfName = name || 'drawing.pdf';
    pdfSize = size || bytes.length;
    annotations = []; history = []; draftPoly = null; activeDraw = null; single = null; gesture = null; rotating = null;
    numbering = { next: null, lastPlaced: null };
    updateNumberBadge(); updateRotateHint(); updateUndoBtn(); updatePolyBar();
    pageProxy = null; pageW = 0; pageH = 0; fitted = false;
    baseCache = {}; baseLayer = null; detailCache = [];
    cancelDetailRender(); baseTaskToken++;
    if (baseTask) { try { baseTask.cancel(); } catch (e) {} baseTask = null; }

    return pdfjsLib.getDocument({ data: bytes.slice(0) }).promise.then(function (doc) {
      pdfJsDoc = doc;
      numPages = doc.numPages;
      pageSelect.innerHTML = '';
      for (var i = 1; i <= numPages; i++) {
        var o = document.createElement('option');
        o.value = String(i); o.textContent = i + ' / ' + numPages + '쪽';
        pageSelect.appendChild(o);
      }
      pageSelect.hidden = numPages <= 1;
      pageNum = 1;
      emptyState.hidden = true;
      styleBtn.hidden = false;
      saveBtn.disabled = false;
      toolbar.classList.remove('disabled');
      return loadPage(1);
    }).then(function () {
      restoreAutosave();
      setBusy(false);
      draw();
      sharpenNow();
      toast(pdfName + ' 열었어요');
    });
  }

  function loadPage(n) {
    return pdfJsDoc.getPage(n).then(function (p) {
      pageProxy = p;
      var vp = p.getViewport({ scale: 1 });
      pageW = vp.width; pageH = vp.height;
      var prevScale = view.scale, prevTx = view.tx, prevTy = view.ty;
      if (!fitted) fitView();
      else {
        view.scale = clamp(prevScale, minScale(), maxScale());
        view.tx = prevTx; view.ty = prevTy; clampView();
      }
      draftPoly = null; activeDraw = null; single = null; rotating = null;
      updateRotateHint(); updatePolyBar();
      cancelDetailRender();
      detailCache = detailCache.filter(function (b) { return b.page === n && b.pageW === pageW; });
      baseLayer = (baseCache[n] && baseCache[n].pageW === pageW) ? baseCache[n] : null;
      pageSelect.value = String(n);
      draw();
      if (baseLayer) return true;
      setBusy(true, '도면 그리는 중…');
      return renderBase(n).then(function (ok) { setBusy(false); if (ok) draw(); return ok; });
    });
  }

  pageSelect.addEventListener('change', function () {
    var n = parseInt(pageSelect.value, 10) || 1;
    if (n === pageNum) return;
    pageNum = n;
    draftPoly = null; hideStylePopover(); updatePolyBar();
    setBusy(true, '쪽 불러오는 중…');
    loadPage(n).then(function () { setBusy(false); autosave(); sharpenNow(); });
  });

  // ── 자동 저장 ──────────────────────────────────────────────────────────
  function storageKey() { return 'pdfmark:v1|' + pdfName + '|' + pdfSize; }
  var saveTimer = null;
  function autosave() {
    if (!pdfName) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try {
        localStorage.setItem(storageKey(), JSON.stringify({
          v: 2, annotations: annotations, page: pageNum,
          nextNumber: numbering.next, lastPlacedNumber: numbering.lastPlaced,
          savedAt: Date.now()
        }));
      } catch (e) {}
    }, 120);
  }
  function normalizeAnnotations() {
    for (var i = 0; i < annotations.length; i++) {
      var a = annotations[i];
      if (!a.uid) a.uid = uid();
      if (a.type === 'polyline') {
        if (!a.kind) a.kind = 'est-poly';
        if (a.width == null) a.width = lwSize();
      } else if (a.type === 'pen') {
        if (!a.kind) a.kind = 'est-pen';
        if (a.width == null) a.width = lwSize();
      } else if (a.type === 'symbol') {
        if (a.rot == null) a.rot = 0;
        if (a.size == null) a.size = SYMBOL_SIZE;
      } else if (a.type === 'text') {
        if (a.size == null) a.size = TEXT_STYLE.size;
      } else if (a.type === 'number') {
        if (a.size == null) a.size = NUMBER_STYLE.size;
      }
    }
  }
  function restoreAutosave() {
    try {
      var raw = localStorage.getItem(storageKey());
      if (!raw) return;
      var data = JSON.parse(raw);
      if (!data) return;
      if (Array.isArray(data.annotations) && data.annotations.length) {
        annotations = data.annotations;
        normalizeAnnotations();
        toast('이전에 그린 내용 ' + annotations.length + '개를 불러왔어요');
      }
      if (typeof data.nextNumber === 'number') numbering.next = data.nextNumber;
      if (typeof data.lastPlacedNumber === 'number') numbering.lastPlaced = data.lastPlacedNumber;
      updateNumberBadge();
      if (data.page && data.page >= 1 && data.page <= numPages && data.page !== pageNum) {
        pageNum = data.page;
        pageSelect.value = String(pageNum);
        loadPage(pageNum).then(function () { draw(); sharpenNow(); });
      }
    } catch (e) {}
  }

  // ── 히스토리 / 되돌리기 ────────────────────────────────────────────────
  function pushHistory() {
    history.push(JSON.stringify(annotations));
    if (history.length > 80) history.shift();
    updateUndoBtn();
  }
  function updateUndoBtn() { undoBtn.disabled = history.length === 0; }
  function undo() {
    if (!history.length) return;
    annotations = JSON.parse(history.pop());
    normalizeAnnotations();
    activeDraw = null; single = null;
    if (rotating && !findAnnByUid(rotating.uid)) { rotating = null; updateRotateHint(); }
    commit(false);
    toast('되돌렸어요');
  }
  undoBtn.addEventListener('click', undo);

  function commit(save) {
    draw();
    if (save !== false) autosave();
    updateUndoBtn();
  }

  // ── 심볼 선택 트레이 ───────────────────────────────────────────────────
  function buildTray() {
    trayItems.innerHTML = '';
    Symbols.SYMBOLS.forEach(function (sym, idx) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'tray-item' + (idx === currentSymbol ? ' on' : '');
      b.dataset.idx = String(idx);
      b.setAttribute('aria-label', sym.num + ' ' + sym.name);
      b.title = sym.num + ' ' + sym.name;
      b.innerHTML = '<span class="tnum">' + sym.num + '</span>' + Symbols.svgFor(sym.id, 44);
      b.addEventListener('click', function () {
        currentSymbol = idx;
        Array.prototype.forEach.call(trayItems.children, function (el, i) { el.classList.toggle('on', i === idx); });
        if (rotating) cancelRotating();
        vibrate(8);
      });
      trayItems.appendChild(b);
    });
  }

  // ── 도구 전환 ──────────────────────────────────────────────────────────
  function isFreehandPen() { return tool === 'pen' && (penMode === 'est-pen' || penMode === 'new-pen'); }
  function isPolyTool() { return tool === 'link' || tool === 'drain' || (tool === 'pen' && !isFreehandPen()); }

  function cancelRotating(saveCommit) {
    if (!rotating) return;
    rotating = null;
    updateRotateHint();
    if (saveCommit !== false) commit();
  }
  function updateRotateHint() { rotateHint.hidden = !rotating; }
  function updatePenMenu() {
    penMenu.hidden = !(tool === 'pen' && !!pdfJsDoc);
    penOpts.forEach(function (b) { b.classList.toggle('on', b.dataset.pen === penMode); });
  }

  function setTool(name) {
    if (tool === name) { updatePenMenu(); return; }
    if (rotating) cancelRotating();
    if (draftPoly) draftPoly = null;
    if (single && single.mode === 'pen') finishPen(single.ann);
    single = null; activeDraw = null;
    tool = name;
    stage.dataset.tool = name;
    Array.prototype.forEach.call(document.querySelectorAll('#toolbar .tool'), function (b) {
      b.classList.toggle('active', b.dataset.tool === name);
    });
    symbolTray.hidden = !(name === 'symbol' && !!pdfJsDoc);
    stage.classList.toggle('pen-active', name === 'pen');
    updatePenMenu();
    hideStylePopover();
    updatePolyBar();
    draw();
  }
  Array.prototype.forEach.call(document.querySelectorAll('#toolbar .tool'), function (b) {
    b.addEventListener('click', function () {
      if (!pdfJsDoc) return;
      var name = b.dataset.tool;
      if (name === 'numbering') {
        if (tool === 'numbering') {
          if (numbering.next == null) openNumberModal(false);
          else openNumberModal(true);
        } else {
          setTool('numbering');
          if (numbering.next == null) openNumberModal(false);
        }
        return;
      }
      if (name === 'pen') {
        setTool('pen');
        updatePenMenu();
        return;
      }
      setTool(name);
    });
  });
  penOpts.forEach(function (b) {
    b.addEventListener('click', function () {
      var pm = b.dataset.pen;
      if (penMode !== pm) {
        if (draftPoly) draftPoly = null;
        if (single && single.mode === 'pen') { activeDraw = null; single = null; }
        penMode = pm;
      }
      if (rotating) cancelRotating();
      updatePenMenu(); updatePolyBar(); draw(); vibrate(8);
    });
  });

  function updatePolyBar() {
    var show = !!draftPoly && draftPoly.pts.length > 0 && isPolyTool();
    polyBar.hidden = !show;
    if (show) {
      polyUndoBtn.disabled = draftPoly.pts.length === 0;
      polyDoneBtn.disabled = draftPoly.pts.length < 2;
    }
  }
  polyUndoBtn.addEventListener('click', function () {
    if (!draftPoly) return;
    draftPoly.pts.pop();
    draftPoly.endSym = null;
    if (!draftPoly.pts.length) draftPoly = null;
    updatePolyBar(); draw();
  });
  polyCancelBtn.addEventListener('click', function () {
    draftPoly = null; updatePolyBar(); draw();
  });
  polyDoneBtn.addEventListener('click', finishPoly);

  // ── 넘버링 ─────────────────────────────────────────────────────────────
  function updateNumberBadge() {
    if (numbering.next == null) {
      numberBadge.hidden = true;
      numberBadge.textContent = '';
    } else {
      numberBadge.hidden = false;
      numberBadge.textContent = String(numbering.next);
    }
  }
  function openNumberModal(reset) {
    numberResetMode = !!reset;
    numberTitle.textContent = reset ? '다음 번호 재설정' : '시작 번호';
    numberInput.value = (reset && numbering.next != null) ? String(numbering.next) : '';
    numberInput.placeholder = '예: 101';
    numberModal.hidden = false;
    setTimeout(function () {
      try { numberInput.focus(); numberInput.select(); } catch (e) {}
    }, 50);
  }
  function closeNumberModal() { numberModal.hidden = true; numberResetMode = false; }
  numberCancel.addEventListener('click', closeNumberModal);
  numberOk.addEventListener('click', function () {
    var v = parseInt(String(numberInput.value).replace(/[^0-9]/g, ''), 10);
    if (!v || v < 1) { toast('번호를 입력해 주세요'); return; }
    var wasReset = numberResetMode;
    numbering.next = v;
    updateNumberBadge();
    closeNumberModal();
    autosave();
    vibrate(10);
    toast(wasReset ? ('다음 번호 ' + v) : ('시작 번호 ' + v));
  });
  numberInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); numberOk.click(); }
  });
  numberModal.addEventListener('click', function (e) { if (e.target === numberModal) closeNumberModal(); });

  function placeNumber(p) {
    var n = numbering.next;
    pushHistory();
    annotations.push({
      type: 'number', uid: uid(), page: pageNum, x: p.x, y: p.y,
      text: String(n), num: n, size: NUMBER_STYLE.size, color: NUMBER_STYLE.color
    });
    numbering.lastPlaced = n;
    numbering.next = n + 1;
    updateNumberBadge();
    commit();
    vibrate(12);
  }

  // ── 글자 모달 ──────────────────────────────────────────────────────────
  function buildTextPresets() {
    function fill(rowEl, labels) {
      rowEl.innerHTML = '';
      labels.forEach(function (label) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'preset-chip' + (label === '부속' ? ' special' : '');
        b.dataset.preset = label;
        b.textContent = label;
        b.addEventListener('click', function () { placeTextFromChip(label); });
        rowEl.appendChild(b);
      });
    }
    fill(textPresetRow1, PRESET_ROW1);
    fill(textPresetRow2, PRESET_ROW2);
  }
  function openTextModal(p) {
    pendingText = p;
    textInput.value = '';
    textBg.checked = false;
    textModal.hidden = false;
    setTimeout(function () { try { textInput.focus(); } catch (e) {} }, 60);
  }
  function closeTextModal() { textModal.hidden = true; pendingText = null; }
  function addTextAnn(text, bg) {
    if (!pendingText) return;
    pushHistory();
    annotations.push({
      type: 'text', uid: uid(), page: pageNum, x: pendingText.x, y: pendingText.y,
      text: text, size: TEXT_STYLE.size, bg: !!bg, color: TEXT_STYLE.color
    });
    commit();
    vibrate(10);
    closeTextModal();
  }
  function placeTextFromChip(label) {
    var text = label;
    if (label === '부속' && numbering.lastPlaced != null) text = String(numbering.lastPlaced) + '부속';
    addTextAnn(text, textBg.checked);
  }
  textCancel.addEventListener('click', closeTextModal);
  textOk.addEventListener('click', function () {
    var t = textInput.value.trim();
    if (!t) { closeTextModal(); return; }
    addTextAnn(t, textBg.checked);
  });
  textInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); textOk.click(); }
  });
  textModal.addEventListener('click', function (e) { if (e.target === textModal) closeTextModal(); });

  // ── 색·굵기 팝오버 ─────────────────────────────────────────────────────
  function hideStylePopover() { stylePopover.hidden = true; }
  styleBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    stylePopover.hidden = !stylePopover.hidden;
  });
  function buildStyleUI() {
    colorSwatches.innerHTML = '';
    COLORS.forEach(function (c, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch-btn' + (i === style.color ? ' on' : '');
      b.style.background = c.hex;
      b.title = c.name;
      b.setAttribute('aria-label', c.name);
      b.addEventListener('click', function () {
        style.color = i; saveStyle(); syncStyleUI(); draw();
      });
      colorSwatches.appendChild(b);
    });
    Object.keys(STYLE_RANGES).forEach(function (key) {
      var ui = sizeUI[key], r = STYLE_RANGES[key];
      ui.chips.innerHTML = '';
      QUICK_SIZE[key].forEach(function (v) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip';
        b.dataset.val = String(v);
        b.textContent = fmtPt(v) + 'pt';
        b.addEventListener('click', function () {
          style[key] = snapPt(key, v);
          saveStyle(); syncStyleUI(); draw();
        });
        ui.chips.appendChild(b);
      });
      ui.range.addEventListener('input', function () {
        var t = parseInt(ui.range.value, 10) || 0;
        style[key] = snapPt(key, r.min * Math.pow(r.max / r.min, t / 1000));
        saveStyle(); syncStyleUI(); draw();
      });
    });
    syncStyleUI();
  }
  function syncStyleUI() {
    curColorDot.style.background = COLORS[style.color].hex;
    Array.prototype.forEach.call(colorSwatches.children, function (el, i) { el.classList.toggle('on', i === style.color); });
    Object.keys(STYLE_RANGES).forEach(function (key) {
      var ui = sizeUI[key], r = STYLE_RANGES[key];
      ui.val.textContent = fmtPt(style[key]) + ' pt';
      var v = clamp(style[key], r.min, r.max);
      var t = Math.round(1000 * Math.log(v / r.min) / Math.log(r.max / r.min));
      ui.range.value = String(clamp(t, 0, 1000));
      Array.prototype.forEach.call(ui.chips.children, function (b) {
        b.classList.toggle('on', Math.abs(parseFloat(b.dataset.val) - style[key]) < 1e-6);
      });
    });
  }
  $('#clearAllBtn').addEventListener('click', function () {
    if (!annotations.length && !draftPoly) { hideStylePopover(); toast('그린 내용이 없어요'); return; }
    showInfo('모두 지우기', '이 도면에 그린 내용을 모두 지울까요?', function () {
      pushHistory();
      annotations = []; draftPoly = null; activeDraw = null; rotating = null;
      updateRotateHint(); updatePolyBar(); hideStylePopover(); commit();
      toast('모두 지웠어요');
    });
    stylePopover.hidden = true;
  });

  // ── 안내 모달 ──────────────────────────────────────────────────────────
  var infoConfirm = null;
  function showInfo(title, body, onOk) {
    infoTitle.textContent = title;
    infoBody.textContent = body;
    infoOk.hidden = !onOk;
    infoConfirm = onOk || null;
    infoModal.hidden = false;
  }
  infoOk.addEventListener('click', function () {
    var cb = infoConfirm; infoModal.hidden = true; infoConfirm = null;
    if (cb) cb();
  });
  infoCancel.addEventListener('click', function () { infoModal.hidden = true; infoConfirm = null; });
  infoModal.addEventListener('click', function (e) { if (e.target === infoModal) { infoModal.hidden = true; infoConfirm = null; } });

  // ── 저장 선택 모달 ─────────────────────────────────────────────────────
  saveBtn.addEventListener('click', function () {
    if (!pdfJsDoc) return;
    saveModal.hidden = false;
  });
  saveCancel.addEventListener('click', function () { saveModal.hidden = true; });
  saveModal.addEventListener('click', function (e) { if (e.target === saveModal) saveModal.hidden = true; });
  savePdfBtn.addEventListener('click', function () {
    saveModal.hidden = true;
    exportPdf();
  });
  saveDxfBtn.addEventListener('click', function () {
    saveModal.hidden = true;
    exportDxf();
  });

  // ── 히트 테스트 / 주석 조작 ────────────────────────────────────────────
  function distToSeg(px, py, ax, ay, bx, by) {
    var vx = bx - ax, vy = by - ay;
    var L2 = vx * vx + vy * vy;
    var t = L2 ? clamp(((px - ax) * vx + (py - ay) * vy) / L2, 0, 1) : 0;
    return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
  }
  function distToPolyline(px, py, pts) {
    if (!pts || !pts.length) return Infinity;
    if (pts.length === 1) return Math.hypot(px - pts[0][0], py - pts[0][1]);
    var best = Infinity;
    for (var i = 0; i < pts.length - 1; i++) {
      var d = distToSeg(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
      if (d < best) best = d;
    }
    return best;
  }
  function distToBox(px, py, b) {
    var dx = Math.max(b.x - px, 0, px - (b.x + b.w));
    var dy = Math.max(b.y - py, 0, py - (b.y + b.h));
    return Math.hypot(dx, dy);
  }
  function annDist(a, px, py) {
    if (a.type === 'symbol') return Symbols.hitDistance(a, px, py);
    if (a.type === 'text') return distToBox(px, py, getTextBox(a));
    if (a.type === 'number') return distToBox(px, py, getNumberBox(a));
    if (a.type === 'polyline') return Math.max(0, distToPolyline(px, py, effectivePts(a)) - (a.width || 0) / 2);
    if (a.type === 'pen') return Math.max(0, distToPolyline(px, py, a.pts) - (a.width || 0) / 2);
    return Infinity;
  }
  function hitDraggable(px, py) {
    var tol = 24 / view.scale;
    var best = null, bestD = tol;
    for (var i = annotations.length - 1; i >= 0; i--) {
      var a = annotations[i];
      if (a.page !== pageNum) continue;
      if (a.type !== 'symbol' && a.type !== 'text' && a.type !== 'number') continue;
      var d = annDist(a, px, py);
      if (d < bestD) { bestD = d; best = a; }
    }
    return best;
  }
  function hitAny(px, py) {
    var tol = 24 / view.scale;
    var best = null, bestD = tol;
    for (var i = annotations.length - 1; i >= 0; i--) {
      var a = annotations[i];
      if (a.page !== pageNum) continue;
      var d = annDist(a, px, py);
      if (d < bestD) { bestD = d; best = a; }
    }
    return best;
  }
  function deleteAnnotation(a) {
    var i = annotations.indexOf(a);
    if (i < 0) return;
    pushHistory();
    annotations.splice(i, 1);
    if (rotating && rotating.uid === a.uid) { rotating = null; updateRotateHint(); }
    commit();
    vibrate(12);
    toast('지웠어요 · 되돌리기 가능');
  }

  // ── 폴리라인 스냅 / 유효 꼭짓점 ─────────────────────────────────────────
  function findSnapSymbol(pt, excludeUid) {
    if (!pt) return null;
    var best = null, bestD = Infinity;
    for (var i = annotations.length - 1; i >= 0; i--) {
      var a = annotations[i];
      if (a.page !== pageNum || a.type !== 'symbol') continue;
      if (excludeUid && a.uid === excludeUid) continue;
      var dPx = Symbols.hitDistance(a, pt.x, pt.y) * view.scale;
      if (dPx <= SNAP_TAP_PX && dPx < bestD) { bestD = dPx; best = a; }
    }
    return best;
  }
  function trimPolylinePts(rawPts, startUid, endUid, hover) {
    var out = clonePts(rawPts || []);
    if (!out.length) return out;
    var s = startUid ? findSymbolByUid(startUid) : null;
    var e = endUid ? findSymbolByUid(endUid) : null;
    if (s && out.length === 1 && hover) {
      var h0 = Symbols.rayExit(s.sym, s.rot || 0, s.size, s.cx, s.cy, hover[0], hover[1]);
      out[0] = [h0.x, h0.y];
    }
    if (s && out.length >= 2) {
      var tgt = (e && out.length === 2) ? [e.cx, e.cy] : out[1];
      var h1 = Symbols.rayExit(s.sym, s.rot || 0, s.size, s.cx, s.cy, tgt[0], tgt[1]);
      out[0] = [h1.x, h1.y];
    }
    if (e && out.length >= 2) {
      var n = out.length;
      var tgt2 = (s && n === 2) ? [s.cx, s.cy] : out[n - 2];
      var h2 = Symbols.rayExit(e.sym, e.rot || 0, e.size, e.cx, e.cy, tgt2[0], tgt2[1]);
      out[n - 1] = [h2.x, h2.y];
    }
    return out;
  }
  function effectivePts(a) { return trimPolylinePts(a.pts || [], a.startSym || null, a.endSym || null, null); }

  function addPolyPoint(p) {
    var kind = tool === 'link' ? 'link' : tool === 'drain' ? 'drain' : penMode;
    var st = lineStyle(kind);
    if (!st) return;
    if (!draftPoly || draftPoly.page !== pageNum || draftPoly.kind !== kind) {
      draftPoly = { page: pageNum, kind: kind, pts: [], hover: null, startSym: null, endSym: null };
    }
    var pts = draftPoly.pts;
    if (pts.length) {
      var last = pts[pts.length - 1];
      if (Math.hypot(p.x - last[0], p.y - last[1]) * view.scale < 8) return;
    }
    var sym = st.snap ? findSnapSymbol({ x: p.x, y: p.y }, pts.length ? draftPoly.startSym : null) : null;
    if (pts.length === 0) {
      draftPoly.startSym = sym ? sym.uid : null;
      draftPoly.endSym = null;
    } else {
      draftPoly.endSym = sym ? sym.uid : null;
    }
    pts.push([p.x, p.y]);
    draftPoly.hover = null;
    updatePolyBar();
    draw();
    vibrate(8);
  }
  function finishPoly() {
    if (!draftPoly) return;
    if (draftPoly.pts.length < 2) { toast('점을 2개 이상 찍어 주세요'); return; }
    pushHistory();
    annotations.push({
      type: 'polyline', uid: uid(), kind: draftPoly.kind, page: draftPoly.page,
      pts: clonePts(draftPoly.pts), startSym: draftPoly.startSym || null, endSym: draftPoly.endSym || null,
      width: lwSize()
    });
    draftPoly = null;
    updatePolyBar();
    commit();
    vibrate(10);
  }

  function stampSymbol(p) {
    var sym = Symbols.SYMBOLS[currentSymbol];
    pushHistory();
    var ann = {
      type: 'symbol', uid: uid(), sym: sym.id, page: pageNum,
      cx: p.x, cy: p.y, size: SYMBOL_SIZE, color: colorHex()
    };
    if (sym.id === 'gate') ann.rot = 0;
    annotations.push(ann);
    if (sym.id === 'gate') { rotating = { uid: ann.uid }; updateRotateHint(); }
    commit();
    vibrate(14);
  }

  function finishPen(ann) {
    activeDraw = null;
    if (!ann || !ann.pts || !ann.pts.length) return;
    if (ann.pts.length === 1) ann.pts.push([ann.pts[0][0] + 0.02, ann.pts[0][1] + 0.02]);
    pushHistory();
    annotations.push(ann);
    commit();
    vibrate(8);
  }

  // ── 포인터 제스처 ──────────────────────────────────────────────────────
  function startGesture() {
    var vals = Array.from(pointers.values());
    if (vals.length < 2) { gesture = null; return; }
    var a = vals[0], b = vals[1];
    var mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    gesture = {
      startDist: Math.max(1, dist(a, b)),
      startMid: mid,
      startView: { scale: view.scale, tx: view.tx, ty: view.ty }
    };
  }
  function updateGesture() {
    var vals = Array.from(pointers.values());
    if (vals.length < 2 || !gesture) return;
    var a = vals[0], b = vals[1];
    var d = dist(a, b);
    var mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    var g = gesture;
    var ns = clamp(g.startView.scale * (d / g.startDist), minScale(), maxScale());
    var k = ns / g.startView.scale;
    view.scale = ns;
    view.tx = mid.x - (g.startMid.x - g.startView.tx) * k;
    view.ty = mid.y - (g.startMid.y - g.startView.ty) * k;
    clampView();
    if (draftPoly) draftPoly.hover = toPage(mid);
    draw();
    onViewChanged();
  }

  function cancelSingle() {
    if (!single) return;
    var s = single;
    if (s.mode === 'pen') {
      activeDraw = null; // 두 손가락 제스처 시작 시 그리던 획은 버림
    } else if (s.mode === 'drag' && s.moved) {
      commit();
    } else if (s.mode === 'rotate') {
      rotating = null; updateRotateHint();
      if (s.moved) commit();
    }
    single = null;
    activeDraw = null;
  }

  function handleTap(p, s) {
    if (tool === 'numbering') {
      if (numbering.next == null) { openNumberModal(false); return; }
      placeNumber(p);
    } else if (tool === 'symbol') {
      stampSymbol(p);
    } else if (tool === 'text') {
      openTextModal(p);
    } else if (tool === 'link' || tool === 'drain') {
      addPolyPoint(p);
    } else if (tool === 'pen') {
      if (!isFreehandPen()) addPolyPoint(p);
    } else if (tool === 'eraser') {
      if (s && s.eraseTarget) deleteAnnotation(s.eraseTarget);
    }
  }

  function startSingle(e, pos) {
    var page = toPage(pos);
    var ptype = (e && e.pointerType) || 'mouse';
    // 대문 회전 상태
    if (rotating) {
      var annR = findAnnByUid(rotating.uid);
      if (annR) {
        var cpos = pageToCss(annR.cx, annR.cy);
        single = {
          mode: 'rotate', ann: annR, startPos: pos,
          startAng: Math.atan2(pos.y - cpos.y, pos.x - cpos.x),
          startRot: annR.rot || 0, moved: false
        };
        return;
      }
      rotating = null; updateRotateHint();
    }
    // 기존 심볼/글자/넘버링 잡기 (모든 탭)
    var hitD = hitDraggable(page.x, page.y);
    if (hitD) {
      single = {
        mode: 'drag', ann: hitD, startPos: pos, startPage: page, moved: false,
        orig: (hitD.type === 'symbol') ? { cx: hitD.cx, cy: hitD.cy } : { x: hitD.x, y: hitD.y }
      };
      return;
    }
    // 자유 펜
    if (isFreehandPen()) {
      var ann = {
        type: 'pen', uid: uid(), kind: penMode, page: pageNum,
        pts: [[page.x, page.y]], width: lwSize()
      };
      single = { mode: 'pen', ann: ann, lastCss: pos };
      activeDraw = ann;
      draw();
      return;
    }
    // 지우개(폴리라인/펜) 대상 hit
    var eraseTarget = null;
    if (tool === 'eraser') {
      var h = hitAny(page.x, page.y);
      if (h && h.type !== 'symbol' && h.type !== 'text' && h.type !== 'number') eraseTarget = h;
    }
    single = { mode: 'pending', startPos: pos, startPage: page, pointerType: ptype, eraseTarget: eraseTarget };
  }

  function moveSingle(e, pos) {
    if (!single) return;
    var s = single;
    if (s.mode === 'pan') {
      view.tx += pos.x - s.last.x;
      view.ty += pos.y - s.last.y;
      s.last = pos;
      clampView();
      if (draftPoly && isPolyTool()) draftPoly.hover = toPage(pos);
      draw();
      onViewChanged();
      return;
    }
    if (s.mode === 'pending') {
      if (dist(pos, s.startPos) > 6) {
        var dx = pos.x - s.startPos.x, dy = pos.y - s.startPos.y;
        view.tx += dx; view.ty += dy;
        clampView();
        single = { mode: 'pan', last: pos };
        draw();
        onViewChanged();
      }
      return;
    }
    if (s.mode === 'drag') {
      if (!s.moved) {
        if (dist(pos, s.startPos) <= 6) return;
        s.moved = true;
        pushHistory();
      }
      var pg = toPage(pos);
      var ddx = pg.x - s.startPage.x, ddy = pg.y - s.startPage.y;
      var a = s.ann;
      if (a.type === 'symbol') { a.cx = s.orig.cx + ddx; a.cy = s.orig.cy + ddy; }
      else { a.x = s.orig.x + ddx; a.y = s.orig.y + ddy; }
      draw();
      return;
    }
    if (s.mode === 'rotate') {
      if (!s.moved) {
        if (dist(pos, s.startPos) <= 4) return;
        s.moved = true;
        pushHistory();
      }
      var ann = s.ann;
      var cpos = pageToCss(ann.cx, ann.cy);
      var ang = Math.atan2(pos.y - cpos.y, pos.x - cpos.x);
      ann.rot = s.startRot + (ang - s.startAng);
      draw();
      return;
    }
    if (s.mode === 'pen') {
      if (dist(pos, s.lastCss) >= 1.3) {
        var p = toPage(pos);
        s.ann.pts.push([p.x, p.y]);
        if (s.ann.pts.length > 2500) s.ann.pts.splice(1, 1);
        s.lastCss = pos;
        draw();
      }
      return;
    }
  }

  function upSingle(e, pos) {
    if (!single) return;
    var s = single;
    if (s.mode === 'rotate') {
      var ann = s.ann;
      rotating = null;
      updateRotateHint();
      commit();
      if (s.moved) {
        var dg = Math.round(((-ann.rot * 180 / Math.PI) % 360 + 360) % 360);
        toast('대문 각도 ' + dg + '° · 고정');
      } else {
        toast('대문 각도 고정');
      }
      return;
    }
    if (s.mode === 'drag') {
      if (s.moved) { commit(); toast('옮겼어요'); }
      else if (tool === 'eraser') { deleteAnnotation(s.ann); }
      else {
        // 끌지 않고 탭만 했으면 원래 탭 동작 (넘버링·심볼·글자·폴리라인 스냅 꼭짓점)
        handleTap(toPage(pos), s);
      }
      return;
    }
    if (s.mode === 'pen') { finishPen(s.ann); return; }
    if (s.mode === 'pan') { return; }
    if (s.mode === 'pending') {
      var p = toPage(pos);
      handleTap(p, s);
      return;
    }
  }

  function onDown(e) {
    if (!pdfJsDoc || busyCount > 0) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!stylePopover.hidden) hideStylePopover();
    if (e.cancelable) e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    var pos = localXY(e);
    pointers.set(e.pointerId, pos);
    if (pointers.size === 1) {
      if (!suppressSingle) startSingle(e, pos);
    } else if (pointers.size === 2) {
      cancelSingle();
      startGesture();
    }
  }
  function onMove(e) {
    if (!pdfJsDoc) return;
    var pos = localXY(e);
    if (!pointers.has(e.pointerId)) {
      if (e.pointerType === 'mouse' && draftPoly && isPolyTool()) {
        draftPoly.hover = toPage(pos);
        draw();
      }
      return;
    }
    pointers.set(e.pointerId, pos);
    if (pointers.size >= 2 && gesture) { updateGesture(); return; }
    if (single) moveSingle(e, pos);
  }
  function onUp(e) {
    if (!pointers.has(e.pointerId)) return;
    var pos = localXY(e);
    pointers.delete(e.pointerId);
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
    if (gesture) {
      if (pointers.size < 2) {
        gesture = null;
        suppressSingle = pointers.size > 0;
      }
      if (pointers.size === 0) {
        suppressSingle = false;
        onViewChanged();
      }
      return;
    }
    if (single) {
      upSingle(e, pos);
      single = null;
      activeDraw = null;
    }
    if (pointers.size === 0) {
      if (suppressSingle) onViewChanged();
      suppressSingle = false;
    }
  }

  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', function (e) {
    if (pdfJsDoc && e.pointerType === 'mouse' && pointers.size === 0 && draftPoly && draftPoly.hover) {
      draftPoly.hover = null;
      draw();
    }
  });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  canvas.addEventListener('wheel', function (e) {
    if (!pdfJsDoc) return;
    e.preventDefault();
    var pos = localXY(e);
    var factor = Math.exp(-e.deltaY * 0.0016);
    zoomAt(pos, factor);
    if (draftPoly && isPolyTool()) draftPoly.hover = toPage(pos);
    draw();
    onViewChanged();
  }, { passive: false });

  // ── PDF 내보내기 (pdf-lib, 원본 벡터 유지) ─────────────────────────────
  function simplifyPts(pts, tol) {
    if (pts.length <= 2) return pts;
    var out = [pts[0]];
    var last = pts[0];
    for (var i = 1; i < pts.length - 1; i++) {
      var p = pts[i];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= tol) { out.push(p); last = p; }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  function blobToArrayBuffer(b) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = reject;
      fr.readAsArrayBuffer(b);
    });
  }
  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      try { document.body.removeChild(a); } catch (e) {}
      URL.revokeObjectURL(url);
    }, 4000);
  }
  function timestampName() {
    var dt = new Date();
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    return dt.getFullYear() + p2(dt.getMonth() + 1) + p2(dt.getDate()) + '_' + p2(dt.getHours()) + p2(dt.getMinutes());
  }

  async function exportText(PDFLib, doc, page, a, toPdf, pw, ph, box) {
    var b = box;
    var pxPerPt = clamp(Math.ceil(96 / a.size), 4, 80);
    if (b.w * pxPerPt > 4096) pxPerPt = Math.max(4, 4096 / b.w);
    if (b.h * pxPerPt > 4096) pxPerPt = Math.max(4, 4096 / b.h);
    var cv = document.createElement('canvas');
    cv.width = Math.max(2, Math.ceil(b.w * pxPerPt));
    cv.height = Math.max(2, Math.ceil(b.h * pxPerPt));
    var c = cv.getContext('2d');
    c.scale(pxPerPt, pxPerPt);
    if (a.bg) {
      c.fillStyle = '#ffffff';
      roundRectPath(c, 0, 0, b.w, b.h, a.size * 0.18);
      c.fill();
    }
    c.fillStyle = a.type === 'number' ? NUMBER_STYLE.color : (a.color || TEXT_STYLE.color);
    c.font = fontString(a.size);
    c.textBaseline = 'top';
    c.textAlign = 'left';
    for (var i = 0; i < b.lines.length; i++) c.fillText(b.lines[i], b.pad, b.pad + i * b.lineH);
    var blob = await new Promise(function (res) { cv.toBlob(res, 'image/png'); });
    var buf = await blobToArrayBuffer(blob);
    var img = await doc.embedPng(buf);
    var bl = toPdf(b.x, b.y + b.h);
    page.drawImage(img, { x: bl.x, y: bl.y, width: b.w, height: b.h });
  }

  async function exportPdf() {
    if (!pdfBytes || !pdfJsDoc) return;
    setBusy(true, 'PDF 저장 중…');
    try {
      var PDFLib = window.PDFLib;
      var doc = await PDFLib.PDFDocument.load(pdfBytes.slice(0), { ignoreEncryption: true });
      var pages = doc.getPages();

      for (var i = 0; i < numPages; i++) {
        var anns = annotations.filter(function (a) { return a.page === i + 1; });
        if (!anns.length) continue;
        if (i >= pages.length) break;
        var page = pages[i];
        var pg = await pdfJsDoc.getPage(i + 1);
        var vp = pg.getViewport({ scale: 1 });
        var t = vp.transform;
        var det = t[0] * t[3] - t[1] * t[2];
        var toPdf = (function (t, det) {
          return function (x, y) {
            return {
              x: (t[3] * (x - t[4]) - t[2] * (y - t[5])) / det,
              y: (-t[1] * (x - t[4]) + t[0] * (y - t[5])) / det
            };
          };
        })(t, det);

        for (var k = 0; k < anns.length; k++) {
          var a = anns[k];
          if (a.type === 'symbol') {
            Symbols.exportToPdf(PDFLib, page, a, toPdf);
          } else if (a.type === 'polyline') {
            var st = lineStyle(a.kind);
            var pts = effectivePts(a).map(function (p) { return toPdf(p[0], p[1]); });
            Symbols.emitPath(PDFLib, page, pts, { stroke: st ? st.color : (a.color || '#0000FF'), cap: 'round', join: 'round' }, a.width || lwSize());
          } else if (a.type === 'pen') {
            var stp = lineStyle(a.kind);
            var simp = simplifyPts(a.pts, Math.max((a.width || 0.3) * 0.12, 0.3));
            var ppts = simp.map(function (p) { return toPdf(p[0], p[1]); });
            Symbols.emitPath(PDFLib, page, ppts, { stroke: stp ? stp.color : (a.color || '#0000FF'), cap: 'round', join: 'round' }, a.width || lwSize());
          } else if (a.type === 'text') {
            await exportText(PDFLib, doc, page, a, toPdf, vp.width, vp.height, getTextBox(a, vp.width, vp.height));
          } else if (a.type === 'number') {
            await exportText(PDFLib, doc, page, a, toPdf, vp.width, vp.height, getNumberBox(a, vp.width, vp.height));
          }
        }
      }

      var out = await doc.save();
      var blob = new Blob([out], { type: 'application/pdf' });
      var fname = (pdfName || 'drawing').replace(/\.pdf$/i, '') + '_마킹_' + timestampName() + '.pdf';
      downloadBlob(blob, fname);
      toast('PDF 저장 완료');
    } catch (err) {
      console.error(err);
      showInfo('저장 실패', 'PDF로 저장하지 못했어요: ' + (err && err.message ? err.message : err));
    } finally {
      setBusy(false);
    }
  }

  // ── DXF 내보내기 (AC1021 UTF-8, BLOCK/INSERT, LWPOLYLINE, TEXT, true color) ──
  var DXF_TEMPLATE = "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1021\n9\n$ACADMAINTVER\n70\n25\n9\n$DWGCODEPAGE\n3\nANSI_1252\n9\n$LASTSAVEDBY\n1\nezdxf\n9\n$INSBASE\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$EXTMIN\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$EXTMAX\n10\n__EXTMAX_X__\n20\n__EXTMAX_Y__\n30\n0.0\n9\n$LIMMIN\n10\n0.0\n20\n0.0\n9\n$LIMMAX\n10\n__EXTMAX_X__\n20\n__EXTMAX_Y__\n9\n$ORTHOMODE\n70\n0\n9\n$REGENMODE\n70\n1\n9\n$FILLMODE\n70\n1\n9\n$QTEXTMODE\n70\n0\n9\n$MIRRTEXT\n70\n1\n9\n$LTSCALE\n40\n1.0\n9\n$ATTMODE\n70\n1\n9\n$TEXTSIZE\n40\n2.5\n9\n$TRACEWID\n40\n1.0\n9\n$TEXTSTYLE\n7\nStandard\n9\n$CLAYER\n8\n0\n9\n$CELTYPE\n6\nByLayer\n9\n$CECOLOR\n62\n256\n9\n$CELTSCALE\n40\n1.0\n9\n$DISPSILH\n70\n0\n9\n$DIMSCALE\n40\n1.0\n9\n$DIMASZ\n40\n2.5\n9\n$DIMEXO\n40\n0.625\n9\n$DIMDLI\n40\n3.75\n9\n$DIMRND\n40\n0.0\n9\n$DIMDLE\n40\n0.0\n9\n$DIMEXE\n40\n1.25\n9\n$DIMTP\n40\n0.0\n9\n$DIMTM\n40\n0.0\n9\n$DIMTXT\n40\n2.5\n9\n$DIMCEN\n40\n2.5\n9\n$DIMTSZ\n40\n0.0\n9\n$DIMTOL\n70\n0\n9\n$DIMLIM\n70\n0\n9\n$DIMTIH\n70\n0\n9\n$DIMTOH\n70\n0\n9\n$DIMSE1\n70\n0\n9\n$DIMSE2\n70\n0\n9\n$DIMTAD\n70\n1\n9\n$DIMZIN\n70\n8\n9\n$DIMBLK\n1\n\n9\n$DIMASO\n70\n1\n9\n$DIMSHO\n70\n1\n9\n$DIMPOST\n1\n\n9\n$DIMAPOST\n1\n\n9\n$DIMALT\n70\n0\n9\n$DIMALTD\n70\n3\n9\n$DIMALTF\n40\n0.03937007874\n9\n$DIMLFAC\n40\n1.0\n9\n$DIMTOFL\n70\n1\n9\n$DIMTVP\n40\n0.0\n9\n$DIMTIX\n70\n0\n9\n$DIMSOXD\n70\n0\n9\n$DIMSAH\n70\n0\n9\n$DIMBLK1\n1\n\n9\n$DIMBLK2\n1\n\n9\n$DIMSTYLE\n2\nISO-25\n9\n$DIMCLRD\n70\n0\n9\n$DIMCLRE\n70\n0\n9\n$DIMCLRT\n70\n0\n9\n$DIMTFAC\n40\n1.0\n9\n$DIMGAP\n40\n0.625\n9\n$DIMJUST\n70\n0\n9\n$DIMSD1\n70\n0\n9\n$DIMSD2\n70\n0\n9\n$DIMTOLJ\n70\n0\n9\n$DIMTZIN\n70\n8\n9\n$DIMALTZ\n70\n0\n9\n$DIMALTTZ\n70\n0\n9\n$DIMUPT\n70\n0\n9\n$DIMDEC\n70\n2\n9\n$DIMTDEC\n70\n2\n9\n$DIMALTU\n70\n2\n9\n$DIMALTTD\n70\n3\n9\n$DIMTXSTY\n7\nStandard\n9\n$DIMAUNIT\n70\n0\n9\n$DIMADEC\n70\n0\n9\n$DIMALTRND\n40\n0.0\n9\n$DIMAZIN\n70\n0\n9\n$DIMDSEP\n70\n44\n9\n$DIMATFIT\n70\n3\n9\n$DIMFRAC\n70\n0\n9\n$DIMLDRBLK\n1\n\n9\n$DIMLUNIT\n70\n2\n9\n$DIMLWD\n70\n-2\n9\n$DIMLWE\n70\n-2\n9\n$DIMTMOVE\n70\n0\n9\n$DIMFXL\n40\n1.0\n9\n$DIMFXLON\n70\n0\n9\n$DIMJOGANG\n40\n0.785398163397\n9\n$DIMTFILL\n70\n0\n9\n$DIMTFILLCLR\n70\n0\n9\n$DIMARCSYM\n70\n0\n9\n$DIMLTYPE\n6\n\n9\n$DIMLTEX1\n6\n\n9\n$DIMLTEX2\n6\n\n9\n$LUNITS\n70\n2\n9\n$LUPREC\n70\n4\n9\n$SKETCHINC\n40\n1.0\n9\n$FILLETRAD\n40\n10.0\n9\n$AUNITS\n70\n0\n9\n$AUPREC\n70\n2\n9\n$MENU\n1\n.\n9\n$ELEVATION\n40\n0.0\n9\n$PELEVATION\n40\n0.0\n9\n$THICKNESS\n40\n0.0\n9\n$LIMCHECK\n70\n0\n9\n$CHAMFERA\n40\n0.0\n9\n$CHAMFERB\n40\n0.0\n9\n$CHAMFERC\n40\n0.0\n9\n$CHAMFERD\n40\n0.0\n9\n$SKPOLY\n70\n0\n9\n$TDCREATE\n40\n2461398.9766319445\n9\n$TDUCREATE\n40\n2458532.153996898\n9\n$TDUPDATE\n40\n2461398.9766319445\n9\n$TDUUPDATE\n40\n2458532.1544311\n9\n$TDINDWG\n40\n0.0\n9\n$TDUSRTIMER\n40\n0.0\n9\n$USRTIMER\n70\n1\n9\n$ANGBASE\n50\n0.0\n9\n$ANGDIR\n70\n0\n9\n$PDMODE\n70\n0\n9\n$PDSIZE\n40\n0.0\n9\n$PLINEWID\n40\n0.0\n9\n$SPLFRAME\n70\n0\n9\n$SPLINETYPE\n70\n6\n9\n$SPLINESEGS\n70\n8\n9\n$HANDSEED\n5\n__HANDSEED__\n9\n$SURFTAB1\n70\n6\n9\n$SURFTAB2\n70\n6\n9\n$SURFTYPE\n70\n6\n9\n$SURFU\n70\n6\n9\n$SURFV\n70\n6\n9\n$UCSBASE\n2\n\n9\n$UCSNAME\n2\n\n9\n$UCSORG\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$UCSXDIR\n10\n1.0\n20\n0.0\n30\n0.0\n9\n$UCSYDIR\n10\n0.0\n20\n1.0\n30\n0.0\n9\n$UCSORTHOREF\n2\n\n9\n$UCSORTHOVIEW\n70\n0\n9\n$UCSORGTOP\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$UCSORGBOTTOM\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$UCSORGLEFT\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$UCSORGRIGHT\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$UCSORGFRONT\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$UCSORGBACK\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSBASE\n2\n\n9\n$PUCSNAME\n2\n\n9\n$PUCSORG\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSXDIR\n10\n1.0\n20\n0.0\n30\n0.0\n9\n$PUCSYDIR\n10\n0.0\n20\n1.0\n30\n0.0\n9\n$PUCSORTHOREF\n2\n\n9\n$PUCSORTHOVIEW\n70\n0\n9\n$PUCSORGTOP\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSORGBOTTOM\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSORGLEFT\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSORGRIGHT\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSORGFRONT\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSORGBACK\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$USERI1\n70\n0\n9\n$USERI2\n70\n0\n9\n$USERI3\n70\n0\n9\n$USERI4\n70\n0\n9\n$USERI5\n70\n0\n9\n$USERR1\n40\n0.0\n9\n$USERR2\n40\n0.0\n9\n$USERR3\n40\n0.0\n9\n$USERR4\n40\n0.0\n9\n$USERR5\n40\n0.0\n9\n$WORLDVIEW\n70\n1\n9\n$SHADEDGE\n70\n3\n9\n$SHADEDIF\n70\n70\n9\n$TILEMODE\n70\n1\n9\n$MAXACTVP\n70\n64\n9\n$PINSBASE\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PLIMCHECK\n70\n0\n9\n$PEXTMIN\n10\n1e+20\n20\n1e+20\n30\n1e+20\n9\n$PEXTMAX\n10\n-1e+20\n20\n-1e+20\n30\n-1e+20\n9\n$PLIMMIN\n10\n0.0\n20\n0.0\n9\n$PLIMMAX\n10\n420.0\n20\n297.0\n9\n$UNITMODE\n70\n0\n9\n$VISRETAIN\n70\n1\n9\n$PLINEGEN\n70\n0\n9\n$PSLTSCALE\n70\n1\n9\n$TREEDEPTH\n70\n3020\n9\n$CMLSTYLE\n2\nStandard\n9\n$CMLJUST\n70\n0\n9\n$CMLSCALE\n40\n20.0\n9\n$PROXYGRAPHICS\n70\n1\n9\n$MEASUREMENT\n70\n1\n9\n$CELWEIGHT\n370\n-1\n9\n$ENDCAPS\n280\n0\n9\n$JOINSTYLE\n280\n0\n9\n$LWDISPLAY\n290\n0\n9\n$INSUNITS\n70\n6\n9\n$HYPERLINKBASE\n1\n\n9\n$STYLESHEET\n1\n\n9\n$XEDIT\n290\n1\n9\n$CEPSNTYPE\n380\n0\n9\n$PSTYLEMODE\n290\n1\n9\n$FINGERPRINTGUID\n2\n{11093BBF-320E-4689-A124-9956E9159D8D}\n9\n$VERSIONGUID\n2\n{24059D43-5358-4C3E-9F68-72C95C4C2F36}\n9\n$EXTNAMES\n290\n1\n9\n$PSVPSCALE\n40\n0.0\n9\n$OLESTARTUP\n290\n0\n9\n$SORTENTS\n280\n127\n9\n$INDEXCTL\n280\n0\n9\n$HIDETEXT\n280\n1\n9\n$XCLIPFRAME\n290\n1\n9\n$HALOGAP\n280\n0\n9\n$OBSCOLOR\n70\n257\n9\n$OBSLTYPE\n280\n0\n9\n$INTERSECTIONDISPLAY\n280\n0\n9\n$INTERSECTIONCOLOR\n70\n257\n9\n$DIMASSOC\n280\n2\n9\n$PROJECTNAME\n1\n\n9\n$CAMERADISPLAY\n290\n0\n9\n$LENSLENGTH\n40\n50.0\n9\n$CAMERAHEIGHT\n40\n0.0\n9\n$STEPSPERSEC\n40\n24.0\n9\n$STEPSIZE\n40\n100.0\n9\n$3DDWFPREC\n40\n2.0\n9\n$PSOLWIDTH\n40\n0.005\n9\n$PSOLHEIGHT\n40\n0.08\n9\n$LOFTANG1\n40\n1.570796326795\n9\n$LOFTANG2\n40\n1.570796326795\n9\n$LOFTMAG1\n40\n0.0\n9\n$LOFTMAG2\n40\n0.0\n9\n$LOFTPARAM\n70\n7\n9\n$LOFTNORMALS\n280\n1\n9\n$LATITUDE\n40\n37.795\n9\n$LONGITUDE\n40\n-122.394\n9\n$NORTHDIRECTION\n40\n0.0\n9\n$TIMEZONE\n70\n-8000\n9\n$LIGHTGLYPHDISPLAY\n280\n1\n9\n$TILEMODELIGHTSYNCH\n280\n1\n9\n$CMATERIAL\n347\n20\n9\n$SOLIDHIST\n280\n0\n9\n$SHOWHIST\n280\n1\n9\n$DWFFRAME\n280\n2\n9\n$DGNFRAME\n280\n2\n9\n$REALWORLDSCALE\n290\n1\n9\n$INTERFERECOLOR\n62\n256\n9\n$CSHADOW\n280\n0\n9\n$SHADOWPLANELOCATION\n40\n0.0\n0\nENDSEC\n0\nSECTION\n2\nCLASSES\n0\nCLASS\n1\nACDBDICTIONARYWDFLT\n2\nAcDbDictionaryWithDefault\n3\nObjectDBX Classes\n90\n0\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nSUN\n2\nAcDbSun\n3\nSCENEOE\n90\n1153\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nVISUALSTYLE\n2\nAcDbVisualStyle\n3\nObjectDBX Classes\n90\n4095\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nMATERIAL\n2\nAcDbMaterial\n3\nObjectDBX Classes\n90\n1153\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nSCALE\n2\nAcDbScale\n3\nObjectDBX Classes\n90\n1153\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nTABLESTYLE\n2\nAcDbTableStyle\n3\nObjectDBX Classes\n90\n4095\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nMLEADERSTYLE\n2\nAcDbMLeaderStyle\n3\nACDB_MLEADERSTYLE_CLASS\n90\n4095\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nDICTIONARYVAR\n2\nAcDbDictionaryVar\n3\nObjectDBX Classes\n90\n0\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nCELLSTYLEMAP\n2\nAcDbCellStyleMap\n3\nObjectDBX Classes\n90\n1152\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nMENTALRAYRENDERSETTINGS\n2\nAcDbMentalRayRenderSettings\n3\nSCENEOE\n90\n1024\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nACDBDETAILVIEWSTYLE\n2\nAcDbDetailViewStyle\n3\nObjectDBX Classes\n90\n1025\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nACDBSECTIONVIEWSTYLE\n2\nAcDbSectionViewStyle\n3\nObjectDBX Classes\n90\n1025\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nRASTERVARIABLES\n2\nAcDbRasterVariables\n3\nISM\n90\n0\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nLAYOUT\n2\nAcDbLayout\n3\nObjectDBX Classes\n90\n0\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nACDBPLACEHOLDER\n2\nAcDbPlaceHolder\n3\nObjectDBX Classes\n90\n0\n91\n0\n280\n0\n281\n0\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nVPORT\n5\n8\n330\n0\n100\nAcDbSymbolTable\n70\n1\n0\nVPORT\n5\n23\n330\n8\n100\nAcDbSymbolTableRecord\n100\nAcDbViewportTableRecord\n2\n*Active\n70\n0\n10\n0.0\n20\n0.0\n11\n1.0\n21\n1.0\n12\n0.0\n22\n0.0\n13\n0.0\n23\n0.0\n14\n0.5\n24\n0.5\n15\n0.5\n25\n0.5\n16\n0.0\n26\n0.0\n36\n1.0\n17\n0.0\n27\n0.0\n37\n0.0\n40\n1000.0\n41\n1.34\n42\n50.0\n43\n0.0\n44\n0.0\n50\n0.0\n51\n0.0\n71\n0\n72\n1000\n73\n1\n74\n3\n75\n0\n76\n0\n77\n0\n78\n0\n281\n0\n65\n0\n146\n0.0\n0\nENDTAB\n0\nTABLE\n2\nLTYPE\n5\n2\n330\n0\n100\nAcDbSymbolTable\n70\n3\n0\nLTYPE\n5\n24\n330\n2\n100\nAcDbSymbolTableRecord\n100\nAcDbLinetypeTableRecord\n2\nByBlock\n70\n0\n3\n\n72\n65\n73\n0\n40\n0.0\n0\nLTYPE\n5\n25\n330\n2\n100\nAcDbSymbolTableRecord\n100\nAcDbLinetypeTableRecord\n2\nByLayer\n70\n0\n3\n\n72\n65\n73\n0\n40\n0.0\n0\nLTYPE\n5\n26\n330\n2\n100\nAcDbSymbolTableRecord\n100\nAcDbLinetypeTableRecord\n2\nContinuous\n70\n0\n3\n\n72\n65\n73\n0\n40\n0.0\n0\nENDTAB\n0\nTABLE\n2\nLAYER\n5\n1\n330\n0\n100\nAcDbSymbolTable\n70\n__LAYERCOUNT__\n0\nLAYER\n5\n27\n330\n1\n100\nAcDbSymbolTableRecord\n100\nAcDbLayerTableRecord\n2\n0\n70\n0\n62\n7\n6\nContinuous\n370\n-3\n390\n13\n347\n21\n0\nLAYER\n5\n28\n330\n1\n100\nAcDbSymbolTableRecord\n100\nAcDbLayerTableRecord\n2\nDefpoints\n70\n0\n62\n7\n6\nContinuous\n290\n0\n370\n-3\n390\n13\n347\n21\n@@LAYER_RECORDS@@\n0\nENDTAB\n0\nTABLE\n2\nSTYLE\n5\n5\n330\n0\n100\nAcDbSymbolTable\n70\n__STYLECOUNT__\n0\nSTYLE\n5\n29\n330\n5\n100\nAcDbSymbolTableRecord\n100\nAcDbTextStyleTableRecord\n2\nStandard\n70\n0\n40\n0.0\n41\n1.0\n50\n0.0\n71\n0\n42\n2.5\n3\ntxt\n4\n\n@@STYLE_RECORDS@@\n0\nENDTAB\n0\nTABLE\n2\nVIEW\n5\n7\n330\n0\n100\nAcDbSymbolTable\n70\n0\n0\nENDTAB\n0\nTABLE\n2\nUCS\n5\n6\n330\n0\n100\nAcDbSymbolTable\n70\n0\n0\nENDTAB\n0\nTABLE\n2\nAPPID\n5\n3\n330\n0\n100\nAcDbSymbolTable\n70\n3\n0\nAPPID\n5\n2A\n330\n3\n100\nAcDbSymbolTableRecord\n100\nAcDbRegAppTableRecord\n2\nACAD\n70\n0\n0\nAPPID\n5\n2F\n330\n3\n100\nAcDbSymbolTableRecord\n100\nAcDbRegAppTableRecord\n2\nHATCHBACKGROUNDCOLOR\n70\n0\n0\nAPPID\n5\n30\n330\n3\n100\nAcDbSymbolTableRecord\n100\nAcDbRegAppTableRecord\n2\nEZDXF\n70\n0\n0\nENDTAB\n0\nTABLE\n2\nDIMSTYLE\n5\n4\n330\n0\n100\nAcDbSymbolTable\n70\n1\n100\nAcDbDimStyleTable\n0\nDIMSTYLE\n105\n2B\n330\n4\n100\nAcDbSymbolTableRecord\n100\nAcDbDimStyleTableRecord\n2\nStandard\n70\n0\n40\n1.0\n41\n2.5\n42\n0.625\n43\n3.75\n44\n1.25\n45\n0.0\n46\n0.0\n47\n0.0\n48\n0.0\n49\n2.5\n140\n2.5\n141\n2.5\n142\n0.0\n143\n0.03937007874\n144\n1.0\n145\n0.0\n146\n1.0\n147\n0.625\n148\n0.0\n69\n0\n70\n0\n71\n0\n72\n0\n73\n0\n74\n0\n75\n0\n76\n0\n77\n1\n78\n8\n79\n3\n170\n0\n171\n3\n172\n1\n173\n0\n174\n0\n175\n0\n176\n0\n177\n0\n178\n0\n179\n2\n271\n2\n272\n2\n273\n2\n274\n3\n275\n0\n276\n0\n277\n2\n278\n44\n279\n0\n280\n0\n281\n0\n282\n0\n283\n0\n284\n8\n285\n0\n286\n0\n288\n0\n289\n3\n290\n0\n371\n-2\n372\n-2\n0\nENDTAB\n0\nTABLE\n2\nBLOCK_RECORD\n5\n9\n330\n0\n100\nAcDbSymbolTable\n70\n__BLOCKRECCOUNT__\n0\nBLOCK_RECORD\n5\n17\n330\n9\n100\nAcDbSymbolTableRecord\n100\nAcDbBlockTableRecord\n2\n*Model_Space\n340\n1A\n70\n0\n280\n1\n281\n0\n0\nBLOCK_RECORD\n5\n1B\n330\n9\n100\nAcDbSymbolTableRecord\n100\nAcDbBlockTableRecord\n2\n*Paper_Space\n340\n1E\n70\n0\n280\n1\n281\n0\n@@BLOCK_RECORDS@@\n0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n5\n18\n330\n17\n100\nAcDbEntity\n8\n0\n100\nAcDbBlockBegin\n2\n*Model_Space\n70\n0\n10\n0.0\n20\n0.0\n30\n0.0\n3\n*Model_Space\n1\n\n0\nENDBLK\n5\n19\n330\n17\n100\nAcDbEntity\n8\n0\n100\nAcDbBlockEnd\n0\nBLOCK\n5\n1C\n330\n1B\n100\nAcDbEntity\n8\n0\n100\nAcDbBlockBegin\n2\n*Paper_Space\n70\n0\n10\n0.0\n20\n0.0\n30\n0.0\n3\n*Paper_Space\n1\n\n0\nENDBLK\n5\n1D\n330\n1B\n100\nAcDbEntity\n8\n0\n100\nAcDbBlockEnd\n@@BLOCK_DEFS@@\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n@@ENTITIES@@\n0\nENDSEC\n0\nSECTION\n2\nOBJECTS\n0\nDICTIONARY\n5\nA\n330\n0\n100\nAcDbDictionary\n281\n1\n3\nACAD_COLOR\n350\nB\n3\nACAD_GROUP\n350\nC\n3\nACAD_LAYOUT\n350\nD\n3\nACAD_MATERIAL\n350\nE\n3\nACAD_MLEADERSTYLE\n350\nF\n3\nACAD_MLINESTYLE\n350\n10\n3\nACAD_PLOTSETTINGS\n350\n11\n3\nACAD_PLOTSTYLENAME\n350\n12\n3\nACAD_SCALELIST\n350\n14\n3\nACAD_TABLESTYLE\n350\n15\n3\nACAD_VISUALSTYLE\n350\n16\n3\nEZDXF_META\n350\n2D\n0\nDICTIONARY\n5\nB\n330\nA\n100\nAcDbDictionary\n281\n1\n0\nDICTIONARY\n5\nC\n330\nA\n100\nAcDbDictionary\n281\n1\n0\nDICTIONARY\n5\nD\n330\nA\n100\nAcDbDictionary\n281\n1\n3\nModel\n350\n1A\n3\nLayout1\n350\n1E\n0\nDICTIONARY\n5\nE\n330\nA\n100\nAcDbDictionary\n281\n1\n3\nByBlock\n350\n1F\n3\nByLayer\n350\n20\n3\nGlobal\n350\n21\n0\nDICTIONARY\n5\nF\n330\nA\n100\nAcDbDictionary\n281\n1\n3\nStandard\n350\n2C\n0\nDICTIONARY\n5\n10\n330\nA\n100\nAcDbDictionary\n281\n1\n3\nStandard\n350\n22\n0\nDICTIONARY\n5\n11\n330\nA\n100\nAcDbDictionary\n281\n1\n0\nACDBDICTIONARYWDFLT\n5\n12\n330\nA\n100\nAcDbDictionary\n281\n1\n3\nNormal\n350\n13\n100\nAcDbDictionaryWithDefault\n340\n13\n0\nACDBPLACEHOLDER\n5\n13\n330\n12\n0\nDICTIONARY\n5\n14\n330\nA\n100\nAcDbDictionary\n281\n1\n0\nDICTIONARY\n5\n15\n330\nA\n100\nAcDbDictionary\n281\n1\n0\nDICTIONARY\n5\n16\n330\nA\n100\nAcDbDictionary\n281\n1\n0\nLAYOUT\n5\n1A\n330\nD\n100\nAcDbPlotSettings\n1\n\n4\nA3\n6\n\n40\n7.5\n41\n20.0\n42\n7.5\n43\n20.0\n44\n420.0\n45\n297.0\n46\n0.0\n47\n0.0\n48\n0.0\n49\n0.0\n140\n0.0\n141\n0.0\n142\n1.0\n143\n1.0\n70\n1024\n72\n1\n73\n0\n74\n5\n7\n\n75\n16\n76\n0\n77\n2\n78\n300\n147\n1.0\n148\n0.0\n149\n0.0\n100\nAcDbLayout\n1\nModel\n70\n1\n71\n0\n10\n0.0\n20\n0.0\n11\n420.0\n21\n297.0\n12\n0.0\n22\n0.0\n32\n0.0\n14\n1e+20\n24\n1e+20\n34\n1e+20\n15\n-1e+20\n25\n-1e+20\n35\n-1e+20\n146\n0.0\n13\n0.0\n23\n0.0\n33\n0.0\n16\n1.0\n26\n0.0\n36\n0.0\n17\n0.0\n27\n1.0\n37\n0.0\n76\n1\n330\n17\n0\nLAYOUT\n5\n1E\n330\nD\n100\nAcDbPlotSettings\n1\n\n4\nA3\n6\n\n40\n7.5\n41\n20.0\n42\n7.5\n43\n20.0\n44\n420.0\n45\n297.0\n46\n0.0\n47\n0.0\n48\n0.0\n49\n0.0\n140\n0.0\n141\n0.0\n142\n1.0\n143\n1.0\n70\n0\n72\n1\n73\n0\n74\n5\n7\n\n75\n16\n76\n0\n77\n2\n78\n300\n147\n1.0\n148\n0.0\n149\n0.0\n100\nAcDbLayout\n1\nLayout1\n70\n1\n71\n1\n10\n0.0\n20\n0.0\n11\n420.0\n21\n297.0\n12\n0.0\n22\n0.0\n32\n0.0\n14\n1e+20\n24\n1e+20\n34\n1e+20\n15\n-1e+20\n25\n-1e+20\n35\n-1e+20\n146\n0.0\n13\n0.0\n23\n0.0\n33\n0.0\n16\n1.0\n26\n0.0\n36\n0.0\n17\n0.0\n27\n1.0\n37\n0.0\n76\n1\n330\n1B\n0\nMATERIAL\n5\n1F\n102\n{ACAD_REACTORS\n330\nE\n102\n}\n330\nE\n100\nAcDbMaterial\n1\nByBlock\n2\n\n70\n0\n40\n1.0\n71\n1\n41\n1.0\n91\n-1023410177\n42\n1.0\n72\n1\n3\n\n73\n1\n74\n1\n75\n1\n44\n0.5\n73\n0\n45\n1.0\n46\n1.0\n77\n1\n4\n\n78\n1\n79\n1\n170\n1\n48\n1.0\n171\n1\n6\n\n172\n1\n173\n1\n174\n1\n140\n1.0\n141\n1.0\n175\n1\n7\n\n176\n1\n177\n1\n178\n1\n143\n1.0\n179\n1\n8\n\n270\n1\n271\n1\n272\n1\n145\n1.0\n146\n1.0\n273\n1\n9\n\n274\n1\n275\n1\n276\n1\n42\n1.0\n72\n1\n3\n\n73\n1\n74\n1\n75\n1\n94\n63\n0\nMATERIAL\n5\n20\n102\n{ACAD_REACTORS\n330\nE\n102\n}\n330\nE\n100\nAcDbMaterial\n1\nByLayer\n2\n\n70\n0\n40\n1.0\n71\n1\n41\n1.0\n91\n-1023410177\n42\n1.0\n72\n1\n3\n\n73\n1\n74\n1\n75\n1\n44\n0.5\n73\n0\n45\n1.0\n46\n1.0\n77\n1\n4\n\n78\n1\n79\n1\n170\n1\n48\n1.0\n171\n1\n6\n\n172\n1\n173\n1\n174\n1\n140\n1.0\n141\n1.0\n175\n1\n7\n\n176\n1\n177\n1\n178\n1\n143\n1.0\n179\n1\n8\n\n270\n1\n271\n1\n272\n1\n145\n1.0\n146\n1.0\n273\n1\n9\n\n274\n1\n275\n1\n276\n1\n42\n1.0\n72\n1\n3\n\n73\n1\n74\n1\n75\n1\n94\n63\n0\nMATERIAL\n5\n21\n102\n{ACAD_REACTORS\n330\nE\n102\n}\n330\nE\n100\nAcDbMaterial\n1\nGlobal\n2\n\n70\n0\n40\n1.0\n71\n1\n41\n1.0\n91\n-1023410177\n42\n1.0\n72\n1\n3\n\n73\n1\n74\n1\n75\n1\n44\n0.5\n73\n0\n45\n1.0\n46\n1.0\n77\n1\n4\n\n78\n1\n79\n1\n170\n1\n48\n1.0\n171\n1\n6\n\n172\n1\n173\n1\n174\n1\n140\n1.0\n141\n1.0\n175\n1\n7\n\n176\n1\n177\n1\n178\n1\n143\n1.0\n179\n1\n8\n\n270\n1\n271\n1\n272\n1\n145\n1.0\n146\n1.0\n273\n1\n9\n\n274\n1\n275\n1\n276\n1\n42\n1.0\n72\n1\n3\n\n73\n1\n74\n1\n75\n1\n94\n63\n0\nMLINESTYLE\n5\n22\n102\n{ACAD_REACTORS\n330\n10\n102\n}\n330\n10\n100\nAcDbMlineStyle\n2\nStandard\n70\n0\n3\n\n62\n256\n51\n90.0\n52\n90.0\n71\n2\n49\n0.5\n62\n256\n6\nBYLAYER\n49\n-0.5\n62\n256\n6\nBYLAYER\n0\nMLEADERSTYLE\n5\n2C\n102\n{ACAD_REACTORS\n330\nF\n102\n}\n330\nF\n100\nAcDbMLeaderStyle\n179\n2\n170\n2\n171\n1\n172\n0\n90\n2\n40\n0.0\n41\n0.0\n173\n1\n91\n-1056964608\n92\n-2\n290\n1\n42\n2.0\n291\n1\n43\n8.0\n3\nStandard\n44\n4.0\n300\n\n342\n29\n174\n1\n175\n1\n176\n0\n178\n1\n93\n-1056964608\n45\n4.0\n292\n0\n297\n0\n46\n4.0\n94\n-1056964608\n47\n1.0\n49\n1.0\n140\n1.0\n294\n1\n141\n0.0\n177\n0\n142\n1.0\n295\n0\n296\n0\n143\n3.75\n271\n0\n272\n9\n273\n9\n0\nDICTIONARY\n5\n2D\n330\nA\n100\nAcDbDictionary\n280\n1\n281\n1\n3\nCREATED_BY_EZDXF\n350\n2E\n3\nWRITTEN_BY_EZDXF\n350\n31\n0\nDICTIONARYVAR\n5\n2E\n330\n2D\n100\nDictionaryVariables\n280\n0\n1\n1.4.5 @ 2026-12-23T14:26:21.659473+00:00\n0\nDICTIONARYVAR\n5\n31\n330\n2D\n100\nDictionaryVariables\n280\n0\n1\n1.4.5 @ 2026-12-23T14:26:21.660197+00:00\n0\nENDSEC\n0\nEOF\n";

  function dxfLayerDefs() {
    var defs = [];
    defs.push({ name: NUMBER_STYLE.layer, aci: NUMBER_STYLE.aci, tc: NUMBER_STYLE.trueColor });
    defs.push({ name: TEXT_STYLE.layer, aci: TEXT_STYLE.aci, tc: TEXT_STYLE.trueColor });
    var order = ['link', 'drain', 'est-poly', 'new-poly'];
    for (var i = 0; i < order.length; i++) {
      var st = LINE_STYLES[order[i]];
      defs.push({ name: st.layer, aci: st.aci, tc: null });
    }
    for (var s = 0; s < Symbols.SYMBOLS.length; s++) {
      var sym = Symbols.SYMBOLS[s];
      defs.push({ name: sym.layer, aci: sym.aci, tc: null });
    }
    return defs;
  }
  function dxfTemplateReplace(tpl, marker, value) {
    return tpl.split(marker).join(value);
  }
  function buildDXF() {
    var hnext = 0x100;
    function nh() { return (hnext++).toString(16).toUpperCase(); }
    function p(c, v) { return String(c).padStart(3, ' ') + '\n' + String(v) + '\n'; }
    function nf(v) {
      if (!isFinite(v)) return '0';
      var r = Math.round(v * 1e6) / 1e6;
      if (r === 0) return '0';
      return String(r);
    }
    function oneLine(s) { return String(s == null ? '' : s).replace(/[\r\n]+/g, ' '); }

    var layers = dxfLayerDefs();
    var layerRec = '';
    for (var i = 0; i < layers.length; i++) {
      var L = layers[i];
      layerRec += p(0, 'LAYER') + p(5, nh()) + p(330, '1') +
        p(100, 'AcDbSymbolTableRecord') + p(100, 'AcDbLayerTableRecord') +
        p(2, L.name) + p(70, 0) + p(62, L.aci);
      if (L.tc != null) layerRec += p(420, L.tc);
      layerRec += p(6, 'Continuous') + p(370, -3) + p(390, '13') + p(347, '21');
    }

    var styleRec = p(0, 'STYLE') + p(5, nh()) + p(330, '5') +
      p(100, 'AcDbSymbolTableRecord') + p(100, 'AcDbTextStyleTableRecord') +
      p(2, '배수설비') + p(70, 0) + p(40, 0.0) + p(41, 1.0) + p(50, 0.0) +
      p(71, 0) + p(42, TEXT_STYLE.size) + p(3, 'H2HDRM.TTF') + p(4, '');

    // blocks: block record + block definition for all 8 symbols
    var blockRecs = '';
    var blockDefs = '';
    for (var s = 0; s < Symbols.SYMBOLS.length; s++) {
      var sym = Symbols.SYMBOLS[s];
      var brecH = nh();
      blockRecs += p(0, 'BLOCK_RECORD') + p(5, brecH) + p(330, '9') +
        p(100, 'AcDbSymbolTableRecord') + p(100, 'AcDbBlockTableRecord') +
        p(2, sym.layer) + p(340, '0') + p(70, 0) + p(280, 1) + p(281, 0);
      blockDefs += p(0, 'BLOCK') + p(5, nh()) + p(330, brecH) +
        p(100, 'AcDbEntity') + p(8, '0') + p(100, 'AcDbBlockBegin') +
        p(2, sym.layer) + p(70, 0) + p(10, 0) + p(20, 0) + p(30, 0) +
        p(3, sym.layer) + p(1, '');
      var prims = Symbols.dxfBlockPrims(sym.id);
      for (var bi = 0; bi < prims.length; bi++) {
        var pr = prims[bi];
        if (pr.t === 'circle') {
          blockDefs += p(0, 'CIRCLE') + p(5, nh()) + p(330, brecH) +
            p(100, 'AcDbEntity') + p(8, '0') + p(100, 'AcDbCircle') +
            p(10, nf(pr.cx)) + p(20, nf(pr.cy)) + p(30, 0) + p(40, nf(pr.r));
        } else if (pr.t === 'line') {
          blockDefs += p(0, 'LINE') + p(5, nh()) + p(330, brecH) +
            p(100, 'AcDbEntity') + p(8, '0') + p(100, 'AcDbLine') +
            p(10, nf(pr.x1)) + p(20, nf(pr.y1)) + p(30, 0) +
            p(11, nf(pr.x2)) + p(21, nf(pr.y2)) + p(31, 0);
        } else if (pr.t === 'poly') {
          blockDefs += p(0, 'LWPOLYLINE') + p(5, nh()) + p(330, brecH) +
            p(100, 'AcDbEntity') + p(8, '0') + p(100, 'AcDbPolyline') +
            p(90, pr.pts.length) + p(70, pr.closed ? 1 : 0);
          for (var vi = 0; vi < pr.pts.length; vi++) {
            blockDefs += p(10, nf(pr.pts[vi][0])) + p(20, nf(pr.pts[vi][1]));
          }
        } else if (pr.t === 'solid') {
          var sp = pr.pts;
          var order4 = sp.length >= 4 ? [sp[0], sp[1], sp[3], sp[2]] : sp;
          blockDefs += p(0, 'SOLID') + p(5, nh()) + p(330, brecH) +
            p(100, 'AcDbEntity') + p(8, '0') + p(100, 'AcDbTrace');
          var codes = ['10', '11', '12', '13'];
          for (var si = 0; si < order4.length && si < 4; si++) {
            blockDefs += p(codes[si], nf(order4[si][0])) +
              p(String(parseInt(codes[si], 10) + 10), nf(order4[si][1])) + p(String(parseInt(codes[si], 10) + 20), 0);
          }
        }
      }
      blockDefs += p(0, 'ENDBLK') + p(5, nh()) + p(330, brecH) +
        p(100, 'AcDbEntity') + p(8, '0') + p(100, 'AcDbBlockEnd');
    }

    // entities for annotations on current page (CAD y-up: cadY = pageH - y)
    var ents = '';
    var pageAnns = annotations.filter(function (a) { return a.page === pageNum; });
    for (var k = 0; k < pageAnns.length; k++) {
      var a = pageAnns[k];
      if (a.type === 'symbol') {
        var sym = symById(a.sym);
        if (!sym) continue;
        var rotDeg = (-(a.rot || 0) * 180 / Math.PI) % 360;
        if (rotDeg < 0) rotDeg += 360;
        ents += p(0, 'INSERT') + p(5, nh()) + p(330, '17') +
          p(100, 'AcDbEntity') + p(8, sym.layer) + p(100, 'AcDbBlockReference') +
          p(2, sym.layer) + p(10, nf(a.cx)) + p(20, nf(pageH - a.cy)) + p(30, 0) +
          p(50, nf(rotDeg));
      } else if (a.type === 'polyline' || a.type === 'pen') {
        var kind = a.kind || (a.type === 'pen' ? 'est-pen' : 'est-poly');
        var st = lineStyle(kind) || lineStyle('est-poly');
        var pts;
        if (a.type === 'polyline') {
          pts = effectivePts(a);
        } else {
          var tol = Math.max((a.width || 0.3) * 0.1, 0.05);
          pts = simplifyPts(a.pts, tol);
          if (pts.length === 1) pts = [pts[0], [pts[0][0] + 0.02, pts[0][1] + 0.02]];
        }
        if (!pts.length) continue;
        ents += p(0, 'LWPOLYLINE') + p(5, nh()) + p(330, '17') +
          p(100, 'AcDbEntity') + p(8, st.layer) + p(100, 'AcDbPolyline') +
          p(90, pts.length) + p(70, 0) + p(43, nf(st.dxfWidth));
        for (var pi = 0; pi < pts.length; pi++) {
          ents += p(10, nf(pts[pi][0])) + p(20, nf(pageH - pts[pi][1]));
        }
      } else if (a.type === 'number') {
        var bx = a.x, by = pageH - a.y;
        ents += p(0, 'TEXT') + p(5, nh()) + p(330, '17') +
          p(100, 'AcDbEntity') + p(8, NUMBER_STYLE.layer) + p(420, NUMBER_STYLE.trueColor) +
          p(100, 'AcDbText') + p(10, nf(bx)) + p(20, nf(by)) + p(30, 0) +
          p(40, nf(NUMBER_STYLE.size)) + p(1, oneLine(a.text)) + p(7, '배수설비') +
          p(72, 1) + p(11, nf(bx)) + p(21, nf(by)) + p(31, 0) +
          p(100, 'AcDbText') + p(73, 2);
      } else if (a.type === 'text') {
        var box = getTextBox(a, pageW, pageH);
        var tx = box.x + box.pad, ty = pageH - (box.y + box.pad);
        ents += p(0, 'TEXT') + p(5, nh()) + p(330, '17') +
          p(100, 'AcDbEntity') + p(8, TEXT_STYLE.layer) + p(420, TEXT_STYLE.trueColor) +
          p(100, 'AcDbText') + p(10, nf(tx)) + p(20, nf(ty)) + p(30, 0) +
          p(40, nf(TEXT_STYLE.size)) + p(1, oneLine(a.text)) + p(7, '배수설비') +
          p(11, nf(tx)) + p(21, nf(ty)) + p(31, 0) +
          p(100, 'AcDbText') + p(73, 3);
      }
    }

    var hseed = (hnext + 1).toString(16).toUpperCase();
    var out = DXF_TEMPLATE;
    out = dxfTemplateReplace(out, '__HANDSEED__', hseed);
    out = dxfTemplateReplace(out, '__EXTMAX_X__', nf(pageW));
    out = dxfTemplateReplace(out, '__EXTMAX_Y__', nf(pageH));
    out = dxfTemplateReplace(out, '__LAYERCOUNT__', String(2 + layers.length));
    out = dxfTemplateReplace(out, '__STYLECOUNT__', '2');
    out = dxfTemplateReplace(out, '__BLOCKRECCOUNT__', String(2 + Symbols.SYMBOLS.length));
    out = dxfTemplateReplace(out, '@@LAYER_RECORDS@@\n', layerRec);
    out = dxfTemplateReplace(out, '@@STYLE_RECORDS@@\n', styleRec);
    out = dxfTemplateReplace(out, '@@BLOCK_RECORDS@@\n', blockRecs);
    out = dxfTemplateReplace(out, '@@BLOCK_DEFS@@\n', blockDefs);
    out = dxfTemplateReplace(out, '@@ENTITIES@@\n', ents);
    return out;
  }

  function exportDxf() {
    if (!pdfJsDoc) return;
    setBusy(true, 'DXF 저장 중…');
    try {
      var dxf = buildDXF();
      var blob = new Blob([dxf], { type: 'application/dxf' });
      var fname = (pdfName || 'drawing').replace(/\.pdf$/i, '') + '_마킹_' + timestampName() + '.dxf';
      downloadBlob(blob, fname);
      toast('DXF 저장 완료');
    } catch (err) {
      console.error(err);
      showInfo('저장 실패', 'DXF로 저장하지 못했어요: ' + (err && err.message ? err.message : err));
    } finally {
      setBusy(false);
    }
  }

  // ── 리사이즈 ───────────────────────────────────────────────────────────
  var resizeTimer = null;
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      if (!pdfJsDoc) { draw(); return; }
      if (!fitted) fitView();
      clampView();
      draw();
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { scheduleSharpen(SHARPEN_DELAY); }, 80);
    }).observe(stage);
  } else {
    window.addEventListener('resize', function () {
      if (pdfJsDoc) { clampView(); draw(); scheduleSharpen(SHARPEN_DELAY); }
    });
  }

  // ── 초기화 ─────────────────────────────────────────────────────────────
  loadStyle();
  buildTray();
  buildTextPresets();
  buildStyleUI();
  stage.dataset.tool = 'numbering';
  toolbar.classList.add('disabled');
  updatePenMenu();
  draw();

  // 서비스 워커 (오프라인)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function (e) { console.warn('SW 등록 실패', e); });
    });
  }

  // (테스트/디버그용) 내부 상태 읽기 전용 노출
  window.__pdfmark = {
    getAnnotations: function () { return JSON.parse(JSON.stringify(annotations)); },
    getView: function () { return { pageW: pageW, pageH: pageH, pageNum: pageNum, scale: view.scale, tx: view.tx, ty: view.ty }; },
    getTool: function () { return tool; },
    getDraft: function () { return draftPoly ? JSON.parse(JSON.stringify(draftPoly)) : null; },
    getState: function () {
      return {
        tool: tool, penMode: penMode, symbol: Symbols.SYMBOLS[currentSymbol].id,
        numbering: { next: numbering.next, lastPlaced: numbering.lastPlaced },
        rotating: !!(rotating && findAnnByUid(rotating.uid)),
        baseReady: !!baseLayer, detailCount: detailCache.length, sharp: isViewportSharp(),
        busy: busyCount, penMenuHidden: penMenu.hidden, trayHidden: symbolTray.hidden,
        textModalHidden: textModal.hidden, numberModalHidden: numberModal.hidden, saveModalHidden: saveModal.hidden
      };
    },
    getPerf: function () {
      return {
        detailRenders: perf.detailRenders, detailMs: perf.detailMs.slice(),
        baseMs: perf.baseMs, cancelled: perf.cancelled,
        cache: detailCache.map(function (b) { return { view: b.view, padX: b.padX, padY: b.padY, ms: b.ms, page: b.page }; })
      };
    },
    isSharp: isViewportSharp,
    isBaseCovered: baseCoversViewport,
    effectivePts: function (a) { return effectivePts(a); },
    trimPolylinePts: trimPolylinePts,
    rayExit: Symbols.rayExit,
    buildDXF: buildDXF,
    exportPdf: exportPdf,
    exportDxf: exportDxf,
    forceSharpen: sharpenNow,
    toPage: toPage,
    _snap: function () { return isViewportSharp() ? { scale: view.scale, tx: view.tx, ty: view.ty } : null; },
    setTool: setTool
  };
})();
