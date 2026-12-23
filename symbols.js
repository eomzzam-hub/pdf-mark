/* symbols.js — exact 7 vector symbols (shared by SVG preview, canvas overlay, PDF export)
 *
 * Local coordinate box: 0..100 (y down). Every symbol is drawn in the same
 * order: bottom-right black shadow first, white fill shapes, then ink strokes.
 */
(function (global) {
  'use strict';

  var INK = '#111111';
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
    // shadow disc (offset right/down)
    ops.push({ op: 'circle', cx: C.cx + C.shx, cy: C.cy + C.shy, r: C.r, fill: SHADOW });
    // white disc with thin ink outline
    ops.push({ op: 'circle', cx: C.cx, cy: C.cy, r: C.r, fill: WHITE, stroke: ink, w: C.ow });
  }

  // ---- 1. Circle + bold K ------------------------------------------------
  function buildK(ink) {
    var ops = [];
    circleBase(ops, ink);
    // vertical stem
    ops.push({ op: 'line', pts: [[38.0, 21.8], [38.0, 70.1]], stroke: ink, w: 6.0, cap: 'butt' });
    // upper arm
    ops.push({ op: 'line', pts: [[40.0, 44.6], [66.6, 21.2]], stroke: ink, w: 5.7, cap: 'butt' });
    // lower arm
    ops.push({ op: 'line', pts: [[42.0, 45.2], [67.0, 69.3]], stroke: ink, w: 5.7, cap: 'butt' });
    return ops;
  }

  // ---- 2. Square + X (diagonals) -----------------------------------------
  function buildSqX(ink) {
    var ops = [];
    var x0 = 2, y0 = 2, s = 92, dx = 5, dy = 6;
    // shadow square
    ops.push({ op: 'path', pts: [[x0 + dx, y0 + dy], [x0 + s + dx, y0 + dy], [x0 + s + dx, y0 + s + dy], [x0 + dx, y0 + s + dy]], close: true, fill: SHADOW });
    // white square with outline + diagonals
    ops.push({
      op: 'path',
      pts: [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s]],
      close: true, fill: WHITE, stroke: ink, w: 0.8, join: 'miter'
    });
    ops.push({ op: 'line', pts: [[x0, y0], [x0 + s, y0 + s]], stroke: ink, w: 0.72, cap: 'butt' });
    ops.push({ op: 'line', pts: [[x0 + s, y0], [x0, y0 + s]], stroke: ink, w: 0.72, cap: 'butt' });
    return ops;
  }

  // ---- 3. Circle + X -----------------------------------------------------
  function buildCX(ink) {
    var ops = [];
    circleBase(ops, ink);
    var d = C.r * Math.SQRT1_2;
    ops.push({ op: 'line', pts: [[C.cx - d, C.cy - d], [C.cx + d, C.cy + d]], stroke: ink, w: 0.72, cap: 'butt' });
    ops.push({ op: 'line', pts: [[C.cx + d, C.cy - d], [C.cx - d, C.cy + d]], stroke: ink, w: 0.72, cap: 'butt' });
    return ops;
  }

  // ---- 4. Valve / bow-tie ------------------------------------------------
  function buildValve(ink) {
    var ops = [];
    var xl = 15.0, xr = 79.7, ax = 47.6;      // left edge, right edge, stem x
    var yTop = 25.0, yBot = 91.5;             // triangle outer top / bottom
    var yApexThin = 59.4, yApexThick = 60.7;  // thin triangle apex / thick V apex
    var shx = 4.9, shy = 6.25;                // shadow offset (right triangle only)

    // shadow of right triangle (shifted right/down)
    ops.push({
      op: 'path', close: true, fill: SHADOW,
      pts: [[xr + shx, yTop + shy], [ax + shx, yApexThin + shy], [xr + shx, yBot + shy]]
    });
    // left triangle (white + thin outline)
    ops.push({
      op: 'path', close: true, fill: WHITE, stroke: ink, w: 0.7, join: 'miter',
      pts: [[xl, yTop], [ax, yApexThin], [xl, yBot]]
    });
    // right triangle (white + thin outline)
    ops.push({
      op: 'path', close: true, fill: WHITE, stroke: ink, w: 0.7, join: 'miter',
      pts: [[xr, yTop], [ax, yApexThin], [xr, yBot]]
    });
    // thick vertical stem from top to centre
    ops.push({ op: 'line', pts: [[ax, 0], [ax, yApexThick]], stroke: ink, w: 3.15, cap: 'butt' });
    // thick V (bottom edges)
    ops.push({
      op: 'path', close: false, stroke: ink, w: 4.0, cap: 'butt', join: 'miter',
      pts: [[xl, yBot], [ax, yApexThick], [xr, yBot]]
    });
    return ops;
  }

  // ---- 5. Circle + bold W ------------------------------------------------
  function buildW(ink) {
    var ops = [];
    circleBase(ops, ink);
    ops.push({
      op: 'path', close: false, stroke: ink, w: 6.2, cap: 'round', join: 'round',
      pts: [[25.0, 20.5], [37.8, 64.5], [50.1, 21.4], [62.4, 64.5], [75.1, 20.5]]
    });
    return ops;
  }

  // ---- 6. Circle + 45° hatch lines --------------------------------------
  function buildHatch(ink) {
    var ops = [];
    circleBase(ops, ink);
    var R = C.r - 0.15, cx = C.cx, cy = C.cy, lw = 0.62;
    // reference pattern: pairs of lines 4.19 units apart (horizontal intercept),
    // then a wider gap 8.14, repeating every 12.33
    var pairStep = 12.33, halfPair = 2.095;
    for (var j = -5; j <= 5; j++) {
      var base = j * pairStep;
      for (var s = -1; s <= 1; s += 2) {
        var d = base + s * halfPair;            // offset of (x + y) from circle centre
        if (Math.abs(d) > R * Math.SQRT2 * 0.985) continue;
        var h = Math.sqrt(R * R - (d * d) / 2);
        var mx = cx + d / 2, my = cy + d / 2;
        var ux = Math.SQRT1_2, uy = -Math.SQRT1_2; // 45° up-right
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

  // ---- 7. Circle + single diagonal slash ---------------------------------
  function buildSlash(ink) {
    var ops = [];
    circleBase(ops, ink);
    var d = C.r * Math.SQRT1_2;
    ops.push({ op: 'line', stroke: ink, w: 0.72, cap: 'butt', pts: [[C.cx - d, C.cy + d], [C.cx + d, C.cy - d]] });
    return ops;
  }

  // Tray order (left → right). `id` stays stable so saved annotations keep their shapes.
  var SYMBOLS = [
    { id: 'k',     num: 1, name: '원 K',    build: buildK },
    { id: 'w',     num: 2, name: '원 W',    build: buildW },
    { id: 'sqx',   num: 3, name: '네모 X',  build: buildSqX },
    { id: 'cx',    num: 4, name: '원 X',    build: buildCX },
    { id: 'slash', num: 5, name: '원 /',    build: buildSlash },
    { id: 'valve', num: 6, name: '밸브',    build: buildValve },
    { id: 'hatch', num: 7, name: '원 빗금', build: buildHatch }
  ];

  // At real CAD scale (0.5~1.2 pt) the proportional strokes can drop below a
  // fraction of a device pixel. Keep a thin visible floor so lines never vanish
  // (canvas: ~0.7 device px, PDF: 0.025 pt). Large symbols are unaffected.
  var MIN_PDF_STROKE = 0.025;

  function get(id) {
    for (var i = 0; i < SYMBOLS.length; i++) if (SYMBOLS[i].id === id) return SYMBOLS[i];
    return SYMBOLS[0];
  }

  function getOps(id, ink) {
    return get(id).build(ink || INK);
  }

  function f(n) { return (Math.round(n * 100) / 100).toString(); }

  // ---- SVG string (for the symbol tray & readme) -------------------------
  function svgFor(id, size, opts) {
    opts = opts || {};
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
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="' + (size || 48) + '" height="' + (size || 48) +
      '" aria-hidden="true">' + body + '</svg>';
  }

  // ---- Canvas 2D (ctx is already transformed; map() -> ctx coordinates) --
  function drawOps(ctx, ops, map, scale) {
    // device px per symbol unit (ctx has the view transform applied)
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

  // Draw one symbol in canvas page coordinates.
  // ann: {sym, cx, cy, size, color}
  function drawOnCanvas(ctx, ann) {
    var ops = getOps(ann.sym, ann.color || INK);
    var scale = ann.size / 100;
    var ox = ann.cx - ann.size / 2, oy = ann.cy - ann.size / 2;
    drawOps(ctx, ops, function (lx, ly) { return { x: ox + lx * scale, y: oy + ly * scale }; }, scale);
  }

  // ---- PDF vector export (pdf-lib low-level operators) -------------------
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
    var ops = getOps(ann.sym, ann.color || INK);
    var size = ann.size, scale = size / 100;
    var ox = ann.cx - size / 2, oy = ann.cy - size / 2;
    function map(lx, ly) { return toPdf(ox + lx * scale, oy + ly * scale); }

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

  global.PDFMarkSymbols = {
    INK: INK,
    SYMBOLS: SYMBOLS,
    getOps: getOps,
    svgFor: svgFor,
    drawOnCanvas: drawOnCanvas,
    exportToPdf: exportToPdf,
    emitPath: emitPath,
    hexToRgb: hexToRgb
  };
})(typeof window !== 'undefined' ? window : globalThis);
