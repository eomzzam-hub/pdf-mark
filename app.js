/* app.js — 현장용 PDF 마킹 PWA (100% client-side)
 * PDF.js 로 도면을 보고, 캔버스에 주석을 얹고, pdf-lib 로 원본 벡터를 유지한 채 저장.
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
  var toastEl = $('#toast');
  var busyEl = $('#busy');
  var busyText = $('#busyText');
  var textModal = $('#textModal');
  var textInput = $('#textInput');
  var textBg = $('#textBg');
  var textOk = $('#textOk');
  var textCancel = $('#textCancel');
  var modalFontSeg = $('#modalFontSeg');
  var infoModal = $('#infoModal');
  var infoTitle = $('#infoTitle');
  var infoBody = $('#infoBody');
  var infoOk = $('#infoOk');
  var infoCancel = $('#infoCancel');
  var modalFontVal = $('#modalFontVal');
  var sizeUI = {
    sym:  { range: $('#symRange'),  val: $('#symVal'),  chips: $('#symChips') },
    lw:   { range: $('#lwRange'),   val: $('#lwVal'),   chips: $('#lwChips') },
    font: { range: $('#fontRange'), val: $('#fontVal'), chips: $('#fontChips') }
  };

  // 실제 도면(pt) 기준 크기 — 기본값은 후영리 도면 CAD 심볼(0.4~0.9pt)에 맞춘 실척
  var STYLE_RANGES = {
    sym:  { min: 0.3, max: 40 },
    lw:   { min: 0.08, max: 8 },
    font: { min: 0.5, max: 30 }
  };
  var QUICK_SIZE = {
    sym:  [0.5, 1, 2, 5],
    lw:   [0.15, 0.3, 0.8, 2],
    font: [0.8, 1.5, 3, 8]
  };

  // ── 상태 ───────────────────────────────────────────────────────────────
  var DPR_CAP = 3;
  function dpr() { return Math.min(window.devicePixelRatio || 1, DPR_CAP); }

  var pdfBytes = null;        // 원본 PDF (저장용, 건드리지 않음)
  var pdfJsDoc = null;        // PDF.js document
  var pdfName = '';
  var pdfSize = 0;
  var numPages = 0;
  var pageNum = 1;
  var pageProxy = null;       // 현재 페이지 (PDF.js)
  var pageW = 0, pageH = 0;   // 현재 페이지 크기 (pt, scale 1)

  var view = { scale: 1, tx: 0, ty: 0 };
  var snapshot = null;        // {canvas, view} 마지막으로 선명하게 렌더된 도면 비트맵
  var renderTask = null;
  var renderToken = 0;
  var renderTimer = null;
  var fitted = false;

  var annotations = [];       // 전체 주석 (모든 페이지)
  var history = [];           // undo 스냅샷 (JSON 문자열)
  var tool = 'hand';
  var currentSymbol = 0;
  var style = { color: 0, lw: 0.3, sym: 1.2, font: 1.6 }; // 단위: pt
  var draftPoly = null;       // {page, pts:[[x,y]..], hover:{x,y}|null}
  var activeDraw = null;      // 펜으로 그리고 있는 중인 주석
  var pendingText = null;     // 글자 모달 위치
  var busyCount = 0;

  // 포인터/제스처
  var pointers = new Map();
  var gesture = null;
  var single = null;
  var suppressSingle = false;

  // ── 유틸 ───────────────────────────────────────────────────────────────
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function colorHex() { return COLORS[style.color].hex; }
  function symSize() { return style.sym; }
  function lwSize() { return style.lw; }
  function fontSize() { return style.font; }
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
      // v1 (0/1/2 단계)은 pt 실척 기본값으로 새로 시작한다.
      if (s && s.v === 2) {
        if (typeof s.color === 'number') style.color = clamp(s.color | 0, 0, COLORS.length - 1);
        if (typeof s.sym === 'number') style.sym = snapPt('sym', s.sym);
        if (typeof s.lw === 'number') style.lw = snapPt('lw', s.lw);
        if (typeof s.font === 'number') style.font = snapPt('font', s.font);
      }
    } catch (e) {}
  }
  function saveStyle() {
    try { localStorage.setItem('pdfmark:style', JSON.stringify({ v: 2, color: style.color, sym: style.sym, lw: style.lw, font: style.font })); } catch (e) {}
  }

  // ── 화면 크기 & 뷰 변환 ────────────────────────────────────────────────
  function cssSize() { return { w: canvas.clientWidth || stage.clientWidth, h: canvas.clientHeight || stage.clientHeight }; }
  function fitScale() {
    var s = cssSize();
    if (!pageW || !pageH) return 1;
    return Math.min(s.w / pageW, s.h / pageH);
  }
  function minScale() { return fitScale() * 0.9; }
  // 1pt 심볼이 화면에서 약 120px로 보일 만큼 깊게 확대 (실척 도면용)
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

  // ── 그리기 ─────────────────────────────────────────────────────────────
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
      if (snapshot) {
        var sc = view.scale / snapshot.view.scale;
        var dx = d * (view.tx - snapshot.view.tx * sc);
        var dy = d * (view.ty - snapshot.view.ty * sc);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.setTransform(sc, 0, 0, sc, dx, dy);
        ctx.drawImage(snapshot.canvas, 0, 0);
      } else {
        ctx.setTransform(d * view.scale, 0, 0, d * view.scale, d * view.tx, d * view.ty);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, pageW, pageH);
      }

      // 페이지 좌표계로 전환 (1 unit = 1 pt at scale 1)
      ctx.setTransform(d * view.scale, 0, 0, d * view.scale, d * view.tx, d * view.ty);

      for (var i = 0; i < annotations.length; i++) {
        var a = annotations[i];
        if (a.page === pageNum) drawAnnotation(ctx, a);
      }
      if (draftPoly && draftPoly.page === pageNum) drawDraftPoly(ctx);
      if (activeDraw && activeDraw.page === pageNum) drawPenStroke(ctx, activeDraw);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function drawAnnotation(ctx, a) {
    if (a.type === 'symbol') { Symbols.drawOnCanvas(ctx, a); }
    else if (a.type === 'polyline') { strokePolyline(ctx, a.pts, a.color, a.width, false); }
    else if (a.type === 'pen') { drawPenStroke(ctx, a); }
    else if (a.type === 'text') { drawTextPreview(ctx, a); }
  }

  function strokePolyline(ctx, pts, color, width, close) {
    if (!pts || !pts.length) return;
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    if (close) ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  function drawPenStroke(ctx, a) {
    var p = a.pts;
    if (!p || !p.length) return;
    ctx.save();
    ctx.strokeStyle = a.color; ctx.fillStyle = a.color; ctx.lineWidth = a.width;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (p.length < 2) {
      ctx.beginPath(); ctx.arc(p[0][0], p[0][1], a.width / 2, 0, Math.PI * 2); ctx.fill();
    } else if (p.length === 2) {
      ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]); ctx.lineTo(p[1][0], p[1][1]); ctx.stroke();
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

  function drawDraftPoly(ctx) {
    var pts = draftPoly.pts;
    if (!pts.length) return;
    var col = colorHex(), lw = lwSize();
    // 작성 중 선·꼭짓점은 화면 픽셀 기준(최소 1.6px)으로 그려 아무 배율에서도 보이게
    var scrLw = Math.max(lw * view.scale, 1.6) / view.scale;
    ctx.save();
    // 확정된 꼭짓점까지 이어진 선 (실선)
    if (pts.length > 1) {
      ctx.strokeStyle = col; ctx.lineWidth = scrLw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    }
    // 꼭짓점 표시 (화면 기준 고정 크기, 선 굵기에 묻히지 않게 최소 크기 보장)
    var r = Math.max(7, Math.min(15, lw * view.scale * 0.5 + 4)) / view.scale;
    var rw = 2.2 / view.scale;
    for (var k = 0; k < pts.length; k++) {
      ctx.beginPath();
      ctx.arc(pts[k][0], pts[k][1], r, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff'; ctx.fill();
      ctx.lineWidth = rw; ctx.strokeStyle = col; ctx.stroke();
    }
    // 고무줄(러버밴드) 미리보기 선 — 마지막 꼭짓점 → 현재 마우스/손가락 위치 (AutoCAD PLINE 스타일)
    if (draftPoly.hover) {
      var last = pts[pts.length - 1];
      var hx = draftPoly.hover.x, hy = draftPoly.hover.y;
      // 화면 기준 최소 2px, 점선 + 살짝 투명하게 그려 확정 선과 확실히 구분
      var bandLw = Math.max(lw * view.scale, 2.0) / view.scale;
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = col; ctx.lineWidth = bandLw; ctx.lineCap = 'butt';
      ctx.setLineDash([9 / view.scale, 6 / view.scale]);
      ctx.beginPath();
      ctx.moveTo(last[0], last[1]);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.restore();
      // 조준점: 십자선 + 고리 (손가락에 가려져도 보이게 흰 테두리를 먼저 깔고 그림)
      var ring = 12 / view.scale, arm = 19 / view.scale;
      ctx.save();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4.5 / view.scale; ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.arc(hx, hy, ring, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(hx - arm, hy); ctx.lineTo(hx + arm, hy);
      ctx.moveTo(hx, hy - arm); ctx.lineTo(hx, hy + arm);
      ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = 1.8 / view.scale; ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(hx, hy, ring, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(hx - arm, hy); ctx.lineTo(hx + arm, hy);
      ctx.moveTo(hx, hy - arm); ctx.lineTo(hx, hy + arm);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(hx, hy, 2.4 / view.scale, 0, Math.PI * 2);
      ctx.fillStyle = col; ctx.fill();
      ctx.restore();
    }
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
  function drawTextPreview(ctx, a) {
    var b = getTextBox(a);
    ctx.save();
    if (a.bg) {
      ctx.fillStyle = '#ffffff';
      roundRectPath(ctx, b.x, b.y, b.w, b.h, a.size * 0.18);
      ctx.fill();
    }
    ctx.fillStyle = a.color;
    ctx.font = fontString(a.size);
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    for (var i = 0; i < b.lines.length; i++) {
      ctx.fillText(b.lines[i], b.x + b.pad, b.y + b.pad + i * b.lineH);
    }
    ctx.restore();
  }

  // ── PDF 렌더링 ─────────────────────────────────────────────────────────
  function scheduleRender(delay) {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(function () { renderPdf(); }, delay == null ? 90 : delay);
  }

  function renderPdf() {
    if (!pageProxy || !pageW) return Promise.resolve();
    var token = ++renderToken;
    if (renderTask) { try { renderTask.cancel(); } catch (e) {} renderTask = null; }

    var s = cssSize();
    var cw = Math.round(s.w * dpr()), ch = Math.round(s.h * dpr());
    if (cw < 2 || ch < 2) return Promise.resolve();

    var off = document.createElement('canvas');
    off.width = cw; off.height = ch;
    var octx = off.getContext('2d', { alpha: false });
    octx.fillStyle = '#ffffff';
    octx.fillRect(0, 0, cw, ch);

    var d = dpr();
    var vp = pageProxy.getViewport({ scale: view.scale * d });
    var transform = [1, 0, 0, 1, view.tx * d, view.ty * d];
    var snapView = { scale: view.scale, tx: view.tx, ty: view.ty };

    return new Promise(function (resolve) {
      var task;
      try {
        task = pageProxy.render({ canvasContext: octx, viewport: vp, transform: transform, background: '#ffffff' });
      } catch (e) {
        console.warn('render error', e); resolve(); return;
      }
      renderTask = task;
      task.promise.then(function () {
        if (renderTask === task) renderTask = null;
        if (token !== renderToken) { resolve(); return; }
        snapshot = { canvas: off, view: snapView };
        draw();
        resolve();
      }, function (err) {
        if (renderTask === task) renderTask = null;
        if (err && err.name === 'RenderingCancelledException') { resolve(); return; }
        console.warn('render failed', err);
        resolve();
      });
    });
  }
  function renderNow() { clearTimeout(renderTimer); return renderPdf(); }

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
    annotations = []; history = []; draftPoly = null; activeDraw = null; single = null; gesture = null;
    snapshot = null; pageProxy = null; pageW = 0; pageH = 0; fitted = false;
    updateUndoBtn();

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
      renderNow();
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
      draftPoly = null; activeDraw = null; single = null;
      updatePolyBar();
      snapshot = null;
      pageSelect.value = String(n);
      draw();
      return renderNow();
    });
  }

  pageSelect.addEventListener('change', function () {
    var n = parseInt(pageSelect.value, 10) || 1;
    if (n === pageNum) return;
    pageNum = n;
    draftPoly = null; hideStylePopover(); updatePolyBar();
    setBusy(true, '쪽 불러오는 중…');
    loadPage(n).then(function () { setBusy(false); autosave(); });
  });

  // ── 자동 저장 ──────────────────────────────────────────────────────────
  function storageKey() { return 'pdfmark:v1|' + pdfName + '|' + pdfSize; }
  var saveTimer = null;
  function autosave() {
    if (!pdfName) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try {
        localStorage.setItem(storageKey(), JSON.stringify({ v: 1, annotations: annotations, page: pageNum, savedAt: Date.now() }));
      } catch (e) { /* 저장 공간 부족 등은 조용히 무시 */ }
    }, 120);
  }
  function restoreAutosave() {
    try {
      var raw = localStorage.getItem(storageKey());
      if (!raw) return;
      var data = JSON.parse(raw);
      if (data && Array.isArray(data.annotations) && data.annotations.length) {
        annotations = data.annotations;
        if (data.page && data.page >= 1 && data.page <= numPages) {
          pageNum = data.page;
          pageSelect.value = String(pageNum);
          loadPage(pageNum).then(function () { draw(); renderNow(); });
        }
        toast('이전에 그린 내용 ' + annotations.length + '개를 불러왔어요');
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
    activeDraw = null; single = null;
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
      b.innerHTML = '<span class="tnum">' + sym.num + '</span>' + Symbols.svgFor(sym.id, 46);
      b.addEventListener('click', function () {
        currentSymbol = idx;
        Array.prototype.forEach.call(trayItems.children, function (el, i) { el.classList.toggle('on', i === idx); });
        vibrate(8);
      });
      trayItems.appendChild(b);
    });
  }

  // ── 도구 전환 ──────────────────────────────────────────────────────────
  function setTool(name) {
    if (tool === name) return;
    if (tool === 'polyline' && draftPoly) { draftPoly = null; updatePolyBar(); }
    if (single && single.mode === 'pen') finishPen(single.ann);
    single = null; activeDraw = null;
    tool = name;
    stage.dataset.tool = name;
    Array.prototype.forEach.call(document.querySelectorAll('#toolbar .tool'), function (b) {
      b.classList.toggle('active', b.dataset.tool === name);
    });
    symbolTray.hidden = !(name === 'symbol' && !!pdfJsDoc);
    hideStylePopover();
    updatePolyBar();
    draw();
  }
  Array.prototype.forEach.call(document.querySelectorAll('#toolbar .tool'), function (b) {
    b.addEventListener('click', function () { setTool(b.dataset.tool); });
  });

  function updatePolyBar() {
    var show = tool === 'polyline' && draftPoly && draftPoly.pts.length > 0;
    polyBar.hidden = !show;
    if (show) {
      polyUndoBtn.disabled = draftPoly.pts.length === 0;
      polyDoneBtn.disabled = draftPoly.pts.length < 2;
    }
  }
  polyUndoBtn.addEventListener('click', function () {
    if (!draftPoly) return;
    draftPoly.pts.pop();
    if (!draftPoly.pts.length) draftPoly = null;
    updatePolyBar(); draw();
  });
  polyCancelBtn.addEventListener('click', function () {
    draftPoly = null; updatePolyBar(); draw();
  });
  polyDoneBtn.addEventListener('click', finishPoly);

  function addPolyPoint(p) {
    if (!draftPoly || draftPoly.page !== pageNum) draftPoly = { page: pageNum, pts: [], hover: null };
    var pts = draftPoly.pts;
    if (pts.length) {
      var last = pts[pts.length - 1];
      if (Math.hypot(p.x - last[0], p.y - last[1]) * view.scale < 8) return;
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
      type: 'polyline', page: draftPoly.page, pts: draftPoly.pts.slice(),
      color: colorHex(), width: lwSize()
    });
    draftPoly = null;
    updatePolyBar();
    commit();
  }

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
    Array.prototype.forEach.call(modalFontSeg.querySelectorAll('button'), function (b) {
      b.addEventListener('click', function () {
        var f = b.dataset.dir === '-' ? 0.8 : 1.25;
        style.font = snapPt('font', style.font * f);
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
    if (modalFontVal) modalFontVal.textContent = fmtPt(style.font) + ' pt';
  }
  $('#clearAllBtn').addEventListener('click', function () {
    if (!annotations.length && !draftPoly) { hideStylePopover(); toast('그린 내용이 없어요'); return; }
    showInfo('모두 지우기', '이 도면에 그린 내용을 모두 지울까요?', function () {
      pushHistory();
      annotations = []; draftPoly = null; activeDraw = null;
      updatePolyBar(); hideStylePopover(); commit();
      toast('모두 지웠어요');
    });
    // 보이기 상태 정리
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

  // ── 글자 모달 ──────────────────────────────────────────────────────────
  function openTextModal(p) {
    pendingText = p;
    textInput.value = '';
    textBg.checked = true;
    syncStyleUI();
    textModal.hidden = false;
    setTimeout(function () { try { textInput.focus(); } catch (e) {} }, 60);
  }
  function closeTextModal() { textModal.hidden = true; pendingText = null; }
  textCancel.addEventListener('click', closeTextModal);
  textOk.addEventListener('click', function () {
    var t = textInput.value.trim();
    if (!t) { closeTextModal(); return; }
    if (pendingText) {
      pushHistory();
      annotations.push({
        type: 'text', page: pageNum, x: pendingText.x, y: pendingText.y,
        text: t, size: fontSize(), bg: textBg.checked, color: colorHex()
      });
      commit();
      vibrate(10);
    }
    closeTextModal();
  });
  textInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); textOk.click(); }
  });
  textModal.addEventListener('click', function (e) { if (e.target === textModal) closeTextModal(); });
  infoModal.addEventListener('click', function (e) { if (e.target === infoModal) { infoModal.hidden = true; infoConfirm = null; } });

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
  function hitTest(px, py) {
    // 화면 24px 반경을 페이지(pt) 단위로 환산 — 1pt 심볼·0.3pt 선도 손가락으로 쉽게 집힘
    var tol = 24 / view.scale;
    var best = null, bestD = tol;
    for (var i = annotations.length - 1; i >= 0; i--) {
      var a = annotations[i];
      if (a.page !== pageNum) continue;
      var d = Infinity;
      if (a.type === 'symbol') {
        d = Math.max(0, Math.hypot(px - a.cx, py - a.cy) - a.size * 0.5);
      } else if (a.type === 'text') {
        d = distToBox(px, py, getTextBox(a));
      } else if (a.type === 'polyline' || a.type === 'pen') {
        d = Math.max(0, distToPolyline(px, py, a.pts) - a.width / 2);
      }
      if (d < bestD) { bestD = d; best = a; }
    }
    return best;
  }
  function deleteAnnotation(a) {
    var i = annotations.indexOf(a);
    if (i < 0) return;
    pushHistory();
    annotations.splice(i, 1);
    commit();
    vibrate(12);
    toast('지웠어요 · 되돌리기 가능');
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
    draw();
    scheduleRender(180);
  }

  function cancelSingle() {
    if (!single) return;
    if (single.mode === 'pen') { finishPen(single.ann); }
    else if (single.mode === 'erase' && single.hit) {
      if (single.moved) commit(); else draw();
    } else if (single.mode === 'tap' && single.tool === 'polyline' && draftPoly) {
      draftPoly.hover = null; draw();
    }
    single = null; activeDraw = null;
  }

  function startSingle(e, pos) {
    var page = toPage(pos);
    var ptype = (e && e.pointerType) || 'mouse';
    if (tool === 'hand') {
      single = { mode: 'pan', last: pos };
    } else if (tool === 'symbol' || tool === 'text' || tool === 'polyline') {
      single = { mode: 'tap', tool: tool, start: pos, moved: false, pointerType: ptype };
    } else if (tool === 'pen') {
      var ann = { type: 'pen', page: pageNum, pts: [[page.x, page.y]], color: colorHex(), width: lwSize() };
      single = { mode: 'pen', ann: ann, lastCss: pos };
      activeDraw = ann;
      draw();
    } else if (tool === 'eraser') {
      var hit = hitTest(page.x, page.y);
      single = {
        mode: 'erase', hit: hit, startPage: page, startPos: pos, moved: false,
        orig: hit ? JSON.parse(JSON.stringify(hit)) : null
      };
    }
  }

  function moveSingle(e, pos) {
    if (!single) return;
    if (single.mode === 'pan') {
      view.tx += pos.x - single.last.x;
      view.ty += pos.y - single.last.y;
      single.last = pos;
      clampView();
      draw();
      scheduleRender(130);
      return;
    }
    if (single.mode === 'tap') {
      if (!single.moved && dist(pos, single.start) > 8) single.moved = true;
      if (single.tool === 'polyline' && draftPoly) {
        draftPoly.hover = toPage(pos);
        draw();
      }
      return;
    }
    if (single.mode === 'pen') {
      if (dist(pos, single.lastCss) >= 1.3) {
        var p = toPage(pos);
        single.ann.pts.push([p.x, p.y]);
        if (single.ann.pts.length > 2500) single.ann.pts.splice(1, 1);
        single.lastCss = pos;
        draw();
      }
      return;
    }
    if (single.mode === 'erase' && single.hit) {
      if (!single.moved && dist(pos, single.startPos) > 8) {
        single.moved = true;
        pushHistory(); // 옮기기 전 상태를 먼저 저장 (undo 용)
      }
      if (single.moved) {
        var pg = toPage(pos);
        var dx = pg.x - single.startPage.x, dy = pg.y - single.startPage.y;
        var o = single.orig, a = single.hit;
        if (a.type === 'symbol') { a.cx = o.cx + dx; a.cy = o.cy + dy; }
        else if (a.type === 'text') { a.x = o.x + dx; a.y = o.y + dy; }
        draw();
      }
    }
  }

  function upSingle(e, pos) {
    if (!single) return;
    if (single.mode === 'pan') { renderNow(); return; }
    if (single.mode === 'tap') {
      var p = toPage(pos);
      if (single.tool === 'polyline' && single.moved) {
        if (single.pointerType !== 'mouse') {
          // 터치/펜: 끌어서 조준한 위치에서 손을 떼면 그 자리에 꼭짓점 확정
          addPolyPoint(p);
          return;
        }
        if (draftPoly) { draftPoly.hover = p; draw(); }
        return;
      }
      if (single.moved) {
        if (single.tool === 'polyline' && draftPoly) { draftPoly.hover = null; draw(); }
        return;
      }
      if (single.tool === 'symbol') stampSymbol(p);
      else if (single.tool === 'text') openTextModal(p);
      else if (single.tool === 'polyline') addPolyPoint(p);
      return;
    }
    if (single.mode === 'pen') { finishPen(single.ann); return; }
    if (single.mode === 'erase') {
      if (!single.hit) return;
      if (!single.moved) {
        deleteAnnotation(single.hit);
      } else {
        commit();
        toast('옮겼어요');
      }
    }
  }

  function stampSymbol(p) {
    pushHistory();
    annotations.push({
      type: 'symbol', sym: Symbols.SYMBOLS[currentSymbol].id, page: pageNum,
      cx: p.x, cy: p.y, size: symSize(), color: colorHex()
    });
    commit();
    vibrate(14);
  }

  function finishPen(ann) {
    activeDraw = null;
    if (!ann || !ann.pts || !ann.pts.length) return;
    if (ann.pts.length === 1) { ann.pts.push([ann.pts[0][0] + 0.05, ann.pts[0][1] + 0.05]); }
    pushHistory();
    annotations.push(ann);
    commit();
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
      if (e.pointerType === 'mouse' && tool === 'polyline' && draftPoly) {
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
      if (pointers.size === 0) { suppressSingle = false; scheduleRender(0); }
      return;
    }
    if (single) {
      upSingle(e, pos);
      single = null;
      activeDraw = null;
    }
    if (pointers.size === 0) {
      if (suppressSingle) scheduleRender(0); // 핀치 끝난 뒤 남은 손가락을 뗀 경우
      suppressSingle = false;
    }
  }

  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', function (e) {
    // 마우스가 캔버스를 벗어나면 고무줄 미리보기 정리 (드래그 중이면 유지)
    if (pdfJsDoc && e.pointerType === 'mouse' && pointers.size === 0 && tool === 'polyline' && draftPoly && draftPoly.hover) {
      draftPoly.hover = null; draw();
    }
  });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  canvas.addEventListener('wheel', function (e) {
    if (!pdfJsDoc) return;
    e.preventDefault();
    var pos = localXY(e);
    var factor = Math.exp(-e.deltaY * 0.0016);
    zoomAt(pos, factor);
    draw();
    scheduleRender(140);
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
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 4000);
  }

  async function exportText(PDFLib, doc, page, a, toPdf, pw, ph) {
    var b = getTextBox(a, pw, ph);
    // 작은 pt 글자(1.2~1.6pt)도 확대했을 때 또렷하도록 글자 높이 ~96px이 되게 px/pt를 동적으로 계산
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
    c.fillStyle = a.color;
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
      var rgb = PDFLib.rgb;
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
            var pts = a.pts.map(function (p) { return toPdf(p[0], p[1]); });
            Symbols.emitPath(PDFLib, page, pts, { stroke: a.color, cap: 'round', join: 'round' }, a.width);
          } else if (a.type === 'pen') {
            var simp = simplifyPts(a.pts, Math.max(a.width * 0.12, 0.4));
            var ppts = simp.map(function (p) { return toPdf(p[0], p[1]); });
            Symbols.emitPath(PDFLib, page, ppts, { stroke: a.color, cap: 'round', join: 'round' }, a.width);
          } else if (a.type === 'text') {
            await exportText(PDFLib, doc, page, a, toPdf, vp.width, vp.height);
          }
        }
      }

      var out = await doc.save();
      var blob = new Blob([out], { type: 'application/pdf' });
      var fname = (pdfName || 'drawing').replace(/\.pdf$/i, '') + '_마킹.pdf';
      var canShare = false, file = null;
      try {
        file = new File([blob], fname, { type: 'application/pdf' });
        canShare = !!(navigator.canShare && navigator.share && navigator.canShare({ files: [file] }));
      } catch (e) { canShare = false; }

      if (canShare) {
        try {
          await navigator.share({ files: [file], title: fname });
          toast('PDF 저장 완료');
        } catch (err) {
          if (err && err.name === 'AbortError') { toast('공유 취소'); }
          else { downloadBlob(blob, fname); toast('PDF 저장 완료'); }
        }
      } else {
        downloadBlob(blob, fname);
        toast('PDF 저장 완료');
      }
    } catch (err) {
      console.error(err);
      showInfo('저장 실패', 'PDF로 저장하지 못했어요: ' + (err && err.message ? err.message : err));
    } finally {
      setBusy(false);
    }
  }
  saveBtn.addEventListener('click', exportPdf);

  // ── 리사이즈 ───────────────────────────────────────────────────────────
  var resizeTimer = null;
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      if (!pdfJsDoc) { draw(); return; }
      if (!fitted) fitView();
      clampView();
      draw();
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { renderNow(); }, 140);
    }).observe(stage);
  } else {
    window.addEventListener('resize', function () { if (pdfJsDoc) { clampView(); draw(); scheduleRender(140); } });
  }

  // ── 초기화 ─────────────────────────────────────────────────────────────
  loadStyle();
  buildTray();
  buildStyleUI();
  stage.dataset.tool = 'hand';
  toolbar.classList.add('disabled');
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
    _snap: function () { return snapshot ? JSON.parse(JSON.stringify(snapshot.view)) : null; },
    setTool: setTool,
    exportPdf: exportPdf
  };
})();
