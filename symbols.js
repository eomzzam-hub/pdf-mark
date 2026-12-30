/* symbols.js — v10: 9 vector symbols (집수받이 + 오수받이와 동일한 우하단 그림자 초승달), geometry 1:1 with the original CAD blocks
 *
 * Source of truth: scratch/huyeongri/후영리.dxf blocks `_BS_주방 · _BS_수세식 · _BS_정화조 ·
 * _BS_오수받이 · _BS_우수받이 · _BS_마당수도 · _BS_수거식` (still rendered into the user's
 * reference sheet `261125-추가조사분측량_전체분-출력용rev01-*.jpg`, 121.8 px per CAD unit).
 *
 * Scale: in 후영리-Model.pdf 1 CAD block unit = 0.5533 pt (fit on 23 text pairs).
 *        Symbol box: 100 box units = `size` pt, so 1 CAD unit = 55.33 box units (U).
 *        At the fixed default size 1.0 pt that gives the exact real sizes:
 *          주방/수세식/수거식 circle  Ø 0.885 pt  (r 0.8 unit)
 *          정화조 square              0.664 pt   (1.2 unit)
 *          오수받이/우수받이 circle   Ø 0.664 pt  (r 0.6 unit)
 *          마당수도 bow-tie           0.664 pt × 0.664 pt, stem +0.590 pt
 *          대문 (unchanged, separate _BS_대문 proportions)
 *
 * Every symbol is drawn in the same order: black shadow fill first, white fill shapes,
 * then ink strokes. Colour is always pure black (DXF ACI 7).
 */
