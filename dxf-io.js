/* dxf-io.js — Offline DXF parser / byte-preserving DXF exporter for PipeOne Manhole.
 * Parses ASCII DXF (R12~R2018, UTF-8 or CP949/EUC-KR auto-detect) into render primitives,
 * texts, layers, blocks; extracts manhole survey base data; appends TEXT entities to the
 * original DXF bytes without touching existing content.
 */
(function (global) {
  'use strict';

  /* AutoCAD ACI 1..255 palette (0xRRGGBB) from ezdxf DXF_DEFAULT_COLORS */
  var ACI = (function () {
    var raw = [0,16711680,16776960,65280,65535,255,16711935,16777215,8421504,12632256,16711680,16744319,16752762,16753486,16755422,16758605,16768100,16774200,16777158,16777199,15461355,15461459,15461617,15461838,15461978,15462111,15462278,15790320,0,16777215,255,65535,16776960,65280,16711680,16711935,16744448,16752762,16768100,16777158,15461355,15461617,15461978,15462278,0,16777215,0,16777215,0,16777215,16744319,16752762,16752762,16753486,16753486,16755422,16755422,16758605,16758605,16768100,16768100,16774200,16774200,16777158,16777158,16777199,16777199,15461355,15461355,15461459,15461459,15461617,15461617,15461838,15461838,15461978,15461978,15462111,15462111,15462278,15462278,16777215,16777215,16776960,16776960,65535,65535,65280,65280,16711680,16711680,16711935,16711935,0,0,16744319,16744319,16744319,16744319,16744319,16744319,16752762,16752762,16752762,16752762,16752762,16752762,16753486,16753486,16753486,16753486,16753486,16753486,16755422,16755422,16755422,16755422,16755422,16755422,16758605,16758605,16758605,16758605,16758605,16758605,16768100,16768100,16768100,16768100,16768100,16768100,16774200,16774200,16774200,16774200,16774200,16774200,16777158,16777158,16777158,16777158,16777158,16777158,16777199,16777199,16777199,16777199,16777199,16777199,15461355,15461355,15461355,15461355,15461355,15461355,15461459,15461459,15461459,15461459,15461459,15461459,15461617,15461617,15461617,15461617,15461617,15461617,15461838,15461838,15461838,15461838,15461838,15461838,15461978,15461978,15461978,15461978,15461978,15461978,15462111,15462111,15462111,15462111,15462111,15462111,15462278,15462278,15462278,15462278,15462278,15462278,16777215,16777215,16777215,16777215,16777215,16777215,11053395,11053395,11053395,11053395,11053395,11053395,11057975,11057975,11057975,11057975,11057975,11057975,11393254,11393254,11393254,11393254,11393254,11393254,11393814,11393814,11393814,11393814,11393814,11393814,11579568,11579568,11579568,11579568,11579568,11579568];
    return raw;
  })();

  /* CP949/KSC5601 Hangul syllable encode table (deltas from U+AC00, base64). */
  var CP949_B64 = 'AAACAgAAAAUAAAAAAAAAAQAAAAACAwcAAQAABgACAwoBBgMDEwACAgABBQABAAAAAgAAAAMDBwABAAAGAAABAgAHAAEAAAMCAwMIAQgAAgIAAQECAAABAQAFAAIDAQUAAQEGAwMIAgAGAAIDBwABAQYDAwgBCAACAgAAAAQAAAEBAAUAAgMLAAYSCAACAwcAAQgDAxMAAgIAAAYAAQEGGwACAgABBQABAQADAQAAAQMBBQABAAADAgACAwcAAQAABgAGLwAAAQMHAAEAAAYAAgsCAQYDAwoABAIbAAIBAQcAAQEAAAQABgsABgATBgMDBwADBhsAAgMGAAABAQAFBwsABgACAwcAAgcDAwcAChsAAgEBAQQAAAEBAx4AAgMHAAEBBgAAAQIAAAAFAAEAAAAAAQEAAAIDBwABAAAGAAIDBwQiAAEAAwEABAABAAAFAAACAwcAAQAABgACAwcAAgACAwMXAAIDAQUAAQEEAAADAwsjAwMHAAEIAAIDCAEBBgACAgAHAAEBBhMHGwMDBwAKAAYHAAMGAAIDAAAFAAEBAAMBAwMTAAIDAQUAAQEEAQAAAQIAAAAAAwAAAQAAAAADAAACAwcAAQAABjcAAAECAAEABAABAQECAQACAwcAAQAABgMDCwAGAxcAAgIAAQEDAAEBAQECAwMTEwcDAwcAAQgbAAIDBwABAQYTBxQGAwMIAQEGAwMHBAYAAgIAAQUAAQEGGwACAgAHAAEAAAAFAAIDBwABAAAFAAACAwcAAQAAPgACAwEABAABAAAFAAACAwcAAQAABhMjAAIDDAYHExsDMwACAwYABCIbAwMHAAMiAAICAAcAAQgDAwcACgMDBwABAQYAAgMHAAEAAAADAAAAAgMHAAEAAAYAAg4BIgACAwcAAQAABQAAAgMHAAEBBgACAwcAAQAABgMMAQgAAgMHAAEBBgMQGgcDAwcAAQEGAwMIAQEGAAIDBwABAQYTBxsAAgMHAgEGAAIDBwABAQYAAgMHAAEBAAIAHQACAwcAAQEGAAIBAAAAAAUAAQEAAgEAAAIDBwABAAAABQAGDCIAAgMBBQABAQAEAAACAwcAAQAABgACAwoAAAEEGwABAAMBBQABAQYDDwAiAwMIAQEGAwMIAQgAAAECAAAABQABAQMBAAMDCAEIGwMDEwMDBwIIAwMHAiQAAgIAAQUAAQAAAQECAAAAAAIAAAAABAABAQMCAAIDBwABAAADAgACDCYAAgIAAQUAAQEABQACAgAHAAEAAAYAAgMIAQAAAwIDFwAAAQMHAAEBBgMPBxMHAAIDBwAKAxcAAgIAAAAFAAEBAwABBwsHGwACAwwGAwMHAgEGAAIDBwABJAACAwEFAAEBAAAEAAIDAQUAAQAABQAAAgMHAAEAAAYADicAAgIABwIAAAYUBgAOAAEAACIAAgMHAAM+GxQGAAIDBwIBWhQGAwMHACYAAgMHAAEBBgABAAIAAAAFAAEAAAMCAAIDBwABAAAGAAIDBwABAQYDAwcEBgAAAAACAAEABAABAAAEAQACAwcAAQAABgACAwcAAQAABgMDDAYAAAEDAQUAAQEDAgACAwwGAwMHAgAHAwMHAAEIAAIDBwABAQYAAgIABwABAQEBAAETBwACAwcEBgACAwcAAQEGAAYHAgEGAAIDAAYAAQEiAAICAAYAAAEBBAEAAQADBwACAAUAAAIDBwACABsiAAIDAQUAAgAGAwMzFwACAgABBQADBgACDwcTBwMDBwAKGwACAwcAAwYTBxsDLAYAAgMBBAAACgMDBwsAAgMHAAEBBgACAAABAAAEAAABAAADAAEAAgMHAAEAAAYAAgMCBAABAQMBAAMDCAoAAgABAAAABQAAAAAAAAEBAQACAwcAAQEGAAABAwEABAAAAAAAAwAAAAMDBwABAAcAAgMAAAECAAABAQEEAAIDBwABAAAGAAILAgEGAAIDBwABAQYAAgMHAAEBBgACAwAABQABAQYAAgMHAAIABgACAwcAAwYAAgMHAAEBBgACAwcAAQEBBAACAwUBAAEBAAAAAAAAAAMDBwIIAAIDAAAEAAABAAAAAwEAAgEAAAEFAAEAAAAFAAIDBwABAAAGAAIBAQcEBgMDEwACAwEFAAEBAAUAAgMHAAEBBgMDBwACAAYbAAIDAQUAAQEAAAMAAAYIAQEGEwAGAwMHAAEBBgACEAYAAgMAAAUAAQEGEwcbAAIDBwABCAMDBwsAAgMHAAEBIgACAgABBQABAQACAAEAAgEBAgQAAQAABgACAwcAAQAABgMQIgACAwcAAQAABhQGEyMAAgMHAAEBAQQABgsHEwcDAwcAHwYAAgMHAAMGEwAiGxsPAgEiAAIDBwADAAQAAAIBAQcAAQAAAAUAAgMHAAEAAAYDAQEHBCIAAgMHAAEAAAYAAgMHAAEBBgMPBwMQBgACAwcAAQEGAwMMIgMDBwABAQYPCwACAwcAAQEGEwcDFwMDBwABAQYDAwcEBgACAwcAAQEiAAICAAAGAAEBBgACAwcAAQEGAAIDBwABAAAGABMiAAICAAcAAQAABgACAwcAAQEGAwMHAAEAAAYbAAIDBwABAQYAAgMHBAYUBgcTGwACAwcAAQEGAwMMBhQGAAIDBwABAQYDAwcLAAIDBwADIgACAwcAAQEGAAIDAAYAAQAABgACAwcAAQAABhQiAAIDAQUAAQAABgACAwcAAQEGAw8HAxcAAgMHAAEBBAEDFxsDDgEGGwACAwcAAQEGEwcbAAIDBwADBgMDBwQGAAICAAEFAAEIAwMHAAoAAgMHAAEBBgAAAQMBBQABAAADAgACAwcAAQAABgA2AAIDBwABAAAGAAIDBwABAQYDAwcAAgAGBwgBCAACAwcAAQEGFCIDFwMDCAEIAAICAAEFAAEBBhQiAwMHAggDAwcCAQYDAwcAASQAAgMHAAEBBgACAwQCAAEBBgACAwcAAQAABhQiAAIDAQUAAQEGAAIDBwABAQYAAgMHAAEAAAYDAwgKAAIDBAIAAQEDAgACAwoBBgACDgEGAAIDCAEBBgMDCAEIAAIDBAICAQYDAwcEBgACAwwGAAIDBwABAQYAAgMHAgEGAAIBAAAABgABAQMCAwMHAAMGAAIDBwABAQ==';
  var _hangulTable = null;
  var _symMap = { 0x00D7: 0xA1BF, 0x00B7: 0xA1A4, 0x00B0: 0xA1C6, 0x33A1: 0xA7B3, 0x33A5: 0xA7A9, 0x00D8: 0xA8AA, 0x321C: 0xA2DF, 0x2192: 0xA1E6, 0x2190: 0xA1E7, 0x2191: 0xA1E8, 0x2193: 0xA1E9, 0x2018: 0xA1AE, 0x2019: 0xA1AF, 0x201C: 0xA1B0, 0x201D: 0xA1B1, 0x2026: 0xA1A6, 0x203B: 0xA1D8, 0x2030: 0xA2B6, 0x339C: 0xA7AE, 0x339D: 0xA7AF, 0x339E: 0xA7B0, 0x338F: 0xA7B8 };
  function getHangulTable() {
    if (_hangulTable) return _hangulTable;
    var bin = atob(CP949_B64), out = new Uint16Array(bin.length), u = 0xABFF;
    for (var i = 0; i < bin.length; i++) { u += 1 + bin.charCodeAt(i); out[i] = u; }
    _hangulTable = out;
    return out;
  }
  /* Encode JS string to CP949 bytes (ASCII, Hangul syllables, common symbols). */
  function encodeCP949(str) {
    var tbl = getHangulTable();
    var bytes = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) { bytes.push(c); continue; }
      if (c >= 0xAC00 && c <= 0xD7A3) {
        // binary search in table
        var lo = 0, hi = tbl.length - 1, found = -1;
        while (lo <= hi) { var mid = (lo + hi) >> 1; var v = tbl[mid]; if (v === c) { found = mid; break; } if (v < c) lo = mid + 1; else hi = mid - 1; }
        if (found >= 0) { var row = (found / 94) | 0, col = found % 94; bytes.push(0xB0 + row, 0xA1 + col); continue; }
      }
      if (_symMap[c]) { bytes.push(_symMap[c] >> 8, _symMap[c] & 0xFF); continue; }
      bytes.push(0x3F);
    }
    return new Uint8Array(bytes);
  }

  function encodeText(str, encoding) {
    if (encoding === 'cp949') return encodeCP949(str);
    return new TextEncoder().encode(str);
  }

  function bytesToLatin1(u8) {
    // True 1:1 byte mapping (TextDecoder('latin1') is windows-1252 and corrupts 0x80-0x9F CP949 bytes!)
    var out = [], CH = 0x8000;
    for (var i = 0; i < u8.length; i += CH) out.push(String.fromCharCode.apply(null, u8.subarray(i, i + CH)));
    return out.join('');
  }

  function decodeBytes(bytes) {
    var text = null, encoding = 'utf-8';
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      encoding = 'utf-8';
    } catch (e) {
      try {
        text = new TextDecoder('euc-kr').decode(bytes);
        encoding = 'cp949';
      } catch (e2) {
        text = new TextDecoder('utf-8').decode(bytes);
        encoding = 'utf-8';
      }
    }
    // Strip UTF-8 BOM char if present
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    return { text: text, encoding: encoding };
  }

  function cleanText(s) {
    return s.replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±');
  }
  function cleanMText(s) {
    return cleanText(s.replace(/\\P/g, ' ').replace(/\\~/g, ' ')
      .replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '')).trim();
  }

  /* ---------- primitive builders ---------- */
  function mkLine(l, c, x1, y1, x2, y2) {
    return { k: 0, l: l, c: c, x1: x1, y1: y1, x2: x2, y2: y2,
      minx: Math.min(x1, x2), miny: Math.min(y1, y2), maxx: Math.max(x1, x2), maxy: Math.max(y1, y2) };
  }
  function mkPoly(l, c, pts, closed, w) {
    var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (var i = 0; i < pts.length; i += 2) {
      var x = pts[i], y = pts[i + 1];
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (y < miny) miny = y; if (y > maxy) maxy = y;
    }
    return { k: 1, l: l, c: c, pts: pts, closed: closed ? 1 : 0, w: w || 0, minx: minx, miny: miny, maxx: maxx, maxy: maxy };
  }
  /* v30: HATCH SOLID · SOLID(채움) — 닫힌 경계(들)을 evenodd 로 채운다. */
  function mkFill(l, c, paths) {
    var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (var p = 0; p < paths.length; p++) {
      var a = paths[p];
      for (var i = 0; i < a.length; i += 2) {
        var x = a[i], y = a[i + 1];
        if (x < minx) minx = x; if (x > maxx) maxx = x;
        if (y < miny) miny = y; if (y > maxy) maxy = y;
      }
    }
    return { k: 5, l: l, c: c, paths: paths, minx: minx, miny: miny, maxx: maxx, maxy: maxy };
  }
  /* LWPOLYLINE/HATCH 경계의 bulge(원호) 구간을 점 배열로 펼친다. b = tan(θ/4), θ>0 = 반시계.
   * v30: 원호 중심은 현의 왼쪽 법선 방향(mid + (-dy,dx)/c * c/(2 tan(θ/2))) — 기존 emitPoly 는 부호가 반대여서 팽창한 원호가 잘못 그려졌다. */
  function expandBulgedPts(xs, ys, bul, closed) {
    var n = xs.length, out = [];
    var segs = closed ? n : n - 1;
    for (var s = 0; s < segs; s++) {
      var i0 = s, i1 = (s + 1) % n;
      var x0 = xs[i0], y0 = ys[i0], x1 = xs[i1], y1 = ys[i1], b = bul ? bul[i0] : 0;
      if (s === 0) out.push(x0, y0);
      if (!b) { out.push(x1, y1); continue; }
      var dx = x1 - x0, dy = y1 - y0, c2 = Math.sqrt(dx * dx + dy * dy);
      if (c2 < 1e-12) { out.push(x1, y1); continue; }
      var theta = 4 * Math.atan(b);
      var mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      var off = c2 / (2 * Math.tan(theta / 2));
      var ccx = mx + (-dy / c2) * off, ccy = my + (dx / c2) * off;
      var rr = c2 / (2 * Math.sin(Math.abs(theta) / 2));
      var a0 = Math.atan2(y0 - ccy, x0 - ccx);
      var steps = Math.max(2, Math.min(24, Math.ceil(Math.abs(theta) / (Math.PI / 12))));
      for (var q = 1; q < steps; q++) {
        var aa = a0 + theta * q / steps;
        out.push(ccx + rr * Math.cos(aa), ccy + rr * Math.sin(aa));
      }
      out.push(x1, y1);
    }
    return out;
  }
  function mkCircle(l, c, cx, cy, r) {
    return { k: 2, l: l, c: c, cx: cx, cy: cy, r: r, minx: cx - r, miny: cy - r, maxx: cx + r, maxy: cy + r };
  }
  function mkArc(l, c, cx, cy, r, a0, a1) {
    // angle bbox: sample endpoints + cardinal angles inside sweep (CCW from a0 to a1)
    var pts = [cx + r * Math.cos(a0), cy + r * Math.sin(a0), cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
    var TWO = Math.PI * 2;
    var s = a0 % TWO; if (s < 0) s += TWO;
    var e = a1 % TWO; if (e < 0) e += TWO;
    if (e < s) e += TWO;
    for (var q = 0; q < 4; q++) {
      var ang = q * Math.PI / 2;
      if (ang < s) ang += TWO;
      if (ang <= e) pts.push(cx + r * Math.cos(ang), cy + r * Math.sin(ang));
    }
    var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (var i = 0; i < pts.length; i += 2) {
      if (pts[i] < minx) minx = pts[i]; if (pts[i] > maxx) maxx = pts[i];
      if (pts[i + 1] < miny) miny = pts[i + 1]; if (pts[i + 1] > maxy) maxy = pts[i + 1];
    }
    return { k: 3, l: l, c: c, cx: cx, cy: cy, r: r, a0: a0, a1: a1, minx: minx, miny: miny, maxx: maxx, maxy: maxy };
  }
  function mkPoint(l, c, x, y) {
    return { k: 4, l: l, c: c, x: x, y: y, minx: x, miny: y, maxx: x, maxy: y };
  }
  function textWidth(str, h, wf) {
    var w = 0;
    for (var i = 0; i < str.length; i++) w += str.charCodeAt(i) > 0xFF ? 0.92 : 0.56;
    return w * h * (wf || 1);
  }
  function mkText(l, c, x, y, h, text, rot, wf, ha, va, ax, ay, style) {
    var w = textWidth(text, h, wf), hh = h;
    var px = (ha || va) ? ax : x, py = (ha || va) ? ay : y;
    var dx = 0;
    if (ha === 1) dx = -w / 2; else if (ha === 2) dx = -w;
    var dy = 0;
    if (va === 1) dy = 0; else if (va === 2) dy = -h * 0.4; else if (va === 3) dy = -h * 0.8;
    var cs = Math.cos(rot || 0), sn = Math.sin(rot || 0);
    var corners = [[dx, dy], [dx + w, dy], [dx, dy + hh], [dx + w, dy + hh]];
    var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (var i = 0; i < 4; i++) {
      var cx = px + corners[i][0] * cs - corners[i][1] * sn;
      var cy = py + corners[i][0] * sn + corners[i][1] * cs;
      if (cx < minx) minx = cx; if (cx > maxx) maxx = cx;
      if (cy < miny) miny = cy; if (cy > maxy) maxy = cy;
    }
    return { x: x, y: y, h: h, rot: rot || 0, text: text, l: l, c: c, wf: wf || 1, ha: ha || 0, va: va || 0, ax: ax, ay: ay,
      w: w, style: style || 'Standard', minx: minx, miny: miny, maxx: maxx, maxy: maxy };
  }

  /* ---------- main parser ---------- */
  function parse(bytes) {
    var t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    var dec = decodeBytes(bytes);
    var text = dec.text, len = text.length, pos = 0;
    var gc = 0, gv = '', hasPending = false;

    function nextPair() {
      if (hasPending) { hasPending = false; return true; }
      if (pos >= len) return false;
      var nl = text.indexOf('\n', pos);
      var codeStr, valStr;
      if (nl < 0) { codeStr = text.slice(pos); pos = len; valStr = ''; }
      else {
        codeStr = text.slice(pos, nl); pos = nl + 1;
        var nl2 = text.indexOf('\n', pos);
        if (nl2 < 0) { valStr = text.slice(pos); pos = len; }
        else { valStr = text.slice(pos, nl2); pos = nl2 + 1; }
      }
      if (valStr.charCodeAt(valStr.length - 1) === 13) valStr = valStr.slice(0, -1);
      gc = parseInt(codeStr, 10);
      gv = valStr;
      return true;
    }

    var header = { acadVer: '', codepage: '', handseed: '', extmin: null, extmax: null, insunits: 0, ltscale: 1, textstyle: '' };
    var layers = [], layerIndex = {}, layerMap = {}, styles = [], linetypes = [];
    var blocks = {};
    var prims = [], texts = [], inserts = [], rawEntities = [];
    var entityCount = 0;
    var meta = { layerTableOwner: '2', layerTableHandle: '', plotStyle: 'F', layerLineweight: '-3', layerLinetype: 'Continuous', modelOwner: '1F' };

    function getLayerIdx(name) {
      if (name === undefined || name === null || name === '') name = '0';
      var i = layerIndex[name];
      if (i !== undefined) return i;
      i = layers.length;
      layerIndex[name] = i;
      var L = { name: name, color: 7, flags: 0, off: false, linetype: 'Continuous', count: 0, unknown: true };
      layers.push(L); layerMap[name] = L;
      return i;
    }

    /* read pairs of current record until next 0 (left pending) */
    var recCodes = [], recVals = [];
    function readRecord() {
      var n = 0;
      while (nextPair()) {
        if (gc === 0) { hasPending = true; break; }
        recCodes[n] = gc; recVals[n] = gv; n++;
      }
      return n;
    }

    /* --- HEADER --- */
    function parseHeader() {
      var v = '';
      while (nextPair()) {
        if (gc === 0 && gv === 'ENDSEC') return;
        if (gc === 9) { v = gv; continue; }
        if (v === '$ACADVER' && gc === 1) header.acadVer = gv;
        else if (v === '$DWGCODEPAGE' && gc === 3) header.codepage = gv;
        else if (v === '$HANDSEED' && gc === 5) header.handseed = gv.trim();
        else if (v === '$EXTMIN') { if (gc === 10) { header.extmin = header.extmin || [0, 0]; header.extmin[0] = parseFloat(gv); } else if (gc === 20) { header.extmin = header.extmin || [0, 0]; header.extmin[1] = parseFloat(gv); } }
        else if (v === '$EXTMAX') { if (gc === 10) { header.extmax = header.extmax || [0, 0]; header.extmax[0] = parseFloat(gv); } else if (gc === 20) { header.extmax = header.extmax || [0, 0]; header.extmax[1] = parseFloat(gv); } }
        else if (v === '$INSUNITS' && gc === 70) header.insunits = parseInt(gv, 10) || 0;
        else if (v === '$LTSCALE' && gc === 40) header.ltscale = parseFloat(gv) || 1;
        else if (v === '$TEXTSTYLE' && gc === 7) header.textstyle = gv;
      }
    }

    /* --- TABLES --- */
    function parseTables() {
      var curTable = '', firstLayer = true;
      while (nextPair()) {
        if (gc === 0) {
          var t = gv.trim();
          if (t === 'ENDSEC') return;
          if (t === 'TABLE') {
            curTable = '__pending__';
            continue;
          }
          if (t === 'ENDTAB') { curTable = ''; continue; }
          if (curTable === 'LAYER' && t === 'LAYER') {
            var n = readRecord();
            var L = { name: '', color: 7, flags: 0, off: false, linetype: 'Continuous', count: 0 };
            var handle = '', owner = '';
            for (var i = 0; i < n; i++) {
              var c = recCodes[i], val = recVals[i];
              if (c === 2) L.name = val;
              else if (c === 62) { var col = parseInt(val, 10); L.off = col < 0; L.color = Math.abs(col) || 7; }
              else if (c === 70) L.flags = parseInt(val, 10) || 0;
              else if (c === 6) L.linetype = val;
              else if (c === 5) handle = val;
              else if (c === 330) owner = val;
              else if (c === 370) meta.layerLineweight = val.trim();
              else if (c === 390) meta.plotStyle = val.trim();
            }
            if (firstLayer && owner) { meta.layerTableOwner = owner; }
            if (firstLayer && L.linetype) meta.layerLinetype = L.linetype;
            firstLayer = false;
            if (L.name && layerIndex[L.name] === undefined) {
              layerIndex[L.name] = layers.length;
              L.handle = handle;
              layers.push(L); layerMap[L.name] = L;
            }
          } else if (curTable === 'STYLE' && t === 'STYLE') {
            var n2 = readRecord();
            var S = { name: '', font: '', bigfont: '' };
            for (var j = 0; j < n2; j++) {
              if (recCodes[j] === 2) S.name = recVals[j];
              else if (recCodes[j] === 3) S.font = recVals[j];
              else if (recCodes[j] === 4) S.bigfont = recVals[j];
            }
            if (S.name) styles.push(S);
          } else if (curTable === 'LTYPE' && t === 'LTYPE') {
            var n3 = readRecord();
            var ltName = '';
            for (var j3 = 0; j3 < n3; j3++) { if (recCodes[j3] === 2) { ltName = recVals[j3]; break; } }
            if (ltName) linetypes.push(ltName);
          } else {
            readRecord();
          }
        } else if (curTable === '__pending__') {
          if (gc === 2) curTable = gv.trim();
          else if (gc === 5) meta.layerTableHandle = gv.trim();
        }
      }
    }

    /* --- BLOCKS --- */
    function parseBlocks() {
      var curBlock = null;
      while (nextPair()) {
        if (gc !== 0) continue;
        var t = gv.trim();
        if (t === 'ENDSEC') return;
        if (t === 'BLOCK') {
          var n = readRecord();
          var B = { name: '', bx: 0, by: 0, owner: '', entities: [] };
          for (var i = 0; i < n; i++) {
            if (recCodes[i] === 2) B.name = recVals[i];
            else if (recCodes[i] === 10) B.bx = parseFloat(recVals[i]) || 0;
            else if (recCodes[i] === 20) B.by = parseFloat(recVals[i]) || 0;
            else if (recCodes[i] === 330) B.owner = recVals[i];
          }
          if (B.name === '*Model_Space' && B.owner) meta.modelOwner = B.owner;
          curBlock = B;
          blocks[B.name] = B;
          continue;
        }
        if (t === 'ENDBLK') { readRecord(); curBlock = null; continue; }
        recN = readRecord();   // v29 fix: 블록 내부 엔티티도 recN 을 설정해야 readEntityInto 가 읽는다 (PipeOne Manhole 원본은 0 이라 블록 형상이 비어 있었음)
        if (curBlock) readEntityInto(t, curBlock.entities);
        // ignore stray entities outside block
      }
    }

    /* v30: HATCH SOLID 경계 파싱 (현재 record = recCodes/recVals[0..recN)).
     *   boundary path(92): 비트2=폴리라인 경계(72 bulge, 73 닫힘, 93 꼭짓점 수 → 10/20/42)
     *                      아니면 에지 경계(93 에지 수 → 72 에지 종류: 1 선, 2 원호)
     *   반환: 닫힌 경계 점 배열(Float64Array) 목록. 패턴 빗금(ANSI32·AR-CONC 등)은 null(기존처럼 안 그림). */
    function parseHatchBoundaries() {
      var i = 0, pat = '', solid = false, got70 = false, nPaths = 0;
      while (i < recN) {
        var c = recCodes[i], val = recVals[i];
        if (c === 2 && !pat) pat = String(val).trim();
        else if (c === 70 && !got70) { solid = (parseInt(val, 10) & 1) === 1; got70 = true; }
        else if (c === 91) { nPaths = parseInt(val, 10) || 0; i++; break; }
        i++;
      }
      if (!(solid || pat.toUpperCase() === 'SOLID')) return null;
      var paths = [];
      for (var p = 0; p < nPaths; p++) {
        while (i < recN && recCodes[i] !== 92) i++;
        if (i >= recN) break;
        var flags = parseInt(recVals[i], 10) || 0; i++;
        var j;
        if (flags & 2) {
          var closedP = 1, nv = 0;
          while (i < recN && recCodes[i] !== 93) {
            if (recCodes[i] === 73) closedP = parseInt(recVals[i], 10) || 0;
            i++;
          }
          if (i < recN) { nv = parseInt(recVals[i], 10) || 0; i++; }
          var xs = [], ys = [], bul = [];
          while (nv > 0 && i < recN) {
            if (recCodes[i] === 10) {
              var x = +recVals[i]; i++;
              var y = 0, b = 0;
              while (i < recN && (recCodes[i] === 20 || recCodes[i] === 30 || recCodes[i] === 42)) {
                if (recCodes[i] === 20) y = +recVals[i];
                else if (recCodes[i] === 42) b = +recVals[i] || 0;
                i++;
              }
              xs.push(x); ys.push(y); bul.push(b); nv--;
            } else if (recCodes[i] === 97) break;
            else i++;
          }
          if (xs.length >= 2) {
            var hasB = false;
            for (j = 0; j < bul.length; j++) if (bul[j]) { hasB = true; break; }
            var pts;
            if (hasB) pts = expandBulgedPts(xs, ys, bul, closedP !== 0);
            else {
              pts = [];
              for (j = 0; j < xs.length; j++) pts.push(xs[j], ys[j]);
            }
            paths.push(new Float64Array(pts));
          }
          while (i < recN && recCodes[i] === 97) { i++; while (i < recN && recCodes[i] === 330) i++; }
        } else {
          var nEdges = 0;
          while (i < recN && recCodes[i] !== 93) i++;
          if (i < recN) { nEdges = parseInt(recVals[i], 10) || 0; i++; }
          var ex = [], ey = [], bad = false;
          for (var e = 0; e < nEdges && i < recN; e++) {
            while (i < recN && recCodes[i] !== 72) i++;
            if (i >= recN) { bad = true; break; }
            var et = parseInt(recVals[i], 10) || 0; i++;
            if (et === 1) {
              var sx = null, sy = null, exx = null, eyy = null;
              while (i < recN && recCodes[i] !== 72 && recCodes[i] !== 97) {
                var cc1 = recCodes[i], v1 = recVals[i];
                if (cc1 === 10) sx = +v1; else if (cc1 === 20) sy = +v1;
                else if (cc1 === 11) exx = +v1; else if (cc1 === 21) eyy = +v1;
                i++;
              }
              if (sx === null || sy === null || exx === null || eyy === null) { bad = true; break; }
              if (!ex.length) { ex.push(sx); ey.push(sy); }
              ex.push(exx); ey.push(eyy);
            } else if (et === 2) {
              var cx = 0, cy = 0, r = 0, a0 = 0, a1 = 0, ccw = 1;
              while (i < recN && recCodes[i] !== 72 && recCodes[i] !== 97) {
                var cc2 = recCodes[i], v2 = recVals[i];
                if (cc2 === 10) cx = +v2; else if (cc2 === 20) cy = +v2;
                else if (cc2 === 40) r = +v2;
                else if (cc2 === 50) a0 = +v2; else if (cc2 === 51) a1 = +v2;
                else if (cc2 === 73) ccw = parseInt(v2, 10) || 0;
                i++;
              }
              var t0 = a0 * Math.PI / 180, t1 = a1 * Math.PI / 180;
              if (ccw) { while (t1 < t0) t1 += Math.PI * 2; }
              else { while (t1 > t0) t1 -= Math.PI * 2; }
              var nS = Math.max(2, Math.min(24, Math.ceil(Math.abs(t1 - t0) / (Math.PI / 16))));
              if (!ex.length) { ex.push(cx + r * Math.cos(t0)); ey.push(cy + r * Math.sin(t0)); }
              for (var q2 = 1; q2 <= nS; q2++) {
                var tq = t0 + (t1 - t0) * q2 / nS;
                ex.push(cx + r * Math.cos(tq)); ey.push(cy + r * Math.sin(tq));
              }
            } else { bad = true; break; }
          }
          if (!bad && ex.length >= 3) {
            var ea = new Float64Array(ex.length * 2);
            for (var ek = 0; ek < ex.length; ek++) { ea[ek * 2] = ex[ek]; ea[ek * 2 + 1] = ey[ek]; }
            paths.push(ea);
          }
          while (i < recN && recCodes[i] === 97) { i++; while (i < recN && recCodes[i] === 330) i++; }
        }
      }
      return paths.length ? paths : null;
    }

    /* Parse current record (already in recCodes/recVals) as entity of type `type` into list. */
    function readEntityInto(type, list) {
      var i, c, val;
      var layerName = '0', color = 0;
      for (i = 0; i < recN; i++) { c = recCodes[i]; if (c === 8) layerName = recVals[i]; else if (c === 62) color = Math.abs(parseInt(recVals[i], 10)) || 0; }
      if (type === 'LINE') {
        var x1 = 0, y1 = 0, x2 = 0, y2 = 0;
        for (i = 0; i < recN; i++) { c = recCodes[i]; val = recVals[i]; if (c === 10) x1 = +val; else if (c === 20) y1 = +val; else if (c === 11) x2 = +val; else if (c === 21) y2 = +val; }
        list.push({ t: 'LINE', layer: layerName, color: color, x1: x1, y1: y1, x2: x2, y2: y2 });
      } else if (type === 'LWPOLYLINE') {
        var xs = [], ys = [], bul = [], flags = 0, cw = 0;
        for (i = 0; i < recN; i++) {
          c = recCodes[i]; val = recVals[i];
          if (c === 70) flags = parseInt(val, 10) || 0;
          else if (c === 43) cw = +val || 0;
          else if (c === 10) { xs.push(+val); ys.push(0); bul.push(0); }
          else if (c === 20) { if (xs.length) ys[ys.length - 1] = +val; }
          else if (c === 42) { if (bul.length) bul[bul.length - 1] = +val; }
        }
        list.push({ t: 'POLY', layer: layerName, color: color, xs: xs, ys: ys, bul: bul, closed: !!(flags & 1), constWidth: cw });
      } else if (type === 'CIRCLE') {
        var cx = 0, cy = 0, r = 0;
        for (i = 0; i < recN; i++) { c = recCodes[i]; val = recVals[i]; if (c === 10) cx = +val; else if (c === 20) cy = +val; else if (c === 40) r = +val; }
        list.push({ t: 'CIRCLE', layer: layerName, color: color, cx: cx, cy: cy, r: r });
      } else if (type === 'ARC') {
        var ax = 0, ay = 0, ar = 0, a0 = 0, a1 = 90;
        for (i = 0; i < recN; i++) { c = recCodes[i]; val = recVals[i]; if (c === 10) ax = +val; else if (c === 20) ay = +val; else if (c === 40) ar = +val; else if (c === 50) a0 = +val; else if (c === 51) a1 = +val; }
        list.push({ t: 'ARC', layer: layerName, color: color, cx: ax, cy: ay, r: ar, a0: a0 * Math.PI / 180, a1: a1 * Math.PI / 180 });
      } else if (type === 'POINT') {
        var px = 0, py = 0;
        for (i = 0; i < recN; i++) { c = recCodes[i]; if (c === 10) px = +recVals[i]; else if (c === 20) py = +recVals[i]; }
        list.push({ t: 'POINT', layer: layerName, color: color, x: px, y: py });
      } else if (type === 'TEXT') {
        var tx = 0, ty = 0, th = 1, tstr = '', trot = 0, twf = 1, tha = 0, tva = 0, tax = 0, tay = 0, tstyle = 'Standard', hasAlign = false;
        for (i = 0; i < recN; i++) {
          c = recCodes[i]; val = recVals[i];
          if (c === 10) tx = +val; else if (c === 20) ty = +val;
          else if (c === 40) th = +val || 1;
          else if (c === 1) tstr = val;
          else if (c === 50) trot = +val || 0;
          else if (c === 41) twf = +val || 1;
          else if (c === 72) { tha = parseInt(val, 10) || 0; hasAlign = true; }
          else if (c === 73) { tva = parseInt(val, 10) || 0; hasAlign = true; }
          else if (c === 11) tax = +val; else if (c === 21) tay = +val;
          else if (c === 7) tstyle = val;
        }
        if (hasAlign && (tha || tva)) { if (tax === 0 && tay === 0) { tax = tx; tay = ty; } }
        list.push({ t: 'TEXT', layer: layerName, color: color, x: tx, y: ty, h: th, text: cleanText(tstr), rawText: tstr, rot: trot * Math.PI / 180, wf: twf, ha: tha, va: tva, ax: tax, ay: tay, style: tstyle });
      } else if (type === 'MTEXT') {
        var mx = 0, my = 0, mh = 1, mstr = '', mchunks = [], mrot = 0, mdx = null, mdy = null, mattach = 1;
        for (i = 0; i < recN; i++) {
          c = recCodes[i]; val = recVals[i];
          if (c === 10) mx = +val; else if (c === 20) my = +val;
          else if (c === 40) mh = +val || 1;
          else if (c === 1) mstr = val;
          else if (c === 3) mchunks.push(val);
          else if (c === 50) mrot = +val || 0;
          else if (c === 11) mdx = +val; else if (c === 21) mdy = +val;
          else if (c === 71) mattach = parseInt(val, 10) || 1;
        }
        if (mchunks.length) mstr = mchunks.join('') + mstr;
        var mtext = cleanMText(mstr);
        if (mdx !== null && mdy !== null && (mdx || mdy)) mrot = Math.atan2(mdy, mdx) * 180 / Math.PI;
        var mha = ((mattach - 1) % 3) === 1 ? 1 : ((mattach - 1) % 3) === 2 ? 2 : 0;
        var mva = mattach <= 3 ? 3 : mattach <= 6 ? 2 : 1;
        list.push({ t: 'TEXT', layer: layerName, color: color, x: mx, y: my, h: mh, text: mtext, rot: mrot * Math.PI / 180, wf: 1, ha: mha, va: mva, ax: mx, ay: my, style: 'Standard' });
      } else if (type === 'INSERT') {
        var bx = 0, by = 0, bname = '', sx = 1, sy = 1, rot = 0, attribs = 0, cols = 1, rows = 1;
        for (i = 0; i < recN; i++) {
          c = recCodes[i]; val = recVals[i];
          if (c === 2) bname = val;
          else if (c === 10) bx = +val; else if (c === 20) by = +val;
          else if (c === 41) sx = +val; else if (c === 42) sy = +val;
          else if (c === 50) rot = +val || 0;
          else if (c === 66) attribs = parseInt(val, 10) || 0;
          else if (c === 70) cols = parseInt(val, 10) || 1;
          else if (c === 71) rows = parseInt(val, 10) || 1;
        }
        if (sx === 0) sx = 1; if (sy === 0) sy = 1;
        list.push({ t: 'INSERT', layer: layerName, color: color, name: bname, x: bx, y: by, sx: sx, sy: sy, rot: rot * Math.PI / 180, attribs: attribs, cols: cols, rows: rows });
      } else if (type === 'ELLIPSE') {
        var ex = 0, ey = 0, evx = 1, evy = 0, eratio = 1, ep0 = 0, ep1 = Math.PI * 2;
        for (i = 0; i < recN; i++) {
          c = recCodes[i]; val = recVals[i];
          if (c === 10) ex = +val; else if (c === 20) ey = +val;
          else if (c === 11) evx = +val; else if (c === 21) evy = +val;
          else if (c === 40) eratio = +val || 1;
          else if (c === 41) ep0 = +val; else if (c === 42) ep1 = +val;
        }
        var ep = [], N = 24;
        for (var k = 0; k <= N; k++) {
          var ang = ep0 + (ep1 - ep0) * k / N;
          ep.push(ex + evx * Math.cos(ang) - evy * eratio * Math.sin(ang), ey + evy * Math.cos(ang) + evx * eratio * Math.sin(ang));
        }
        list.push({ t: 'POLY', layer: layerName, color: color, xs: ep.filter(function (_, idx) { return idx % 2 === 0; }), ys: ep.filter(function (_, idx) { return idx % 2 === 1; }), bul: [], closed: false });
      } else if (type === 'SOLID') {
        // v30: SOLID/Trace 4꼭짓점 — 저장 순서는 1,2,4,3 (3번째와 4번째가 서로 바뀌어 있다)
        var s1x = 0, s1y = 0, s2x = 0, s2y = 0, s3x = 0, s3y = 0, s4x = 0, s4y = 0, has4 = false;
        for (i = 0; i < recN; i++) {
          c = recCodes[i]; val = recVals[i];
          if (c === 10) s1x = +val; else if (c === 20) s1y = +val;
          else if (c === 11) s2x = +val; else if (c === 21) s2y = +val;
          else if (c === 12) s3x = +val; else if (c === 22) s3y = +val;
          else if (c === 13) { s4x = +val; has4 = true; } else if (c === 23) s4y = +val;
        }
        var q4x = has4 ? s4x : s3x, q4y = has4 ? s4y : s3y;
        list.push({ t: 'SOLID', layer: layerName, color: color, xs: [s1x, s2x, q4x, s3x], ys: [s1y, s2y, q4y, s3y] });
      } else if (type === 'HATCH') {
        // v30: HATCH SOLID 경계(3·4번째 꼭짓점 포함) — 패턴 빗금(ANSI32·AR-CONC 등)은 건너뛴다
        var hpaths = parseHatchBoundaries();
        if (hpaths) list.push({ t: 'HATCH', layer: layerName, color: color, paths: hpaths });
      }
      // other types (SPLINE, DIMENSION, ...) are skipped
      return layerName;
    }

    var recN = 0;
    function readEntity(type) {
      recN = readRecord();
      readEntityInto(type, topEntities);
    }
    var topEntities = []; // block-local temp; model space handled separately

    /* --- geometry emit helpers --- */
    function emitPoly(layerIdx, color, xs, ys, bul, closed, width) {
      var n = xs.length;
      if (n < 2) return;
      var hasBulge = false;
      for (var i = 0; i < n; i++) if (bul[i]) { hasBulge = true; break; }
      if (!hasBulge) {
        var pts = new Float64Array(n * 2);
        for (var j = 0; j < n; j++) { pts[j * 2] = xs[j]; pts[j * 2 + 1] = ys[j]; }
        prims.push(mkPoly(layerIdx, color, pts, closed, width));
        return;
      }
      var out = expandBulgedPts(xs, ys, bul, closed);
      prims.push(mkPoly(layerIdx, color, new Float64Array(out), closed, width));
    }

    function flattenInsert(e, batch) {
      var B = blocks[e.name];
      if (!B) return;
      var insX = e.x, insY = e.y, sx = e.sx, sy = e.sy, rot = e.rot;
      var cs = Math.cos(rot), sn = Math.sin(rot), bx = B.bx, by = B.by;
      var uniform = Math.abs(Math.abs(sx) - Math.abs(sy)) < 1e-6 && sx > 0 && sy > 0;
      var insertLayerIdx = getLayerIdx(e.layer);
      function tp(x, y) {
        var lx = (x - bx) * sx, ly = (y - by) * sy;
        return [insX + lx * cs - ly * sn, insY + lx * sn + ly * cs];
      }
      for (var i = 0; i < B.entities.length; i++) {
        var be = B.entities[i];
        var li = (be.layer === '0' && e.layer !== '0') ? insertLayerIdx : getLayerIdx(be.layer);
        var col = e.color || be.color || 0;
        // copy to top-level prims
        if (be.t === 'LINE') {
          var a = tp(be.x1, be.y1), b = tp(be.x2, be.y2);
          batch.push(mkLine(li, col, a[0], a[1], b[0], b[1]));
        } else if (be.t === 'POLY') {
          var n = be.xs.length;
          if (!n) continue;
          var hasB = false;
          for (var q = 0; q < n; q++) if (be.bul[q]) { hasB = true; break; }
          var bw = be.constWidth ? be.constWidth * Math.abs(sx) : 0;   // v30: 굵은 획(const_width) 유지
          if (!hasB) {
            var pts = new Float64Array(n * 2);
            for (var j = 0; j < n; j++) { var p = tp(be.xs[j], be.ys[j]); pts[j * 2] = p[0]; pts[j * 2 + 1] = p[1]; }
            batch.push(mkPoly(li, col, pts, be.closed, bw));
          } else {
            // v30: 블록 좌표에서 bulge 원호를 펼친 뒤 삽입 변환 (이전에는 부호가 반대여서 원호가 반대로 그려졌다)
            var local = expandBulgedPts(be.xs, be.ys, be.bul, !!be.closed);
            var out = new Float64Array(local.length);
            for (var w = 0; w < local.length; w += 2) { var pq = tp(local[w], local[w + 1]); out[w] = pq[0]; out[w + 1] = pq[1]; }
            batch.push(mkPoly(li, col, out, be.closed, bw));
          }
        } else if (be.t === 'HATCH') {
          // v30: 블록 내부 HATCH SOLID — 경계 점을 삽입 변환해 그대로 채운다
          var hf = [];
          for (var hp = 0; hp < be.paths.length; hp++) {
            var src = be.paths[hp], dst = new Float64Array(src.length);
            for (var hk = 0; hk + 1 < src.length; hk += 2) { var hq = tp(src[hk], src[hk + 1]); dst[hk] = hq[0]; dst[hk + 1] = hq[1]; }
            hf.push(dst);
          }
          if (hf.length) batch.push(mkFill(li, col, hf));
        } else if (be.t === 'SOLID') {
          var sf = new Float64Array(8);
          for (var sk = 0; sk < 4; sk++) { var sq = tp(be.xs[sk], be.ys[sk]); sf[sk * 2] = sq[0]; sf[sk * 2 + 1] = sq[1]; }
          batch.push(mkFill(li, col, [sf]));
        } else if (be.t === 'CIRCLE') {
          if (uniform) {
            var c0 = tp(be.cx, be.cy);
            batch.push(mkCircle(li, col, c0[0], c0[1], be.r * sx));
          } else {
            var pts2 = [], NN = 20;
            for (var t2 = 0; t2 < NN; t2++) { var an = t2 / NN * Math.PI * 2; var p2 = tp(be.cx + be.r * Math.cos(an), be.cy + be.r * Math.sin(an)); pts2.push(p2[0], p2[1]); }
            batch.push(mkPoly(li, col, new Float64Array(pts2), true));
          }
        } else if (be.t === 'ARC') {
          if (uniform) {
            var c1 = tp(be.cx, be.cy);
            batch.push(mkArc(li, col, c1[0], c1[1], be.r * sx, be.a0 + rot, be.a1 + rot));
          } else {
            var outA = [], M = 16, sweep = be.a1 - be.a0; if (sweep <= 0) sweep += Math.PI * 2;
            for (var t3 = 0; t3 <= M; t3++) { var an2 = be.a0 + sweep * t3 / M; var p3 = tp(be.cx + be.r * Math.cos(an2), be.cy + be.r * Math.sin(an2)); outA.push(p3[0], p3[1]); }
            batch.push(mkPoly(li, col, new Float64Array(outA), false));
          }
        } else if (be.t === 'POINT') {
          var p4 = tp(be.x, be.y);
          batch.push(mkPoint(li, col, p4[0], p4[1]));
        } else if (be.t === 'TEXT') {
          var p5 = tp(be.x, be.y);
          batch.push('TEXT', mkText(li, col, p5[0], p5[1], be.h * Math.abs(sx), be.text, (be.rot || 0) + rot, be.wf, be.ha, be.va, p5[0], p5[1], be.style));
        }
      }
    }

    /* --- ENTITIES --- */
    function parseEntities() {
      var curPoly = null, skipAttrib = false;
      while (nextPair()) {
        if (gc !== 0) continue;
        var type = gv.trim();
        if (type === 'ENDSEC' || type === 'EOF') {
          if (curPoly) { emitPoly(curPoly.li, curPoly.col, curPoly.xs, curPoly.ys, curPoly.bul, curPoly.closed); curPoly = null; }
          return;
        }
        if (skipAttrib) {
          readRecord();
          if (type === 'SEQEND') skipAttrib = false;
          continue;
        }
        if (curPoly) {
          if (type === 'VERTEX') {
            recN = readRecord();
            var vx = 0, vy = 0, vb = 0;
            for (var v = 0; v < recN; v++) {
              var vc = recCodes[v];
              if (vc === 10) vx = +recVals[v]; else if (vc === 20) vy = +recVals[v]; else if (vc === 42) vb = +recVals[v];
            }
            curPoly.xs.push(vx); curPoly.ys.push(vy); curPoly.bul.push(vb);
            continue;
          }
          if (type === 'SEQEND') {
            readRecord();
            emitPoly(curPoly.li, curPoly.col, curPoly.xs, curPoly.ys, curPoly.bul, curPoly.closed);
            curPoly = null;
            continue;
          }
          emitPoly(curPoly.li, curPoly.col, curPoly.xs, curPoly.ys, curPoly.bul, curPoly.closed);
          curPoly = null;
        }
        entityCount++;
        recN = readRecord();
        var layerName = '0', color = 0;
        for (var ci = 0; ci < recN; ci++) {
          var cc = recCodes[ci];
          if (cc === 8) layerName = recVals[ci]; else if (cc === 62) color = Math.abs(parseInt(recVals[ci], 10)) || 0;
        }
        var li = getLayerIdx(layerName);
        if (layers[li]) layers[li].count = (layers[li].count || 0) + 1;
        if (type === 'POLYLINE') {
          var pflags = 0;
          for (var pj = 0; pj < recN; pj++) if (recCodes[pj] === 70) pflags = parseInt(recVals[pj], 10) || 0;
          curPoly = { li: li, col: color, closed: !!(pflags & 1), xs: [], ys: [], bul: [] };
          continue;
        }
        var entHandle = '';
        for (var hi = 0; hi < recN; hi++) { if (recCodes[hi] === 5) { entHandle = String(recVals[hi]).trim().toUpperCase(); break; } }
        if (type === 'LINE' || type === 'LWPOLYLINE' || type === 'CIRCLE' || type === 'ARC' || type === 'POINT' || type === 'TEXT' || type === 'MTEXT' || type === 'ELLIPSE' || type === 'SOLID' || type === 'HATCH') {
          var batch = [];
          readEntityInto(type, batch);
          for (var bi = 0; bi < batch.length; bi++) {
            var e = batch[bi];
            if (e.t === 'LINE') {
              prims.push(mkLine(li, e.color, e.x1, e.y1, e.x2, e.y2));
              rawEntities.push({ t: 'LINE', h: entHandle, layer: layerName, color: e.color, x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2 });
            } else if (e.t === 'POLY') {
              emitPoly(li, e.color, e.xs, e.ys, e.bul, e.closed, e.constWidth || 0);
              rawEntities.push({ t: 'POLYLINE', h: entHandle, layer: layerName, color: e.color, xs: e.xs.slice(), ys: e.ys.slice(), bul: e.bul.slice(), closed: e.closed, constWidth: e.constWidth || 0 });
            } else if (e.t === 'HATCH') {
              prims.push(mkFill(li, e.color, e.paths));
            } else if (e.t === 'SOLID') {
              var sa = new Float64Array(8);
              for (var si = 0; si < 4; si++) { sa[si * 2] = e.xs[si]; sa[si * 2 + 1] = e.ys[si]; }
              prims.push(mkFill(li, e.color, [sa]));
            } else if (e.t === 'CIRCLE') prims.push(mkCircle(li, e.color, e.cx, e.cy, e.r));
            else if (e.t === 'ARC') prims.push(mkArc(li, e.color, e.cx, e.cy, e.r, e.a0, e.a1));
            else if (e.t === 'POINT') prims.push(mkPoint(li, e.color, e.x, e.y));
            else if (e.t === 'TEXT') {
              var mt = mkText(li, e.color, e.x, e.y, e.h, e.text, e.rot, e.wf, e.ha, e.va, e.ax, e.ay, e.style);
              mt.handle = entHandle; // v2.1: handle must NOT overwrite text height (h) — handles like "1839E0" parse as JS numbers (scientific notation) → giant fonts
              texts.push(mt);
              rawEntities.push({ t: 'TEXT', h: entHandle, layer: layerName, color: e.color, x: e.x, y: e.y, height: e.h, rawText: e.rawText != null ? e.rawText : e.text, text: e.text, rot: e.rot, wf: e.wf, ha: e.ha, va: e.va, ax: e.ax, ay: e.ay, style: e.style });
            }
          }
        } else if (type === 'INSERT') {
          var bs = [];
          readEntityInto(type, bs);
          if (bs.length) {
            var ins = bs[0];
            inserts.push({ name: ins.name, x: ins.x, y: ins.y, h: entHandle, layer: layerName, layerIdx: li, rotation: ins.rot * 180 / Math.PI, sx: ins.sx, sy: ins.sy });
            rawEntities.push({ t: 'INSERT', h: entHandle, layer: layerName, color: ins.color, name: ins.name, x: ins.x, y: ins.y, sx: ins.sx, sy: ins.sy, rot: ins.rot });
            if (ins.attribs === 1) skipAttrib = true;
            if (blocks[ins.name]) {
              var fb = [];
              flattenInsert(ins, fb);
              for (var fi = 0; fi < fb.length; fi++) {
                if (fb[fi] === 'TEXT') { texts.push(fb[fi + 1]); fi++; }
                else prims.push(fb[fi]);
              }
            }
          }
        }
      }
    }

    // ---- section walking ----
    while (nextPair()) {
      if (gc === 0 && gv === 'SECTION') {
        if (!nextPair()) break;
        var sec = gv.trim();
        if (sec === 'HEADER') parseHeader();
        else if (sec === 'TABLES') parseTables();
        else if (sec === 'BLOCKS') parseBlocks();
        else if (sec === 'ENTITIES') parseEntities();
        else { while (nextPair()) { if (gc === 0 && gv === 'ENDSEC') break; } }
      } else if (gc === 0 && gv === 'EOF') break;
    }

    // compute overall bbox
    var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    function acc(b) {
      if (b.minx < minx) minx = b.minx; if (b.miny < miny) miny = b.miny;
      if (b.maxx > maxx) maxx = b.maxx; if (b.maxy > maxy) maxy = b.maxy;
    }
    for (var pi = 0; pi < prims.length; pi++) acc(prims[pi]);
    for (var ti = 0; ti < texts.length; ti++) acc(texts[ti]);
    if (!isFinite(minx)) {
      if (header.extmin && header.extmax) { minx = header.extmin[0]; miny = header.extmin[1]; maxx = header.extmax[0]; maxy = header.extmax[1]; }
      else { minx = 0; miny = 0; maxx = 100; maxy = 100; }
    }
    var parseMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    return {
      encoding: dec.encoding, acadVer: header.acadVer, codepage: header.codepage,
      acadVerNum: parseInt((header.acadVer || 'AC1009').slice(2), 10) || 1009,
      header: header, layers: layers, layerIndex: layerIndex, styles: styles, linetypes: linetypes,
      blocks: blocks, prims: prims, texts: texts, inserts: inserts, rawEntities: rawEntities, meta: meta,
      bbox: { minx: minx, miny: miny, maxx: maxx, maxy: maxy },
      entityCount: entityCount, parseMs: parseMs,
      byteLength: bytes.length
    };
  }

  /* ---------- HT_맨홀제원 legacy record parser ---------- */
  function parseHTRecord(raw) {
    var parts = String(raw || '').split('/');
    var g = { raw: raw, material: '', lidSize: '', innerRaw: '', innerType: '', innerLabel: '', ladder: '', invert: '', fall: '', depth: '', photoNo: '', abnormal: [], status: 'done', blockReason: '', legacyFields: parts.length };
    if (parts[0] && parts[0] !== '-') {
      var m = /^([가-힣]+)\s*(.*)$/.exec(parts[0]);
      if (m) { g.material = m[1]; g.lidSize = (m[2] || '').trim(); }
      else { g.material = parts[0].trim(); g.lidSize = ''; }
    }
    if (parts[1] && parts[1] !== '-') {
      g.innerRaw = parts[1].trim();
      if (/^특\d호/.test(g.innerRaw)) { g.innerType = '사각'; g.innerLabel = g.innerRaw.match(/^특\d호/)[0]; }
      else if (/^\d호/.test(g.innerRaw)) { g.innerType = '원형'; g.innerLabel = g.innerRaw; }
      else { g.innerType = '기타'; g.innerLabel = g.innerRaw; }
    }
    if (parts[2] && parts[2] !== '-') g.ladder = parts[2].trim();
    if (parts[3] && parts[3] !== '-') g.invert = parts[3].trim();
    if (parts[4] && parts[4] !== '-') g.depth = parts[4].trim();
    if (parts[5] && parts[5] !== '-') g.photoNo = parts[5].trim();
    if (parts[6]) g.abnormal = parts[6].split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 0; });
    var ab = g.abnormal;
    var blockTok = null;
    for (var i = 0; i < ab.length; i++) if (ab[i].indexOf('개폐불가') === 0) blockTok = ab[i];
    if (blockTok) { g.status = 'blocked'; g.blockReason = blockTok; }
    else if (ab.indexOf('맨홀확인불가') >= 0 || ab.indexOf('매몰') >= 0 || (parts[0] === '-' && parts[1] === '-' && parts[4] === '-')) { g.status = 'unconfirmed'; g.blockReason = ab.indexOf('매몰') >= 0 ? '매몰' : '맨홀확인불가'; }
    else g.status = 'done';
    return g;
  }

  var DUMMY_NO = '2147483647';

  /* Extract manhole base list from parsed model */
  function buildManholeBase(model) {
    var noIdx = model.layerIndex['맨홀NO'];
    var htIdx = model.layerIndex['HT_맨홀제원'];
    var nos = [], hts = [], syms = [];
    var T = model.texts;
    for (var i = 0; i < T.length; i++) {
      var t = T[i];
      if (t.l === noIdx) nos.push({ text: t.text.trim(), x: t.ax !== undefined && (t.ha || t.va) ? t.ax : t.x, y: t.ay !== undefined && (t.ha || t.va) ? t.ay : t.y, ti: i, handle: t.handle || '' });
      else if (t.l === htIdx) hts.push(t);
    }
    var I = model.inserts;
    for (var j = 0; j < I.length; j++) if (I[j].name === 'RSB601' || I[j].name === 'SSB601') syms.push(I[j]);

    var manholes = [];
    for (var k = 0; k < nos.length; k++) {
      var ne = nos[k];
      var best = null, bestD = 1e9;
      for (var s = 0; s < syms.length; s++) {
        var sy = syms[s];
        var dd = (sy.x - ne.x) * (sy.x - ne.x) + (sy.y - ne.y) * (sy.y - ne.y);
        if (dd < bestD) { bestD = dd; best = sy; }
      }
      var symX = null, symY = null, symName = '';
      if (best && bestD <= 64) { symX = best.x; symY = best.y; symName = best.name; }
      manholes.push({
        idx: k, no: ne.text, dummy: ne.text === DUMMY_NO || ne.text === '' || ne.text === '-',
        x: symX !== null ? symX : ne.x, y: symY !== null ? symY : ne.y,
        noX: ne.x, noY: ne.y, symName: symName, gis: null,
        symHandle: (best && best.h) ? best.h : '', noHandle: ne.handle || ''
      });
    }
    // match HT records
    var matched = 0;
    for (var h = 0; h < hts.length; h++) {
      var hx = hts[h].x, hy = hts[h].y, bi = -1, bd = 1e9;
      for (var m = 0; m < manholes.length; m++) {
        var dm = (manholes[m].x - hx) * (manholes[m].x - hx) + (manholes[m].y - hy) * (manholes[m].y - hy);
        if (dm < bd) { bd = dm; bi = m; }
      }
      if (bi >= 0 && bd <= 25) {
        var rec = parseHTRecord(hts[h].text);
        if (!manholes[bi].gis) { manholes[bi].gis = rec; matched++; }
      }
    }
    return { manholes: manholes, htCount: hts.length, htMatched: matched, symCount: syms.length };
  }

  /* ================================================================
   *  v2 additions: pipe network builder + editable DXF export engine
   * ================================================================ */

  function clonePts(pts) {
    var out = [];
    for (var i = 0; i < pts.length; i++) out.push({ x: pts[i].x, y: pts[i].y, b: pts[i].b || 0 });
    return out;
  }
  function polylineLen(pts) {
    var s = 0;
    for (var i = 1; i < pts.length; i++) s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    return s;
  }
  function parseLToken(tok) {
    if (tok == null) return null;
    var m = /^[Ll]\s*([0-9]+(?:\.[0-9]*)?)/.exec(String(tok).trim());
    return m ? parseFloat(m[1]) : null;
  }
  function parsePipeSpec(raw) {
    if (!raw) return null;
    var parts = String(raw).split('/');
    var dimTok = parts.length > 2 ? parts[2] : '';
    var m = /^(%%[cC])(.*)$/.exec(dimTok);
    return {
      raw: String(raw), parts: parts, valid: parts.length >= 4,
      year: parts[0] || '', type: parts.length > 1 ? parts[1] : '',
      dimToken: dimTok, diaPrefix: m ? m[1] : '', dia: m ? m[2] : dimTok,
      LToken: parts.length > 3 ? parts[3] : '', L: parts.length > 3 ? parseLToken(parts[3]) : null
    };
  }
  /* nearest point on polyline from (px,py): returns {x,y,dist,seg,t,s} (s = distance along polyline from start) */
  function nearestPtOnPolyline(px, py, pts) {
    var best = { x: pts[0].x, y: pts[0].y, dist: 1e18, seg: 0, t: 0, s: 0 };
    var acc = 0;
    for (var i = 0; i < pts.length - 1; i++) {
      var x1 = pts[i].x, y1 = pts[i].y, x2 = pts[i + 1].x, y2 = pts[i + 1].y;
      var dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
      var L = Math.sqrt(L2);
      var t = L2 > 1e-12 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      var qx = x1 + t * dx, qy = y1 + t * dy;
      var d = Math.hypot(px - qx, py - qy);
      if (d < best.dist) best = { x: qx, y: qy, dist: d, seg: i, t: t, s: acc + t * L };
      acc += L;
    }
    return best;
  }
  function distToPolyline(px, py, pts) { return nearestPtOnPolyline(px, py, pts).dist; }
  function nearestSegAngle(px, py, pts) {
    var n = nearestPtOnPolyline(px, py, pts);
    var i = Math.min(n.seg, pts.length - 2);
    return Math.atan2(pts[i + 1].y - pts[i].y, pts[i + 1].x - pts[i].x) * 180 / Math.PI;
  }
  function angleDiff180(a, b) {
    var d = Math.abs(((a - b) % 180 + 180) % 180);
    return d > 90 ? 180 - d : d;
  }

  /* ---------- pipe network builder ---------- */
  function buildPipeNetwork(model, opts) {
    opts = opts || {};
    var raw = model.rawEntities || [];
    var names = model.layers.map(function (L) { return L.name; });
    function pick(pref, test) {
      if (pref && names.indexOf(pref) >= 0) return pref;
      for (var i = 0; i < names.length; i++) if (test(names[i])) return names[i];
      return '';
    }
    var pipeLayer = pick(opts.pipeLayer, function (n) {
      return n.indexOf('조사대상') >= 0 && n.indexOf('대보') >= 0 && n.indexOf('번호') < 0 && n.indexOf('제원') < 0;
    }) || pick('', function (n) {
      return /관로|하수관|대보/.test(n) && n.indexOf('번호') < 0 && n.indexOf('제원') < 0 && n.indexOf('제외') < 0;
    });
    var noLayer = pick(opts.pipeNoLayer, function (n) { return pipeLayer && n === pipeLayer + '번호'; })
      || pick(opts.pipeNoLayer, function (n) { return pipeLayer && n.indexOf(pipeLayer) === 0 && n.indexOf('번호') >= 0; })
      || pick(opts.pipeNoLayer, function (n) { return n.indexOf('조사대상') >= 0 && n.indexOf('번호') >= 0; });
    var specLayer = pick(opts.pipeSpecLayer, function (n) { return pipeLayer && n === pipeLayer + '제원'; })
      || pick(opts.pipeSpecLayer, function (n) { return pipeLayer && n.indexOf(pipeLayer) === 0 && n.indexOf('제원') >= 0; })
      || pick(opts.pipeSpecLayer, function (n) { return n.indexOf('조사대상') >= 0 && n.indexOf('제원') >= 0; });

    var pipes = [], byId = {}, colorCount = {}, widthCount = {};
    var textsNo = [], textsSpec = [], depthRefs = [];
    function mkRef(r) {
      return {
        handle: r.h || '', layer: r.layer, rawText: r.rawText != null ? r.rawText : r.text,
        text: cleanText(r.rawText != null ? r.rawText : r.text),
        x: r.x, y: r.y, ax: r.ax, ay: r.ay, ha: r.ha || 0, va: r.va || 0,
        rot: (r.rot || 0) * 180 / Math.PI, height: r.height || 1, wf: r.wf || 1,
        style: r.style || 'Standard', color: r.color || 0
      };
    }
    for (var i = 0; i < raw.length; i++) {
      var r = raw[i];
      if (pipeLayer && r.layer === pipeLayer && (r.t === 'POLYLINE' || r.t === 'LINE')) {
        var pts = [];
        if (r.t === 'POLYLINE') {
          for (var k = 0; k < r.xs.length; k++) pts.push({ x: r.xs[k], y: r.ys[k], b: r.bul[k] || 0 });
        } else {
          pts.push({ x: r.x1, y: r.y1, b: 0 }, { x: r.x2, y: r.y2, b: 0 });
        }
        if (pts.length < 2) continue;
        var id = 'p' + (r.h || ('x' + pipes.length));
        while (byId[id]) id += '_';
        var cw = r.t === 'POLYLINE' ? (r.constWidth || 0) : 0;
        var pipe = {
          id: id, handle: r.h || '', kind: 'orig', layer: r.layer, color: r.color || 0,
          constWidth: cw, closed: !!r.closed, pts: pts, origPts: clonePts(pts),
          number: '', numRef: null, origNumRef: null,
          specRaw: '', specRef: null, origSpecRef: null, specParts: null,
          specL: null, len: polylineLen(pts), origLen: 0,
          type: '', dia: '', diaPrefix: '', origType: '', origDia: '', origSpecL: null, origSpecRaw: '',
          deleted: null, removed: false, splitSide: null, flowReversed: false,
          changes: [], flowSource: 'vertex', geoEngine: r.t // 'POLYLINE' (LWPOLYLINE) or 'LINE'
        };
        pipe.origLen = pipe.len;
        byId[id] = pipe;
        pipes.push(pipe);
        colorCount[pipe.color] = (colorCount[pipe.color] || 0) + 1;
        var wk = String(cw);
        widthCount[wk] = (widthCount[wk] || 0) + 1;
      } else if (r.t === 'TEXT') {
        if (r.layer === noLayer) textsNo.push(mkRef(r));
        else if (r.layer === specLayer) textsSpec.push(mkRef(r));
        if (r.layer === 'HT_시점깊이값' || r.layer === 'HT_종점깊이값') depthRefs.push(r);
      }
    }

    function scoreText(ref, pipe, isSpec) {
      var useAlign = (ref.ha || ref.va);
      var ax = useAlign ? ref.ax : ref.x, ay = useAlign ? ref.ay : ref.y;
      var d1 = distToPolyline(ref.x, ref.y, pipe.pts);
      var d2 = distToPolyline(ax, ay, pipe.pts);
      var d = d1 <= d2 ? d1 : d2;
      if (d > 6) return 1e9;
      var ang = nearestSegAngle(d1 <= d2 ? ref.x : ax, d1 <= d2 ? ref.y : ay, pipe.pts);
      var sc = d + angleDiff180(ref.rot, ang) * 0.05;
      if (isSpec) {
        var Lv = parseLToken(ref.rawText.split('/')[3]);
        if (Lv != null) {
          if (Math.abs(Lv - pipe.len) <= Math.max(0.05, 0.005 * pipe.len)) sc -= 2.0;
          else sc += 0.5;
        }
      }
      return sc;
    }
    function assignTexts(refs, field, origField, isSpec) {
      if (!refs.length || !pipes.length) return 0;
      var all = [];
      for (var pi = 0; pi < pipes.length; pi++) {
        var cand = [];
        for (var ti = 0; ti < refs.length; ti++) {
          var sc = scoreText(refs[ti], pipes[pi], isSpec);
          if (sc < 5) {
            if (cand.length < 3) { cand.push({ sc: sc, ti: ti }); cand.sort(function (a, b) { return a.sc - b.sc; }); }
            else if (sc < cand[2].sc) { cand[2] = { sc: sc, ti: ti }; cand.sort(function (a, b) { return a.sc - b.sc; }); }
          }
        }
        for (var c = 0; c < cand.length; c++) all.push({ sc: cand[c].sc, pi: pi, ti: cand[c].ti });
      }
      all.sort(function (a, b) { return a.sc - b.sc; });
      var usedP = {}, usedT = {}, n = 0;
      for (var j = 0; j < all.length; j++) {
        var o = all[j];
        if (usedP[o.pi] || usedT[o.ti]) continue;
        usedP[o.pi] = true; usedT[o.ti] = true;
        pipes[o.pi][field] = mkRefCopy(refs[o.ti]);
        pipes[o.pi][origField] = mkRefCopy(refs[o.ti]);
        n++;
      }
      return n;
    }
    function mkRefCopy(r) {
      return { handle: r.handle, layer: r.layer, rawText: r.rawText, text: r.text, x: r.x, y: r.y, ax: r.ax, ay: r.ay,
        ha: r.ha, va: r.va, rot: r.rot, height: r.height, wf: r.wf, style: r.style, color: r.color };
    }
    var numMatched = assignTexts(textsNo, 'numRef', 'origNumRef', false);
    var specMatched = assignTexts(textsSpec, 'specRef', 'origSpecRef', true);

    var both = 0, gisOn = 0;
    for (var p = 0; p < pipes.length; p++) {
      var pp = pipes[p];
      if (pp.numRef) pp.number = (pp.numRef.text || '').trim();
      if (pp.specRef) {
        pp.specRaw = pp.specRef.rawText;
        pp.origSpecRaw = pp.specRef.rawText;
        var sp = parsePipeSpec(pp.specRef.rawText);
        pp.specParts = sp ? sp.parts.slice() : null;
        pp.type = sp ? sp.type : '';
        pp.dia = sp ? sp.dia : '';
        pp.diaPrefix = sp ? sp.diaPrefix : '';
        pp.specL = sp ? sp.L : null;
        pp.origType = pp.type; pp.origDia = pp.dia; pp.origSpecL = pp.specL;
      }
      if (pp.numRef && pp.specRef) both++;
    }

    /* ---------- flow direction hint (arrow block/layer > depth texts > vertex order) ---------- */
    function arrowDir(pipe) {
      if (!opts.arrowLayers && !opts.arrowBlocks) {
        // generic detector: look for arrow-ish layer/block names in this drawing
        var auto = false;
        for (var i = 0; i < names.length; i++) if (/arrow|화살|flow|방향/i.test(names[i])) { auto = true; break; }
        if (!auto) {
          for (var bn in model.blocks) if (/arrow|화살|flow|방향/i.test(bn)) { auto = true; break; }
        }
        if (!auto) return null;
      }
      var layers = (opts.arrowLayers || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      var blocks = (opts.arrowBlocks || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      function matchLayer(n) { if (layers.indexOf(n) >= 0) return true; if (!layers.length && /arrow|화살|flow|방향/i.test(n)) return true; return false; }
      function matchBlock(n) { if (blocks.indexOf(n) >= 0) return true; if (!blocks.length && /arrow|화살|flow|방향/i.test(n)) return true; return false; }
      var mid = polygonMidpoint(pipe.pts);
      var pdx = pipe.pts[pipe.pts.length - 1].x - pipe.pts[0].x, pdy = pipe.pts[pipe.pts.length - 1].y - pipe.pts[0].y;
      for (var i = 0; i < raw.length; i++) {
        var e = raw[i], ax = 0, ay = 0, dx = 0, dy = 0, ok = false;
        if (e.t === 'LINE' && matchLayer(e.layer)) { ax = (e.x1 + e.x2) / 2; ay = (e.y1 + e.y2) / 2; dx = e.x2 - e.x1; dy = e.y2 - e.y1; ok = true; }
        else if (e.t === 'POLYLINE' && matchLayer(e.layer) && e.xs.length >= 2) {
          ax = e.xs[0]; ay = e.ys[0]; dx = e.xs[e.xs.length - 1] - e.xs[0]; dy = e.ys[e.ys.length - 1] - e.ys[0]; ok = true;
        } else if (e.t === 'INSERT' && matchBlock(e.name)) {
          ax = e.x; ay = e.y; dx = Math.cos(e.rot || 0); dy = Math.sin(e.rot || 0); ok = true;
        }
        if (!ok) continue;
        if (Math.hypot(ax - mid.x, ay - mid.y) > 4 && distToPolyline(ax, ay, pipe.pts) > 2) continue;
        var dot = pdx * dx + pdy * dy;
        if (Math.abs(dot) > 1e-9) return dot > 0 ? 'same' : 'reverse';
      }
      return null;
    }
    function polygonMidpoint(pts) {
      var n = pts.length;
      if (n < 2) return { x: pts[0].x, y: pts[0].y };
      var half = polylineLen(pts) / 2, acc = 0;
      for (var i = 0; i < n - 1; i++) {
        var L = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
        if (acc + L >= half) {
          var t = L > 0 ? (half - acc) / L : 0;
          return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t };
        }
        acc += L;
      }
      return { x: pts[n - 1].x, y: pts[n - 1].y };
    }
    function depthHint(pipe) {
      if (!depthRefs.length) return null;
      var s = pipe.pts[0], e = pipe.pts[pipe.pts.length - 1];
      var sSip = false, sJong = false, eSip = false, eJong = false;
      for (var i = 0; i < depthRefs.length; i++) {
        var d = depthRefs[i];
        var tx = (d.ha || d.va) ? d.ax : d.x, ty = (d.ha || d.va) ? d.ay : d.y;
        if (Math.hypot(tx - s.x, ty - s.y) <= 1.2) { if (d.layer === 'HT_시점깊이값') sSip = true; else sJong = true; }
        if (Math.hypot(tx - e.x, ty - e.y) <= 1.2) { if (d.layer === 'HT_시점깊이값') eSip = true; else eJong = true; }
      }
      if (sJong && eSip && !(sSip && eJong)) return 'reverse';
      if (sSip && eJong && !(sJong && eSip)) return 'same';
      return null;
    }
    var arrowRev = 0, depthRev = 0, arrowOk = 0;
    for (var q = 0; q < pipes.length; q++) {
      var pq = pipes[q];
      var ad = arrowDir(pq);
      var hd = ad || depthHint(pq);
      if (ad) { if (ad === 'reverse') { arrowRev++; } else arrowOk++; }
      if (!ad) { var dh = depthHint(pq); if (dh) pq.flowSource = 'depth'; }
      if (ad) pq.flowSource = 'arrow';
      if (hd === 'reverse') {
        pq.pts = clonePts(pq.pts).reverse();
        pq.origPts = clonePts(pq.pts);
        pq.flowReversed = true;
        if (!ad) depthRev++;
      }
    }

    var bestColor = 0, bestC = -1;
    for (var ck in colorCount) if (colorCount[ck] > bestC) { bestC = colorCount[ck]; bestColor = +ck; }
    var bestW = '0', bestWC = -1;
    for (var wk2 in widthCount) if (widthCount[wk2] > bestWC) { bestWC = widthCount[wk2]; bestW = wk2; }

    return {
      pipes: pipes, pipeLayer: pipeLayer, noLayer: noLayer, specLayer: specLayer,
      stats: {
        pipeCount: pipes.length, numMatched: numMatched, specMatched: specMatched, bothMatched: both,
        arrowReversed: arrowRev, arrowMatched: arrowOk, depthReversed: depthRev,
        pipeColor: bestColor, pipeConstWidth: parseFloat(bestW) || 0
      }
    };
  }

  /* ================================================================
   *  DXF export — byte-preserving append + in-place entity patching
   *  records: new TEXT records
   *  opts.plan: { deletes:[handle], patches:[...], newLines, newPolylines, newInserts, layerColors, layerLinetypes }
   * ================================================================ */
  function fmtN(n) {
    if (!isFinite(n)) return '0.0';
    var r = Math.round(n * 1e6) / 1e6;
    return String(r);
  }
  function fmtCode(c) { var s = String(c); while (s.length < 3) s = ' ' + s; return s; }
  function readLineAt(s, p) {
    var e = s.indexOf('\n', p);
    if (e < 0) return { line: s.slice(p), next: s.length };
    var line = s.slice(p, e);
    if (line.charAt(line.length - 1) === '\r') line = line.slice(0, -1);
    return { line: line, next: e + 1 };
  }
  function parseEntityPairs(raw) {
    var out = [], p = 0;
    while (p < raw.length) {
      var cStart = p;
      var l1 = readLineAt(raw, p);
      if (l1.line === '' && l1.next >= raw.length) break;
      var e1 = raw.indexOf('\n', p);
      var pAfterCode = e1 < 0 ? raw.length : e1 + 1;
      var vStart = pAfterCode;
      var e2 = raw.indexOf('\n', pAfterCode);
      var lineEnd = e2 < 0 ? raw.length : e2;
      var vEnd = (lineEnd > pAfterCode && raw.charAt(lineEnd - 1) === '\r') ? lineEnd - 1 : lineEnd;
      var valLine = raw.slice(pAfterCode, vEnd);
      var pEnd = e2 < 0 ? raw.length : e2 + 1;
      out.push({ code: parseInt(l1.line, 10), val: valLine, cStart: cStart, vStart: vStart, vEnd: vEnd, pEnd: pEnd });
      p = pEnd;
    }
    return out;
  }
  function applyReps(raw, reps) {
    if (!reps.length) return raw;
    reps.sort(function (a, b) { return b.start - a.start || b.end - a.end; });
    // guard against accidental overlaps: drop later (earlier in string) overlapping edits
    var res = raw, limit = raw.length + 1;
    for (var i = 0; i < reps.length; i++) {
      var r = reps[i];
      if (r.end > limit) continue;
      res = res.slice(0, r.start) + r.text + res.slice(r.end);
      limit = r.start;
    }
    return res;
  }
  function patchRecordRaw(raw, op, nl, toRaw) {
    var pairs = parseEntityPairs(raw);
    var reps = [];
    function findCode(code, from) {
      for (var i = from || 0; i < pairs.length; i++) if (pairs[i].code === code) return i;
      return -1;
    }
    function setVal(pi, val) { reps.push({ start: pairs[pi].vStart, end: pairs[pi].vEnd, text: val }); }
    function insertAfter(pi, text) { reps.push({ start: pairs[pi].pEnd, end: pairs[pi].pEnd, text: text }); }
    function pairStr(code, val) { return fmtCode(code) + nl + val + nl; }
    function addDelta(dx, dy) {
      for (var i = 0; i < pairs.length; i++) {
        var pq = pairs[i];
        if (pq.code === 10 || pq.code === 11) {
          var v = parseFloat(pq.val); if (isFinite(v)) setVal(i, fmtN(v + dx));
        } else if (pq.code === 20 || pq.code === 21) {
          var v2 = parseFloat(pq.val); if (isFinite(v2)) setVal(i, fmtN(v2 + dy));
        }
      }
    }
    if (op.layer) { var i8 = findCode(8); if (i8 >= 0) setVal(i8, toRaw(op.layer)); }
    if (op.text != null) { var i1 = findCode(1); if (i1 >= 0) setVal(i1, toRaw(op.text)); }
    if (op.color != null) {
      var i62 = findCode(62);
      if (i62 >= 0 && i62 < 12) setVal(i62, String(op.color));
      else {
        var lay = findCode(8);
        if (lay >= 0) insertAfter(lay, pairStr(62, String(op.color)));
      }
    }
    if (op.x != null && op.y != null) {
      var i10 = findCode(10), i20 = findCode(20);
      if (i10 >= 0 && i20 >= 0) addDelta(op.x - parseFloat(pairs[i10].val), op.y - parseFloat(pairs[i20].val));
    } else if (op.ax != null && op.ay != null) {
      var i11 = findCode(11), i21 = findCode(21);
      if (i11 >= 0 && i21 >= 0) addDelta(op.ax - parseFloat(pairs[i11].val), op.ay - parseFloat(pairs[i21].val));
      else {
        var j10 = findCode(10), j20 = findCode(20);
        if (j10 >= 0 && j20 >= 0) addDelta(op.ax - parseFloat(pairs[j10].val), op.ay - parseFloat(pairs[j20].val));
      }
    } else if (op.dx != null || op.dy != null) {
      addDelta(op.dx || 0, op.dy || 0);
    }
    if (op.rot != null) {
      var i50 = findCode(50);
      if (i50 >= 0) setVal(i50, fmtN(op.rot));
      else if (op.rot !== 0) {
        var iBase = findCode(1); if (iBase < 0) iBase = findCode(40); if (iBase < 0) iBase = findCode(8);
        if (iBase >= 0) insertAfter(iBase, pairStr(50, fmtN(op.rot)));
      }
    }
    if (op.vertices) {
      var i90 = findCode(90), i100 = -1;
      // prefer the 90 that follows a 100 AcDbPolyline marker
      for (var i = 0; i < pairs.length; i++) { if (pairs[i].code === 100 && pairs[i].val === 'AcDbPolyline') { i100 = i; break; } }
      if (i100 >= 0) { var j90 = findCode(90, i100); if (j90 >= 0) i90 = j90; }
      var i10v = i90 >= 0 ? findCode(10, i90) : findCode(10);
      if (i10v >= 0) {
        var tailIdx = i10v;
        while (tailIdx < pairs.length && (pairs[tailIdx].code === 10 || pairs[tailIdx].code === 20 || pairs[tailIdx].code === 42)) tailIdx++;
        var tailStart = tailIdx < pairs.length ? pairs[tailIdx].cStart : raw.length;
        var vstr = '';
        for (var vi = 0; vi < op.vertices.length; vi++) {
          var vp = op.vertices[vi];
          vstr += pairStr(10, fmtN(vp.x)) + pairStr(20, fmtN(vp.y));
          if (vp.b) vstr += pairStr(42, fmtN(vp.b));
        }
        reps.push({ start: pairs[i10v].cStart, end: tailStart, text: vstr });
        if (i90 >= 0) setVal(i90, String(op.vertices.length));
        if (op.closed != null) {
          var i70 = i90 >= 0 ? findCode(70, i90) : findCode(70);
          if (i70 >= 0) setVal(i70, op.closed ? '1' : '0');
        }
      }
    }
    return applyReps(raw, reps);
  }

  function buildDXFExport(bytes, model, records, opts) {
    opts = opts || {};
    var plan = opts.plan || {};
    var records = records || [];
    var bin = bytesToLatin1(bytes);
    var nl = bin.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
    var modern = (model.acadVerNum || 1009) >= 1015;
    var enc = model.encoding || 'utf-8';
    function toRaw(s) { return bytesToLatin1(encodeText(String(s), enc)); }

    /* ---- locate ENTITIES records in the raw latin1 string ---- */
    var iEnt = -1, search = 0;
    while (true) {
      var q = bin.indexOf('ENTITIES', search);
      if (q < 0) break;
      var prev = bin.charAt(q - 1), next = bin.charAt(q + 8);
      if (prev === '\n' && (next === '\r' || next === '\n')) { iEnt = q; break; }
      search = q + 8;
    }
    if (iEnt < 0) throw new Error('ENTITIES section not found');
    // move to start of the line after "ENTITIES"
    var entLineEnd = bin.indexOf('\n', iEnt);
    var pos = entLineEnd + 1;
    var recByHandle = {}, endSecPos = -1, cur = null;
    var warnings = [];
    while (pos < bin.length) {
      var pStart = pos;
      var l1 = readLineAt(bin, pos); pos = l1.next;
      if (l1.line === '' && pos >= bin.length) break;
      var code = parseInt(l1.line, 10);
      var l2 = readLineAt(bin, pos); pos = l2.next;
      if (code === 0) {
        if (cur) { cur.end = pStart; if (cur.handle) recByHandle[cur.handle] = cur; cur = null; }
        var tv = l2.line.trim();
        if (tv === 'ENDSEC') { endSecPos = pStart; break; }
        cur = { type: tv, start: pStart, end: 0, handle: '' };
      } else if (cur && code === 5 && !cur.handle) {
        cur.handle = l2.line.trim().toUpperCase();
      }
    }
    if (endSecPos < 0) throw new Error('ENTITIES ENDSEC not found');

    /* ---- handles ---- */
    var handseed = parseInt(model.header.handseed || '', 16);
    if (!isFinite(handseed) || handseed <= 0) handseed = 0x2000000;
    var maxH = 0, reH = /\n *5\r?\n([0-9A-Fa-f]{1,16})\r?(?=\n)/g, mh;
    while ((mh = reH.exec(bin)) !== null) { var hv = parseInt(mh[1], 16); if (isFinite(hv) && hv > maxH) maxH = hv; }
    var nextHandle = Math.max(handseed, maxH + 1) + 0x100000;
    function allocHandle() { return (nextHandle++).toString(16).toUpperCase(); }

    var owner = model.meta.modelOwner || '1F';
    var style = opts.textStyle || (model.styles.some(function (s) { return s.name === 'GHS'; }) ? 'GHS' : 'Standard');
    var edits = [];

    /* ---- deletes ---- */
    var deletedCount = 0;
    (plan.deletes || []).forEach(function (h) {
      var rec = recByHandle[String(h).toUpperCase()];
      if (!rec) { warnings.push('delete handle not found: ' + h); return; }
      edits.push({ start: rec.start, end: rec.end, text: '' });
      deletedCount++;
    });

    /* ---- patches ---- */
    var patchedCount = 0;
    (plan.patches || []).forEach(function (op) {
      var h = String(op.handle || '').toUpperCase();
      var rec = recByHandle[h];
      if (!rec) { warnings.push('patch handle not found: ' + h); return; }
      var raw = bin.slice(rec.start, rec.end);
      var out = patchRecordRaw(raw, op, nl, toRaw);
      if (out !== raw) { edits.push({ start: rec.start, end: rec.end, text: out }); patchedCount++; }
    });

    /* ---- build new entities (Unicode string → encoded once) ---- */
    function P(code, val) { return fmtCode(code) + nl + val + nl; }
    var newOut = '';
    var counts = { text: 0, line: 0, poly: 0, insert: 0, block: 0 };
    function emitText(r) {
      var wf = r.wf || 1;
      var ha = r.ha || 0, va = r.va || 0;
      var ax = (r.ax != null && r.ax !== '') ? r.ax : r.x, ay = (r.ay != null && r.ay !== '') ? r.ay : r.y;
      counts.text++;
      if (modern) {
        var s = P(0, 'TEXT') + P(5, allocHandle()) + P(330, owner) +
          P(100, 'AcDbEntity') + P(8, r.layer) + (r.color ? P(62, String(r.color)) : '') +
          (r.trueColor != null ? P(420, String(r.trueColor)) : '') +
          P(100, 'AcDbText') +
          P(10, fmtN(r.x)) + P(20, fmtN(r.y)) + P(30, '0.0') +
          P(40, fmtN(r.height || 1)) + P(1, r.text) +
          P(50, fmtN(r.rot || 0)) + (wf !== 1 ? P(41, fmtN(wf)) : '') +
          P(7, r.style || style) +
          (ha ? P(72, String(ha)) : '') +
          ((ha || va) ? (P(11, fmtN(ax)) + P(21, fmtN(ay)) + P(31, '0.0')) : '') +
          P(100, 'AcDbText') +
          (va ? P(73, String(va)) : '');
        newOut += s;
      } else {
        newOut += P(0, 'TEXT') + P(8, r.layer) + (r.color ? P(62, String(r.color)) : '') +
          (r.trueColor != null ? P(420, String(r.trueColor)) : '') +
          P(10, fmtN(r.x)) + P(20, fmtN(r.y)) + P(30, '0.0') +
          P(40, fmtN(r.height || 1)) + P(1, r.text) + P(50, fmtN(r.rot || 0)) +
          P(7, r.style || style) +
          (ha ? P(72, String(ha)) : '') +
          ((ha || va) ? (P(11, fmtN(ax)) + P(21, fmtN(ay)) + P(31, '0.0')) : '') +
          (va ? P(73, String(va)) : '');
      }
    }
    function emitLine(l) {
      counts.line++;
      newOut += P(0, 'LINE') + P(5, allocHandle()) + P(330, owner) +
        P(100, 'AcDbEntity') + P(8, l.layer) + (l.color ? P(62, String(l.color)) : '') +
        (l.trueColor != null ? P(420, String(l.trueColor)) : '') +
        P(100, 'AcDbLine') +
        P(10, fmtN(l.x1)) + P(20, fmtN(l.y1)) + P(30, '0.0') +
        P(11, fmtN(l.x2)) + P(21, fmtN(l.y2)) + P(31, '0.0');
    }
    function emitPoly(p) {
      counts.poly++;
      newOut += P(0, 'LWPOLYLINE') + P(5, allocHandle()) + P(330, owner) +
        P(100, 'AcDbEntity') + P(8, p.layer) + (p.color ? P(62, String(p.color)) : '') +
        (p.trueColor != null ? P(420, String(p.trueColor)) : '') +
        P(100, 'AcDbPolyline') + P(90, String(p.pts.length)) + P(70, p.closed ? '1' : '0') +
        (p.constWidth ? P(43, fmtN(p.constWidth)) : '') +
        p.pts.map(function (pt) { return P(10, fmtN(pt.x)) + P(20, fmtN(pt.y)) + (pt.b ? P(42, fmtN(pt.b)) : ''); }).join('');
    }
    function emitInsert(ins) {
      counts.insert++;
      newOut += P(0, 'INSERT') + P(5, allocHandle()) + P(330, owner) +
        P(100, 'AcDbEntity') + P(8, ins.layer) + (ins.color ? P(62, String(ins.color)) : '') +
        (ins.trueColor != null ? P(420, String(ins.trueColor)) : '') +
        P(100, 'AcDbBlockReference') + P(2, ins.name) +
        P(10, fmtN(ins.x)) + P(20, fmtN(ins.y)) + P(30, '0.0') +
        (ins.rot ? P(50, fmtN(ins.rot)) : '') +
        P(41, fmtN(ins.sx == null ? 1 : ins.sx)) + P(42, fmtN(ins.sy == null ? 1 : ins.sy));
    }
    (plan.newLines || []).forEach(emitLine);
    (plan.newPolylines || []).forEach(emitPoly);
    (plan.newInserts || []).forEach(emitInsert);
    records.forEach(emitText);

    /* ---- new layers ---- */
    var existingLayerNames = {};
    model.layers.forEach(function (L) { if (!L.unknown) existingLayerNames[L.name] = true; });
    var newLayers = [];
    function needLayer(n) { if (n && !existingLayerNames[n] && newLayers.indexOf(n) < 0) newLayers.push(n); }
    records.forEach(function (r) { needLayer(r.layer); });
    (plan.newLines || []).forEach(function (l) { needLayer(l.layer); });
    (plan.newPolylines || []).forEach(function (p) { needLayer(p.layer); });
    (plan.newInserts || []).forEach(function (i) { needLayer(i.layer); });
    (plan.patches || []).forEach(function (op) { if (op.layer) needLayer(op.layer); });
    (plan.newBlocks || []).forEach(function (b) { /* blocks use existing layer 0 */ });
    var layerColors = plan.layerColors || {};
    var layerTrueColors = plan.layerTrueColors || {};
    var layerLinetypes = plan.layerLinetypes || {};
    var layerOut = '';
    if (newLayers.length) {
      var layerOwner = model.meta.layerTableOwner || '2';
      var plotStyle = model.meta.plotStyle || 'F';
      var lw = model.meta.layerLineweight || '-3';
      var ltDefault = model.meta.layerLinetype || 'Continuous';
      // reuse plotstyle/material handles from an existing layer record when present
      var ex347 = '', ex348 = '';
      var firstLayerMatch = /(?:\n|^) *0\r?\nLAYER\r?\n[\s\S]{0,900}?(?=\r?\n *0\r?\n)/.exec(bin.slice(bin.indexOf('TABLES') > 0 ? bin.indexOf('TABLES') : 0));
      if (firstLayerMatch) {
        var a347 = /\r?\n *347\r?\n([^\r\n]+)/.exec(firstLayerMatch[0]);
        var a348 = /\r?\n *348\r?\n([^\r\n]+)/.exec(firstLayerMatch[0]);
        if (a347 && a348) { ex347 = a347[1]; ex348 = a348[1]; }
      }
      newLayers.forEach(function (ln) {
        var lc = layerColors[ln] != null ? layerColors[ln] : (opts.layerColor || 84);
        var tc = layerTrueColors[ln];
        var lt = layerLinetypes[ln] || ltDefault;
        if (modern) {
          layerOut += '  0' + nl + 'LAYER' + nl + '  5' + nl + allocHandle() + nl + '330' + nl + layerOwner + nl +
            '100' + nl + 'AcDbSymbolTableRecord' + nl + '100' + nl + 'AcDbLayerTableRecord' + nl +
            '  2' + nl + ln + nl + ' 70' + nl + '     0' + nl + ' 62' + nl + '    ' + lc + nl +
            (tc != null ? ('420' + nl + String(tc) + nl) : '') +
            '  6' + nl + lt + nl + '370' + nl + '    ' + lw + nl + '390' + nl + plotStyle + nl +
            (ex347 ? '347' + nl + ex347 + nl + '348' + nl + ex348 + nl : '');
        } else {
          layerOut += '  0' + nl + 'LAYER' + nl + '  2' + nl + ln + nl + ' 70' + nl + '0' + nl + ' 62' + nl + lc + nl + '  6' + nl + lt + nl;
        }
      });
      // insert before first LAYER record in TABLES; update table item count
      var iTables = bin.indexOf('TABLES');
      if (iTables < 0) iTables = 0;
      var mRec = /(?:\n|^) *0\r?\nLAYER\r?\n/.exec(bin.slice(iTables));
      if (mRec) {
        var layerPos = iTables + mRec.index + (mRec[0].charAt(0) === '\n' ? 1 : 0);
        edits.push({ start: layerPos, end: layerPos, text: toRaw(layerOut) });
        var tPos = bin.lastIndexOf('TABLE', layerPos);
        if (tPos < 0) tPos = iTables;
        var headerSlice = bin.slice(tPos, layerPos);
        var m70 = /(?:\r?\n) *70\r?\n( *\d+)\s*(?=\r?\n)/.exec(headerSlice);
        if (m70) {
          var oldCnt = parseInt(m70[1], 10) || 0;
          var digOff = m70[0].search(/\d+/);
          if (digOff >= 0) {
            edits.push({ start: tPos + m70.index + digOff, end: tPos + m70.index + digOff + m70[1].trim().length, text: String(oldCnt + newLayers.length) });
          }
        }
      } else {
        layerOut = '';
      }
    }

    /* ---- v29: new BLOCK definitions (missing symbol blocks in the original DXF) ---- */
    var newBlocks = plan.newBlocks || [];
    if (newBlocks.length && modern) {
      var blockRecOwner = '';
      var mTable = / *0\r?\nTABLE\r?\n *2\r?\nBLOCK_RECORD\r?\n/.exec(bin);
      if (mTable) {
        var hdrStart = mTable.index + mTable[0].length;
        var mFirstRec = / *0\r?\nBLOCK_RECORD\r?\n/.exec(bin.slice(hdrStart));
        var hdrEnd = mFirstRec ? hdrStart + mFirstRec.index : hdrStart + 400;
        var brHead = bin.slice(hdrStart, hdrEnd);
        var hM = /(?:^|\r?\n) *5\r?\n([0-9A-Fa-f]+)\s*(?=\r?\n|$)/.exec(brHead);
        blockRecOwner = hM ? hM[1].trim() : '1';   // BLOCK_RECORD 테이블 핸들 = 각 record 의 330 소유자
        var cntM = /(?:^|\r?\n) *70\r?\n( *\d+)\s*(?=\r?\n|$)/.exec(brHead);
        var mEndTab = / *0\r?\nENDTAB\r?\n/.exec(bin.slice(hdrStart));
        var endTabIdx = mEndTab ? hdrStart + mEndTab.index : -1;
        if (endTabIdx > 0) {
          var recOut = '';
          var blockDefsOut = '';
          function bxPrim(pr, brecH) {
            var out = '';
            if (pr.t === 'circle') {
              out += P(0, 'CIRCLE') + P(5, allocHandle()) + P(330, brecH) + P(100, 'AcDbEntity') + P(8, '0') + P(62, '0') + P(100, 'AcDbCircle') +
                P(10, fmtN(pr.cx)) + P(20, fmtN(pr.cy)) + P(30, '0.0') + P(40, fmtN(pr.r));
            } else if (pr.t === 'line') {
              out += P(0, 'LINE') + P(5, allocHandle()) + P(330, brecH) + P(100, 'AcDbEntity') + P(8, '0') + P(62, '0') + P(100, 'AcDbLine') +
                P(10, fmtN(pr.x1)) + P(20, fmtN(pr.y1)) + P(30, '0.0') + P(11, fmtN(pr.x2)) + P(21, fmtN(pr.y2)) + P(31, '0.0');
            } else if (pr.t === 'poly') {
              out += P(0, 'LWPOLYLINE') + P(5, allocHandle()) + P(330, brecH) + P(100, 'AcDbEntity') + P(8, '0') + P(62, '0') + P(100, 'AcDbPolyline') +
                P(90, String(pr.pts.length)) + P(70, pr.closed ? '1' : '0');
              if (pr.w) out += P(43, fmtN(pr.w));
              for (var vi = 0; vi < pr.pts.length; vi++) out += P(10, fmtN(pr.pts[vi][0])) + P(20, fmtN(pr.pts[vi][1]));
            } else if (pr.t === 'arc') {
              out += P(0, 'ARC') + P(5, allocHandle()) + P(330, brecH) + P(100, 'AcDbEntity') + P(8, '0') + P(62, '0') + P(100, 'AcDbCircle') +
                P(10, fmtN(pr.cx)) + P(20, fmtN(pr.cy)) + P(30, '0.0') + P(40, fmtN(pr.r)) + P(100, 'AcDbArc') + P(50, fmtN(pr.a0)) + P(51, fmtN(pr.a1));
            } else if (pr.t === 'hatch' || pr.t === 'hatchpat') {
              var isPat = pr.t === 'hatchpat';
              var poly = isPat ? 0 : 1;
              var hasBulge = false;
              for (var hp = 0; hp < pr.paths.length; hp++) for (var hv = 0; hv < pr.paths[hp].length; hv++) if (pr.paths[hp][hv][2]) hasBulge = true;
              var hx = P(0, 'HATCH') + P(5, allocHandle()) + P(330, brecH) + P(100, 'AcDbEntity') + P(8, '0') + P(62, '0') +
                P(100, 'AcDbHatch') + P(10, '0.0') + P(20, '0.0') + P(30, '0.0') + P(210, '0.0') + P(220, '0.0') + P(230, '1.0') +
                P(2, isPat ? pr.pattern : 'SOLID') + P(70, isPat ? '0' : '1') + P(71, '0') + P(91, String(pr.paths.length));
              for (var hi = 0; hi < pr.paths.length; hi++) {
                var hpath = pr.paths[hi];
                hx += P(92, '7') + P(72, hasBulge ? '1' : (poly ? '1' : '0')) + P(73, '1') + P(93, String(hpath.length));
                for (var hj = 0; hj < hpath.length; hj++) {
                  hx += P(10, fmtN(hpath[hj][0])) + P(20, fmtN(hpath[hj][1])) + P(42, fmtN(hpath[hj][2] || 0));
                }
                hx += P(97, '0');
              }
              hx += P(75, '0') + P(76, '1');
              if (isPat) {
                hx += P(52, fmtN(pr.angle)) + P(41, fmtN(pr.scale)) + P(77, '0') + P(78, String(pr.lines.length));
                for (var hl = 0; hl < pr.lines.length; hl++) {
                  var ln = pr.lines[hl];
                  hx += P(53, fmtN(ln.angle)) + P(43, fmtN(ln.base[0])) + P(44, fmtN(ln.base[1])) +
                    P(45, fmtN(ln.offset[0])) + P(46, fmtN(ln.offset[1])) + P(79, '0');
                }
              }
              hx += P(47, fmtN(pr.pxsize || 0.0025)) + P(98, '1') + P(10, fmtN(pr.seed ? pr.seed[0] : 0)) + P(20, fmtN(pr.seed ? pr.seed[1] : 0));
              out += hx;
            } else if (pr.t === 'solid') {
              var sp = pr.pts;
              var order4 = sp.length >= 4 ? [sp[0], sp[1], sp[3], sp[2]] : sp;
              out += P(0, 'SOLID') + P(5, allocHandle()) + P(330, brecH) + P(100, 'AcDbEntity') + P(8, '0') + P(62, '7') + P(100, 'AcDbTrace');
              var codes = ['10', '11', '12', '13'];
              for (var si = 0; si < order4.length && si < 4; si++) {
                out += P(codes[si], fmtN(order4[si][0])) + P(String(parseInt(codes[si], 10) + 10), fmtN(order4[si][1])) + P(String(parseInt(codes[si], 10) + 20), '0.0');
              }
            }
            return out;
          }
          newBlocks.forEach(function (bk) {
            counts.block++;
            var brecH = allocHandle();
            recOut += P(0, 'BLOCK_RECORD') + P(5, brecH) + P(330, blockRecOwner) +
              P(100, 'AcDbSymbolTableRecord') + P(100, 'AcDbBlockTableRecord') +
              P(2, bk.name) + P(340, '0') + P(70, '0') + P(280, '1') + P(281, '0');
            blockDefsOut += P(0, 'BLOCK') + P(5, allocHandle()) + P(330, brecH) + P(100, 'AcDbEntity') + P(8, '0') + P(100, 'AcDbBlockBegin') +
              P(2, bk.name) + P(70, '0') + P(10, '0.0') + P(20, '0.0') + P(30, '0.0') + P(3, bk.name) + P(1, '');
            (bk.prims || []).forEach(function (pr) { blockDefsOut += bxPrim(pr, brecH); });
            blockDefsOut += P(0, 'ENDBLK') + P(5, allocHandle()) + P(330, brecH) + P(100, 'AcDbEntity') + P(8, '0') + P(100, 'AcDbBlockEnd');
          });
          edits.push({ start: endTabIdx, end: endTabIdx, text: toRaw(recOut) });
          if (cntM) {
            var oldBC = parseInt(cntM[1], 10) || 0;
            var bcOff = cntM[0].search(/\d+/);
            edits.push({ start: hdrStart + cntM.index + bcOff, end: hdrStart + cntM.index + bcOff + cntM[1].trim().length, text: String(oldBC + newBlocks.length) });
          }
          // BLOCKS section ENDSEC
          var mBlocksSec = / *0\r?\nSECTION\r?\n *2\r?\nBLOCKS\r?\n/.exec(bin);
          if (mBlocksSec) {
            var bStart = mBlocksSec.index + mBlocksSec[0].length;
            var mEndSec = / *0\r?\nENDSEC\r?\n/.exec(bin.slice(bStart));
            var bEnd = mEndSec ? bStart + mEndSec.index : -1;
            if (bEnd > 0) edits.push({ start: bEnd, end: bEnd, text: toRaw(blockDefsOut) });
            else warnings.push('BLOCKS ENDSEC not found');
          } else {
            warnings.push('BLOCKS section not found');
          }
        } else {
          warnings.push('BLOCK_RECORD ENDTAB not found');
        }
      } else {
        warnings.push('BLOCK_RECORD table not found');
      }
    }

    /* ---- append new entities before ENTITIES ENDSEC ---- */
    if (newOut) edits.push({ start: endSecPos, end: endSecPos, text: toRaw(newOut) });

    /* ---- update $HANDSEED ---- */
    var hsRe = /\$HANDSEED\r?\n *5\r?\n([0-9A-Fa-f]+)/;
    var hm = hsRe.exec(bin);
    if (hm) {
      var hsStart = hm.index + hm[0].length - hm[1].length;
      edits.push({ start: hsStart, end: hsStart + hm[1].length, text: (nextHandle + 0x10).toString(16).toUpperCase() });
    }

    /* ---- assemble output (latin1 string == raw bytes) ---- */
    edits.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    var outLen = bin.length;
    for (var ei = 0; ei < edits.length; ei++) outLen += edits[ei].text.length - (edits[ei].end - edits[ei].start);
    var result = new Uint8Array(outLen), rp = 0, cursor = 0;
    for (var ej = 0; ej < edits.length; ej++) {
      var ed = edits[ej];
      if (ed.start < cursor) { warnings.push('overlapping edit skipped @' + ed.start); continue; }
      for (var k = cursor; k < ed.start; k++) result[rp++] = bin.charCodeAt(k) & 255;
      for (var t = 0; t < ed.text.length; t++) result[rp++] = ed.text.charCodeAt(t) & 255;
      cursor = ed.end;
    }
    for (var k2 = cursor; k2 < bin.length; k2++) result[rp++] = bin.charCodeAt(k2) & 255;
    return {
      bytes: result.subarray(0, rp), textCount: records.length, layerCount: newLayers.length,
      patchedCount: patchedCount, deletedCount: deletedCount, newCounts: counts,
      newLayers: newLayers, warnings: warnings, handseed: (nextHandle + 0x10).toString(16).toUpperCase()
    };
  }

  global.DXFIO = {
    ACI: ACI, decodeBytes: decodeBytes, encodeText: encodeText, encodeCP949: encodeCP949,
    parse: parse, parseHTRecord: parseHTRecord, buildManholeBase: buildManholeBase,
    buildPipeNetwork: buildPipeNetwork, parsePipeSpec: parsePipeSpec, parseLToken: parseLToken,
    polylineLen: polylineLen, nearestPtOnPolyline: nearestPtOnPolyline, distToPolyline: distToPolyline,
    buildDXFExport: buildDXFExport, textWidth: textWidth, DUMMY_NO: DUMMY_NO, cleanText: cleanText
  };
})(window);
