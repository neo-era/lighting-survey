// Sau script chính: ảnh Google Drive cũ → ảnh đã tải về máy chủ (/img/<id>.jpg)
(function () {
  var orig = window._migrateDriveUrl;
  window._migrateDriveUrl = function (url) {
    if (!url || typeof url !== 'string') return url;
    var m = url.match(/lh3\.googleusercontent\.com\/d\/([\w-]+)/) || url.match(/drive\.google\.com\/uc\?export=view&id=([\w-]+)/) || url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/);
    if (m) return '/img/' + m[1] + '.jpg';
    return orig ? orig(url) : url;
  };
})();