(function (global) {
  'use strict';

  var INK = '#000000';   // v6: 심볼은 항상 순수 검정 (DXF ACI 7)
  var WHITE = '#ffffff';
  var SHADOW = '#000000';

  // ---- CAD unit → box unit ------------------------------------------------
  var U = 55.33;         // box units per CAD unit (size 1.0 기준)
  var S = 0.5533;        // pt per CAD unit in the exported DXF block (0.01 pt per box unit)
  // 획 굵기 — 원본 참고 이미지(121 px/unit) 실측:
  //   원 테두리 1.20px · 사각형/밸브 세로변 1.39px · 빗금 0.8px
  //   K·W 글자획 13.35px (0.110 unit) · 마당수도 세로대 7.38px (0.061 unit)
  var TW = 0.55;         // 가는 선 (원 테두리·대각선)  ≈ 1.2px @121px/unit
  var SQW = 0.63;        // 정화조 사각형 테두리 · 마당수도 좌우 세로변 ≈ 1.39px
  var HW = 0.40;         // 수거식 빗금 선 ≈ 0.8px
  var BAR = 0.1103 * U;  // 글자 굵은 획 = 6.10 box
  var STEM = 0.061 * U;  // 마당수도 세로대 = 3.375 box

  // CAD 원점 (0,0) 이 놓이는 box 좌표 — 그림자 포함 외곽 bbox 를 0..100 안에 정중앙 배치.
  var BIG   = { ox: 48.091, oy: 45.550, r: 0.8, sh: [0.0689967, -0.1608506] };  // 주방·수세식·수거식
  var SMALL = { ox: 48.568, oy: 46.662, r: 0.6, sh: [0.0517475, -0.1206379] };  // 오수받이·우수받이
  var SQX   = { ox: 48.236, oy: 47.466 };                                         // 정화조
  var VALVE = { ox: 47.697, oy: 58.808 };                                         // 마당수도

  function P(o, p) { return [o.ox + p[0] * U, o.oy - p[1] * U]; }
  function PS(o, arr) {
    var out = [];
    for (var i = 0; i < arr.length; i++) out.push(P(o, arr[i]));
    return out;
  }
  function seg(o, a, b, w, ink) {
    return { op: 'line', pts: [P(o, a), P(o, b)], stroke: ink, w: w, cap: 'butt' };
  }
  function shadowCircle(o) {
    return { op: 'circle', cx: o.ox + o.sh[0] * U, cy: o.oy - o.sh[1] * U, r: o.r * U, fill: SHADOW };
  }
  function mainCircle(o, ink) {
    return { op: 'circle', cx: o.ox, cy: o.oy, r: o.r * U, fill: WHITE, stroke: ink, w: TW };
  }

  // ---- 1. 주방 (_BS_주방: Circle + bold K strokes) -------------------------
  var K_BARS = [
    [[-0.1880142, -0.0886315], [0.3004984, 0.3994636]],       // 위쪽 대각획
    [[-0.0214774, 0.0555816], [0.3227172, -0.4103337]],       // 아래쪽 대각획
    [[-0.2102331, 0.3994636], [-0.2102331, -0.4214299]]       // 세로획
  ];
  function buildK(ink) {
    var ops = [shadowCircle(BIG), mainCircle(BIG, ink)];
    for (var i = 0; i < K_BARS.length; i++) ops.push(seg(BIG, K_BARS[i][0], K_BARS[i][1], BAR, ink));
    return ops;
  }

  // ---- 2. 수세식 (_BS_수세식: Circle + bold W strokes) ---------------------
  var W_PTS = [
    [-0.4607569, 0.3764663], [-0.2240189, -0.4399913], [-0.0082485, 0.3642391],
    [0.2037454, -0.4422407], [0.4198170, 0.3723821]
  ];
  function buildW(ink) {
    var ops = [shadowCircle(BIG), mainCircle(BIG, ink)];
    for (var i = 0; i + 1 < W_PTS.length; i++) ops.push(seg(BIG, W_PTS[i], W_PTS[i + 1], BAR, ink));
    return ops;
  }

  // ---- 3. 정화조 (_BS_정화조: square + X diagonals + right/bottom shadow) --
  var SQ_SQUARE = [[-0.6, -0.6], [0.6, -0.6], [0.6, 0.6], [-0.6, 0.6]];
  var SQ_SHADOW = [
    [0.6637782, 0.5135777], [0.6, 0.6], [0.6, -0.6], [-0.6, -0.6],
    [-0.5362218, -0.6915954], [0.6637782, -0.6915954]
  ];
  function buildSqX(ink) {
    var ops = [];
    ops.push({ op: 'path', close: true, fill: SHADOW, pts: PS(SQX, SQ_SHADOW) });
    ops.push({ op: 'path', close: true, fill: WHITE, stroke: ink, w: SQW, join: 'miter', pts: PS(SQX, SQ_SQUARE) });
    ops.push(seg(SQX, [0.6, -0.6], [-0.6, 0.6], TW, ink));
    ops.push(seg(SQX, [-0.6, -0.6], [0.6, 0.6], TW, ink));
    return ops;
  }

  // ---- 4. 오수받이 (_BS_오수받이: small circle + X) -------------------------
  var CX_LINES = [
    [[-0.4175624, 0.4308615], [0.4175624, -0.4308615]],
    [[-0.4308615, -0.4175624], [0.4308615, 0.4175624]]
  ];
  function buildCX(ink) {
    var ops = [shadowCircle(SMALL), mainCircle(SMALL, ink)];
    for (var i = 0; i < CX_LINES.length; i++) ops.push(seg(SMALL, CX_LINES[i][0], CX_LINES[i][1], TW, ink));
    return ops;
  }

  // ---- 4b. 집수받이 (v29: 오수받이 + 우하단 그림자 초승달 + 위쪽 사분면(상단 45°~135°) 검정 채움) --
  // 정답 원본: downloads/배수설비_심볼.dxf `집수받이` 블록의 두 번째 SOLID HATCH
  //   [(-0.4176, 0.4309) → (0,0) → (0.4309, 0.4176) →(bulge 0.4142 원호)→ 왼쪽 위]
  // 오수받이 X선의 위쪽 두 광선 끝(원 위의 점, r=0.6)과 위 원호로 둘러싸인 부채꼴.
  // v10: 오수받이(_BS_오수받이)와 동일한 그림자 초승달(shadowCircle)을 먼저 깔고 그 위에 흰 원·위쪽 채움·X.
  var JIPSU_A0 = Math.atan2(0.417562362, 0.430861549);     // 오른쪽 위 광선 끝 각도 (≈ 44.1°)
  var JIPSU_A1 = Math.atan2(0.430861549, -0.417562362);    // 왼쪽 위 광선 끝 각도 (≈ 134.1°)
  var JIPSU_FILL = (function () {
    var pts = [[0, 0]];
    var N = 48;
    for (var i = 0; i <= N; i++) {
      var a = JIPSU_A0 + (JIPSU_A1 - JIPSU_A0) * i / N;
      pts.push([Math.cos(a) * 0.6, Math.sin(a) * 0.6]);
    }
    return pts;
  })();
  function buildJipsu(ink) {
    var ops = [shadowCircle(SMALL), mainCircle(SMALL, ink)];
    ops.push({ op: 'path', close: true, fill: SHADOW, pts: PS(SMALL, JIPSU_FILL) });
    for (var i = 0; i < CX_LINES.length; i++) ops.push(seg(SMALL, CX_LINES[i][0], CX_LINES[i][1], TW, ink));
    return ops;
  }

  // ---- 5. 우수받이 (_BS_우수받이: small circle + single diagonal) -----------
  function buildSlash(ink) {
    var ops = [shadowCircle(SMALL), mainCircle(SMALL, ink)];
    ops.push(seg(SMALL, [0.4314663, 0.4169374], [-0.4314663, -0.4169374], TW, ink));
    return ops;
  }

  // ---- 6. 마당수도 (_BS_마당수도: hollow bow-tie + black V legs/shadow bar + stem) ----
  // Thin bow-tie: two hollow triangles (white fill) bounded by x=±0.6 and the X diagonals.
  // Black solid polygon = thick V arms + right shadow bar (exact CAD HATCH boundary).
  var VALVE_FILL = [
    [0.0060733, -0.0951229], [0.6832323, -0.7722818], [0.6832323, 0.4277182],
    [0.6, 0.3444859], [0.6, -0.6], [0.0, 0.0],
    [-0.5737891, -0.5737891], [-0.5737891, -0.6749853]
  ];
  var VALVE_TRI_L = [[-0.6, 0.6], [-0.6, -0.6], [0.0, 0.0]];
  var VALVE_TRI_R = [[0.6, 0.6], [0.6, -0.6], [0.0, 0.0]];
  var VALVE_LINES = [
    [[-0.6, 0.6], [-0.6, -0.6], 1],
    [[0.6, -0.6], [0.6, 0.6], 1],
    [[-0.6, -0.6], [0.6, 0.6], 0],
    [[0.6, -0.6], [-0.6, 0.6], 0]
  ];
  var VALVE_STEM = [[0.0, 0.0], [0.0, 1.0656486]];
  function buildValve(ink) {
    var ops = [];
    ops.push({ op: 'path', close: true, fill: WHITE, pts: PS(VALVE, VALVE_TRI_L) });
    ops.push({ op: 'path', close: true, fill: WHITE, pts: PS(VALVE, VALVE_TRI_R) });
    ops.push({ op: 'path', close: true, fill: SHADOW, join: 'miter', pts: PS(VALVE, VALVE_FILL) });
    for (var i = 0; i < VALVE_LINES.length; i++) ops.push(seg(VALVE, VALVE_LINES[i][0], VALVE_LINES[i][1], VALVE_LINES[i][2] ? SQW : TW, ink));
    // v10: 트레이에서도 도면과 같은 순수 검정 세로선 (흰 덧칠 제거)
    ops.push(seg(VALVE, VALVE_STEM[0], VALVE_STEM[1], STEM, ink));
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
    // connector line between the two outer squares (v10: pure black in tray too — no white override)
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

  // ---- 8. 수거식 (_BS_수거식: Circle + ANSI32 hatch, scale 0.016) ----------
  // 21 diagonal lines = ANSI32 (scale 0.016) pattern lines of _BS_수거식 clipped to the r=0.8
  // circle (2 families: period +0.215526 in c=X-Y, second family c+0.07184 → perpendicular
  // gaps 6.2 px / 12.4 px at 121.6 px/unit). Phase shifted -0.018 c (1.55 px) to overlay the
  // user's reference sheet exactly (measured from the sheet). Count: 21 visible lines.
  var HATCH_LINES = [
    [[-0.67771, 0.42510], [-0.42510, 0.67771]],
    [[-0.74846, 0.28251], [-0.28251, 0.74846]],
    [[-0.79461, 0.09267], [-0.09267, 0.79461]],
    [[-0.79985, 0.01559], [-0.01559, 0.79985]],
    [[-0.79105, -0.11930], [0.11930, 0.79105]],
    [[-0.77957, -0.17965], [0.17965, 0.77957]],
    [[-0.74577, -0.28954], [0.28954, 0.74577]],
    [[-0.72423, -0.33984], [0.33984, 0.72423]],
    [[-0.67309, -0.43238], [0.43238, 0.67309]],
    [[-0.64378, -0.47492], [0.47492, 0.64378]],
    [[-0.57813, -0.55296], [0.55296, 0.57813]],
    [[-0.54187, -0.58854], [0.58854, 0.54187]],
    [[-0.46245, -0.65280], [0.65280, 0.46245]],
    [[-0.41919, -0.68138], [0.68138, 0.41919]],
    [[-0.32509, -0.73097], [0.73097, 0.32509]],
    [[-0.27392, -0.75164], [0.75164, 0.27392]],
    [[-0.16202, -0.78342], [0.78342, 0.16202]],
    [[-0.10043, -0.79367], [0.79367, 0.10043]],
    [[0.03782, -0.79911], [0.79911, -0.03782]],
    [[0.11744, -0.79133], [0.79133, -0.11744]],
    [[0.31866, -0.73380], [0.73380, -0.31866]]
  ];
  function buildHatch(ink) {
    var ops = [shadowCircle(BIG), mainCircle(BIG, ink)];
    for (var i = 0; i < HATCH_LINES.length; i++) ops.push(seg(BIG, HATCH_LINES[i][0], HATCH_LINES[i][1], HW, ink));
    return ops;
  }

  // Outer boundary shapes in the 100-unit symbol box (used for polyline snapping)
  var BIG_BOUND = { type: 'circle', cx: BIG.ox, cy: BIG.oy, r: BIG.r * U };
  var SMALL_BOUND = { type: 'circle', cx: SMALL.ox, cy: SMALL.oy, r: SMALL.r * U };
  var SQX_BOUND = { type: 'rect', cx: SQX.ox, cy: SQX.oy, x0: P(SQX, [-0.6, 0.6])[0], y0: P(SQX, [-0.6, 0.6])[1], x1: P(SQX, [0.6, -0.6])[0], y1: P(SQX, [0.6, -0.6])[1] };
  var VALVE_BOX_TL = P(VALVE, [-0.6, 1.0656486 + 0.025]);
  var VALVE_BOX_BR = P(VALVE, [0.68323, -0.77228]);
  var VALVE_BOUND = { type: 'rect', cx: (VALVE_BOX_TL[0] + VALVE_BOX_BR[0]) / 2, cy: (VALVE_BOX_TL[1] + VALVE_BOX_BR[1]) / 2, x0: VALVE_BOX_TL[0], y0: VALVE_BOX_TL[1], x1: VALVE_BOX_BR[0], y1: VALVE_BOX_BR[1] };
  var GATE_BOUND = { type: 'rect', cx: 50, cy: 50, x0: -34.044, y0: 30.682, x1: 134.044, y1: 69.318 };

  // Tray order (left → right), Korean names, DXF layers and ACI colors — v9: 9종 (집수받이 추가).
  // v29: DXF 모드에서 쓰는 실제 CAD 블록 이름 — 문방리.dxf·배수설비_심볼.dxf 의 블록 이름과 동일.
  //   (PDF 모드 DXF 내보내기의 기존 블록 이름(sym.block || sym.layer)은 그대로 둔다 → 회귀 없음)
  var SYMBOLS = [
    { id: 'k',     num: 1, name: '주방',     layer: '_HT_주방',     dxfBlock: '부엌',     aci: 7, build: buildK,     bound: BIG_BOUND,   org: [BIG.ox, BIG.oy] },
    { id: 'w',     num: 2, name: '수세식',   layer: '_HT_수세식',   dxfBlock: '수세식',   aci: 7, build: buildW,     bound: BIG_BOUND,   org: [BIG.ox, BIG.oy] },
    { id: 'sqx',   num: 3, name: '정화조',   layer: '_HT_정화조',   dxfBlock: '정화조',   aci: 7, build: buildSqX,   bound: SQX_BOUND,   org: [SQX.ox, SQX.oy] },
    { id: 'cx',    num: 7, name: '오수받이', layer: '_HT_오수받이', dxfBlock: '오수받이', aci: 7, build: buildCX,    bound: SMALL_BOUND, org: [SMALL.ox, SMALL.oy] },
    { id: 'jipsu', num: 8, name: '집수받이', layer: '_HT_집수받이', dxfBlock: '집수받이', block: '_BS_집수받이', aci: 7, build: buildJipsu, bound: SMALL_BOUND, org: [SMALL.ox, SMALL.oy] },
    { id: 'slash', num: 9, name: '우수받이', layer: '_HT_우수받이', dxfBlock: '우수받이', aci: 7, build: buildSlash, bound: SMALL_BOUND, org: [SMALL.ox, SMALL.oy] },
    { id: 'valve', num: 4, name: '마당수도', layer: '_HT_마당수도', dxfBlock: '수도',     aci: 7, build: buildValve, bound: VALVE_BOUND, org: [VALVE.ox, VALVE.oy], viewBox: '-4 -4 108 108' },
    { id: 'gate',  num: 5, name: '대문',     layer: '_HT_대문',     dxfBlock: '대문',     aci: 7, build: buildGate,  bound: GATE_BOUND,  org: [50, 50], viewBox: '-38 24 176 52' },
    { id: 'hatch', num: 6, name: '수거식',   layer: '_HT_수거식',   dxfBlock: '수거식',   aci: 7, build: buildHatch, bound: BIG_BOUND,   org: [BIG.ox, BIG.oy] }
  ];
  // v23: 트레이 번호 재배치 — 1 주방 2 수세식 3 정화조 4 마당수도 5 대문 6 수거식 7 오수받이 8 집수받이 9 우수받이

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
  // v10: 트레이 전용 흰 선 덧칠 제거 — 마당수도 세로대·대문 가로선 모두 도면과 같은 검정(#000000).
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
  // v6.4: explicit translation of the original `_BS_*` block entities (incl. solid
  // HATCH shadows, ANSI32 hatch pattern of 수거식, bulge arcs and global widths).
  // Coordinates are original CAD block units (y up); S = 0.5533 pt per unit.
  var CRESCENT_BIG = [[0.7653018, 0.2330519, -0.0740351], [0.8, 0.0, -0.7708198], [-0.6963051, -0.3939025, 1.1160878]];
  var CRESCENT_SMALL = [[0.5739763, 0.174789, -0.0740351], [0.6, 0.0, -0.7708198], [-0.5222288, -0.2954269, 1.1160878]];
  var DXF_GEO = {
    k: { org: BIG, prims: [
      { t: 'poly', w: 0.1, pts: [[-0.188014243, -0.088631467], [0.300498427, 0.399463645]] },
      { t: 'poly', w: 0.1, pts: [[-0.021477413, 0.055581594], [0.322717239, -0.41033366]] },
      { t: 'circle', cx: 0, cy: 0, r: 0.8 },
      { t: 'arc', cx: 0.068996653, cy: -0.160850573, r: 0.8, a0: 196.9367, a1: 29.49701 },
      { t: 'hatch', paths: [CRESCENT_BIG], seed: [0.3319305, -0.8566994], pxsize: 0.00287234 },
      { t: 'poly', w: 0.1, pts: [[-0.210233055, 0.399463645], [-0.210233055, -0.421429872]] }
    ] },
    w: { org: BIG, prims: [
      { t: 'hatch', paths: [CRESCENT_BIG], seed: [0.3319305, -0.8566994], pxsize: 0.00287234 },
      { t: 'circle', cx: 0, cy: 0, r: 0.8 },
      { t: 'arc', cx: 0.068996653, cy: -0.160850573, r: 0.8, a0: 196.9367, a1: 29.49701 },
      { t: 'poly', w: 0.1, pts: [W_PTS[0], W_PTS[1]] },
      { t: 'poly', w: 0.1, pts: [W_PTS[1], W_PTS[2]] },
      { t: 'poly', w: 0.1, pts: [W_PTS[2], W_PTS[3]] },
      { t: 'poly', w: 0.1, pts: [W_PTS[3], W_PTS[4]] }
    ] },
    sqx: { org: SQX, prims: [
      { t: 'poly', w: 0, pts: [[0.6, -0.6], [-0.6, 0.6]] },
      { t: 'poly', w: 0, pts: [[-0.6, -0.6], [0.6, 0.6]] },
      { t: 'poly', w: 0, closed: true, pts: [[-0.6, -0.6], [0.6, -0.6], [0.6, 0.6], [-0.6, 0.6]] },
      { t: 'poly', w: 0, pts: [[-0.6, -0.6], [-0.536221752, -0.691595373], [0.663778248, -0.691595373], [0.663778248, 0.513577741], [0.6, 0.6]] },
      { t: 'hatch', paths: [[[0.663778248, 0.513577741, 0], [0.6, 0.6, 0], [0.6, -0.6, 0], [-0.6, -0.6, 0], [-0.536221752, -0.691595373, 0], [0.663778248, -0.691595373, 0]]], seed: [0.3296836, -0.6537501], pxsize: 0.00253326 }
    ] },
    cx: { org: SMALL, prims: [
      { t: 'hatch', paths: [CRESCENT_SMALL], seed: [0.2489479, -0.6425246], pxsize: 0.00287234 },
      { t: 'circle', cx: 0, cy: 0, r: 0.6 },
      { t: 'arc', cx: 0.05174749, cy: -0.120637929, r: 0.6, a0: 196.9367, a1: 29.49701 },
      { t: 'poly', w: 0, pts: [[-0.417562362, 0.430861549], [0.417562362, -0.430861549]] },
      { t: 'poly', w: 0, pts: [[-0.430861549, -0.417562362], [0.430861549, 0.417562362]] }
    ] },
    // v29 집수받이: 오수받이 복제(그림자 초승달 HATCH + ARC + 원 + X) + 위쪽 사분면(45°~135°) SOLID HATCH
    //   정답 원본(배수설비_심볼.dxf 집수받이) 그대로: 첫 점 (-0.4176,0.4309), (0,0), (0.4309,0.4176) 에 bulge 0.4142 → 위 원호
    jipsu: { org: SMALL, prims: [
      { t: 'hatch', paths: [CRESCENT_SMALL], seed: [0.2489479, -0.6425246], pxsize: 0.00287234 },
      { t: 'hatch', paths: [[
        [-0.417562362, 0.430861549, 0.0],
        [0.0, 0.0, 0.0],
        [0.430861549, 0.417562362, 0.414213562]
      ]], seed: [-0.0077888394, 0.3612620179], pxsize: 0.0112842226 },
      { t: 'circle', cx: 0, cy: 0, r: 0.6 },
      { t: 'arc', cx: 0.05174749, cy: -0.120637929, r: 0.6, a0: 196.9367, a1: 29.49701 },
      { t: 'poly', w: 0, pts: [[-0.417562362, 0.430861549], [0.417562362, -0.430861549]] },
      { t: 'poly', w: 0, pts: [[-0.430861549, -0.417562362], [0.430861549, 0.417562362]] }
    ] },
    slash: { org: SMALL, prims: [
      { t: 'hatch', paths: [CRESCENT_SMALL], seed: [0.2489479, -0.6425246], pxsize: 0.00287234 },
      { t: 'poly', w: 0, pts: [[0.431466337, 0.416937405], [-0.431466337, -0.416937405]] },
      { t: 'circle', cx: 0, cy: 0, r: 0.6 },
      { t: 'arc', cx: 0.05174749, cy: -0.120637929, r: 0.6, a0: 196.9367, a1: 29.49701 }
    ] },
    valve: { org: VALVE, prims: [
      { t: 'poly', w: 0.05, pts: [[0, 0], [0, 1.065648619]] },
      { t: 'hatch', paths: [[
        [0.006073338, -0.095122852, 0], [0.683232275, -0.772281789, 0], [0.683232275, 0.427718211, 0],
        [0.6, 0.344485937, 0], [0.6, -0.6, 0], [0, 0, 0], [-0.573789069, -0.573789069, 0], [-0.573789069, -0.674985258, 0]
      ]], seed: [-0.1051364, -0.138836], pxsize: 0.00594975 },
      { t: 'poly', w: 0, pts: [[0.683232275, -0.772281789], [0.683232275, 0.427718211]] },
      { t: 'poly', w: 0, pts: [[0.6, -0.6], [0.6, 0.6]] },
      { t: 'poly', w: 0, pts: [[-0.6, 0.6], [-0.6, -0.6]] },
      { t: 'poly', w: 0, pts: [[-0.6, -0.6], [0.6, 0.6]] },
      { t: 'poly', w: 0, pts: [[0.6, -0.6], [-0.6, 0.6]] },
      { t: 'poly', w: 0, pts: [[0.683232275, -0.772281789], [0.006073338, -0.095122852]] },
      { t: 'poly', w: 0, pts: [[-0.573789069, -0.674985258], [0.006073338, -0.095122852]] },
      { t: 'poly', w: 0, pts: [[-0.573789069, -0.573789069], [-0.573789069, -0.674985258]] },
      { t: 'poly', w: 0, pts: [[0.6, 0.344485937], [0.683232275, 0.427718211]] }
    ] },
    hatch: { org: BIG, prims: [
      { t: 'hatchpat', pattern: 'ANSI32', scale: 0.016, angle: 0,
        paths: [[[-0.8, 0.0, 1.0], [0.8, 0.0, 1.0]]],
        seed: [-0.2663579, 0.0960788], pxsize: 0.02415639,
        lines: [
          { angle: 45.0, base: [-138.879636339, -411.728580705], offset: [-0.107763073, 0.107763073], dashes: [] },
          { angle: 45.0, base: [-138.807794259, -411.728580705], offset: [-0.107763073, 0.107763073], dashes: [] }
        ] },
      { t: 'arc', cx: 0.068996653, cy: -0.160850573, r: 0.8, a0: 196.9367, a1: 29.49701 },
      { t: 'circle', cx: 0, cy: 0, r: 0.8 },
      { t: 'hatch', paths: [CRESCENT_BIG], seed: [0.3319305, -0.8566994], pxsize: 0.00287234 }
    ] }
  };

  // opts.cad = true (v29 DXF 모드): 실제 CAD 블록 단위 그대로 — 배수설비_심볼.dxf·문방리.dxf 의 블록과 1:1.
  //   S=1, 원점 보정 없음(circle r=0.8/0.6), 대문은 1/55.25 배율 + 안쪽 채움 HATCH SOLID 2 paths.
  function dxfBlockPrims(id, opts) {
    var cad = !!(opts && opts.cad);
    var geo = DXF_GEO[id];
    var out = [];
    if (!geo) {
      var g = GATE;
      if (cad) {
        // 정답 원본 대문 블록(배수설비_심볼.dxf): 연결선 LWPOLY + 바깥 사각형 2 + 안쪽 채움 HATCH SOLID(2 paths) + 안쪽 사각형 2(LWPOLY 닫힘)
        var ScCad = 1 / 55.25;
        var Pc = function (lx, ly) { return [(lx - 50) * ScCad, -(ly - 50) * ScCad]; };
        var mapC = function (arr) { return arr.map(function (p) { return Pc(p[0], p[1]); }); };
        out.push({ t: 'poly', w: 0, pts: mapC([[g.outerX1L, 50], [g.outerX0R, 50]]) });
        out.push({ t: 'poly', closed: true, pts: mapC([[g.outerX0L, g.oy0], [g.outerX1L, g.oy0], [g.outerX1L, g.oy1], [g.outerX0L, g.oy1]]) });
        out.push({ t: 'hatch', paths: [
          mapC([[g.innerX0L, g.innerY0], [g.innerX1L, g.innerY0], [g.innerX1L, g.innerY1], [g.innerX0L, g.innerY1]]),
          mapC([[g.innerX0R, g.innerY0], [g.innerX1R, g.innerY0], [g.innerX1R, g.innerY1], [g.innerX0R, g.innerY1]])
        ], seed: Pc(g.innerX0L, g.innerY0), pxsize: 0.0047239223497979 });
        out.push({ t: 'poly', closed: true, pts: mapC([[g.innerX0L, g.innerY0], [g.innerX1L, g.innerY0], [g.innerX1L, g.innerY1], [g.innerX0L, g.innerY1]]) });
        out.push({ t: 'poly', closed: true, pts: mapC([[g.outerX0R, g.oy0], [g.outerX1R, g.oy0], [g.outerX1R, g.oy1], [g.outerX0R, g.oy1]]) });
        out.push({ t: 'poly', closed: true, pts: mapC([[g.innerX0R, g.innerY0], [g.innerX1R, g.innerY0], [g.innerX1R, g.innerY1], [g.innerX0R, g.innerY1]]) });
        return out;
      }
      // v26: 대문 — 100 box unit → 0.01 pt. buildGate() 의 inner solid 사각형 2개는 fill: ink (#000000) 라
      //      SHADOW (#000000) 와 문자열이 같아 예전 필터(fill === SHADOW 면 continue)에 통째로 걸려
      //      빠졌다. GATE 좌표에서 직접 prims 를 만들고 inner 사각형 2개는 SOLID (AcDbTrace, ACI 7) 로 내보낸다.
      //      (DXF_GEO 를 쓰는 다른 8종 심볼은 이 가지에 오지 않으므로 그림자에 영향 없음)
      var Sc = 0.01; // 100 symbol units = 1.0 pt
      var Pg = function (lx, ly) { return [(lx - 50) * Sc, -(ly - 50) * Sc]; };
      var mapPts = function (arr) { return arr.map(function (p) { return Pg(p[0], p[1]); }); };
      var a = Pg(g.outerX1L, 50), b = Pg(g.outerX0R, 50);
      out.push({ t: 'line', x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
      out.push({ t: 'poly', closed: true, pts: mapPts([[g.outerX0L, g.oy0], [g.outerX1L, g.oy0], [g.outerX1L, g.oy1], [g.outerX0L, g.oy1]]) });
      out.push({ t: 'poly', closed: true, pts: mapPts([[g.outerX0R, g.oy0], [g.outerX1R, g.oy0], [g.outerX1R, g.oy1], [g.outerX0R, g.oy1]]) });
      out.push({ t: 'solid', pts: mapPts([[g.innerX0L, g.innerY0], [g.innerX1L, g.innerY0], [g.innerX1L, g.innerY1], [g.innerX0L, g.innerY1]]) });
      out.push({ t: 'solid', pts: mapPts([[g.innerX0R, g.innerY0], [g.innerX1R, g.innerY0], [g.innerX1R, g.innerY1], [g.innerX0R, g.innerY1]]) });
      return out;
    }
    var o = geo.org;
    var S = cad ? 1 : 0.5533;
    var tx = cad ? 0 : (o.ox - 50) * 0.01, ty = cad ? 0 : (50 - o.oy) * 0.01;
    function D(x, y) { return [tx + x * S, ty + y * S]; }
    for (var k = 0; k < geo.prims.length; k++) {
      var pr = geo.prims[k];
      if (pr.t === 'circle') {
        var cc = D(pr.cx, pr.cy);
        out.push({ t: 'circle', cx: cc[0], cy: cc[1], r: pr.r * S });
      } else if (pr.t === 'arc') {
        var ac = D(pr.cx, pr.cy);
        out.push({ t: 'arc', cx: ac[0], cy: ac[1], r: pr.r * S, a0: pr.a0, a1: pr.a1 });
      } else if (pr.t === 'poly') {
        var pp = pr.pts.map(function (p) { return D(p[0], p[1]); });
        out.push({ t: 'poly', pts: pp, closed: !!pr.closed, w: (pr.w || 0) * S });
      } else if (pr.t === 'hatch') {
        var paths = pr.paths.map(function (path) {
          return path.map(function (v) { var q = D(v[0], v[1]); return [q[0], q[1], v[2]]; });
        });
        var sd = pr.seed ? D(pr.seed[0], pr.seed[1]) : [0, 0];
        out.push({ t: 'hatch', paths: paths, seed: sd, pxsize: (pr.pxsize || 0.0025) * S });
      } else if (pr.t === 'hatchpat') {
        var hp = pr.paths.map(function (path) {
          return path.map(function (v) { var q = D(v[0], v[1]); return [q[0], q[1], v[2]]; });
        });
        var lines = pr.lines.map(function (ln) {
          var bb = D(ln.base[0], ln.base[1]);
          return { angle: ln.angle, base: bb, offset: [ln.offset[0] * S, ln.offset[1] * S] };
        });
        var sd2 = pr.seed ? D(pr.seed[0], pr.seed[1]) : [0, 0];
        out.push({ t: 'hatchpat', pattern: pr.pattern, scale: pr.scale * S, angle: pr.angle, paths: hp, lines: lines, seed: sd2, pxsize: (pr.pxsize || 0.02) * S });
      }
    }
    return out;
  }

  global.PDFMarkSymbols = {
    INK: INK,
    SYMBOLS: SYMBOLS,
    UNIT: U,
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
