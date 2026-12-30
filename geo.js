/* geo.js — Korea TM (Gauss-Krüger) forward / inverse projection, offline.
 * Supports EPSG:5186 (Central 2010, GRS80), 5185 (West 2010), 5187 (East 2010),
 * 5174 (Modified Central 2010, GRS80, FN 500000), 2097 (Korea Central, Bessel, FN 500000).
 * Formulas: standard Transverse Mercator series (Snyder), accurate to ~1 mm within belt.
 */
(function (global) {
  'use strict';

  var GRS80 = { a: 6378137.0, invf: 298.257222101 };
  var BESSEL = { a: 6377397.155, invf: 299.1528128 };

  var CRS = {
    'EPSG:5186': { name: '중부원점 2010 (GRS80)', ell: GRS80, lon0: 127.0, lat0: 38.0, k0: 0.9996, x0: 200000, y0: 600000 },
    'EPSG:5185': { name: '서부원점 2010 (GRS80)', ell: GRS80, lon0: 125.0, lat0: 38.0, k0: 0.9996, x0: 200000, y0: 600000 },
    'EPSG:5187': { name: '동부원점 2010 (GRS80)', ell: GRS80, lon0: 129.0, lat0: 38.0, k0: 0.9996, x0: 200000, y0: 600000 },
    'EPSG:5174': { name: '중부원점 2010 (보정, GRS80) — Y원점 500km', ell: GRS80, lon0: 127.0, lat0: 38.0, k0: 0.9996, x0: 200000, y0: 500000 },
    'EPSG:2097': { name: '중부원점 (구 Tokyo/Bessel) — Y원점 500km', ell: BESSEL, lon0: 127.0, lat0: 38.0, k0: 0.9996, x0: 200000, y0: 500000 }
  };

  function _M(phi, a, e2) {
    var e4 = e2 * e2, e6 = e4 * e2;
    return a * ((1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi
      - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * phi)
      + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * phi)
      - (35 * e6 / 3072) * Math.sin(6 * phi));
  }

  function tmForward(lon, lat, code, offX, offY) {
    var c = CRS[code] || CRS['EPSG:5186'];
    var a = c.ell.a, f = 1 / c.ell.invf, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
    var phi = lat * Math.PI / 180, phi0 = c.lat0 * Math.PI / 180;
    var lam = lon * Math.PI / 180, lam0 = c.lon0 * Math.PI / 180;
    var sinp = Math.sin(phi), cosp = Math.cos(phi), tanp = Math.tan(phi);
    var N = a / Math.sqrt(1 - e2 * sinp * sinp);
    var T = tanp * tanp, C = ep2 * cosp * cosp, A = (lam - lam0) * cosp;
    var A2 = A * A, A3 = A2 * A, A4 = A2 * A2, A5 = A4 * A, A6 = A4 * A2;
    var x = c.x0 + c.k0 * N * (A + (1 - T + C) * A3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A5 / 120);
    var y = c.y0 + c.k0 * (_M(phi, a, e2) - _M(phi0, a, e2) + N * tanp * (A2 / 2 + (5 - T + 9 * C + 4 * C * C) * A4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A6 / 720));
    return { x: x + (offX || 0), y: y + (offY || 0) };
  }

  function tmInverse(x, y, code, offX, offY) {
    var c = CRS[code] || CRS['EPSG:5186'];
    x -= (offX || 0); y -= (offY || 0);
    var a = c.ell.a, f = 1 / c.ell.invf, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
    var e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
    var M0 = _M(c.lat0 * Math.PI / 180, a, e2);
    var M = (y - c.y0) / c.k0 + M0;
    var mu = M / (a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 * e2 * e2 / 256));
    var e1_2 = e1 * e1, e1_3 = e1_2 * e1, e1_4 = e1_3 * e1;
    var phi1 = mu + (3 * e1 / 2 - 27 * e1_3 / 32) * Math.sin(2 * mu)
      + (21 * e1_2 / 16 - 55 * e1_4 / 32) * Math.sin(4 * mu)
      + (151 * e1_3 / 96) * Math.sin(6 * mu);
    var sin1 = Math.sin(phi1), cos1 = Math.cos(phi1), tan1 = Math.tan(phi1);
    var C1 = ep2 * cos1 * cos1, T1 = tan1 * tan1;
    var N1 = a / Math.sqrt(1 - e2 * sin1 * sin1);
    var R1 = a * (1 - e2) / Math.pow(1 - e2 * sin1 * sin1, 1.5);
    var D = (x - c.x0) / (N1 * c.k0), D2 = D * D, D3 = D2 * D, D4 = D2 * D2, D5 = D4 * D, D6 = D4 * D2;
    var lat = phi1 - (N1 * tan1 / R1) * (D2 / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D4 / 24
      + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D6 / 720);
    var lon = (c.lon0 * Math.PI / 180) + (D - (1 + 2 * T1 + C1) * D3 / 6
      + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D5 / 120) / cos1;
    return { lon: lon * 180 / Math.PI, lat: lat * 180 / Math.PI };
  }

  /* Suggest a belt from the DXF X/Y range (rough). Returns code + reason. */
  function suggestCRS(minx, maxx, miny, maxy) {
    var cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
    // Korean national TM eastings: 130,000–330,000 (central), west belt ~120,000–280,000? east ~ 150,000–350,000
    // Distinguish by longitudinal offset: X around 200k → central (127°). West belt has larger X for same lon.
    if (cx > 330000) return { code: 'EPSG:5185', note: 'X≈' + Math.round(cx) + ' → 서부원점(125°) 영역' };
    if (cx < 100000) return { code: 'EPSG:5187', note: 'X≈' + Math.round(cx) + ' → 동부원점(129°) 영역' };
    if (cy >= 430000) return { code: 'EPSG:5186', note: 'X≈' + Math.round(cx) + ', Y≈' + Math.round(cy) + ' → 중부원점 2010 (Y원점 600km)' };
    // Y below 430k: either southern central-belt (5186) or FN 500km systems (5174/2097)
    return { code: 'EPSG:5186', note: 'X≈' + Math.round(cx) + ', Y≈' + Math.round(cy) + ' → 중부원점 추정 (다르면 설정에서 변경)' };
  }

  global.GEO = { CRS: CRS, tmForward: tmForward, tmInverse: tmInverse, suggestCRS: suggestCRS };
})(window);
