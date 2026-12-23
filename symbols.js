/* symbols.js — exact 8 vector symbols (shared by SVG preview, canvas overlay, PDF export, DXF blocks)
 *
 * Local coordinate box: 0..100 (y down). Every symbol is drawn in the same
 * order: bottom-right black shadow first, white fill shapes, then ink strokes.
 * The 대문 (gate) matches the real CAD block proportions (two outer squares with
 * solid black inner squares joined by a horizontal line; 1.68 x 0.39 at size 1.0pt).
 */
(function (global) {
  'use strict';

  var INK = '#000000';   // v6: 심볼은 항상 순수 검정 (DXF ACI 7)
  var WHITE = '#ffffff';
  var SHADOW = '#000000';

  // Base circle geometry measured from the reference image
  // (circle diameter 194px, shadow offset 10px / 20px, outline ~1.5px)
  var C = {
    cx: 50, cy: 45, r: 44.2,
    shx: 4.5, shy: 9.0,
    ow: 0.8
  };

  function circleBase(ops, ink) {
    ops.push({ op: 'circle', cx: C.cx + C.shx, cy: C.cy + C.shy, r: C.r, fill: SHADOW });
    ops.push({ op: 'circle', cx: C.cx, cy: C.cy, r: C.r, fill: WHITE, stroke: ink, w: C.ow });
  }

  // ---- 1. 주방 (Circle + bold K) -----------------------------------------
  function buildK(ink) {
    var ops = [];
    circleBase(ops, ink);
    ops.push({ op: 'line', pts: [[38.0, 21.8], [38.0, 70.1]], stroke: ink, w: 6.0, cap: 'butt' });
    ops.push({ op: 'line', pts: [[40.0, 44.6], [66.6, 21.2]], stroke: ink, w: 5.7, cap: 'butt' });
    ops.push({ op: 'line', pts: [[42.0, 45.2], [67.0, 69.3]], stroke: ink, w: 5.7, cap: 'butt' });
    return ops;
  }

  // ---- 2. 수세식 (Circle + bold W) ---------------------------------------
  function buildW(ink) {
    var ops = [];
    circleBase(ops, ink);
    ops.push({
      op: 'path', close: false, stroke: ink, w: 6.2, cap: 'round', join: 'round',
      pts: [[25.0, 20.5], [37.8, 64.5], [50.1, 21.4], [62.4, 64.5], [75.1, 20.5]]
    });
    return ops;
  }

  // ---- 3. 정화조 (Square + X diagonals) ----------------------------------
  function buildSqX(ink) {
    var ops = [];
    var x0 = 2, y0 = 2, s = 92, dx = 5, dy = 6;
    ops.push({ op: 'path', pts: [[x0 + dx, y0 + dy], [x0 + s + dx, y0 + dy], [x0 + s + dx, y0 + s + dy], [x0 + dx, y0 + s + dy]], close: true, fill: SHADOW });
    ops.push({
      op: 'path',
      pts: [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s]],
      close: true, fill: WHITE, stroke: ink, w: 0.8, join: 'miter'
    });
    ops.push({ op: 'line', pts: [[x0, y0], [x0 + s, y0 + s]], stroke: ink, w: 0.72, cap: 'butt' });
    ops.push({ op: 'line', pts: [[x0 + s, y0], [x0, y0 + s]], stroke: ink, w: 0.72, cap: 'butt' });
    return ops;
  }

  // ---- 4. 오수받이 (Circle + X) ------------------------------------------
  function buildCX(ink) {
    var ops = [];
    circleBase(ops, ink);
    var d = C.r * Math.SQRT1_2;
    ops.push({ op: 'line', pts: [[C.cx - d, C.cy - d], [C.cx + d, C.cy + d]], stroke: ink, w: 0.72, cap: 'butt' });
    ops.push({ op: 'line', pts: [[C.cx + d, C.cy - d], [C.cx - d, C.cy + d]], stroke: ink, w: 0.72, cap: 'butt' });
    return ops;
  }

  // ---- 5. 우수받이 (Circle + single diagonal slash) -----------------------
  function buildSlash(ink) {
    var ops = [];
    circleBase(ops, ink);
    var d = C.r * Math.SQRT1_2;
    ops.push({ op: 'line', stroke: ink, w: 0.72, cap: 'butt', pts: [[C.cx - d, C.cy + d], [C.cx + d, C.cy - d]] });
    return ops;
  }

  // ---- 6. 마당수도 (Valve / bow-tie) -------------------------------------
  function buildValve(ink) {
    var ops = [];
    var xl = 15.0, xr = 79.7, ax = 47.6;
    var yTop = 25.0, yBot = 91.5;
    var yApexThin = 59.4, yApexThick = 60.7;
    var shx = 4.9, shy = 6.25;

    ops.push({
      op: 'path', close: true, fill: SHADOW,
      pts: [[xr + shx, yTop + shy], [ax + shx, yApexThin + shy], [xr + shx, yBot + shy]]
    });
    ops.push({
      op: 'path', close: true, fill: WHITE, stroke: ink, w: 0.7, join: 'miter',
      pts: [[xl, yTop], [ax, yApexThin], [xl, yBot]]
    });
    ops.push({
      op: 'path', close: true, fill: WHITE, stroke: ink, w: 0.7, join: 'miter',
      pts: [[xr, yTop], [ax, yApexThin], [xr, yBot]]
    });
    ops.push({ op: 'line', pts: [[ax, 0], [ax, yApexThick]], stroke: ink, w: 3.15, cap: 'butt' });
    ops.push({
      op: 'path', close: false, stroke: ink, w: 4.0, cap: 'butt', join: 'miter',
      pts: [[xl, yBot], [ax, yApexThick], [xr, yBot]]
    });
    return ops;
  }

  // ---- 7. 대문 (two outer squares + solid inner squares + connector line) --
  // Proportions from the real CAD block (_BS_대문): total 3.042 x 0.699 dwg units
  // vs 1.6 dwg unit circle diameter → scaled into the 100-unit symbol box.
  var GATE = {
    halfW: 84.044,     // 1.52114 dwg × 55.25
    outerX0L: -34.044, outerX1L: 2.342,
    outerX0R: 97.658,  outerX1R: 134.044,
    outerY0: 30.682,   outerY1: 69.318,
    innerX0L: -22.993, innerX1L: -8.708,
    innerX0R: 108.708, innerX1R: 122.993,
    innerY0: 41.732,   innerY1: 58.268,
    oy0: 30.682, oy1: 69.318
  };
  function buildGate(ink) {
    var ops = [], g = GATE;
    // connector line between the two outer squares
    ops.push({ op: 'line', pts: [[g.outerX1L, 50], [g.outerX0R, 50]], stroke: ink, w: 0.85, cap: 'butt' });
    // outer squares (white fill + ink outline)
    ops.push({
      op: 'path', close: true, fill: WHITE, stroke: ink, w: 0.85, join: 'miter',
      pts: [[g.outerX0L, g.oy0], [g.outerX1L, g.oy0], [g.outerX1L, g.oy1], [g.outerX0L, g.oy1]]
    });
    ops.push({
      op: 'path', close: true, fill: WHITE, stroke: ink, w: 0.85, join: 'miter',
      pts: [[g.outerX0R, g.oy0], [g.outerX1R, g.oy0], [g.outerX1R, g.oy1], [g.outerX0R, g.oy1]]
    });
    // inner solid black squares
    ops.push({
      op: 'path', close: true, fill: ink,
      pts: [[g.innerX0L, g.innerY0], [g.innerX1L, g.innerY0], [g.innerX1L, g.innerY1], [g.innerX0L, g.innerY1]]
    });
    ops.push({
      op: 'path', close: true, fill: ink,
      pts: [[g.innerX0R, g.innerY0], [g.innerX1R, g.innerY0], [g.innerX1R, g.innerY1], [g.innerX0R, g.innerY1]]
    });
    return ops;
  }

  // ---- 8. 수거식 (Circle + 45° hatch lines) ------------------------------
  function buildHatch(ink) {
    var ops = [];
    circleBase(ops, ink);
    var R = C.r - 0.15, cx = C.cx, cy = C.cy, lw = 0.62;
    var pairStep = 12.33, halfPair = 2.095;
    for (var j = -5; j <= 5; j++) {
      var base = j * pairStep;
      for (var s = -1; s <= 1; s += 2) {
        var d = base + s * halfPair;
        if (Math.abs(d) > R * Math.SQRT2 * 0.985) continue;
        var h = Math.sqrt(R * R - (d * d) / 2);
        var mx = cx + d / 2, my = cy + d / 2;
        var ux = Math.SQRT1_2, uy = -Math.SQRT1_2;
        var radialPerp = Math.abs(d) / (R * Math.SQRT2);
        var inset = (lw / 2) * radialPerp + 0.05;
        var hh = Math.max(0, h - inset);
        if (hh < 1.4) continue;
        ops.push({
          op: 'line', stroke: ink, w: lw, cap: 'butt',
          pts: [[mx - hh * ux, my - hh * uy], [mx + hh * ux, my + hh * uy]]
        });
      }
    }
    return ops;
  }

  // Outer boundary shapes in the 100-unit symbol box (used for polyline snapping)
  var CIRCLE_BOUND = { type: 'circle', cx: 50, cy: 45, r: 44.4 };
  var GATE_BOUND = { type: 'rect', cx: 50, cy: 50, x0: -34.044, y0: 30.682, x1: 134.044, y1: 69.318 };

  // Tray order (left → right), Korean names, DXF layers and ACI colors — EXACT v5 order.
  var SYMBOLS = [
    { id: 'k',     num: 1, name: '주방',     layer: '_HT_주방',     aci: 7, build: buildK,     bound: CIRCLE_BOUND },
    { id: 'w',     num: 2, name: '수세식',   layer: '_HT_수세식',   aci: 7, build: buildW,     bound: CIRCLE_BOUND },
    { id: 'sqx',   num: 3, name: '정화조',   layer: '_HT_정화조',   aci: 7, build: buildSqX,   bound: { type: 'rect', cx: 50, cy: 50, x0: 2, y0: 2, x1: 94, y1: 94 } },
    { id: 'cx',    num: 4, name: '오수받이', layer: '_HT_오수받이', aci: 7, build: buildCX,    bound: CIRCLE_BOUND },
    { id: 'slash', num: 5, name: '우수받이', layer: '_HT_우수받이', aci: 7, build: buildSlash, bound: CIRCLE_BOUND },
    { id: 'valve', num: 6, name: '마당수도', layer: '_HT_마당수도', aci: 7, build: buildValve, bound: { type: 'rect', cx: 47.35, cy: 45.75, x0: 15, y0: 0, x1: 79.7, y1: 91.5 } },
    { id: 'gate',  num: 7, name: '대문',     layer: '_HT_대문',     aci: 7, build: buildGate,  bound: GATE_BOUND, viewBox: '-38 24 176 52' },
    { id: 'hatch', num: 8, name: '수거식',   layer: '_HT_수거식',   aci: 7, build: buildHatch, bound: CIRCLE_BOUND }
  ];

  var MIN_PDF_STROKE = 0.025;

  function get(id) {
    for (var i = 0; i < SYMBOLS.length; i++) if (SYMBOLS[i].id === id) return SYMBOLS[i];
    return SYMBOLS[0];
  }

  function getOps(id, ink) {
    return get(id).build(ink || INK);
  }

  function f(n) { return (Math.round(n * 100) / 100).toString(); }

  // ---- SVG string (for the symbol tray) -----------------------------------
  function svgFor(id, size, opts) {
    opts = opts || {};
    var sym = get(id);
    var ink = opts.ink || INK;
    var ops = getOps(id, ink);
    var body = '';
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      if (op.op === 'circle') {
        body += '<circle cx="' + f(op.cx) + '" cy="' + f(op.cy) + '" r="' + f(op.r) + '" fill="' + (op.fill || 'none') + '"' +
          (op.stroke ? ' stroke="' + op.stroke + '" stroke-width="' + f(op.w) + '"' : '') + '/>';
      } else if (op.op === 'line') {
        body += '<line x1="' + f(op.pts[0][0]) + '" y1="' + f(op.pts[0][1]) + '" x2="' + f(op.pts[1][0]) + '" y2="' + f(op.pts[1][1]) +
          '" stroke="' + op.stroke + '" stroke-width="' + f(op.w) + '" stroke-linecap="' + (op.cap || 'butt') + '"/>';
      } else {
        var pts = op.pts.map(function (p) { return f(p[0]) + ',' + f(p[1]); }).join(' ');
        var tag = op.close ? 'polygon' : 'polyline';
        body += '<' + tag + ' points="' + pts + '" fill="' + (op.fill || 'none') + '"' +
          (op.stroke ? ' stroke="' + op.stroke + '" stroke-width="' + f(op.w) + '" stroke-linecap="' + (op.cap || 'butt') +
            '" stroke-linejoin="' + (op.join || 'miter') + '"' : '') + '/>';
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + (sym.viewBox || '0 0 100 100') + '" width="' + (size || 48) + '" height="' + (size || 48) +
      '" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' + body + '</svg>';
  }

  // ---- Canvas 2D (ctx is already transformed; map() -> ctx coordinates) ---
  function drawOps(ctx, ops, map, scale) {
    var devPerUnit = scale;
    try {
      var tm = ctx.getTransform ? ctx.getTransform() : null;
      if (tm) devPerUnit = Math.hypot(tm.a, tm.b) * scale;
    } catch (e) {}
    var minW = devPerUnit > 0 ? 0.7 / devPerUnit : 0;
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      var lw = Math.max(op.w || 0, minW) * scale;
      if (op.op === 'circle') {
        var c = map(op.cx, op.cy);
        ctx.beginPath();
        ctx.arc(c.x, c.y, op.r * scale, 0, Math.PI * 2);
        if (op.fill) { ctx.fillStyle = op.fill; ctx.fill(); }
        if (op.stroke) { ctx.strokeStyle = op.stroke; ctx.lineWidth = lw; ctx.stroke(); }
      } else {
        ctx.beginPath();
        for (var k = 0; k < op.pts.length; k++) {
          var q = map(op.pts[k][0], op.pts[k][1]);
          if (k === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y);
        }
        if (op.close) ctx.closePath();
        ctx.lineCap = op.cap || 'butt';
        ctx.lineJoin = op.join || 'miter';
        ctx.miterLimit = 4;
        if (op.fill) { ctx.fillStyle = op.fill; ctx.fill(); }
        if (op.stroke) { ctx.strokeStyle = op.stroke; ctx.lineWidth = lw; ctx.stroke(); }
      }
    }
  }

  // Local symbol point (0..100 box) → canvas page point, with rotation around symbol center.
  function localToPage(ann, lx, ly) {
    var sc = ann.size / 100;
    var rot = ann.rot || 0, cs = Math.cos(rot), sn = Math.sin(rot);
    var dx = (lx - 50) * sc, dy = (ly - 50) * sc;
    return { x: ann.cx + dx * cs - dy * sn, y: ann.cy + dx * sn + dy * cs };
  }
  function pageToLocal(ann, px, py) {
    var sc = ann.size / 100;
    var rot = ann.rot || 0, cs = Math.cos(rot), sn = Math.sin(rot);
    var dx = (px - ann.cx) / sc, dy = (py - ann.cy) / sc;
    return { x: 50 + dx * cs + dy * sn, y: 50 - dx * sn + dy * cs };
  }

  // Draw one symbol in canvas page coordinates.
  // ann: {sym, cx, cy, size, color, rot}
  function drawOnCanvas(ctx, ann) {
    var ops = getOps(ann.sym, INK);   // 항상 고정 검정
    var scale = ann.size / 100;
    drawOps(ctx, ops, function (lx, ly) { return localToPage(ann, lx, ly); }, scale);
  }

  // ---- PDF vector export (pdf-lib low-level operators) --------------------
  function hexToRgb(hex) {
    hex = (hex || '#000000').replace('#', '');
    if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    return [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255];
  }

  var CAP = { butt: 0, round: 1, square: 2 };
  var JOIN = { miter: 0, round: 1, bevel: 2 };

  function emitPath(PDFLib, page, pts, opt, lw) {
    var P = PDFLib;
    var ops = [P.pushGraphicsState()];
    if (opt.fill) {
      var fc = hexToRgb(opt.fill);
      ops.push(P.setFillingRgbColor(fc[0], fc[1], fc[2]));
    }
    if (opt.stroke) {
      var sc = hexToRgb(opt.stroke);
      ops.push(P.setStrokingRgbColor(sc[0], sc[1], sc[2]));
      ops.push(P.setLineWidth(lw));
      ops.push(P.setLineCap(CAP[opt.cap || 'butt']));
      ops.push(P.setLineJoin(JOIN[opt.join || 'miter']));
    }
    ops.push(P.moveTo(pts[0].x, pts[0].y));
    for (var i = 1; i < pts.length; i++) ops.push(P.lineTo(pts[i].x, pts[i].y));
    if (opt.close) ops.push(P.closePath());
    if (opt.fill && opt.stroke) ops.push(P.fillAndStroke());
    else if (opt.fill) ops.push(P.fill());
    else ops.push(P.stroke());
    ops.push(P.popGraphicsState());
    page.pushOperators.apply(page, ops);
  }

  // Export one symbol onto a pdf-lib page.
  // toPdf(x, y) converts viewport(top-left, pt) coords -> pdf-lib page coords.
  function exportToPdf(PDFLib, page, ann, toPdf) {
    var rgb = PDFLib.rgb;
    var ops = getOps(ann.sym, INK);   // 항상 고정 검정
    var size = ann.size, scale = size / 100;
    function map(lx, ly) {
      var p = localToPage(ann, lx, ly);
      return toPdf(p.x, p.y);
    }

    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      if (op.op === 'circle') {
        var c = map(op.cx, op.cy);
        var r = op.r * scale;
        var o = { x: c.x, y: c.y, xScale: r, yScale: r };
        if (op.fill) { var fc = hexToRgb(op.fill); o.color = rgb(fc[0], fc[1], fc[2]); }
        if (op.stroke) {
          var sc = hexToRgb(op.stroke);
          o.borderColor = rgb(sc[0], sc[1], sc[2]);
          o.borderWidth = Math.max(op.w * scale, MIN_PDF_STROKE);
        }
        page.drawEllipse(o);
      } else {
        var pts = op.pts.map(function (p) { return map(p[0], p[1]); });
        emitPath(PDFLib, page, pts, op, Math.max((op.w || 0) * scale, MIN_PDF_STROKE));
      }
    }
  }

  // ---- Boundary snap math --------------------------------------------------
  // Exact intersection of the ray (symbol center → target page point) with the
  // symbol's outer boundary (circle / square / rotated box) in page coordinates.
  function rayExit(id, rot, size, cx, cy, tx, ty) {
    var b = get(id).bound;
    var sc = size / 100;
    if (!sc || !isFinite(tx) || !isFinite(ty)) return { x: cx, y: cy };
    var cs = Math.cos(rot || 0), sn = Math.sin(rot || 0);
    var dx0 = (tx - cx) / sc, dy0 = (ty - cy) / sc;
    var lx = 50 + dx0 * cs + dy0 * sn;
    var ly = 50 - dx0 * sn + dy0 * cs;
    var ux = lx - b.cx, uy = ly - b.cy;
    var L = Math.hypot(ux, uy);
    if (L < 1e-9) return { x: cx, y: cy };
    var hx, hy;
    if (b.type === 'circle') {
      hx = b.cx + ux / L * b.r;
      hy = b.cy + uy / L * b.r;
    } else {
      var tmin = Infinity;
      if (Math.abs(ux) > 1e-12) {
        var t1 = ((ux > 0 ? b.x1 : b.x0) - b.cx) / ux;
        if (t1 > 0) tmin = Math.min(tmin, t1);
      }
      if (Math.abs(uy) > 1e-12) {
        var t2 = ((uy > 0 ? b.y1 : b.y0) - b.cy) / uy;
        if (t2 > 0) tmin = Math.min(tmin, t2);
      }
      if (!isFinite(tmin)) { hx = b.cx; hy = b.cy; }
      else { hx = b.cx + ux * tmin; hy = b.cy + uy * tmin; }
    }
    var rx = (hx - 50) * sc, ry = (hy - 50) * sc;
    return { x: cx + rx * cs - ry * sn, y: cy + rx * sn + ry * cs };
  }

  // Distance in page units from a page point to the symbol boundary (0 if inside).
  function hitDistance(ann, px, py) {
    var b = get(ann.sym).bound;
    var sc = ann.size / 100;
    var l = pageToLocal(ann, px, py);
    if (b.type === 'circle') {
      return Math.max(0, Math.hypot(l.x - b.cx, l.y - b.cy) - b.r) * sc;
    }
    var dx = Math.max(b.x0 - l.x, 0, l.x - b.x1);
    var dy = Math.max(b.y0 - l.y, 0, l.y - b.y1);
    return Math.hypot(dx, dy) * sc;
  }

  // ---- DXF block geometry (page pt units relative to insert point, CAD y-up) ----
  function dxfBlockPrims(id) {
    var ops = getOps(id, INK);
    var S = 0.01; // 100 symbol units = 1.0 pt
    var out = [];
    function P(lx, ly) { return [(lx - 50) * S, -(ly - 50) * S]; }
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      if (op.fill === SHADOW) continue;
      if (op.op === 'circle') {
        var c = P(op.cx, op.cy);
        out.push({ t: 'circle', cx: c[0], cy: c[1], r: op.r * S });
      } else if (op.op === 'line') {
        var a = P(op.pts[0][0], op.pts[0][1]), b = P(op.pts[1][0], op.pts[1][1]);
        out.push({ t: 'line', x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
      } else if (op.stroke) {
        var pts = op.pts.map(function (p) { var q = P(p[0], p[1]); return [q[0], q[1]]; });
        out.push({ t: 'poly', pts: pts, closed: !!op.close });
      } else if (op.fill === INK) {
        var sp = op.pts.map(function (p) { var q = P(p[0], p[1]); return [q[0], q[1]]; });
        out.push({ t: 'solid', pts: sp });
      }
    }
    return out;
  }

  global.PDFMarkSymbols = {
    INK: INK,
    SYMBOLS: SYMBOLS,
    get: get,
    getOps: getOps,
    svgFor: svgFor,
    drawOnCanvas: drawOnCanvas,
    exportToPdf: exportToPdf,
    emitPath: emitPath,
    hexToRgb: hexToRgb,
    rayExit: rayExit,
    hitDistance: hitDistance,
    localToPage: localToPage,
    pageToLocal: pageToLocal,
    dxfBlockPrims: dxfBlockPrims
  };
})(typeof window !== 'undefined' ? window : globalThis);
