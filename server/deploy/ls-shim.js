// Chạy trên máy chủ LAVIPCO: chuyển các lệnh gọi Google về /api của máy chủ.
// Nạp TRƯỚC mọi script của app (đặt đầu <head>).
(function () {
  var of = window.fetch;
  function map(u) {
    try {
      var s = typeof u === 'string' ? u : (u && u.url) || '';
      if (/^https:\/\/docs\.google\.com\/spreadsheets\//.test(s)) return '/api/csv?u=' + encodeURIComponent(s);
      if (/^https:\/\/script\.google\.com\/macros\//.test(s)) return '/api/gas';
    } catch (e) { /* giữ nguyên */ }
    return null;
  }
  window.fetch = function (input, init) {
    var m = map(input);
    if (m) input = m;
    return of.call(this, input, init);
  };
  window.__LS_SERVER__ = true;
})();
