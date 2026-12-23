/* vector.js — 배수설비 v6.3 고속 공간인덱스 벡터 렌더러
 *
 * PDF 페이지의 operatorList 를 페이지당 딱 한 번 해석해
 *  - 패스(stroke / fill / closeFillStroke …)를 페이지 좌표계(앱 page space: x 오른쪽, y 아래, pt)의
 *    Float32Array 좌표 + Uint8Array op 코드로 저장하고
 *  - 공간 그리드(64pt 셀)로 인덱싱해 화면에 보이는 항목만 매 프레임 메인 캔버스에 직접 그린다.
 *  - 글자(showText)는 PDF.js 가 쓰는 임베디드 폰트(document.fonts 의 g_d0_f1 …)로 fillText 해
 *    PDF.js 기준 렌더와 같은 글리프·위치·색으로 그린다.
 *
 * 지원하지 않는 연산(래스터 이미지, shading, pattern, Type3 폰트, 회전 페이지 등)이 나오면
 * { unsupported: 이유 } 로 끝내고, app.js 는 기존 PDF.js 렌더 경로로 안전하게 되돌아간다.
 */
(function () {
  'use strict';

  var pdfjsLib = window.pdfjsLib;
  var OPS = pdfjsLib.OPS;

  // 저장용 path op 코드
  var OP_M = 0, OP_L = 1, OP_C = 2, OP_Z = 3;
  // 항목 플래그
  var F_FILL = 1, F_STROKE = 2, F_EO = 4, F_CLOSE = 8, F_HAIR = 16, F_DASH = 32;

  var CELL = 64;          // 공간 그리드 셀 크기 (page pt)
  var MAX_CELLS_PER_ITEM = 10;

  function matMul(m, n) {
    return [
      m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
    ];
  }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function rgbCss(c) { return 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')'; }

  function newState() {
    return {
      ctm: [1, 0, 0, 1, 0, 0],
      stack: [],
      fill: [0, 0, 0], stroke: [0, 0, 0],
      lineW: 0, cap: 0, join: 0, dash: null, dashPhase: 0,
      fillAlpha: 1, strokeAlpha: 1,
      clip: null,        // [x0,y0,x1,y1] app page space
      // text
      tm: [1, 0, 0, 1, 0, 0], tx: 0, ty: 0, leading: 0,
      fontSize: 0, fontName: null, hScale: 1, charSp: 0, wordSp: 0, rise: 0,
      renderMode: 0, fontDir: 1, fontMatrix0: 0.001,
      mc: [], visible: true
    };
  }
  function saveState(st) {
    st.stack.push({
      ctm: st.ctm.slice(), fill: st.fill, stroke: st.stroke,
      lineW: st.lineW, cap: st.cap, join: st.join, dash: st.dash, dashPhase: st.dashPhase,
      fillAlpha: st.fillAlpha, strokeAlpha: st.strokeAlpha, clip: st.clip
    });
  }
  function restoreState(st) {
    var s = st.stack.pop();
    if (!s) return;
    st.ctm = s.ctm; st.fill = s.fill; st.stroke = s.stroke;
    st.lineW = s.lineW; st.cap = s.cap; st.join = s.join; st.dash = s.dash; st.dashPhase = s.dashPhase;
    st.fillAlpha = s.fillAlpha; st.strokeAlpha = s.strokeAlpha; st.clip = s.clip;
  }

  // ── build ────────────────────────────────────────────────────────────────
  function build(pageProxy, doc, pageW, pageH) {
    var tStart = performance.now();
    var vp = pageProxy.getViewport({ scale: 1 });
    if (vp.rotation) return Promise.resolve({ unsupported: 'rotated page' });
    var occPromise = null;
    try { occPromise = doc.getOptionalContentConfig ? doc.getOptionalContentConfig() : null; } catch (e) { occPromise = null; }
    if (!occPromise || !occPromise.then) occPromise = Promise.resolve(null);

    return Promise.all([pageProxy.getOperatorList(), occPromise]).then(function (res) {
      var ol = res[0], occ = res[1];
      var fn = ol.fnArray, args = ol.argsArray;
      var tParse = performance.now();

      // ── pass 1: 개수 세기 + 지원 여부 확인 + 폰트 이름 수집 ─────────────
      var c1 = { items: 0, ops: 0, coords: 0, texts: 0 };
      var r1 = walk(fn, args, pageH, occ, null, c1);
      if (r1) return { unsupported: r1, parseMs: Math.round(tParse - tStart) };

      // 폰트 객체 확인
      var usedFonts = c1.fonts || [];
      var nItems = c1.items, nOps = c1.ops, nCoords = c1.coords, nTexts = c1.texts;

      return waitFonts(pageProxy, usedFonts).then(function (fonts) {
        if (fonts && fonts.unsupported) return { unsupported: fonts.unsupported };
        var tFonts = performance.now();
        // ── 배열 할당 ───────────────────────────────────────────────────
        var vp2 = {
          pageW: pageW, pageH: pageH,
          n: nItems, nTexts: nTexts,
          ops: new Uint8Array(Math.max(1, nOps)),
          coords: new Float32Array(Math.max(2, nCoords)),
          itemOpsStart: new Uint32Array(nItems),
          itemOpsCount: new Uint32Array(nItems),
          itemCoordStart: new Uint32Array(nItems),
          itemFlags: new Uint8Array(nItems),
          itemStyle: new Uint32Array(nItems),
          bbox: new Float32Array(Math.max(4, nItems * 4)),
          styles: [],
          styleMap: Object.create(null),
          texts: [],
          fonts: fonts.map,       // name -> {loadedName, fallbackName, bold, italic, black}
          clip: [0, 0, pageW, pageH],
          pathCache: null,
          stats: null
        };
        var c2 = { items: 0, ops: 0, coords: 0, texts: 0, fonts: [] };
        var r2 = walk(fn, args, pageH, occ, { vp: vp2, out: c2 }, c2);
        if (r2) return { unsupported: r2 };
        if (c2.fontMissing) return { unsupported: 'font missing' };
        if (c2.fontAccent) return { unsupported: 'font accent' };

        vp2.stats = {
          parseMs: Math.round(tParse - tStart),
          fontWaitMs: Math.round(tFonts - tParse),
          buildMs: Math.round(performance.now() - tStart),
          items: nItems, texts: nTexts,
          ops: nOps, coords: nCoords,
          styles: vp2.styles.length
        };
        buildGrid(vp2);
        vp2.stats.gridMs = Math.round(performance.now() - tStart - vp2.stats.buildMs);
        vp2.stats.buildMs = Math.round(performance.now() - tStart);
        return vp2;
      });
    });
  }

  // 폰트 객체(commonObjs)가 준비되고 document.fonts 에 로드될 때까지 잠깐 기다린다
  function waitFonts(pageProxy, names) {
    if (!names || !names.length) return Promise.resolve({ map: {} });
    var common = pageProxy.commonObjs;
    var t0 = performance.now();
    return new Promise(function (resolve) {
      function check() {
        var ready = true, map = {}, unsupported = null;
        for (var i = 0; i < names.length; i++) {
          var nm = names[i];
          if (!common.has(nm)) { ready = false; continue; }
          var fo;
          try { fo = common.get(nm); } catch (e) { ready = false; continue; }
          if (!fo) { ready = false; continue; }
          if (fo.isType3Font) { unsupported = 'type3 font'; break; }
          if (fo.disableFontFace || fo.missingFile || fo.isInvalidPDFjsFont) { unsupported = 'font without fontface'; break; }
          if (fo.vertical) { unsupported = 'vertical font'; break; }
          var weight = 'normal';
          if (fo.black) weight = '900'; else if (fo.bold) weight = 'bold';
          var style = fo.italic ? 'italic' : 'normal';
          map[nm] = {
            loadedName: fo.loadedName, fallbackName: fo.fallbackName || 'serif',
            weight: weight, style: style,
            fontMatrix0: (fo.fontMatrix && fo.fontMatrix[0]) || 0.001
          };
        }
        if (unsupported) { resolve({ unsupported: unsupported }); return; }
        if (ready) { resolve({ map: map, names: names.slice() }); return; }
        if (performance.now() - t0 > 4000) { resolve({ unsupported: 'font load timeout' }); return; }
        setTimeout(check, 40);
      }
      check();
    }).then(function (r) {
      if (r.unsupported) return r;
      // document.fonts 로드 보장 (캔버스 fillText 가 임베디드 글리프를 쓰도록)
      var ps = [];
      for (var nm in r.map) {
        (function (family) {
          try {
            ps.push(document.fonts.load('20px "' + family + '"').catch(function () {}));
          } catch (e) {}
        })(r.map[nm].loadedName);
      }
      var all = Promise.all(ps).catch(function () {});
      var timeout = new Promise(function (res) { setTimeout(res, 2500); });
      return Promise.race([all, timeout]).then(function () { return r; });
    });
  }

  // operatorList 를 훑는다. coll 이 null 이면 pass 1 (개수만), 있으면 pass 2 (배열 채우기).
  // 지원하지 않는 연산을 만나면 그 이름을 반환한다.
  function walk(fn, args, pageH, occ, coll, c) {
    var st = newState();
    var pending = null;   // {opsStart, opsCount, coordStart, coordCount, mm, ctm, minMaxValid}
    var opsLen = 0, coordLen = 0, itemN = 0, textN = 0;
    var vp = coll ? coll.vp : null;
    var out = coll ? coll.out : null;
    var fontSet = Object.create(null);
    var fontList = [];
    if (!c.fonts) c.fonts = fontList;
    function useFont(nm) { if (!fontSet[nm]) { fontSet[nm] = 1; fontList.push(nm); } }

    var O_rect = OPS.rectangle, O_move = OPS.moveTo, O_line = OPS.lineTo, O_c1 = OPS.curveTo,
        O_c2 = OPS.curveTo2, O_c3 = OPS.curveTo3, O_close = OPS.closePath;
    var O_transform = OPS.transform, O_save = OPS.save, O_restore = OPS.restore,
        O_construct = OPS.constructPath, O_clip = OPS.clip, O_eoClip = OPS.eoClip,
        O_endPath = OPS.endPath, O_stroke = OPS.stroke, O_closeStroke = OPS.closeStroke,
        O_fill = OPS.fill, O_eoFill = OPS.eoFill, O_fillStroke = OPS.fillStroke,
        O_eoFillStroke = OPS.eoFillStroke, O_closeFillStroke = OPS.closeFillStroke,
        O_closeEOFillStroke = OPS.closeEOFillStroke,
        O_setStrokeRGB = OPS.setStrokeRGBColor, O_setFillRGB = OPS.setFillRGBColor,
        O_setLineWidth = OPS.setLineWidth, O_setLineCap = OPS.setLineCap, O_setLineJoin = OPS.setLineJoin,
        O_setMiterLimit = OPS.setMiterLimit, O_setDash = OPS.setDash, O_setGState = OPS.setGState,
        O_beginMC = OPS.beginMarkedContent, O_beginMCP = OPS.beginMarkedContentProps, O_endMC = OPS.endMarkedContent,
        O_dependency = OPS.dependency,
        O_setFont = OPS.setFont, O_beginText = OPS.beginText, O_endText = OPS.endText,
        O_setTextMatrix = OPS.setTextMatrix, O_moveText = OPS.moveText, O_nextLine = OPS.nextLine,
        O_setLeading = OPS.setLeading, O_setCharSpacing = OPS.setCharSpacing, O_setWordSpacing = OPS.setWordSpacing,
        O_setHScale = OPS.setHScale, O_setTextRenderingMode = OPS.setTextRenderingMode, O_setTextRise = OPS.setTextRise,
        O_showText = OPS.showText;

    var F = [1, 0, 0, -1, 0, pageH]; // PDF user space (y up) -> app page space (y down)

    function pt2page(x, y, ctm, o) {
      o[0] = ctm[0] * x + ctm[2] * y + ctm[4];
      o[1] = pageH - (ctm[1] * x + ctm[3] * y + ctm[5]);
    }
    var tmp4 = [0, 0, 0, 0, 0, 0];

    // constructPath: 페이지 좌표로 변환해 ops/coords 에 기록
    function onConstructPath(a) {
      var pops = a[0], pcoords = a[1], mm = a[2];
      var ctm = st.ctm;
      var cs = coordLen, os = opsLen;
      var c0 = ctm[0], c1 = ctm[1], c2 = ctm[2], c3 = ctm[3], c4 = ctm[4], c5 = ctm[5];
      var opsArr = vp ? vp.ops : null, coordsArr = vp ? vp.coords : null;
      var curX = 0, curY = 0, hasCur = false;
      function put(x, y) {
        var yy = pageH - (c1 * x + c3 * y + c5);
        if (coordsArr) { coordsArr[coordLen] = c0 * x + c2 * y + c4; coordsArr[coordLen + 1] = yy; }
        coordLen += 2;
      }
      function putOp(code) { if (opsArr) opsArr[opsLen] = code; opsLen++; }
      var n = 0, len = pops.length;
      for (var i = 0; i < len; i++) {
        var op = pops[i] | 0;
        if (op === O_move) {
          var x = pcoords[n], y = pcoords[n + 1]; n += 2;
          putOp(OP_M); put(x, y); curX = x; curY = y; hasCur = true;
        } else if (op === O_line) {
          var x2 = pcoords[n], y2 = pcoords[n + 1]; n += 2;
          putOp(OP_L); put(x2, y2); curX = x2; curY = y2;
        } else if (op === O_rect) {
          var rx = pcoords[n], ry = pcoords[n + 1], rw = pcoords[n + 2], rh = pcoords[n + 3]; n += 4;
          var gx = rx + rw, gy = ry + rh;
          putOp(OP_M); put(rx, ry);
          if (rw === 0 || rh === 0) { putOp(OP_L); put(gx, gy); }
          else { putOp(OP_L); put(gx, ry); putOp(OP_L); put(gx, gy); putOp(OP_L); put(rx, gy); }
          putOp(OP_Z);
          curX = rx; curY = ry; hasCur = true;
        } else if (op === O_c1) {
          var ax = pcoords[n], ay = pcoords[n + 1], bx = pcoords[n + 2], by = pcoords[n + 3],
              cx = pcoords[n + 4], cy = pcoords[n + 5]; n += 6;
          putOp(OP_C); put(ax, ay); put(bx, by); put(cx, cy);
          curX = cx; curY = cy;
        } else if (op === O_c2) {
          var b2x = pcoords[n], b2y = pcoords[n + 1], e2x = pcoords[n + 2], e2y = pcoords[n + 3]; n += 4;
          putOp(OP_C); put(curX, curY); put(b2x, b2y); put(e2x, e2y);
          curX = e2x; curY = e2y;
        } else if (op === O_c3) {
          var b3x = pcoords[n], b3y = pcoords[n + 1], e3x = pcoords[n + 2], e3y = pcoords[n + 3]; n += 4;
          putOp(OP_C); put(b3x, b3y); put(e3x, e3y); put(e3x, e3y);
          curX = e3x; curY = e3y;
        } else if (op === O_close) {
          putOp(OP_Z);
        } else {
          return 'path op ' + op;
        }
      }
      pending = { opsStart: os, opsCount: opsLen - os, coordStart: cs, coordCount: coordLen - cs, mm: mm, ctm: ctm.slice(), pops: pops, pcoords: pcoords };
      return null;
    }

    function rewindPending() {
      if (!pending) return;
      opsLen = pending.opsStart; coordLen = pending.coordStart;
      pending = null;
    }

    function bboxFromPending(pd) {
      var b = [Infinity, Infinity, -Infinity, -Infinity];
      if (pd.mm && pd.mm.length === 4) {
        var m = pd.mm, xs = [m[0], m[1]], ys = [m[2], m[3]], c = pd.ctm;
        for (var i = 0; i < 2; i++) for (var j = 0; j < 2; j++) {
          pt2page(xs[i], ys[j], c, tmp4);
          if (tmp4[0] < b[0]) b[0] = tmp4[0]; if (tmp4[0] > b[2]) b[2] = tmp4[0];
          if (tmp4[1] < b[1]) b[1] = tmp4[1]; if (tmp4[1] > b[3]) b[3] = tmp4[1];
        }
      } else {
        // minMax 없으면 기록된 좌표에서 계산
        var co = vp ? vp.coords : null;
        if (co) {
          var cs = pd.coordStart, ce = cs + pd.coordCount;
          for (var k = cs; k < ce; k += 2) {
            var x = co[k], y = co[k + 1];
            if (x < b[0]) b[0] = x; if (x > b[2]) b[2] = x;
            if (y < b[1]) b[1] = y; if (y > b[3]) b[3] = y;
          }
        } else { b = [0, 0, 0, 0]; }
      }
      return b;
    }

    function styleKey(fillCss, strokeCss, lw, cap, join, dash, fA, sA, hair) {
      return fillCss + '|' + strokeCss + '|' + lw + '|' + cap + '|' + join + '|' + (dash || '') + '|' + fA + '|' + sA + '|' + (hair ? 'h' : 'w');
    }
    function getStyle(fillCss, strokeCss, lw, cap, join, dash, fA, sA, hair) {
      var key = styleKey(fillCss, strokeCss, lw, cap, join, dash, fA, sA, hair);
      var id = vp.styleMap[key];
      if (id !== undefined) return id;
      id = vp.styles.length;
      vp.styles.push({ fill: fillCss, stroke: strokeCss, lw: lw, cap: cap, join: join, dash: dash ? dash.slice() : null, fAlpha: fA, sAlpha: sA, hair: !!hair });
      vp.styleMap[key] = id;
      return id;
    }

    function paintItem(flags) {
      if (!pending) return;
      var pd = pending;
      pending = null;
      var ctm = pd.ctm;
      var ctmScale = Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) || 1;
      var hair = st.lineW === 0;
      if (hair) flags |= F_HAIR;
      if (st.dash && st.dash.length) flags |= F_DASH;
      if (coll) {
        var b = bboxFromPending(pd);
        var fillCss = rgbCss(st.fill), strokeCss = rgbCss(st.stroke);
        var lw = hair ? 0 : st.lineW * ctmScale;
        var dash = null;
        if (st.dash && st.dash.length) {
          dash = [];
          for (var i = 0; i < st.dash.length; i++) dash.push(st.dash[i] * ctmScale);
        }
        var sid = getStyle(fillCss, strokeCss, lw, st.cap, st.join, dash, st.fillAlpha, st.strokeAlpha, hair);
        var id = itemN++;
        vp.itemOpsStart[id] = pd.opsStart;
        vp.itemOpsCount[id] = pd.opsCount;
        vp.itemCoordStart[id] = pd.coordStart;
        vp.itemFlags[id] = flags;
        vp.itemStyle[id] = sid;
        vp.bbox[id * 4] = b[0]; vp.bbox[id * 4 + 1] = b[1]; vp.bbox[id * 4 + 2] = b[2]; vp.bbox[id * 4 + 3] = b[3];
        out.items = itemN;
        out.ops = opsLen; out.coords = coordLen;
      } else {
        itemN++;
        c.items = itemN; c.ops = opsLen; c.coords = coordLen;
      }
    }

    function onClip() {
      if (!pending) return;
      var pd = pending;
      pending = null;
      // 클립 패스가 축 정렬 사각형인지 확인 (moveTo, lineTo×3, closePath)
      var o = pd.pops, co = pd.pcoords;
      var r = null;
      if (o && o.length >= 4 && co && co.length >= 8) {
        var minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity, nn = 0, isRect = true;
        for (var i = 0; i < o.length; i++) {
          var op = o[i] | 0;
          if (op === O_close) continue;
          var x, y;
          if (op === O_rect) {
            var w = co[nn + 2], h = co[nn + 3];
            x = co[nn]; y = co[nn + 1]; nn += 4;
            if (w < 0) { x += w; w = -w; }
            if (h < 0) { y += h; h = -h; }
            if (x < minx) minx = x; if (x + w > maxx) maxx = x + w;
            if (y < miny) miny = y; if (y + h > maxy) maxy = y + h;
            continue;
          }
          if (op === O_move || op === O_line) { x = co[nn]; y = co[nn + 1]; nn += 2; }
          else { isRect = false; break; }
          if (x < minx) minx = x; if (x > maxx) maxx = x;
          if (y < miny) miny = y; if (y > maxy) maxy = y;
        }
        if (isRect && isFinite(minx)) {
          pt2page(minx, miny, pd.ctm, tmp4);
          var ax = tmp4[0], ay = tmp4[1];
          pt2page(maxx, maxy, pd.ctm, tmp4);
          r = [Math.min(ax, tmp4[0]), Math.min(ay, tmp4[1]), Math.max(ax, tmp4[0]), Math.max(ay, tmp4[1])];
        }
      }
      if (!r) { unsupportedClip = true; return; }
      if (st.clip) {
        r[0] = Math.max(r[0], st.clip[0]); r[1] = Math.max(r[1], st.clip[1]);
        r[2] = Math.min(r[2], st.clip[2]); r[3] = Math.min(r[3], st.clip[3]);
      }
      st.clip = r;
      // 이 PDF 는 클립이 페이지 기본 사각형 하나뿐이다. 다른 클립 영역이 또 나오면 지원하지 않음으로 처리.
      if (vp) {
        if (!vp._clipSet) { vp.clip = r.slice(); vp._clipSet = true; }
        else if (Math.abs(vp.clip[0] - r[0]) > 0.01 || Math.abs(vp.clip[1] - r[1]) > 0.01 ||
                 Math.abs(vp.clip[2] - r[2]) > 0.01 || Math.abs(vp.clip[3] - r[3]) > 0.01) {
          unsupportedClip = true; return;
        }
      }
      // 클립 패스 좌표 되돌리기
      opsLen = pd.opsStart; coordLen = pd.coordStart;
    }
    var unsupportedClip = false;

    function onShowText(a) {
      if (st.renderMode === 3) return;           // INVISIBLE
      if (!st.visible) return;
      if (!st.fontName) return;
      var fontSize = st.fontSize;
      if (fontSize === 0) return;
      var glyphs = a[0];
      if (!glyphs || !glyphs.length) return;

      if (!coll) {
        // pass1: count only
        textN++; c.texts = textN; c.lastTextOrder = itemN;
        return;
      }
      var fm = vp.fonts[st.fontName];
      if (!fm) { out.fontMissing = true; return; }

      // 매트릭스: CTM × Tm × T(x, y+rise) × S(u, -dir) × S(l, l)
      var M = matMul(st.ctm, st.tm);
      M = matMul(M, [1, 0, 0, 1, st.tx, st.ty + st.rise]);
      var u = st.hScale * st.fontDir;
      M = matMul(M, [u, 0, 0, -st.fontDir, 0, 0]);
      var h = fontSize < 16 ? 16 : (fontSize > 100 ? 100 : fontSize);
      var l = fontSize / h;
      M = matMul(M, [l, 0, 0, l, 0, 0]);
      M = matMul(F, M);
      var b = fontSize * fm.fontMatrix0;
      var E = 0;
      var parts = [], xs = [];
      for (var i = 0; i < glyphs.length; i++) {
        var g = glyphs[i];
        if (typeof g === 'number') { E += -g * fontSize / 1000; continue; }
        var gc = g.fontChar;
        if (gc == null) continue;
        if (g.accent) { out.fontAccent = true; return; }
        if (g.isInFont === false) {
          // 폰트에 없는 글자는 PDF.js 처럼 그리지 않는다(자리 이동만)
          parts.push(' '); xs.push(E / l);
          E += g.width * b + ((g.isSpace ? st.wordSp : 0) + st.charSp) * st.fontDir;
          continue;
        }
        parts.push(gc);
        xs.push(E / l);
        E += g.width * b + ((g.isSpace ? st.wordSp : 0) + st.charSp) * st.fontDir;
      }
      if (!parts.length) return;
      // bbox (text-local: font h px, baseline 0, 진행 방향 +x, 위쪽 -y)
      var x1 = E / l + h * 0.25, yTop = -h * 0.95, yBot = h * 0.35;
      var bb = [Infinity, Infinity, -Infinity, -Infinity];
      var cx4 = [0, x1, 0, x1], cy4 = [yTop, yTop, yBot, yBot];
      for (var k = 0; k < 4; k++) {
        var px = M[0] * cx4[k] + M[2] * cy4[k] + M[4];
        var py = M[1] * cx4[k] + M[3] * cy4[k] + M[5];
        if (px < bb[0]) bb[0] = px; if (px > bb[2]) bb[2] = px;
        if (py < bb[1]) bb[1] = py; if (py > bb[3]) bb[3] = py;
      }
      var cssFont = fm.style + ' ' + fm.weight + ' ' + h + 'px "' + fm.loadedName + '", ' + fm.fallbackName;
      var t = {
        m: M, font: cssFont, fontPx: h, color: rgbCss(st.fill), alpha: st.fillAlpha,
        text: parts.join(''), xs: xs, order: itemN,
        bbox: [bb[0], bb[1], bb[2], bb[3]]
      };
      vp.texts.push(t);
      textN++; out.texts = textN;
      c.texts = textN; c.lastTextOrder = itemN;
    }

    var len = fn.length;
    for (var i = 0; i < len; i++) {
      var code = fn[i], a = args[i];
      if (code === O_construct) {
        var r = onConstructPath(a);
        if (r) return r;
      } else if (code === O_save) {
        saveState(st);
      } else if (code === O_restore) {
        restoreState(st);
      } else if (code === O_transform) {
        st.ctm = matMul(st.ctm, a);
      } else if (code === O_clip || code === O_eoClip) {
        onClip();
        if (unsupportedClip) return 'clip shape';
      } else if (code === O_endPath) {
        rewindPending();
      } else if (code === O_stroke) {
        if (st.visible) paintItem(F_STROKE); else { rewindPending(); }
      } else if (code === O_closeStroke) {
        if (st.visible) paintItem(F_STROKE | F_CLOSE); else { rewindPending(); }
      } else if (code === O_fill) {
        if (st.visible) paintItem(F_FILL); else { rewindPending(); }
      } else if (code === O_eoFill) {
        if (st.visible) paintItem(F_FILL | F_EO); else { rewindPending(); }
      } else if (code === O_fillStroke) {
        if (st.visible) paintItem(F_FILL | F_STROKE); else { rewindPending(); }
      } else if (code === O_eoFillStroke) {
        if (st.visible) paintItem(F_FILL | F_STROKE | F_EO); else { rewindPending(); }
      } else if (code === O_closeFillStroke) {
        if (st.visible) paintItem(F_FILL | F_STROKE | F_CLOSE); else { rewindPending(); }
      } else if (code === O_closeEOFillStroke) {
        if (st.visible) paintItem(F_FILL | F_STROKE | F_CLOSE | F_EO); else { rewindPending(); }
      } else if (code === O_setStrokeRGB) {
        st.stroke = [a[0], a[1], a[2]];
      } else if (code === O_setFillRGB) {
        st.fill = [a[0], a[1], a[2]];
      } else if (code === O_setLineWidth) {
        st.lineW = a[0];
      } else if (code === O_setLineCap) {
        st.cap = a[0];
      } else if (code === O_setLineJoin) {
        st.join = a[0];
      } else if (code === O_setMiterLimit) {
        // 무시
      } else if (code === O_setDash) {
        st.dash = (a[0] && a[0].length) ? a[0].slice() : null;
        st.dashPhase = a[1] || 0;
      } else if (code === O_setGState) {
        var gs = a[0];
        if (gs && gs.length) {
          for (var gi = 0; gi < gs.length; gi++) {
            var kv = gs[gi], k = kv[0], v = kv[1];
            if (k === 'CA') st.strokeAlpha = v;
            else if (k === 'ca') st.fillAlpha = v;
            else if (k === 'BM') { if (v !== 'source-over' && v !== 'Normal' && v !== 0) return 'blend mode ' + v; }
            else if (k === 'LW') st.lineW = v;
            else return 'gstate ' + k;
          }
        }
      } else if (code === O_beginMC) {
        st.mc.push(true);
      } else if (code === O_beginMCP) {
        var tag = a[0], props = a[1], vis = true;
        if (tag === 'OC' && occ) {
          try { vis = occ.isVisible(props); } catch (e) { vis = true; }
        }
        st.mc.push(vis !== false);
        st.visible = isVisible(st);
        if (vp && vis === false) { /* hidden layer */ }
      } else if (code === O_endMC) {
        st.mc.pop();
        st.visible = isVisible(st);
      } else if (code === O_dependency) {
        if (a && a.length) {
          for (var di = 0; di < a.length; di++) {
            var nm = a[di];
            if (typeof nm === 'string' && nm.charAt(0) === 'g_') useFont(nm);
          }
        }
      } else if (code === O_setFont) {
        st.fontName = a[0];
        useFont(a[0]);
        var fs = a[1];
        if (fs < 0) { st.fontDir = -1; st.fontSize = -fs; } else { st.fontDir = 1; st.fontSize = fs; }
      } else if (code === O_beginText) {
        st.tm = [1, 0, 0, 1, 0, 0]; st.tx = 0; st.ty = 0;
      } else if (code === O_endText) {
        // no-op (addToPath 미지원)
      } else if (code === O_setTextMatrix) {
        st.tm = a.slice(); st.tx = 0; st.ty = 0;
      } else if (code === O_moveText) {
        st.tx += a[0]; st.ty += a[1];
      } else if (code === O_nextLine) {
        st.ty += st.leading;
      } else if (code === O_setLeading) {
        st.leading = -a[0];
      } else if (code === O_setCharSpacing) {
        st.charSp = a[0];
      } else if (code === O_setWordSpacing) {
        st.wordSp = a[0];
      } else if (code === O_setHScale) {
        st.hScale = a[0] / 100;
      } else if (code === O_setTextRenderingMode) {
        st.renderMode = a[0];
      } else if (code === O_setTextRise) {
        st.rise = a[0];
      } else if (code === O_showText) {
        onShowText(a);
      } else {
        // 모르는 연산
        var nmn = null;
        for (var key in OPS) if (OPS[key] === code) { nmn = key; break; }
        return 'op ' + (nmn || code);
      }
    }
    if (out) { out.items = itemN; out.ops = opsLen; out.coords = coordLen; out.texts = textN; }
    return null;
  }
  function isVisible(st) {
    for (var i = st.mc.length - 1; i >= 0; i--) if (!st.mc[i]) return false;
    return true;
  }

  // ── 공간 그리드 ───────────────────────────────────────────────────────────
  function buildGrid(vp) {
    var cols = Math.max(1, Math.ceil(vp.pageW / CELL)), rows = Math.max(1, Math.ceil(vp.pageH / CELL));
    var ncell = cols * rows;
    var counts = new Int32Array(ncell);
    var n = vp.n;
    var bx = vp.bbox;
    var big = [];
    var c0 = new Int32Array(n), r0 = new Int32Array(n), c1 = new Int32Array(n), r1 = new Int32Array(n);
    var total = 0;
    for (var i = 0; i < n; i++) {
      var x0 = bx[i * 4], y0 = bx[i * 4 + 1], x1 = bx[i * 4 + 2], y1 = bx[i * 4 + 3];
      if (!(x1 >= x0 && y1 >= y0)) { big.push(i); continue; }
      if (x1 < 0 || y1 < 0 || x0 > vp.pageW || y0 > vp.pageH) { big.push(i); continue; }
      var cc0 = clamp(Math.floor(x0 / CELL), 0, cols - 1), cc1 = clamp(Math.floor(x1 / CELL), 0, cols - 1);
      var rr0 = clamp(Math.floor(y0 / CELL), 0, rows - 1), rr1 = clamp(Math.floor(y1 / CELL), 0, rows - 1);
      var cells = (cc1 - cc0 + 1) * (rr1 - rr0 + 1);
      if (cells > MAX_CELLS_PER_ITEM) { big.push(i); continue; }
      c0[i] = cc0; c1[i] = cc1; r0[i] = rr0; r1[i] = rr1;
      for (var rr = rr0; rr <= rr1; rr++) for (var cc = cc0; cc <= cc1; cc++) { counts[rr * cols + cc]++; total++; }
    }
    var start = new Uint32Array(ncell + 1);
    var acc = 0;
    for (var k = 0; k < ncell; k++) { start[k] = acc; acc += counts[k]; }
    start[ncell] = acc;
    var items = new Uint32Array(acc);
    var cur = start.slice(0, ncell);
    for (var i2 = 0; i2 < n; i2++) {
      var bx0 = bx[i2 * 4], by0 = bx[i2 * 4 + 1], bx1 = bx[i2 * 4 + 2], by1 = bx[i2 * 4 + 3];
      if (!(bx1 >= bx0 && by1 >= by0) || bx1 < 0 || by1 < 0 || bx0 > vp.pageW || by0 > vp.pageH) continue;
      var kc0 = clamp(Math.floor(bx0 / CELL), 0, cols - 1), kc1 = clamp(Math.floor(bx1 / CELL), 0, cols - 1);
      var kr0 = clamp(Math.floor(by0 / CELL), 0, rows - 1), kr1 = clamp(Math.floor(by1 / CELL), 0, rows - 1);
      if ((kc1 - kc0 + 1) * (kr1 - kr0 + 1) > MAX_CELLS_PER_ITEM) continue;
      for (var rr2 = kr0; rr2 <= kr1; rr2++) for (var cc2 = kc0; cc2 <= kc1; cc2++) {
        var ci = rr2 * cols + cc2;
        items[cur[ci]++] = i2;
      }
    }
    vp.grid = { cell: CELL, cols: cols, rows: rows, start: start, items: items, big: Int32Array.from(big) };
    vp.stamp = new Int32Array(n);
    vp.stampId = 0;
    vp.vis = new Uint32Array(Math.min(n, 4096));
    vp.stats.gridEntries = acc;
    vp.stats.bigItems = big.length;
  }

  // ── draw ─────────────────────────────────────────────────────────────────
  // ctx: 이미 device pixel 비율로 그대로 그리는 메인 2D 컨텍스트 (변환은 이 함수가 직접 설정)
  function draw(ctx, vp, view, dpr, W, H) {
    var t0 = performance.now();
    var scale = view.scale, k = scale * dpr;
    var vx0 = -view.tx / scale, vy0 = -view.ty / scale, vx1 = (W - view.tx) / scale, vy1 = (H - view.ty) / scale;
    var hair = 1 / k;
    var pad = hair * 2 + 0.6;
    var clip = vp.clip;
    var qx0 = Math.max(vx0 - pad, clip[0]), qy0 = Math.max(vy0 - pad, clip[1]);
    var qx1 = Math.min(vx1 + pad, clip[2]), qy1 = Math.min(vy1 + pad, clip[3]);
    var rect = { x0: qx0, y0: qy0, x1: qx1, y1: qy1 };

    var g = vp.grid;
    var cols = g.cols, rows = g.rows;
    var nVis = 0;
    var vis = vp.vis;
    var stamp = vp.stamp, fid = ++vp.stampId;
    if (fid > 2000000000) { vp.stamp.fill(0); fid = ++vp.stampId; }
    // LOD: 화면에서 너무 작은 항목(먼지 같은 점)은 건너뛴다 (확대하면 자동으로 다시 보임)
    //  - 작업 배율(>=2 px/pt)에서는 0.35 CSS px
    //  - 전체 보기~중간 배율(0.3~2 px/pt)에서는 항목이 수만 개라 프레임이 느려지므로 점점 키운다(최대 0.9 CSS px)
    //  - 작업 배율(>=2 px/pt)에서는 컷 없음(0): 얇은 원·호를 이루는 아주 짧은 조각도 원본 그대로 그린다
    //  - 전체 보기~중간 배율(0.3~2 px/pt)에서만 촘촘한 먼지 조각을 건너뛴다(프레임 시간 확보)
    var lodMin = vp.lodMin != null ? vp.lodMin : (scale >= 2 ? 0 : Math.min(0.9, 0.4 + (2 - scale) * 0.4));
    var minDim = lodMin / scale;
    var textMinH = vp.textMinCss != null ? vp.textMinCss : 1.1;

    if (qx1 >= qx0 && qy1 >= qy0) {
      var cc0 = clamp(Math.floor(qx0 / g.cell), 0, cols - 1), cc1 = clamp(Math.floor(qx1 / g.cell), 0, cols - 1);
      var rr0 = clamp(Math.floor(qy0 / g.cell), 0, rows - 1), rr1 = clamp(Math.floor(qy1 / g.cell), 0, rows - 1);
      var start = g.start, items = g.items, bbox = vp.bbox;
      for (var rr = rr0; rr <= rr1; rr++) {
        var rowOff = rr * cols;
        for (var cc = cc0; cc <= cc1; cc++) {
          var ci = rowOff + cc;
          var s0 = start[ci], s1 = start[ci + 1];
          for (var j = s0; j < s1; j++) {
            var id = items[j];
            if (stamp[id] === fid) continue;
            stamp[id] = fid;
            // bbox 교차 확인 (셀 경계 걸친 항목 정밀 컷)
            var bx0 = bbox[id * 4], by0 = bbox[id * 4 + 1];
            if (bbox[id * 4 + 2] < qx0 || bx0 > qx1 || bbox[id * 4 + 3] < qy0 || by0 > qy1) continue;
            if (bbox[id * 4 + 2] - bx0 < minDim && bbox[id * 4 + 3] - by0 < minDim) continue;
            if (nVis >= vis.length) {
              var nv = new Uint32Array(Math.max(vis.length * 2, 64));
              nv.set(vis.subarray(0, nVis));
              vis = vp.vis = nv;
            }
            vis[nVis++] = id;
          }
        }
      }
      var big = g.big;
      for (var bi = 0; bi < big.length; bi++) {
        var bid = big[bi];
        if (stamp[bid] === fid) continue;
        if (bbox[bid * 4 + 2] < qx0 || bbox[bid * 4] > qx1 || bbox[bid * 4 + 3] < qy0 || bbox[bid * 4 + 1] > qy1) continue;
        stamp[bid] = fid;
        if (nVis >= vis.length) {
          var nv2 = new Uint32Array(Math.max(vis.length * 2, 64));
          nv2.set(vis.subarray(0, nVis));
          vis = vp.vis = nv2;
        }
        vis[nVis++] = bid;
      }
      if (nVis > 1) vis.subarray(0, nVis).sort();
    }

    // 보이는 글자 수집
    var texts = vp.texts;
    var tvis = null, nt = 0;
    if (texts.length) {
      for (var ti = 0; ti < texts.length; ti++) {
        var tb = texts[ti].bbox;
        if (tb[2] < vx0 || tb[0] > vx1 || tb[3] < vy0 || tb[1] > vy1) continue;
        if ((tb[3] - tb[1]) * scale < textMinH) continue; // 화면 글자 높이가 1.1 CSS px 미만이면 읽을 수 없어 건너뜀
        if (!tvis) tvis = [];
        tvis.push(texts[ti]); nt++;
      }
    }

    var d0 = k, d4 = dpr * view.tx, d5 = dpr * view.ty;
    ctx.save();
    // 클립 + 페이지 흰 바탕
    ctx.setTransform(d0, 0, 0, d0, d4, d5);
    ctx.beginPath();
    ctx.rect(clip[0], clip[1], clip[2] - clip[0], clip[3] - clip[1]);
    ctx.clip();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(clip[0], clip[1], clip[2] - clip[0], clip[3] - clip[1]);

    if (!vp.pathCache) vp.pathCache = new Array(vp.n);
    var cache = vp.pathCache;
    var ops = vp.ops, coords = vp.coords;
    var styles = vp.styles;
    var keys = vp.itemOpsStart, kcnt = vp.itemOpsCount, kcs = vp.itemCoordStart, kfl = vp.itemFlags, kst = vp.itemStyle;

    var curStroke = '', curFill = '', curCap = -1, curJoin = -1, curLW = -1, curFA = -1, curSA = -1, curDash = null;
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
    ctx.lineWidth = hair;
    var strokeCapNames = ['butt', 'round', 'square'];
    var strokeJoinNames = ['miter', 'round', 'bevel'];

    var tpi = 0;
    var drawnPaths = 0, drawnTexts = 0;

    function drawText(t) {
      var m = t.m;
      ctx.setTransform(d0 * m[0], d0 * m[1], d0 * m[2], d0 * m[3], d0 * m[4] + d4, d0 * m[5] + d5);
      ctx.font = t.font;
      ctx.fillStyle = t.color;
      if (t.alpha !== 1) ctx.globalAlpha = t.alpha;
      var s = t.text, xs = t.xs;
      for (var i = 0; i < xs.length; i++) ctx.fillText(s.charAt(i), xs[i], 0);
      if (t.alpha !== 1) ctx.globalAlpha = 1;
      curFill = t.color;
      // 글자용 변환을 되돌려 다음 패스가 페이지 변환으로 그려지게 한다
      ctx.setTransform(d0, 0, 0, d0, d4, d5);
      drawnTexts++;
    }

    var pendingTexts = tvis;
    for (var vi = 0; vi < nVis; vi++) {
      var id = vis[vi];
      if (pendingTexts) {
        while (tpi < pendingTexts.length && pendingTexts[tpi].order <= id) {
          drawText(pendingTexts[tpi]);
          tpi++;
        }
      }
      var p = cache[id];
      if (!p) {
        p = new Path2D();
        var s0 = keys[id], ec = kcnt[id], ci2 = kcs[id];
        for (var oi = 0; oi < ec; oi++) {
          var op = ops[s0 + oi];
          if (op === OP_M) { p.moveTo(coords[ci2], coords[ci2 + 1]); ci2 += 2; }
          else if (op === OP_L) { p.lineTo(coords[ci2], coords[ci2 + 1]); ci2 += 2; }
          else if (op === OP_C) { p.bezierCurveTo(coords[ci2], coords[ci2 + 1], coords[ci2 + 2], coords[ci2 + 3], coords[ci2 + 4], coords[ci2 + 5]); ci2 += 6; }
          else { p.closePath(); }
        }
        var fl0 = kfl[id];
        if (fl0 & F_CLOSE) p.closePath();
        cache[id] = p;
      }
      var fl = kfl[id], stl = styles[kst[id]];
      if (fl & F_FILL) {
        if (stl.fill !== curFill) { ctx.fillStyle = stl.fill; curFill = stl.fill; }
        if (stl.fAlpha !== curFA) { ctx.globalAlpha = stl.fAlpha; curFA = stl.fAlpha; }
        if (fl & F_EO) ctx.fill(p, 'evenodd'); else ctx.fill(p);
      }
      if (fl & F_STROKE) {
        if (stl.stroke !== curStroke) { ctx.strokeStyle = stl.stroke; curStroke = stl.stroke; }
        if (stl.sAlpha !== curSA) { ctx.globalAlpha = stl.sAlpha; curSA = stl.sAlpha; }
        if (!(fl & F_HAIR)) { ctx.lineWidth = stl.lw; curLW = stl.lw; } else if (curLW !== -1) { ctx.lineWidth = hair; curLW = -1; }
        if (stl.cap !== curCap) { ctx.lineCap = strokeCapNames[stl.cap] || 'butt'; curCap = stl.cap; }
        if (stl.join !== curJoin) { ctx.lineJoin = strokeJoinNames[stl.join] || 'miter'; curJoin = stl.join; }
        if (stl.dash) { ctx.setLineDash(stl.dash); curDash = stl.dash; } else if (curDash) { ctx.setLineDash([]); curDash = null; }
        ctx.stroke(p);
      }
      drawnPaths++;
    }
    if (pendingTexts) {
      while (tpi < pendingTexts.length) { drawText(pendingTexts[tpi]); tpi++; }
    }
    ctx.restore();
    var ms = performance.now() - t0;
    return { ms: ms, paths: drawnPaths, texts: drawnTexts, items: nVis, visibleTexts: nt };
  }

  window.PDFMarkVector = {
    build: build,
    draw: draw
  };
})();
