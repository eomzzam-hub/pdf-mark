/* dxf-mode.js — v29: PipeOne K(배수설비) DXF 모드 엔진
 *
 * - 오프라인 DXF 파서/공간인덱스/렌더러: work/manhole_pwa(PipeOne Manhole v2.2)의 dxf-io.js·geo.js 를 그대로 가져와
 *   배수설비 도면(좌표 1단위 = DXF 실척 1단위, 보통 m)에 맞춰 인덱싱·그리기.
 * - 페이지 좌표계: pageX = dxfX - bbox.minx, pageY = bbox.maxy - dxfY (y 아래로, 1 unit = 1 DXF unit).
 *   app.js 의 view/annotations/작업일보/찾기 등은 모두 이 페이지 좌표를 그대로 쓴다.
 * - DXF 내보내기: 원본 DXF 바이트를 유지한 채 _HT_* 레이어·블록(없으면 추가)·엔티티를 덧붙인다(dxf-io.buildDXFExport).
 * - 오프라인 GPS '내 위치' + 나침반 부채꼴/자동 회전(PipeOne Manhole 에서 이식, EPSG:5186 등 TM 자동 변환).
 */
(function (global) {
  'use strict';

  var DXFIO = global.DXFIO;
  var GEO = global.GEO;
  var FONT_STACK = '"Noto Sans KR","Noto Sans CJK KR","Malgun Gothic","Apple SD Gothic Neo",system-ui,sans-serif';
  var TWO_PI = Math.PI * 2;

  var state = {
    model: null, idx: null, minx: 0, maxx: 0, miny: 0, maxy: 0,
    pageW: 0, pageH: 0, stats: null, sheetBoxes: [], addresses: [],
    active: false, bytes: null
  };

  var hooks = {
    requestDraw: function () {},
    getView: function () { return { scale: 1, tx: 0, ty: 0, rot: 0 }; },
    setRotation: function () {},
    toast: function () {},
    getCssSize: function () { return { w: 390, h: 700 }; }
  };
  function init(h) {
    if (!h) return;
    Object.keys(h).forEach(function (k) { if (typeof h[k] === 'function') hooks[k] = h[k]; });
    bindGpsUi();
  }

  /* ============ ACI 색 (PipeOne Manhole 과 동일) ============ */
  function adaptAci(aci) {
    var css;
    if (!aci || aci === 7) css = '#2A2635';
    else if (aci > 255 || aci < 0) css = '#2A2635';
    else {
      var v = DXFIO.ACI[aci] || 0x808080;
      var r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
      var lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (lum > 0.62) { var f = 0.46 / lum; r = Math.round(r * f); g = Math.round(g * f); b = Math.round(b * f); }
      else if (lum > 0.5) { var f2 = 0.5 / lum; r = Math.round(r * f2); g = Math.round(g * f2); b = Math.round(b * f2); }
      css = 'rgb(' + r + ',' + g + ',' + b + ')';
    }
    return css;
  }

  /* ============ 공간 인덱스 ============ */
  function addPrimToPath(path, p) {
    var i;
    if (p.k === 0) {
      path.moveTo(p.x1, p.y1); path.lineTo(p.x2, p.y2);
    } else if (p.k === 1) {
      var pts = p.pts;
      if (pts.length < 4) return;
      path.moveTo(pts[0], pts[1]);
      for (i = 2; i < pts.length; i += 2) path.lineTo(pts[i], pts[i + 1]);
      if (p.closed) path.closePath();
    } else if (p.k === 2) {
      path.moveTo(p.cx + p.r, p.cy);
      path.arc(p.cx, p.cy, p.r, 0, TWO_PI);
    } else if (p.k === 3) {
      path.moveTo(p.cx + p.r * Math.cos(p.a0), p.cy + p.r * Math.sin(p.a0));
      path.arc(p.cx, p.cy, p.r, p.a0, p.a1);
    } else if (p.k === 4) {
      path.moveTo(p.x + 0.45, p.y);
      path.arc(p.x, p.y, 0.45, 0, TWO_PI);
    }
  }

  function buildIndex(model, bbox) {
    var minx = bbox.minx, maxx = bbox.maxx, miny = bbox.miny, maxy = bbox.maxy;
    var pageW = Math.max(1e-6, maxx - minx), pageH = Math.max(1e-6, maxy - miny);
    var cs = Math.max(10, Math.round(Math.max(pageW, pageH) / 64));
    var cells = new Map(), textCells = new Map();
    var layers = model.layers;
    var colorCache = {};
    function colorFor(li, aci) {
      var key = li + ':' + aci;
      if (colorCache[key]) return colorCache[key];
      var baseCol = aci || (layers[li] ? layers[li].color : 7);
      var css = adaptAci(baseCol);
      colorCache[key] = css;
      return css;
    }
    var prims = model.prims, i;
    for (i = 0; i < prims.length; i++) {
      var p = prims[i];
      // 페이지(도면 범위 $EXTMIN~$EXTMAX) 바깥의 먼지 엔티티는 인덱싱하지 않는다
      if (p.maxx < minx || p.minx > maxx || p.maxy < miny || p.miny > maxy) continue;
      // 로컬 좌표(DXF 원점 이동) 로 bbox 재계산 없이 이동: shift = (-minx, -miny)
      var px0 = p.minx - minx, px1 = p.maxx - minx, py0 = p.miny - miny, py1 = p.maxy - miny;
      var x0 = Math.floor(px0 / cs), x1 = Math.floor(px1 / cs);
      var y0 = Math.floor(py0 / cs), y1 = Math.floor(py1 / cs);
      if (x1 - x0 > 60) x1 = x0 + 60;
      if (y1 - y0 > 60) y1 = y0 + 60;
      // v30: 버킷 키 — 채움(F:레이어:색)은 fillStyle, 선(레이어:색[:굵기])은 strokeStyle.
      //   const_width 가 있는 폴리라인은 키에 굵기를 넣어 버킷마다 lineWidth 를 max(기본, 굵기) 로 그린다.
      var ck = p.k === 5 ? ('F:' + p.l + ':' + (p.c || 0))
        : (p.l + ':' + (p.c || 0) + (p.w ? ':' + p.w : ''));
      for (var cx = x0; cx <= x1; cx++) {
        for (var cy = y0; cy <= y1; cy++) {
          var key = cx * 100003 + cy;
          var bucket = cells.get(key);
          if (!bucket) { bucket = new Map(); cells.set(key, bucket); }
          var path = bucket.get(ck);
          if (!path) { path = new Path2D(); bucket.set(ck, path); }
          // 원본 prim 좌표 → 로컬 좌표로 옮겨 담기
          addShiftedPrim(path, p, minx, miny);
        }
      }
    }
    var texts = model.texts;
    for (i = 0; i < texts.length; i++) {
      var t = texts[i];
      if (t.maxx < minx || t.minx > maxx || t.maxy < miny || t.miny > maxy) continue;
      var mx = ((t.minx + t.maxx) / 2 - minx), my = ((t.miny + t.maxy) / 2 - miny);
      var kx = Math.floor((mx + 30) / cs), ky = Math.floor((my + 30) / cs);
      var tk = kx * 100003 + ky;
      var arr = textCells.get(tk);
      if (!arr) { arr = []; textCells.set(tk, arr); }
      arr.push(i);
    }
    // 레이어별 색 미리 계산
    var layerColor = new Array(layers.length);
    for (i = 0; i < layers.length; i++) layerColor[i] = adaptAci(layers[i].color);
    return { minx: minx, maxx: maxx, miny: miny, maxy: maxy, pageW: pageW, pageH: pageH, cs: cs,
      cells: cells, textCells: textCells, layerColor: layerColor, colorFor: colorFor };
  }
  // addPrimToPath 와 같지만 좌표를 shift (-minx, -miny) 해서 로컬 좌표로 넣는다
  function addShiftedPrim(path, p, minx, miny) {
    var i, pts;
    if (p.k === 0) {
      path.moveTo(p.x1 - minx, p.y1 - miny); path.lineTo(p.x2 - minx, p.y2 - miny);
    } else if (p.k === 1) {
      pts = p.pts;
      if (pts.length < 4) return;
      path.moveTo(pts[0] - minx, pts[1] - miny);
      for (i = 2; i < pts.length; i += 2) path.lineTo(pts[i] - minx, pts[i + 1] - miny);
      if (p.closed) path.closePath();
    } else if (p.k === 2) {
      path.moveTo(p.cx - minx + p.r, p.cy - miny);
      path.arc(p.cx - minx, p.cy - miny, p.r, 0, TWO_PI);
    } else if (p.k === 3) {
      path.moveTo(p.cx - minx + p.r * Math.cos(p.a0), p.cy - miny + p.r * Math.sin(p.a0));
      path.arc(p.cx - minx, p.cy - miny, p.r, p.a0, p.a1);
    } else if (p.k === 4) {
      path.moveTo(p.x - minx + 0.45, p.y - miny);
      path.arc(p.x - minx, p.y - miny, 0.45, 0, TWO_PI);
    } else if (p.k === 5) {
      // v30: HATCH SOLID · SOLID 채움 — 경계(들)을 닫힌 부분경로로 넣는다 (evenodd 채움)
      var paths = p.paths;
      for (var h = 0; h < paths.length; h++) {
        var a = paths[h];
        if (!a || a.length < 4) continue;
        path.moveTo(a[0] - minx, a[1] - miny);
        for (i = 2; i < a.length; i += 2) path.lineTo(a[i] - minx, a[i + 1] - miny);
        path.closePath();
      }
    }
  }

  /* ============ 도엽(도곽) 박스 — DXF 폴리선·TEXT 에서 직접 검출 ============ */
  // PDF 모드 detectSheetBoxesGeneric 과 같은 규칙: 닫힌 축정렬 사각형(변 위에 꼭짓점들) + 박스 안 큰 글자 라벨.
  function detectSheetBoxes(model, idx) {
    var out = [];
    var pageW = idx.pageW, pageH = idx.pageH;
    var minW = pageW * 0.03, minH = pageH * 0.03, maxW = pageW * 0.97, maxH = pageH * 0.97;
    var prims = model.prims;
    for (var i = 0; i < prims.length; i++) {
      var p = prims[i];
      if (p.k !== 1) continue;
      var pts = p.pts, n = pts.length / 2;
      if (n < 4 || n > 16) continue;
      var ax0 = Infinity, ay0 = Infinity, ax1 = -Infinity, ay1 = -Infinity;
      for (var j = 0; j < n; j++) {
        var x = pts[j * 2] - idx.minx, y = pts[j * 2 + 1] - idx.miny;
        if (x < ax0) ax0 = x; if (x > ax1) ax1 = x;
        if (y < ay0) ay0 = y; if (y > ay1) ay1 = y;
      }
      var w = ax1 - ax0, h = ay1 - ay0;
      if (!(w >= minW && h >= minH)) continue;
      if (w > maxW || h > maxH) continue;
      if (w / h < 0.2 || w / h > 5) continue;
      var eps = Math.max(0.05, Math.min(w, h) * 0.002);
      // 닫힘 판정: closed 플래그 또는 마지막 점 == 첫 점 (도곽_600 블록은 5점 비닫힘 LWPOLYLINE)
      var closedOk = !!p.closed;
      if (!closedOk) {
        var fx = pts[0] - idx.minx, fy = pts[1] - idx.miny;
        var lx = pts[(n - 1) * 2] - idx.minx, ly = pts[(n - 1) * 2 + 1] - idx.miny;
        if (Math.hypot(fx - lx, fy - ly) <= Math.max(eps * 2, Math.min(w, h) * 0.01)) { closedOk = true; n = n - 1; }
      }
      if (!closedOk) continue;
      var c0 = false, c1 = false, c2 = false, c3 = false, bad = false;
      for (var k = 0; k < n; k++) {
        var px = pts[k * 2] - idx.minx, py = pts[k * 2 + 1] - idx.miny;
        var onV = (Math.abs(px - ax0) <= eps || Math.abs(px - ax1) <= eps) && py >= ay0 - eps && py <= ay1 + eps;
        var onH = (Math.abs(py - ay0) <= eps || Math.abs(py - ay1) <= eps) && px >= ax0 - eps && px <= ax1 + eps;
        if (!onV && !onH) { bad = true; break; }
        if (Math.abs(px - ax0) <= eps && Math.abs(py - ay1) <= eps) c0 = true;   // y up: ax0,ay1 = 왼쪽 위
        if (Math.abs(px - ax1) <= eps && Math.abs(py - ay1) <= eps) c1 = true;
        if (Math.abs(px - ax1) <= eps && Math.abs(py - ay0) <= eps) c2 = true;
        if (Math.abs(px - ax0) <= eps && Math.abs(py - ay0) <= eps) c3 = true;
      }
      if (bad || !(c0 && c1 && c2 && c3)) continue;
      // 페이지 좌표(y 아래)로: boxLeft = ax0, boxRight = ax1, pageTop = pageH - ay1, pageBottom = pageH - ay0
      out.push({ x0: ax0, x1: ax1, y0: pageH - ay1, y1: pageH - ay0, label: '' });
    }
    // 라벨: 박스 안 글자 중 높이가 충분히 큰 글자를 우선 (모서리 가까운 것 우선)
    var texts = model.texts;
    for (var bi = 0; bi < out.length; bi++) {
      var bx = out[bi];
      var bh = bx.y1 - bx.y0;
      var minHgt = Math.max(pageH * 0.002, bh * 0.04);
      var best = null, bestScore = -Infinity;
      for (var tj = 0; tj < texts.length; tj++) {
        var t = texts[tj];
        if (t.h < minHgt) continue;
        var str = String(t.text || '').replace(/\s+/g, ' ').trim();
        if (!str || str.length > 24) continue;
        if (!/[A-Za-z0-9\uAC00-\uD7A3]/.test(str)) continue;
        if (/^[0-9]+$/.test(str)) continue;
        var cx = (t.minx + t.maxx) / 2 - idx.minx, cy = pageH - ((t.miny + t.maxy) / 2 - idx.miny);
        if (cx < bx.x0 || cx > bx.x1 || cy < bx.y0 || cy > bx.y1) continue;
        var dcorner = Math.hypot(cx - bx.x0, cy - bx.y0);
        var score = t.h * 1000 - dcorner;
        if (score > bestScore) { bestScore = score; best = str; }
      }
      if (best) bx.label = best;
    }
    return out;
  }

  /* ============ 도로명 주소 후보 — DXF TEXT/MTEXT 에서 직접 추출 (PDF 모드 extractRoadAddresses 와 동일 규칙) ============ */
  function extractAddresses(model, idx) {
    var pageH = idx.pageH, minx = idx.minx, miny = idx.miny;
    var texts = model.texts;
    var raw = [];
    for (var i = 0; i < texts.length; i++) {
      var t = texts[i];
      var str = String(t.text || '').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\u00a0/g, ' ');
      if (!str || !str.trim()) continue;
      var x0 = t.minx - minx, x1 = t.maxx - minx;
      var pyTop = pageH - (t.maxy - miny), pyBot = pageH - (t.miny - miny);
      var th = Math.max(0.01, t.h || (pyBot - pyTop));
      raw.push({ str: str, x0: x0, x1: x1, baseY: pyBot, y0: pyTop, y1: pyBot, h: th, layer: t.l });
    }
    raw.sort(function (a, b) { return (a.baseY - b.baseY) || (a.x0 - b.x0); });
    var groups = [];
    for (var r = 0; r < raw.length; r++) {
      var it2 = raw[r];
      var g = null;
      for (var gi = 0; gi < groups.length; gi++) {
        var gg = groups[gi];
        if (gg.layer === it2.layer && Math.abs(gg.baseY - it2.baseY) <= Math.max(0.05, Math.min(gg.h, it2.h) * 0.45)) { g = gg; break; }
      }
      if (!g) { g = { baseY: it2.baseY, h: it2.h, layer: it2.layer, items: [] }; groups.push(g); }
      g.items.push(it2);
    }
    var addresses = [];
    var re = /([가-힣A-Za-z0-9]+(?:대로|로|길))\s*(\d+(?:-\d+)?)/g;
    for (var g2 = 0; g2 < groups.length; g2++) {
      var grp = groups[g2];
      grp.items.sort(function (a, b) { return a.x0 - b.x0; });
      var segs = [], cur = null;
      for (var q = 0; q < grp.items.length; q++) {
        var qit = grp.items[q];
        var hRatio = cur ? (Math.min(cur.h, qit.h) / Math.max(cur.h, qit.h)) : 1;
        var tol = Math.max(1.5, Math.min(cur ? cur.h : qit.h, qit.h) * 1.8);
        var gap = cur ? (qit.x0 - cur.x1) : 0;
        // 같은 줄·비슷한 글자 크기·겹치지 않는 이웃 글자만 이어 붙인다 (GPS_Elev 같은 작은 글자가 섞여 주소 숫자가 붙는 것 방지)
        if (cur && hRatio >= 0.6 && gap <= tol && gap >= -Math.max(cur.h, qit.h) * 0.1) {
          if (gap > 0.05 * Math.min(cur.h, qit.h) && cur.text.length && !/\s$/.test(cur.text) && !/^\s/.test(qit.str)) cur.text += ' ';
          var st0 = cur.text.length;
          cur.text += qit.str;
          cur.spans.push({ start: st0, end: cur.text.length, item: qit });
          cur.x0 = Math.min(cur.x0, qit.x0); cur.x1 = Math.max(cur.x1, qit.x1);
          cur.y0 = Math.min(cur.y0, qit.y0); cur.y1 = Math.max(cur.y1, qit.y1);
        } else {
          cur = { text: qit.str, spans: [{ start: 0, end: qit.str.length, item: qit }],
            x0: qit.x0, x1: qit.x1, y0: qit.y0, y1: qit.y1, h: qit.h };
          segs.push(cur);
        }
      }
      for (var s2 = 0; s2 < segs.length; s2++) {
        var sg = segs[s2];
        re.lastIndex = 0;
        var mm;
        while ((mm = re.exec(sg.text))) {
          var ms = mm.index, me = mm.index + mm[0].length;
          var bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
          for (var sp = 0; sp < sg.spans.length; sp++) {
            var span = sg.spans[sp];
            if (span.end <= ms || span.start >= me) continue;
            bx0 = Math.min(bx0, span.item.x0); bx1 = Math.max(bx1, span.item.x1);
            by0 = Math.min(by0, span.item.y0); by1 = Math.max(by1, span.item.y1);
          }
          if (!isFinite(bx0)) { bx0 = sg.x0; by0 = sg.y0; bx1 = sg.x1; by1 = sg.y1; }
          addresses.push({ text: mm[1] + ' ' + mm[2], raw: mm[0], x0: bx0, y0: by0, x1: bx1, y1: by1, page: 1 });
        }
      }
    }
    return addresses;
  }

  /* ============ 열기 / 닫기 ============ */
  function parseAndIndex(bytes) {
    var t0 = performance.now();
    var model = DXFIO.parse(bytes);
    var t1 = performance.now();
    // 도면 범위: 원본 CAD 가 저장한 $EXTMIN/$EXTMAX(도곽·지도 범위)를 우선 사용.
    // (원본 CAD 에는 원점 근처의 먼지(legend·오수맨홀 복사 잔재 등) INSERT 가 있어 기하 bbox 를 쓰면 지도가 아닌 범위까지 포함된다)
    var hb = model.header || {};
    var hdrOk = hb.extmin && hb.extmax && isFinite(hb.extmin[0]) && isFinite(hb.extmin[1]) && isFinite(hb.extmax[0]) && isFinite(hb.extmax[1]) &&
      (hb.extmax[0] - hb.extmin[0]) > 1 && (hb.extmax[1] - hb.extmin[1]) > 1;
    var b = hdrOk
      ? { minx: hb.extmin[0], maxx: hb.extmax[0], miny: hb.extmin[1], maxy: hb.extmax[1] }
      : model.bbox;
    var idx = buildIndex(model, b);
    var t2 = performance.now();
    state.model = model; state.idx = idx; state.bytes = bytes;
    state.minx = idx.minx; state.maxx = idx.maxx; state.miny = idx.miny; state.maxy = idx.maxy;
    state.pageW = idx.pageW; state.pageH = idx.pageH;
    state.sheetBoxes = [];
    try { state.sheetBoxes = detectSheetBoxes(model, idx); } catch (e) { state.sheetBoxes = []; }
    state.addresses = [];
    try { state.addresses = extractAddresses(model, idx); } catch (e) { state.addresses = []; }
    state.stats = {
      encoding: model.encoding, acadVer: model.acadVer, codepage: model.codepage,
      entityCount: model.entityCount, prims: model.prims.length, texts: model.texts.length,
      layers: model.layers.length, blocks: Object.keys(model.blocks).length,
      parseMs: Math.round(t1 - t0), indexMs: Math.round(t2 - t1), totalMs: Math.round(performance.now() - t0),
      bbox: { minx: b.minx, miny: b.miny, maxx: b.maxx, maxy: b.maxy },
      pageW: idx.pageW, pageH: idx.pageH, cellSize: idx.cs,
      fillPrims: model.prims.reduce(function (n, p) { return n + (p.k === 5 ? 1 : 0); }, 0),
      widePolys: model.prims.reduce(function (n, p) { return n + (p.k === 1 && p.w > 0 ? 1 : 0); }, 0),
      cellCount: idx.cells.size, textCellCount: idx.textCells.size,
      sheetBoxes: state.sheetBoxes.map(function (bx) { return { label: bx.label, x0: bx.x0, y0: bx.y0, x1: bx.x1, y1: bx.y1 }; }),
      addressCount: state.addresses.length,
      addressSamples: state.addresses.slice(0, 5).map(function (a) { return a.text; })
    };
    return state.stats;
  }

  function deactivate() {
    state.active = false;
    stopGPS();
    if (gps.rotMode) { gps.rotMode = false; hooks.setRotation(0); updateRotateUi(); }
    var wrap = document.getElementById('dxfGpsWrap');
    if (wrap) wrap.hidden = true;
    state.model = null; state.idx = null; state.bytes = null;
    state.sheetBoxes = []; state.addresses = [];
  }
  function activate() {
    state.active = true;
    var wrap = document.getElementById('dxfGpsWrap');
    if (wrap) wrap.hidden = false;
    restoreGpsSettings();
    var cur = state.idx;
    if (cur) {
      var sug = GEO.suggestCRS(cur.minx, cur.maxx, cur.miny, cur.maxy);
      if (!gpsSettings.crsTouched) gpsSettings.crs = sug.code;
      var note = sug.note;
      var sel = document.getElementById('dxfCrsSelect');
      if (sel) sel.value = gpsSettings.crs;
      state.crsNote = note;
    }
    gps.on = false; gps.lat = null; gps.lon = null; gps.acc = null; gps.px = null; gps.py = null; gps.heading = null; gps.abs = false; gps.err = '';
    gps.rotMode = false; hooks.setRotation(0);
    updateRotateUi(); updateGpsChip(); updateNorthBadge();
  }

  /* ============ 렌더러 (app.draw() 안, 페이지 좌표 변환된 ctx 에서 호출) ============
   * ctx 는 이미 page 좌표(y 아래, 1 unit = 1 DXF unit)로 변환돼 있다.
   * visPage: {x0,y0,x1,y1} 화면에 보이는 페이지 좌표 범위.
   */
  function drawBase(ctx, visPage, view) {
    var model = state.model, idx = state.idx;
    if (!model || !idx) return { prims: 0, texts: 0 };
    var pageH = idx.pageH, cs = idx.cs;
    var scale = view.scale;
    // 페이지 밖은 자르기
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, idx.pageW, idx.pageH);
    ctx.clip();

    // 보이는 범위 → 로컬(DXF y 위) 좌표
    var lx0 = visPage.x0, lx1 = visPage.x1;
    var ly0 = pageH - visPage.y1, ly1 = pageH - visPage.y0;
    var gx0 = Math.floor(lx0 / cs) - 1, gx1 = Math.floor(lx1 / cs) + 1;
    var gy0 = Math.floor(ly0 / cs) - 1, gy1 = Math.floor(ly1 / cs) + 1;

    /* ---- 선·원 등 도형 ---- */
    var drawnPrimCells = 0, drawnFills = 0;
    ctx.save();
    ctx.translate(0, pageH);
    ctx.scale(1, -1);
    var lw = 1.05 / scale;
    ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    var colorFor = idx.colorFor;
    for (var gx = gx0; gx <= gx1; gx++) {
      for (var gy = gy0; gy <= gy1; gy++) {
        var bucket = idx.cells.get(gx * 100003 + gy);
        if (!bucket) continue;
        drawnPrimCells++;
        // v30: ① 채움(HATCH SOLID · SOLID) 먼저 — evenodd
        bucket.forEach(function (path, ck) {
          if (ck.charCodeAt(0) !== 70) return;   // 'F'
          var sp = ck.indexOf(':', 2);
          ctx.fillStyle = colorFor(+ck.slice(2, sp), +ck.slice(sp + 1));
          ctx.fill(path, 'evenodd');
          drawnFills++;
        });
        // ② 선 — const_width(굵은 획)는 max(기본선두께, 폭) 으로 그린다
        bucket.forEach(function (path, ck) {
          if (ck.charCodeAt(0) === 70) return;
          var p1 = ck.indexOf(':');
          var p2 = ck.indexOf(':', p1 + 1);
          var li = +ck.slice(0, p1);
          var aci = p2 < 0 ? +ck.slice(p1 + 1) : +ck.slice(p1 + 1, p2);
          ctx.strokeStyle = colorFor(li, aci);
          ctx.lineWidth = p2 < 0 ? lw : Math.max(lw, +ck.slice(p2 + 1));
          ctx.stroke(path);
        });
      }
    }
    ctx.restore();

    /* ---- 글자 (페이지 좌표, y 아래) ---- */
    var minPx = 3.0, maxPx = 900, maxTexts = 4000, drawnTexts = 0;
    var texts = model.texts;
    var tcs = idx.textCells;
    var tminx = Math.floor((lx0 + 30) / cs) - 1, tmaxx = Math.floor((lx1 + 30) / cs) + 1;
    var tminy = Math.floor((ly0 + 30) / cs) - 1, tmaxy = Math.floor((ly1 + 30) / cs) + 1;
    var curFontKey = '';
    var FONT = FONT_STACK;
    ctx.textBaseline = 'alphabetic';
    for (var tx = tminx; tx <= tmaxx && drawnTexts < maxTexts; tx++) {
      for (var ty = tminy; ty <= tmaxy && drawnTexts < maxTexts; ty++) {
        var arr = tcs.get(tx * 100003 + ty);
        if (!arr) continue;
        for (var k = 0; k < arr.length && drawnTexts < maxTexts; k++) {
          var t = texts[arr[k]];
          var th = Number(t.h);
          if (!isFinite(th) || th <= 0) continue;
          var px = th * scale;
          if (!isFinite(px) || px < minPx || px > maxPx) continue;
          var wx = (t.ha || t.va) ? (t.ax != null ? t.ax : t.x) : t.x;
          var wy = (t.ha || t.va) ? (t.ay != null ? t.ay : t.y) : t.y;
          var pxc = wx - idx.minx, pyc = pageH - (wy - idx.miny);
          ctx.fillStyle = idx.colorFor(t.l, t.c || (model.layers[t.l] ? model.layers[t.l].color : 7));
          var fkey = th + '|' + (t.wf || 1);
          if (fkey !== curFontKey) {
            ctx.font = '500 ' + th.toFixed(3) + 'px ' + FONT;
            curFontKey = fkey;
          }
          ctx.save();
          ctx.translate(pxc, pyc);
          if (t.rot) ctx.rotate(-t.rot);
          ctx.textAlign = t.ha === 1 ? 'center' : t.ha === 2 ? 'right' : 'left';
          ctx.textBaseline = t.va === 3 ? 'top' : t.va === 2 ? 'middle' : t.va === 1 ? 'bottom' : 'alphabetic';
          ctx.fillText(t.text, 0, 0);
          ctx.restore();
          drawnTexts++;
        }
      }
    }
    ctx.restore();
    return { prims: drawnPrimCells, fills: drawnFills, texts: drawnTexts };
  }

  /* ============ GPS + 나침반 (PipeOne Manhole v2.2 이식) ============ */
  var GPS_SET_KEY = 'pdfmark:dxfGps:v1';
  var gpsSettings = { crs: 'EPSG:5186', offX: 0, offY: 0, crsTouched: false };
  function loadGpsSettings() {
    try {
      var raw = localStorage.getItem(GPS_SET_KEY);
      if (raw) {
        var d = JSON.parse(raw) || {};
        if (d.crs && GEO.CRS[d.crs]) { gpsSettings.crs = d.crs; gpsSettings.crsTouched = true; }
        if (isFinite(d.offX)) gpsSettings.offX = +d.offX;
        if (isFinite(d.offY)) gpsSettings.offY = +d.offY;
      }
    } catch (e) {}
  }
  function saveGpsSettings() {
    try { localStorage.setItem(GPS_SET_KEY, JSON.stringify(gpsSettings)); } catch (e) {}
  }
  function restoreGpsSettings() { loadGpsSettings(); }
  var gps = { on: false, lat: null, lon: null, acc: null, px: null, py: null, heading: null, abs: false, watchId: null, err: '', rotMode: false };
  var orientBound = false;

  function gpsChip() { updateGpsChip(); }
  function updateGpsChip() {
    var chip = document.getElementById('gpsChip');
    var txt = document.getElementById('gpsText');
    if (!chip || !txt) return;
    if (!gps.on) { chip.classList.add('hidden'); return; }
    chip.classList.remove('hidden');
    var dot = chip.querySelector('.dot');
    if (gps.err) { if (dot) dot.classList.add('searching'); txt.textContent = 'GPS 오류: ' + gps.err; }
    else if (gps.px != null) {
      if (dot) dot.classList.remove('searching');
      txt.textContent = 'GPS ±' + (gps.acc != null ? Math.round(gps.acc) : '?') + 'm' +
        (gps.heading != null ? (gps.abs ? ' · 방위 ' + Math.round(gps.heading) + '°' : ' · 상대방위') : ' · 방위 대기') +
        (gps.rotMode ? ' · 자동회전' : '');
    } else {
      if (dot) dot.classList.add('searching');
      txt.textContent = 'GPS 수신 중… (첫 수신 30초~2분)';
    }
  }
  function updateRotateUi() {
    var b = document.getElementById('btnRotate');
    var lbl = document.getElementById('rotateLabel');
    if (b) b.classList.toggle('on', !!gps.rotMode);
    if (lbl) lbl.textContent = gps.rotMode ? '내 방향' : '북쪽 위';
  }
  function updateNorthBadge() {
    var nb = document.getElementById('northBadge');
    if (!nb) return;
    var v = hooks.getView();
    nb.style.transform = 'rotate(' + (v.rot || 0) + 'rad)';
  }
  function updateGpsFix() {
    if (gps.lat == null || !state.idx) return;
    var p = GEO.tmForward(gps.lon, gps.lat, gpsSettings.crs, gpsSettings.offX, gpsSettings.offY);
    gps.px = p.x - state.idx.minx;
    gps.py = state.idx.maxy - p.y;
    updateGpsChip();
    hooks.requestDraw();
  }
  function onPosition(pos) {
    gps.lat = pos.coords.latitude; gps.lon = pos.coords.longitude; gps.acc = pos.coords.accuracy; gps.err = '';
    updateGpsFix();
  }
  function startGPS() {
    if (!navigator.geolocation) { hooks.toast('이 브라우저는 위치 기능을 지원하지 않아요'); return; }
    gps.on = true; gps.err = '';
    var b = document.getElementById('btnGps');
    if (b) { b.classList.add('on'); b.classList.add('gpsOn'); }
    updateGpsChip();
    try {
      gps.watchId = navigator.geolocation.watchPosition(onPosition, function (err) {
        gps.err = err.code === 1 ? '위치 권한 거부' : err.code === 3 ? '시간 초과' : '위치 사용 불가';
        updateGpsChip();
      }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    } catch (e) { gps.err = '시작 실패'; updateGpsChip(); }
    enableOrientation();
    hooks.toast('GPS 추적 시작 — 첫 위치는 30초~2분 걸릴 수 있어요');
    hooks.requestDraw();
  }
  function stopGPS() {
    gps.on = false; gps.err = '';
    if (gps.watchId != null) { try { navigator.geolocation.clearWatch(gps.watchId); } catch (e) {} gps.watchId = null; }
    var b = document.getElementById('btnGps');
    if (b) { b.classList.remove('on'); b.classList.remove('gpsOn'); }
    updateGpsChip();
    hooks.requestDraw();
  }
  function toggleGPS() { if (gps.on) stopGPS(); else startGPS(); }
  function applyHeading(h, isAbs) {
    if (h == null || !isFinite(h)) return;
    gps.heading = ((h % 360) + 360) % 360;
    if (isAbs != null) gps.abs = !!isAbs;
    if (gps.rotMode) hooks.setRotation(-gps.heading * Math.PI / 180);
    updateGpsChip();
    hooks.requestDraw();
  }
  function onOrient(e) {
    var h = null, abs = null;
    if (typeof e.webkitCompassHeading === 'number' && !isNaN(e.webkitCompassHeading)) { h = e.webkitCompassHeading; abs = true; }
    else if (typeof e.alpha === 'number' && !isNaN(e.alpha)) {
      if (e.absolute === true) { h = (360 - e.alpha) % 360; abs = true; }
      else if (!gps.abs) { h = (360 - e.alpha) % 360; }
    }
    if (h == null) return;
    applyHeading(h, abs);
  }
  function enableOrientation() {
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        try { DeviceOrientationEvent.requestPermission().catch(function () {}); } catch (e) {}
      }
    } catch (e) {}
    if (!orientBound) {
      orientBound = true;
      window.addEventListener('deviceorientationabsolute', onOrient, true);
      window.addEventListener('deviceorientation', onOrient, true);
    }
  }
  function toggleRotate() {
    if (!gps.rotMode) {
      enableOrientation();
      gps.rotMode = true;
      updateRotateUi();
      if (gps.heading != null) hooks.setRotation(-gps.heading * Math.PI / 180);
      else hooks.toast('나침반 방위 수신 대기 중… (GPS 버튼으로 위치·나침반을 켜세요)');
    } else {
      gps.rotMode = false;
      hooks.setRotation(0);
      updateRotateUi();
    }
    hooks.requestDraw();
  }
  var gpsUiBound = false;
  function bindGpsUi() {
    if (gpsUiBound) return;
    gpsUiBound = true;
    var bg = document.getElementById('btnGps');
    var br = document.getElementById('btnRotate');
    var sel = document.getElementById('dxfCrsSelect');
    if (bg) bg.addEventListener('click', function () { toggleGPS(); });
    if (br) br.addEventListener('click', function () { toggleRotate(); });
    if (sel) {
      sel.innerHTML = '';
      Object.keys(GEO.CRS).forEach(function (code) {
        var o = document.createElement('option');
        o.value = code; o.textContent = GEO.CRS[code].name;
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () {
        gpsSettings.crs = sel.value;
        gpsSettings.crsTouched = true;
        saveGpsSettings();
        updateGpsFix();
      });
    }
  }
  // app.draw() 안, 페이지 좌표계에서 호출 — 파란 점·정확도 원·나침반 부채꼴
  function drawGps(ctx, view) {
    updateNorthBadge();
    if (!gps.on || gps.px == null) return;
    var scale = view.scale || 1;
    var accPx = gps.acc ? Math.min(Math.max(gps.acc * scale, 8), 220) : 0;
    if (accPx) {
      ctx.beginPath(); ctx.arc(gps.px, gps.py, accPx / scale, 0, TWO_PI);
      ctx.fillStyle = 'rgba(37,99,235,.10)'; ctx.fill();
      ctx.strokeStyle = 'rgba(37,99,235,.35)'; ctx.lineWidth = 1 / scale; ctx.stroke();
    }
    if (gps.heading != null) {
      var ang = (gps.heading - 90) * Math.PI / 180;
      ctx.save();
      ctx.translate(gps.px, gps.py); ctx.rotate(ang);
      var R = 66 / scale;
      var grad = ctx.createRadialGradient(0, 0, 4 / scale, 0, 0, R);
      grad.addColorStop(0, 'rgba(37,99,235,.42)'); grad.addColorStop(1, 'rgba(37,99,235,0)');
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, -0.55, 0.55); ctx.closePath();
      ctx.fillStyle = grad; ctx.fill();
      ctx.restore();
    }
    ctx.beginPath(); ctx.arc(gps.px, gps.py, 9 / scale, 0, TWO_PI); ctx.fillStyle = 'rgba(37,99,235,.22)'; ctx.fill();
    ctx.beginPath(); ctx.arc(gps.px, gps.py, 5.5 / scale, 0, TWO_PI); ctx.fillStyle = '#2563EB'; ctx.fill();
    ctx.lineWidth = 2 / scale; ctx.strokeStyle = '#fff'; ctx.stroke();
  }

  /* ============ DXF 저장 — 원본 위에 _HT_* 마킹 합치기 ============ */
  // 블록 형상 서명: 원본 도면의 같은 이름 블록이 우리 심볼 블록(배수설비_심볼.dxf)과 같은 모양인지 판별
  //   (예: 후영리.dxf 에는 원본 CAD 의 '정화조' 블록(원형 폴리선+글자)이 따로 있어 이름이 겹친다 → 그대로 쓰면 안 되고 _HT_정화조 로 새로 넣어야 한다)
  function primGeomBBox(prims) {
    var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity, circles = 0;
    function acc(x, y) { if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y; }
    prims.forEach(function (p) {
      if (p.t === 'circle') { circles++; acc(p.cx - p.r, p.cy - p.r); acc(p.cx + p.r, p.cy + p.r); }
      else if (p.t === 'arc') { acc(p.cx - p.r, p.cy - p.r); acc(p.cx + p.r, p.cy + p.r); }
      else if (p.t === 'line') { acc(p.x1, p.y1); acc(p.x2, p.y2); }
      else if (p.t === 'poly' || p.t === 'solid') p.pts.forEach(function (q) { acc(q[0], q[1]); });
      else if (p.t === 'hatch' || p.t === 'hatchpat') p.paths.forEach(function (path) { path.forEach(function (q) { acc(q[0], q[1]); }); });
    });
    if (!isFinite(minx)) return null;
    return { minx: minx, miny: miny, maxx: maxx, maxy: maxy, w: maxx - minx, h: maxy - miny, circles: circles };
  }
  function modelBlockBBox(B) {
    if (!B || !B.entities || !B.entities.length) return null;
    var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity, circles = 0;
    function acc(x, y) { if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y; }
    B.entities.forEach(function (e) {
      if (e.t === 'CIRCLE') { circles++; acc(e.cx - e.r, e.cy - e.r); acc(e.cx + e.r, e.cy + e.r); }
      else if (e.t === 'ARC') { acc(e.cx - e.r, e.cy - e.r); acc(e.cx + e.r, e.cy + e.r); }
      else if (e.t === 'LINE') { acc(e.x1, e.y1); acc(e.x2, e.y2); }
      else if (e.t === 'POLY') { for (var i = 0; i < e.xs.length; i++) acc(e.xs[i], e.ys[i]); }
      else if (e.t === 'TEXT') { acc(e.x, e.y); }
    });
    if (!isFinite(minx)) return null;
    return { minx: minx, miny: miny, maxx: maxx, maxy: maxy, w: maxx - minx, h: maxy - miny, circles: circles };
  }
  function blockMatchesPrims(model, name, prims) {
    var B = model.blocks[name];
    if (!B) return false;
    var a = primGeomBBox(prims), b = modelBlockBBox(B);
    if (!a || !b) return false;
    if (a.circles !== b.circles) return false;
    var tol = Math.max(0.08, Math.max(a.w, a.h) * 0.03);
    return Math.abs(a.minx - b.minx) <= tol && Math.abs(a.miny - b.miny) <= tol &&
      Math.abs(a.maxx - b.maxx) <= tol && Math.abs(a.maxy - b.maxy) <= tol;
  }
  // opts: { annotations, symbols, lineStyles, numberColor, textColor, numberLayer, textLayer }
  function buildModifiedDXF(opts) {
    var model = state.model, idx = state.idx, bytes = state.bytes;
    if (!model || !idx || !bytes) throw new Error('DXF가 열려 있지 않아요');
    var Symbols = opts.symbols || global.PDFMarkSymbols;
    var minx = idx.minx, maxy = idx.maxy;
    var existing = {};
    model.layers.forEach(function (L) { if (!L.unknown) existing[L.name] = true; });
    var styleName = '배수설비';
    if (model.styles && model.styles.length && !model.styles.some(function (s) { return String(s.name).toUpperCase() === '배수설비'; })) {
      styleName = (model.styles.some(function (s) { return String(s.name).toUpperCase() === 'STANDARD'; })) ? 'STANDARD' : (model.styles[0].name || 'Standard');
    }
    var layerDefs = [
      { name: opts.numberLayer, aci: opts.numberAci, tc: opts.numberColor },
      { name: opts.textLayer, aci: opts.textAci, tc: opts.textColor }
    ];
    ['link', 'drain', 'est-poly', 'new-poly'].forEach(function (k) {
      var st = opts.lineStyles[k];
      layerDefs.push({ name: st.layer, aci: st.aci, tc: null });
    });
    Symbols.SYMBOLS.forEach(function (s) { layerDefs.push({ name: s.layer, aci: s.aci, tc: null }); });
    var plan = { newLines: [], newPolylines: [], newInserts: [], newBlocks: [], layerColors: {}, layerTrueColors: {} };
    layerDefs.forEach(function (L) {
      if (!existing[L.name]) {
        plan.layerColors[L.name] = L.aci;
        if (L.tc != null) plan.layerTrueColors[L.name] = L.tc;
      }
    });
    // 심볼 블록: 같은 이름 블록이 이미 있고 모양이 같으면 재사용, 없으면 정답 이름으로 추가,
    // 이름이 겹치는데 모양이 다르면(후영리 '정화조' 등) 레이어 이름(_HT_*)으로 새 블록을 추가
    var blockNameFor = {};
    Symbols.SYMBOLS.forEach(function (s) {
      var prims = Symbols.dxfBlockPrims(s.id, { cad: true });
      var canon = s.dxfBlock || s.layer;
      var fallback = s.layer;
      var chosen = null;
      if (blockMatchesPrims(model, canon, prims)) chosen = canon;
      else if (fallback !== canon && blockMatchesPrims(model, fallback, prims)) chosen = fallback;
      if (!chosen) {
        chosen = !model.blocks[canon] ? canon : fallback;
        var existsNew = plan.newBlocks.some(function (b) { return b.name === chosen; });
        if (!existsNew) plan.newBlocks.push({ name: chosen, prims: prims });
      }
      blockNameFor[s.id] = chosen;
    });
    var records = [];
    var anns = opts.annotations || [];
    function mapX(x) { return x + minx; }
    function mapY(y) { return maxy - y; }
    for (var i = 0; i < anns.length; i++) {
      var a = anns[i];
      if (!a) continue;
      if (a.type === 'symbol') {
        var sym = Symbols.get(a.sym);
        if (!sym) continue;
        var rotDeg = (-(a.rot || 0) * 180 / Math.PI) % 360;
        if (rotDeg < 0) rotDeg += 360;
        plan.newInserts.push({
          layer: sym.layer, name: blockNameFor[sym.id] || sym.dxfBlock || sym.layer,
          x: mapX(a.cx), y: mapY(a.cy), sx: 1, sy: 1, rot: rotDeg
        });
      } else if (a.type === 'polyline' || a.type === 'pen') {
        var kind = a.kind || (a.type === 'pen' ? 'est-pen' : 'est-poly');
        var st = opts.lineStyles[kind] || opts.lineStyles['est-poly'];
        var pts;
        if (a.type === 'polyline') pts = (opts.effectivePts ? opts.effectivePts(a) : a.pts) || [];
        else {
          pts = simplifyPts(a.pts || [], Math.max((a.width || 0.3) * 0.1, 0.05));
          if (pts.length === 1) pts = [pts[0], [pts[0][0] + 0.02, pts[0][1] + 0.02]];
        }
        if (!pts.length) continue;
        var closed = (a.type === 'polyline' && a.closed && pts.length >= 2);
        var isNew = kind === 'new-poly' || kind === 'new-pen';
        // v29 선 두께: 연결관·배수관·추정관거 = 0.05, NEW-HOUSE = 0
        var cw = isNew ? 0 : 0.05;
        plan.newPolylines.push({
          layer: st.layer, closed: closed, constWidth: cw,
          pts: pts.map(function (pp) { return { x: mapX(pp[0]), y: mapY(pp[1]) }; })
        });
      } else if (a.type === 'number') {
        records.push({
          layer: opts.numberLayer, trueColor: opts.numberColor,
          x: mapX(a.x), y: mapY(a.y), height: 1.0, text: oneLine(a.text),
          rot: 0, wf: 1, ha: 1, va: 2, ax: mapX(a.x), ay: mapY(a.y), style: styleName
        });
      } else if (a.type === 'text') {
        records.push({
          layer: opts.textLayer, trueColor: opts.textColor,
          x: mapX(a.x), y: mapY(a.y), height: 1.0, text: oneLine(a.text),
          rot: 0, wf: 1, ha: 1, va: 2, ax: mapX(a.x), ay: mapY(a.y), style: styleName
        });
      }
    }
    var res = DXFIO.buildDXFExport(bytes, model, records, { plan: plan, textStyle: styleName });
    res.styleName = styleName;
    res.newBlocks = plan.newBlocks.map(function (b) { return b.name; });
    res.newLayers = res.newLayers || [];
    return res;
  }
  function simplifyPts(pts, tol) {
    if (!pts || pts.length <= 2) return pts || [];
    var out = [pts[0]];
    var last = pts[0];
    for (var i = 1; i < pts.length - 1; i++) {
      var p = pts[i];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= tol) { out.push(p); last = p; }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  function oneLine(s) { return String(s == null ? '' : s).replace(/[\r\n]+/g, ' '); }

  /* ============ 테스트/디버그 노출 ============ */
  function getState() {
    return {
      active: state.active, pageW: state.pageW, pageH: state.pageH,
      minx: state.minx, maxx: state.maxx, miny: state.miny, maxy: state.maxy,
      stats: state.stats, sheetBoxes: state.sheetBoxes.length,
      addresses: state.addresses.length,
      gps: { on: gps.on, lat: gps.lat, lon: gps.lon, acc: gps.acc, px: gps.px, py: gps.py,
        heading: gps.heading, abs: gps.abs, err: gps.err, rotMode: gps.rotMode,
        crs: gpsSettings.crs, crsNote: state.crsNote || '' }
    };
  }
  function simulateFix(lat, lon, acc) {
    gps.lat = lat; gps.lon = lon; gps.acc = acc == null ? 5 : acc; gps.err = '';
    updateGpsFix();
    return { px: gps.px, py: gps.py };
  }
  function simulateHeading(deg, isAbs) { applyHeading(deg, isAbs !== false); return gps.heading; }

  global.PDFMarkDXF = {
    init: init,
    parseAndIndex: parseAndIndex,
    activate: activate,
    deactivate: deactivate,
    drawBase: drawBase,
    drawGps: drawGps,
    buildModifiedDXF: buildModifiedDXF,
    getState: getState,
    getSheetBoxes: function () { return JSON.parse(JSON.stringify(state.sheetBoxes)); },
    getAddresses: function () { return JSON.parse(JSON.stringify(state.addresses)); },
    simulateFix: simulateFix,
    simulateHeading: simulateHeading,
    toggleGPS: toggleGPS,
    toggleRotate: toggleRotate,
    _state: state,
    _gps: gps
  };
})(window);
